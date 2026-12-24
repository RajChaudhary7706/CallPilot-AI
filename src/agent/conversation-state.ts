import type { CallSession, ConversationState, SupportedLanguage } from '../types/call.js';
import { normalizePhoneNumber } from '../utils/phone.js';

export interface CreateSessionParams {
  callSid: string;
  businessId: string;
  callerPhone: string;
  language?: SupportedLanguage;
  initialState?: ConversationState;
}

export function createCallSession(params: CreateSessionParams): CallSession {
  return {
    callSid: params.callSid,
    businessId: params.businessId,
    callerPhone: normalizePhoneNumber(params.callerPhone),
    language: params.language ?? 'hinglish',
    intent: 'unknown',
    state: params.initialState ?? 'GREETING',
    bookingDraft: {},
    pendingTool: null,
    lastAssistantResponse: '',
    history: [],
    failedAttempts: 0,
    startedAt: new Date().toISOString(),
  };
}

export function appendMessage(
  session: CallSession,
  role: 'user' | 'assistant' | 'system',
  content: string,
): void {
  session.history.push({
    role,
    content,
    timestamp: new Date().toISOString(),
  });
  if (role === 'assistant') {
    session.lastAssistantResponse = content;
  }
  // Keep recent history bounded to preserve low latency and token efficiency.
  if (session.history.length > 24) {
    session.history.splice(0, session.history.length - 24);
  }
}

export function transitionState(session: CallSession, nextState: ConversationState): void {
  session.state = nextState;
}

export function resetBookingDraft(session: CallSession): void {
  session.bookingDraft = {};
  session.pendingTool = null;
}

export function summarizeSessionForPrompt(session: CallSession): string {
  const draft = session.bookingDraft;
  const parts: string[] = [
    `State: ${session.state}`,
    `Intent: ${session.intent}`,
    `Language: ${session.language}`,
    `FailedAttempts: ${session.failedAttempts}`,
  ];
  if (draft.serviceName) parts.push(`Service: ${draft.serviceName} (${draft.serviceId ?? 'unmatched'})`);
  if (draft.date) parts.push(`Date: ${draft.date}`);
  if (draft.time) parts.push(`Time: ${draft.time}`);
  if (draft.customerName) parts.push(`CustomerName: ${draft.customerName}`);
  if (draft.targetBookingId) parts.push(`TargetBookingId: ${draft.targetBookingId}`);
  if (draft.newDate) parts.push(`NewDate: ${draft.newDate}`);
  if (draft.newTime) parts.push(`NewTime: ${draft.newTime}`);
  return parts.join(' | ');
}
