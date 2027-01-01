<div align="center">

<img src="docs/assets/vesper-banner.png" alt="Vesper" width="100%" />

# Vesper

桌面语音助手。喊一声「Vesper」唤醒，然后直接说话就行。

[English](README.md) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全政策](SECURITY.md) · [隐私说明](PRIVACY.md)

</div>

Vesper 基于 Apache-2.0 许可的上游代码库改造（见 [NOTICE](NOTICE)），保留了实时语音链路和本地 Gateway，新增离线唤醒词、按任务选择执行方式的路由，以及所有动作执行前的安全检查。

## 功能

- 离线唤醒词「Vesper」，用 sherpa-onnx 在本机 CPU 上运行
- 全双工语音：随时插话、改口或叫停
- 四条执行路径：
  - Win32 调用：窗口、剪贴板、音量、系统状态
  - 本地脚本（OS Coder）：表格和文件批处理
  - Chrome DevTools Protocol：浏览器页面
  - 屏幕视觉（Skydive）加 Windows UIA：其余场景
- L0–L3 安全护栏：高风险操作等待确认，破坏性操作直接拦截
- 填一个 API Key 即可启动（默认阿里云百炼）

## 截图

<p align="center">
  <img src="docs/assets/vesper-onboarding.png" alt="首次配置" width="49%" />
  <img src="docs/assets/vesper-settings-voice.png" alt="语音设置" width="49%" />
</p>
<p align="center">
  <img src="docs/assets/vesper-settings-skydive.png" alt="桌面操控设置" width="72%" />
</p>

## 安装

从 [Releases](https://github.com/llamacrash/Jarvis_vesper/releases) 下载对应平台的安装包：

| 平台 | 文件 |
| --- | --- |
| Windows 10/11 x64 | `Vesper-1.0.0-win-x64.exe` |
| macOS（Intel 与 Apple Silicon） | `Vesper-1.0.0-mac-universal.dmg` |

macOS 版本没有签名，第一次打开时需要右键点击应用，选择「打开」。

## 从源码运行

需要 Node.js >= 22.22.2 和 npm >= 10。Python 3.10+ 是可选的，只有 Windows 的 UIA 和 Win32 输入桥接会用到。

```powershell
git clone https://github.com/llamacrash/Jarvis_vesper.git
cd Jarvis_vesper
npm install
npm run build
npm run desktop
```

首次启动会打开配置页，填入 API Key 即可。也可以把 `.env.vesper.example` 复制为 `.env` 自己改。

## 使用

说「Vesper」，或按 `Ctrl + Shift + Space` 打开悬浮球。`Ctrl + Shift + M` 开关麦克风。

可以试试：

- 「切到 VS Code 窗口」
- 「哪个程序最占内存？」
- 「解释一下剪贴板里的报错」
- 「把桌面上这个月的发票整理成表格」
- 「搜一下 GitHub 上最近更新的 AI Agent 开源项目，总结 star 最多的三个」

任务执行中可以随时打断，比如「停一下，改查 GitHub Trending」。

## 配置

默认一个阿里云百炼 Key 驱动所有角色：

| 角色 | 变量 | 默认值 |
| --- | --- | --- |
| 实时语音 | `VESPER_AUDIO_REALTIME_MODEL` | `qwen-audio-3.1-realtime-plus` |
| 路由 | `VESPER_ROUTER_MODEL` | `qwen-flash` |
| 视觉（快） | `VESPER_AUDIO_COMPUTER_MODEL` | `deepseek-v4.1-flash-1214` |
| 视觉（慢） | `VESPER_AUDIO_COMPUTER_SLOW_MODEL` | `qwen3.5-flash` |
| 代码 | `VESPER_CODER_MODEL` | `qwen3-coder-flash` |
| 浏览器规划 | `VESPER_PLANNER_MODEL` | `qwen4-35b-a3b` |

完整列表见 `.env.vesper.example`。设置 `VESPER_ULTRA_LOW_COST=1` 可以让规划和代码生成也走 `qwen-flash`。

## 工作方式

```mermaid
flowchart LR
    U["语音 / 快捷键"] --> V["全双工语音"]
    V --> R["路由"]
    R --> T1["Win32"]
    R --> T2["OS Coder"]
    R --> T3["浏览器（CDP）"]
    R --> T4["Skydive + UIA"]
    T1 --> G["ActionGuard"]
    T2 --> G
    T3 --> G
    T4 --> G
    G --> M["上下文记忆"]
    M --> V
```

## 项目结构

| 路径 | 内容 |
| --- | --- |
| `desktop/` | Electron 桌面端：悬浮球、设置页、配置页、唤醒词 |
| `packages/vesper-engine/` | 路由、OS Coder、浏览器代理、记忆、模型池 |
| `packages/skydive/` | 屏幕视觉循环与 Win32/UIA 桥接 |
| `server/` | 本地 Gateway、任务调度、安全护栏 |
| `shared/` | 跨端协议与模型目录 |
| `web/` | 悬浮球与对话面板 |

## 安全

桌面、浏览器、文件和脚本动作执行前都会经过 `server/src/safety/action-guard.mjs`：

| 等级 | 例子 | 处理 |
| --- | --- | --- |
| L0 | 列出窗口、读剪贴板、读网页 | 直接执行 |
| L1 | 切换窗口、搜索网页、新建文件 | 执行并记录 |
| L2 | 删除文件、发送消息、提交表单、支付 | 等待确认 |
| L3 | 格式化磁盘、清空系统目录、读取凭据 | 直接拦截 |

凭据（`.env`、`config.env`、`state/`、日志）只保存在本机。详见 [SECURITY.md](SECURITY.md) 和 [PRIVACY.md](PRIVACY.md)。

## 开发

```powershell
npm run build              # 构建前端资源
npm run desktop            # 从源码启动桌面端
npm run desktop:build:win  # 打包 Windows 安装包，输出到 dist/desktop
npm run desktop:build      # 打包 macOS dmg 和 zip，需在 macOS 上运行
npm test                   # 运行测试
```

## 许可证

Apache 2.0，见 [LICENSE](LICENSE)。

上游与第三方归属详见 [NOTICE](NOTICE) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

与阿里云、OpenAI 没有隶属或背书关系。
