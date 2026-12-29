import type { LlmProvider, Message } from './llm-provider.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { BusinessStore } from '../tools/store.js';
import type { AgentTurnResult } from '../types/agent.js';
import type { BusinessConfig } from '../types/business.js';
import type { CallSession } from '../types/call.js';
import type { Engagement } from '../services/engagement.js';
import { findKnownCaller, returningGreeting } from './caller.js';
import { executeAgentTool, toolDefinitions, type ToolContext } from './agent-tools.js';
import { appendMessage, summarizeSessionForPrompt } from './conversation-state.js';
import { detectLanguage } from './language-manager.js';
import { buildGreeting, buildSystemPrompt } from './prompts.js';
import { sanitizeForSpeech } from './response-manager.js';
import { isEmergency, isHangUpRequest, isHumanRequest } from './safety.js';
import { logger } from '../utils/logger.js';
import { getErrorMessage } from '../utils/errors.js';

const MAX_TOOL_ROUNDS = 5;
const MAX_TRANSCRIPT = 40;

const goodbye = (session: CallSession): string =>
  session.language === 'en'
    ? 'Thank you for calling. Goodbye!'
    : 'Call करने के लिए धन्यवाद। आपका दिन शुभ हो!';

export interface VoiceAgentOptions {
  llmProvider: LlmProvider | null;
  toolRegistry: ToolRegistry;
  store: BusinessStore;
  /** True on phone calls: Twilio dials the staff member after the relay session ends. */
  deferTransferToTelephony?: boolean;
  engagement?: Engagement;
}

export class VoiceAgent {
  private readonly queues = new WeakMap<CallSession, Promise<unknown>>();

  constructor(private readonly options: VoiceAgentOptions) {}

  public async startSession(session: CallSession): Promise<string> {
    const business = await this.options.store.getBusiness(session.businessId);
    const known = await findKnownCaller(this.options.store, business.id, session.callerPhone);
    session.callerName = known?.name ?? null;
    const greeting = known ? returningGreeting(business, known) : buildGreeting(business, session.language);
    appendMessage(session, 'assistant', greeting);
    return greeting;
  }

