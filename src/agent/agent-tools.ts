/**
 * The tools the model may request. The model supplies only what the caller said;
 * the business and the caller's phone number always come from the server session.
 */
import { z } from 'zod';
import type { ToolDefinition } from './llm-provider.js';
import type { ToolRegistry, ToolName } from '../tools/registry.js';
import type { BusinessStore } from '../tools/store.js';
import type { BusinessConfig, ServiceDefinition } from '../types/business.js';
import type { BookingRecord, CallSession } from '../types/call.js';
import type { ToolResult } from '../types/agent.js';
import { isAffirmative } from './safety.js';
import type { BookingChange } from '../services/engagement.js';
import { isValidDateString, isValidTimeString } from '../utils/time.js';
import { AppError, getErrorMessage } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

const date = z.string().refine(isValidDateString, 'date must be YYYY-MM-DD');
const time = z.string().refine(isValidTimeString, 'time must be HH:mm, 24-hour');
const service = z.string().min(1).describe('Service id or name');
const bookingId = z.string().min(1).describe('From get_booking_status');
const name = z.string().trim().min(2).max(100).describe('Caller name as they said it');

const SCHEMAS = {
  get_business_info: z.object({}),
  check_availability: z.object({ service, date, time: time.optional() }),
  create_booking: z.object({ service, date, time, customerName: name }),
  get_booking_status: z.object({}),
  reschedule_booking: z.object({ bookingId, newDate: date, newTime: time }),
  cancel_booking: z.object({ bookingId }),
  confirm_action: z.object({}),
  transfer_to_human: z.object({ reason: z.string().trim().min(2).max(200) }),
  request_callback: z.object({
    reason: z.string().trim().min(2).max(200),
    preferredTime: z.string().trim().min(2).max(120).describe('When to call back, in the caller\'s words'),
  }),
  create_repair_request: z.object({
    customerName: name,
    deviceType: z.string().trim().min(2).max(80),
    issue: z.string().trim().min(2).max(500),
  }),
  get_repair_status: z.object({}),
  end_call: z.object({}),
  join_waitlist: z.object({ service, date, customerName: name }),
} as const;

type AgentToolName = keyof typeof SCHEMAS;

const DESCRIPTIONS: Record<AgentToolName, string> = {
  get_business_info: 'Current services, prices, hours, address and policies.',
  check_availability: 'Real free appointment times for a service on a date.',
  create_booking: 'Prepare a new appointment. Needs caller confirmation.',
  get_booking_status: "The caller's upcoming appointments.",
  reschedule_booking: 'Prepare moving an appointment. Needs caller confirmation.',
  cancel_booking: 'Prepare cancelling an appointment. Needs caller confirmation.',
  confirm_action: 'Carry out the prepared action after the caller said yes.',
  transfer_to_human: 'Hand the call to a staff member.',
  request_callback: 'Save that staff should call the caller back.',
  create_repair_request: 'Register a device and its problem for repair.',
  get_repair_status: "Status of the caller's registered repairs.",
  join_waitlist: 'When the wanted day or time is full and the caller wants to be rung if it frees up.',
  end_call: 'Say goodbye and hang up. Use when the caller is finished or asks to end the call.',
};

const REPAIR_ONLY = new Set<AgentToolName>(['create_repair_request', 'get_repair_status']);

export function toolDefinitions(business: BusinessConfig): ToolDefinition[] {
  return (Object.keys(SCHEMAS) as AgentToolName[])
    .filter((n) => business.category === 'repair_shop' || !REPAIR_ONLY.has(n))
    .map((n) => {
      const { $schema: _, ...parameters } = z.toJSONSchema(SCHEMAS[n]);
      return { name: n, description: DESCRIPTIONS[n], parameters };
    });
}

export interface ToolContext {
  session: CallSession;
  business: BusinessConfig;
  store: BusinessStore;
  registry: ToolRegistry;
  latestUserText: string;
  /** Effects of this turn that the telephony layer and tests need to know about. */
  effects: {
    bookingCreated?: boolean;
    bookingRescheduled?: boolean;
    bookingCancelled?: boolean;
    handoffReason?: string;
    endCall?: boolean;
  };
  results: ToolResult[];
  onChange?: (change: BookingChange) => void;
}

type Response = Record<string, unknown>;

function findService(business: BusinessConfig, query: string): ServiceDefinition {
  const q = query.trim().toLowerCase();
  const found =
    business.services.find((s) => s.id.toLowerCase() === q || s.name.toLowerCase() === q) ??
    business.services.find((s) => s.aliases.some((a) => a.toLowerCase() === q));
  if (!found) {
    throw new AppError(
      `Unknown service. Offered: ${business.services.map((s) => s.name).join(', ')}`,
      'SERVICE_NOT_FOUND',
    );
  }
  return found;
}

