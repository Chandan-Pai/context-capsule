export const LIMITS = {
  TOTAL_CAPSULE: 800,
  MASTER_MAX: 250,
  SESSION_MAX: 400,
  SUMMARY_TARGET: 250,
  SUMMARY_INPUT_TOKENS: 1800,
  MODEL_CONTEXT: 4096,
  SCRAPE_MAX_MESSAGES: 20,
  SCRAPE_MAX_CHARS_PER_MSG: 2000,
  SCRAPE_FALLBACK_CHARS: 6000,
};

export function estimateTokens(text) {
  if (!text) return 0;
  // Slightly pessimistic for code-heavy chats (BPE uses more tokens than words).
  return Math.ceil(text.trim().split(/\s+/).filter(Boolean).length * 1.5);
}

export function truncateToTokens(text, maxTokens, { fromEnd = false } = {}) {
  if (!text || maxTokens <= 0) return "";

  const maxChars = Math.floor(maxTokens * 2.5);
  let working = text.trim();

  if (working.length > maxChars) {
    working = fromEnd
      ? "[…]\n" + working.slice(-maxChars)
      : working.slice(0, maxChars) + "…";
  }

  const words = working.split(/\s+/).filter(Boolean);
  const maxWords = Math.floor(maxTokens / 1.5);

  if (words.length > maxWords) {
    const slice = fromEnd ? words.slice(-maxWords) : words.slice(0, maxWords);
    const prefix = fromEnd && words.length > maxWords ? "[…] " : "";
    const suffix = !fromEnd && words.length > maxWords ? "…" : "";
    working = prefix + slice.join(" ") + suffix;
  }

  return working;
}

export function trimChatForSummary(chatText) {
  if (!chatText) return "";
  return truncateToTokens(chatText.trim(), LIMITS.SUMMARY_INPUT_TOKENS, { fromEnd: true });
}

export function buildCapsule(master, session) {
  const masterRaw = (master ?? "").trim();
  const sessionRaw = (session ?? "").trim();

  if (!masterRaw && !sessionRaw) return "";

  const masterBody = truncateToTokens(masterRaw, LIMITS.MASTER_MAX);
  const masterBlock = masterBody ? `=== MASTER CONTEXT ===\n${masterBody}` : "";
  const masterTokens = estimateTokens(masterBlock);

  const sessionHeaderTokens = 8;
  const sessionBudget = Math.max(
    0,
    LIMITS.TOTAL_CAPSULE - masterTokens - (sessionRaw ? sessionHeaderTokens : 0)
  );
  const sessionBody = truncateToTokens(sessionRaw, Math.min(LIMITS.SESSION_MAX, sessionBudget));
  const sessionBlock = sessionBody ? `=== SESSION CONTEXT ===\n${sessionBody}` : "";

  let capsule = [masterBlock, sessionBlock].filter(Boolean).join("\n\n");

  if (estimateTokens(capsule) > LIMITS.TOTAL_CAPSULE) {
    capsule = truncateToTokens(capsule, LIMITS.TOTAL_CAPSULE);
  }

  return capsule;
}
