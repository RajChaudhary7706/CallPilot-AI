import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { randomUUID } from 'node:crypto';
import { loadEnv } from './config/env.js';
import { listBusinesses } from './config/businesses.js';
import { GeminiProvider } from './agent/gemini-provider.js';
import { VoiceAgent } from './agent/agent.js';
import { createCallSession } from './agent/conversation-state.js';
import { MockBusinessStore } from './tools/mock-store.js';
import { ToolRegistry } from './tools/registry.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const businesses = listBusinesses();
  const rl = readline.createInterface({ input, output });

  console.log('\n=== CallPilot AI - Stage 1 Text Simulator ===');
  console.log('Select a business:');
  businesses.forEach((b, idx) => {
    console.log(`  ${idx + 1}. ${b.name} (${b.category})`);
  });

  const choice = await rl.question('Enter number [1]: ');
  const selectedIndex = Number(choice.trim() || '1') - 1;
  const business = businesses[selectedIndex] ?? businesses[0]!;

  const callerPhone = (await rl.question('Caller phone [+919876543210]: ')).trim() || '+919876543210';

  const llmProvider = env.resolvedGeminiApiKey
    ? new GeminiProvider({ apiKey: env.resolvedGeminiApiKey, model: env.GEMINI_MODEL })
    : null;

  console.log(
    llmProvider
      ? `\n[Mode] Gemini API (${env.GEMINI_MODEL})`
      : '\n[Mode] Deterministic fallback (GEMINI_API_KEY not set in .env)',
  );
  console.log('Type "exit" to quit.\n');

  const store = new MockBusinessStore();
  const toolRegistry = new ToolRegistry(store);
  const agent = new VoiceAgent({ llmProvider, toolRegistry });
  const session = createCallSession({
    callSid: `CLI_${randomUUID().slice(0, 8)}`,
    businessId: business.id,
    callerPhone,
  });

  const greeting = agent.startSession(session);
  console.log(`AI (${session.state}): ${greeting}\n`);

  while (true) {
    const line = await rl.question('You: ');
    if (line.trim().toLowerCase() === 'exit') {
      break;
    }

    const result = await agent.handleUserMessage(session, line);
    console.log(
      `AI [${result.state} | ${result.language} | ${result.latencyMs}ms]: ${result.reply}\n`,
    );
  }

  rl.close();
}

main().catch((err) => {
  console.error('CLI error:', err);
  process.exit(1);
});
