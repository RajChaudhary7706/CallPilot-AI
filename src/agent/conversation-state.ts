import type { CallSession, SupportedLanguage } from '../types/call.js';
import { normalizePhoneNumber } from '../utils/phone.js';

export interface CreateSessionParams {
  callSid: string;
  businessId: string;
  callerPhone: string;
  language?: SupportedLanguage;
}

export function createCallSession(params: CreateSessionParams): CallSession {
  return {
    callSid: params.callSid,
    businessId: params.businessId,
    callerPhone: normalizePhoneNumber(params.callerPhone),
    language: params.language ?? 'hinglish',
    turn: 0,
    pendingTool: null,
    history: [],
    transcript: [],
    failedAttempts: 0,
    startedAt: new Date().toISOString(),
  };
}

export function appendMessage(session: CallSession, role: 'user' | 'assistant', content: string): void {
  session.history.push({ role, content, timestamp: new Date().toISOString() });
  if (session.history.length > 200) session.history.splice(0, session.history.length - 200);
}

/** Short note stored with the call record and passed to staff on transfer. */
export function summarizeSessionForPrompt(session: CallSession): string {
  const said = session.history
    .filter((m) => m.role === 'user')
    .slice(-3)
    .map((m) => m.content)
    .join(' / ');
  return `Turns: ${session.turn} | Language: ${session.language} | Caller said: ${said}`.slice(0, 450);
}

/** The whole conversation, one line per turn, as shown on the dashboard. */
export function formatTranscript(session: CallSession): string {
  return session.history.map((m) => `${m.role === 'user' ? 'Caller' : 'AI'}: ${m.content}`).join('\n');
}
