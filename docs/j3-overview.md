# J3 Code 项目总览与演进记录

> 本文档是 J3 Code（基于上游 T3 Code 的定制分支）的**常驻滚动文档**，用于替代一次性交接文档。
> 维护原则：每次合入重要 PR 或发布版本后**原地更新**本文件，保持精简；历史细节以 Git 历史和 PR 为准；本机环境避坑与本地分支记录放在未入库的 `.plans/J3_LOCAL_NOTES.md`。

---

## 1. 当前基线与发布状态

- **仓库**：`changye-coder/J3-Code`（上游基线：T3 Code `v0.1.16`，PR #13 同步）
- **当前 `main` 基线**：`a85ec4f517`（2026-12-19，已合入 PR #1–#22、#24–#26）
- **最新正式发布**：[`0.1.16-j3-r2`](https://github.com/changye-coder/J3-Code/releases/tag/0.1.16-j3-r2)
  - 已提供三端预编译包：**Windows x64**（`.exe` + `.blockmap` + `latest.yml`）、**Linux x64**（`.AppImage` + `.deb`）、**Android ARM64**（`.apk`）
- **云端打包工作流**（`.github/workflows/`）：
  - Windows：`build-custom-windows-installer.yml`
  - Linux：`build-custom-linux-installer.yml`（固定 `ubuntu-24.04` 以满足 glibc 2.39 兼容校验，单次产出 `.AppImage` + `.deb`，遥测默认关闭）
  - Android：现有自定义构建流

---

## 2. J3 Code 定制功能版图

| 模块                         | 状态          | 核心能力                                                                                                                                                                                                                                                  |
| :--------------------------- | :------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **协作模式 2.0 & Labs Bot**  | 🟡 主体已合入 | 模型能力画像与 `/sync-model-profiles`、智能调度 2.0 与同池配额路由、可续聊 Worker、Web 3 标签协作面板（Overview / Flow 真实图标 / Feed）与画像编辑器、Labs Bot 模式与双层压缩记忆；待合并：Bot Home Chat、跨项目工作面板与 `projectId` 记忆（**PR #27**） |
| **用量、测速与提供方稳定性** | 🟡 部分 Open  | Token 测速准确度优化、Antigravity 冷探测防清空与断网保登录态、Codex `archived_sessions` 用量补采、提问卡 UI 恢复；待合并：ACP 后台分离迟到 `PromptResponse.usage` 回填与前端缓存命中率估算兜底（**PR #23**）                                              |
| **基础定制与跨端体验**       | ✅ 已合入     | 同步上游 `v0.1.16`；原生 MCP 审批/确认卡片、子代理工作树折叠/回收与归档、文件引用/技能/行内斜杠命令、默认侧聊模型、移动端 Tailscale 欢迎页、Windows 托盘恢复白屏修复与 J3 品牌适配                                                                        |
| **三端打包流与发版体系**     | ✅ 已合入     | Windows（NSIS）、Linux（`ubuntu-24.04` 云端构建 `.AppImage` + `.deb`）、Android（APK）三端预编译发布与 `README.md` 下载直链                                                                                                                               |

---

## 3. 进行中与待办（Active & Backlog）

### 待审阅 / 合并 PR

1. **PR #23**（`fix/cache-fallback-and-acp-late-usage`）：ACP 分离后台命令迟到用量回填 + Web 端缓存命中率估算兜底（含 11 国翻译，已完成两轮跨模型审查与定向测试）。
2. **PR #27**（`j3/collab-v2-phase3c`）：协作模式 2.0 Phase 3C（Bot Home Chat、跨项目工作面板、`projectId` 记忆），待审阅、验证与合并。

### 后续可选排期

- **下一发版节点（`0.1.16-j3-r3`）**：PR #23 与 PR #27 合入后，按需重打 Windows / Linux / Android 安装包并更新 `README.md`。
- **Linux 实机反馈跟进**：关注 AppImage / `.deb` 在真实桌面环境下的托盘、Wayland 剪贴板与 `libsecret`/`gnome-keyring` 表现。
- **体验与代码打磨（低优先级）**：
  - `apps/server/src/textGeneration/CodexTextGeneration.ts`：补充 `extractJsonObject()` 容错解析与空/截断输出单次重试，缓解偶发 `Codex returned invalid structured output` 报错。
  - PR #15 遗留小项：设置搜索 `searchTerms` 补齐 `msg(...)`、Effort 回退 placeholder 避免误译、Mobile 画像编辑与 `apps/mobile-nitro` 对齐、中文「子代理/子智能体/Worker」术语统一。
  - 测速进阶：按需将 `firstOutputAt` / `activeDecodeMs` 下沉服务端，分离多步工具调用下的 TTFT 与纯解码速率。

---

## 4. 最近关键变更（保留最近 ~5 条）

- **2026-12-19**：合入 PR #24 / #25 / #26，上线 Linux `x64`（`.AppImage` + `.deb`）云端打包流并将双安装包上架 `0.1.16-j3-r2`；提交 PR #23（Open）与 PR #27（Open）。
- **2026-12-18**：合入 PR #20 / #21 / #22，修复 Windows 托盘恢复白屏，发布 `0.1.16-j3-r2`（Windows + Android）并更新 `README.md`。
- **2026-12-17**：合入 PR #18（Codex `archived_sessions` 用量补采 + 提问卡 UI 恢复）与 PR #19（Labs Bot 模式、双层记忆、Flow 真实提供方图标）。
- **2026-12-16**：合入 PR #15（3 标签协作面板 + 模型画像编辑器）、PR #16（Token 测速优化）、PR #17（Antigravity 冷探测与断网保护）。
- **2026-12-15**：合入 PR #14（智能调度 2.0、配额摘要、同池配额路由与 `full-access` 权限修复）。
