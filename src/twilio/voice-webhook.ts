import type { FastifyReply, FastifyRequest } from 'fastify';
import { getBusinessById, getBusinessByPhone, listBusinesses } from '../config/businesses.js';
import type { BusinessStore } from '../tools/store.js';
import type { BusinessConfig } from '../types/business.js';
import { buildUrlForPath, validateTwilioWebhookSignature } from './signature.js';
import {
  buildBusinessSelectionTwiML,
  buildConversationRelayTwiML,
  buildStaffTransferTwiML,
  parseHandoffData,
} from './transfer.js';
import { logger } from '../utils/logger.js';
import twilio from 'twilio';
import type { Engagement } from '../services/engagement.js';
import { buildOwnerReport } from '../services/owner-report.js';
import { findKnownCaller, returningGreeting } from '../agent/caller.js';
import { maskPhoneNumber, normalizePhoneNumber } from '../utils/phone.js';
import { getErrorMessage } from '../utils/errors.js';

export interface TwilioWebhookDeps {
  authToken: string;
  validateSignature: boolean;
  publicBaseUrl?: string;
  store: BusinessStore;
  engagement?: Engagement;
  ownerPhone?: string;
  /** Set in gather mode: builds the first TwiML of the call. */
  gatherStart?: (
    req: FastifyRequest,
    business: BusinessConfig,
    callSid: string,
    callerPhone: string,
    greeting?: string,
  ) => string;
}

function normalizeFormBody(body: unknown): Record<string, string> {
  if (!body || typeof body !== 'object') {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') {
      result[k] = v;
    } else if (v !== undefined && v !== null) {
      result[k] = String(v);
    }
  }
  return result;
}

