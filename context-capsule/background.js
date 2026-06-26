import { CreateMLCEngine } from "./node_modules/@mlc-ai/web-llm/lib/index.js";
import {
  LIMITS,
  estimateTokens,
  truncateToTokens,
  trimChatForSummary,
  buildCapsule,
} from "./tokens.js";

const MODEL_ID = "Phi-3.5-mini-instruct-q4f16_1-MLC";
const STORAGE_KEYS = {
  master: "masterContext",
  masterDraft: "masterContextDraft",
  session: "sessionContext",
};

const SUMMARY_PROMPT = `Summarize this chat in under 100 words. Be extremely brief.

## What was worked on
## Decisions made
## Next steps

Chat:
`;

const MASTER_COMPRESS_PROMPT = `Compress this personal context into under 180 words (~250 tokens). Terse bullets only.

Keep: who I am, current goal, top rules, key verified numbers, dead-end employers (short list), sponsor-friendly employers (short list), active priorities.
Drop: outreach thread details, long explanations, duplicates, rejected apps list.

Output plain text bullets, no preamble.

Document:
`;

let enginePromise = null;

function getEngine() {
  if (!enginePromise) {
    enginePromise = CreateMLCEngine(
      MODEL_ID,
      {
        initProgressCallback: (report) => {
          chrome.runtime.sendMessage({
            type: "SUMMARIZE_PROGRESS",
            progress: report.progress,
            text: report.text,
          }).catch(() => {});
        },
      },
      { context_window_size: LIMITS.MODEL_CONTEXT }
    ).catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

async function summarizeChat(chatText) {
  const engine = await getEngine();
  const trimmedInput = trimChatForSummary(chatText);
  const promptTokens = estimateTokens(SUMMARY_PROMPT + trimmedInput);

  console.log(
    `[Context Capsule] Summarize input: ~${promptTokens} est. tokens, ${trimmedInput.length} chars`
  );

  if (promptTokens > LIMITS.MODEL_CONTEXT - LIMITS.SUMMARY_TARGET - 100) {
    throw new Error(
      "Chat is too long to summarize locally. Try a shorter conversation or clear older messages."
    );
  }

  const reply = await engine.chat.completions.create({
    messages: [
      {
        role: "user",
        content: SUMMARY_PROMPT + trimmedInput,
      },
    ],
    temperature: 0.2,
    max_tokens: LIMITS.SUMMARY_TARGET + 50,
    stream: false,
  });

  let summary = reply.choices?.[0]?.message?.content?.trim() ?? "";
  summary = truncateToTokens(summary, LIMITS.SESSION_MAX);
  return summary;
}

async function compressMasterContext(rawText) {
  const engine = await getEngine();
  const trimmedInput = truncateToTokens(rawText.trim(), LIMITS.SUMMARY_INPUT_TOKENS, {
    fromEnd: false,
  });
  const promptTokens = estimateTokens(MASTER_COMPRESS_PROMPT + trimmedInput);

  console.log(
    `[Context Capsule] Compress master input: ~${promptTokens} est. tokens, ${trimmedInput.length} chars`
  );

  if (promptTokens > LIMITS.MODEL_CONTEXT - LIMITS.MASTER_MAX - 100) {
    throw new Error("Master context is too long to compress in one pass. Trim it slightly and retry.");
  }

  const reply = await engine.chat.completions.create({
    messages: [
      {
        role: "user",
        content: MASTER_COMPRESS_PROMPT + trimmedInput,
      },
    ],
    temperature: 0.2,
    max_tokens: LIMITS.MASTER_MAX + 80,
    stream: false,
  });

  let compressed = reply.choices?.[0]?.message?.content?.trim() ?? "";
  compressed = truncateToTokens(compressed, LIMITS.MASTER_MAX);
  return compressed;
}

async function scrapeActiveTabChat(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "SCRAPE_CHAT" });
    if (response?.text?.trim()) {
      return response.text;
    }
  } catch {
    // Content script not loaded on this tab yet — inject and scrape below.
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["scrape.js"],
  });

  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      if (typeof contextCapsuleScrapeChat === "function") {
        return contextCapsuleScrapeChat();
      }
      return "";
    },
  });

  return result ?? "";
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "COMPRESS_MASTER") {
    (async () => {
      try {
        const raw = (message.text ?? "").trim();
        if (!raw) {
          sendResponse({ ok: false, error: "Nothing to compress. Paste your master context first." });
          return;
        }

        chrome.runtime.sendMessage({
          type: "SUMMARIZE_STARTED",
          status: "Compressing master context locally…",
        }).catch(() => {});

        const compressed = await compressMasterContext(raw);
        await chrome.storage.local.set({
          [STORAGE_KEYS.master]: compressed,
          [STORAGE_KEYS.masterDraft]: raw,
        });

        sendResponse({
          ok: true,
          compressed,
          tokens: estimateTokens(compressed),
          draftTokens: estimateTokens(raw),
        });
      } catch (err) {
        console.error("[Context Capsule] Compress master failed:", err);
        sendResponse({
          ok: false,
          error: err?.message ?? "Compression failed. Ensure WebGPU is available.",
        });
      }
    })();
    return true;
  }

  if (message.type === "SAVE_SESSION") {
    (async () => {
      try {
        const tabId = message.tabId;
        if (!tabId) throw new Error("No active tab.");

        const chatText = await scrapeActiveTabChat(tabId);
        if (!chatText.trim()) {
          sendResponse({
            ok: false,
            error:
              "No chat messages found. Make sure you are on an active Claude or ChatGPT conversation, then refresh the page and try again.",
          });
          return;
        }

        chrome.runtime.sendMessage({
          type: "SUMMARIZE_STARTED",
          status: "Loading local model (first run may take a few minutes)…",
        }).catch(() => {});

        const summary = await summarizeChat(chatText);
        const savedAt = new Date().toISOString();

        await chrome.storage.local.set({
          [STORAGE_KEYS.session]: summary,
          sessionSavedAt: savedAt,
        });

        sendResponse({
          ok: true,
          summary,
          savedAt,
          tokens: estimateTokens(summary),
        });
      } catch (err) {
        console.error("[Context Capsule] Summarize failed:", err);
        sendResponse({
          ok: false,
          error: err?.message ?? "Summarization failed. Ensure WebGPU is available.",
        });
      }
    })();
    return true;
  }

  if (message.type === "GET_CONTEXT") {
    chrome.storage.local
      .get([
        STORAGE_KEYS.master,
        STORAGE_KEYS.masterDraft,
        STORAGE_KEYS.session,
        "sessionSavedAt",
      ])
      .then((data) => {
        const master = (data[STORAGE_KEYS.master] ?? "").trim();
        const draft = (data[STORAGE_KEYS.masterDraft] ?? "").trim();
        const session = (data[STORAGE_KEYS.session] ?? "").trim();
        sendResponse({
          ok: true,
          ...data,
          masterContext: master,
          masterContextDraft: draft,
          masterTokens: estimateTokens(master),
          draftTokens: estimateTokens(draft),
          sessionTokens: estimateTokens(session),
          capsuleTokens: estimateTokens(buildCapsule(master, session)),
          limits: LIMITS,
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "SET_MASTER_CONTEXT") {
    const capped = truncateToTokens(message.text ?? "", LIMITS.MASTER_MAX);
    chrome.storage.local
      .set({ [STORAGE_KEYS.master]: capped })
      .then(() =>
        sendResponse({
          ok: true,
          text: capped,
          tokens: estimateTokens(capped),
          truncated: capped !== (message.text ?? "").trim(),
        })
      )
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "CLEAR_SESSION") {
    chrome.storage.local
      .remove([STORAGE_KEYS.session, "sessionSavedAt"])
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "CLEAR_MASTER") {
    chrome.storage.local
      .remove([STORAGE_KEYS.master])
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === "BUILD_CAPSULE") {
    chrome.storage.local
      .get([STORAGE_KEYS.master, STORAGE_KEYS.session])
      .then((data) => {
        const master = data[STORAGE_KEYS.master] ?? "";
        const session = data[STORAGE_KEYS.session] ?? "";
        const capsule = buildCapsule(master, session);
        sendResponse({
          ok: true,
          capsule,
          tokens: estimateTokens(capsule),
          limit: LIMITS.TOTAL_CAPSULE,
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
