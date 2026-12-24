import type { FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import type { VoiceAgent } from '../agent/agent.js';
import { languageToTwilioLocale } from '../agent/language-manager.js';
import { InterruptionManager } from '../agent/interruption-manager.js';
import { summarizeSessionForPrompt } from '../agent/conversation-state.js';
import { buildSilencePrompt, chunkTextForStreaming } from '../agent/response-manager.js';
import { getBusinessById, listBusinesses } from '../config/businesses.js';
import type { CallService } from '../services/call.service.js';
import { logger } from '../utils/logger.js';
import { maskPhoneNumber } from '../utils/phone.js';
import { getErrorMessage } from '../utils/errors.js';
import { TurnLatencyTracker } from '../utils/latency.js';
import type { CallSessionManager } from './call-session.js';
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
    let lastLocaleSent: 'hi-IN' | 'en-IN' = 'hi-IN';
    let silenceCount = 0;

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

        deps.sessionManager.create({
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
        const latencyTracker = new TurnLatencyTracker(Date.now());
        handle.lastSpeechEndMs = latencyTracker.speechEndMs;
        const turnHandle = interruptionManager.beginTurn(currentCallSid);

        try {
          const result = await deps.agent.handleUserMessage(
            handle.session,
            promptText,
            turnHandle.controller.signal,
          );

          // Discard stale response if caller interrupted during generation.
          if (!interruptionManager.isCurrent(turnHandle)) {
            logger.info({ callSid: currentCallSid }, 'Discarded stale response after interruption');
            return;
          }

          const targetLocale = languageToTwilioLocale(result.language);
          if (targetLocale !== lastLocaleSent) {
            // Official Twilio ConversationRelay language-switch payload.
            sendJson(socket, {
              type: 'language',
              ttsLanguage: targetLocale,
              transcriptionLanguage: targetLocale,
            });
            lastLocaleSent = targetLocale;
          }

          // Stream sanitized text chunks to ConversationRelay.
          const chunks = chunkTextForStreaming(result.reply, 8);
          chunks.forEach((chunk, idx) => {
            if (!interruptionManager.isCurrent(turnHandle)) {
              return;
            }
            if (idx === 0) {
              latencyTracker.markFirstToken();
            }
            sendJson(socket, {
              type: 'text',
              token: chunk,
              last: idx === chunks.length - 1,
            });
          });

          const metrics = latencyTracker.complete();
          logger.info(
            {
              callSid: currentCallSid,
              state: result.state,
              language: result.language,
              timeToFirstTokenMs: metrics.timeToFirstTokenMs,
              totalTurnMs: metrics.totalTurnMs,
              agentLatencyMs: result.latencyMs,
            },
            'Sent ConversationRelay response',
          );

          // If human handoff was triggered, end ConversationRelay with handoffData so Twilio runs <Connect action>.
          if (result.handoffTriggered && interruptionManager.isCurrent(turnHandle)) {
            sendJson(socket, {
              type: 'end',
              handoffData: JSON.stringify({
                reason: result.handoffReason ?? 'Caller escalated to human staff',
                summary:
                  result.handoffSummary ??
                  `State: ${result.state} | Intent: ${result.intent}`,
                businessId: handle.session.businessId,
                language: result.language,
              }),
            });
          }
        } catch (error) {
          if (!interruptionManager.isCurrent(turnHandle)) {
            return;
          }
          logger.error(
            { callSid: currentCallSid, err: getErrorMessage(error) },
            'WS prompt error',
          );
          sendJson(socket, {
            type: 'text',
            token: 'Sorry, something went wrong. Please try again in a moment.',
            last: true,
          });
        } finally {
          interruptionManager.finishTurn(turnHandle);
        }
      }
    });

    socket.on('close', () => {
      if (currentCallSid) {
        const handle = deps.sessionManager.get(currentCallSid);
        if (deps.callService && handle) {
          deps.callService
            .endCall({
              twilioCallSid: currentCallSid,
              language: handle.session.language,
              summary: summarizeSessionForPrompt(handle.session),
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
