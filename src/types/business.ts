export type DayOfWeek =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export interface OperatingHoursRange {
  open: string; // HH:mm in 24-hour format
  close: string; // HH:mm in 24-hour format
}

export type BusinessHours = Partial<Record<DayOfWeek, OperatingHoursRange>>;

export interface BusinessFaq {
  question: string;
  answer: string;
}

export interface ServiceDefinition {
  id: string;
  businessId: string;
  name: string;
  aliases: string[];
  durationMinutes: number;
  priceInr: number;
}

export interface BusinessConfig {
  id: string;
  name: string;
  category: 'salon' | 'repair_shop' | string;
  phone: string;
  staffPhone: string;
  timezone: string;
  address: string;
  hours: BusinessHours;
  faqs: BusinessFaq[];
  services: ServiceDefinition[];
}
