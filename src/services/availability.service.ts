import type { BusinessRepository } from '../db/repositories/business.repository.js';
import type { BookingRepository } from '../db/repositories/booking.repository.js';
import { NotFoundError } from '../utils/errors.js';
import { parseTimeToMinutes } from '../utils/time.js';
import { computeFreeSlots } from './slots.js';

export class AvailabilityService {
  constructor(
    private readonly businessRepo: BusinessRepository,
    private readonly bookingRepo: BookingRepository,
  ) {}

  public async getAvailableSlots(
    businessId: string,
    serviceId: string,
    date: string,
    excludeBookingId?: string,
  ): Promise<string[]> {
    const business = await this.businessRepo.findById(businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${businessId}`, 'BUSINESS_NOT_FOUND');
    }

    const service = business.services.find((s) => s.id === serviceId);
    if (!service) {
      throw new NotFoundError(
        `Service not found for business ${businessId}: ${serviceId}`,
        'SERVICE_NOT_FOUND',
      );
    }

    const busy = await this.bookingRepo.findBusyIntervals(businessId, date, excludeBookingId);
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
}