const describeBooking = (b: BookingRecord) => ({
  bookingId: b.id,
  service: b.serviceName,
  date: b.date,
  time: b.time,
  name: b.customerName,
});

/** Runs a registry tool and turns a failure into an exception with its error code. */
async function run<T>(ctx: ToolContext, tool: ToolName, input: Record<string, unknown>): Promise<T> {
  const result = await ctx.registry.execute(tool, { businessId: ctx.business.id, ...input });
  ctx.results.push(result);
  if (!result.ok) throw new AppError(result.error ?? 'Tool failed', result.errorCode ?? 'TOOL_ERROR');
  return result.data as T;
}

async function ownBooking(ctx: ToolContext, id: string): Promise<BookingRecord> {
  const bookings = await ctx.store.findBookingsByPhone(ctx.business.id, ctx.session.callerPhone);
  const booking = bookings.find((b) => b.id === id);
  if (!booking) throw new AppError('No such appointment for this caller', 'BOOKING_NOT_FOUND');
  return booking;
}

async function freeSlots(ctx: ToolContext, serviceId: string, onDate: string, at?: string) {
  return run<{ requestedTimeAvailable: boolean; nearestSlots: string[]; availableSlots: string[] }>(
    ctx,
    'check_slots',
    { serviceId, date: onDate, ...(at ? { preferredTime: at } : {}) },
  );
}

/** Stores the action until the caller agrees. Returns true when it should run now. */
function confirmed(ctx: ToolContext, tool: string, args: Response): boolean {
  const key = JSON.stringify(args);
  const pending = ctx.session.pendingTool;
  if (
    pending?.toolName === tool &&
    JSON.stringify(pending.args) === key &&
    ctx.session.turn > pending.turn &&
    isAffirmative(ctx.latestUserText)
  ) {
    return true;
  }
  ctx.session.pendingTool = { toolName: tool, args, turn: ctx.session.turn };
  return false;
}

async function mutate(ctx: ToolContext, tool: string, args: Response): Promise<Response> {
  const phone = ctx.session.callerPhone;
  if (tool === 'create_booking') {
    const { booking } = await run<{ booking: BookingRecord }>(ctx, 'create_booking', { ...args, callerPhone: phone });
    ctx.effects.bookingCreated = true;
    ctx.onChange?.({ type: 'booked', business: ctx.business, booking });
    return { success: true, booked: describeBooking(booking) };
  }
  // The old time is read first: after a move or cancellation it is free for the waitlist.
  const freed = typeof args['bookingId'] === 'string' ? await ownBooking(ctx, args['bookingId']) : undefined;
  if (tool === 'reschedule_booking') {
    const { booking } = await run<{ booking: BookingRecord }>(ctx, 'reschedule_booking', { ...args, callerPhone: phone });
    ctx.effects.bookingRescheduled = true;
    ctx.onChange?.({ type: 'rescheduled', business: ctx.business, booking, ...(freed ? { freed } : {}) });
    return { success: true, movedTo: describeBooking(booking) };
  }
  const { booking } = await run<{ booking: BookingRecord }>(ctx, 'cancel_booking', { ...args, callerPhone: phone });
  ctx.effects.bookingCancelled = true;
  ctx.onChange?.({ type: 'cancelled', business: ctx.business, booking, ...(freed ? { freed } : {}) });
  return { success: true, cancelled: describeBooking(booking) };
}

