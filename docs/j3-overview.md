# J3 Code 项目总览与演进记录

> 本文档是 J3 Code（基于上游 T3 Code 的定制分支）的**常驻滚动文档**，用于替代一次性交接文档。
> 维护原则：每次合入重要 PR 或发布版本后**原地更新**本文件，保持精简；历史细节以 Git 历史和 PR 为准；本机环境避坑与本地分支记录放在未入库的 `.plans/J3_LOCAL_NOTES.md`。

---

## 1. 当前基线与发布状态

- **仓库**：`changye-coder/J3-Code`（上游基线：T3 Code `v0.1.16`，PR #13 同步）
- **当前 `main` 基线**：`e0189288e5`（2026-12-22，已合入 PR #1–#29）
- **最新正式发布**：[`0.1.16-j3-r2`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.16-j3-r2)
  - 已提供三端预编译包：**Windows x64**（`.exe` + `.blockmap` + `latest.yml`）、**Linux x64**（`.AppImage` + `.deb`）、**Android ARM64**（`.apk`）
- **云端打包工作流**（`.github/workflows/`）：
  - Windows：`build-custom-windows-installer.yml`
  - Linux：`build-custom-linux-installer.yml`（固定 `ubuntu-24.04` 以满足 glibc 2.39 兼容校验，单次产出 `.AppImage` + `.deb`，遥测默认关闭）
  - Android：现有自定义构建流

---

## 2. J3 Code 定制功能版图

| 模块                         | 状态            | 核心能力                                                                                                                                                                                                                                                      |
| :--------------------------- | :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **协作模式 2.0 & Labs Bot**  | ✅ 已合入       | 模型能力画像与 `/sync-model-profiles`、智能调度 2.0 与同池配额路由、可续聊 Worker、Web 3 标签协作面板与精简版 Bot/画像编辑器、Labs Bot 双层压缩记忆与静态头像持久化、Bot Home Chat、跨项目工作面板、`projectId` 记忆与 Mobile Nitro Bots 入口（PR #27 / #29） |
| **用量、测速与提供方稳定性** | ✅ 已合入       | Token 测速与热路径性能优化、Antigravity 异步会话发现与冷探测保护、Codex `archived_sessions` 补采与结构化输出容错重试、ACP 后台分离迟到用量回填与前端缓存命中率估算兜底（PR #23 / #29）                                                                        |
| **基础定制与跨端体验**       | ✅ 已合入       | 同步上游 `v0.1.16`；原生 MCP 审批/确认卡片、子代理工作树折叠/回收与归档、文件引用/技能/行内斜杠命令、3 步自定义 API 预设向导、Windows Job 句柄与托盘恢复加固、移动端 Tailscale 欢迎页与中文术语统一（PR #29）                                                 |
| **日常工作流与沉浸式交互**   | 🔄 待合并 (#30) | 已收尾对话 Hover 快捷归档（仅对有未提交/未推送改动的活跃 worktree 确认）、已收尾闲置自动归档（三端设置同步）、全聊天区拖入对话引用、最大化右侧面板浮动输入框、浏览器元素拾取与 HTML 产物「添加到聊天」（PR #30）                                              |
| **三端打包流与发版体系**     | ✅ 已合入       | Windows（NSIS）、Linux（`ubuntu-24.04` 云端构建 `.AppImage` + `.deb`）、Android（APK）三端预编译发布与 `README.md` 下载直链                                                                                                                                   |

---

## 3. 进行中与待办（Active & Backlog）

### 待审阅 / 合并 PR

- **PR #30**（`feat/ui-workflow-upgrades`）：已收尾快捷归档、已收尾闲置自动归档、全聊天区拖入对话引用、最大化面板浮动输入框及浏览器/HTML 产物「添加到聊天」。

### 后续可选排期

- **下一发版节点（`0.1.16-j3-r3`）**：PR #23 / #27 / #29 已合入 `main`（待 PR #30 合入后一并纳入），可按需重打 Windows / Linux / Android 安装包并更新 `README.md`。
- **Linux 实机反馈跟进**：关注 AppImage / `.deb` 在真实桌面环境下的托盘、Wayland 剪贴板与 `libsecret`/`gnome-keyring` 表现。
- **测速进阶（低优先级）**：按需将 `firstOutputAt` / `activeDecodeMs` 下沉服务端，分离多步工具调用下的 TTFT 与纯解码速率。

---

## 4. 最近关键变更（保留最近 ~5 条）

- **2026-12-22**：合入 PR #29（热路径性能、跨端稳定性、Windows Job/恢复加固、Nitro Bots、Codex 结构化输出容错与设置精简，`e0189288`）；提交 PR #30（已收尾快捷/自动归档、浮动输入框与 HTML「添加到聊天」）。
- **2026-12-21**：合入 PR #27（Bot Home Chat、跨项目工作面板与 `projectId` 记忆，`59d3d257`）与 PR #23（ACP 后台分离迟到用量回填 + Web 端缓存命中率估算兜底，`c56ff2c0`）、PR #28（定制 `AGENTS.md` 与常驻总览，`a3845a9c`）。
- **2026-12-19**：合入 PR #24 / #25 / #26，上线 Linux `x64`（`.AppImage` + `.deb`）云端打包流并将双安装包上架 `0.1.16-j3-r2`。
- **2026-12-18**：合入 PR #20 / #21 / #22，修复 Windows 托盘恢复白屏，发布 `0.1.16-j3-r2`（Windows + Android）并更新 `README.md`。
- **2026-12-17**：合入 PR #18（Codex `archived_sessions` 用量补采 + 提问卡 UI 恢复）与 PR #19（Labs Bot 模式、双层记忆、Flow 真实提供方图标）。
