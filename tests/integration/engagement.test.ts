import { describe, it, expect, vi } from 'vitest';
import { VoiceAgent } from '../../src/agent/agent.js';
import { createCallSession } from '../../src/agent/conversation-state.js';
import { loadEnv } from '../../src/config/env.js';
import { buildServer } from '../../src/server.js';
import { Engagement, type Messenger } from '../../src/services/engagement.js';
import { summariseCall } from '../../src/services/insight.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { addDays, formatDateInTimezone, getDayOfWeek } from '../../src/utils/time.js';
import { MockLlmProvider } from '../mocks/mock-llm-provider.js';

let date = addDays(formatDateInTimezone(new Date()), 2);
if (getDayOfWeek(date) === 'sunday') date = addDays(date, 1);
const owner = '+919876543210';
const waiting = '+919000000002';
const haircut = { businessId: 'style-studio', serviceId: 'svc-haircut', date, time: '11:00' };

function fakeMessenger() {
  const whatsapp = vi.fn(async (_to: string, _body: string) => {});
  const call = vi.fn(async (_to: string, _url: string) => 'CA_OFFER');
  return { whatsapp, call } satisfies Messenger;
}

describe('confirmations and waitlist', () => {
  it('messages the caller, then offers a cancelled slot to the next person waiting', async () => {
    const store = new MockBusinessStore();
    const messenger = fakeMessenger();
    const engagement = new Engagement(store, messenger, 'https://x.example');
    const llm = new MockLlmProvider();
    const agent = new VoiceAgent({ llmProvider: llm, toolRegistry: new ToolRegistry(store), store, engagement });
    const session = createCallSession({ callSid: 'CA_1', businessId: 'style-studio', callerPhone: owner });
    const booking = await store.createBooking({ ...haircut, customerName: 'Raj', callerPhone: owner });
    await store.addToWaitlist({ businessId: 'style-studio', serviceId: 'svc-haircut', date, customerName: 'Meena', callerPhone: waiting });

    llm.push({ tool: 'cancel_booking', args: { bookingId: booking.id } }, 'Confirm?', { tool: 'confirm_action' }, 'Cancelled.');
    await agent.handleUserMessage(session, 'cancel my appointment');
    await agent.handleUserMessage(session, 'yes');

    await vi.waitFor(() => expect(messenger.call).toHaveBeenCalledTimes(1));
    expect(messenger.whatsapp.mock.calls.map((c) => c[0])).toEqual([owner, waiting]);
    expect(messenger.call.mock.calls[0]![0]).toBe(waiting);
    expect(store.waitlist[0]!.status).toBe('offered');
    // The offer call opens with why we rang, and the model is told the same.
    expect(engagement.contextFor('CA_OFFER')?.greeting).toContain('Meena');
    expect(engagement.contextFor('CA_OFFER')?.instruction).toContain('11:00');
  });

  it('keeps working when WhatsApp fails', async () => {
    const store = new MockBusinessStore();
    const messenger = fakeMessenger();
    messenger.whatsapp.mockRejectedValue(new Error('sandbox not joined'));
    const business = await store.getBusiness('style-studio');
    const booking = await store.createBooking({ ...haircut, customerName: 'Raj', callerPhone: owner });
    await expect(new Engagement(store, messenger).onBookingChange({ type: 'booked', business, booking })).resolves.toBeUndefined();
  });
});

describe('owner mode and rating', () => {
  async function server() {
    const store = new MockBusinessStore();
    await store.createBooking({ ...haircut, date: addDays(formatDateInTimezone(new Date()), 1), businessId: 'style-studio', customerName: 'Meena', callerPhone: waiting }).catch(() => {});
    const app = await buildServer({
      store,
      env: loadEnv({ NODE_ENV: 'test', VOICE_MODE: 'gather', CALL_RATING: 'true', OWNER_PHONE: owner, TWILIO_VALIDATE_SIGNATURE: 'false', PUBLIC_BASE_URL: 'https://x.example' }),
    });
    const post = (url: string, payload: Record<string, string>) => app.inject({ method: 'POST', url, payload });
    return { store, app, post };
  }

  it('offers the report only to the owner', async () => {
    const { app, post } = await server();
    const call = { CallSid: 'CA_O', From: owner, To: '+910000000000' };
    expect((await post('/twilio/voice', call)).body).toContain('owner report');
    expect((await post('/twilio/voice', { ...call, From: waiting })).body).not.toContain('owner report');
    const stranger = await post('/twilio/select-business', { ...call, From: waiting, Digits: '9' });
    expect(stranger.body).not.toContain('appointment:');
    const report = await post('/twilio/select-business', { ...call, Digits: '9' });
    expect(report.body).toContain('appointment');
    expect(report.body).toContain('<Hangup');
    await app.close();
  });

  it('asks for a rating after goodbye and saves it', async () => {
    const { store, app, post } = await server();
    const bye = await post('/twilio/gather?businessId=style-studio', { CallSid: 'CA_R', From: waiting, SpeechResult: 'bye' });
    expect(bye.body).toContain('/twilio/rating');
    await post('/twilio/rating', { CallSid: 'CA_R', Digits: '4' });
    await post('/twilio/rating', { CallSid: 'CA_X', Digits: '9' });
    expect([...store.ratings]).toEqual([['CA_R', 4]]);
    await app.close();
  });

  it('protects the new dashboard actions', async () => {
    const { app } = await server();
    for (const url of ['/api/bookings/a/remind', '/api/callbacks/a/call', '/api/calls/a/summarise']) {
      expect((await app.inject({ method: 'POST', url })).statusCode).toBe(401);
    }
    await app.close();
  });
});

describe('call summary', () => {
  it('reads the JSON and rejects anything else', async () => {
    const good = new MockLlmProvider(['```json\n{"wanted":"haircut","outcome":"booked","mood":"happy"}\n```']);
    await expect(summariseCall(good, 'Caller: hi')).resolves.toBe('Wanted: haircut | Outcome: booked | Mood: happy');
    await expect(summariseCall(new MockLlmProvider(['no idea']), 'Caller: hi')).rejects.toThrow();
  });
});
