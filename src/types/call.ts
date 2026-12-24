export type SupportedLanguage = 'hi' | 'en' | 'hinglish';

export type ConversationState =
  | 'GREETING'
  | 'BUSINESS_SELECTION'
  | 'LANGUAGE_SELECTION'
  | 'MAIN_MENU'
  | 'IDENTIFY_INTENT'
  | 'COLLECT_SERVICE'
  | 'COLLECT_DATE'
  | 'COLLECT_TIME'
  | 'COLLECT_CUSTOMER_NAME'
  | 'CONFIRM_BOOKING'
  | 'EXECUTE_BOOKING'
  | 'FIND_EXISTING_BOOKING'
  | 'CONFIRM_RESCHEDULE'
  | 'CONFIRM_CANCELLATION'
  | 'HUMAN_HANDOFF'
  | 'CALLBACK_REQUEST'
  | 'COMPLETED';

export type CallIntent =
  | 'book_appointment'
  | 'reschedule_appointment'
  | 'cancel_appointment'
  | 'faq_inquiry'
  | 'list_services'
  | 'request_human'
  | 'emergency'
  | 'unknown';

export interface BookingDraft {
  serviceId?: string;
  serviceName?: string;
  date?: string; // YYYY-MM-DD
  time?: string; // HH:mm (24h)
  customerName?: string;
  targetBookingId?: string;
  newDate?: string; // YYYY-MM-DD
  newTime?: string; // HH:mm (24h)
  slotAvailable?: boolean;
  suggestedSlots?: string[];
  confirmed?: boolean;
}

export interface PendingToolOperation {
  toolName: string;
  args: Record<string, unknown>;
  createdAt: string;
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
  intent: CallIntent;
  state: ConversationState;
  bookingDraft: BookingDraft;
  pendingTool: PendingToolOperation | null;
  lastAssistantResponse: string;
  history: ChatMessage[];
  failedAttempts: number;
  startedAt: string;
}
