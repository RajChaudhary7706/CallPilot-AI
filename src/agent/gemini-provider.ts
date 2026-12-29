import { GoogleGenAI, ThinkingLevel, type Content } from '@google/genai';
import type {
  AgentResponse,
  GenerateOptions,
  LlmProvider,
  Message,
  ToolDefinition,
} from './llm-provider.js';
import { LlmProviderError, getErrorMessage } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export interface GeminiProviderConfig {
  apiKey: string;
  model: string;
  /** Raced against the primary model when it is slow or failing. */
  fallbackModel?: string;
  hedgeAfterMs?: number;
  timeoutMs?: number;
}

function toContent(message: Message): Content {
  if (message.role === 'user') return { role: 'user', parts: [{ text: message.text }] };
  if (message.role === 'tool') {
    return {
      role: 'user',
      parts: message.results.map((r) => ({
        functionResponse: { ...(r.id ? { id: r.id } : {}), name: r.name, response: r.response },
      })),
    };
  }
  // Gemini 3 needs its own content echoed back (it carries thought signatures).
  if (message.raw) return message.raw as Content;
  return { role: 'model', parts: [{ text: message.text }] };
}

export class GeminiProvider implements LlmProvider {
  public readonly name = 'gemini';
  private readonly client: GoogleGenAI;

  constructor(private readonly config: GeminiProviderConfig) {
    if (!config.apiKey.trim()) {
      throw new LlmProviderError('GEMINI_API_KEY is required', 'MISSING_API_KEY');
    }
    this.client = new GoogleGenAI({ apiKey: config.apiKey });
  }

  public async generateResponse(
    messages: Message[],
    tools: ToolDefinition[],
    options: GenerateOptions,
  ): Promise<AgentResponse> {
    // An already-aborted signal never fires 'abort' again, so it has to be checked up front.
    if (options.signal?.aborted) throw new LlmProviderError('LLM request aborted', 'ABORTED');

    const stop = new AbortController();
    const timeout = AbortSignal.timeout(this.config.timeoutMs ?? 15000);
    const signal = AbortSignal.any([stop.signal, timeout, ...(options.signal ? [options.signal] : [])]);
    const contents = messages.map(toContent);
    const primary = this.config.model;
    // Gemini latency varies from under a second to many seconds for identical requests. A slow
    // request gets one backup after `hedgeAfterMs`; the third attempt is only used after errors,
    // to spare the request quota. The first answer wins.
    const plan = [primary, this.config.fallbackModel || primary, primary];
    const errors: unknown[] = [];
    let started = 0;
    let timer: NodeJS.Timeout | undefined;
    const startedAt = Date.now();

    try {
      return await new Promise<AgentResponse>((resolve, reject) => {
        const launch = (): void => {
          const model = plan[started];
          if (!model || signal.aborted) return;
          started += 1;
          clearTimeout(timer);
          if (started === 1) timer = setTimeout(launch, this.config.hedgeAfterMs ?? 2500);
          this.call(model, contents, tools, options.systemPrompt, signal).then(
            (response) => {
              logger.info({ model, ms: Date.now() - startedAt, attempts: started }, 'Model replied');
              resolve(response);
            },
            (error: unknown) => {
              errors.push(error);
              if (errors.length === plan.length) reject(new AggregateError(errors));
              else launch();
            },
          );
        };
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        launch();
      });
    } catch (error) {
      if (options.signal?.aborted) throw new LlmProviderError('LLM request aborted', 'ABORTED');
      const reasons = error instanceof AggregateError ? error.errors : errors.length ? errors : [error];
      throw new LlmProviderError(
        `Gemini request failed: ${reasons.map((e) => getErrorMessage(e).slice(0, 160)).join(' | ')}`,
        timeout.aborted ? 'TIMEOUT' : 'GEMINI_FAILURE',
      );
    } finally {
      clearTimeout(timer);
      stop.abort(); // cancel the losing requests
    }
  }

  private async call(
    model: string,
    contents: Content[],
    tools: ToolDefinition[],
    systemPrompt: string,
    abortSignal: AbortSignal,
  ): Promise<AgentResponse> {
    const response = await this.client.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.3,
        abortSignal,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parametersJsonSchema: t.parameters,
                  })),
                },
              ],
            }
          : {}),
      },
    });

    const content = response.candidates?.[0]?.content;
    const parts = content?.parts ?? [];
    const text = parts
      .filter((p) => p.text && !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();
    const toolCalls = parts.flatMap((p) =>
      p.functionCall?.name
        ? [
            {
              ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
              name: p.functionCall.name,
              args: p.functionCall.args ?? {},
            },
          ]
        : [],
    );
    if (!text && toolCalls.length === 0) {
      throw new LlmProviderError('Gemini returned an empty response', 'EMPTY_RESPONSE');
    }
    return { text, toolCalls, raw: content, model };
  }
}