const HANDLERS: { [N in AgentToolName]: (ctx: ToolContext, args: z.infer<(typeof SCHEMAS)[N]>) => Promise<Response> } = {
  async get_business_info(ctx) {
    const { name: businessName, address, hours, faqs, services } = ctx.business;
    return { businessName, address, hours, faqs, services };
  },

  async check_availability(ctx, args) {
    const found = findService(ctx.business, args.service);
    const data = await freeSlots(ctx, found.id, args.date, args.time);
    return args.time
      ? { requestedTimeAvailable: data.requestedTimeAvailable, nearestFreeTimes: data.nearestSlots }
      : { freeTimes: data.availableSlots };
  },

  async create_booking(ctx, args) {
    const found = findService(ctx.business, args.service);
    const data = await freeSlots(ctx, found.id, args.date, args.time);
    if (!data.requestedTimeAvailable) {
      return { success: false, error: 'SLOT_UNAVAILABLE', nearestFreeTimes: data.nearestSlots };
    }
    const action = { serviceId: found.id, date: args.date, time: args.time, customerName: args.customerName };
    if (confirmed(ctx, 'create_booking', action)) return finish(ctx);
    return { needs_confirmation: true, details: { service: found.name, priceInr: found.priceInr, ...action } };
  },

  async get_booking_status(ctx) {
    const { bookings } = await run<{ bookings: BookingRecord[] }>(ctx, 'find_bookings', {
      callerPhone: ctx.session.callerPhone,
    });
    return { appointments: bookings.filter((b) => new Date(b.startsAt) > new Date()).map(describeBooking) };
  },

  async reschedule_booking(ctx, args) {
    const booking = await ownBooking(ctx, args.bookingId);
    if (confirmed(ctx, 'reschedule_booking', args)) return finish(ctx);
    return { needs_confirmation: true, from: describeBooking(booking), to: { date: args.newDate, time: args.newTime } };
  },

  async cancel_booking(ctx, args) {
    const booking = await ownBooking(ctx, args.bookingId);
    if (confirmed(ctx, 'cancel_booking', args)) return finish(ctx);
    return { needs_confirmation: true, appointment: describeBooking(booking) };
  },

  async confirm_action(ctx) {
    const pending = ctx.session.pendingTool;
    if (!pending) return { success: false, error: 'NOTHING_TO_CONFIRM' };
    if (ctx.session.turn <= pending.turn || !isAffirmative(ctx.latestUserText)) {
      return { success: false, error: 'NOT_CONFIRMED: read the details back and wait for a clear yes' };
    }
    return finish(ctx);
  },

  async join_waitlist(ctx, args) {
    const found = findService(ctx.business, args.service);
    await ctx.store.addToWaitlist({
      businessId: ctx.business.id,
      serviceId: found.id,
      date: args.date,
      customerName: args.customerName,
      callerPhone: ctx.session.callerPhone,
    });
    return { success: true };
  },

  async end_call(ctx) {
    ctx.effects.endCall = true;
    return { success: true };
  },

  async transfer_to_human(ctx, args) {
    ctx.effects.handoffReason = args.reason;
    return { success: true };
  },

  async request_callback(ctx, args) {
    const saved = await ctx.store.saveCallbackRequest({
      businessId: ctx.business.id,
      callSid: ctx.session.callSid,
      callerPhone: ctx.session.callerPhone,
      reason: args.reason,
      preferredTime: args.preferredTime,
    });
    return { success: true, preferredTime: saved.preferredTime };
  },

  async create_repair_request(ctx, args) {
    const saved = await ctx.store.createRepairRequest({
      businessId: ctx.business.id,
      callerPhone: ctx.session.callerPhone,
      ...args,
    });
    return { success: true, device: saved.deviceType, status: saved.status };
  },

  async get_repair_status(ctx) {
    const repairs = await ctx.store.findRepairRequests(ctx.business.id, ctx.session.callerPhone);
    return { repairs: repairs.map((r) => ({ device: r.deviceType, issue: r.issue, status: r.status })) };
  },
};

async function finish(ctx: ToolContext): Promise<Response> {
  const pending = ctx.session.pendingTool!;
  ctx.session.pendingTool = null; // cleared first so one "yes" can never run an action twice
  return mutate(ctx, pending.toolName, pending.args);
}

export async function executeAgentTool(ctx: ToolContext, toolName: string, rawArgs: unknown): Promise<Response> {
  const started = Date.now();
  const allowed = toolDefinitions(ctx.business).some((t) => t.name === toolName);
  if (!allowed) return { success: false, error: 'UNKNOWN_TOOL' };
  const name = toolName as AgentToolName;

  const parsed = SCHEMAS[name].safeParse(rawArgs);
  if (!parsed.success) {
    return { success: false, error: `INVALID_ARGUMENTS: ${parsed.error.issues.map((i) => i.message).join('; ')}` };
  }

  try {
    const response = await (HANDLERS[name] as (c: ToolContext, a: unknown) => Promise<Response>)(ctx, parsed.data);
    logger.info({ callSid: ctx.session.callSid, tool: name, ms: Date.now() - started, ok: response['success'] !== false }, 'Tool executed');
    return response;
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'TOOL_ERROR';
    logger.warn({ callSid: ctx.session.callSid, tool: name, code, err: getErrorMessage(error) }, 'Tool failed');
    // Database and other internal errors are not repeated to the model.
    return { success: false, error: code, ...(error instanceof AppError ? { message: error.message } : {}) };
  }
}
