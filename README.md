<div align="center">

<img src="docs/assets/vesper-banner.png" alt="Vesper" width="100%" />

# Vesper

A voice assistant for your desktop. Say "Vesper" to wake it up, then just talk.

[简体中文](README_ZH.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Privacy](PRIVACY.md)

</div>

Vesper is built on an Apache-2.0 licensed upstream codebase (see [NOTICE](NOTICE)). It keeps the realtime voice pipeline and local Gateway, and adds an offline wake word, a router that picks the cheapest way to run each task, and a guard in front of every action.

## Features

- Offline wake word ("Vesper") on the local CPU with sherpa-onnx
- Full-duplex voice: cut in, change your mind, or stop mid-task
- Four execution paths:
  - Win32 calls for windows, clipboard, volume and system info
  - local scripts (OS Coder) for spreadsheets and file batches
  - Chrome DevTools Protocol for browser pages
  - screen vision (Skydive) with Windows UIA for everything else
- L0–L3 action guard: risky steps wait for confirmation, destructive ones are blocked
- One API key to start (Alibaba Cloud DashScope by default)

## Screenshots

<p align="center">
  <img src="docs/assets/vesper-onboarding.png" alt="Setup" width="49%" />
  <img src="docs/assets/vesper-settings-voice.png" alt="Voice settings" width="49%" />
</p>
<p align="center">
  <img src="docs/assets/vesper-settings-skydive.png" alt="Desktop control settings" width="72%" />
</p>

## Install

Grab the installer from [Releases](https://github.com/llamacrash/Jarvis_vesper/releases):

| Platform | File |
| --- | --- |
| Windows 10/11 x64 | `Vesper-1.0.0-win-x64.exe` |
| macOS (Intel and Apple Silicon) | `Vesper-1.0.0-mac-universal.dmg` |

The macOS build is unsigned, so the first time you open it, right-click the app and choose Open.

## Run from source

Needs Node.js >= 22.22.2 and npm >= 10. Python 3.10+ is optional and only used by the Windows UIA and Win32 input bridge.

```powershell
git clone https://github.com/llamacrash/Jarvis_vesper.git
cd Jarvis_vesper
npm install
npm run build
npm run desktop
```

The first launch opens a setup screen. Paste an API key and you are done. You can also copy `.env.vesper.example` to `.env` and edit it yourself.

## Usage

Say "Vesper" or press `Ctrl + Shift + Space` to open the orb. `Ctrl + Shift + M` toggles the microphone.

A few things to try:

- "Switch to VS Code"
- "Which app is using the most memory?"
- "Explain the error on my clipboard"
- "Turn this month's invoices on my desktop into a spreadsheet"
- "Search GitHub for recent open-source AI agent projects and summarize the top three"

You can cut in at any time: "Stop, search GitHub Trending instead."

## Configuration

One Alibaba Cloud DashScope key drives every role by default:

| Role | Variable | Default |
| --- | --- | --- |
| Realtime voice | `VESPER_AUDIO_REALTIME_MODEL` | `qwen-audio-3.1-realtime-plus` |
| Router | `VESPER_ROUTER_MODEL` | `qwen-flash` |
| Vision (fast) | `VESPER_AUDIO_COMPUTER_MODEL` | `deepseek-v4.1-flash-1214` |
| Vision (slow) | `VESPER_AUDIO_COMPUTER_SLOW_MODEL` | `qwen3.5-flash` |
| Code | `VESPER_CODER_MODEL` | `qwen3-coder-flash` |
| Browser planner | `VESPER_PLANNER_MODEL` | `qwen4-35b-a3b` |

The full list is in `.env.vesper.example`. Set `VESPER_ULTRA_LOW_COST=1` to route planning and code generation to `qwen-flash` too.

## How it works

```mermaid
flowchart LR
    U["Voice / hotkey"] --> V["Full-duplex voice"]
    V --> R["Router"]
    R --> T1["Win32"]
    R --> T2["OS Coder"]
    R --> T3["Browser (CDP)"]
    R --> T4["Skydive + UIA"]
    T1 --> G["ActionGuard"]
    T2 --> G
    T3 --> G
    T4 --> G
    G --> M["Context memory"]
    M --> V
```

## Project layout

| Path | Contents |
| --- | --- |
| `desktop/` | Electron app: orb, settings, setup screen, wake word |
| `packages/vesper-engine/` | Router, OS Coder, browser agent, memory, model pool |
| `packages/skydive/` | Screen vision loop and Win32/UIA bridge |
| `server/` | Local Gateway, task scheduling, action guard |
| `shared/` | Shared protocols and model catalog |
| `web/` | Orb and conversation panel |

## Safety

Every desktop, browser, file and script action goes through `server/src/safety/action-guard.mjs` first:

| Level | Examples | What happens |
| --- | --- | --- |
| L0 | list windows, read clipboard, read a page | runs |
| L1 | focus a window, search the web, create a file | runs and is logged |
| L2 | delete files, send messages, submit forms, make payments | waits for confirmation |
| L3 | format a disk, wipe system folders, read credentials | blocked |

Credentials (`.env`, `config.env`, `state/`, logs) stay on your machine. See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md).

## Development

```powershell
npm run build              # build the web front end
npm run desktop            # run the desktop app from source
npm run desktop:build:win  # Windows installer, output in dist/desktop
npm run desktop:build      # macOS dmg and zip, run on macOS
npm test                   # run tests
```

## License

Apache 2.0, see [LICENSE](LICENSE).

See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream and third-party attribution.

Not affiliated with or endorsed by Alibaba Cloud or OpenAI.
