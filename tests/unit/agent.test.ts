import { describe, it, expect, beforeEach } from 'vitest';
import { VoiceAgent } from '../../src/agent/agent.js';
import { createCallSession } from '../../src/agent/conversation-state.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { MockLlmProvider } from '../mocks/mock-llm-provider.js';
import { addDays, formatDateInTimezone } from '../../src/utils/time.js';

describe('Stage 1 VoiceAgent Booking Flow', () => {
  let store: MockBusinessStore;
  let registry: ToolRegistry;
  let agent: VoiceAgent;
  const today = formatDateInTimezone(new Date(), 'Asia/Kolkata');
  const day1 = addDays(today, 2);
  const day2 = addDays(today, 3);

  beforeEach(() => {
    store = new MockBusinessStore();
    registry = new ToolRegistry(store);
    agent = new VoiceAgent({ llmProvider: null, toolRegistry: registry });
  });

  it('completes a full booking only after explicit confirmation', async () => {
    const session = createCallSession({
      callSid: 'CA_TEST_1',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });

    const greeting = agent.startSession(session);
    expect(greeting).toContain('Style Studio');
    expect(session.state).toBe('MAIN_MENU');

    const t1 = await agent.handleUserMessage(session, 'Mujhe appointment book karna hai');
    expect(t1.state).toBe('COLLECT_SERVICE');

    const t2 = await agent.handleUserMessage(session, 'Haircut');
    expect(t2.state).toBe('COLLECT_DATE');

    const t3 = await agent.handleUserMessage(session, day1);
    expect(t3.state).toBe('COLLECT_TIME');

    const t4 = await agent.handleUserMessage(session, '11:00');
    expect(t4.state).toBe('COLLECT_CUSTOMER_NAME');

    const t5 = await agent.handleUserMessage(session, 'Raj Chaudhary');
    expect(t5.state).toBe('CONFIRM_BOOKING');
    expect(t5.reply).toContain('Raj Chaudhary');
    // Must NOT have created booking yet before confirmation!
    expect(await store.findBookingsByPhone('style-studio', '+919876543210')).toHaveLength(0);

    const t6 = await agent.handleUserMessage(session, 'Haan confirm kar do');
    expect(t6.state).toBe('COMPLETED');
    expect(t6.bookingCreated).toBe(true);
    expect(await store.findBookingsByPhone('style-studio', '+919876543210')).toHaveLength(1);
  });

  it('preserves service, time, and name when correcting the date', async () => {
    const session = createCallSession({
      callSid: 'CA_TEST_2',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    await agent.handleUserMessage(session, `Haircut book karna hai ${day1} 11:00`);
    const beforeCorrection = await agent.handleUserMessage(session, 'Raj');
    expect(beforeCorrection.state).toBe('CONFIRM_BOOKING');

    const corrected = await agent.handleUserMessage(session, `Nahi ${day1} nahi, ${day2}`);
    expect(corrected.state).toBe('CONFIRM_BOOKING');
    expect(session.bookingDraft.serviceId).toBe('svc-haircut');
    expect(session.bookingDraft.time).toBe('11:00');
    expect(session.bookingDraft.customerName).toBe('Raj');
    expect(session.bookingDraft.date).toBe(day2);
    expect(await store.findBookingsByPhone('style-studio', '+919876543210')).toHaveLength(0);

    const confirmed = await agent.handleUserMessage(session, 'Yes please confirm');
    expect(confirmed.bookingCreated).toBe(true);
    const bookings = await store.findBookingsByPhone('style-studio', '+919876543210');
    expect(bookings[0]?.date).toBe(day2);
    expect(bookings[0]?.time).toBe('11:00');
  });

  it('preserves service, date, and name when correcting the time', async () => {
    const session = createCallSession({
      callSid: 'CA_TEST_3',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    await agent.handleUserMessage(session, `Haircut book karna hai ${day1} 11:00`);
    await agent.handleUserMessage(session, 'Priya');

    const corrected = await agent.handleUserMessage(session, 'Actually make it 4 pm instead');
    expect(corrected.state).toBe('CONFIRM_BOOKING');
    expect(session.bookingDraft.date).toBe(day1);
    expect(session.bookingDraft.time).toBe('16:00');
    expect(session.bookingDraft.customerName).toBe('Priya');
    expect(corrected.language).toBe('en');
  });

  it('never claims success if create_booking fails', async () => {
    // Pre-book 11:00 so it becomes unavailable right before confirmation.
    const session = createCallSession({
      callSid: 'CA_TEST_4',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    await agent.handleUserMessage(session, `Haircut ${day1} 11:00`);
    await agent.handleUserMessage(session, 'Raj');

    // Race condition: another caller books 11:00 before Raj confirms.
    await store.createBooking({
      businessId: 'style-studio',
      serviceId: 'svc-haircut',
      customerName: 'Other Caller',
      callerPhone: '+919800009999',
      date: day1,
      time: '11:00',
    });

    const result = await agent.handleUserMessage(session, 'Yes confirm');
    expect(result.bookingCreated).toBe(false);
    expect(result.reply.toLowerCase()).not.toContain('confirmed');
    expect(result.state).toBe('COLLECT_TIME');
  });

  it('works with injected MockLlmProvider returning valid JSON', async () => {
    const mockLlm = new MockLlmProvider([
      {
        intent: 'book_appointment',
        language: 'hinglish',
        serviceQuery: 'screen replacement',
        date: day1,
        time: '14:00',
        customerName: 'Aman',
      },
    ]);
    const llmAgent = new VoiceAgent({ llmProvider: mockLlm, toolRegistry: registry });
    const session = createCallSession({
      callSid: 'CA_TEST_5',
      businessId: 'techfix-repair',
      callerPhone: '+919876543210',
    });
    llmAgent.startSession(session);

    const turn = await llmAgent.handleUserMessage(session, 'Screen replacement book karni hai');
    expect(turn.state).toBe('CONFIRM_BOOKING');
    expect(mockLlm.calls).toHaveLength(1);
    expect(session.bookingDraft.serviceName).toBe('Screen Replacement');
    expect(session.bookingDraft.customerName).toBe('Aman');
  });

  it('triggers emergency instruction (112) immediately', async () => {
    const session = createCallSession({
      callSid: 'CA_TEST_6',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const turn = await agent.handleUserMessage(session, 'I am having chest pain, this is an emergency');
    expect(turn.emergencyTriggered).toBe(true);
    expect(turn.reply).toContain('112');
  });

  it('completes a full reschedule without creating a duplicate booking', async () => {
    await store.createBooking({
      businessId: 'style-studio',
      serviceId: 'svc-haircut',
      customerName: 'Raj',
      callerPhone: '+919876543210',
      date: day1,
      time: '11:00',
    });

    const session = createCallSession({
      callSid: 'CA_RESCHED_1',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const t1 = await agent.handleUserMessage(session, 'Mujhe apna appointment reschedule karna hai');
    expect(t1.state).toBe('CONFIRM_RESCHEDULE');

    const t2 = await agent.handleUserMessage(session, `${day2} 4 pm`);
    expect(t2.state).toBe('CONFIRM_RESCHEDULE');
    expect(t2.reply).toContain('11');
    expect(t2.reply).toContain('4');
    // Must NOT modify DB before explicit confirmation!
    expect((await store.findBookingsByPhone('style-studio', '+919876543210'))[0]?.time).toBe('11:00');

    const t3 = await agent.handleUserMessage(session, 'Yes confirm');
    expect(t3.bookingRescheduled).toBe(true);
    expect(t3.state).toBe('COMPLETED');
    const after = await store.findBookingsByPhone('style-studio', '+919876543210');
    expect(after).toHaveLength(1); // No duplicate booking created!
    expect(after[0]?.date).toBe(day2);
    expect(after[0]?.time).toBe('16:00');
    expect(store.getBookingHistory()).toHaveLength(1);
    expect(store.getBookingHistory()[0]?.reason).toBe('rescheduled');
  });

  it('disambiguates multiple bookings when cancelling', async () => {
    await store.createBooking({
      businessId: 'style-studio',
      serviceId: 'svc-haircut',
      customerName: 'Raj',
      callerPhone: '+919876543210',
      date: day1,
      time: '11:00',
    });
    await store.createBooking({
      businessId: 'style-studio',
      serviceId: 'svc-facial',
      customerName: 'Raj',
      callerPhone: '+919876543210',
      date: day2,
      time: '14:00',
    });

    const session = createCallSession({
      callSid: 'CA_MULTI_CANCEL',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const t1 = await agent.handleUserMessage(session, 'Cancel my appointment');
    expect(t1.state).toBe('FIND_EXISTING_BOOKING');
    expect(t1.reply).toContain('multiple');

    const t2 = await agent.handleUserMessage(session, '2');
    expect(t2.state).toBe('CONFIRM_CANCELLATION');
    expect(t2.reply).toContain('Facial');

    const t3 = await agent.handleUserMessage(session, 'Yes confirm');
    expect(t3.bookingCancelled).toBe(true);
    const remaining = await store.findBookingsByPhone('style-studio', '+919876543210');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.serviceName).toBe('Haircut');
  });

  it('preserves draft when caller says No without giving a replacement field and allows name correction', async () => {
    const session = createCallSession({
      callSid: 'CA_NO_KEEP',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    await agent.handleUserMessage(session, `Haircut ${day1} 11:00`);
    await agent.handleUserMessage(session, 'Raj');

    const decline = await agent.handleUserMessage(session, 'No wait');
    expect(decline.state).toBe('CONFIRM_BOOKING');
    expect(session.bookingDraft.serviceId).toBe('svc-haircut');
    expect(session.bookingDraft.date).toBe(day1);
    expect(session.bookingDraft.time).toBe('11:00');
    expect(session.bookingDraft.customerName).toBe('Raj');

    const rename = await agent.handleUserMessage(session, 'Actually my name is Vikram');
    expect(rename.state).toBe('CONFIRM_BOOKING');
    expect(session.bookingDraft.customerName).toBe('Vikram');
    expect(rename.reply).toContain('Vikram');
  });
});
