/**
 * Phone mode for Twilio trial accounts, which do not include ConversationRelay.
 * Each turn is one webhook: <Gather> transcribes the caller and <Say> speaks the reply.
 */
import twilio from 'twilio';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { VoiceAgent } from '../agent/agent.js';
import { replyLocale, type VoiceLocale } from '../config/voice.js';
import { buildGreeting } from '../agent/prompts.js';
import { formatTranscript } from '../agent/conversation-state.js';
import type { BusinessStore } from '../tools/store.js';
import type { CallService } from '../services/call.service.js';
import type { BusinessConfig } from '../types/business.js';
import type { AgentTurnResult } from '../types/agent.js';
import type { CallSessionManager } from './call-session.js';
import { buildUrlForPath, validateTwilioWebhookSignature, type SignatureValidationOptions } from './signature.js';
import { buildStaffTransferTwiML } from './transfer.js';
import { getBusinessById } from '../config/businesses.js';
import { logger } from '../utils/logger.js';
import { getErrorMessage } from '../utils/errors.js';

const VOICES = { 'hi-IN': 'Google.hi-IN-Standard-A', 'en-IN': 'Google.en-IN-Standard-A' } as const;
/** Twilio abandons a webhook after 15 s, so a slower reply is collected by a follow-up request. */
const REPLY_DEADLINE_MS = 9000;
const MAX_WAITS = 3;

export interface GatherDeps {
  agent: VoiceAgent;
  sessionManager: CallSessionManager;
  callService?: CallService;
  signature: SignatureValidationOptions;
  maxCallDurationMs: number;
  store: BusinessStore;
  askRating: boolean;
}

