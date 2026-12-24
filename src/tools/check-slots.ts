import type { ToolResult } from '../types/agent.js';
import { CheckSlotsInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface CheckSlotsOutput {
  date: string;
  serviceId: string;
  availableSlots: string[];
  requestedTimeAvailable: boolean;
  nearestSlots: string[];
}

export async function executeCheckSlots(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<CheckSlotsOutput>> {
  const parsed = CheckSlotsInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'check_slots',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const { businessId, serviceId, date, preferredTime } = parsed.data;
    const availableSlots = await store.getAvailableSlots(businessId, serviceId, date);
    const requestedTimeAvailable = preferredTime
      ? availableSlots.includes(preferredTime)
      : availableSlots.length > 0;
    const nearestSlots = preferredTime
      ? store.findNearestSlots(availableSlots, preferredTime, 2)
      : availableSlots.slice(0, 2);

    return {
      ok: true,
      toolName: 'check_slots',
      data: {
        date,
        serviceId,
        availableSlots,
        requestedTimeAvailable,
        nearestSlots,
      },
    };
  } catch (error) {
    return {
      ok: false,
      toolName: 'check_slots',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
