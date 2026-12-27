<p align="center">
  <a href="https://github.com/changye-coder/J3-Code/releases">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="J3 Code logo" />
  </a>
</p>

<h1 align="center">J3 Code</h1>

<p align="center">
  基于开源项目 <a href="https://github.com/pingdotgg/t3code">pingdotgg/t3code</a>（同步至 <code>v0.1.18</code>）的<strong>非官方中文增强与多智能体协作定制版</strong>（与 T3 Tools, Inc. 无关联或背书关系）。<br />
  自带订阅与国产模型统一驱动 · 协作模式 2.0 · Labs Bot 队友与双层记忆 · 多提供方对话历史导入 · 零遥测隐私加固 · Tailscale / 局域网四端直连
</p>

<p align="center">
  <a href="https://github.com/changye-coder/J3-Code/releases/latest"><strong>下载最新版 (0.1.18-j3-r1)</strong></a> ·
  <a href="https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-x64.exe">Windows 安装包</a> ·
  <a href="https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-arm64.dmg">macOS Apple Silicon</a> ·
  <a href="https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-x86_64.AppImage">Linux AppImage</a> ·
  <a href="https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-amd64.deb">Linux .deb</a> ·
  <a href="https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-Clean-0.1.18-arm64-v8a.apk">Android 干净版 APK</a> ·
  <a href="https://github.com/changye-coder/J3-Code/releases">全部 Releases</a> ·
  <a href="./docs/README.md">文档</a>
</p>

<p align="center">
  <a href="https://github.com/changye-coder/J3-Code/releases">
    <img src="./.github/readme/hero.webp" width="100%" alt="J3 Code desktop and mobile preview" />
  </a>
</p>

## J3 Code 是什么？

**J3 Code** 是一个轻量、本地优先的 **AI 编程智能体客户端**（Bring-Your-Own-Subscription / Bring-Your-Own-API）：通过单个本地 Node WebSocket 服务端统一驱动你本机已登录或自接的各类编程 Agent 与大模型，并在 **Windows / macOS / Linux 桌面端、Web 浏览器、Android 手机端** 间实时共享同一套会话、工作树与终端状态。

- **多智能体统一工作台**：同时支持 **Codex、Claude Code、Antigravity、GitHub Copilot、Cursor、OpenCode、Pi、Muse Code、Kiro、fx、ACP** 以及国产大模型兼容接口，可在同一对话中随时切换模型、开启侧聊（`/side`）、分叉会话（`/fork`）或跨提供方委派任务。
- **内置 Git 工作树与开发闭环**：每个线程可独立运行在专属 worktree 中，内置 Diff 审查、聊天文件链接弹窗内联编辑、提交、推送、PR 查看与终端集成，不依赖云端中转即可通过局域网或 Tailscale 用手机远程审批与指挥。
- **本地优先与零遥测**：所有产品遥测、崩溃上报、代理反馈上报（`agentFeedback`）、设备追踪 ID 默认彻底关闭（`T3CODE_TELEMETRY_ENABLED=false`），完整保留 `~/.t3/userdata` 本地数据掌控权。

---

## 核心特色与最新功能

### 1. 协作模式 2.0（Collaborate）与可视化协作面板

- **智能调度与模型能力画像**：在 **设置 → 协作** 中可配置默认主协调模型、默认执行模型、最大并发 Worker 数、默认工作区隔离方式（共享 / 独立 worktree）与确认策略；内置 `/sync-model-profiles` 命令与可视化**模型能力画像编辑器**，按实测强项、耗时与成本自动辅助派单。
- **多账号配额摘要与同池均衡**：统一归一化各提供方配额窗口，在多账号同模型池下自动负载均衡，单号耗尽时自动故障转移到健康同池账号（严格保持续聊 Worker 不改道）。
- **3 标签协作面板 & 地铁线 Flow 时间轴**：右侧子智能体面板升级为 **概览（Overview）/ 动态（Feed）/ 流程（Flow）** 三标签视图，流程页采用单 SVG 多轨地铁线时间轴，支持完整历史派发计数、时序回放、按 Worker 追踪高亮与深浅主题自适应。
- **可续聊子智能体与工作树治理**：支持通过 `workerThreadId` 续聊既有空闲子智能体与按轮次取消任务；内置跨提供方 `t3_ask_user` 确认与原生审批卡片；支持归档已完成子智能体、默认折叠子智能体工作树并在删除主线程时联动回收独占 worktree。

### 2. Labs Bot 模式：可复用 AI 队友、Bot 主对话与双层持久化记忆

> 可在 **设置 → Labs** 开启（**默认关闭**，关闭时不向普通线程注入任何额外工具或上下文，保持零开销）。