  /** Turns for one call run one at a time, so an interrupted turn cannot interleave with the next. */
  public handleUserMessage(session: CallSession, raw: string, signal?: AbortSignal): Promise<AgentTurnResult> {
    const previous = this.queues.get(session) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => this.runTurn(session, raw.trim(), signal));
    this.queues.set(session, next);
    return next;
  }

  private async runTurn(session: CallSession, text: string, signal?: AbortSignal): Promise<AgentTurnResult> {
    const started = Date.now();
    const business = await this.options.store.getBusiness(session.businessId);
    const ctx: ToolContext = {
      session,
      business,
      store: this.options.store,
      registry: this.options.toolRegistry,
      latestUserText: text,
      effects: {},
      results: [],
      onChange: (change) => void this.options.engagement?.onBookingChange(change),
    };
    const done = (reply: string, extra: Partial<AgentTurnResult> = {}): AgentTurnResult => {
      const clean = sanitizeForSpeech(reply);
      if (clean) appendMessage(session, 'assistant', clean);
      return {
        reply: clean,
        language: session.language,
        toolCalls: ctx.results,
        ...ctx.effects,
        ...extra,
        latencyMs: Date.now() - started,
      };
    };
    const say = (en: string, hi: string) => (session.language === 'en' ? en : hi);

    if (!text) {
      return done(say('Sorry, I did not catch that. Could you say it again?', 'Sorry, मुझे सुनाई नहीं दिया। क्या आप दोबारा बोलेंगे?'));
    }

    if (session.callerName === undefined) {
      const known = await findKnownCaller(this.options.store, business.id, session.callerPhone);
      session.callerName = known?.name ?? null;
    }
    session.turn += 1;
    session.language = detectLanguage(text, session.language);
    appendMessage(session, 'user', text);
    // Models drift back to the earlier language, so each message carries the one to answer in.
    const replyIn = session.language === 'en' ? 'English' : 'Hinglish with Hindi words in Devanagari';
    this.remember(session, { role: 'user', text: `${text}\n[reply in ${replyIn}]` });

    // Safety first: these never wait for, or depend on, the model.
    if (isEmergency(text)) {
      session.pendingTool = null;
      const reply = say(
        'This sounds like an emergency. Please hang up and call 112 right now.',
        'यह emergency लग रही है। कृपया फ़ोन रखकर तुरंत 112 पर call कीजिए।',
      );
      this.remember(session, { role: 'model', text: reply });
      return done(reply, { emergencyTriggered: true });
    }
    if (isHangUpRequest(text)) {
      session.pendingTool = null;
      const reply = goodbye(session);
      this.remember(session, { role: 'model', text: reply });
      return done(reply, { endCall: true });
    }
    if (isHumanRequest(text)) {
      return this.handoff(session, business, ctx, 'Caller asked for a person', done);
    }

    const llm = this.options.llmProvider;
    if (!llm) return this.handoff(session, business, ctx, 'AI service is not configured', done);

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        const response = await llm.generateResponse(session.transcript, toolDefinitions(business), {
          systemPrompt: [
            buildSystemPrompt(business, session.language, new Date(), session.callerName),
            this.options.engagement?.contextFor(session.callSid)?.instruction,
          ]
            .filter(Boolean)
            .join('\n\n'),
          ...(signal ? { signal } : {}),
        });
        if (signal?.aborted) break;

        this.remember(session, {
          role: 'model',
          text: response.text,
          ...(response.toolCalls.length ? { toolCalls: response.toolCalls } : {}),
          raw: response.raw,
        });
        if (response.toolCalls.length === 0) {
          session.failedAttempts = 0;
          return done(response.text);
        }

        // Every requested call gets a result, or the next request would be malformed.
        const results = [];
        for (const call of response.toolCalls) {
          results.push({
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: await executeAgentTool(ctx, call.name, call.args),
          });
        }
        this.remember(session, { role: 'tool', results });

        // A fixed goodbye saves a model round trip and cannot keep the conversation going.
        if (ctx.effects.endCall) return done(goodbye(session));

        if (ctx.effects.handoffReason) {
          return this.handoff(session, business, ctx, ctx.effects.handoffReason, done);
        }
        if (signal?.aborted) break;
      }
      if (signal?.aborted) return done('', { interrupted: true });
      return this.handoff(session, business, ctx, 'Agent could not complete the request', done);
    } catch (error) {
      if (signal?.aborted) return done('', { interrupted: true });
      // The database change already happened, so say so even though the model failed to.
      const { bookingCreated, bookingRescheduled, bookingCancelled } = ctx.effects;
      if (bookingCreated || bookingRescheduled || bookingCancelled) {
        const reply = bookingCancelled
          ? say('Your appointment is cancelled.', 'जी, आपका appointment cancel हो गया है।')
          : say('Your appointment is confirmed.', 'जी, आपका appointment confirm हो गया है।');
        this.remember(session, { role: 'model', text: reply });
        return done(reply);
      }
      session.failedAttempts += 1;
      logger.warn({ callSid: session.callSid, err: getErrorMessage(error) }, 'Agent turn failed');
      if (session.failedAttempts >= 2) {
        return this.handoff(session, business, ctx, 'AI service failed repeatedly', done);
      }
      return done(say('Sorry, I had a small problem. Could you say that again?', 'Sorry, थोड़ी दिक्कत आ गई। क्या आप फिर से बोलेंगे?'));
    }
  }

  private async handoff(
    session: CallSession,
    business: BusinessConfig,
    ctx: ToolContext,
    reason: string,
    done: (reply: string, extra?: Partial<AgentTurnResult>) => AgentTurnResult,
  ): Promise<AgentTurnResult> {
    session.pendingTool = null;
    const say = (en: string, hi: string) => (session.language === 'en' ? en : hi);
    const canDial = this.options.deferTransferToTelephony && business.staffPhone;

    if (canDial) {
      return done(say('Sure, connecting you to our team now. Please hold.', 'जी, मैं आपको हमारी team से connect कर रही हूँ। Please hold.'), {
        handoffTriggered: true,
        handoffReason: reason,
        handoffSummary: summarizeSessionForPrompt(session),
      });
    }

    // Nobody to dial: record the request now and ask when to call back.
    try {
      await this.options.store.saveCallbackRequest({
        businessId: business.id,
        callSid: session.callSid,
        callerPhone: session.callerPhone,
        reason,
      });
    } catch (error) {
      logger.error({ callSid: session.callSid, err: getErrorMessage(error) }, 'Could not save callback');
      return done(say('Sorry, I cannot reach our team right now. Please call again shortly.', 'Sorry, अभी team से contact नहीं हो पा रहा। कृपया थोड़ी देर में call कीजिए।'));
    }
    const reply = say(
      'Our team is not available right now. I have saved a callback request. What time should they call you?',
      'हमारी team अभी available नहीं है। मैंने callback request save कर ली है, आपको किस time call करें?',
    );
    this.remember(session, { role: 'model', text: reply });
    ctx.effects.handoffReason = reason;
    return done(reply, { callbackSaved: true });
  }

  /** Keeps the model transcript short, always cutting at a caller message so tool pairs stay intact. */
  private remember(session: CallSession, message: Message): void {
    session.transcript.push(message);
    while (session.transcript.length > MAX_TRANSCRIPT) {
      const next = session.transcript.findIndex((m, i) => i > 0 && m.role === 'user');
      if (next < 0) break;
      session.transcript.splice(0, next);
    }
  }
}
