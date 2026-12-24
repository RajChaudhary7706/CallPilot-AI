import type { BookingRecord } from '../types/call.js';
import type { ToolResult } from '../types/agent.js';
import { CancelBookingInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface CancelBookingOutput {
  booking: BookingRecord;
}

export async function executeCancelBooking(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<CancelBookingOutput>> {
  const parsed = CancelBookingInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'cancel_booking',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const booking = await store.cancelBooking(parsed.data);
    return { ok: true, toolName: 'cancel_booking', data: { booking } };
  } catch (error) {
    return {
      ok: false,
      toolName: 'cancel_booking',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
