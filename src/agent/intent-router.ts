import type { BusinessConfig, ServiceDefinition } from '../types/business.js';
import type { CallIntent } from '../types/call.js';

const EMERGENCY_PATTERNS = [
  /\b(suicide|kill myself|end my life|self harm|self-harm|hurt myself)\b/i,
  /\b(heart attack|chest pain|cannot breathe|unconscious|bleeding heavily|ambulance)\b/i,
  /\b(marna chahta|marna chahti|jaan dena|emergency|bachao)\b/i,
];

const HUMAN_HANDOFF_PATTERNS = [
  /\b(human|agent|staff|manager|owner|person|representative|real person)\b/i,
  /\b(insaan|kisi se baat|manager se baat|staff se baat|owner se baat)\b/i,
  /\b(complaint|refund|payment dispute|overcharged|scam|cheat)\b/i,
];

const YES_PATTERNS = [
  /^\s*(yes|yep|yeah|sure|ok|okay|confirm|confirmed|go ahead|book it|do it)\b/i,
  /^\s*(haan|han|hanji|ji|bilkul|kar do|kar dijiye|confirm kar do|theek hai|sahi hai)\b/i,
];

const NO_PATTERNS = [
  /^\s*(no|nope|nah|don't|do not|wait|stop|change|cancel that)\b/i,
  /^\s*(nahi|na|ruko|mat karo|galat|change karo|badlo)\b/i,
];

const CORRECTION_PATTERNS = [
  /\b(nahi|no|not|instead|actually|change|badlo|shift)\b/i,
];

export function isEmergencyMessage(text: string): boolean {
  return EMERGENCY_PATTERNS.some((p) => p.test(text));
}

export function isHumanRequestMessage(text: string): boolean {
  return HUMAN_HANDOFF_PATTERNS.some((p) => p.test(text));
}

export function isConfirmationYes(text: string): boolean {
  // Reject mixed answers like "No, Saturday instead" even if they contain "yes" later.
  if (NO_PATTERNS.some((p) => p.test(text))) {
    return false;
  }
  return YES_PATTERNS.some((p) => p.test(text));
}

export function isConfirmationNo(text: string): boolean {
  return NO_PATTERNS.some((p) => p.test(text));
}

export function isCorrectionMessage(text: string): boolean {
  return CORRECTION_PATTERNS.some((p) => p.test(text));
}

export function detectIntentFromText(text: string): CallIntent {
  const lower = text.toLowerCase();

  if (isEmergencyMessage(lower)) {
    return 'emergency';
  }
  if (isHumanRequestMessage(lower)) {
    return 'request_human';
  }
  if (/\b(reschedule|postpone|move|shift|time badal|date badal)\b/.test(lower)) {
    return 'reschedule_appointment';
  }
  if (/\b(cancel|radd|hatana|delete booking)\b/.test(lower)) {
    return 'cancel_appointment';
  }
  if (/\b(services|list|price|cost|charges|rate|kya kya|kitna)\b/.test(lower)) {
    return 'list_services';
  }
  if (/\b(parking|warranty|payment|upi|card|cash|walk-in|walk in|hours|timing|open|close|pickup)\b/.test(lower)) {
    return 'faq_inquiry';
  }
  if (/\b(book|appointment|slot|schedule|reserve|chahiye|karna hai|booking)\b/.test(lower)) {
    return 'book_appointment';
  }
  return 'unknown';
}

export function matchServiceFromText(
  business: BusinessConfig,
  query: string,
): ServiceDefinition | undefined {
  const lower = query.toLowerCase().trim();
  if (!lower) {
    return undefined;
  }

  for (const service of business.services) {
    if (service.id.toLowerCase() === lower || service.name.toLowerCase() === lower) {
      return service;
    }
  }

  for (const service of business.services) {
    if (lower.includes(service.name.toLowerCase())) {
      return service;
    }
    if (service.aliases.some((alias) => lower.includes(alias.toLowerCase()))) {
      return service;
    }
  }

  return undefined;
}

export function findFaqAnswer(business: BusinessConfig, query: string): string | undefined {
  const lower = query.toLowerCase();
  for (const faq of business.faqs) {
    if (lower.includes(faq.question.toLowerCase())) {
      return faq.answer;
    }
  }
  if (/\b(open|close|timing|time|kab khulta|band)\b/.test(lower)) {
    return business.faqs.find((f) => f.question.toLowerCase() === 'hours')?.answer;
  }
  if (/\b(upi|card|cash|pay)\b/.test(lower)) {
    return business.faqs.find((f) => f.question.toLowerCase() === 'payment')?.answer;
  }
  return undefined;
}
