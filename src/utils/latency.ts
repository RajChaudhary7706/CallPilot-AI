export interface TurnLatencyMetrics {
  speechEndMs: number;
  firstTokenMs: number | null;
  completedMs: number | null;
  timeToFirstTokenMs: number | null;
  totalTurnMs: number | null;
  toolDurationMs: number;
}

export class TurnLatencyTracker {
  public readonly speechEndMs: number;
  private firstTokenMs: number | null = null;
  private completedMs: number | null = null;
  private toolDurationMs = 0;

  constructor(speechEndMs = Date.now()) {
    this.speechEndMs = speechEndMs;
  }

  public markFirstToken(now = Date.now()): void {
    if (this.firstTokenMs === null) {
      this.firstTokenMs = now;
    }
  }

  public addToolDuration(durationMs: number): void {
    this.toolDurationMs += Math.max(0, durationMs);
  }

  public complete(now = Date.now()): TurnLatencyMetrics {
    if (this.firstTokenMs === null) {
      this.firstTokenMs = now;
    }
    this.completedMs = now;
    return {
      speechEndMs: this.speechEndMs,
      firstTokenMs: this.firstTokenMs,
      completedMs: this.completedMs,
      timeToFirstTokenMs: this.firstTokenMs - this.speechEndMs,
      totalTurnMs: this.completedMs - this.speechEndMs,
      toolDurationMs: this.toolDurationMs,
    };
  }
}
