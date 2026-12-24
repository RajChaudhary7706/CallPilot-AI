export interface ServiceItem {
  id: string;
  name: string;
  durationMinutes: number;
  priceInr: number;
}

export interface BusinessItem {
  id: string;
  name: string;
  category: string;
  phone: string;
  timezone: string;
  services: ServiceItem[];
}

export interface BookingItem {
  id: string;
  businessId: string;
  businessName?: string;
  serviceName: string;
  customerName: string;
  callerPhone: string;
  startsAt: string;
  durationMinutes: number;
  priceInr: number;
  status: 'confirmed' | 'cancelled';
  createdAt: string;
}

export interface BookingHistoryItem {
  id: string;
  bookingId: string;
  businessId: string;
  businessName?: string;
  oldBookingData: {
    serviceName?: string;
    customerName?: string;
    date?: string;
    time?: string;
  };
  reason: 'cancelled' | 'rescheduled';
  changedAt: string;
}

export interface CallItem {
  id: string;
  twilioCallSid: string;
  businessId: string;
  businessName?: string;
  callerPhone: string | null;
  language: string;
  summary: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface HandoffItem {
  id: string;
  callSid: string;
  businessId: string;
  businessName?: string;
  callerPhone: string | null;
  reason: string;
  summary: string;
  status: 'requested' | 'transferred' | 'callback_saved';
  createdAt: string;
}

export interface HealthStatus {
  status: string;
  activeCalls: number;
  storeType?: string;
  llmEnabled?: boolean;
  llmModel?: string | null;
}
