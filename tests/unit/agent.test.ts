import { describe, it, expect, beforeEach } from 'vitest';
import { VoiceAgent } from '../../src/agent/agent.js';
import { createCallSession } from '../../src/agent/conversation-state.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { CallSession } from '../../src/types/call.js';
import { LlmProviderError } from '../../src/utils/errors.js';
import { addDays, formatDateInTimezone, getDayOfWeek } from '../../src/utils/time.js';
import { MockLlmProvider } from '../mocks/mock-llm-provider.js';

const today = formatDateInTimezone(new Date());
let date = addDays(today, 2);
if (getDayOfWeek(date) === 'sunday') date = addDays(date, 1);
const caller = '+919876543210';
const booking = { service: 'Haircut', date, time: '11:00', customerName: 'Raj' };

let store: MockBusinessStore;
let llm: MockLlmProvider;
let agent: VoiceAgent;
let session: CallSession;

function setup(businessId = 'style-studio', deferTransferToTelephony = false) {
  store = new MockBusinessStore();
  llm = new MockLlmProvider();
  agent = new VoiceAgent({ llmProvider: llm, toolRegistry: new ToolRegistry(store), store, deferTransferToTelephony });
  session = createCallSession({ callSid: 'CA_1', businessId, callerPhone: caller });
}
const bookings = () => store.findBookingsByPhone(session.businessId, caller);
const say = (text: string) => agent.handleUserMessage(session, text);

describe('booking confirmation gate', () => {
  beforeEach(() => setup());

  async function propose() {
    llm.push({ tool: 'create_booking', args: booking }, 'Shall I confirm?');
    await say('Book a haircut at 11, my name is Raj');
    expect(llm.lastToolResponse()).toMatchObject({ needs_confirmation: true });
    expect(await bookings()).toHaveLength(0);
  }

  it.each(['yes please', 'haan kar do', 'हाँ, कर दीजिए'])('books after "%s"', async (yes) => {
    await propose();
    llm.push({ tool: 'confirm_action' }, 'Done.');
    const turn = await say(yes);
    expect(turn.bookingCreated).toBe(true);
    expect(await bookings()).toHaveLength(1);
  });

  it.each(['no', 'नहीं', 'ruko', 'yes but not that time', 'what is the price'])('does not book after "%s"', async (answer) => {
    await propose();
    llm.push({ tool: 'confirm_action' }, 'Okay.');
    const turn = await say(answer);
    expect(turn.bookingCreated).toBeUndefined();
    expect(await bookings()).toHaveLength(0);
  });

  it('cannot confirm in the same turn it was proposed, even if the caller said yes', async () => {
    llm.push({ tool: 'create_booking', args: booking }, { tool: 'confirm_action' }, 'Shall I?');
    await say('yes book a haircut at 11 for Raj');
    expect(await bookings()).toHaveLength(0);
  });

  it('runs a confirmed action only once', async () => {
    await propose();
    llm.push({ tool: 'confirm_action' }, { tool: 'confirm_action' }, 'Done.');
    await say('yes');
    expect(await bookings()).toHaveLength(1);
    expect(llm.lastToolResponse()).toMatchObject({ error: 'NOTHING_TO_CONFIRM' });
  });

  it('still reports a saved booking when the model fails straight afterwards', async () => {
    await propose();
    llm.push({ tool: 'confirm_action' }, new LlmProviderError('quota'));
    const turn = await say('yes');
    expect(turn.bookingCreated).toBe(true);
    expect(turn.reply.toLowerCase()).toContain('confirm');
  });

  it('reports a slot that someone else took in the meantime', async () => {
    await propose();
    await store.createBooking({ businessId: 'style-studio', serviceId: 'svc-haircut', customerName: 'Other', callerPhone: '+919000000000', date, time: '11:00' });
    llm.push({ tool: 'confirm_action' }, 'Sorry, taken.');
    const turn = await say('yes');
    expect(turn.bookingCreated).toBeUndefined();
    expect(llm.lastToolResponse()).toMatchObject({ success: false, error: 'SLOT_UNAVAILABLE' });
  });

  it('reschedules and cancels only the caller\'s own appointment', async () => {
    const mine = await store.createBooking({ businessId: 'style-studio', serviceId: 'svc-haircut', customerName: 'Raj', callerPhone: caller, date, time: '11:00' });
    const theirs = await store.createBooking({ businessId: 'style-studio', serviceId: 'svc-haircut', customerName: 'Other', callerPhone: '+919000000000', date, time: '12:00' });

    llm.push({ tool: 'cancel_booking', args: { bookingId: theirs.id } }, 'Not found.');
    await say('cancel that');
    expect(llm.lastToolResponse()).toMatchObject({ error: 'BOOKING_NOT_FOUND' });

    llm.push({ tool: 'reschedule_booking', args: { bookingId: mine.id, newDate: date, newTime: '15:00' } }, 'Confirm?');
    await say('move mine to 3 pm');
    llm.push({ tool: 'confirm_action' }, 'Moved.');
    expect((await say('yes')).bookingRescheduled).toBe(true);

    llm.push({ tool: 'cancel_booking', args: { bookingId: mine.id } }, 'Confirm?');
    await say('cancel it');
    llm.push({ tool: 'confirm_action' }, 'Cancelled.');
    expect((await say('yes cancel it')).bookingCancelled).toBe(true);
    expect(await bookings()).toHaveLength(0);
  });
});

