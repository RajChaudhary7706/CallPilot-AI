import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';

describe('Stage 7 Dashboard API', () => {
  let app: FastifyInstance;
  let store: MockBusinessStore;

  beforeEach(async () => {
    store = new MockBusinessStore();
    await store.createHandoff({
      businessId: 'style-studio',
      callSid: 'CA_DASH_1',
      callerPhone: '+919876543210',
      reason: 'Need manager help',
      summary: 'Pricing inquiry',
      status: 'callback_saved',
    });

    app = await buildServer({
      store,
      useDatabase: false,
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: 3000,
        HOST: '127.0.0.1',
        GEMINI_MODEL: 'gemini-3.1-flash-lite',
        GEMINI_FALLBACK_MODEL: '',
        TWILIO_VALIDATE_SIGNATURE: false,
        MAX_CALL_DURATION_MS: 300000,
        DASHBOARD_USERNAME: 'admin',
        DASHBOARD_PASSWORD: 'test-password',
        DASHBOARD_TOKEN_SECRET: 'test-secret',
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests to protected dashboard endpoints', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/businesses' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects invalid login credentials', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'wrong' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rate limits repeated login attempts and protects edits', async () => {
    const attempt = () =>
      app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'x' } });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(429);
    const edit = await app.inject({ method: 'PATCH', url: '/api/services/svc-haircut', payload: { priceInr: 1 } });
    expect(edit.statusCode).toBe(401);
  });

  it('logs in and returns businesses and handoffs with valid Bearer token', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'test-password' },
    });
    expect(loginRes.statusCode).toBe(200);
    const { token } = loginRes.json() as { token: string };

    const bizRes = await app.inject({
      method: 'GET',
      url: '/api/businesses',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(bizRes.statusCode).toBe(200);
    expect(bizRes.json().businesses.length).toBe(3);

    const handoffRes = await app.inject({
      method: 'GET',
      url: '/api/handoffs?businessId=style-studio',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(handoffRes.statusCode).toBe(200);
    expect(handoffRes.json().handoffs).toHaveLength(1);
    expect(handoffRes.json().handoffs[0].status).toBe('callback_saved');
  });
});
