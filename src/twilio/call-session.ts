import type { CallSession, SupportedLanguage } from '../types/call.js';
import { createCallSession } from '../agent/conversation-state.js';

export interface ActiveCallHandle {
  session: CallSession;
  activeTurnController: AbortController | null;
  maxDurationTimer: NodeJS.Timeout | null;
  lastSpeechEndMs: number | null;
  createdAtMs: number;
}

export class CallSessionManager {
  private readonly sessions = new Map<string, ActiveCallHandle>();

  public create(params: {
    callSid: string;
    businessId: string;
    callerPhone: string;
    language?: SupportedLanguage;
    maxDurationMs?: number;
    onTimeout?: () => void;
  }): ActiveCallHandle {
    const existing = this.sessions.get(params.callSid);
    if (existing) {
      return existing;
    }

    const session = createCallSession({
      callSid: params.callSid,
      businessId: params.businessId,
      callerPhone: params.callerPhone,
      ...(params.language ? { language: params.language } : {}),
    });

    const handle: ActiveCallHandle = {
      session,
      activeTurnController: null,
      maxDurationTimer: null,
      lastSpeechEndMs: null,
      createdAtMs: Date.now(),
    };

    if (params.maxDurationMs && params.onTimeout) {
      handle.maxDurationTimer = setTimeout(() => {
        params.onTimeout?.();
      }, params.maxDurationMs);
      handle.maxDurationTimer.unref();
    }

    this.sessions.set(params.callSid, handle);
    return handle;
  }

  public get(callSid: string): ActiveCallHandle | undefined {
    return this.sessions.get(callSid);
  }

  public cancelActiveTurn(callSid: string): void {
    const handle = this.sessions.get(callSid);
    if (!handle?.activeTurnController) {
      return;
    }
    handle.activeTurnController.abort(new Error('Caller interrupted'));
    handle.activeTurnController = null;
  }

  public beginTurn(callSid: string): AbortController {
    this.cancelActiveTurn(callSid);
    const controller = new AbortController();
    const handle = this.sessions.get(callSid);
    if (handle) {
      handle.activeTurnController = controller;
    }
    return controller;
  }

  public endTurn(callSid: string, controller: AbortController): void {
    const handle = this.sessions.get(callSid);
    if (handle && handle.activeTurnController === controller) {
      handle.activeTurnController = null;
    }
  }

  public remove(callSid: string): void {
    const handle = this.sessions.get(callSid);
    if (!handle) {
      return;
    }
    if (handle.activeTurnController) {
      handle.activeTurnController.abort(new Error('Call ended'));
      handle.activeTurnController = null;
    }
    if (handle.maxDurationTimer) {
      clearTimeout(handle.maxDurationTimer);
      handle.maxDurationTimer = null;
    }
    this.sessions.delete(callSid);
  }

  public count(): number {
    return this.sessions.size;
  }
}
