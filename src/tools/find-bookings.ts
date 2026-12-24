import type { BookingRecord } from '../types/call.js';
import type { ToolResult } from '../types/agent.js';
import { FindBookingsInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface FindBookingsOutput {
  bookings: BookingRecord[];
}

export async function executeFindBookings(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<FindBookingsOutput>> {
  const parsed = FindBookingsInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'find_bookings',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const bookings = await store.findBookingsByPhone(parsed.data.businessId, parsed.data.callerPhone);
    return { ok: true, toolName: 'find_bookings', data: { bookings } };
  } catch (error) {
    return {
      ok: false,
      toolName: 'find_bookings',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
