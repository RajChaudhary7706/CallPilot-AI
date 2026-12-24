import { describe, it, expect, beforeEach } from 'vitest';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import { addDays, formatDateInTimezone } from '../../src/utils/time.js';

describe('Stage 1 Mock Business Tools', () => {
  let store: MockBusinessStore;
  let registry: ToolRegistry;
  const tomorrow = addDays(formatDateInTimezone(new Date(), 'Asia/Kolkata'), 1);

  beforeEach(() => {
    store = new MockBusinessStore();
    registry = new ToolRegistry(store);
  });

  it('lists business-specific services separately', async () => {
    const salon = await registry.execute('get_services', { businessId: 'style-studio' });
    const repair = await registry.execute('get_services', { businessId: 'techfix-repair' });

    expect(salon.ok).toBe(true);
    expect(repair.ok).toBe(true);
    expect(JSON.stringify(salon.data)).toContain('Haircut');
    expect(JSON.stringify(salon.data)).not.toContain('Laptop Repair');
    expect(JSON.stringify(repair.data)).toContain('Laptop Repair');
  });

  it('rejects booking with incomplete information via Zod', async () => {
    const res = await registry.execute('create_booking', {
      businessId: 'style-studio',
      serviceId: 'svc-haircut',
      // missing customerName, callerPhone, date, time
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('INVALID_INPUT');
  });

  it('rejects booking for an invalid service belonging to another business', async () => {
    const res = await registry.execute('create_booking', {
      businessId: 'style-studio',
      serviceId: 'svc-laptop-repair',
      customerName: 'Raj',
      callerPhone: '+919876543210',
      date: tomorrow,
      time: '11:00',
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('SERVICE_NOT_FOUND');
  });

  it('prevents booking an already occupied slot', async () => {
    const first = await registry.execute('create_booking', {
      businessId: 'style-studio',
      serviceId: 'svc-haircut',
      customerName: 'Raj',
      callerPhone: '+919876543210',
      date: tomorrow,
      time: '11:00',
    });
    const second = await registry.execute('create_booking', {
      businessId: 'style-studio',
      serviceId: 'svc-haircut',
      customerName: 'Amit',
      callerPhone: '+919876543211',
      date: tomorrow,
      time: '11:00',
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    expect(second.errorCode).toBe('SLOT_UNAVAILABLE');
  });
});
