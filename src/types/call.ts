import type { Message } from '../agent/llm-provider.js';

export type SupportedLanguage = 'hi' | 'en' | 'hinglish';

export interface PendingToolOperation {
  toolName: string;
  args: Record<string, unknown>;
  /** Caller turn on which it was proposed; it can only run on a later one. */
  turn: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
}

export interface BookingRecord {
  id: string;
  businessId: string;
  serviceId: string;
  serviceName: string;
  customerName: string;
  callerPhone: string;
  startsAt: string; // ISO string
  date: string; // YYYY-MM-DD in business timezone
  time: string; // HH:mm in business timezone
  durationMinutes: number;
  priceInr: number;
  status: 'confirmed' | 'cancelled';
  createdAt: string;
}

export interface BookingHistoryRecord {
  id: string;
  bookingId: string;
  businessId: string;
  oldBookingData: BookingRecord;
  reason: 'cancelled' | 'rescheduled';
  changedAt: string;
}

export interface HandoffRecord {
  id: string;
  callSid: string;
  businessId: string;
  callerPhone: string;
  reason: string;
  summary: string;
  status: 'requested' | 'transferred' | 'callback_saved';
  createdAt: string;
}

export interface CallSession {
  callSid: string;
  businessId: string;
  callerPhone: string;
  language: SupportedLanguage;
  turn: number;
  pendingTool: PendingToolOperation | null;
  history: ChatMessage[];
  /** What the model sees, including tool calls and results. */
  transcript: Message[];
  failedAttempts: number;
  startedAt: string;
  /** From this caller's earlier bookings. `null` means looked up and unknown. */
  callerName?: string | null;
}

export type RepairStatus = 'received' | 'in_progress' | 'ready' | 'delivered' | 'cancelled';

export interface RepairRecord {
  id: string;
  businessId: string;
  customerName: string;
  callerPhone: string;
  deviceType: string;
  issue: string;
  status: RepairStatus;
  createdAt: string;
}

export interface CallbackRequestRecord {
  id: string;
  businessId: string;
  callSid: string;
  callerPhone: string;
  reason: string;
  preferredTime?: string;
  status: 'pending' | 'done';
  createdAt: string;
}

export interface WaitlistRecord {
  id: string;
  businessId: string;
  serviceId: string;
  customerName: string;
  callerPhone: string;
  date: string;
  status: 'waiting' | 'offered' | 'booked';
}
