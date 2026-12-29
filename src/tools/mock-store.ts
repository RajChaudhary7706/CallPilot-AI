import { randomUUID } from 'node:crypto';
import type { BusinessConfig, ServiceDefinition } from '../types/business.js';
import type { BookingHistoryRecord, BookingRecord, HandoffRecord } from '../types/call.js';
import type { BusinessStore } from './store.js';
import { getBusinessById } from '../config/businesses.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';
import { normalizePhoneNumber } from '../utils/phone.js';
import { parseTimeToMinutes, toIsoInIndia } from '../utils/time.js';
import { computeFreeSlots } from '../services/slots.js';
import type { CallbackRequestRecord, RepairRecord, WaitlistRecord } from '../types/call.js';

export interface MockStoreOptions {
  initialBookings?: BookingRecord[];
  simulateHumanAvailable?: boolean;
}

export class MockBusinessStore implements BusinessStore {
  private readonly bookings = new Map<string, BookingRecord>();
  private readonly history: BookingHistoryRecord[] = [];
  private readonly handoffs: HandoffRecord[] = [];
  private readonly repairs: RepairRecord[] = [];
  private readonly callbacks = new Map<string, CallbackRequestRecord>();
  private readonly simulateHumanAvailable: boolean;

  constructor(options: MockStoreOptions = {}) {
    this.simulateHumanAvailable = options.simulateHumanAvailable ?? false;
    for (const booking of options.initialBookings ?? []) {
      this.bookings.set(booking.id, { ...booking });
    }
  }