export function createVoiceWebhookHandlers(deps: TwilioWebhookDeps) {
  const sigOpts = {
    authToken: deps.authToken,
    validateEnabled: deps.validateSignature,
    ...(deps.publicBaseUrl ? { publicBaseUrl: deps.publicBaseUrl } : {}),
  };

  const isOwner = (phone: string): boolean =>
    Boolean(deps.ownerPhone) && normalizePhoneNumber(phone) === normalizePhoneNumber(deps.ownerPhone!);

  /** Why we rang, or a welcome back; otherwise the standard greeting applies. */
  async function greetingFor(business: BusinessConfig, callSid: string, phone: string): Promise<string | undefined> {
    const outbound = deps.engagement?.contextFor(callSid);
    if (outbound) return outbound.greeting;
    const known = await findKnownCaller(deps.store, business.id, phone);
    return known ? returningGreeting(business, known) : undefined;
  }

  async function handleIncomingVoice(req: FastifyRequest, reply: FastifyReply) {
    const params = normalizeFormBody(req.body);
    if (!validateTwilioWebhookSignature(req, params, sigOpts)) {
      logger.warn({ path: req.url }, 'Rejected voice webhook with invalid Twilio signature');
      return reply.code(403).send('Forbidden');
    }

    const outbound = params['Direction']?.startsWith('outbound') ?? false;
    const toNumber = (outbound ? params['From'] : params['To']) ?? '';
    const fromNumber = (outbound ? params['To'] : params['From']) ?? '';
    const callSid = params['CallSid'] ?? 'unknown';
    logger.info(
      { callSid, to: maskPhoneNumber(toNumber), from: maskPhoneNumber(fromNumber) },
      'Incoming Twilio voice call',
    );

    // Calls we place ourselves already name their business.
    const requested = (req.query as { businessId?: string } | undefined)?.businessId;
    const matchedBusiness = (requested ? getBusinessById(requested) : undefined) ?? getBusinessByPhone(toNumber);
    const businesses = listBusinesses();

    // If the incoming number maps to a specific business, connect straight to ConversationRelay.
    // Otherwise (shared single Twilio demo number), present a brief business selection menu.
    if (!matchedBusiness && businesses.length > 1) {
      const actionUrl = buildUrlForPath(req, 'https', '/twilio/select-business', deps.publicBaseUrl);
      const xml = buildBusinessSelectionTwiML({ businesses, actionUrl, owner: isOwner(fromNumber) });
      return reply.type('text/xml').send(xml);
    }

    const targetBusiness = matchedBusiness ?? businesses[0]!;
    const wsUrl = buildUrlForPath(req, 'wss', '/twilio/ws', deps.publicBaseUrl);
    const handoffActionUrl = buildUrlForPath(
      req,
      'https',
      '/twilio/handoff-action',
      deps.publicBaseUrl,
    );

    const greeting = await greetingFor(targetBusiness, callSid, fromNumber);
    if (deps.gatherStart) {
      return reply.type('text/xml').send(deps.gatherStart(req, targetBusiness, callSid, fromNumber, greeting));
    }

    const xml = buildConversationRelayTwiML({
      business: targetBusiness,
      ...(greeting ? { welcomeGreeting: greeting } : {}),
      wsUrl,
      handoffActionUrl,
      customParameters: { callerPhone: fromNumber, callSid },
    });
    return reply.type('text/xml').send(xml);
  }

  async function handleSelectBusiness(req: FastifyRequest, reply: FastifyReply) {
    const params = normalizeFormBody(req.body);
    if (!validateTwilioWebhookSignature(req, params, sigOpts)) {
      return reply.code(403).send('Forbidden');
    }

    const businesses = listBusinesses();
    const rawDigit = params['Digits'] ?? '1';
    const digit = Number.parseInt(rawDigit, 10);
    const safeIndex = Number.isInteger(digit) && digit >= 1 && digit <= businesses.length ? digit - 1 : 0;
    const selectedBusiness = businesses[safeIndex] ?? businesses[0]!;
    const fromNumber = (params['Direction']?.startsWith('outbound') ? params['To'] : params['From']) ?? '';
    const callSid = params['CallSid'] ?? 'unknown';

    if (rawDigit === '9' && isOwner(fromNumber)) {
      const response = new twilio.twiml.VoiceResponse();
      response.say({ voice: 'Google.hi-IN-Standard-A', language: 'hi-IN' }, await buildOwnerReport(deps.store, businesses));
      response.hangup();
      return reply.type('text/xml').send(response.toString());
    }

    const wsUrl = buildUrlForPath(req, 'wss', '/twilio/ws', deps.publicBaseUrl);
    const handoffActionUrl = buildUrlForPath(
      req,
      'https',
      '/twilio/handoff-action',
      deps.publicBaseUrl,
    );

    const greeting = await greetingFor(selectedBusiness, callSid, fromNumber);
    if (deps.gatherStart) {
      return reply.type('text/xml').send(deps.gatherStart(req, selectedBusiness, callSid, fromNumber, greeting));
    }

    const xml = buildConversationRelayTwiML({
      business: selectedBusiness,
      ...(greeting ? { welcomeGreeting: greeting } : {}),
      wsUrl,
      handoffActionUrl,
      customParameters: { callerPhone: fromNumber, callSid },
    });
    return reply.type('text/xml').send(xml);
  }

  async function handleHandoffAction(req: FastifyRequest, reply: FastifyReply) {
    const params = normalizeFormBody(req.body);
    if (!validateTwilioWebhookSignature(req, params, sigOpts)) {
      return reply.code(403).send('Forbidden');
    }

    const handoff = parseHandoffData(params['HandoffData']);
    const callSid = params['CallSid'] ?? 'unknown';
    const fromNumber = params['From'] ?? '';

    if (!handoff) {
      logger.info({ callSid }, 'ConversationRelay session ended without handoffData');
      return reply.type('text/xml').send('<Response><Hangup/></Response>');
    }

    const business = getBusinessById(handoff.businessId);
    if (!business) {
      return reply.type('text/xml').send('<Response><Hangup/></Response>');
    }

    logger.info(
      { callSid, businessId: business.id, reason: handoff.reason },
      'Transferring call to staff number after ConversationRelay handoff',
    );

    const dialStatusCallbackUrl = buildUrlForPath(
      req,
      'https',
      `/twilio/dial-status?businessId=${encodeURIComponent(business.id)}&lang=${encodeURIComponent(handoff.language ?? 'hinglish')}`,
      deps.publicBaseUrl,
    );

    // A logging failure must not stop the caller reaching a person.
    await record({
      businessId: business.id,
      callSid,
      callerPhone: fromNumber || '+910000000000',
      reason: handoff.reason,
      summary: handoff.summary,
      status: 'requested',
    });

    if (!business.staffPhone) {
      return reply.type('text/xml').send(await callbackTwiML(req, business.id, callSid, fromNumber, handoff.reason, handoff.language));
    }

    const xml = buildStaffTransferTwiML({
      staffPhone: business.staffPhone,
      dialStatusCallbackUrl,
      ...(handoff.language ? { language: handoff.language } : {}),
    });
    return reply.type('text/xml').send(xml);
  }

  async function handleDialStatusCallback(req: FastifyRequest, reply: FastifyReply) {
    const params = normalizeFormBody(req.body);
    if (!validateTwilioWebhookSignature(req, params, sigOpts)) {
      return reply.code(403).send('Forbidden');
    }

    const dialStatus = (params['DialCallStatus'] ?? '').toLowerCase();
    const callSid = params['CallSid'] ?? 'unknown';
    const fromNumber = (params['Direction']?.startsWith('outbound') ? params['To'] : params['From']) ?? '';
    const query = (req.query ?? {}) as { businessId?: string; lang?: string };
    const business = query.businessId ? getBusinessById(query.businessId) : undefined;

    if (!business || dialStatus === 'completed' || dialStatus === 'answered') {
      logger.info({ callSid, dialStatus }, 'Staff transfer finished');
      if (business) {
        await record({
          businessId: business.id,
          callSid,
          callerPhone: fromNumber || '+910000000000',
          reason: 'Transfer completed',
          summary: `Call connected to staff (${dialStatus}).`,
          status: 'transferred',
        });
      }
      return reply.type('text/xml').send('<Response><Hangup/></Response>');
    }

    logger.warn({ callSid, dialStatus }, 'Staff unanswered; saving callback request');
    const reason = `Staff unavailable (${dialStatus || 'no-answer'})`;
    await record({
      businessId: business.id,
      callSid,
      callerPhone: fromNumber || '+910000000000',
      reason,
      summary: 'Automatic callback after unanswered transfer.',
      status: 'callback_saved',
    });
    return reply.type('text/xml').send(await callbackTwiML(req, business.id, callSid, fromNumber, reason, query.lang));
  }

  async function record(entry: Parameters<BusinessStore['createHandoff']>[0]): Promise<void> {
    try {
      await deps.store.createHandoff(entry);
    } catch (error) {
      logger.error({ callSid: entry.callSid, err: getErrorMessage(error) }, 'Could not record handoff');
    }
  }

  /** Saves the callback, then reconnects the assistant to ask when to call. */
  async function callbackTwiML(
    req: FastifyRequest,
    businessId: string,
    callSid: string,
    fromNumber: string,
    reason: string,
    language?: string,
  ): Promise<string> {
    const business = getBusinessById(businessId)!;
    await deps.store.saveCallbackRequest({
      businessId,
      callSid,
      callerPhone: fromNumber || '+910000000000',
      reason,
    });
    const welcomeGreeting =
      language === 'en'
        ? 'Sorry, our team could not answer. I have saved a callback request. What time should they call you?'
        : 'Sorry, हमारी team अभी phone नहीं उठा पाई। मैंने callback request save कर ली है, आपको किस time call करें?';
    if (deps.gatherStart) return deps.gatherStart(req, business, callSid, fromNumber, welcomeGreeting);
    return buildConversationRelayTwiML({
      business,
      wsUrl: buildUrlForPath(req, 'wss', '/twilio/ws', deps.publicBaseUrl),
      handoffActionUrl: buildUrlForPath(req, 'https', '/twilio/handoff-action', deps.publicBaseUrl),
      welcomeGreeting,
      customParameters: { callerPhone: fromNumber, callSid, mode: 'callback' },
    });
  }

  return {
    handleIncomingVoice,
    handleSelectBusiness,
    handleHandoffAction,
    handleDialStatusCallback,
  };
}