describe('arguments and tools', () => {
  beforeEach(() => setup());

  it('rejects bad arguments and unknown services', async () => {
    llm.push({ tool: 'check_availability', args: { service: 'Haircut', date: 'tomorrow' } }, 'Which date?');
    await say('is tomorrow free');
    expect(String(llm.lastToolResponse()['error'])).toContain('INVALID_ARGUMENTS');

    llm.push({ tool: 'check_availability', args: { service: 'Massage', date } }, 'No massage.');
    await say('massage?');
    expect(llm.lastToolResponse()).toMatchObject({ error: 'SERVICE_NOT_FOUND' });
  });

  it('offers repair tools only to the repair shop', async () => {
    llm.push('Hi');
    await say('hello there');
    expect(llm.calls[0]!.tools).not.toContain('create_repair_request');

    setup('techfix-repair');
    llm.push(
      { tool: 'create_repair_request', args: { customerName: 'Raj', deviceType: 'Phone', issue: 'Cracked screen' } },
      'Registered.',
      { tool: 'get_repair_status' },
      'Received.',
    );
    await say('my phone screen is cracked');
    await say('what is the status');
    expect(llm.lastToolResponse()).toMatchObject({ repairs: [{ device: 'Phone', status: 'received' }] });
    expect(llm.calls[0]!.systemPrompt).toContain('TechFix');
    expect(llm.calls[0]!.systemPrompt).not.toContain('Haircut');
  });
});

describe('ending the call', () => {
  beforeEach(() => setup());

  it.each(['नहीं हो गया मेरा काम फोन रख दीजिए आप?', 'कॉल कट कर दीजिए आप?', 'call cut kar do', 'please hang up', 'ok bye'])(
    'hangs up on "%s" without asking the model',
    async (text) => {
      const turn = await say(text);
      expect(turn.endCall).toBe(true);
      expect(llm.calls).toHaveLength(0);
    },
  );

  it.each(["don't hang up", 'फोन मत रख दीजिए', 'मेरा phone कट गया था', 'bye the way, what is the price'])(
    'stays on the line for "%s"',
    async (text) => {
      llm.push('Sure.');
      expect((await say(text)).endCall).toBeUndefined();
    },
  );

  it('hangs up when the model decides the caller is finished', async () => {
    llm.push({ tool: 'end_call' });
    const turn = await say('that is all I needed, thanks');
    expect(turn.endCall).toBe(true);
    expect(turn.reply.toLowerCase()).toContain('goodbye');
  });
});

describe('safety and handoff', () => {
  beforeEach(() => setup());

  it.each(['I want to hurt myself', 'मुझे सीने में दर्द है', 'एम्बुलेंस बुलाओ'])('sends "%s" to 112 without asking the model', async (text) => {
    const turn = await say(text);
    expect(turn.emergencyTriggered).toBe(true);
    expect(turn.reply).toContain('112');
    expect(llm.calls).toHaveLength(0);
  });

  it('does not treat "one person" as a request for a human', async () => {
    llm.push('Sure.');
    expect((await say('haircut for one person')).handoffTriggered).toBeUndefined();
  });

  it.each(['I want to talk to a human manager', 'मुझे किसी इंसान से बात करनी है'])('saves a callback for "%s" when nobody can be dialled', async (text) => {
    const turn = await say(text);
    expect(turn.callbackSaved).toBe(true);
    expect(store.getCallbackRequests()).toHaveLength(1);
  });

  it('adds the preferred time to the same callback request', async () => {
    await say('connect me to a staff member');
    llm.push({ tool: 'request_callback', args: { reason: 'Wants staff', preferredTime: 'after 5 pm' } }, 'Noted.');
    await say('after 5 pm');
    expect(store.getCallbackRequests()).toMatchObject([{ preferredTime: 'after 5 pm' }]);
  });

  it('apologises once, then hands off when the model keeps failing', async () => {
    llm.push(new LlmProviderError('down'), new LlmProviderError('down'));
    const first = await say('book something');
    expect(first.callbackSaved).toBeUndefined();
    const second = await say('hello?');
    expect(second.callbackSaved).toBe(true);
  });

  it('sends nothing for an interrupted turn', async () => {
    const controller = new AbortController();
    controller.abort();
    llm.push('stale');
    const turn = await agent.handleUserMessage(session, 'tell me prices', controller.signal);
    expect(turn).toMatchObject({ interrupted: true, reply: '' });
  });
});
