import type { SupportedLanguage } from './call.js';

export interface ToolResult<T = unknown> {
  ok: boolean;
  toolName: string;
  data?: T;
  error?: string;
  errorCode?: string;
}

export interface AgentTurnResult {
  reply: string;
  language: SupportedLanguage;
  toolCalls: ToolResult[];
  bookingCreated?: boolean;
  bookingRescheduled?: boolean;
  bookingCancelled?: boolean;
  handoffTriggered?: boolean;
  handoffReason?: string;
  handoffSummary?: string;
  callbackSaved?: boolean;
  emergencyTriggered?: boolean;
  /** Speak the reply, then hang up. */
  endCall?: boolean;
  /** The caller spoke over this turn; there is nothing to say. */
  interrupted?: boolean;
  latencyMs: number;
}