export function createGatherHandlers(deps: GatherDeps) {
  const pending = new Map<string, Promise<AgentTurnResult>>();
  const silences = new Map<string, number>();
  const base = deps.signature.publicBaseUrl;
  const url = (req: FastifyRequest, path: string) => buildUrlForPath(req, 'https', path, base);

  /** Speaks `text`, then listens. If nothing is heard, Twilio continues to the redirect. */
  function listen(req: FastifyRequest, businessId: string, text: string, locale: VoiceLocale): string {
    const response = new twilio.twiml.VoiceResponse();
    const action = url(req, `/twilio/gather?businessId=${encodeURIComponent(businessId)}`);
    const gather = response.gather({
      input: ['speech'],
      action,
      method: 'POST',
      language: locale,
      speechTimeout: 'auto',
      timeout: 6,
    });
    gather.say({ voice: VOICES[locale], language: locale }, text);
    response.redirect({ method: 'POST' }, action);
    return response.toString();
  }

  function end(callSid: string): void {
    const handle = deps.sessionManager.get(callSid);
    if (handle && deps.callService) {
      deps.callService
        .endCall({ twilioCallSid: callSid, language: handle.session.language, summary: formatTranscript(handle.session) })
        .catch((err) => logger.warn({ callSid, err: getErrorMessage(err) }, 'Failed to persist call end'));
    }
    pending.delete(callSid);
    silences.delete(callSid);
    deps.sessionManager.remove(callSid);
  }

  function open(callSid: string, business: BusinessConfig, callerPhone: string) {
    const existing = deps.sessionManager.get(callSid);
    if (existing) return existing;
    const handle = deps.sessionManager.create({
      callSid,
      businessId: business.id,
      callerPhone,
      maxDurationMs: deps.maxCallDurationMs,
      onTimeout: () => end(callSid),
    });
    deps.callService
      ?.startCall({ twilioCallSid: callSid, businessId: business.id, callerPhone })
      .catch((err) => logger.warn({ callSid, err: getErrorMessage(err) }, 'Failed to persist call start'));
    return handle;
  }

  /** First TwiML of a call (or of the callback question after an unanswered transfer). */
  function start(req: FastifyRequest, business: BusinessConfig, callSid: string, callerPhone: string, greeting?: string): string {
    const handle = open(callSid, business, callerPhone);
    const text = greeting ?? buildGreeting(business, 'hinglish');
    handle.session.history.push({ role: 'assistant', content: text, timestamp: new Date().toISOString() });
    return listen(req, business.id, text, 'hi-IN');
  }

  async function answer(req: FastifyRequest, business: BusinessConfig, callSid: string, waits: number): Promise<string> {
    const turn = pending.get(callSid);
    const handle = deps.sessionManager.get(callSid);
    if (!turn || !handle) return listen(req, business.id, 'Sorry, क्या आप दोबारा बोलेंगे?', 'hi-IN');

    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      turn,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), REPLY_DEADLINE_MS);
      }),
    ]).finally(() => clearTimeout(timer));

    if (!result && waits < MAX_WAITS) {
      const response = new twilio.twiml.VoiceResponse();
      const english = handle.session.language === 'en';
      response.say({ voice: VOICES[english ? 'en-IN' : 'hi-IN'] }, english ? 'One moment.' : 'एक second.');
      response.redirect(
        { method: 'POST' },
        url(req, `/twilio/gather-wait?businessId=${encodeURIComponent(business.id)}&waits=${waits + 1}`),
      );
      return response.toString();
    }
    pending.delete(callSid);
    deps.callService
      ?.saveTranscript(callSid, formatTranscript(handle.session))
      .catch((err) => logger.warn({ callSid, err: getErrorMessage(err) }, 'Failed to save transcript'));
    if (!result) return listen(req, business.id, 'Sorry, थोड़ी दिक्कत आ गई। क्या आप फिर से बोलेंगे?', 'hi-IN');

    logger.info({ callSid, latencyMs: result.latencyMs, language: result.language }, 'Sent gather reply');
    if (result.handoffTriggered) {
      const xml = buildStaffTransferTwiML({
        staffPhone: business.staffPhone,
        dialStatusCallbackUrl: url(
          req,
          `/twilio/dial-status?businessId=${encodeURIComponent(business.id)}&lang=${result.language}`,
        ),
        language: result.language,
      });
      end(callSid);
      return xml;
    }
    const locale = replyLocale(result.reply, result.language);
    if (result.endCall) {
      const response = new twilio.twiml.VoiceResponse();
      response.say({ voice: VOICES[locale], language: locale }, result.reply);
      if (deps.askRating) {
        const rate = response.gather({ input: ['dtmf'], numDigits: 1, timeout: 5, action: url(req, '/twilio/rating'), method: 'POST' });
        rate.say(
          { voice: VOICES[locale], language: locale },
          result.language === 'en' ? 'Please rate this call from 1 to 5 on your keypad.' : 'इस call को 1 से 5 तक rating देने के लिए button दबाइए।',
        );
      }
      response.hangup();
      end(callSid);
      return response.toString();
    }
    return listen(req, business.id, result.reply, locale);
  }

  function guard(req: FastifyRequest, reply: FastifyReply) {
    const params = (req.body ?? {}) as Record<string, string>;
    if (!validateTwilioWebhookSignature(req, params, deps.signature)) {
      void reply.code(403).send('Forbidden');
      return null;
    }
    const query = req.query as { businessId?: string; waits?: string };
    const business = query.businessId ? getBusinessById(query.businessId) : undefined;
    if (!business) {
      void reply.type('text/xml').send('<Response><Hangup/></Response>');
      return null;
    }
    return { params, business, callSid: params['CallSid'] ?? 'unknown', waits: Number(query.waits ?? 0) };
  }

  async function handleSpeech(req: FastifyRequest, reply: FastifyReply) {
    const call = guard(req, reply);
    if (!call) return reply;
    const { params, business, callSid } = call;
    // For calls this app places, the person on the line is `To`, not `From`.
    const caller = params['Direction']?.startsWith('outbound') ? params['To'] : params['From'];
    const handle = open(callSid, business, caller ?? '+910000000000');
    const speech = (params['SpeechResult'] ?? '').trim();

    if (!speech) {
      const count = (silences.get(callSid) ?? 0) + 1;
      silences.set(callSid, count);
      if (count >= 3) {
        end(callSid);
        return reply.type('text/xml').send('<Response><Say language="hi-IN">Thank you, goodbye!</Say><Hangup/></Response>');
      }
      const english = handle.session.language === 'en';
      return reply
        .type('text/xml')
        .send(listen(req, business.id, english ? 'Are you still there?' : 'क्या आप line पर हैं?', english ? 'en-IN' : 'hi-IN'));
    }

    silences.delete(callSid);
    const turn = deps.agent.handleUserMessage(handle.session, speech);
    turn.catch((err) => logger.error({ callSid, err: getErrorMessage(err) }, 'Gather turn failed'));
    pending.set(callSid, turn);
    return reply.type('text/xml').send(await answer(req, business, callSid, 0));
  }

  async function handleWait(req: FastifyRequest, reply: FastifyReply) {
    const call = guard(req, reply);
    if (!call) return reply;
    return reply.type('text/xml').send(await answer(req, call.business, call.callSid, call.waits));
  }

  async function handleRating(req: FastifyRequest, reply: FastifyReply) {
    const params = (req.body ?? {}) as Record<string, string>;
    if (!validateTwilioWebhookSignature(req, params, deps.signature)) return reply.code(403).send('Forbidden');
    const rating = Number(params['Digits']);
    if (Number.isInteger(rating) && rating >= 1 && rating <= 5) {
      await deps.store
        .saveRating(params['CallSid'] ?? '', rating)
        .catch((err) => logger.warn({ err: getErrorMessage(err) }, 'Failed to save rating'));
    }
    return reply.type('text/xml').send('<Response><Say language="hi-IN">धन्यवाद!</Say><Hangup/></Response>');
  }

  return { start, handleSpeech, handleWait, handleRating };
}
