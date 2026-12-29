import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { BookingHistoryRecord, BookingRecord } from '../../types/call.js';
import { overlaps, type BusyInterval } from '../../services/slots.js';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { normalizePhoneNumber } from '../../utils/phone.js';
import { formatDateInTimezone, toIsoInIndia } from '../../utils/time.js';

// READ COMMITTED so the overlap query sees bookings committed while we waited for the lock.
const TX_OPTIONS = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };

export function buildSlotLockKey(businessId: string, startsAtIso: string): string {
  return `${businessId}|${startsAtIso}`;
}

function formatTimeInTimezone(date: Date, timezone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

function mapBookingRow(
  row: {
    id: string;
    businessId: string;
    serviceId: string;
    customerName: string;
    callerPhone: string;
    startsAt: Date;
    status: 'confirmed' | 'cancelled';
    createdAt: Date;
    service: { name: string; duration: number; price: number };
  },
  timezone = 'Asia/Kolkata',
): BookingRecord {
  return {
    id: row.id,
    businessId: row.businessId,
    serviceId: row.serviceId,
    serviceName: row.service.name,
    customerName: row.customerName,
    callerPhone: row.callerPhone,
    startsAt: row.startsAt.toISOString(),
    date: formatDateInTimezone(row.startsAt, timezone),
    time: formatTimeInTimezone(row.startsAt, timezone),
    durationMinutes: row.service.duration,
    priceInr: row.service.price,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  );
}

export class BookingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findBusyIntervals(
    businessId: string,
    date: string,
    excludeBookingId?: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<BusyInterval[]> {
    const rows = await client.booking.findMany({
      where: {
        businessId,
        status: 'confirmed',
        startsAt: {
          gte: new Date(`${date}T00:00:00+05:30`),
          lte: new Date(`${date}T23:59:59+05:30`),
        },
        ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
      },
      select: { startsAt: true, service: { select: { duration: true } } },
    });
    return rows.map((r) => ({ start: r.startsAt, durationMinutes: r.service.duration }));
  }

  /**
   * Serialises writers for one business until the transaction ends, so two callers
   * cannot both pass the overlap check for intersecting times.
   */
  private async assertFree(
    tx: Prisma.TransactionClient,
    params: { businessId: string; date: string; startsAt: Date; duration: number; excludeId?: string },
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${params.businessId} FOR UPDATE`;
    const busy = await this.findBusyIntervals(params.businessId, params.date, params.excludeId, tx);
    if (overlaps(params.startsAt, params.duration, busy)) {
      throw new ConflictError('That time is already booked', 'SLOT_UNAVAILABLE');
    }
  }

  public async createAtomic(params: {
    businessId: string;
    serviceId: string;
    customerName: string;
    callerPhone: string;
    date: string;
    time: string;
    timezone?: string;
  }): Promise<BookingRecord> {
    const startsAtIso = toIsoInIndia(params.date, params.time);
    const startsAt = new Date(startsAtIso);
    const slotLockKey = buildSlotLockKey(params.businessId, startsAtIso);
    const normalizedPhone = normalizePhoneNumber(params.callerPhone);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const service = await tx.service.findFirst({
          where: { id: params.serviceId, businessId: params.businessId },
        });
        if (!service) {
          throw new NotFoundError(
            `Service not found for business ${params.businessId}: ${params.serviceId}`,
            'SERVICE_NOT_FOUND',
          );
        }

        await this.assertFree(tx, {
          businessId: params.businessId,
          date: params.date,
          startsAt,
          duration: service.duration,
        });

        return tx.booking.create({
          data: {
            id: `bk_${randomUUID().slice(0, 12)}`,
            businessId: params.businessId,
            serviceId: service.id,
            customerName: params.customerName.trim(),
            callerPhone: normalizedPhone,
            startsAt,
            slotLockKey,
            status: 'confirmed',
          },
          include: { service: { select: { name: true, duration: true, price: true } } },
        });
      }, TX_OPTIONS);

      return mapBookingRow(created, params.timezone);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictError(
          `Slot ${params.time} on ${params.date} is already booked`,
          'SLOT_UNAVAILABLE',
        );
      }
      throw error;
    }
  }

  public async findUpcoming(businessId: string, timezone = 'Asia/Kolkata'): Promise<BookingRecord[]> {
    const rows = await this.prisma.booking.findMany({
      where: { businessId, status: 'confirmed', startsAt: { gt: new Date() } },
      include: { service: { select: { name: true, duration: true, price: true } } },
      orderBy: { startsAt: 'asc' },
      take: 50,
    });
    return rows.map((r) => mapBookingRow(r, timezone));
  }

  public async findByPhone(
    businessId: string,
    callerPhone: string,
    timezone = 'Asia/Kolkata',
  ): Promise<BookingRecord[]> {
    const normalizedPhone = normalizePhoneNumber(callerPhone);
    const rows = await this.prisma.booking.findMany({
      where: {
        businessId,
        callerPhone: normalizedPhone,
        status: 'confirmed',
      },
      include: { service: { select: { name: true, duration: true, price: true } } },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map((r) => mapBookingRow(r, timezone));
  }

  public async rescheduleAtomic(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
    newDate: string;
    newTime: string;
    timezone?: string;
  }): Promise<BookingRecord> {
    const normalizedPhone = normalizePhoneNumber(params.callerPhone);
    const newStartsAtIso = toIsoInIndia(params.newDate, params.newTime);
    const newStartsAt = new Date(newStartsAtIso);
    const newSlotLockKey = buildSlotLockKey(params.businessId, newStartsAtIso);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.booking.findUnique({
          where: { id: params.bookingId },
          include: { service: { select: { name: true, duration: true, price: true } } },
        });

        if (!existing || existing.businessId !== params.businessId) {
          throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
        }
        if (existing.callerPhone !== normalizedPhone) {
          throw new ValidationError('Unauthorized to modify this booking', 'UNAUTHORIZED_BOOKING');
        }
        if (existing.status !== 'confirmed') {
          throw new ConflictError('Only confirmed bookings can be rescheduled', 'INVALID_BOOKING_STATE');
        }

        await this.assertFree(tx, {
          businessId: params.businessId,
          date: params.newDate,
          startsAt: newStartsAt,
          duration: existing.service.duration,
          excludeId: existing.id,
        });

        const oldSnapshot = mapBookingRow(existing, params.timezone);
        await tx.bookingHistory.create({
          data: {
            id: `hist_${randomUUID().slice(0, 12)}`,
            bookingId: existing.id,
            businessId: existing.businessId,
            oldBookingData: oldSnapshot as unknown as object,
            reason: 'rescheduled',
          },
        });

        return tx.booking.update({
          where: { id: existing.id },
          data: {
            startsAt: newStartsAt,
            slotLockKey: newSlotLockKey,
          },
          include: { service: { select: { name: true, duration: true, price: true } } },
        });
      }, TX_OPTIONS);

      return mapBookingRow(updated, params.timezone);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictError(
          `Slot ${params.newTime} on ${params.newDate} is already booked`,
          'SLOT_UNAVAILABLE',
        );
      }
      throw error;
    }
  }

  public async cancelAtomic(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
    timezone?: string;
  }): Promise<BookingRecord> {
    const normalizedPhone = normalizePhoneNumber(params.callerPhone);

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.booking.findUnique({
        where: { id: params.bookingId },
        include: { service: { select: { name: true, duration: true, price: true } } },
      });

      if (!existing || existing.businessId !== params.businessId) {
        throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
      }
      if (existing.callerPhone !== normalizedPhone) {
        throw new ValidationError('Unauthorized to cancel this booking', 'UNAUTHORIZED_BOOKING');
      }
      if (existing.status === 'cancelled') {
        throw new ConflictError('Booking is already cancelled', 'ALREADY_CANCELLED');
      }

      const oldSnapshot = mapBookingRow(existing, params.timezone);
      await tx.bookingHistory.create({
        data: {
          id: `hist_${randomUUID().slice(0, 12)}`,
          bookingId: existing.id,
          businessId: existing.businessId,
          oldBookingData: oldSnapshot as unknown as object,
          reason: 'cancelled',
        },
      });

      return tx.booking.update({
        where: { id: existing.id },
        data: {
          status: 'cancelled',
          slotLockKey: null, // Release DB slot lock so another customer can book it
        },
        include: { service: { select: { name: true, duration: true, price: true } } },
      });
    });

    return mapBookingRow(updated, params.timezone);
  }

  public async getHistoryForBooking(bookingId: string): Promise<BookingHistoryRecord[]> {
    const rows = await this.prisma.bookingHistory.findMany({
      where: { bookingId },
      orderBy: { changedAt: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      bookingId: r.bookingId,
      businessId: r.businessId,
      oldBookingData: r.oldBookingData as unknown as BookingRecord,
      reason: r.reason,
      changedAt: r.changedAt.toISOString(),
    }));
  }
}
