import 'dotenv/config';
import type { BusinessConfig } from '../types/business.js';

// Real numbers come from the environment. An empty staff number means "take a callback",
// so the app never dials a number nobody has configured.
const env = (name: string, fallback = ''): string => process.env[name]?.trim() || fallback;

export const BUSINESSES: BusinessConfig[] = [
  {
    id: 'style-studio',
    name: 'Style Studio',
    category: 'salon',
    phone: env('SALON_PHONE_NUMBER', '+911100000001'),
    staffPhone: env('SALON_STAFF_PHONE'),
    address: '12, MG Road, Indiranagar, Bengaluru (demo address)',
    timezone: 'Asia/Kolkata',
    hours: {
      monday: { open: '10:00', close: '20:00' },
      tuesday: { open: '10:00', close: '20:00' },
      wednesday: { open: '10:00', close: '20:00' },
      thursday: { open: '10:00', close: '20:00' },
      friday: { open: '10:00', close: '20:00' },
      saturday: { open: '10:00', close: '21:00' },
      sunday: { open: '11:00', close: '19:00' },
    },
    faqs: [
      {
        question: 'parking',
        answer: 'Free parking is available right outside the salon.',
      },
      {
        question: 'payment',
        answer: 'We accept UPI, cards, and cash at the counter.',
      },
      {
        question: 'walk-in',
        answer: 'Walk-ins are welcome, though prior appointments avoid wait time.',
      },
      {
        question: 'hours',
        answer: 'Style Studio is open Monday to Friday 10 AM to 8 PM, Saturday 10 AM to 9 PM, and Sunday 11 AM to 7 PM.',
      },
    ],
    services: [
      {
        id: 'svc-haircut',
        businessId: 'style-studio',
        name: 'Haircut',
        aliases: ['haircut', 'hair cut', 'baal katwana', 'cutting', 'trim'],
        durationMinutes: 30,
        priceInr: 400,
      },
      {
        id: 'svc-hair-spa',
        businessId: 'style-studio',
        name: 'Hair Spa',
        aliases: ['hair spa', 'spa', 'conditioning'],
        durationMinutes: 60,
        priceInr: 1200,
      },
      {
        id: 'svc-facial',
        businessId: 'style-studio',
        name: 'Facial',
        aliases: ['facial', 'cleanup', 'face cleanup', 'glow facial'],
        durationMinutes: 60,
        priceInr: 1500,
      },
    ],
  },
  {
    id: 'techfix-repair',
    name: 'TechFix Repair Centre',
    category: 'repair_shop',
    phone: env('REPAIR_PHONE_NUMBER', '+911100000002'),
    staffPhone: env('REPAIR_STAFF_PHONE'),
    address: '48, Station Road, Andheri West, Mumbai (demo address)',
    timezone: 'Asia/Kolkata',
    hours: {
      monday: { open: '10:00', close: '19:00' },
      tuesday: { open: '10:00', close: '19:00' },
      wednesday: { open: '10:00', close: '19:00' },
      thursday: { open: '10:00', close: '19:00' },
      friday: { open: '10:00', close: '19:00' },
      saturday: { open: '10:00', close: '18:00' },
    },
    faqs: [
      {
        question: 'warranty',
        answer: 'All screen replacements and repairs come with a 90-day service warranty.',
      },
      {
        question: 'payment',
        answer: 'We accept UPI, debit/credit cards, and cash.',
      },
      {
        question: 'hours',
        answer: 'TechFix Repair Centre is open Monday to Friday 10 AM to 7 PM and Saturday 10 AM to 6 PM. Closed on Sundays.',
      },
      {
        question: 'pickup',
        answer: 'Same-day pickup is available for most screen replacements if booked before 2 PM.',
      },
    ],
    services: [
      {
        id: 'svc-mobile-repair',
        businessId: 'techfix-repair',
        name: 'Mobile Repair',
        aliases: ['mobile repair', 'phone repair', 'mobile', 'phone'],
        durationMinutes: 60,
        priceInr: 800,
      },
      {
        id: 'svc-laptop-repair',
        businessId: 'techfix-repair',
        name: 'Laptop Repair',
        aliases: ['laptop repair', 'laptop', 'computer repair', 'pc repair'],
        durationMinutes: 60,
        priceInr: 1200,
      },
      {
        id: 'svc-screen-replacement',
        businessId: 'techfix-repair',
        name: 'Screen Replacement',
        aliases: ['screen replacement', 'screen', 'display', 'broken screen', 'display change'],
        durationMinutes: 60,
        priceInr: 2500,
      },
    ],
  },
  {
    id: 'wellness-clinic',
    name: 'Wellness Clinic',
    category: 'clinic',
    phone: env('CLINIC_PHONE_NUMBER', '+911100000003'),
    staffPhone: env('CLINIC_STAFF_PHONE'),
    address: '7, Park Street, Koregaon Park, Pune (demo address)',
    timezone: 'Asia/Kolkata',
    hours: {
      monday: { open: '09:00', close: '18:00' },
      tuesday: { open: '09:00', close: '18:00' },
      wednesday: { open: '09:00', close: '18:00' },
      thursday: { open: '09:00', close: '18:00' },
      friday: { open: '09:00', close: '18:00' },
      saturday: { open: '09:00', close: '14:00' },
    },
    faqs: [
      { question: 'payment', answer: 'We accept UPI, cards, and cash.' },
      { question: 'reports', answer: 'Please bring any earlier medical reports to your visit.' },
      {
        question: 'medical advice',
        answer: 'The receptionist only books visits and never gives medical advice; a doctor will advise at the appointment.',
      },
    ],
    services: [
      { id: 'svc-consultation', businessId: 'wellness-clinic', name: 'General Consultation', aliases: ['consultation', 'doctor', 'checkup'], durationMinutes: 30, priceInr: 500 },
      { id: 'svc-dental', businessId: 'wellness-clinic', name: 'Dental Checkup', aliases: ['dental', 'dentist', 'teeth'], durationMinutes: 30, priceInr: 800 },
      { id: 'svc-physio', businessId: 'wellness-clinic', name: 'Physiotherapy', aliases: ['physio'], durationMinutes: 45, priceInr: 900 },
    ],
  },
];

export function getBusinessById(businessId: string): BusinessConfig | undefined {
  return BUSINESSES.find((b) => b.id === businessId);
}

export function getBusinessByPhone(phone: string): BusinessConfig | undefined {
  return BUSINESSES.find((b) => b.phone === phone);
}

export function listBusinesses(): BusinessConfig[] {
  return [...BUSINESSES];
}
