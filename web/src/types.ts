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
  insight: string | null;
  rating: number | null;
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

export interface Stats {
  totalCalls: number;
  completedCalls: number;
  upcomingBookings: number;
  totalBookings: number;
  pendingCallbacks: number;
  afterHoursCalls: number;
  bookedValueInr: number;
}

export interface CallbackItem {
  id: string;
  businessName: string;
  callerPhone: string;
  reason: string;
  preferredTime: string | null;
  status: 'pending' | 'done';
  createdAt: string;
}

export interface RepairItem {
  id: string;
  businessName: string;
  customerName: string;
  callerPhone: string;
  deviceType: string;
  issue: string;
  status: 'received' | 'in_progress' | 'ready' | 'delivered' | 'cancelled';
  createdAt: string;
}

export interface WaitlistItem {
  id: string;
  businessName: string;
  customerName: string;
  callerPhone: string;
  date: string;
  status: 'waiting' | 'offered' | 'booked';
}
