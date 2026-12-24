import { z } from 'zod';
import type { AgentExtraction, AgentTurnResult, ToolResult } from '../types/agent.js';
import type { BusinessConfig } from '../types/business.js';
import type { BookingRecord, CallSession, SupportedLanguage } from '../types/call.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { CheckSlotsOutput } from '../tools/check-slots.js';
import type { CreateBookingOutput } from '../tools/create-booking.js';
import type { FindBookingsOutput } from '../tools/find-bookings.js';
import type { RescheduleBookingOutput } from '../tools/reschedule-booking.js';
import type { RequestHumanOutput } from '../tools/request-human.js';
import { getBusinessById } from '../config/businesses.js';
import type { LlmProvider } from './llm-provider.js';
import {
  appendMessage,
  resetBookingDraft,
  summarizeSessionForPrompt,
  transitionState,
} from './conversation-state.js';
import { detectLanguage } from './language-manager.js';
import { buildExtractionSystemPrompt, buildGreeting } from './prompts.js';
import { sanitizeForSpeech } from './response-manager.js';
import {
  detectIntentFromText,
  findFaqAnswer,
  isConfirmationNo,
  isConfirmationYes,
  isCorrectionMessage,
  isEmergencyMessage,
  isHumanRequestMessage,
  matchServiceFromText,
} from './intent-router.js';
import {
  extractDateFromText,
  extractTimeFromText,
  formatDateForSpeech,
  formatTimeForSpeech,
  isValidDateString,
  isValidTimeString,
} from '../utils/time.js';
import { logger } from '../utils/logger.js';
import { getErrorMessage } from '../utils/errors.js';

const ExtractionSchema = z.object({
  intent: z
    .enum([
      'book_appointment',
      'reschedule_appointment',
      'cancel_appointment',
      'faq_inquiry',
      'list_services',
      'request_human',
      'emergency',
      'unknown',
    ])
    .default('unknown'),
  language: z.enum(['hi', 'en', 'hinglish']).optional(),
  serviceQuery: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  time: z.string().nullable().optional(),
  customerName: z.string().nullable().optional(),
  isConfirmationYes: z.boolean().optional(),
  isConfirmationNo: z.boolean().optional(),
  isCorrection: z.boolean().optional(),
  bookingSelectionIndex: z.number().int().min(1).nullable().optional(),
  handoffReason: z.string().nullable().optional(),
  faqQuestion: z.string().nullable().optional(),
  reply: z.string().nullable().optional(),
});

export interface VoiceAgentOptions {
  llmProvider: LlmProvider | null;
  toolRegistry: ToolRegistry;
  /**
   * When true (Twilio ConversationRelay calls), human handoff returns control to telephony
   * via `end` + `handoffData` without prematurely saving `callback_saved` or claiming
   * staff is unavailable before Twilio attempts `<Dial>`.
   */
  deferTransferToTelephony?: boolean;
}

export class VoiceAgent {
  private readonly llmProvider: LlmProvider | null;
  private readonly toolRegistry: ToolRegistry;
  private readonly deferTransferToTelephony: boolean;

  constructor(options: VoiceAgentOptions) {
    this.llmProvider = options.llmProvider;
    this.toolRegistry = options.toolRegistry;
    this.deferTransferToTelephony = options.deferTransferToTelephony ?? false;
  }

  public startSession(session: CallSession): string {
    const business = this.getBusinessOrThrow(session.businessId);
    const greeting = sanitizeForSpeech(buildGreeting(business, session.language));
    appendMessage(session, 'assistant', greeting);
    transitionState(session, 'MAIN_MENU');
    return greeting;
  }

  public async handleUserMessage(
    session: CallSession,
    rawMessage: string,
    signal?: AbortSignal,
  ): Promise<AgentTurnResult> {
    const startMs = Date.now();
    const message = rawMessage.trim();
    const business = this.getBusinessOrThrow(session.businessId);
    const toolCalls: ToolResult[] = [];

    if (!message) {
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'Sorry, I did not catch that. Could you please repeat?'
          : 'Maaf kijiye, main sun nahi paayi. Kya aap dobara bol sakte hain?',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    appendMessage(session, 'user', message);

    // 1. Always detect language dynamically so mid-call switching works naturally.
    session.language = detectLanguage(message, session.language);

    // 2. Safety check: immediate emergency or self-harm risk stops normal booking flow.
    if (isEmergencyMessage(message)) {
      session.intent = 'emergency';
      transitionState(session, 'HUMAN_HANDOFF');
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'This sounds like an emergency. Please call 112 immediately for help right now.'
          : 'Yeh emergency lag rahi hai. Kripya turant 112 par call kijiye.',
      );
      return this.buildResult(session, reply, toolCalls, startMs, {
        emergencyTriggered: true,
      });
    }

    // 3. Extract structured fields via LLM (if available), merged with deterministic safety parsers.
    const extraction = await this.extractStructuredInput(session, business, message, signal);
    if (extraction.language && session.language === 'hinglish' && extraction.language !== 'hinglish') {
      session.language = extraction.language;
    }

    // 4. Emergency detected by LLM as well.
    if (extraction.intent === 'emergency') {
      session.intent = 'emergency';
      transitionState(session, 'HUMAN_HANDOFF');
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'This sounds like an emergency. Please call 112 immediately for help right now.'
          : 'Yeh emergency lag rahi hai. Kripya turant 112 par call kijiye.',
      );
      return this.buildResult(session, reply, toolCalls, startMs, {
        emergencyTriggered: true,
      });
    }

