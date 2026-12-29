import { describe, it, expect } from 'vitest';
import { findKnownCaller, returningGreeting } from '../../src/agent/caller.js';
import { VoiceAgent } from '../../src/agent/agent.js';
import { createCallSession } from '../../src/agent/conversation-state.js';
import { getBusinessById } from '../../src/config/businesses.js';
import { isOpenAt } from '../../src/services/hours.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { addDays, formatDateInTimezone, getDayOfWeek } from '../../src/utils/time.js';
import { MockLlmProvider } from '../mocks/mock-llm-provider.js';

const salon = getBusinessById('style-studio')!;
const phone = '+919876543210';

async function storeWithBooking() {
  const store = new MockBusinessStore();
  let date = addDays(formatDateInTimezone(new Date()), 1);
  if (getDayOfWeek(date) === 'sunday') date = addDays(date, 1);
  await store.createBooking({ businessId: salon.id, serviceId: 'svc-haircut', customerName: 'सचिन', callerPhone: phone, date, time: '11:00' });
  return store;
}

describe('returning callers', () => {
  it('greets by name and mentions the upcoming appointment', async () => {
    const known = await findKnownCaller(await storeWithBooking(), salon.id, phone);
    const greeting = returningGreeting(salon, known!);
    expect(greeting).toContain('सचिन');
    expect(greeting).toContain('सुबह 11 बजे');
    expect(greeting).toContain('Haircut');
  });

  it('knows nothing about a new number or another business', async () => {
    const store = await storeWithBooking();
    expect(await findKnownCaller(store, salon.id, '+919000000000')).toBeNull();
    expect(await findKnownCaller(store, 'techfix-repair', phone)).toBeNull();
  });

  it('tells the model the name so it does not ask again', async () => {
    const store = await storeWithBooking();
    const llm = new MockLlmProvider(['Sure.']);
    const agent = new VoiceAgent({ llmProvider: llm, toolRegistry: new ToolRegistry(store), store });
    await agent.handleUserMessage(createCallSession({ callSid: 'CA', businessId: salon.id, callerPhone: phone }), 'book another');
    expect(llm.calls[0]!.systemPrompt).toContain('under the name "सचिन"');
  });
});

describe('business hours', () => {
  it('counts a call outside opening hours', () => {
    // Monday 4 January 2027, salon open 10:00 to 20:00 IST.
    expect(isOpenAt(salon.hours, new Date('2027-01-04T11:00:00+05:30'), salon.timezone)).toBe(true);
    expect(isOpenAt(salon.hours, new Date('2027-01-04T22:00:00+05:30'), salon.timezone)).toBe(false);
  });
});
