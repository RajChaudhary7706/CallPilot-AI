import { GoogleGenAI } from '@google/genai';
import type { LlmGenerateRequest, LlmGenerateResponse } from '../types/agent.js';
import type { LlmProvider } from './llm-provider.js';
import { LlmProviderError, getErrorMessage } from '../utils/errors.js';

export interface GeminiProviderConfig {
  apiKey: string;
  model: string;
  apiVersion?: string;
  defaultTimeoutMs?: number;
}

function describeError(error: unknown): string {
  const base = getErrorMessage(error);
  if (error instanceof Error && 'cause' in error && error.cause) {
    return `${base} (cause: ${getErrorMessage(error.cause)})`;
  }
  return base;
}

export class GeminiProvider implements LlmProvider {
  public readonly name = 'gemini';
  private readonly client: GoogleGenAI;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;

  constructor(config: GeminiProviderConfig) {
    if (!config.apiKey.trim()) {
      throw new LlmProviderError('GEMINI_API_KEY is required for GeminiProvider', 'MISSING_API_KEY');
    }
    this.client = new GoogleGenAI({
      apiKey: config.apiKey,
      apiVersion: config.apiVersion ?? 'v1beta',
    });
    this.model = config.model;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? 12000;
  }

  public async generate(request: LlmGenerateRequest): Promise<LlmGenerateResponse> {
    const startMs = Date.now();
    const controller = new AbortController();
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;

    const onParentAbort = () => controller.abort(request.signal?.reason);
    if (request.signal) {
      if (request.signal.aborted) {
        throw new LlmProviderError('LLM request aborted before start', 'ABORTED');
      }
      request.signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const timer = setTimeout(() => controller.abort(new Error('LLM request timed out')), timeoutMs);

    try {
      const contents = [
        ...request.history.slice(-8).map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        })),
        {
          role: 'user',
          parts: [
            {
              text: `${request.conversationSummary}\n\nLatest caller message: ${request.userMessage}`,
            },
          ],
        },
      ];

      const response = await this.client.models.generateContent({
        model: this.model,
        contents,
        config: {
          systemInstruction: request.systemPrompt,
          temperature: 0.1,
          abortSignal: controller.signal,
          ...(request.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      });

      const text = response.text?.trim() ?? '';
      if (!text) {
        throw new LlmProviderError('Gemini returned an empty response', 'EMPTY_RESPONSE');
      }

      return {
        text,
        model: this.model,
        latencyMs: Date.now() - startMs,
      };
    } catch (error) {
      if (controller.signal.aborted) {
        throw new LlmProviderError(
          getErrorMessage(controller.signal.reason ?? 'Request aborted'),
          'ABORTED_OR_TIMEOUT',
        );
      }
      throw new LlmProviderError(
        `Gemini request failed: ${describeError(error)}`,
        'GEMINI_FAILURE',
      );
    } finally {
      clearTimeout(timer);
      if (request.signal) {
        request.signal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  public async generateStream(
    request: LlmGenerateRequest,
    onToken: (token: string) => void,
  ): Promise<LlmGenerateResponse> {
    const startMs = Date.now();
    const controller = new AbortController();
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;

    const onParentAbort = () => controller.abort(request.signal?.reason);
    if (request.signal) {
      if (request.signal.aborted) {
        throw new LlmProviderError('LLM stream aborted before start', 'ABORTED');
      }
      request.signal.addEventListener('abort', onParentAbort, { once: true });
    }

    const timer = setTimeout(() => controller.abort(new Error('LLM stream timed out')), timeoutMs);

    try {
      const contents = [
        ...request.history.slice(-8).map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        })),
        {
          role: 'user',
          parts: [{ text: `${request.conversationSummary}\n\nLatest caller message: ${request.userMessage}` }],
        },
      ];

      const stream = await this.client.models.generateContentStream({
        model: this.model,
        contents,
        config: {
          systemInstruction: request.systemPrompt,
          temperature: 0.2,
          abortSignal: controller.signal,
        },
      });

      let fullText = '';
      for await (const chunk of stream) {
        const piece = chunk.text ?? '';
        if (piece) {
          fullText += piece;
          onToken(piece);
        }
      }

      return {
        text: fullText.trim(),
        model: this.model,
        latencyMs: Date.now() - startMs,
      };
    } catch (error) {
      if (controller.signal.aborted) {
        throw new LlmProviderError(
          getErrorMessage(controller.signal.reason ?? 'Stream aborted'),
          'ABORTED_OR_TIMEOUT',
        );
      }
      throw new LlmProviderError(
        `Gemini stream failed: ${describeError(error)}`,
        'GEMINI_FAILURE',
      );
    } finally {
      clearTimeout(timer);
      if (request.signal) {
        request.signal.removeEventListener('abort', onParentAbort);
      }
    }
  }
}