    // 5. Human handoff trigger (explicit request, complaint, dispute).
    if (isHumanRequestMessage(message) || extraction.intent === 'request_human') {
      return this.handleHumanHandoff(
        session,
        business,
        extraction.handoffReason ?? 'Caller requested human assistance',
        toolCalls,
        startMs,
      );
    }

    // 6. Handle disambiguation when caller has multiple bookings to reschedule or cancel.
    if (session.state === 'FIND_EXISTING_BOOKING') {
      return this.handleBookingSelection(session, business, message, extraction, toolCalls, startMs);
    }

    // 7. Handle reschedule explicitly BEFORE mergeBookingFields so original date/time stay preserved.
    if (session.state === 'CONFIRM_RESCHEDULE') {
      return this.handleRescheduleTurn(session, business, message, extraction, toolCalls, startMs);
    }

    // 8. Apply extracted/parsed booking fields while preserving existing valid fields on corrections.
    const previousServiceId = session.bookingDraft.serviceId;
    this.mergeBookingFields(session, business, message, extraction);

    // 9. Handle confirmation states explicitly BEFORE switching intents.
    if (session.state === 'CONFIRM_BOOKING') {
      const hasCorrectionField = Boolean(
        extraction.date || extraction.time || extraction.serviceQuery || extraction.customerName,
      );
      if (extraction.isCorrection && hasCorrectionField) {
        return this.advanceBookingFlow(session, business, toolCalls, startMs);
      }
      if (isConfirmationYes(message) || extraction.isConfirmationYes) {
        return this.executeBookingConfirmation(session, business, toolCalls, startMs);
      }
      if (isConfirmationNo(message) || extraction.isConfirmationNo) {
        // If caller corrected a detail in the same sentence, re-check and read back.
        if (
          hasCorrectionField ||
          extractDateFromText(message, business.timezone) ||
          extractTimeFromText(message) ||
          matchServiceFromText(business, message)
        ) {
          return this.advanceBookingFlow(session, business, toolCalls, startMs);
        }
        // Keep the existing draft intact so caller can change just one field or ask to start over.
        session.bookingDraft.confirmed = false;
        const reply = this.say(
          session,
          session.language === 'en'
            ? 'No problem, I have not booked it yet. Which detail would you like to change—service, date, time, or your name?'
            : 'Koi baat nahi, maine abhi book nahi kiya hai. Aap kaunsi detail change karna chahenge—service, date, time, ya naam?',
        );
        return this.buildResult(session, reply, toolCalls, startMs);
      }
    }

    if (session.state === 'CONFIRM_CANCELLATION') {
      if (isConfirmationYes(message) || extraction.isConfirmationYes) {
        return this.executeCancellation(session, business, toolCalls, startMs);
      }
      if (isConfirmationNo(message) || extraction.isConfirmationNo) {
        transitionState(session, 'MAIN_MENU');
        delete session.bookingDraft.targetBookingId;
        const reply = this.say(
          session,
          session.language === 'en'
            ? 'Okay, I have not cancelled your appointment. Is there anything else I can help with?'
            : 'Theek hai, maine aapka appointment cancel nahi kiya hai. Kya main kuch aur help kar sakti hoon?',
        );
        return this.buildResult(session, reply, toolCalls, startMs);
      }
    }

    // 9. Intent routing (if not mid-confirmation).
    const detectedIntent =
      extraction.intent !== 'unknown' ? extraction.intent : detectIntentFromText(message);

