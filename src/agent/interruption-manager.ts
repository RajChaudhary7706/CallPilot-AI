/**
 * Tracks in-flight AI turns per call with both AbortController cancellation and
 * monotonic generation IDs so stale async responses can never be sent after an interruption.
 */
export interface TurnHandle {
  callSid: string;
  generationId: number;
  controller: AbortController;
  startedAtMs: number;
}

export class InterruptionManager {
  private readonly activeTurns = new Map<string, TurnHandle>();
  private readonly latestGeneration = new Map<string, number>();

  public beginTurn(callSid: string): TurnHandle {
    this.interrupt(callSid, 'Superseded by new turn');
    const nextGen = (this.latestGeneration.get(callSid) ?? 0) + 1;
    this.latestGeneration.set(callSid, nextGen);

    const handle: TurnHandle = {
      callSid,
      generationId: nextGen,
      controller: new AbortController(),
      startedAtMs: Date.now(),
    };
    this.activeTurns.set(callSid, handle);
    return handle;
  }

  public interrupt(callSid: string, reason = 'Caller interrupted'): boolean {
    const active = this.activeTurns.get(callSid);
    if (!active) {
      return false;
    }
    this.activeTurns.delete(callSid);
    if (!active.controller.signal.aborted) {
      active.controller.abort(new Error(reason));
    }
    return true;
  }

  public isCurrent(handle: TurnHandle): boolean {
    return (
      !handle.controller.signal.aborted &&
      this.latestGeneration.get(handle.callSid) === handle.generationId
    );
  }

  public finishTurn(handle: TurnHandle): void {
    const current = this.activeTurns.get(handle.callSid);
    if (current && current.generationId === handle.generationId) {
      this.activeTurns.delete(handle.callSid);
    }
  }

  public clearCall(callSid: string): void {
    this.interrupt(callSid, 'Call closed');
    this.latestGeneration.delete(callSid);
  }
}
