import type { CallIntent, ConversationState, SupportedLanguage } from './call.js';

export interface ToolCallRequest {
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  toolName: string;
  data?: T;
  error?: string;
  errorCode?: string;
}

export interface AgentExtraction {
  intent: CallIntent;
  language: SupportedLanguage;
  serviceQuery?: string;
  date?: string; // YYYY-MM-DD
  time?: string; // HH:mm (24h)
  customerName?: string;
  isConfirmationYes?: boolean;
  isConfirmationNo?: boolean;
  isCorrection?: boolean;
  bookingSelectionIndex?: number;
  reply?: string;
  handoffReason?: string;
  faqQuestion?: string;
}

export interface LlmGenerateRequest {
  systemPrompt: string;
  userMessage: string;
  conversationSummary: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  jsonMode?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LlmGenerateResponse {
  text: string;
  model: string;
  latencyMs: number;
}

export interface AgentTurnResult {
  reply: string;
  state: ConversationState;
  intent: CallIntent;
  language: SupportedLanguage;
  toolCalls: ToolResult[];
  bookingCreated?: boolean;
  bookingRescheduled?: boolean;
  bookingCancelled?: boolean;
  handoffTriggered?: boolean;
  handoffReason?: string;
  handoffSummary?: string;
  emergencyTriggered?: boolean;
  latencyMs: number;
}
