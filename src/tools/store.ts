import type { BusinessConfig, ServiceDefinition } from '../types/business.js';
import type { BookingRecord, CallbackRequestRecord, HandoffRecord, RepairRecord, WaitlistRecord } from '../types/call.js';

export interface BusinessStore {
  getBusiness(businessId: string): Promise<BusinessConfig>;
  getServices(businessId: string): Promise<ServiceDefinition[]>;
  getAvailableSlots(businessId: string, serviceId: string, date: string): Promise<string[]>;
  findNearestSlots(availableSlots: string[], preferredTime: string, count?: number): string[];
  createBooking(params: {
    businessId: string;
    serviceId: string;
    customerName: string;
    callerPhone: string;
    date: string;
    time: string;
  }): Promise<BookingRecord>;
  findBookingsByPhone(businessId: string, callerPhone: string): Promise<BookingRecord[]>;
  rescheduleBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
    newDate: string;
    newTime: string;
  }): Promise<BookingRecord>;
  cancelBooking(params: {
    businessId: string;
    bookingId: string;
    callerPhone: string;
  }): Promise<BookingRecord>;
  createHandoff(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    summary: string;
    status?: HandoffRecord['status'];
  }): Promise<HandoffRecord>;
  createRepairRequest(params: {
    businessId: string;
    customerName: string;
    callerPhone: string;
    deviceType: string;
    issue: string;
  }): Promise<RepairRecord>;
  findRepairRequests(businessId: string, callerPhone: string): Promise<RepairRecord[]>;
  /** One request per call: saving again updates it (for example with the preferred time). */
  saveCallbackRequest(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    preferredTime?: string;
  }): Promise<CallbackRequestRecord>;
  /** Confirmed appointments that have not started yet, soonest first. */
  listUpcoming(businessId: string): Promise<BookingRecord[]>;
  addToWaitlist(params: Omit<WaitlistRecord, 'id' | 'status'>): Promise<WaitlistRecord>;
  /** People still waiting for this day, first come first. */
  findWaiting(businessId: string, date: string): Promise<WaitlistRecord[]>;
  markWaitlist(id: string, status: WaitlistRecord['status']): Promise<void>;
  saveRating(callSid: string, rating: number): Promise<void>;
}
