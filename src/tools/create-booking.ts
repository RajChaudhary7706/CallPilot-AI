import type { BookingRecord } from '../types/call.js';
import type { ToolResult } from '../types/agent.js';
import { CreateBookingInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface CreateBookingOutput {
  booking: BookingRecord;
}

export async function executeCreateBooking(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<CreateBookingOutput>> {
  const parsed = CreateBookingInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'create_booking',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const booking = await store.createBooking(parsed.data);
    return { ok: true, toolName: 'create_booking', data: { booking } };
  } catch (error) {
    return {
      ok: false,
      toolName: 'create_booking',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
