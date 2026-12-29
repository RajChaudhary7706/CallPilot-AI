import type { FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import type { VoiceAgent } from '../agent/agent.js';
import { replyLocale } from '../config/voice.js';
import { InterruptionManager } from '../agent/interruption-manager.js';
import { formatTranscript } from '../agent/conversation-state.js';
import { buildSilencePrompt, chunkTextForStreaming } from '../agent/response-manager.js';
import { getBusinessById, listBusinesses } from '../config/businesses.js';
import type { CallService } from '../services/call.service.js';
import { logger } from '../utils/logger.js';
import { maskPhoneNumber } from '../utils/phone.js';
import { getErrorMessage } from '../utils/errors.js';
import { TurnLatencyTracker } from '../utils/latency.js';
import type { ActiveCallHandle, CallSessionManager } from './call-session.js';
import { validateTwilioWebSocketSignature } from './signature.js';

const SetupMessageSchema = z.object({
  type: z.literal('setup'),
  sessionId: z.string(),
  callSid: z.string(),
  from: z.string().optional(),
  to: z.string().optional(),
  customParameters: z.record(z.string(), z.string()).optional(),
});

const PromptMessageSchema = z.object({
  type: z.literal('prompt'),
  voicePrompt: z.string(),
  lang: z.string().optional(),
});

const InterruptMessageSchema = z.object({
  type: z.literal('interrupt'),
  utteranceType: z.string().optional(),
});

const DtmfMessageSchema = z.object({
  type: z.literal('dtmf'),
  digit: z.string(),
});

const ErrorMessageSchema = z.object({
  type: z.literal('error'),
  description: z.string().optional(),
});

export interface ConversationRelayWsDeps {
  agent: VoiceAgent;
  sessionManager: CallSessionManager;
  callService?: CallService;
  authToken: string;
  validateSignature: boolean;
  publicBaseUrl?: string;
  maxCallDurationMs: number;
  /** Set when callers are asked to rate the call with a keypad digit. */
  saveRating?: (callSid: string, rating: number) => Promise<void>;
  /** Say a short "one moment" if the reply takes longer than this. */
  fillerAfterMs?: number;
}

function sendJson(socket: WebSocket, payload: Record<string, unknown>): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(payload));
  }
}

