export function sanitizeForSpeech(text: string): string {
  let clean = text;
  // Remove markdown bold/italic/code/headings
  clean = clean.replace(/[*_`#>~]+/g, '');
  // Remove bullet prefixes at line starts
  clean = clean.replace(/^\s*[-•]\s+/gm, '');
  // Remove emojis and miscellaneous pictographs
  clean = clean.replace(
    /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu,
    '',
  );
  // Collapse whitespace and newlines to natural spoken spacing
  clean = clean.replace(/\s+/g, ' ').trim();
  return clean;
}

/**
 * Splits a sanitized spoken response into natural phrase chunks for low-latency
 * ConversationRelay streaming (`{ type: "text", token, last }`).
 */
export function chunkTextForStreaming(text: string, maxChunkWords = 8): string[] {
  const clean = sanitizeForSpeech(text);
  if (!clean) {
    return [];
  }
  const words = clean.split(' ');
  if (words.length <= maxChunkWords) {
    return [clean];
  }

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxChunkWords) {
    const slice = words.slice(i, i + maxChunkWords).join(' ');
    const isLast = i + maxChunkWords >= words.length;
    chunks.push(isLast ? slice : `${slice} `);
  }
  return chunks;
}

export function buildSilencePrompt(attempt: number, language: 'hi' | 'en' | 'hinglish'): string {
  if (attempt <= 1) {
    return language === 'en'
      ? 'Are you still there? Whenever you are ready, please tell me how I can help.'
      : 'Kya aap line par hain? Jab aap ready hon, bataiye main aapki kya help kar sakti hoon.';
  }
  return language === 'en'
    ? 'I did not hear a response. I have noted a callback option for you. Please call back anytime. Goodbye!'
    : 'Mujhe koi response nahi mila. Aap jab chahein dobara call kar sakte hain. Thank you aur goodbye!';
}
