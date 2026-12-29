import twilio from 'twilio';
import type { BusinessConfig } from '../types/business.js';
import { STT, TTS_VOICES, buildSpeechHints, type VoiceLocale } from '../config/voice.js';
import { buildGreeting } from '../agent/prompts.js';

export interface HandoffPayload {
  reason: string;
  summary: string;
  businessId: string;
  language?: string;
}

export function buildConversationRelayTwiML(params: {
  business: BusinessConfig;
  wsUrl: string;
  handoffActionUrl: string;
  welcomeGreeting?: string;
  customParameters?: Record<string, string>;
}): string {
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({ action: params.handoffActionUrl });

  const relay = connect.conversationRelay({
    url: params.wsUrl,
    welcomeGreeting: params.welcomeGreeting ?? buildGreeting(params.business, 'hinglish'),
    ttsLanguage: 'hi-IN',
    ttsProvider: 'ElevenLabs',
    voice: TTS_VOICES['hi-IN'],
    transcriptionLanguage: 'multi',
    ...STT,
    dtmfDetection: true,
    interruptible: 'any',
    hints: buildSpeechHints(
      params.business.services.map((s) => s.name),
      params.business.name,
    ),
  });

  for (const code of Object.keys(TTS_VOICES) as VoiceLocale[]) {
    relay.language({ code, ttsProvider: 'ElevenLabs', voice: TTS_VOICES[code] });
  }

  const paramsToPass = { businessId: params.business.id, ...(params.customParameters ?? {}) };
  for (const [name, value] of Object.entries(paramsToPass)) {
    relay.parameter({ name, value });
  }

  return response.toString();
}

export function buildBusinessSelectionTwiML(params: {
  businesses: BusinessConfig[];
  actionUrl: string;
  owner?: boolean;
}): string {
  const response = new twilio.twiml.VoiceResponse();
  const gather = response.gather({
    numDigits: 1,
    action: params.actionUrl,
    method: 'POST',
    timeout: 6,
  });

  const prompt = params.businesses
    .map((b, idx) => `Press ${idx + 1} for ${b.name}.`)
    .join(' ')
    .concat(params.owner ? ' Press 9 for the owner report.' : '');
  gather.say({ language: 'en-IN' }, `Welcome to CallPilot AI. ${prompt}`);

  // If caller doesn't press a key, route to the first configured business.
  response.redirect({ method: 'POST' }, `${params.actionUrl}?default=1`);
  return response.toString();
}

export function buildStaffTransferTwiML(params: {
  staffPhone: string;
  dialStatusCallbackUrl: string;
  language?: string;
}): string {
  const response = new twilio.twiml.VoiceResponse();
  const isEnglish = params.language === 'en';
  response.say(
    { language: isEnglish ? 'en-IN' : 'hi-IN' },
    isEnglish
      ? 'Please hold while I transfer you to a staff member.'
      : 'Kripya hold kijiye, main aapko staff member se connect kar rahi hoon.',
  );

  const dial = response.dial({
    action: params.dialStatusCallbackUrl,
    method: 'POST',
    timeout: 20,
  });
  dial.number(params.staffPhone);

  return response.toString();
}

export function parseHandoffData(raw?: string): HandoffPayload | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<HandoffPayload>;
    if (!parsed.reason || !parsed.businessId) {
      return null;
    }
    return {
      reason: parsed.reason,
      summary: parsed.summary ?? '',
      businessId: parsed.businessId,
      ...(parsed.language ? { language: parsed.language } : {}),
    };
  } catch {
    return null;
  }
}