  public getBusinessOrThrow(businessId: string): BusinessConfig {
    const business = getBusinessById(businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${businessId}`, 'BUSINESS_NOT_FOUND');
    }
    return business;
  }

  public async getBusiness(businessId: string): Promise<BusinessConfig> {
    return this.getBusinessOrThrow(businessId);
  }

  public async getServices(businessId: string): Promise<ServiceDefinition[]> {
    return this.getBusinessOrThrow(businessId).services;
  }

  public async getServiceOrThrow(
    businessId: string,
    serviceId: string,
  ): Promise<ServiceDefinition> {
    const service = this.getBusinessOrThrow(businessId).services.find((s) => s.id === serviceId);
    if (!service) {
      throw new NotFoundError(
        `Service not found for business ${businessId}: ${serviceId}`,
        'SERVICE_NOT_FOUND',
      );
    }
    return service;
  }

  public async getAvailableSlots(
    businessId: string,
    serviceId: string,
    date: string,
    excludeBookingId?: string,
  ): Promise<string[]> {
    const business = this.getBusinessOrThrow(businessId);
    const service = await this.getServiceOrThrow(businessId, serviceId);
    const busy = [...this.bookings.values()]
      .filter(
        (b) => b.businessId === businessId && b.status === 'confirmed' && b.id !== excludeBookingId,
      )
      .map((b) => ({ start: new Date(b.startsAt), durationMinutes: b.durationMinutes }));
    return computeFreeSlots(business, service.durationMinutes, date, busy);
  }

  public findNearestSlots(availableSlots: string[], preferredTime: string, count = 2): string[] {
    const target = parseTimeToMinutes(preferredTime);
    return [...availableSlots]
      .sort(
        (a, b) =>
          Math.abs(parseTimeToMinutes(a) - target) - Math.abs(parseTimeToMinutes(b) - target),
      )
      .slice(0, count)
      .sort((a, b) => parseTimeToMinutes(a) - parseTimeToMinutes(b));
  }

  public async createBooking(params: {
    businessId: string;
    serviceId: string;
    customerName: string;
    callerPhone: string;
    date: string;
    time: string;
  }): Promise<BookingRecord> {
    const service = await this.getServiceOrThrow(params.businessId, params.serviceId);
    const available = await this.getAvailableSlots(params.businessId, params.serviceId, params.date);
    if (!available.includes(params.time)) {
      throw new ConflictError(
        `Slot ${params.time} on ${params.date} is not available`,
        'SLOT_UNAVAILABLE',
      );
    }

    const booking: BookingRecord = {
      id: `bk_${randomUUID().slice(0, 8)}`,
      businessId: params.businessId,
      serviceId: service.id,
      serviceName: service.name,
      customerName: params.customerName.trim(),
      callerPhone: normalizePhoneNumber(params.callerPhone),
      startsAt: toIsoInIndia(params.date, params.time),
      date: params.date,
      time: params.time,
      durationMinutes: service.durationMinutes,
      priceInr: service.priceInr,
      status: 'confirmed',
      createdAt: new Date().toISOString(),
    };

    this.bookings.set(booking.id, booking);
    return { ...booking };
  }

  public async findBookingsByPhone(
    businessId: string,
    callerPhone: string,
  ): Promise<BookingRecord[]> {
    this.getBusinessOrThrow(businessId);
    const normalized = normalizePhoneNumber(callerPhone);
    return [...this.bookings.values()]
      .filter(
        (b) =>
          b.businessId === businessId &&
          b.callerPhone === normalized &&
          b.status === 'confirmed',
      )
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((b) => ({ ...b }));
  }

  public async rescheduleBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
    newDate: string;
    newTime: string;
  }): Promise<BookingRecord> {
    const existing = this.bookings.get(params.bookingId);
    const normalizedPhone = normalizePhoneNumber(params.callerPhone);

    if (!existing || existing.businessId !== params.businessId) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }
    if (existing.callerPhone !== normalizedPhone) {
      throw new ValidationError('Unauthorized to modify this booking', 'UNAUTHORIZED_BOOKING');
    }
    if (existing.status !== 'confirmed') {
      throw new ConflictError('Only confirmed bookings can be rescheduled', 'INVALID_BOOKING_STATE');
    }

    const available = await this.getAvailableSlots(
      params.businessId,
      existing.serviceId,
      params.newDate,
      existing.id,
    );
    if (!available.includes(params.newTime)) {
      throw new ConflictError(
        `Slot ${params.newTime} on ${params.newDate} is not available`,
        'SLOT_UNAVAILABLE',
      );
    }

    const oldSnapshot: BookingRecord = { ...existing };
    this.history.push({
      id: `hist_${randomUUID().slice(0, 8)}`,
      bookingId: existing.id,
      businessId: existing.businessId,
      oldBookingData: oldSnapshot,
      reason: 'rescheduled',
      changedAt: new Date().toISOString(),
    });

    const updated: BookingRecord = {
      ...existing,
      date: params.newDate,
      time: params.newTime,
      startsAt: toIsoInIndia(params.newDate, params.newTime),
    };
    this.bookings.set(updated.id, updated);
    return { ...updated };
  }

  public async cancelBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
  }): Promise<BookingRecord> {
    const existing = this.bookings.get(params.bookingId);
    const normalizedPhone = normalizePhoneNumber(params.callerPhone);

    if (!existing || existing.businessId !== params.businessId) {
      throw new NotFoundError('Booking not found', 'BOOKING_NOT_FOUND');
    }
    if (existing.callerPhone !== normalizedPhone) {
      throw new ValidationError('Unauthorized to cancel this booking', 'UNAUTHORIZED_BOOKING');
    }
    if (existing.status === 'cancelled') {
      throw new ConflictError('Booking is already cancelled', 'ALREADY_CANCELLED');
    }

    const oldSnapshot: BookingRecord = { ...existing };
    this.history.push({
      id: `hist_${randomUUID().slice(0, 8)}`,
      bookingId: existing.id,
      businessId: existing.businessId,
      oldBookingData: oldSnapshot,
      reason: 'cancelled',
      changedAt: new Date().toISOString(),
    });

    const updated: BookingRecord = { ...existing, status: 'cancelled' };
    this.bookings.set(updated.id, updated);
    return { ...updated };
  }

  public async createHandoff(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    summary: string;
    status?: HandoffRecord['status'];
  }): Promise<HandoffRecord> {
    this.getBusinessOrThrow(params.businessId);
    const status: HandoffRecord['status'] =
      params.status ?? (this.simulateHumanAvailable ? 'transferred' : 'callback_saved');

    const record: HandoffRecord = {
      id: `ho_${randomUUID().slice(0, 8)}`,
      callSid: params.callSid,
      businessId: params.businessId,
      callerPhone: normalizePhoneNumber(params.callerPhone),
      reason: params.reason,
      summary: params.summary,
      status,
      createdAt: new Date().toISOString(),
    };
    this.handoffs.push(record);
    return { ...record };
  }

  public async createRepairRequest(params: {
    businessId: string;
    customerName: string;
    callerPhone: string;
    deviceType: string;
    issue: string;
  }): Promise<RepairRecord> {
    const record: RepairRecord = {
      ...params,
      id: `rp_${randomUUID().slice(0, 8)}`,
      callerPhone: normalizePhoneNumber(params.callerPhone),
      status: 'received',
      createdAt: new Date().toISOString(),
    };
    this.repairs.push(record);
    return { ...record };
  }

  public async findRepairRequests(businessId: string, callerPhone: string): Promise<RepairRecord[]> {
    const phone = normalizePhoneNumber(callerPhone);
    return this.repairs.filter((r) => r.businessId === businessId && r.callerPhone === phone);
  }

  public async saveCallbackRequest(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    preferredTime?: string;
  }): Promise<CallbackRequestRecord> {
    const previous = this.callbacks.get(params.callSid);
    const preferredTime = params.preferredTime ?? previous?.preferredTime;
    const record: CallbackRequestRecord = {
      id: previous?.id ?? `cb_${randomUUID().slice(0, 8)}`,
      businessId: params.businessId,
      callSid: params.callSid,
      callerPhone: normalizePhoneNumber(params.callerPhone),
      reason: params.reason,
      ...(preferredTime ? { preferredTime } : {}),
      status: 'pending',
      createdAt: previous?.createdAt ?? new Date().toISOString(),
    };
    this.callbacks.set(params.callSid, record);
    return { ...record };
  }

  public getCallbackRequests(): CallbackRequestRecord[] {
    return [...this.callbacks.values()];
  }

  public getRepairRequests(): RepairRecord[] {
    return [...this.repairs];
  }

  public readonly waitlist: WaitlistRecord[] = [];
  public readonly ratings = new Map<string, number>();

  public async listUpcoming(businessId: string): Promise<BookingRecord[]> {
    return [...this.bookings.values()]
      .filter((b) => b.businessId === businessId && b.status === 'confirmed' && new Date(b.startsAt) > new Date())
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  public async addToWaitlist(params: Omit<WaitlistRecord, 'id' | 'status'>): Promise<WaitlistRecord> {
    const record: WaitlistRecord = { ...params, id: `wl_${randomUUID().slice(0, 8)}`, status: 'waiting' };
    this.waitlist.push(record);
    return { ...record };
  }

  public async findWaiting(businessId: string, date: string): Promise<WaitlistRecord[]> {
    return this.waitlist.filter((w) => w.businessId === businessId && w.date === date && w.status === 'waiting');
  }

  public async markWaitlist(id: string, status: WaitlistRecord['status']): Promise<void> {
    const entry = this.waitlist.find((w) => w.id === id);
    if (entry) entry.status = status;
  }

  public async saveRating(callSid: string, rating: number): Promise<void> {
    this.ratings.set(callSid, rating);
  }

  public getBookingHistory(): BookingHistoryRecord[] {
    return [...this.history];
  }

  public getHandoffs(): HandoffRecord[] {
    return [...this.handoffs];
  }
}
