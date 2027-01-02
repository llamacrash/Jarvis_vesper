# Vesper 2.0 (Skydive Edition)

Clean-slate **Windows 11 native Single-Brain Skydive AI desktop assistant**.

> Legacy V1 codebase is archived under git tag [`v1-legacy`](https://github.com/llamacrash/Jarvis_vesper/releases/tag/v1-legacy).

## Why Vesper 2.0?

- **Single Unified Multimodal Brain (`qwen3.8-max` default)** — One flagship vision + native tool-calling model sees your live screen + Windows UI Automation (UIA) control tree, executes native desktop/OS actions, and replies **only after verifying real outcomes** (zero split-brain schizophrenia, zero hallucinated actions, zero fragile regex hijacks).
- **Siri-Style Gated Listening** — Idle standby runs 100% local offline **Sherpa-ONNX** keyword spotting (`"Vesper"` / `"维斯珀"`) at zero cloud cost, keeping ambient video/room speech out of the LLM. Waking via `"Vesper"` or `Alt+Space` opens pure streaming ASR (`qwen3-asr-flash-realtime`) for an active turn window and auto-sleeps cleanly.
- **Transparent Skydive Glass Capsule** — One weightless frosted-glass floating capsule (`120×44` standby pill -> `392px` voice+text command bar -> embedded 16:10 live desktop video stream with vermilion pointer reticle) + click-through fullscreen virtual cursor overlay.
- **Deterministic Safety (`L0–L3 ActionGuard`)** — Privacy/payment windows auto-block screenshot upload, destructive actions pause for inline 2-button confirmation, and `Alt+Shift+Esc` / oral `"停下"` halts execution immediately.

## Architecture

```text
src/
├── main/index.mjs              # Electron main process, tray, shortcuts, live screen feed
├── core/
│   ├── single-brain.mjs        # Unified multimodal VLM loop, 17 native tools, mid-flight steering
│   ├── asr-client.mjs          # Pure streaming WebSocket ASR (qwen3-asr-flash-realtime)
│   ├── wake-word.mjs           # Local offline Sherpa-ONNX KWS ("Vesper")
│   ├── action-guard.mjs        # Deterministic L0-L3 safety & privacy policy
│   └── config.mjs              # Single-source config (~/.config/vesper/config.env)
├── native/
│   ├── win-bridge.mjs          # Persistent Node <-> Python RPC bridge & Windows OS tools
│   └── win-desktop-worker.py   # Win32 SendInput, DPI V2, Windows UIA control tree, foreground focus
└── renderer/
    ├── capsule.{html,css,js}   # Single morphing frosted-glass Skydive capsule
    ├── overlay.html            # Click-through fullscreen Skydive virtual cursor layer
    └── settings.{html,css,js}  # Minimal single-page settings drawer
```

## Quick Start (Windows 10/11 x64)

```bash
npm install
npm start
```

- Press **`Alt + Space`** (or say **`"Vesper"`**) to wake the glass capsule.
- Press **`Alt + Shift + Esc`** (or say **`"停下"`**) anytime to immediately stop and take back control.
- Run unit tests: `npm test`

## License

Apache-2.0 — see [LICENSE](./LICENSE).
