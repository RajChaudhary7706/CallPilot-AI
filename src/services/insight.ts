/** Turns a call transcript into a short note for staff. */
import { z } from 'zod';
import type { LlmProvider } from '../agent/llm-provider.js';

const InsightSchema = z.object({
  wanted: z.string().max(120),
  outcome: z.string().max(120),
  mood: z.enum(['happy', 'neutral', 'unhappy']),
});

export async function summariseCall(llm: LlmProvider, transcript: string): Promise<string> {
  const response = await llm.generateResponse([{ role: 'user', text: transcript.slice(0, 6000) }], [], {
    systemPrompt:
      'Summarise this phone call for the business owner. Reply with only JSON: {"wanted": string, "outcome": string, "mood": "happy"|"neutral"|"unhappy"}. Short English phrases.',
  });
  const json = response.text.slice(response.text.indexOf('{'), response.text.lastIndexOf('}') + 1);
  const { wanted, outcome, mood } = InsightSchema.parse(JSON.parse(json));
  return `Wanted: ${wanted} | Outcome: ${outcome} | Mood: ${mood}`;
}
