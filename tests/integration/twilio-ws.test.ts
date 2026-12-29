import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/server.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { VoiceAgent } from '../../src/agent/agent.js';
import { MockLlmProvider } from '../mocks/mock-llm-provider.js';

function waitForMessages(
  ws: WebSocket,
  predicate: (messages: Array<Record<string, unknown>>) => boolean,
  timeoutMs = 3000,
): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const messages: Array<Record<string, unknown>> = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for WS messages. Received: ${JSON.stringify(messages)}`));
    }, timeoutMs);

    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
      if (predicate(messages)) {
        clearTimeout(timer);
        resolve(messages);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('Stage 4/5 ConversationRelay Live WebSocket Flow', () => {
  let app: FastifyInstance;
  let wsUrl: string;
  let store: MockBusinessStore;

  beforeAll(async () => {
    store = new MockBusinessStore();
    app = await buildServer({
      store,
      agent: new VoiceAgent({
        llmProvider: new MockLlmProvider(['We offer Haircut, Hair Spa and Facial.']),
        toolRegistry: new ToolRegistry(store),
        store,
        deferTransferToTelephony: true,
      }),
      env: {
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        PORT: 0,
        HOST: '127.0.0.1',
        GEMINI_MODEL: 'gemini-2.5-flash',
        GEMINI_FALLBACK_MODEL: '',
        TWILIO_VALIDATE_SIGNATURE: false,
        MAX_CALL_DURATION_MS: 300000,
        DASHBOARD_USERNAME: 'admin',
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to get server port');
    }
    wsUrl = `ws://127.0.0.1:${addr.port}/twilio/ws`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('handles setup, dynamic language switch, streamed text, interrupt, and handoff end', async () => {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });

    ws.send(
      JSON.stringify({
        type: 'setup',
        sessionId: 'VX_TEST_1',
        callSid: 'CA_WS_TEST_1',
        from: '+919876543210',
        customParameters: { businessId: 'style-studio' },
      }),
    );

    const engReplyPromise = waitForMessages(
      ws,
      (msgs) => msgs.some((m) => m['type'] === 'text' && m['last'] === true),
    );
    ws.send(
      JSON.stringify({
        type: 'prompt',
        voicePrompt: 'I would like to see your services please',
        lang: 'en-IN',
      }),
    );

    const engMsgs = await engReplyPromise;
    expect(engMsgs.every((m) => m['type'] !== 'text' || m['lang'] === 'en-IN')).toBe(true);
    const fullText = engMsgs
      .filter((m) => m['type'] === 'text')
      .map((m) => String(m['token'] ?? ''))
      .join('');
    expect(fullText).toContain('Haircut');

    // Send interrupt & DTMF events cleanly.
    ws.send(JSON.stringify({ type: 'interrupt', utteranceType: 'SPEECH' }));
    ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));

    // Trigger human handoff and verify `end` with handoffData.
    const handoffPromise = waitForMessages(ws, (msgs) => msgs.some((m) => m['type'] === 'end'));
    ws.send(
      JSON.stringify({
        type: 'prompt',
        voicePrompt: 'Please connect me to a human manager',
        lang: 'en-IN',
      }),
    );

    const handoffMsgs = await handoffPromise;
    const endMsg = handoffMsgs.find((m) => m['type'] === 'end');
    expect(endMsg).toBeDefined();
    expect(String(endMsg?.['handoffData'] ?? '')).toContain('style-studio');
    // Twilio speaks the hold message itself, and nothing is recorded until it tries <Dial>.
    expect(handoffMsgs.filter((m) => m['type'] === 'text')).toHaveLength(0);
    expect(store.getCallbackRequests()).toHaveLength(0);

    ws.close();
  });
});
