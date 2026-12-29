import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import twilio from 'twilio';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';

const TEST_AUTH_TOKEN = 'test_twilio_auth_token_12345';
const PUBLIC_BASE_URL = 'https://demo.callpilot.example';

function signWebhook(url: string, params: Record<string, string>): string {
  return twilio.getExpectedTwilioSignature(TEST_AUTH_TOKEN, url, params);
}

describe('Stage 3 Twilio Voice Webhook Integration', () => {
  let app: FastifyInstance;
  let store: MockBusinessStore;

  beforeEach(async () => {
    store = new MockBusinessStore();
    app = await buildServer({
      store,
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: 3000,
        HOST: '127.0.0.1',
        PUBLIC_BASE_URL,
        GEMINI_MODEL: 'gemini-2.5-flash',
        GEMINI_FALLBACK_MODEL: '',
        TWILIO_AUTH_TOKEN: TEST_AUTH_TOKEN,
        TWILIO_VALIDATE_SIGNATURE: true,
        MAX_CALL_DURATION_MS: 300000,
        DASHBOARD_USERNAME: 'admin',
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('responds OK on /health', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });

  it('rejects /twilio/voice when X-Twilio-Signature is missing or invalid', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/twilio/voice',
      payload: {
        CallSid: 'CA_BAD_SIG',
        From: '+919876543210',
        To: '+911100000001',
      },
      headers: {
        'x-twilio-signature': 'invalid-sig',
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('returns ConversationRelay TwiML with hi-IN and en-IN languages for valid signature', async () => {
    const params = {
      CallSid: 'CA_STYLE_1',
      From: '+919876543210',
      To: '+911100000001', // Style Studio
    };
    const sig = signWebhook(`${PUBLIC_BASE_URL}/twilio/voice`, params);

    const res = await app.inject({
      method: 'POST',
      url: '/twilio/voice',
      payload: params,
      headers: { 'x-twilio-signature': sig },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/xml');
    expect(res.body).toContain('<ConversationRelay');
    expect(res.body).toContain('wss://demo.callpilot.example/twilio/ws');
    expect(res.body).toContain('transcriptionLanguage="multi"');
    expect(res.body).toContain('code="hi-IN"');
    expect(res.body).toContain('code="en-IN"');
    expect(res.body).toContain('Style Studio');
  });

  it('returns business selection menu when incoming number is shared', async () => {
    const params = {
      CallSid: 'CA_SHARED_1',
      From: '+919876543210',
      To: '+911199999999', // Shared demo number not pinned to one business
    };
    const sig = signWebhook(`${PUBLIC_BASE_URL}/twilio/voice`, params);

    const res = await app.inject({
      method: 'POST',
      url: '/twilio/voice',
      payload: params,
      headers: { 'x-twilio-signature': sig },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<Gather');
    expect(res.body).toContain('Style Studio');
    expect(res.body).toContain('TechFix Repair Centre');
  });

  it('transfers to staff phone on /twilio/handoff-action and saves callback if unanswered', async () => {
    const handoffParams = {
      CallSid: 'CA_HANDOFF_1',
      From: '+919876543210',
      HandoffData: JSON.stringify({
        reason: 'Customer asked for manager',
        summary: 'Billing question',
        businessId: 'style-studio',
        language: 'hinglish',
      }),
    };
    const handoffSig = signWebhook(`${PUBLIC_BASE_URL}/twilio/handoff-action`, handoffParams);

    const handoffRes = await app.inject({
      method: 'POST',
      url: '/twilio/handoff-action',
      payload: handoffParams,
      headers: { 'x-twilio-signature': handoffSig },
    });

    expect(handoffRes.statusCode).toBe(200);
    expect(handoffRes.body).toContain('<Dial');
    expect(handoffRes.body).toContain('+919800000001');

    const dialParams = {
      CallSid: 'CA_HANDOFF_1',
      From: '+919876543210',
      DialCallStatus: 'no-answer',
    };
    const dialUrl = `${PUBLIC_BASE_URL}/twilio/dial-status?businessId=style-studio&lang=hinglish`;
    const dialSig = signWebhook(dialUrl, dialParams);

    const dialRes = await app.inject({
      method: 'POST',
      url: '/twilio/dial-status?businessId=style-studio&lang=hinglish',
      payload: dialParams,
      headers: { 'x-twilio-signature': dialSig },
    });

    expect(dialRes.statusCode).toBe(200);
    expect(dialRes.body).toContain('callback');
    // The caller is reconnected to the assistant to say when to be called.
    expect(dialRes.body).toContain('<ConversationRelay');
    expect(store.getCallbackRequests()).toHaveLength(1);
    expect(store.getHandoffs().some((h) => h.status === 'callback_saved')).toBe(true);
  });

  it('builds valid TwiML URLs from request headers even without PUBLIC_BASE_URL', async () => {
    const noBaseApp = await buildServer({
      store,
      useDatabase: false,
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: 3000,
        HOST: '127.0.0.1',
        GEMINI_MODEL: 'gemini-3.1-flash-lite',
        GEMINI_FALLBACK_MODEL: '',
        TWILIO_AUTH_TOKEN: TEST_AUTH_TOKEN,
        TWILIO_VALIDATE_SIGNATURE: false,
        MAX_CALL_DURATION_MS: 300000,
        DASHBOARD_USERNAME: 'admin',
      },
    });
    await noBaseApp.ready();
    const res = await noBaseApp.inject({
      method: 'POST',
      url: '/twilio/voice',
      headers: { host: 'proxy.example.com', 'x-forwarded-proto': 'https' },
      payload: { CallSid: 'CA_NOPUB', From: '+919876543210', To: '+911100000001' },
    });
    await noBaseApp.close();

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('wss://proxy.example.com/twilio/ws');
  });
});
