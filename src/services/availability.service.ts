import type { BusinessRepository } from '../db/repositories/business.repository.js';
import type { BookingRepository } from '../db/repositories/booking.repository.js';
import { NotFoundError } from '../utils/errors.js';
import {
  formatMinutesToTime,
  getDayOfWeek,
  parseTimeToMinutes,
} from '../utils/time.js';

export class AvailabilityService {
  constructor(
    private readonly businessRepo: BusinessRepository,
    private readonly bookingRepo: BookingRepository,
  ) {}

  public async getAvailableSlots(
    businessId: string,
    serviceId: string,
    date: string,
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

    const dayOfWeek = getDayOfWeek(date);
    const range = business.hours[dayOfWeek];
    if (!range) {
      return [];
    }

    const occupied = await this.bookingRepo.findConfirmedTimesForDate(
      businessId,
      date,
      business.timezone,
    );

    const openMin = parseTimeToMinutes(range.open);
    const closeMin = parseTimeToMinutes(range.close);
    const step = service.durationMinutes;

    const slots: string[] = [];
    for (let t = openMin; t + step <= closeMin; t += step) {
      const slotTime = formatMinutesToTime(t);
      if (!occupied.has(slotTime)) {
        slots.push(slotTime);
      }
    }
    return slots;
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
