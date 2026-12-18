# 我的「青凌harness」定制功能清单（MY_FEATURES.md）

> **给 AI 的说明**：本仓库是 `pingdotgg/t3code` 的个人定制 Fork（`Qingling9/t3code`）。
> - `main` 分支：保持与官方 `upstream/main` 同步，**不要直接修改**。
> - `custom` 分支：所有个人定制功能都在这里。
> - **新增或修改自定义功能后，务必同步更新本文件**，记录功能目标、交互行为和涉及文件。
> - **同步官方更新时**：若 `git rebase upstream/main` 或 `git merge upstream/main` 遇到大重构导致冲突难以直接解决，请以本清单为规格，在最新上游代码上重新实现对应功能，确保“代码可随官方演进，但功能行为不变”。

---

## 1. 侧边栏剩余额度卡片（图标+简写、紧凑 5 时、周重置与重置次数小圆点）+ 用量详情重置次数

- **目标行为**：
  - **左侧栏底部额度卡片**：
    - 左列使用「提供商图标 + 简写」（`Codex`、`Gem`、`C/G`、`Claude`），避免长名称截断遮挡；`5时` 列更紧凑弱化占比，突出「本周」与「周重置」。
    - Antigravity 的 Gemini `session` 与 `weekly` 按 `id`/`stem` 稳定合并为单行 `Gem`（悬停完整名 `AGY Gemini`）。
    - **周重置右侧小圆点标记**：
      - **黄点 / 橙红点（自主可用重置次数）**：存在可自行使用的重置次数时显示黄点（次数 > 1 时附数字）；若最早一次到期在 **7 天以内** 自动变为**橙红色**。悬停或点击弹出气泡，逐条展示每次重置的可用次数与精确到期时间/倒计时。
      - **红点（即将到来的强制固定刷新）**：预留配置读取 `localStorage["ql.forcedRefreshes"]`（JSON 数组 `[{ "driver": "codex"|"antigravity"|"claudeAgent"|"*", "at": "ISO时间", "note": "可选说明" }]`），有即将到来的刷新时显示红点，悬停或点击查看预计刷新时间。
    - 点击额度行直接切换 `/usage` 到 **Limits（限额）** 标签页，确保直达额度与重置次数详情。
  - **服务端 Codex 重置次数补全**：
    - [apps/server/src/provider/codexUsageLimits.ts](apps/server/src/provider/codexUsageLimits.ts) 保留 Codex `rateLimitResetCredits.credits[]` 中每一条可用重置次数的独立到期时间（映射为 `options`）。
  - **用量详情页 `/usage`（Limits 视图）**：
    - 每个提供商限额区块底部直接展示「可用重置次数」与每条次数的精确到期时间/剩余倒计时（7 天内橙红提醒），以及即将到来的强制固定刷新提示。
- **实现文件**：
  - [apps/server/src/provider/codexUsageLimits.ts](apps/server/src/provider/codexUsageLimits.ts)
  - [apps/web/src/custom/quotaResetUtils.ts](apps/web/src/custom/quotaResetUtils.ts)
  - [apps/web/src/custom/SidebarQuotaWidget.tsx](apps/web/src/custom/SidebarQuotaWidget.tsx)
  - [apps/web/src/custom/UsageResetCreditsSummary.tsx](apps/web/src/custom/UsageResetCreditsSummary.tsx)
  - 注入点：[apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)、[apps/web/src/components/usage/UsageLimitsPooled.tsx](apps/web/src/components/usage/UsageLimitsPooled.tsx)

---

## 2. 一键开启右边栏：项目多对话与 Agent 层级关系图

- **目标行为**：
  - 顶部右上角工具栏新增一键开关按钮（网络拓扑图标），展开右侧「项目对话与 Agent 层级图」侧栏。
  - 展示当前项目内全部对话与 Agent 的树状拓扑关系：同级表示**并列主对话**，缩进连线表示**父子 / 子代理 / 委派 / 跨机委派 / 分支 / 侧栏对话 / AI新建**，标注实时状态（运行中/待确认/空闲）、模型名与所在设备（台式机/笔记本）。
  - 支持折叠/展开子树、显示/隐藏已归档对话，点击任意节点直接跳转到该对话。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/ProjectThreadHierarchyPanel.tsx](apps/web/src/custom/ProjectThreadHierarchyPanel.tsx)
  - 注入点：[apps/web/src/components/ChatView.tsx](apps/web/src/components/ChatView.tsx)

---