    if (detectedIntent === 'list_services' && session.state !== 'COLLECT_CUSTOMER_NAME') {
      const result = await this.toolRegistry.execute('get_services', { businessId: business.id });
      toolCalls.push(result);
      const listText = business.services
        .map((s) => `${s.name} at Rs ${s.priceInr}`)
        .join(', ');
      const reply = this.say(
        session,
        session.language === 'en'
          ? `At ${business.name}, we offer ${listText}. Which service would you like to book?`
          : `${business.name} mein humare paas ${listText} available hain. Aap kaunsi service book karna chahenge?`,
      );
      transitionState(session, 'COLLECT_SERVICE');
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (detectedIntent === 'faq_inquiry' && session.intent !== 'book_appointment') {
      const faqAnswer = findFaqAnswer(business, extraction.faqQuestion ?? message);
      if (faqAnswer) {
        const reply = this.say(
          session,
          session.language === 'en'
            ? `${faqAnswer} Would you like to book an appointment?`
            : `${faqAnswer} Kya aap appointment book karna chahenge?`,
        );
        return this.buildResult(session, reply, toolCalls, startMs);
      }
    }

    if (detectedIntent === 'cancel_appointment') {
      session.intent = 'cancel_appointment';
      return this.startCancellationFlow(session, business, toolCalls, startMs);
    }

    if (detectedIntent === 'reschedule_appointment') {
      session.intent = 'reschedule_appointment';
      return this.startRescheduleFlow(session, business, toolCalls, startMs);
    }

    // 10. Active booking flow (also entered when user starts mentioning booking/service/date/time).
    if (
      session.intent === 'book_appointment' ||
      detectedIntent === 'book_appointment' ||
      Boolean(session.bookingDraft.serviceId)
    ) {
      // Escalate if caller repeatedly asks for an unrecognized service while in COLLECT_SERVICE.
      if (
        session.state === 'COLLECT_SERVICE' &&
        !previousServiceId &&
        !session.bookingDraft.serviceId &&
        extraction.serviceQuery
      ) {
        session.failedAttempts += 1;
        if (session.failedAttempts >= 2) {
          return this.handleHumanHandoff(
            session,
            business,
            'Agent failed twice to identify requested service',
            toolCalls,
            startMs,
          );
        }
      }
      session.intent = 'book_appointment';
      return this.advanceBookingFlow(session, business, toolCalls, startMs);
    }

    // 10. If caller mentions an unrecognized service while trying to book or in COLLECT_SERVICE.
    if (session.state === 'COLLECT_SERVICE' || extraction.serviceQuery) {
      session.failedAttempts += 1;
      if (session.failedAttempts >= 2) {
        return this.handleHumanHandoff(
          session,
          business,
          'Agent failed twice to identify requested service',
          toolCalls,
          startMs,
        );
      }
      const names = business.services.map((s) => s.name).join(', ');
      const reply = this.say(
        session,
        session.language === 'en'
          ? `We currently offer ${names}. Which one would you like?`
          : `Hamare paas abhi ${names} available hain. Aap kaunsi service chahenge?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    // 11. Fallback handling.
    session.failedAttempts += 1;
    if (session.failedAttempts >= 2) {
      return this.handleHumanHandoff(
        session,
        business,
        'Agent failed twice to understand caller request',
        toolCalls,
        startMs,
      );
    }

    const fallbackReply = this.say(
      session,
      session.language === 'en'
        ? `I can help you book, reschedule, or cancel an appointment at ${business.name}. What would you like to do?`
        : `Main ${business.name} mein aapki booking, reschedule ya cancellation mein help kar sakti hoon. Bataiye kya karna hai?`,
    );
    return this.buildResult(session, fallbackReply, toolCalls, startMs);
  }

  private async extractStructuredInput(
    session: CallSession,
    business: BusinessConfig,
    message: string,
    signal?: AbortSignal,
  ): Promise<AgentExtraction> {
    const base: AgentExtraction = {
      intent: detectIntentFromText(message),
      language: session.language,
      isConfirmationYes: isConfirmationYes(message),
      isConfirmationNo: isConfirmationNo(message),
      isCorrection: isCorrectionMessage(message),
    };

    const parsedDate = extractDateFromText(message, business.timezone);
    if (parsedDate) base.date = parsedDate;
    const parsedTime = extractTimeFromText(message);
    if (parsedTime) base.time = parsedTime;
    const matchedService = matchServiceFromText(business, message);
    if (matchedService) base.serviceQuery = matchedService.id;

    if (!this.llmProvider) {
      return base;
    }

    try {
      const response = await this.llmProvider.generate({
        systemPrompt: buildExtractionSystemPrompt(business),
        userMessage: message,
        conversationSummary: summarizeSessionForPrompt(session),
        history: session.history
          .filter((h): h is { role: 'user' | 'assistant'; content: string; timestamp: string } => h.role !== 'system')
          .map(({ role, content }) => ({ role, content })),
        jsonMode: true,
        ...(signal ? { signal } : {}),
      });

      const rawParsed: unknown = JSON.parse(this.stripJsonFence(response.text));
      // Normalize enum-like strings returned by LLMs (e.g. "Book Appointment" -> "book_appointment").
      if (rawParsed && typeof rawParsed === 'object') {
        const obj = rawParsed as Record<string, unknown>;
        if (typeof obj['intent'] === 'string') {
          obj['intent'] = obj['intent'].trim().toLowerCase().replace(/[\s-]+/g, '_');
        }
        if (typeof obj['language'] === 'string') {
          obj['language'] = obj['language'].trim().toLowerCase();
        }
        if (obj['serviceQuery'] && typeof obj['serviceQuery'] !== 'string') {
          delete obj['serviceQuery'];
        }
      }
      const validated = ExtractionSchema.safeParse(rawParsed);
      if (!validated.success) {
        logger.warn({ issues: validated.error.issues }, 'LLM extraction JSON failed Zod validation');
        return base;
      }

      const d = validated.data;
      return {
        intent: d.intent !== 'unknown' ? d.intent : base.intent,
        language: d.language ?? base.language,
        ...(d.serviceQuery ? { serviceQuery: d.serviceQuery } : base.serviceQuery ? { serviceQuery: base.serviceQuery } : {}),
        ...(d.date && isValidDateString(d.date) ? { date: d.date } : base.date ? { date: base.date } : {}),
        ...(d.time && isValidTimeString(d.time) ? { time: d.time } : base.time ? { time: base.time } : {}),
        ...(d.customerName ? { customerName: d.customerName.trim() } : {}),
        isConfirmationYes: Boolean(d.isConfirmationYes ?? base.isConfirmationYes),
        isConfirmationNo: Boolean(d.isConfirmationNo ?? base.isConfirmationNo),
        isCorrection: Boolean(d.isCorrection ?? base.isCorrection),
        ...(d.bookingSelectionIndex ? { bookingSelectionIndex: d.bookingSelectionIndex } : {}),
        ...(d.handoffReason ? { handoffReason: d.handoffReason } : {}),
        ...(d.faqQuestion ? { faqQuestion: d.faqQuestion } : {}),
        ...(d.reply ? { reply: d.reply } : {}),
      };
    } catch (error) {
      logger.warn({ err: getErrorMessage(error) }, 'LLM extraction failed; using deterministic fallback');
      return base;
    }
  }

  private mergeBookingFields(
    session: CallSession,
    business: BusinessConfig,
    message: string,
    extraction: AgentExtraction,
  ): void {
    const draft = session.bookingDraft;

    // Service update (only if matched to a valid business service).
    const serviceQuery = extraction.serviceQuery ?? message;
    const matchedService = matchServiceFromText(business, serviceQuery);
    if (matchedService) {
      draft.serviceId = matchedService.id;
      draft.serviceName = matchedService.name;
      draft.confirmed = false;
    }

    // Date update (preserves service, time, customerName).
    if (extraction.date && isValidDateString(extraction.date)) {
      draft.date = extraction.date;
      delete draft.slotAvailable;
      draft.confirmed = false;
    }

    // Time update (preserves service, date, customerName).
    if (extraction.time && isValidTimeString(extraction.time)) {
      draft.time = extraction.time;
      delete draft.slotAvailable;
      draft.confirmed = false;
    }

    // Customer name update (supports both initial entry and mid-confirmation correction).
    if (extraction.customerName && extraction.customerName.trim().length >= 2) {
      draft.customerName = extraction.customerName.trim();
      draft.confirmed = false;
    } else if (session.state === 'CONFIRM_BOOKING') {
      const nameCorrection = message.match(
        /(?:my name is|mera naam|change name to|naam)\s+([a-zA-Z]+(?:\s+[a-zA-Z]+){0,2})/i,
      );
      if (nameCorrection?.[1]) {
        const candidate = nameCorrection[1].replace(/\s+(hai|hoon)$/i, '').trim();
        if (candidate.length >= 2) {
          draft.customerName = candidate;
          draft.confirmed = false;
        }
      }
    } else if (
      session.state === 'COLLECT_CUSTOMER_NAME' &&
      !draft.customerName &&
      !isConfirmationNo(message) &&
      !isConfirmationYes(message)
    ) {
      const cleanedName = message
        .replace(/^(my name is|mera naam|i am|this is|naam)\s+/i, '')
        .replace(/\s+(hai|hoon)\.?$/i, '')
        .trim();
      if (cleanedName.length >= 2 && cleanedName.split(/\s+/).length <= 4 && !/\d/.test(cleanedName)) {
        draft.customerName = cleanedName;
      }
    }
  }

  private async advanceBookingFlow(
    session: CallSession,
    business: BusinessConfig,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const draft = session.bookingDraft;
    const lang = session.language;

    if (!draft.serviceId || !draft.serviceName) {
      transitionState(session, 'COLLECT_SERVICE');
      const names = business.services.map((s) => s.name).join(', ');
      const reply = this.say(
        session,
        lang === 'en'
          ? `Sure! Which service would you like to book? We offer ${names}.`
          : `Bilkul! Aap kaunsi service book karna chahenge? Hamare paas ${names} available hain.`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (!draft.date) {
      transitionState(session, 'COLLECT_DATE');
      const reply = this.say(
        session,
        lang === 'en'
          ? `Great, ${draft.serviceName}. Which date would you like to book?`
          : `Great, ${draft.serviceName}. Aap kis date ko appointment chahenge?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (!draft.time) {
      transitionState(session, 'COLLECT_TIME');
      const reply = this.say(
        session,
        lang === 'en'
          ? `What time works best for you on ${formatDateForSpeech(draft.date, business.timezone)}?`
          : `${formatDateForSpeech(draft.date, business.timezone)} ko aapko kaunsa time suit karega?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    // Check slot availability whenever we have service + date + time and haven't checked yet.
    if (draft.slotAvailable !== true) {
      const slotRes = (await this.toolRegistry.execute('check_slots', {
        businessId: business.id,
        serviceId: draft.serviceId,
        date: draft.date,
        preferredTime: draft.time,
      })) as ToolResult<CheckSlotsOutput>;
      toolCalls.push(slotRes);

      if (!slotRes.ok || !slotRes.data) {
        const reply = this.say(
          session,
          lang === 'en'
            ? 'Sorry, I could not check slot availability right now. Would you like to speak with our staff?'
            : 'Maaf kijiye, main abhi availability check nahi kar pa rahi hoon. Kya main staff se connect kar doon?',
        );
        return this.buildResult(session, reply, toolCalls, startMs);
      }

      if (!slotRes.data.requestedTimeAvailable) {
        draft.slotAvailable = false;
        draft.suggestedSlots = slotRes.data.nearestSlots;
        delete draft.time;
        transitionState(session, 'COLLECT_TIME');

        if (slotRes.data.nearestSlots.length === 0) {
          delete draft.date;
          transitionState(session, 'COLLECT_DATE');
          const reply = this.say(
            session,
            lang === 'en'
              ? `Sorry, we have no slots available on ${formatDateForSpeech(slotRes.data.date, business.timezone)}. Would you like to try another date?`
              : `Maaf kijiye, ${formatDateForSpeech(slotRes.data.date, business.timezone)} ko koi slot available nahi hai. Kya koi aur date try karein?`,
          );
          return this.buildResult(session, reply, toolCalls, startMs);
        }

        const formattedOptions = slotRes.data.nearestSlots
          .map((t) => formatTimeForSpeech(t, lang))
          .join(lang === 'en' ? ' or ' : ' ya ');
        const reply = this.say(
          session,
          lang === 'en'
            ? `That slot is not available. The nearest open slots are ${formattedOptions}. Which one works for you?`
            : `Woh slot available nahi hai. Sabse nearest slots ${formattedOptions} hain. Kaunsa time theek rahega?`,
        );
        return this.buildResult(session, reply, toolCalls, startMs);
      }

      draft.slotAvailable = true;
    }

    if (!draft.customerName) {
      transitionState(session, 'COLLECT_CUSTOMER_NAME');
      const reply = this.say(
        session,
        lang === 'en'
          ? 'That time is available! May I have your name for the booking?'
          : 'Woh slot available hai! Booking ke liye aapka naam kya hoga?',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    // All details collected and slot verified — read back and ask for explicit confirmation.
    transitionState(session, 'CONFIRM_BOOKING');
    const dateSpoken = formatDateForSpeech(draft.date, business.timezone);
    const timeSpoken = formatTimeForSpeech(draft.time, lang);
    const reply = this.say(
      session,
      lang === 'en'
        ? `Just to confirm, your ${draft.serviceName} appointment is on ${dateSpoken} at ${timeSpoken}, under the name ${draft.customerName}. Shall I confirm it?`
        : `Toh aapka ${draft.serviceName} appointment ${dateSpoken} ko ${timeSpoken} hai, naam ${draft.customerName}. Kya main confirm kar doon?`,
    );
    return this.buildResult(session, reply, toolCalls, startMs);
  }

  private async executeBookingConfirmation(
    session: CallSession,
    business: BusinessConfig,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const draft = session.bookingDraft;
    const lang = session.language;

    if (!draft.serviceId || !draft.date || !draft.time || !draft.customerName) {
      return this.advanceBookingFlow(session, business, toolCalls, startMs);
    }

    transitionState(session, 'EXECUTE_BOOKING');
    const bookingRes = (await this.toolRegistry.execute('create_booking', {
      businessId: business.id,
      serviceId: draft.serviceId,
      customerName: draft.customerName,
      callerPhone: session.callerPhone,
      date: draft.date,
      time: draft.time,
    })) as ToolResult<CreateBookingOutput>;
    toolCalls.push(bookingRes);

    if (!bookingRes.ok || !bookingRes.data) {
      draft.slotAvailable = false;
      delete draft.time;
      transitionState(session, 'COLLECT_TIME');
      const reply = this.say(
        session,
        lang === 'en'
          ? 'Sorry, I could not complete the booking because that slot is no longer available. Would you like to choose another time or speak with our staff?'
          : 'Maaf kijiye, booking complete nahi ho saki kyunki woh slot ab available nahi hai. Kya aap doosra time choose karein ya staff se baat karein?',
      );
      return this.buildResult(session, reply, toolCalls, startMs, { bookingCreated: false });
    }

    const booking = bookingRes.data.booking;
    transitionState(session, 'COMPLETED');
    resetBookingDraft(session);
    const reply = this.say(
      session,
      lang === 'en'
        ? `Thank you! Your ${booking.serviceName} appointment is confirmed for ${formatDateForSpeech(booking.date, business.timezone)} at ${formatTimeForSpeech(booking.time, lang)}.`
        : `Thank you! Aapka ${booking.serviceName} appointment ${formatDateForSpeech(booking.date, business.timezone)} ko ${formatTimeForSpeech(booking.time, lang)} successfully book ho gaya hai.`,
    );
    return this.buildResult(session, reply, toolCalls, startMs, { bookingCreated: true });
  }

  private async startCancellationFlow(
    session: CallSession,
    business: BusinessConfig,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const findRes = (await this.toolRegistry.execute('find_bookings', {
      businessId: business.id,
      callerPhone: session.callerPhone,
    })) as ToolResult<FindBookingsOutput>;
    toolCalls.push(findRes);

    const bookings: BookingRecord[] = findRes.data?.bookings ?? [];
    if (bookings.length === 0) {
      transitionState(session, 'MAIN_MENU');
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'I could not find any upcoming booking under your number. Would you like to make a new booking?'
          : 'Aapke number par mujhe koi upcoming booking nahi mili. Kya aap nayi booking karna chahenge?',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (bookings.length > 1) {
      transitionState(session, 'FIND_EXISTING_BOOKING');
      const options = bookings
        .slice(0, 3)
        .map(
          (b, i) =>
            `${i + 1} for ${b.serviceName} on ${formatDateForSpeech(b.date, business.timezone)} at ${formatTimeForSpeech(b.time, session.language)}`,
        )
        .join(', ');
      const reply = this.say(
        session,
        session.language === 'en'
          ? `I found multiple bookings: ${options}. Which number would you like to cancel?`
          : `Mujhe multiple bookings mili hain: ${options}. Kaunsa number cancel karna hai?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    const target = bookings[0]!;
    session.bookingDraft.targetBookingId = target.id;
    transitionState(session, 'CONFIRM_CANCELLATION');
    const reply = this.say(
      session,
      session.language === 'en'
        ? `I found your ${target.serviceName} appointment on ${formatDateForSpeech(target.date, business.timezone)} at ${formatTimeForSpeech(target.time, 'en')}. Are you sure you want to cancel it?`
        : `Mujhe aapka ${target.serviceName} appointment ${formatDateForSpeech(target.date, business.timezone)} ko ${formatTimeForSpeech(target.time, session.language)} mila hai. Kya main isse cancel kar doon?`,
    );
    return this.buildResult(session, reply, toolCalls, startMs);
  }

  private async executeCancellation(
    session: CallSession,
    business: BusinessConfig,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const targetId = session.bookingDraft.targetBookingId;
    if (!targetId) {
      transitionState(session, 'MAIN_MENU');
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'Please tell me which appointment you would like to cancel.'
          : 'Kripya batayein kaunsa appointment cancel karna hai.',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    const cancelRes = await this.toolRegistry.execute('cancel_booking', {
      businessId: business.id,
      bookingId: targetId,
      callerPhone: session.callerPhone,
    });
    toolCalls.push(cancelRes);

    if (!cancelRes.ok) {
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'Sorry, I could not cancel that appointment right now. Would you like me to connect you to our staff?'
          : 'Maaf kijiye, appointment cancel nahi ho saka. Kya main aapko staff se connect kar doon?',
      );
      return this.buildResult(session, reply, toolCalls, startMs, { bookingCancelled: false });
    }

    resetBookingDraft(session);
    transitionState(session, 'COMPLETED');
    const reply = this.say(
      session,
      session.language === 'en'
        ? 'Your appointment has been cancelled. Let me know if you need anything else.'
        : 'Aapka appointment cancel ho gaya hai. Kuch aur help chahiye ho toh zaroor batayein.',
    );
    return this.buildResult(session, reply, toolCalls, startMs, { bookingCancelled: true });
  }

  private async startRescheduleFlow(
    session: CallSession,
    business: BusinessConfig,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const findRes = (await this.toolRegistry.execute('find_bookings', {
      businessId: business.id,
      callerPhone: session.callerPhone,
    })) as ToolResult<FindBookingsOutput>;
    toolCalls.push(findRes);

    const bookings: BookingRecord[] = findRes.data?.bookings ?? [];
    if (bookings.length === 0) {
      transitionState(session, 'MAIN_MENU');
      const reply = this.say(
        session,
        session.language === 'en'
          ? 'I could not find any active booking under your number to reschedule. Would you like to book a new one?'
          : 'Aapke number par koi active booking nahi mili. Kya main nayi booking kar doon?',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (bookings.length > 1) {
      transitionState(session, 'FIND_EXISTING_BOOKING');
      const options = bookings
        .slice(0, 3)
        .map(
          (b, i) =>
            `${i + 1} for ${b.serviceName} on ${formatDateForSpeech(b.date, business.timezone)} at ${formatTimeForSpeech(b.time, session.language)}`,
        )
        .join(', ');
      const reply = this.say(
        session,
        session.language === 'en'
          ? `I found multiple bookings: ${options}. Which number would you like to reschedule?`
          : `Mujhe multiple bookings mili hain: ${options}. Kaunsa number reschedule karna hai?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    const target = bookings[0]!;
    resetBookingDraft(session);
    session.bookingDraft.targetBookingId = target.id;
    session.bookingDraft.serviceId = target.serviceId;
    session.bookingDraft.serviceName = target.serviceName;
    session.bookingDraft.date = target.date;
    session.bookingDraft.time = target.time;
    transitionState(session, 'CONFIRM_RESCHEDULE');
    const reply = this.say(
      session,
      session.language === 'en'
        ? `I found your ${target.serviceName} appointment on ${formatDateForSpeech(target.date, business.timezone)} at ${formatTimeForSpeech(target.time, 'en')}. What new date and time would you prefer?`
        : `Mujhe aapka ${target.serviceName} appointment ${formatDateForSpeech(target.date, business.timezone)} ko ${formatTimeForSpeech(target.time, session.language)} mila. Aap kaunsi nayi date aur time chahenge?`,
    );
    return this.buildResult(session, reply, toolCalls, startMs);
  }

  private async handleBookingSelection(
    session: CallSession,
    business: BusinessConfig,
    message: string,
    extraction: AgentExtraction,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const findRes = (await this.toolRegistry.execute('find_bookings', {
      businessId: business.id,
      callerPhone: session.callerPhone,
    })) as ToolResult<FindBookingsOutput>;
    toolCalls.push(findRes);

    const bookings: BookingRecord[] = findRes.data?.bookings ?? [];
    const digitMatch = message.match(/\b([1-9])\b/);
    const idx = extraction.bookingSelectionIndex ?? (digitMatch?.[1] ? Number(digitMatch[1]) : 0);
    const chosen = idx >= 1 && idx <= bookings.length ? bookings[idx - 1] : undefined;

    if (!chosen) {
      const reply = this.say(
        session,
        session.language === 'en'
          ? `Please say a number between 1 and ${Math.min(bookings.length, 3)}.`
          : `Kripya 1 se ${Math.min(bookings.length, 3)} ke beech ka number batayein.`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    resetBookingDraft(session);
    session.bookingDraft.targetBookingId = chosen.id;
    session.bookingDraft.serviceId = chosen.serviceId;
    session.bookingDraft.serviceName = chosen.serviceName;
    session.bookingDraft.date = chosen.date;
    session.bookingDraft.time = chosen.time;

    if (session.intent === 'cancel_appointment') {
      transitionState(session, 'CONFIRM_CANCELLATION');
      const reply = this.say(
        session,
        session.language === 'en'
          ? `Are you sure you want to cancel your ${chosen.serviceName} appointment on ${formatDateForSpeech(chosen.date, business.timezone)} at ${formatTimeForSpeech(chosen.time, 'en')}?`
          : `Kya aap apna ${chosen.serviceName} appointment ${formatDateForSpeech(chosen.date, business.timezone)} ko ${formatTimeForSpeech(chosen.time, session.language)} cancel karna chahte hain?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    transitionState(session, 'CONFIRM_RESCHEDULE');
    const reply = this.say(
      session,
      session.language === 'en'
        ? `Got it, your ${chosen.serviceName} appointment on ${formatDateForSpeech(chosen.date, business.timezone)} at ${formatTimeForSpeech(chosen.time, 'en')}. What new date and time would you prefer?`
        : `Theek hai, ${chosen.serviceName} appointment ${formatDateForSpeech(chosen.date, business.timezone)} ko ${formatTimeForSpeech(chosen.time, session.language)}. Nayi date aur time kya rakhein?`,
    );
    return this.buildResult(session, reply, toolCalls, startMs);
  }

  private async handleRescheduleTurn(
    session: CallSession,
    business: BusinessConfig,
    message: string,
    extraction: AgentExtraction,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const draft = session.bookingDraft;
    const lang = session.language;

    if (!draft.targetBookingId || !draft.serviceId) {
      return this.startRescheduleFlow(session, business, toolCalls, startMs);
    }

    // If newDate & newTime are already staged and verified, check for explicit confirmation.
    if (draft.newDate && draft.newTime && draft.slotAvailable === true) {
      if (isConfirmationYes(message) || extraction.isConfirmationYes) {
        const res = (await this.toolRegistry.execute('reschedule_booking', {
          businessId: business.id,
          bookingId: draft.targetBookingId,
          callerPhone: session.callerPhone,
          newDate: draft.newDate,
          newTime: draft.newTime,
        })) as ToolResult<RescheduleBookingOutput>;
        toolCalls.push(res);

        if (!res.ok || !res.data) {
          delete draft.newTime;
          draft.slotAvailable = false;
          const reply = this.say(
            session,
            lang === 'en'
              ? 'Sorry, I could not reschedule to that slot right now. Would you like to choose another time or speak with our staff?'
              : 'Maaf kijiye, woh slot abhi reschedule nahi ho saka. Kya koi aur time try karein ya staff se baat karein?',
          );
          return this.buildResult(session, reply, toolCalls, startMs, { bookingRescheduled: false });
        }

        const updated = res.data.booking;
        resetBookingDraft(session);
        transitionState(session, 'COMPLETED');
        const reply = this.say(
          session,
          lang === 'en'
            ? `Your ${updated.serviceName} appointment has been rescheduled to ${formatDateForSpeech(updated.date, business.timezone)} at ${formatTimeForSpeech(updated.time, 'en')}.`
            : `Aapka ${updated.serviceName} appointment ${formatDateForSpeech(updated.date, business.timezone)} ko ${formatTimeForSpeech(updated.time, lang)} reschedule ho gaya hai.`,
        );
        return this.buildResult(session, reply, toolCalls, startMs, { bookingRescheduled: true });
      }

      if (
        (isConfirmationNo(message) || extraction.isConfirmationNo) &&
        !extraction.date &&
        !extraction.time
      ) {
        delete draft.newDate;
        delete draft.newTime;
        delete draft.slotAvailable;
        transitionState(session, 'MAIN_MENU');
        const reply = this.say(
          session,
          lang === 'en'
            ? 'Okay, I have kept your original appointment unchanged. Anything else I can help with?'
            : 'Theek hai, maine aapka purana appointment change nahi kiya hai. Kuch aur help chahiye?',
        );
        return this.buildResult(session, reply, toolCalls, startMs);
      }
    }

    // Collect new date/time (keep old date/time intact for readback).
    if (extraction.date && isValidDateString(extraction.date)) {
      draft.newDate = extraction.date;
      delete draft.slotAvailable;
    }
    if (extraction.time && isValidTimeString(extraction.time)) {
      draft.newTime = extraction.time;
      delete draft.slotAvailable;
    }

    if (!draft.newDate) {
      const reply = this.say(
        session,
        lang === 'en'
          ? 'Which new date would you like to move your appointment to?'
          : 'Aap apna appointment kis nayi date par shift karna chahenge?',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (!draft.newTime) {
      const reply = this.say(
        session,
        lang === 'en'
          ? `What time works best on ${formatDateForSpeech(draft.newDate, business.timezone)}?`
          : `${formatDateForSpeech(draft.newDate, business.timezone)} ko aapko kaunsa naya time chahiye?`,
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    const slotRes = (await this.toolRegistry.execute('check_slots', {
      businessId: business.id,
      serviceId: draft.serviceId,
      date: draft.newDate,
      preferredTime: draft.newTime,
    })) as ToolResult<CheckSlotsOutput>;
    toolCalls.push(slotRes);

    if (!slotRes.ok || !slotRes.data) {
      const reply = this.say(
        session,
        lang === 'en'
          ? 'Sorry, I could not check availability right now. Would you like to speak with our staff?'
          : 'Maaf kijiye, main availability check nahi kar pa rahi hoon. Kya main staff se connect kar doon?',
      );
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    if (!slotRes.data.requestedTimeAvailable) {
      draft.slotAvailable = false;
      delete draft.newTime;
      const options = slotRes.data.nearestSlots
        .map((t) => formatTimeForSpeech(t, lang))
        .join(lang === 'en' ? ' or ' : ' ya ');
      const reply = this.say(
        session,
        options
          ? lang === 'en'
            ? `That new slot is not available. Nearest open slots are ${options}. Which one works?`
            : `Woh naya slot available nahi hai. Nearest slots ${options} hain. Kaunsa time theek rahega?`
          : lang === 'en'
            ? 'No slots are available on that date. Would you like to try another date?'
            : 'Us date par koi slot available nahi hai. Kya koi aur date try karein?',
      );
      if (!options) {
        delete draft.newDate;
      }
      return this.buildResult(session, reply, toolCalls, startMs);
    }

    draft.slotAvailable = true;
    const oldDesc =
      draft.date && draft.time
        ? `${formatDateForSpeech(draft.date, business.timezone)} at ${formatTimeForSpeech(draft.time, lang)}`
        : 'your current time';
    const newDesc = `${formatDateForSpeech(draft.newDate, business.timezone)} at ${formatTimeForSpeech(draft.newTime, lang)}`;
    const reply = this.say(
      session,
      lang === 'en'
        ? `Just to confirm, should I move your ${draft.serviceName ?? 'appointment'} from ${oldDesc} to ${newDesc}?`
        : `Confirm karne ke liye, kya main aapka ${draft.serviceName ?? 'appointment'} ${oldDesc} se badal kar ${newDesc} kar doon?`,
    );
    return this.buildResult(session, reply, toolCalls, startMs);
  }

  private async handleHumanHandoff(
    session: CallSession,
    business: BusinessConfig,
    reason: string,
    toolCalls: ToolResult[],
    startMs: number,
  ): Promise<AgentTurnResult> {
    const summary = summarizeSessionForPrompt(session);
    const lang: SupportedLanguage = session.language;

    // On Twilio ConversationRelay, let telephony attempt the real <Dial> transfer first
    // before claiming staff is unavailable or recording a duplicate callback_saved row.
    if (this.deferTransferToTelephony) {
      transitionState(session, 'HUMAN_HANDOFF');
      const reply = this.say(
        session,
        lang === 'en'
          ? 'Sure, I am transferring you to a staff member now. Please hold.'
          : 'Bilkul, main aapko staff member se connect kar rahi hoon. Kripya hold kijiye.',
      );
      return this.buildResult(session, reply, toolCalls, startMs, {
        handoffTriggered: true,
        handoffReason: reason,
        handoffSummary: summary,
      });
    }

    const res = (await this.toolRegistry.execute('request_human', {
      businessId: business.id,
      callSid: session.callSid,
      callerPhone: session.callerPhone,
      reason,
      summary,
    })) as ToolResult<RequestHumanOutput>;
    toolCalls.push(res);

    const status = res.data?.handoff.status ?? 'callback_saved';
    transitionState(session, status === 'transferred' ? 'HUMAN_HANDOFF' : 'CALLBACK_REQUEST');

    const reply =
      status === 'transferred'
        ? this.say(
            session,
            lang === 'en'
              ? 'Sure, I am connecting you to a staff member now. Please hold.'
              : 'Bilkul, main aapko staff member se connect kar rahi hoon. Kripya hold kijiye.',
          )
        : this.say(
            session,
            lang === 'en'
              ? 'Our staff is currently unavailable. I have saved a callback request and they will call you back shortly.'
              : 'Humara staff abhi available nahi hai. Maine aapki callback request save kar li hai, woh aapko jaldi call back karenge.',
          );

    return this.buildResult(session, reply, toolCalls, startMs, {
      handoffTriggered: true,
      handoffReason: reason,
      handoffSummary: summary,
    });
  }

  private say(session: CallSession, rawText: string): string {
    const clean = sanitizeForSpeech(rawText);
    appendMessage(session, 'assistant', clean);
    return clean;
  }

  private buildResult(
    session: CallSession,
    reply: string,
    toolCalls: ToolResult[],
    startMs: number,
    flags: {
      bookingCreated?: boolean;
      bookingRescheduled?: boolean;
      bookingCancelled?: boolean;
      handoffTriggered?: boolean;
      handoffReason?: string;
      handoffSummary?: string;
      emergencyTriggered?: boolean;
    } = {},
  ): AgentTurnResult {
    return {
      reply,
      state: session.state,
      intent: session.intent,
      language: session.language,
      toolCalls,
      ...flags,
      latencyMs: Date.now() - startMs,
    };
  }

  private getBusinessOrThrow(businessId: string): BusinessConfig {
    const business = getBusinessById(businessId);
    if (!business) {
      throw new Error(`Unknown businessId: ${businessId}`);
    }
    return business;
  }

  private stripJsonFence(text: string): string {
    const trimmed = text.trim();
    if (trimmed.startsWith('```')) {
      return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    }
    return trimmed;
  }
}
