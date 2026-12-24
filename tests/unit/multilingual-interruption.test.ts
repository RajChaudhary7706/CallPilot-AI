import { describe, it, expect } from 'vitest';
import { detectLanguage, languageToTwilioLocale } from '../../src/agent/language-manager.js';
import { InterruptionManager } from '../../src/agent/interruption-manager.js';
import { chunkTextForStreaming, sanitizeForSpeech } from '../../src/agent/response-manager.js';
import { VoiceAgent } from '../../src/agent/agent.js';
import { createCallSession } from '../../src/agent/conversation-state.js';
import { MockBusinessStore } from '../../src/tools/mock-store.js';
import { ToolRegistry } from '../../src/tools/registry.js';
import {
  addDays,
  extractTimeFromText,
  extractWeekdayFromText,
  formatDateInTimezone,
  formatTimeForSpeech,
} from '../../src/utils/time.js';
import { TurnLatencyTracker } from '../../src/utils/latency.js';

describe('Stage 4 Multilingual, Switching, Streaming & Interruptions', () => {
  it('detects Hindi (Devanagari), Hinglish, and English accurately', () => {
    expect(detectLanguage('मुझे कल अपॉइंटमेंट चाहिए')).toBe('hi');
    expect(detectLanguage('Mujhe kal haircut book karna hai')).toBe('hinglish');
    expect(detectLanguage('I would like to book a haircut tomorrow')).toBe('en');

    expect(languageToTwilioLocale('hi')).toBe('hi-IN');
    expect(languageToTwilioLocale('hinglish')).toBe('hi-IN');
    expect(languageToTwilioLocale('en')).toBe('en-IN');
  });

  it('switches language mid-call during an active booking conversation', async () => {
    const store = new MockBusinessStore();
    const agent = new VoiceAgent({ llmProvider: null, toolRegistry: new ToolRegistry(store) });
    const session = createCallSession({
      callSid: 'CA_SWITCH_1',
      businessId: 'style-studio',
      callerPhone: '+919876543210',
    });
    agent.startSession(session);

    const day = addDays(formatDateInTimezone(new Date(), 'Asia/Kolkata'), 2);
    const t1 = await agent.handleUserMessage(session, 'Mujhe kal appointment chahiye');
    expect(t1.language).toBe('hinglish');

    const t2 = await agent.handleUserMessage(session, `Actually, can I get a haircut on ${day}?`);
    expect(t2.language).toBe('en');
    expect(session.bookingDraft.serviceId).toBe('svc-haircut');
    expect(session.bookingDraft.date).toBe(day);
  });

  it('cancels active turn and marks stale generation invalid on interruption', () => {
    const mgr = new InterruptionManager();
    const turn1 = mgr.beginTurn('CA_INT_1');
    expect(mgr.isCurrent(turn1)).toBe(true);

    const interrupted = mgr.interrupt('CA_INT_1');
    expect(interrupted).toBe(true);
    expect(turn1.controller.signal.aborted).toBe(true);
    expect(mgr.isCurrent(turn1)).toBe(false);

    const turn2 = mgr.beginTurn('CA_INT_1');
    expect(mgr.isCurrent(turn2)).toBe(true);
    expect(mgr.isCurrent(turn1)).toBe(false);

    mgr.clearCall('CA_INT_1');
    expect(mgr.isCurrent(turn2)).toBe(false);
  });

  it('sanitizes markdown/emojis and chunks text for streaming', () => {
    const raw = '**Hello!** 😊\n- Haircut Rs 400\n- Facial Rs 1500';
    const clean = sanitizeForSpeech(raw);
    expect(clean).not.toContain('*');
    expect(clean).not.toContain('😊');
    expect(clean).toContain('Haircut Rs 400');

    const chunks = chunkTextForStreaming(
      'Thank you! Your Haircut appointment is confirmed for tomorrow at 11 AM under the name Raj.',
      6,
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe(
      'Thank you! Your Haircut appointment is confirmed for tomorrow at 11 AM under the name Raj.',
    );
  });

  it('formats times clearly for both English and Hindi/Hinglish speech', () => {
    expect(formatTimeForSpeech('11:00', 'en')).toBe('11 AM');
    expect(formatTimeForSpeech('16:00', 'en')).toBe('4 PM');
    expect(formatTimeForSpeech('11:00', 'hinglish')).toBe('subah 11 baje');
    expect(formatTimeForSpeech('16:00', 'hinglish')).toBe('dopahar 4 baje');
  });

  it('tracks real turn latency metrics accurately', () => {
    const tracker = new TurnLatencyTracker(1000);
    tracker.markFirstToken(1120);
    tracker.addToolDuration(35);
    const metrics = tracker.complete(1250);

    expect(metrics.timeToFirstTokenMs).toBe(120);
    expect(metrics.totalTurnMs).toBe(250);
    expect(metrics.toolDurationMs).toBe(35);
  });

  it('picks the last weekday and last time when caller corrects themselves', () => {
    expect(extractWeekdayFromText('not Tuesday, Saturday')).toBe('saturday');
    expect(extractWeekdayFromText('nahi Friday nahi, Monday')).toBe('monday');
    expect(extractTimeFromText('not 11 am, make it 4 pm')).toBe('16:00');
    expect(extractTimeFromText('10:00 nahi 14:30 chahiye')).toBe('14:30');
  });
});
