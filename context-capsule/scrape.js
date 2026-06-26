/* Shared chat scraper — loaded by content.js and injectable via scripting API */
function contextCapsuleScrapeChat() {
  const LOG = "[Context Capsule]";

  const MESSAGE_SELECTORS = {
    claude: [
      '[data-testid="chat-message"]',
      'div.font-claude-message',
      'div[class*="font-claude-message"]',
      'div.font-user-message',
      'div[class*="font-user-message"]',
      '[data-testid="user-message"]',
      ".human-turn",
      ".assistant-turn",
    ],
    chatgpt: [
      'div[data-message-author-role="user"]',
      'div[data-message-author-role="assistant"]',
      'article[data-testid*="conversation-turn"]',
      'div[data-message-author-role]',
    ],
  };

  function getPlatform() {
    const host = location.hostname;
    if (host.includes("claude.ai")) return "claude";
    if (host.includes("chatgpt.com") || host.includes("chat.openai.com")) return "chatgpt";
    return null;
  }

  function inferClaudeRole(el) {
    const selfClass = typeof el.className === "string" ? el.className : "";
    const selfTestId = el.getAttribute("data-testid") || "";

    if (
      selfTestId === "user-message" ||
      /font-user-message/i.test(selfClass) ||
      el.classList.contains("human-turn")
    ) {
      return "user";
    }

    if (
      /font-claude-message/i.test(selfClass) ||
      el.classList.contains("font-claude-message") ||
      el.classList.contains("assistant-turn")
    ) {
      return "assistant";
    }

    const container = el.closest('[data-testid="chat-message"]') || el;
    const containerClass = typeof container.className === "string" ? container.className : "";
    const ariaLabel = (container.getAttribute("aria-label") || "").toLowerCase();

    if (/user|you/i.test(ariaLabel) || /font-user-message|human-turn/i.test(containerClass)) {
      return "user";
    }
    if (/claude|assistant/i.test(ariaLabel) || /font-claude-message|assistant-turn/i.test(containerClass)) {
      return "assistant";
    }

    const userChild = el.querySelector(
      '[class*="font-user-message"], .human-turn, [data-testid="user-message"]'
    );
    if (userChild) return "user";

    const idx = Array.from(
      document.querySelectorAll('[data-testid="chat-message"], div[class*="font-claude-message"], div[class*="font-user-message"]')
    ).indexOf(el.closest('[data-testid="chat-message"]') || el);

    return idx % 2 === 0 ? "user" : "assistant";
  }

  function inferChatGPTRole(el) {
    const role = (el.getAttribute("data-message-author-role") || "").toLowerCase();
    if (role === "user" || role === "assistant") return role;

    const turn = el.closest('article[data-testid*="conversation-turn"]');
    if (turn) {
      const turnRole = (turn.getAttribute("data-turn") || "").toLowerCase();
      if (turnRole === "user" || turnRole === "assistant") return turnRole;
    }

    return "assistant";
  }

  function getMessageText(el) {
    return (el.innerText || el.textContent || "").trim();
  }

  const platform = getPlatform();
  console.log(`${LOG} scrapeChat() on ${platform ?? "unknown"} — ${location.href}`);

  if (!platform) {
    console.warn(`${LOG} Unsupported host: ${location.hostname}`);
    return "";
  }

  const selectors = MESSAGE_SELECTORS[platform];
  const seen = new Set();
  const matches = [];

  for (const sel of selectors) {
    const found = document.querySelectorAll(sel);
    console.log(`${LOG} selector "${sel}" → ${found.length} element(s)`);

    found.forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      matches.push({ el, matchedSelector: sel });
    });
  }

  console.log(`${LOG} total unique elements: ${matches.length}`);

  const entries = [];

  matches.forEach(({ el, matchedSelector }) => {
    const text = getMessageText(el);
    if (!text) {
      console.log(`${LOG} skipping empty element from "${matchedSelector}"`);
      return;
    }

    const role = platform === "chatgpt" ? inferChatGPTRole(el) : inferClaudeRole(el);

    const isNested = entries.some((entry) => entry.el !== el && entry.el.contains(el));
    if (isNested) return;

    const outerIndex = entries.findIndex((entry) => entry.el !== el && el.contains(entry.el));
    if (outerIndex !== -1) entries.splice(outerIndex, 1);

    entries.push({ role, text, el, matchedSelector });
    console.log(
      `${LOG} captured ${role} (${text.length} chars) via "${matchedSelector}":`,
      text.slice(0, 100) + (text.length > 100 ? "…" : "")
    );
  });

  if (entries.length === 0) {
    console.warn(`${LOG} no messages matched — trying conversation container fallback`);
    const fallbackRoot = document.querySelector('[data-testid="conversation"]');
    if (!fallbackRoot) {
      console.warn(`${LOG} no conversation container found`);
      return "";
    }
    const fallback = (fallbackRoot.innerText || "").trim().slice(-6000);
    console.log(`${LOG} fallback text length: ${fallback.length}`);
    return fallback;
  }

  entries.sort((a, b) => {
    const pos = a.el.compareDocumentPosition(b.el);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  const MAX_MESSAGES = 20;
  const MAX_CHARS_PER_MSG = 2000;
  const recent = entries.slice(-MAX_MESSAGES);

  const transcript = recent
    .map(({ role, text }) => {
      const clipped =
        text.length > MAX_CHARS_PER_MSG
          ? text.slice(0, MAX_CHARS_PER_MSG) + "…[truncated]"
          : text;
      return `${role === "user" ? "User" : "Assistant"}:\n${clipped}`;
    })
    .join("\n\n");

  console.log(`${LOG} final transcript: ${recent.length} message(s), ${transcript.length} chars`);
  return transcript;
}
