# J3 Code 项目总览与演进记录

> 本文档是 J3 Code（基于上游 T3 Code 的定制分支）的**常驻滚动文档**，用于替代一次性交接文档。
> 维护原则：每次合入重要 PR 或发布版本后**原地更新**本文件，保持精简；历史细节以 Git 历史和 PR 为准；本机环境避坑与本地分支记录放在未入库的 `.plans/J3_LOCAL_NOTES.md`。

---

## 1. 当前基线与发布状态

- **仓库**：`changye-coder/J3-Code`（上游基线：T3 Code `v0.1.18` `54edf6af83`，PR #34 同步）
- **当前 `main` 基线**：已合入 PR #1–#37（2026-12-28）
- **最新正式发布**：[`0.1.18-j3-r2`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.18-j3-r2)（修复瘦身包启动崩溃并替代已撤回的 `0.1.18-j3-r1`）
  - 已提供四端预编译包：**Windows x64**（`.exe` + `.blockmap` + `latest.yml`）、**macOS arm64**（`.dmg` + `.zip` + `.blockmap` + `latest-mac.yml`）、**Linux x64**（`.AppImage` + `.deb` + `latest-linux.yml`）、**Android ARM64**（`.apk`）
- **云端打包工作流**（`.github/workflows/`）：
  - Windows：`build-custom-windows-installer.yml`
  - Linux：`build-custom-linux-installer.yml`（固定 `ubuntu-24.04` 以满足 glibc 2.39 兼容校验，单次产出 `.AppImage` + `.deb`，遥测默认关闭）
  - macOS：`build-custom-macos-installer.yml`
  - Android：`build-custom-android-apk.yml`（持久化私有密钥签名，剔除遥测与 OTA 端点）

---

## 2. J3 Code 定制功能版图

| 模块                         | 状态      | 核心能力                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :--------------------------- | :-------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **协作模式 2.0 & Labs Bot**  | ✅ 已合入 | 模型能力画像与 `/sync-model-profiles`（Web 主表仅展示已配置画像）、智能调度 2.0 与同池配额路由、可续聊 Worker、Web 3 标签协作面板（单 SVG 地铁线 Flow 视图与历史分页计数修复）与精简版 Bot/画像编辑器、Bot 模式单一入口收敛至协作页、Labs Bot 双层压缩记忆与静态头像持久化、Bot Home Chat、跨项目工作面板、`projectId` 记忆与 Mobile Nitro Bots 入口（PR #27 / #29 / #31 / #37）                                                            |
| **用量、测速与提供方稳定性** | ✅ 已合入 | Token 测速与热路径性能优化、Antigravity 异步会话发现与冷探测保护、Codex `archived_sessions` 补采与结构化输出容错重试、ACP 后台分离迟到用量回填与前端缓存命中率估算兜底（PR #23 / #29）                                                                                                                                                                                                                                                      |
| **基础定制与跨端体验**       | ✅ 已合入 | 同步上游 `v0.1.18`（PR #34）；瘦身包缺失本地语音依赖启动容错、三端紧凑型 Provider 实例角标恢复、云配置门控与全端 J3 Code 品牌/遥测文案统一（PR #37）；原生 MCP 审批/确认卡片、子智能体工作树折叠/回收与归档、文件引用/技能/行内斜杠命令、3 步自定义 API 预设向导（已嫁接至新版主从式 Provider 设置页）、Wrapped 2026 年度总结（已全端改版为 J3 Code 品牌字标与文案）、Windows Job 句柄与托盘恢复加固、移动端 Tailscale 欢迎页与中文术语统一 |
| **日常工作流与沉浸式交互**   | ✅ 已合入 | 已收尾对话 Hover 快捷归档（含本地未推送检测、失败保护、防连点与 `confirmThreadArchive` 尊重）、已收尾闲置自动归档（三端设置同步 + 持锁防竞态与索引扫描）、全聊天区拖入对话引用、最大化右侧面板悬浮输入框、浏览器元素拾取与 HTML 产物「添加到聊天」（PR #30）                                                                                                                                                                                |
| **跨端打包流与发版体系**     | ✅ 已合入 | Windows（NSIS）、macOS（`arm64` `.dmg` + `.zip`）、Linux（`ubuntu-24.04` 云端构建 `.AppImage` + `.deb`）、Android（APK，Expo SDK 58 / Kotlin 2.4 兼容，PR #36）四端打包流与 `README.md` 下载直链（已发布 `0.1.18-j3-r2`）                                                                                                                                                                                                                   |

---

## 3. 进行中与待办（Active & Backlog）

### 待审阅 / 合并 PR

- 暂无未合并 PR（PR #1–#37 均已合入 `main`）。

### 后续可选排期

- **Linux / macOS 实机反馈跟进**：关注 `0.1.18-j3-r2` AppImage / `.deb` 与 macOS `arm64` `.dmg` 在真实桌面环境下的托盘、Wayland 剪贴板、Gatekeeper 与 `libsecret`/`gnome-keyring` 表现。
- **测速进阶（低优先级）**：按需将 `firstOutputAt` / `activeDecodeMs` 下沉服务端，分离多步工具调用下的 TTFT 与纯解码速率。

---

## 4. 最近关键变更（保留最近 ~5 条）

- **2026-12-28**：合入 PR #37（修复瘦身桌面包因 `transcribe-cpp` / `onnxruntime-node` 缺失导致的 `ERR_MODULE_NOT_FOUND` 启动崩溃；三端恢复紧凑型 Provider 实例角标；Bot 模式开关收敛至协作页；Web 模型画像主表仅显示已配置项；按云配置门控 `T3 Connect` 通知项并优化遥测默认关闭提示；全端统一 J3 Code 品牌文案与多语言词条）；重打并发布 **`0.1.18-j3-r2`** 四端正式包并更新 `README.md`。
- **2026-12-27**：合入 PR #34（全量同步上游 `v0.1.18` `54edf6af83`：聊天文件链接内联编辑、`/fork`、`/secret`、按需 MCP、托盘常驻、旧工具调用清理、原生 GitHub Copilot、新版 Provider 设置页、Wrapped 2026 J3 版，保留全部 J3 定制与瘦身隐私红线，顺延迁移 139–186）、PR #35（升级包版本至 `0.1.18`）与 PR #36（修复 Expo SDK 58 Android APK 自动链接与 Kotlin 2.4 兼容）；初版 `0.1.18-j3-r1` 因桌面端语音依赖崩溃已撤回，由 `0.1.18-j3-r2` 替代。
- **2026-12-25**：合入 PR #33（审计缺陷修复、热路径优化、60fps `.metro-beam`、安装包瘦身剔除 3D 模型与按需 CJK 字体/本地语音、清理上游无关 CI，`2445fcad`）。
- **2026-12-24**：合入 PR #30（已收尾快捷/自动归档、全区拖放、悬浮最大化输入框与浏览器/HTML「添加到聊天」，`c15ea5c4`）；发布 **`0.1.16-j3-r3`** 三端正式包并更新 `README.md`（PR #32）。
- **2026-12-23**：合入 PR #31（子智能体 Flow 单 SVG 地铁线时间轴重构与历史派发分页计数修复，`f4e2285f`）。