- **自定义 AI 队友与 Bot Home Chat**：支持按角色模板（Lead / Engineer / Reviewer / Helper）或从零创建 Bot，独立配置角色定位、模型绑定（固定模型或自动调度）、推理强度与专长标签；每个 Bot 拥有常驻 **Bot Home Chat** 与跨项目工作面板（含 Mobile Nitro Bots 主页分区），内置 **10 套预设 WebP 头像**并支持自定义头像落盘静态持久化。
- **SOUL 与双层持久化记忆**：在本地 `stateDir/bots/` 以 Markdown 持久化存储 **SOUL（人设准则）**、**个人跨项目记忆（`bot_global`）**、**个人项目记忆（`bot_project`，支持 `projectId` 精细隔离）** 与 **项目共享记忆（`project_shared`）**；支持在 Web / 桌面端 / 移动端设置中随时查看编辑，Bot 运行时也可通过 `t3_bot_memory_read` / `t3_bot_memory_update` 自主读写（`plan` / `approval-required` 与只读连接自动拦截写入）。
- **无缝融入日常交互**：模型选择器新增 **Bots** 分类与星标收藏，支持 Bot ↔ 普通模型原子双向切换；聊天时间线按当轮快照展示对应 Bot 头像与名称，不会改写历史普通对话。

### 3. 多提供方对话历史导入

- **一站式接管本地历史会话**：支持自动发现并导入 **Claude Code、Codex、Antigravity（IDE / 2.0 App / CLI）、OpenCode、Pi** 等多个提供方的本机历史会话，欢迎页支持按来源筛选与多入口导入。
- **Antigravity 深度历史续聊**：IDE 与 CLI 独立扫描互不挤占、多实例严格隔离，通过只读备份与完整性校验克隆原生会话状态以便直接续聊（不可用时自动降级为只读历史），并自动匹配或创建原工作区项目。

### 4. 国产模型与自定义 API 一键接入（适配新版提供方设置页）

- 在新版主从式 **设置 → 提供方 → 添加提供方** 中无缝内置 **DeepSeek、智谱 GLM、Kimi、MiniMax、阿里云百炼 Qwen、硅基流动 SiliconFlow、OpenRouter 与自定义兼容接口** 3 步向导，同时完整支持原生 **GitHub Copilot** 等全系列提供方。
- 同时支持 **Anthropic 兼容（Claude 引擎）** 与 **OpenAI 兼容（Codex 引擎）**；填写 API Key 后可实时检测连通性并拉取远端可用模型，自由勾选导入与设为默认。

### 5. `v0.1.18` 同步新特性、日常工作流与安装包瘦身

- **同步上游 `v0.1.18` 核心新能力**：支持在对话中点击文件链接直接弹窗**内联编辑**、`/fork` 随时从任意轮次分叉新线程、`/secret` 安全敏感信息注入、按需加载 MCP 工具降低上下文占用、自动清理历史旧工具调用记录、桌面端系统托盘后台常驻配置，以及全端完成 J3 Code 品牌定制的 **Wrapped 2026 年度总结**（输入 `/wrapped` 或点击左下角礼物图标体验，支持一键导出 `j3-code-wrapped-2026.png` 分享卡片）。
- **日常工作流与沉浸式交互**：已收尾（Settled）对话支持悬停一键快捷归档（仅在存在未提交或未推送改动的活跃 worktree 时弹出确认）与按项目可覆盖的闲置自动归档；全聊天区任意位置与最大化面板悬浮胶囊支持拖放线程生成引用；最大化 Diff / Preview / Files / Terminal / 协作面板时常驻毛玻璃悬浮输入框；浏览器预览元素拾取与 HTML 产物均支持一键「添加到聊天（Add to Chat）」。
- **性能打磨与安装包瘦身**：剔除未使用的 3D 模型资源、将 27 MB CJK 字体与本地语音模型改为按需加载显著减小安装包体积；热路径全面优化（60fps `.metro-beam` 地铁线动画、行内技能零订阅快路径、自定义命令与 `@` 提及懒扫描、重型弹窗按需懒加载、Antigravity 异步限流扫描）；支持系统托盘后台常驻（含 Windows 托盘恢复白屏保护与 Windows Job Object 孤儿进程清理）、`Ctrl+Tab` 最近会话切换、默认侧聊模型、增强的文件引用与行内自定义斜杠命令。
- **实时测速与全量 Token 用量**：聊天详情栏展示 100ms 节流实时输出速率（tok/s）与提示词缓存命中率（含 ACP 迟到用量回填与估算兜底）；全局用量页完整覆盖各提供方及 Codex 归档子智能体（`archived_sessions`）的 Token 消耗。
- **多端互联与可靠性**：支持 Tailscale（`*.ts.net`）与私网局域网免 HTTPS 直连、Windows GBK/CSV 预览不乱码、Codex 结构化输出容错重试、Antigravity 冷启动模型缓存与断网登录态保护；配套剔除遥测与 OTA 端点的 **Android 干净直连版 APK**（`J3 Code Clean`）。

