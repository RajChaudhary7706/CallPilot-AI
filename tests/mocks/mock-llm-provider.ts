import type { LlmGenerateRequest, LlmGenerateResponse } from '../../src/types/agent.js';
import type { LlmProvider } from '../../src/agent/llm-provider.js';

export class MockLlmProvider implements LlmProvider {
  public readonly name = 'mock';
  private queue: string[];
  public readonly calls: LlmGenerateRequest[] = [];

  constructor(responses: Array<string | Record<string, unknown>> = []) {
    this.queue = responses.map((r) => (typeof r === 'string' ? r : JSON.stringify(r)));
  }

  public enqueue(response: string | Record<string, unknown>): void {
    this.queue.push(typeof response === 'string' ? response : JSON.stringify(response));
  }

  public async generate(request: LlmGenerateRequest): Promise<LlmGenerateResponse> {
    this.calls.push(request);
    const next = this.queue.shift() ?? JSON.stringify({ intent: 'unknown' });
    return {
      text: next,
      model: 'mock-model',
      latencyMs: 5,
    };
  }
}
