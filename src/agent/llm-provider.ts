import type { LlmGenerateRequest, LlmGenerateResponse } from '../types/agent.js';

export interface LlmProvider {
  readonly name: string;
  generate(request: LlmGenerateRequest): Promise<LlmGenerateResponse>;
  generateStream?(
    request: LlmGenerateRequest,
    onToken: (token: string) => void,
  ): Promise<LlmGenerateResponse>;
}
