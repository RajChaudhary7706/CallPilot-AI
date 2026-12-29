import type { BookingRecord } from '../types/call.js';
import type { BusinessRepository } from '../db/repositories/business.repository.js';
import type { BookingRepository } from '../db/repositories/booking.repository.js';
import type { AvailabilityService } from './availability.service.js';
import { ConflictError, NotFoundError } from '../utils/errors.js';

export class BookingService {
  constructor(
    private readonly businessRepo: BusinessRepository,
    private readonly bookingRepo: BookingRepository,
    private readonly availabilityService: AvailabilityService,
  ) {}

  public async createBooking(params: {
    businessId: string;
    serviceId: string;
    customerName: string;
    callerPhone: string;
    date: string;
    time: string;
  }): Promise<BookingRecord> {
    const business = await this.businessRepo.findById(params.businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${params.businessId}`, 'BUSINESS_NOT_FOUND');
    }

    const available = await this.availabilityService.getAvailableSlots(
      params.businessId,
      params.serviceId,
      params.date,
    );
    if (!available.includes(params.time)) {
      throw new ConflictError(
        `Slot ${params.time} on ${params.date} is not available`,
        'SLOT_UNAVAILABLE',
      );
    }

    // Re-enforced atomically at the DB level via unique slot_lock_key inside a transaction.
    return this.bookingRepo.createAtomic({
      ...params,
      timezone: business.timezone,
    });
  }

  public async findBookingsByPhone(
    businessId: string,
    callerPhone: string,
  ): Promise<BookingRecord[]> {
    const business = await this.businessRepo.findById(businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${businessId}`, 'BUSINESS_NOT_FOUND');
    }
    return this.bookingRepo.findByPhone(businessId, callerPhone, business.timezone);
  }

  public async rescheduleBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
    newDate: string;
    newTime: string;
  }): Promise<BookingRecord> {
    const business = await this.businessRepo.findById(params.businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${params.businessId}`, 'BUSINESS_NOT_FOUND');
    }

    const existing = (await this.bookingRepo.findByPhone(params.businessId, params.callerPhone)).find(
      (b) => b.id === params.bookingId,
    );
    if (existing) {
      const free = await this.availabilityService.getAvailableSlots(
        params.businessId,
        existing.serviceId,
        params.newDate,
        existing.id,
      );
      if (!free.includes(params.newTime)) {
        throw new ConflictError('That time is not available', 'SLOT_UNAVAILABLE');
      }
    }

    return this.bookingRepo.rescheduleAtomic({
      ...params,
      timezone: business.timezone,
    });
  }

  public async cancelBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
  }): Promise<BookingRecord> {
    const business = await this.businessRepo.findById(params.businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${params.businessId}`, 'BUSINESS_NOT_FOUND');
    }

    return this.bookingRepo.cancelAtomic({
      ...params,
      timezone: business.timezone,
    });
  }
}
