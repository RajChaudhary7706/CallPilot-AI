import type { ToolResult } from '../types/agent.js';
import type { BusinessStore } from './store.js';
import { executeGetServices } from './get-services.js';
import { executeCheckSlots } from './check-slots.js';
import { executeCreateBooking } from './create-booking.js';
import { executeFindBookings } from './find-bookings.js';
import { executeRescheduleBooking } from './reschedule-booking.js';
import { executeCancelBooking } from './cancel-booking.js';
import { executeRequestHuman } from './request-human.js';

export type ToolName =
  | 'get_services'
  | 'check_slots'
  | 'create_booking'
  | 'find_bookings'
  | 'reschedule_booking'
  | 'cancel_booking'
  | 'request_human';

export class ToolRegistry {
  constructor(private readonly store: BusinessStore) {}

  public async execute(toolName: ToolName, input: unknown): Promise<ToolResult> {
    switch (toolName) {
      case 'get_services':
        return await executeGetServices(this.store, input);
      case 'check_slots':
        return await executeCheckSlots(this.store, input);
      case 'create_booking':
        return await executeCreateBooking(this.store, input);
      case 'find_bookings':
        return await executeFindBookings(this.store, input);
      case 'reschedule_booking':
        return await executeRescheduleBooking(this.store, input);
      case 'cancel_booking':
        return await executeCancelBooking(this.store, input);
      case 'request_human':
        return await executeRequestHuman(this.store, input);
      default:
        return {
          ok: false,
          toolName: String(toolName),
          error: `Unknown tool: ${String(toolName)}`,
          errorCode: 'UNKNOWN_TOOL',
        };
    }
  }
}
