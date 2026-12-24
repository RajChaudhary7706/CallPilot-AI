import twilio from 'twilio';
import type { BusinessConfig } from '../types/business.js';
import {
  DEFAULT_LANGUAGE_CODE,
  VOICE_LANGUAGES,
  buildSpeechHints,
} from '../config/voice.js';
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
  customParameters?: Record<string, string>;
}): string {
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({
    action: params.handoffActionUrl,
  });

  const hints = buildSpeechHints(
    params.business.services.map((s) => s.name),
    params.business.name,
  );
  const welcomeGreeting = buildGreeting(params.business, 'hinglish');

  // Construct ConversationRelay TwiML element using documented attributes matching Twilio SDK types.
  const relay = connect.conversationRelay({
    url: params.wsUrl,
    welcomeGreeting,
    dtmfDetection: true,
    interruptible: 'any',
    reportInputDuringAgentSpeech: true,
    echoPromptFiltering: true,
    hints,
  });

  const hi = VOICE_LANGUAGES['hi-IN'];
  const en = VOICE_LANGUAGES['en-IN'];

  relay.language({
    code: hi.code,
    ttsProvider: hi.ttsProvider,
    voice: hi.voice,
    transcriptionProvider: hi.transcriptionProvider,
    speechModel: hi.speechModel,
  });

  relay.language({
    code: en.code,
    ttsProvider: en.ttsProvider,
    voice: en.voice,
    transcriptionProvider: en.transcriptionProvider,
    speechModel: en.speechModel,
  });

  const paramsToPass: Record<string, string> = {
    businessId: params.business.id,
    defaultLanguage: DEFAULT_LANGUAGE_CODE,
    ...(params.customParameters ?? {}),
  };

  for (const [name, value] of Object.entries(paramsToPass)) {
    relay.parameter({ name, value });
  }

  return response.toString();
}

export function buildBusinessSelectionTwiML(params: {
  businesses: BusinessConfig[];
  actionUrl: string;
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
    .join(' ');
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

export function buildCallbackSavedTwiML(language?: string): string {
  const response = new twilio.twiml.VoiceResponse();
  const isEnglish = language === 'en';
  response.say(
    { language: isEnglish ? 'en-IN' : 'hi-IN' },
    isEnglish
      ? 'Our staff is currently unavailable. We have saved a callback request and they will call you back shortly. Thank you!'
      : 'Hamara staff abhi available nahi hai. Humne aapki callback request save kar li hai, woh jaldi call back karenge. Dhanyavaad!',
  );
  response.hangup();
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
