import { describe, it, expect } from 'vitest';
import { buildServer } from '../../src/server.js';
import { loadEnv } from '../../src/config/env.js';
import { VoiceAgent } from '../../src/agent/agent.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { MockLlmProvider } from '../mocks/mock-llm-provider.js';

describe('gather mode (trial accounts)', () => {
  it('answers a call turn by turn without ConversationRelay', async () => {
    const store = new MockBusinessStore();
    const app = await buildServer({
      store,
      agent: new VoiceAgent({ llmProvider: new MockLlmProvider(['जी, किस दिन आना चाहेंगे?']), toolRegistry: new ToolRegistry(store), store, deferTransferToTelephony: true }),
      env: loadEnv({ NODE_ENV: 'test', VOICE_MODE: 'gather', TWILIO_VALIDATE_SIGNATURE: 'false', PUBLIC_BASE_URL: 'https://x.example' }),
    });
    // A call placed by us: the person on the line is `To`.
    const call = { CallSid: 'CA_G', Direction: 'outbound-api', From: '+911100000001', To: '+919876543210' };

    const first = await app.inject({ method: 'POST', url: '/twilio/voice', payload: call });
    expect(first.body).toContain('<Gather');
    expect(first.body).toContain('Style Studio');
    expect(first.body).not.toContain('ConversationRelay');

    const reply = await app.inject({
      method: 'POST',
      url: '/twilio/gather?businessId=style-studio',
      payload: { ...call, SpeechResult: 'मुझे haircut चाहिए' },
    });
    expect(reply.body).toContain('किस दिन');
    expect(reply.body).toContain('<Gather');

    const bye = await app.inject({
      method: 'POST',
      url: '/twilio/gather?businessId=style-studio',
      payload: { ...call, CallSid: 'CA_BYE', SpeechResult: 'कॉल कट कर दीजिए' },
    });
    expect(bye.body).toContain('<Hangup');
    expect(bye.body).not.toContain('<Gather');

    const transfer = await app.inject({
      method: 'POST',
      url: '/twilio/gather?businessId=style-studio',
      payload: { ...call, SpeechResult: 'मुझे किसी इंसान से बात करनी है' },
    });
    expect(transfer.body).toContain('<Dial');

    // Nobody answers: the assistant returns, still without ConversationRelay, to ask when to call.
    const unanswered = await app.inject({
      method: 'POST',
      url: '/twilio/dial-status?businessId=style-studio&lang=hinglish',
      payload: { ...call, DialCallStatus: 'no-answer' },
    });
    expect(unanswered.body).toContain('<Gather');
    expect(unanswered.body).toContain('callback');
    expect(store.getCallbackRequests()[0]?.callerPhone).toBe('+919876543210');
    await app.close();
  });
});
