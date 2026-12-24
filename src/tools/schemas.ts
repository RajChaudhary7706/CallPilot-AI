import { z } from 'zod';
import { isValidDateString, isValidTimeString } from '../utils/time.js';

export const GetServicesInputSchema = z.object({
  businessId: z.string().min(1),
});

export const CheckSlotsInputSchema = z.object({
  businessId: z.string().min(1),
  serviceId: z.string().min(1),
  date: z.string().refine(isValidDateString, 'Date must be YYYY-MM-DD'),
  preferredTime: z.string().refine(isValidTimeString, 'Time must be HH:mm').optional(),
});

export const CreateBookingInputSchema = z.object({
  businessId: z.string().min(1),
  serviceId: z.string().min(1),
  customerName: z.string().trim().min(2).max(100),
  callerPhone: z.string().trim().min(6).max(20),
  date: z.string().refine(isValidDateString, 'Date must be YYYY-MM-DD'),
  time: z.string().refine(isValidTimeString, 'Time must be HH:mm'),
});

export const FindBookingsInputSchema = z.object({
  businessId: z.string().min(1),
  callerPhone: z.string().trim().min(6).max(20),
});

export const RescheduleBookingInputSchema = z.object({
  businessId: z.string().min(1),
  bookingId: z.string().min(1),
  callerPhone: z.string().trim().min(6).max(20),
  newDate: z.string().refine(isValidDateString, 'Date must be YYYY-MM-DD'),
  newTime: z.string().refine(isValidTimeString, 'Time must be HH:mm'),
});

export const CancelBookingInputSchema = z.object({
  businessId: z.string().min(1),
  bookingId: z.string().min(1),
  callerPhone: z.string().trim().min(6).max(20),
});

export const RequestHumanInputSchema = z.object({
  businessId: z.string().min(1),
  callSid: z.string().min(1),
  callerPhone: z.string().trim().min(6).max(20),
  reason: z.string().trim().min(2).max(200),
  summary: z.string().trim().min(2).max(500),
});

export type GetServicesInput = z.infer<typeof GetServicesInputSchema>;
export type CheckSlotsInput = z.infer<typeof CheckSlotsInputSchema>;
export type CreateBookingInput = z.infer<typeof CreateBookingInputSchema>;
export type FindBookingsInput = z.infer<typeof FindBookingsInputSchema>;
export type RescheduleBookingInput = z.infer<typeof RescheduleBookingInputSchema>;
export type CancelBookingInput = z.infer<typeof CancelBookingInputSchema>;
export type RequestHumanInput = z.infer<typeof RequestHumanInputSchema>;
