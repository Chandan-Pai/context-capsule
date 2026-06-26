(function () {
  "use strict";

  const LOG_PREFIX = "[Context Capsule]";
  const OVERLAY_ID = "context-capsule-overlay";
  const SESSION_KEY_PREFIX = "cc-overlay-dismissed:";

  const INPUT_SELECTORS = {
    claude: [
      'div[contenteditable="true"][data-testid]',
      'div.ProseMirror[contenteditable="true"]',
      '[data-testid="composer-input"]',
      '[aria-label*="Message Claude" i][contenteditable="true"]',
      'div[role="textbox"][contenteditable="true"]',
      'div[contenteditable="true"][placeholder]',
      'div[contenteditable="true"]',
    ],
    chatgpt: [
      '#prompt-textarea[contenteditable="true"]',
      '[data-testid="prompt-textarea"]',
      'div.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][data-placeholder]',
      'div[role="textbox"][contenteditable="true"]',
      'div[contenteditable="true"]',
    ],
  };

  function getPlatform() {
    const host = location.hostname;
    if (host.includes("claude.ai")) return "claude";
    if (host.includes("chatgpt.com") || host.includes("chat.openai.com")) return "chatgpt";
    return null;
  }

  function queryFirst(selectors) {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function scrapeChat() {
    return contextCapsuleScrapeChat();
  }

  window.__contextCapsuleScrape = scrapeChat;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "SCRAPE_CHAT") {
      const text = contextCapsuleScrapeChat();
      sendResponse({ text });
      return true;
    }
    return false;
  });

  function findInput() {
    const platform = getPlatform();
    if (!platform) return null;
    return queryFirst(INPUT_SELECTORS[platform]);
  }

  function isInputEmpty(input) {
    const text = (input.innerText || input.textContent || "").trim();
    return text.length === 0;
  }

  function countUserMessages() {
    const platform = getPlatform();
    if (!platform) return 0;

    if (platform === "chatgpt") {
      return document.querySelectorAll('div[data-message-author-role="user"]').length;
    }

    return document.querySelectorAll(
      '[data-testid="user-message"], div[class*="font-user-message"], .human-turn'
    ).length;
  }

  function isNewChat() {
    const platform = getPlatform();
    if (!platform) return false;

    if (platform === "claude") {
      if (/\/new\/?$/.test(location.pathname)) return true;
      return countUserMessages() === 0;
    }

    if (platform === "chatgpt") {
      const path = location.pathname;
      if (path === "/" || path === "") return true;
      return countUserMessages() === 0;
    }

    return false;
  }

  function sessionDismissKey() {
    return SESSION_KEY_PREFIX + location.pathname + location.search;
  }

  function wasDismissed() {
    try {
      return sessionStorage.getItem(sessionDismissKey()) === "1";
    } catch {
      return false;
    }
  }

  function markDismissed() {
    try {
      sessionStorage.setItem(sessionDismissKey(), "1");
    } catch {
      /* ignore */
    }
  }

  function removeOverlay() {
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();
  }

  function injectText(input, text) {
    input.focus();

    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);

    const inserted = document.execCommand("insertText", false, text);

    input.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: text,
      })
    );

    if (!inserted) {
      input.textContent = text;
      input.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          inputType: "insertFromPaste",
          data: text,
        })
      );
    }

    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function waitForInput(timeoutMs = 15000) {
    return new Promise((resolve) => {
      const immediate = findInput();
      if (immediate) {
        resolve(immediate);
        return;
      }

      let settled = false;
      const deadline = Date.now() + timeoutMs;

      const observer = new MutationObserver(() => {
        const input = findInput();
        if (input) {
          settled = true;
          observer.disconnect();
          resolve(input);
        } else if (Date.now() > deadline) {
          settled = true;
          observer.disconnect();
          resolve(null);
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });

      const timer = setInterval(() => {
        if (settled) {
          clearInterval(timer);
          return;
        }
        const input = findInput();
        if (input) {
          settled = true;
          clearInterval(timer);
          observer.disconnect();
          resolve(input);
        } else if (Date.now() > deadline) {
          settled = true;
          clearInterval(timer);
          observer.disconnect();
          resolve(null);
        }
      }, 300);
    });
  }

  async function applyCapsule() {
    const res = await chrome.runtime.sendMessage({ type: "BUILD_CAPSULE" });
    if (!res?.ok || !res.capsule?.trim()) return false;

    const input = await waitForInput();
    if (!input) return false;

    injectText(input, res.capsule);
    return true;
  }

  function showOverlay() {
    if (document.getElementById(OVERLAY_ID)) return;

    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.className = "cc-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "Context Capsule");

    overlay.innerHTML = `
      <div class="cc-card">
        <div class="cc-header">
          <span class="cc-icon" aria-hidden="true">⬡</span>
          <span class="cc-title">Context Capsule</span>
          <button type="button" class="cc-close" aria-label="Dismiss">×</button>
        </div>
        <p class="cc-message">Use your context?</p>
        <p class="cc-hint">Inject your master and session context into this new chat.</p>
        <div class="cc-actions">
          <button type="button" class="cc-btn cc-btn-secondary" data-action="no">Not now</button>
          <button type="button" class="cc-btn cc-btn-primary" data-action="yes">Yes, inject</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const close = () => {
      markDismissed();
      removeOverlay();
    };

    overlay.querySelector(".cc-close").addEventListener("click", close);
    overlay.querySelector('[data-action="no"]').addEventListener("click", close);

    overlay.querySelector('[data-action="yes"]').addEventListener("click", async () => {
      const btn = overlay.querySelector('[data-action="yes"]');
      btn.disabled = true;
      btn.textContent = "Injecting…";

      const ok = await applyCapsule();
      if (ok) {
        markDismissed();
        removeOverlay();
      } else {
        btn.disabled = false;
        btn.textContent = "Yes, inject";
        const hint = overlay.querySelector(".cc-hint");
        hint.textContent = "Could not find the chat input. Click in the box and try again.";
        hint.classList.add("cc-hint-error");
      }
    });
  }

  async function maybeShowOverlay() {
    if (!getPlatform()) return;
    if (!isNewChat()) return;
    if (wasDismissed()) return;

    const res = await chrome.runtime.sendMessage({ type: "GET_CONTEXT" });
    if (!res?.ok) return;

    const hasMaster = Boolean((res.masterContext ?? "").trim());
    const hasSession = Boolean((res.sessionContext ?? "").trim());
    if (!hasMaster && !hasSession) return;

    const input = findInput();
    if (input && !isInputEmpty(input)) return;

    showOverlay();
  }

  let overlayTimer = null;

  function scheduleOverlayCheck() {
    clearTimeout(overlayTimer);
    overlayTimer = setTimeout(maybeShowOverlay, 600);
  }

  function onNavigation() {
    removeOverlay();
    scheduleOverlayCheck();
  }

  const origPushState = history.pushState.bind(history);
  const origReplaceState = history.replaceState.bind(history);

  history.pushState = function (...args) {
    origPushState(...args);
    onNavigation();
  };

  history.replaceState = function (...args) {
    origReplaceState(...args);
    onNavigation();
  };

  window.addEventListener("popstate", onNavigation);

  const domObserver = new MutationObserver(() => {
    if (!document.getElementById(OVERLAY_ID) && isNewChat() && !wasDismissed()) {
      scheduleOverlayCheck();
    }
  });

  if (document.body) {
    domObserver.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      domObserver.observe(document.body, { childList: true, subtree: true });
    });
  }

  scheduleOverlayCheck();
})();
