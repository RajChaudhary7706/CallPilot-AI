import type { BusinessConfig } from '../types/business.js';
import type { SupportedLanguage } from '../types/call.js';
import { formatDateInTimezone } from '../utils/time.js';

export function buildExtractionSystemPrompt(business: BusinessConfig): string {
  const today = formatDateInTimezone(new Date(), business.timezone);
  const serviceList = business.services
    .map((s) => `${s.name} (id: ${s.id}, ${s.durationMinutes} min, Rs ${s.priceInr})`)
    .join('; ');
  const faqList = business.faqs.map((f) => `${f.question}: ${f.answer}`).join(' | ');

  return [
    `You are the AI phone receptionist extraction engine for "${business.name}".`,
    `Today's date in ${business.timezone} is ${today}.`,
    `Available services: ${serviceList}.`,
    `FAQs: ${faqList}.`,
    '',
    'Analyze the caller message using the conversation state and return ONLY valid JSON with these optional fields:',
    '{',
    '  "intent": "book_appointment" | "reschedule_appointment" | "cancel_appointment" | "faq_inquiry" | "list_services" | "request_human" | "emergency" | "unknown",',
    '  "language": "hi" | "en" | "hinglish",',
    '  "serviceQuery": string | null,',
    '  "date": "YYYY-MM-DD" | null,',
    '  "time": "HH:mm" (24-hour) | null,',
    '  "customerName": string | null,',
    '  "isConfirmationYes": boolean,',
    '  "isConfirmationNo": boolean,',
    '  "isCorrection": boolean,',
    '  "bookingSelectionIndex": number | null (1-based),',
    '  "handoffReason": string | null,',
    '  "faqQuestion": string | null,',
    '  "reply": string | null',
    '}',
    '',
    'Rules:',
    '1. If the caller mentions self-harm or an immediate emergency, set intent to "emergency".',
    '2. If the caller corrects one detail (e.g., "No, Saturday not Friday"), set isCorrection true and ONLY populate the corrected field.',
    '3. Do not invent unavailable details. Return null for fields not mentioned in the latest message.',
    '4. Any suggested "reply" must be 1-2 short spoken sentences, no markdown, no bullet points, no emojis.',
    '5. Never claim a booking is confirmed or saved in "reply". The backend executes bookings separately.',
  ].join('\n');
}

export function buildGreeting(business: BusinessConfig, lang: SupportedLanguage): string {
  if (lang === 'en') {
    return `Hello! Welcome to ${business.name}. I'm your AI assistant. How can I help you today?`;
  }
  return `Namaste! Welcome to ${business.name}. Main aapki AI assistant hoon. Bataiye, main aapki kya help kar sakti hoon?`;
}
