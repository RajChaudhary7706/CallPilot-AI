import type { AgentResponse, LlmProvider, Message, ToolDefinition } from '../../src/agent/llm-provider.js';

type Step = string | { tool: string; args?: Record<string, unknown> } | Error;

/** Plays back a fixed script of model responses, so guardrails can be tested exactly. */
export class MockLlmProvider implements LlmProvider {
  public readonly name = 'mock';
  public readonly calls: Array<{ messages: Message[]; tools: string[]; systemPrompt: string }> = [];

  constructor(private readonly steps: Step[] = []) {}

  public push(...steps: Step[]): void {
    this.steps.push(...steps);
  }

  public async generateResponse(
    messages: Message[],
    tools: ToolDefinition[],
    options: { systemPrompt: string },
  ): Promise<AgentResponse> {
    this.calls.push({ messages: [...messages], tools: tools.map((t) => t.name), systemPrompt: options.systemPrompt });
    const step = this.steps.shift();
    if (step === undefined) throw new Error('Mock script exhausted');
    if (step instanceof Error) throw step;
    return typeof step === 'string'
      ? { text: step, toolCalls: [], model: 'mock' }
      : { text: '', toolCalls: [{ name: step.tool, args: step.args ?? {} }], model: 'mock' };
  }

  /** Response of the most recent tool call. */
  public lastToolResponse(): Record<string, unknown> {
    const message = [...(this.calls.at(-1)?.messages ?? [])].reverse().find((m) => m.role === 'tool');
    return message?.role === 'tool' ? message.results[0]!.response : {};
  }
}
