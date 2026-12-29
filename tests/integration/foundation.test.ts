import { describe, it, expect } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { buildServer } from '../../src/server.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';

const testEnv = () => loadEnv({ NODE_ENV: 'test' });

describe('environment validation', () => {
  it('treats blank values as unset', () => {
    expect(loadEnv({ NODE_ENV: 'test', PUBLIC_BASE_URL: '', PORT: '' }).PORT).toBe(3000);
  });

  it('rejects an invalid port', () => {
    expect(() => loadEnv({ PORT: 'abc' })).toThrow(/Invalid environment/);
  });

  it('refuses to run production without a database and Twilio token', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL.*TWILIO_AUTH_TOKEN/);
  });
});

describe('server foundation', () => {
  it('reports healthy', async () => {
    const app = await buildServer({ env: testEnv(), store: new MockBusinessStore() });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', storeType: 'mock' });
    await app.close();
  });

  it('answers a failing Twilio webhook with spoken TwiML and hides details elsewhere', async () => {
    const app = await buildServer({ env: testEnv(), store: new MockBusinessStore() });
    const fail = async () => {
      throw new Error('secret internal detail');
    };
    app.get('/twilio/boom', fail);
    app.get('/api/boom', fail);

    const twilioRes = await app.inject({ method: 'GET', url: '/twilio/boom' });
    expect(twilioRes.statusCode).toBe(200);
    expect(twilioRes.body).toContain('<Say');

    const apiRes = await app.inject({ method: 'GET', url: '/api/boom' });
    expect(apiRes.statusCode).toBe(500);
    expect(apiRes.body).not.toContain('secret');
    await app.close();
  });
});
