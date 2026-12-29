import { describe, it, expect, vi } from 'vitest';
import { GeminiProvider } from '../../src/agent/gemini-provider.js';

const reply = (text: string) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] });
const messages = [{ role: 'user' as const, text: 'hi' }];

function provider(generate: (args: { model: string }) => Promise<unknown>) {
  const p = new GeminiProvider({ apiKey: 'k', model: 'main', fallbackModel: 'backup', hedgeAfterMs: 20, timeoutMs: 200 });
  const spy = vi.fn(generate);
  (p as unknown as { client: unknown }).client = { models: { generateContent: spy } };
  return { p, spy };
}

describe('GeminiProvider', () => {
  it('rejects at once when the caller has already interrupted', async () => {
    const { p, spy } = provider(async () => reply('x'));
    await expect(p.generateResponse(messages, [], { systemPrompt: '', signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'ABORTED' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('uses the backup model when the main one fails', async () => {
    const { p } = provider(async ({ model }) => {
      if (model === 'main') throw new Error('503');
      return reply('from backup');
    });
    await expect(p.generateResponse(messages, [], { systemPrompt: '' })).resolves.toMatchObject({ text: 'from backup', model: 'backup' });
  });

  it('uses the backup model when the main one is slow', async () => {
    const { p } = provider(({ model }) => (model === 'main' ? new Promise(() => {}) : Promise.resolve(reply('quick'))));
    await expect(p.generateResponse(messages, [], { systemPrompt: '' })).resolves.toMatchObject({ text: 'quick' });
  });

  it('gives up after the timeout instead of hanging', async () => {
    const { p } = provider(() => new Promise(() => {}));
    await expect(p.generateResponse(messages, [], { systemPrompt: '' })).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});
