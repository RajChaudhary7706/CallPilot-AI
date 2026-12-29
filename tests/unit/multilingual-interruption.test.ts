import { describe, it, expect } from 'vitest';
import { detectLanguage } from '../../src/agent/language-manager.js';
import { InterruptionManager } from '../../src/agent/interruption-manager.js';
import { chunkTextForStreaming, sanitizeForSpeech } from '../../src/agent/response-manager.js';
import { replyLocale } from '../../src/config/voice.js';
import { formatTimeForSpeech } from '../../src/utils/time.js';
import { TurnLatencyTracker } from '../../src/utils/latency.js';

describe('Stage 4 Multilingual, Switching, Streaming & Interruptions', () => {
  it('detects Hindi (Devanagari), Hinglish, and English accurately', () => {
    expect(detectLanguage('मुझे कल अपॉइंटमेंट चाहिए')).toBe('hi');
    expect(detectLanguage('Mujhe kal haircut book karna hai')).toBe('hinglish');
    expect(detectLanguage('I would like to book a haircut tomorrow')).toBe('en');

    expect(replyLocale('Sure, which day?', 'en')).toBe('en-IN');
    expect(replyLocale('ठीक है', 'en')).toBe('hi-IN');
    expect(replyLocale('Theek hai', 'hinglish')).toBe('hi-IN');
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

});
