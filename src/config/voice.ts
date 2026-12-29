import type { SupportedLanguage } from '../types/call.js';

export type VoiceLocale = 'hi-IN' | 'en-IN';

/**
 * Speech recognition uses Deepgram `multi`, which detects the language of each utterance, so a
 * caller can switch mid-call. Twilio requires ElevenLabs TTS with `multi`. Replies pick a voice
 * per message through the `lang` field.
 */
export const TTS_VOICES: Record<VoiceLocale, string> = {
  'hi-IN': 'IvLWq57RKibBrqZGpQrC',
  'en-IN': 'mCQMfsqGDT6IDkEKR20a',
};

export const STT = { transcriptionProvider: 'Deepgram', speechModel: 'nova-3-general' } as const;

export function replyLocale(reply: string, language: SupportedLanguage): VoiceLocale {
  return /[\u0900-\u097F]/.test(reply) || language !== 'en' ? 'hi-IN' : 'en-IN';
}

export function buildSpeechHints(serviceNames: string[], businessName: string): string {
  const baseHints = [businessName, 'appointment', 'booking', 'reschedule', 'cancel', 'confirm'];
  return [...new Set([...baseHints, ...serviceNames])].join(', ');
}
