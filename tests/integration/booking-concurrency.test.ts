import dotenv from 'dotenv';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaBusinessStore } from '../../src/db/prisma-business-store.js';
import { addDays, formatDateInTimezone, getDayOfWeek } from '../../src/utils/time.js';

dotenv.config();

const hasDatabase = Boolean(process.env['DATABASE_URL']);

function nextBusinessDay(offsetDays = 5): string {
  let candidate = addDays(formatDateInTimezone(new Date(), 'Asia/Kolkata'), offsetDays);
  // TechFix Repair Centre is closed on Sundays.
  while (getDayOfWeek(candidate) === 'sunday') {
    candidate = addDays(candidate, 1);
  }
  return candidate;
}

describe.skipIf(!hasDatabase)('Stage 2 MySQL + Prisma Integration', () => {
  let prisma: PrismaClient;
  let store: PrismaBusinessStore;
  const testDate = nextBusinessDay(5);

  beforeAll(async () => {
    prisma = new PrismaClient();
    store = new PrismaBusinessStore(prisma);
    await prisma.$connect();
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.bookingHistory.deleteMany({
      where: {
        booking: {
          callerPhone: { in: ['+919999000001', '+919999000002'] },
        },
      },
    });
    await prisma.booking.deleteMany({
      where: { callerPhone: { in: ['+919999000001', '+919999000002'] } },
    });
    await prisma.$disconnect();
  });

  it('allows only one simultaneous booking for the same slot', async () => {
    const results = await Promise.allSettled([
      store.createBooking({
        businessId: 'style-studio',
        serviceId: 'svc-haircut',
        customerName: 'Caller One',
        callerPhone: '+919999000001',
        date: testDate,
        time: '11:00',
      }),
      store.createBooking({
        businessId: 'style-studio',
        serviceId: 'svc-haircut',
        customerName: 'Caller Two',
        callerPhone: '+919999000002',
        date: testDate,
        time: '11:00',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('preserves history on reschedule and cancel, and releases slot lock on cancel', async () => {
    const created = await store.createBooking({
      businessId: 'techfix-repair',
      serviceId: 'svc-screen-replacement',
      customerName: 'Aman Test',
      callerPhone: '+919999000001',
      date: testDate,
      time: '12:00',
    });

    const rescheduled = await store.rescheduleBooking({
      businessId: 'techfix-repair',
      bookingId: created.id,
      callerPhone: '+919999000001',
      newDate: testDate,
      newTime: '14:00',
    });
    expect(rescheduled.time).toBe('14:00');

    const cancelled = await store.cancelBooking({
      businessId: 'techfix-repair',
      bookingId: created.id,
      callerPhone: '+919999000001',
    });
    expect(cancelled.status).toBe('cancelled');

    const history = await store.bookingRepo.getHistoryForBooking(created.id);
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.reason)).toEqual(['rescheduled', 'cancelled']);

    // Cancelled slot (14:00) can now be booked again safely.
    const rebooked = await store.createBooking({
      businessId: 'techfix-repair',
      serviceId: 'svc-screen-replacement',
      customerName: 'Second Customer',
      callerPhone: '+919999000002',
      date: testDate,
      time: '14:00',
    });
    expect(rebooked.status).toBe('confirmed');
  });

  it('rejects overlapping bookings of different lengths, even when made simultaneously', async () => {
    const base = { businessId: 'style-studio', date: testDate };
    const results = await Promise.allSettled([
      store.createBooking({ ...base, serviceId: 'svc-hair-spa', customerName: 'Spa', callerPhone: '+919999000001', time: '15:00' }),
      store.createBooking({ ...base, serviceId: 'svc-haircut', customerName: 'Cut', callerPhone: '+919999000002', time: '15:30' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});
