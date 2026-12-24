import { describe, it, expect } from 'vitest';
import { VoiceAgent } from '../../src/agent/agent.js';
import { createCallSession } from '../../src/agent/conversation-state.js';
import { buildSilencePrompt } from '../../src/agent/response-manager.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import type { LlmProvider } from '../../src/agent/llm-provider.js';
import { LlmProviderError } from '../../src/utils/errors.js';
import { addDays, formatDateInTimezone } from '../../src/utils/time.js';

describe('Stage 5 Handoff, Silence, Failure Recovery & Safety', () => {
  it('saves callback when human staff is unavailable', async () => {
    const store = new MockBusinessStore({ simulateHumanAvailable: false });
    const agent = new VoiceAgent({ llmProvider: null, toolRegistry: new ToolRegistry(store) });
    const session = createCallSession({
      callSid: 'CA_HO_1',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const turn = await agent.handleUserMessage(session, 'I want to talk to a human manager');
    expect(turn.handoffTriggered).toBe(true);
    expect(turn.state).toBe('CALLBACK_REQUEST');
    expect(turn.reply.toLowerCase()).toContain('callback');
    expect(store.getHandoffs()).toHaveLength(1);
    expect(store.getHandoffs()[0]?.status).toBe('callback_saved');
  });

  it('transfers when human staff is available', async () => {
    const store = new MockBusinessStore({ simulateHumanAvailable: true });
    const agent = new VoiceAgent({ llmProvider: null, toolRegistry: new ToolRegistry(store) });
    const session = createCallSession({
      callSid: 'CA_HO_2',
      businessId: 'techfix-repair',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const turn = await agent.handleUserMessage(session, 'Connect me to staff please');
    expect(turn.handoffTriggered).toBe(true);
    expect(turn.state).toBe('HUMAN_HANDOFF');
    expect(store.getHandoffs()[0]?.status).toBe('transferred');
  });

  it('escalates to human after two failed attempts', async () => {
    const store = new MockBusinessStore({ simulateHumanAvailable: false });
    const agent = new VoiceAgent({ llmProvider: null, toolRegistry: new ToolRegistry(store) });
    const session = createCallSession({
      callSid: 'CA_FAIL_2',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const first = await agent.handleUserMessage(session, 'blah blah random xyz');
    expect(first.handoffTriggered).toBeFalsy();
    expect(session.failedAttempts).toBe(1);

    const second = await agent.handleUserMessage(session, 'still nonsense 12345');
    expect(second.handoffTriggered).toBe(true);
    expect(store.getHandoffs()).toHaveLength(1);
  });

  it('handles self-harm / emergency with immediate 112 instruction', async () => {
    const store = new MockBusinessStore();
    const agent = new VoiceAgent({ llmProvider: null, toolRegistry: new ToolRegistry(store) });
    const session = createCallSession({
      callSid: 'CA_SAFE_1',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const turn = await agent.handleUserMessage(session, 'I want to hurt myself');
    expect(turn.emergencyTriggered).toBe(true);
    expect(turn.reply).toContain('112');
    expect(turn.bookingCreated).toBeFalsy();
  });

  it('recovers gracefully when LLM provider times out', async () => {
    const failingLlm: LlmProvider = {
      name: 'failing-llm',
      async generate() {
        throw new LlmProviderError('LLM request timed out', 'ABORTED_OR_TIMEOUT');
      },
    };
    const store = new MockBusinessStore();
    const agent = new VoiceAgent({
      llmProvider: failingLlm,
      toolRegistry: new ToolRegistry(store),
    });
    const session = createCallSession({
      callSid: 'CA_TIMEOUT_1',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const day = addDays(formatDateInTimezone(new Date(), 'Asia/Kolkata'), 2);
    const turn = await agent.handleUserMessage(session, `Haircut ${day} 11:00`);
    expect(turn.state).toBe('COLLECT_CUSTOMER_NAME');
    expect(turn.reply.toLowerCase()).toContain('available');
  });

  it('never claims success when database createBooking throws', async () => {
    const store = new MockBusinessStore();
    const agent = new VoiceAgent({ llmProvider: null, toolRegistry: new ToolRegistry(store) });
    const session = createCallSession({
      callSid: 'CA_DB_FAIL',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const day = addDays(formatDateInTimezone(new Date(), 'Asia/Kolkata'), 2);
    await agent.handleUserMessage(session, `Haircut ${day} 11:00`);
    await agent.handleUserMessage(session, 'Raj');

    // Simulate DB failure during final booking write.
    store.createBooking = async () => {
      throw new Error('DB connection lost');
    };

    const result = await agent.handleUserMessage(session, 'Yes confirm');
    expect(result.bookingCreated).toBe(false);
    expect(result.reply.toLowerCase()).not.toContain('confirmed');
    expect(result.state).toBe('COLLECT_TIME');
  });

  it('repeats politely on first silence and wraps up on second silence', () => {
    const first = buildSilencePrompt(1, 'en');
    const second = buildSilencePrompt(2, 'en');
    expect(first.toLowerCase()).toContain('still there');
    expect(second.toLowerCase()).toContain('goodbye');
  });
});
