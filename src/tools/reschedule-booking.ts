import type { BookingRecord } from '../types/call.js';
import type { ToolResult } from '../types/agent.js';
import { RescheduleBookingInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface RescheduleBookingOutput {
  booking: BookingRecord;
}

export async function executeRescheduleBooking(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<RescheduleBookingOutput>> {
  const parsed = RescheduleBookingInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'reschedule_booking',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const booking = await store.rescheduleBooking(parsed.data);
    return { ok: true, toolName: 'reschedule_booking', data: { booking } };
  } catch (error) {
    return {
      ok: false,
      toolName: 'reschedule_booking',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
