import type { FastifyReply, FastifyRequest } from 'fastify';
import { getBusinessById, getBusinessByPhone, listBusinesses } from '../config/businesses.js';
import type { BusinessStore } from '../tools/store.js';
import { buildUrlForPath, validateTwilioWebhookSignature } from './signature.js';
import {
  buildBusinessSelectionTwiML,
  buildCallbackSavedTwiML,
  buildConversationRelayTwiML,
  buildStaffTransferTwiML,
  parseHandoffData,
} from './transfer.js';
import { logger } from '../utils/logger.js';
import { maskPhoneNumber } from '../utils/phone.js';

export interface TwilioWebhookDeps {
  authToken: string;
  validateSignature: boolean;
  publicBaseUrl?: string;
  store: BusinessStore;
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

  async function handleIncomingVoice(req: FastifyRequest, reply: FastifyReply) {
    const params = normalizeFormBody(req.body);
    if (!validateTwilioWebhookSignature(req, params, sigOpts)) {
      logger.warn({ path: req.url }, 'Rejected voice webhook with invalid Twilio signature');
      return reply.code(403).send('Forbidden');
    }

    const toNumber = params['To'] ?? '';
    const fromNumber = params['From'] ?? '';
    const callSid = params['CallSid'] ?? 'unknown';
    logger.info(
      { callSid, to: maskPhoneNumber(toNumber), from: maskPhoneNumber(fromNumber) },
      'Incoming Twilio voice call',
    );

    const matchedBusiness = getBusinessByPhone(toNumber);
    const businesses = listBusinesses();

    // If the incoming number maps to a specific business, connect straight to ConversationRelay.
    // Otherwise (shared single Twilio demo number), present a brief business selection menu.
    if (!matchedBusiness && businesses.length > 1) {
      const actionUrl = buildUrlForPath(req, 'https', '/twilio/select-business', deps.publicBaseUrl);
      const xml = buildBusinessSelectionTwiML({ businesses, actionUrl });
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

    const xml = buildConversationRelayTwiML({
      business: targetBusiness,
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
    const fromNumber = params['From'] ?? '';
    const callSid = params['CallSid'] ?? 'unknown';

    const wsUrl = buildUrlForPath(req, 'wss', '/twilio/ws', deps.publicBaseUrl);
    const handoffActionUrl = buildUrlForPath(
      req,
      'https',
      '/twilio/handoff-action',
      deps.publicBaseUrl,
    );

    const xml = buildConversationRelayTwiML({
      business: selectedBusiness,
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
      return reply.type('text/xml').send(buildCallbackSavedTwiML(handoff.language));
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

    await deps.store.createHandoff({
      businessId: business.id,
      callSid,
      callerPhone: fromNumber || '+910000000000',
      reason: handoff.reason,
      summary: handoff.summary,
      status: 'requested',
    });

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
    const fromNumber = params['From'] ?? '';
    const query = (req.query ?? {}) as { businessId?: string; lang?: string };

    if (dialStatus === 'completed' || dialStatus === 'answered') {
      logger.info({ callSid, dialStatus }, 'Staff transfer completed');
      if (query.businessId) {
        await deps.store.createHandoff({
          businessId: query.businessId,
          callSid,
          callerPhone: fromNumber || '+910000000000',
          reason: 'Transfer completed',
          summary: `Call successfully connected to staff (${dialStatus}).`,
          status: 'transferred',
        });
      }
      return reply.type('text/xml').send('<Response><Hangup/></Response>');
    }

    logger.warn({ callSid, dialStatus }, 'Staff unanswered; saving callback request');
    if (query.businessId) {
      await deps.store.createHandoff({
        businessId: query.businessId,
        callSid,
        callerPhone: fromNumber || '+910000000000',
        reason: `Staff unavailable (${dialStatus || 'no-answer'})`,
        summary: 'Automatic callback created after unanswered transfer attempt.',
        status: 'callback_saved',
      });
    }

    return reply.type('text/xml').send(buildCallbackSavedTwiML(query.lang));
  }

  return {
    handleIncomingVoice,
    handleSelectBusiness,
    handleHandoffAction,
    handleDialStatusCallback,
  };
}