## 3. 输入框上方：常用模型一键直选（左）+ 推理强度拖拽滑块（右）

- **目标行为**：
  - 将模型与推理强度拆分为左右两部分，直接常驻输入框明面，无需额外点开菜单：
    - **左侧**：用户可自定义的常用模型胶囊按钮（默认预选常用模型，点旁边的设置图标可自由勾选/取消任意提供商的任意模型，持久化在 `localStorage["ql.favoriteModels.v1"]`），点击一键切换模型；旁边保留「全部 ▾」按钮以及底部原生完整模型选择器，随时可选全部模型与详细设置。
    - **右侧**：类似 Codex 风格的推理强度拖拽滑块（自动适配当前模型的 `reasoningEffort` / `thought_level` / `effort` 档位），支持直接拖动或点击刻度一键调节。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/QuickModelEffortBar.tsx](apps/web/src/custom/QuickModelEffortBar.tsx)
  - 注入点：[apps/web/src/components/chat/ChatComposer.tsx](apps/web/src/components/chat/ChatComposer.tsx)

---

## 4. 双机中文别名与当前运行设备快捷接续栏

- **目标行为**：
  - `qing0_lap` → 「笔记本」，`qingling` → 「台式机」；输入框底部上下文栏左侧显示「● 运行于 台式机 / 笔记本 ⇄」，可接续时一键打开跨机接续弹窗。
- **实现文件**：
  - [apps/web/src/custom/DeviceCustomization.tsx](apps/web/src/custom/DeviceCustomization.tsx)
  - 注入点：[apps/web/src/components/ChatView.tsx](apps/web/src/components/ChatView.tsx)、[apps/web/src/components/BranchToolbar.tsx](apps/web/src/components/BranchToolbar.tsx)

---

## 5. 左下角半透明版本号与修改时间标注

- **目标行为**：
  - 左侧栏最底部以 10px 半透明灰色文字显示版本号与北京时间构建时间，支持选中复制。
- **实现文件**：
  - [apps/web/src/custom/CustomBuildStamp.tsx](apps/web/src/custom/CustomBuildStamp.tsx)、[apps/web/src/custom/customEnv.d.ts](apps/web/src/custom/customEnv.d.ts)

---

## 6. 软件更名为 `青凌harness` + 方案 3（Claude `QH × 雷伊电冠` 矢量图标）

- **目标行为**：
  - 品牌名、窗口/网页标题、桌面主程序与快捷方式统一为 **`青凌harness`**（数据目录保留 `~/.t3/userdata`）。
  - 全面采用 Claude Opus 5.5 设计的方案 3 纯矢量图标（青色 `Q` 环 + 电光横梁 `H` + 顶部四刺金冠 + 闪电尾），同步导出替换全部桌面 `.ico` / 网页 favicon / 启动页及左上角侧边栏 Logo。
- **实现文件**：
  - [apps/web/src/custom/qingling-harness-icon.svg](apps/web/src/custom/qingling-harness-icon.svg)、[apps/web/src/custom/QinglingLogoMark.tsx](apps/web/src/custom/QinglingLogoMark.tsx)
  - `assets/prod/*`、`apps/web/public/*`、`apps/desktop/package.json`、`apps/desktop/src/app/DesktopEnvironment.ts`、`apps/web/src/branding.ts`、`apps/web/index.html`

---

## 7. 修复 Windows 后台子进程弹出 CMD 控制台日志窗口

- **目标行为**：
  - 彻底隐藏 Windows 后台子进程（`t3-resource-monitor.exe`、CLI 探测、服务端工具等）的控制台窗口，不再弹出 CMD 黑框（不影响应用内置 PTY 终端）。
- **实现文件**：
  - [native/resource-monitor/src/main.rs](native/resource-monitor/src/main.rs)（`#![cfg_attr(windows, windows_subsystem = "windows")]`）
  - [apps/desktop/src/custom/windowsNoConsole.ts](apps/desktop/src/custom/windowsNoConsole.ts)（在 `apps/desktop/src/main.ts` 首行引入）
  - [apps/server/src/custom/windowsNoConsole.ts](apps/server/src/custom/windowsNoConsole.ts)（在 `apps/server/src/bin.ts` 首行引入）

---

## 8. 个人版云端自动打包与双机更新

- **工作流**：[.github/workflows/custom-windows-release.yml](.github/workflows/custom-windows-release.yml)（推送 `custom-*` 标签自动编译 Windows x64 安装包并发布到 `Qingling9/t3code` Releases）。