export function createConversationRelayHandler(deps: ConversationRelayWsDeps) {
  const interruptionManager = new InterruptionManager();

  return (socket: WebSocket, req: FastifyRequest): void => {
    const isValid = validateTwilioWebSocketSignature(req, {
      authToken: deps.authToken,
      validateEnabled: deps.validateSignature,
      ...(deps.publicBaseUrl ? { publicBaseUrl: deps.publicBaseUrl } : {}),
    });

    if (!isValid) {
      logger.warn({ url: req.url }, 'Rejected WebSocket upgrade with invalid X-Twilio-Signature');
      socket.close(1008, 'Invalid Twilio signature');
      return;
    }

    let currentCallSid: string | null = null;
    let silenceCount = 0;
    let hangUpTimer: NodeJS.Timeout | undefined;
    let awaitingRating = false;

    const respond = async (handle: ActiveCallHandle, promptText: string): Promise<void> => {
      const callSid = handle.session.callSid;
      const latencyTracker = new TurnLatencyTracker(Date.now());
      handle.lastSpeechEndMs = latencyTracker.speechEndMs;
      const turnHandle = interruptionManager.beginTurn(callSid);
      const filler = setTimeout(() => {
        if (!interruptionManager.isCurrent(turnHandle)) return;
        const english = handle.session.language === 'en';
        latencyTracker.markFirstToken();
        sendJson(socket, {
          type: 'text',
          token: english ? 'One moment.' : 'एक second.',
          lang: english ? 'en-IN' : 'hi-IN',
          last: true,
        });
      }, deps.fillerAfterMs ?? 1500);

      try {
        const result = await deps.agent.handleUserMessage(
          handle.session,
          promptText,
          turnHandle.controller.signal,
        );
        clearTimeout(filler);

        // Discard stale response if caller interrupted during generation.
        if (!interruptionManager.isCurrent(turnHandle) || result.interrupted) {
          logger.info({ callSid }, 'Discarded stale response after interruption');
          return;
        }

        // On a transfer, Twilio speaks the "please hold" itself; sending text first would be cut off.
        if (!result.handoffTriggered) {
          const lang = replyLocale(result.reply, result.language);
          const chunks = chunkTextForStreaming(result.reply, 8);
          chunks.forEach((chunk, idx) => {
            if (idx === 0) latencyTracker.markFirstToken();
            sendJson(socket, { type: 'text', token: chunk, lang, last: idx === chunks.length - 1 });
          });
        }

        deps.callService
          ?.saveTranscript(callSid, formatTranscript(handle.session))
          .catch((err) => logger.warn({ callSid, err: getErrorMessage(err) }, 'Failed to save transcript'));

        const metrics = latencyTracker.complete();
        logger.info(
          {
            callSid,
            language: result.language,
            tools: result.toolCalls.map((c) => c.toolName),
            timeToFirstTokenMs: metrics.timeToFirstTokenMs,
            totalTurnMs: metrics.totalTurnMs,
          },
          'Sent ConversationRelay response',
        );

        // `end` cuts off speech, so give the goodbye time to play first.
        if (result.endCall) {
          let speechMs = Math.min(6000, result.reply.length * 80);
          if (deps.saveRating) {
            awaitingRating = true;
            sendJson(socket, { type: 'text', token: ' 1 से 5 तक rating देने के लिए button दबाइए।', lang: 'hi-IN', last: true });
            speechMs += 8000;
          }
          hangUpTimer = setTimeout(() => sendJson(socket, { type: 'end' }), speechMs);
        }

        // End the relay with handoffData so Twilio runs the <Connect action> URL.
        if (result.handoffTriggered) {
          sendJson(socket, {
            type: 'end',
            handoffData: JSON.stringify({
              reason: result.handoffReason ?? 'Caller escalated to human staff',
              summary: result.handoffSummary ?? '',
              businessId: handle.session.businessId,
              language: result.language,
            }),
          });
        }
      } catch (error) {
        if (!interruptionManager.isCurrent(turnHandle)) return;
        logger.error({ callSid, err: getErrorMessage(error) }, 'WS prompt error');
        sendJson(socket, {
          type: 'text',
          token: 'Sorry, something went wrong. Please try again in a moment.',
          lang: 'en-IN',
          last: true,
        });
      } finally {
        clearTimeout(filler);
        interruptionManager.finishTurn(turnHandle);
      }
    };

    socket.on('message', async (raw) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw.toString('utf8'));
      } catch {
        logger.warn('Received non-JSON frame on ConversationRelay WebSocket');
        return;
      }

      if (!parsedJson || typeof parsedJson !== 'object' || !('type' in parsedJson)) {
        return;
      }

      const msgType = (parsedJson as { type: unknown }).type;

      // 1. Setup message — initializes per-call session.
      if (msgType === 'setup') {
        const parsed = SetupMessageSchema.safeParse(parsedJson);
        if (!parsed.success) {
          logger.warn({ issues: parsed.error.issues }, 'Invalid setup payload');
          return;
        }
        const { callSid, from, customParameters } = parsed.data;
        currentCallSid = callSid;

        const defaultBusinessId = listBusinesses()[0]?.id ?? 'style-studio';
        const requestedBusinessId = customParameters?.['businessId'];
        const businessId =
          requestedBusinessId && getBusinessById(requestedBusinessId)
            ? requestedBusinessId
            : defaultBusinessId;
        const callerPhone = customParameters?.['callerPhone'] ?? from ?? '+910000000000';

        const handle = deps.sessionManager.create({
          callSid,
          businessId,
          callerPhone,
          maxDurationMs: deps.maxCallDurationMs,
          onTimeout: () => {
            logger.warn({ callSid }, 'Max call duration reached; ending ConversationRelay session');
            sendJson(socket, {
              type: 'text',
              token: 'Our call time limit has been reached. Thank you for calling!',
              last: true,
            });
            sendJson(socket, { type: 'end' });
          },
        });

        // Puts the greeting Twilio is speaking into the conversation history.
        deps.agent.startSession(handle.session).catch((err) => {
          logger.warn({ callSid, err: getErrorMessage(err) }, 'Failed to start session');
        });

        if (deps.callService) {
          deps.callService
            .startCall({ twilioCallSid: callSid, businessId, callerPhone })
            .catch((err) => {
              logger.warn({ callSid, err: getErrorMessage(err) }, 'Failed to persist call start');
            });
        }

        logger.info(
          { callSid, businessId, caller: maskPhoneNumber(callerPhone) },
          'ConversationRelay session established',
        );
        return;
      }

      // 2. Interrupt message — cancel in-flight generation immediately.
      if (msgType === 'interrupt') {
        const parsed = InterruptMessageSchema.safeParse(parsedJson);
        if (currentCallSid) {
          interruptionManager.interrupt(currentCallSid, 'Caller interrupted');
          deps.sessionManager.cancelActiveTurn(currentCallSid);
          logger.info(
            {
              callSid: currentCallSid,
              utteranceType: parsed.success ? parsed.data.utteranceType : undefined,
            },
            'Caller interrupted AI response',
          );
        }
        return;
      }

      // 3. DTMF keypad input.
      if (msgType === 'dtmf') {
        const parsed = DtmfMessageSchema.safeParse(parsedJson);
        if (parsed.success && currentCallSid) {
          logger.info({ callSid: currentCallSid, digit: parsed.data.digit }, 'DTMF received');
          const handle = deps.sessionManager.get(currentCallSid);
          const rating = Number(parsed.data.digit);
          if (awaitingRating && rating >= 1 && rating <= 5) {
            awaitingRating = false;
            await deps.saveRating?.(currentCallSid, rating).catch(() => {});
            clearTimeout(hangUpTimer);
            sendJson(socket, { type: 'end' });
          } else if (handle && parsed.data.digit === '0') {
            await respond(handle, 'Transfer me to a staff member');
          }
        }
        return;
      }

      // 4. Error reported by Twilio.
      if (msgType === 'error') {
        const parsed = ErrorMessageSchema.safeParse(parsedJson);
        logger.error(
          {
            callSid: currentCallSid,
            description: parsed.success ? parsed.data.description : undefined,
          },
          'Twilio ConversationRelay error event',
        );
        return;
      }

      // 5. Caller prompt (end-of-speech transcript).
      if (msgType === 'prompt') {
        const parsed = PromptMessageSchema.safeParse(parsedJson);
        if (!parsed.success || !currentCallSid) {
          return;
        }

        const handle = deps.sessionManager.get(currentCallSid);
        if (!handle) {
          return;
        }

        const promptText = parsed.data.voicePrompt.trim();

        // Handle repeated empty/silence prompts politely.
        if (!promptText) {
          silenceCount += 1;
          const silenceReply = buildSilencePrompt(silenceCount, handle.session.language);
          sendJson(socket, { type: 'text', token: silenceReply, last: true });
          if (silenceCount >= 2) {
            sendJson(socket, { type: 'end' });
          }
          return;
        }

        silenceCount = 0;
        await respond(handle, promptText);
      }
    });

    socket.on('close', () => {
      clearTimeout(hangUpTimer);
      if (currentCallSid) {
        const handle = deps.sessionManager.get(currentCallSid);
        if (deps.callService && handle) {
          deps.callService
            .endCall({
              twilioCallSid: currentCallSid,
              language: handle.session.language,
              summary: formatTranscript(handle.session),
            })
            .catch((err) => {
              logger.warn({ callSid: currentCallSid, err: getErrorMessage(err) }, 'Failed to persist call end');
            });
        }
        logger.info({ callSid: currentCallSid }, 'ConversationRelay WebSocket closed');
        interruptionManager.clearCall(currentCallSid);
        deps.sessionManager.remove(currentCallSid);
      }
    });
  };
}
