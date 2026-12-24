import type { SupportedLanguage } from '../types/call.js';

export interface TwilioLanguageVoiceConfig {
  code: 'hi-IN' | 'en-IN';
  ttsProvider: 'google' | 'elevenlabs' | 'amazon';
  voice: string;
  transcriptionProvider: 'deepgram' | 'google';
  speechModel: string;
}

/**
 * Centralized Twilio ConversationRelay language and voice configuration.
 * Based on official Twilio ConversationRelay documentation:
 * - en-IN default TTS: ElevenLabs (mCQMfsqGDT6IDkEKR20a), STT: Deepgram nova-3-general
 * - hi-IN TTS: Google (hi-IN-Standard-A), STT: Deepgram nova-3-general
 */
export const VOICE_LANGUAGES: Record<'hi-IN' | 'en-IN', TwilioLanguageVoiceConfig> = {
  'hi-IN': {
    code: 'hi-IN',
    ttsProvider: 'google',
    voice: 'hi-IN-Standard-A',
    transcriptionProvider: 'deepgram',
    speechModel: 'nova-3-general',
  },
  'en-IN': {
    code: 'en-IN',
    ttsProvider: 'elevenlabs',
    voice: 'mCQMfsqGDT6IDkEKR20a',
    transcriptionProvider: 'deepgram',
    speechModel: 'nova-3-general',
  },
};

export const DEFAULT_LANGUAGE_CODE: 'hi-IN' | 'en-IN' = 'hi-IN';

export function getVoiceLocaleForLanguage(lang: SupportedLanguage): 'hi-IN' | 'en-IN' {
  return lang === 'en' ? 'en-IN' : 'hi-IN';
}

export function buildSpeechHints(serviceNames: string[], businessName: string): string {
  const baseHints = [businessName, 'appointment', 'booking', 'reschedule', 'cancel', 'confirm'];
  return [...new Set([...baseHints, ...serviceNames])].join(', ');
}
