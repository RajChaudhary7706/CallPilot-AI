import type { SupportedLanguage } from '../types/call.js';

const DEVANAGARI_REGEX = /[\u0900-\u097F]/;

const HINGLISH_KEYWORDS = [
  'mujhe',
  'mera',
  'meri',
  'mere',
  'aapka',
  'aapki',
  'chahiye',
  'karna',
  'karo',
  'karni',
  'kar do',
  'nahi',
  'haan',
  'hanji',
  'kal',
  'aaj',
  'parso',
  'baje',
  'subah',
  'shaam',
  'dopahar',
  'kitna',
  'kitne',
  'kya',
  'kaise',
  'kab',
  'kahan',
  'bhai',
  'baat',
  'naam',
  'theek',
  'bilkul',
  'ji',
  'hai',
  'hain',
  'ho',
  'raha',
  'rahi',
  'baal',
  'badal',
  'cancel kar',
  'book kar',
];

const ENGLISH_ONLY_HINTS = [
  'i would like',
  'can i get',
  'please book',
  'could you',
  'what services',
  'what are your',
  'do you have',
  'reschedule my',
  'cancel my',
  'i want to',
  'talk to a human',
  'speak to someone',
  'actually,',
  'instead',
  'thank you',
  'how much is',
];

export function detectLanguage(
  text: string,
  previousLanguage: SupportedLanguage = 'hinglish',
): SupportedLanguage {
  const trimmed = text.trim();
  if (!trimmed) {
    return previousLanguage;
  }

  // Short confirmations keep previous language.
  const lower = trimmed.toLowerCase();
  if (/^(yes|ok|okay|sure|no|nah|yep|yeah)$/.test(lower)) {
    return previousLanguage === 'hi' || previousLanguage === 'hinglish'
      ? previousLanguage
      : 'en';
  }
  if (/^(haan|hanji|ji|bilkul|nahi|theek hai|confirm|sahi hai)$/.test(lower)) {
    return previousLanguage === 'hi' ? 'hi' : 'hinglish';
  }

  if (DEVANAGARI_REGEX.test(trimmed)) {
    return 'hi';
  }

  let hinglishScore = 0;
  for (const kw of HINGLISH_KEYWORDS) {
    if (new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower)) {
      hinglishScore += 1;
    }
  }

  let englishHintScore = 0;
  for (const phrase of ENGLISH_ONLY_HINTS) {
    if (lower.includes(phrase)) {
      englishHintScore += 1;
    }
  }

  if (hinglishScore > 0 && englishHintScore > 0) {
    return 'hinglish';
  }
  if (hinglishScore >= 1) {
    return 'hinglish';
  }
  if (englishHintScore >= 1 || trimmed.split(/\s+/).length >= 3) {
    return 'en';
  }

  return previousLanguage;
}

export function languageToTwilioLocale(lang: SupportedLanguage): 'hi-IN' | 'en-IN' {
  return lang === 'en' ? 'en-IN' : 'hi-IN';
}
