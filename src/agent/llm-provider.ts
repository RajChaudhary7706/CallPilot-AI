export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolCallRequest {
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export type Message =
  | { role: 'user'; text: string }
  /** `raw` is provider-specific data that must be sent back unchanged. */
  | { role: 'model'; text: string; toolCalls?: ToolCallRequest[]; raw?: unknown }
  | { role: 'tool'; results: Array<{ id?: string; name: string; response: Record<string, unknown> }> };

export interface AgentResponse {
  text: string;
  toolCalls: ToolCallRequest[];
  raw?: unknown;
  model: string;
}

export interface GenerateOptions {
  systemPrompt: string;
  signal?: AbortSignal;
}

export interface LlmProvider {
  readonly name: string;
  generateResponse(
    messages: Message[],
    tools: ToolDefinition[],
    options: GenerateOptions,
  ): Promise<AgentResponse>;
}