---

## 下载与安装（本仓库定制版）

> 请勿使用上游官方 `t3.codes` 下载页或 `winget` / `brew` / 应用商店安装——那些均为官方原版，不包含本仓库的协作模式 2.0、Labs Bot、国产模型预设与隐私加固。

### Windows 桌面端（推荐）

前往 **[Releases · `0.1.18-j3-r1`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.18-j3-r1)**（或 [Latest Release](https://github.com/changye-coder/J3-Code/releases/latest)）下载安装包（支持自选安装目录，覆盖安装自动保留历史会话、提供方与配对配置；安装前请先从系统托盘彻底退出正在运行的 J3 Code）：

- 直链下载：[`J3-Code-0.1.18-x64.exe`](https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-x64.exe)

### macOS 桌面端（Apple Silicon `arm64`）

前往 **[Releases · `0.1.18-j3-r1`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.18-j3-r1)** 下载 macOS 安装包（ad-hoc 签名，默认关闭遥测）：

- **DMG 安装镜像（推荐）**：[`J3-Code-0.1.18-arm64.dmg`](https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-arm64.dmg)
- **ZIP 压缩包**：[`J3-Code-0.1.18-arm64.zip`](https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-arm64.zip)
- 若首次打开时 macOS Gatekeeper 提示“已损坏”或无法验证开发者，拖入「应用程序」后在终端执行一次移除隔离属性即可：
  ```bash
  xattr -cr "/Applications/J3 Code (Beta).app"
  ```
- 需要 Intel `x64` 或 `universal` 构建时，可在仓库 **Actions → Build Custom macOS Installer → Run workflow** 手动触发。

### Linux 桌面端（x64，AppImage / `.deb`）

前往 **[Releases · `0.1.18-j3-r1`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.18-j3-r1)** 下载 Linux x64 安装包（基于 `ubuntu-24.04` / glibc 2.39 兼容构建，默认关闭遥测）：

- **通用 AppImage（推荐，跨发行版免安装，静态 runtime 无需 `libfuse2`）**：[`J3-Code-x86_64.AppImage`](https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-x86_64.AppImage)
  ```bash
  chmod +x J3-Code-x86_64.AppImage && ./J3-Code-x86_64.AppImage
  ```
- **Ubuntu / Debian `.deb`**：[`J3-Code-0.1.18-amd64.deb`](https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-0.1.18-amd64.deb)
  ```bash
  sudo apt install ./J3-Code-0.1.18-amd64.deb
  ```
- 需要 `arm64` 或重新云端构建时，可在仓库 **Actions → Build Custom Linux Installer → Run workflow** 手动触发。

### Android 手机端（干净直连版）

前往 **[Releases · `0.1.18-j3-r1`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.18-j3-r1)** 下载 `arm64-v8a` 安装包（永久私有密钥签名，已同步 `v0.1.18` 新特性、Wrapped 2026 J3 版、Bot Home 与已收尾自动归档设置，可直接覆盖升级并保留 Tailscale 配对）：

- 直链下载：[`J3-Code-Clean-0.1.18-arm64-v8a.apk`](https://github.com/changye-coder/J3-Code/releases/download/0.1.18-j3-r1/J3-Code-Clean-0.1.18-arm64-v8a.apk)
- 连接电脑：电脑端与手机端登录同一 **Tailscale** 账号（或处于同局域网）→ 电脑端 **设置 → 共享与访问 → 创建链接** → 手机端扫码直连。

### 从源码自行构建

```bash
git clone https://github.com/changye-coder/J3-Code.git
cd J3-Code
vp install
# 构建 Windows x64 安装包（如已预编译 resource-monitor，可加 T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true）
node scripts/build-desktop-artifact.ts --platform win --target nsis --arch x64
```

### 登录至少一个 Agent 或配置 API

启动后至少需要在本机登录一个 Agent（例如 Codex CLI `codex login`、Claude Code `claude auth login` 或 Antigravity CLI `agy`），或在 **设置 → 提供方** 中通过国产模型 / 自定义 API 向导接入。详见 [Provider setup](./docs/user/install.md#providers)。

---

## Upstream Overview (T3 Code)

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

- **Your subscriptions.** Drives the agents you are already signed in to without reselling tokens.
- **Every agent in one place.** Change models in the middle of a thread, or delegate across agents.
- **Desktop, web, and phone.** One server, and every client shows the same threads.
- **Remote ready.** Connect over your local network or Tailscale ([remote access](./docs/user/remote-access.md)).
- **Git built in.** Each thread can work in its own worktree with built-in diff, commit, push, and PR workflows.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
