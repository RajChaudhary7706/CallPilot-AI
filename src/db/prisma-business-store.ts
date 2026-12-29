import type { PrismaClient } from '@prisma/client';
import type { BusinessConfig, ServiceDefinition } from '../types/business.js';
import type { BookingRecord, HandoffRecord } from '../types/call.js';
import type { BusinessStore } from '../tools/store.js';
import { BusinessRepository } from '../db/repositories/business.repository.js';
import { BookingRepository } from '../db/repositories/booking.repository.js';
import { CallRepository } from '../db/repositories/call.repository.js';
import { RequestRepository } from '../db/repositories/request.repository.js';
import { AvailabilityService } from '../services/availability.service.js';
import { BookingService } from '../services/booking.service.js';
import { HandoffService } from '../services/handoff.service.js';
import { NotFoundError } from '../utils/errors.js';
import { randomUUID } from 'node:crypto';
import { normalizePhoneNumber } from '../utils/phone.js';
import type { WaitlistRecord } from '../types/call.js';

export class PrismaBusinessStore implements BusinessStore {
  public readonly businessRepo: BusinessRepository;
  public readonly bookingRepo: BookingRepository;
  public readonly callRepo: CallRepository;
  public readonly requestRepo: RequestRepository;
  public readonly availabilityService: AvailabilityService;
  public readonly bookingService: BookingService;
  public readonly handoffService: HandoffService;

  constructor(private readonly prisma: PrismaClient) {
    this.businessRepo = new BusinessRepository(prisma);
    this.bookingRepo = new BookingRepository(prisma);
    this.callRepo = new CallRepository(prisma);
    this.requestRepo = new RequestRepository(prisma);
    this.availabilityService = new AvailabilityService(this.businessRepo, this.bookingRepo);
    this.bookingService = new BookingService(
      this.businessRepo,
      this.bookingRepo,
      this.availabilityService,
    );
    this.handoffService = new HandoffService(this.businessRepo, this.callRepo);
  }

  public async getBusiness(businessId: string): Promise<BusinessConfig> {
    const biz = await this.businessRepo.findById(businessId);
    if (!biz) {
      throw new NotFoundError(`Business not found: ${businessId}`, 'BUSINESS_NOT_FOUND');
    }
    return biz;
  }

  public async getServices(businessId: string): Promise<ServiceDefinition[]> {
    return this.businessRepo.getServices(businessId);
  }

  public async getAvailableSlots(
    businessId: string,
    serviceId: string,
    date: string,
  ): Promise<string[]> {
    return this.availabilityService.getAvailableSlots(businessId, serviceId, date);
  }

  public findNearestSlots(availableSlots: string[], preferredTime: string, count = 2): string[] {
    return this.availabilityService.findNearestSlots(availableSlots, preferredTime, count);
  }

  public async createBooking(params: {
    businessId: string;
    serviceId: string;
    customerName: string;
    callerPhone: string;
    date: string;
    time: string;
  }): Promise<BookingRecord> {
    return this.bookingService.createBooking(params);
  }

  public async findBookingsByPhone(
    businessId: string,
    callerPhone: string,
  ): Promise<BookingRecord[]> {
    return this.bookingService.findBookingsByPhone(businessId, callerPhone);
  }

  public async rescheduleBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
    newDate: string;
    newTime: string;
  }): Promise<BookingRecord> {
    return this.bookingService.rescheduleBooking(params);
  }

  public async cancelBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
  }): Promise<BookingRecord> {
    return this.bookingService.cancelBooking(params);
  }

  public async createHandoff(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    summary: string;
    status?: HandoffRecord['status'];
  }): Promise<HandoffRecord> {
    return this.handoffService.requestHandoff(params);
  }

  public createRepairRequest(params: Parameters<BusinessStore['createRepairRequest']>[0]) {
    return this.requestRepo.createRepair(params);
  }

  public findRepairRequests(businessId: string, callerPhone: string) {
    return this.requestRepo.findRepairs(businessId, callerPhone);
  }

  public saveCallbackRequest(params: Parameters<BusinessStore['saveCallbackRequest']>[0]) {
    return this.requestRepo.saveCallback(params);
  }

  public async listUpcoming(businessId: string): Promise<BookingRecord[]> {
    const business = await this.getBusiness(businessId);
    return this.bookingRepo.findUpcoming(businessId, business.timezone);
  }

  public async addToWaitlist(params: Omit<WaitlistRecord, 'id' | 'status'>): Promise<WaitlistRecord> {
    const { createdAt: _, ...row } = await this.prisma.waitlistEntry.create({
      data: { ...params, id: `wl_${randomUUID().slice(0, 12)}`, callerPhone: normalizePhoneNumber(params.callerPhone) },
    });
    return row;
  }

  public async findWaiting(businessId: string, date: string): Promise<WaitlistRecord[]> {
    const rows = await this.prisma.waitlistEntry.findMany({
      where: { businessId, date, status: 'waiting' },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(({ createdAt: _, ...row }) => row);
  }

  public async markWaitlist(id: string, status: WaitlistRecord['status']): Promise<void> {
    await this.prisma.waitlistEntry.updateMany({ where: { id }, data: { status } });
  }

  public async saveRating(callSid: string, rating: number): Promise<void> {
    await this.prisma.call.updateMany({ where: { twilioCallSid: callSid }, data: { rating } });
  }
}
