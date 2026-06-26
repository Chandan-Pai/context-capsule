# Context Capsule

A Chrome extension that acts as a **universal AI memory layer** across [Claude.ai](https://claude.ai) and [ChatGPT](https://chatgpt.com). Carry who you are and what you were working on into every new chat — without API keys. All summarization runs **locally on your device** via WebGPU.

## Two-layer context

| Layer | Purpose | How you manage it |
|-------|---------|-------------------|
| **Master Context** | Permanent notes — background, rules, preferences | Paste or **Upload .md**, then click **Compress** |
| **Session Context** | Summary of the current chat session | Click **Save Session** on an active conversation |

On a **new chat**, a bottom-right overlay asks **"Use your context?"** and injects master + session into the input.

## Features

- Manifest V3 Chrome extension
- Works on Claude.ai and ChatGPT
- Local summarization with [WebLLM](https://webllm.mlc.ai/) + **Phi-3.5-mini-instruct** (no external API keys)
- Master context draft + AI compression to injection size
- `.md` file upload for master context
- Token budgets enforced end-to-end (800-token combined injection cap)
- `chrome.storage.local` for all persisted data

## Token limits

| Item | Limit |
|------|-------|
| Master (injected) | 250 tokens |
| Session summary | 400 tokens |
| Combined injection | 800 tokens |

## Install (developer mode)

1. Clone this repo:
   ```bash
   git clone https://github.com/Chandan-Pai/context-capsule.git
   cd context-capsule/context-capsule
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Open `chrome://extensions` → enable **Developer mode**
4. Click **Load unpacked** → select the `context-capsule/` folder (the one containing `manifest.json`)

**Requirements:** Chrome 113+ with WebGPU enabled. First summarization downloads ~3.7GB model weights from Hugging Face, then caches locally.

## Usage

### 1. Set master context
- Paste notes or click **Upload .md**
- Click **Compress** to create the ~250-token injection version
- Full draft is saved separately; only the compressed version is injected

### 2. Save a session
- Open an active Claude or ChatGPT conversation
- Click the extension icon → **Save Session**
- Refresh the tab first if the extension was just reloaded

### 3. Inject into a new chat
- Start a new chat on Claude or ChatGPT
- Click **Yes, inject** on the overlay

## Project structure

```
context-capsule/
├── manifest.json    Extension manifest (MV3)
├── popup.html       Extension popup UI
├── popup.js         Popup logic + storage
├── background.js    WebLLM summarization & compression
├── content.js       Overlay, injection, page integration
├── scrape.js        Shared chat scraper
├── tokens.js        Token limits & capsule builder
├── styles.css       Popup + overlay styles
└── package.json     @mlc-ai/web-llm dependency
```

## Model

- **Library:** `@mlc-ai/web-llm`
- **Model:** `Phi-3.5-mini-instruct-q4f16_1-MLC`
- **Runs in:** Chrome extension background service worker (WebGPU)
- **Used for:** Compress Master + Save Session

## Privacy

No chat data or context is sent to external APIs. Summarization and compression happen entirely in your browser after the model is downloaded.

## License

ISC (see `context-capsule/package.json`)
