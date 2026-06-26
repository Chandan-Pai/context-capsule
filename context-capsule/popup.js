import { LIMITS, estimateTokens, buildCapsule } from "./tokens.js";

const masterEl = document.getElementById("master-context");
const sessionEl = document.getElementById("session-context");
const sessionMetaEl = document.getElementById("session-meta");
const masterMetaEl = document.getElementById("master-meta");
const capsuleMetaEl = document.getElementById("capsule-meta");
const saveBtn = document.getElementById("save-session");
const saveLabel = document.getElementById("save-label");
const compressMasterBtn = document.getElementById("compress-master");
const uploadMasterBtn = document.getElementById("upload-master");
const masterFileInput = document.getElementById("master-file-input");
const clearMasterBtn = document.getElementById("clear-master");
const clearSessionBtn = document.getElementById("clear-session");
const statusBar = document.getElementById("status-bar");

let saveInProgress = false;
let compressInProgress = false;
let sessionText = "";
let injectionMaster = "";
let draftSaveTimer = null;

function setStatus(text, type = "info") {
  statusBar.textContent = text;
  statusBar.className = `status-bar ${type}`;
}

function formatDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function updateTokenMeta() {
  const draft = masterEl.value;
  const draftTokens = estimateTokens(draft);
  const injectionTokens = estimateTokens(injectionMaster);
  const sessionTokens = estimateTokens(sessionText);
  const capsuleTokens = estimateTokens(buildCapsule(injectionMaster, sessionText));

  masterMetaEl.textContent = `Draft: ~${draftTokens} tokens · Injection: ~${injectionTokens} / ${LIMITS.MASTER_MAX} tokens`;
  masterMetaEl.classList.toggle("over-limit", injectionTokens > LIMITS.MASTER_MAX);

  if (sessionText.trim()) {
    sessionMetaEl.textContent = `~${sessionTokens} tokens (max ${LIMITS.SESSION_MAX} when saved)`;
  }

  capsuleMetaEl.textContent =
    injectionMaster.trim() || sessionText.trim()
      ? `Combined injection: ~${capsuleTokens} / ${LIMITS.TOTAL_CAPSULE} tokens`
      : "";
  capsuleMetaEl.classList.toggle("over-limit", capsuleTokens > LIMITS.TOTAL_CAPSULE);
}

function renderSession(summary, savedAt) {
  sessionText = summary ?? "";
  if (!summary?.trim()) {
    sessionEl.textContent = "No session saved yet.";
    sessionEl.classList.add("empty");
    if (!savedAt) sessionMetaEl.textContent = "";
    updateTokenMeta();
    return;
  }
  sessionEl.textContent = summary;
  sessionEl.classList.remove("empty");
  const tokenNote = `~${estimateTokens(summary)} tokens`;
  sessionMetaEl.textContent = savedAt
    ? `Saved ${formatDate(savedAt)} · ${tokenNote}`
    : tokenNote;
  updateTokenMeta();
}

async function loadContext() {
  try {
    const data = await chrome.storage.local.get([
      "masterContext",
      "masterContextDraft",
      "sessionContext",
      "sessionSavedAt",
    ]);

    injectionMaster = data.masterContext ?? "";
    masterEl.value = data.masterContextDraft ?? data.masterContext ?? "";
    renderSession(data.sessionContext, data.sessionSavedAt);
    updateTokenMeta();

    if (masterEl.value.trim() && !injectionMaster.trim()) {
      setStatus("Draft loaded. Click Compress to create the injection version.", "info");
    }
  } catch (err) {
    setStatus(err?.message ?? "Failed to load context.", "error");
  }
}

function saveMasterDraft() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(async () => {
    try {
      await chrome.storage.local.set({ masterContextDraft: masterEl.value });
      updateTokenMeta();
    } catch (err) {
      setStatus(err?.message ?? "Failed to save draft.", "error");
    }
  }, 400);
}

async function saveMasterDraftNow() {
  clearTimeout(draftSaveTimer);
  try {
    await chrome.storage.local.set({ masterContextDraft: masterEl.value });
    updateTokenMeta();
  } catch (err) {
    setStatus(err?.message ?? "Failed to save draft.", "error");
    throw err;
  }
}

function handleMasterFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!file.name.toLowerCase().endsWith(".md")) {
    setStatus("Please select a .md file.", "error");
    event.target.value = "";
    return;
  }

  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const text = typeof reader.result === "string" ? reader.result : "";
      masterEl.value = text;
      await saveMasterDraftNow();
      setStatus(`Loaded ${file.name} into master draft.`, "success");
    } catch {
      setStatus("Failed to save uploaded file.", "error");
    } finally {
      event.target.value = "";
    }
  };
  reader.onerror = () => {
    setStatus("Failed to read file.", "error");
    event.target.value = "";
  };
  reader.readAsText(file);
}

async function compressMaster() {
  if (compressInProgress) return;

  const draft = masterEl.value.trim();
  if (!draft) {
    setStatus("Paste your master context first.", "error");
    return;
  }

  compressInProgress = true;
  compressMasterBtn.disabled = true;
  setStatus("Compressing master context locally…", "info");

  const res = await chrome.runtime.sendMessage({
    type: "COMPRESS_MASTER",
    text: draft,
  });

  compressInProgress = false;
  compressMasterBtn.disabled = false;

  if (res?.ok) {
    injectionMaster = res.compressed;
    setStatus(
      `Compressed ${res.draftTokens ?? "?"} → ~${res.tokens} tokens for injection.`,
      "success"
    );
    updateTokenMeta();
  } else {
    setStatus(res?.error ?? "Compression failed.", "error");
  }
}

async function saveSession() {
  if (saveInProgress) return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url ?? "";
  const supported =
    url.includes("claude.ai") || url.includes("chatgpt.com") || url.includes("chat.openai.com");

  if (!supported) {
    setStatus("Open Claude.ai or ChatGPT to save a session.", "error");
    return;
  }

  saveInProgress = true;
  saveBtn.disabled = true;
  saveLabel.textContent = "Summarizing…";
  setStatus("Scraping chat and loading local model…", "info");

  const res = await chrome.runtime.sendMessage({
    type: "SAVE_SESSION",
    tabId: tab.id,
  });

  saveInProgress = false;
  saveBtn.disabled = false;
  saveLabel.textContent = "Save Session";

  if (res?.ok) {
    renderSession(res.summary, res.savedAt);
    setStatus(`Session saved (~${res.tokens ?? estimateTokens(res.summary)} tokens).`, "success");
  } else {
    setStatus(res?.error ?? "Failed to save session.", "error");
  }
}

async function clearMaster() {
  if (!confirm("Clear your master context draft and injection version?")) return;
  try {
    await chrome.storage.local.remove(["masterContext", "masterContextDraft"]);
    masterEl.value = "";
    injectionMaster = "";
    updateTokenMeta();
    setStatus("Master context cleared.", "success");
  } catch (err) {
    setStatus(err?.message ?? "Failed to clear.", "error");
  }
}

async function clearSession() {
  if (!confirm("Clear the saved session context?")) return;
  const res = await chrome.runtime.sendMessage({ type: "CLEAR_SESSION" });
  if (res?.ok) {
    renderSession("", "");
    setStatus("Session context cleared.", "success");
  } else {
    setStatus(res?.error ?? "Failed to clear.", "error");
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "SUMMARIZE_PROGRESS" && (saveInProgress || compressInProgress)) {
    const pct = message.progress != null ? ` (${Math.round(message.progress * 100)}%)` : "";
    setStatus((message.text ?? "Loading model…") + pct, "info");
  }
  if (message.type === "SUMMARIZE_STARTED" && (saveInProgress || compressInProgress)) {
    setStatus(message.status ?? "Working…", "info");
  }
});

masterEl.addEventListener("input", saveMasterDraft);
uploadMasterBtn.addEventListener("click", () => masterFileInput.click());
masterFileInput.addEventListener("change", handleMasterFileUpload);
compressMasterBtn.addEventListener("click", compressMaster);
saveBtn.addEventListener("click", saveSession);
clearMasterBtn.addEventListener("click", clearMaster);
clearSessionBtn.addEventListener("click", clearSession);

loadContext();
