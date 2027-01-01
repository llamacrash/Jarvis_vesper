# Changelog

## 1.0.0

### Vesper Desktop

- **离线唤醒词**：基于 `sherpa-onnx` 的本地唤醒词检测，唤醒前不上传音频。
- **四轨执行引擎**（`packages/vesper-engine`）：
  - 语义路由（`semantic-router`）与零模型 Win32 原语（窗口列表/聚焦、剪贴板、音量、系统诊断、文件检索）。
  - 本地脚本执行器（`os-coder`），支持办公表格与文件批处理自动化。
  - CDP 无障碍树浏览器代理（`cdp-browser-agent`）。
  - Windows 原生 Skydive + Win32 UIA 桥接（`win-input-bridge.mjs`、`win-desktop-worker.py`）。
- **安全护栏**：`server/src/safety/action-guard.mjs` 提供 L0–L3 分级确认与拦截，跨会话上下文记忆。
- **桌面交互**：双栏设置界面、单 Key 首次启动引导、悬浮球。
- **命名统一**：包名 `vesper666`，workspace 作用域 `@vesper666/*`，CLI 命令 `vesper`，环境变量前缀 `VESPER_*`。

### 工程

- 全仓库依赖测试、lint、打包校验与发布检查。
- 基于 Apache License 2.0 发布，上游与第三方归属见 `NOTICE` 与 `THIRD_PARTY_NOTICES.md`。
