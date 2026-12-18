# 我的「青凌harness」定制功能清单（MY_FEATURES.md）

> **给 AI 的说明**：本仓库是 `pingdotgg/t3code` 的个人定制 Fork（`Qingling9/t3code`）。
> - `main` 分支：保持与官方 `upstream/main` 同步，**不要直接修改**。
> - `custom` 分支：所有个人定制功能都在这里。
> - **新增或修改自定义功能后，务必同步更新本文件**，记录功能目标、交互行为和涉及文件。
> - **同步官方更新时**：若 `git rebase upstream/main` 或 `git merge upstream/main` 遇到大重构导致冲突难以直接解决，请以本清单为规格，在最新上游代码上重新实现对应功能，确保“代码可随官方演进，但功能行为不变”。

---

## 1. 侧边栏剩余额度卡片（含周重置倒计时）+ 用量详情重置次数与到期时间

- **目标行为**：
  - **侧边栏底部**：显示紧凑的 4 列「剩余额度」卡片（`剩余额度 | 5时/短期 | 本周 | 周重置`）。
    - 使用 T3 原生账号去重与额度池逻辑（`collectLimitAccounts`、`collectLimitPools`、`displayLimitWindows`）。
    - Antigravity 的 Gemini `session` 与 `weekly`（即使上游 label 简写为 `Session` / `Weekly`）按 `id`/`stem` 稳定合并为同一行 `AGY Gemini`；Claude/GPT 合并为 `AGY Claude/GPT`。
    - 剩余 ≤ 10% 红色、≤ 20% 橙色；最右侧显示距离周重置的剩余倒计时（如 `3天5时`、`18时20分`），悬停显示精确周重置时间。
    - 点击整个卡片跳转到 `/usage` 用量详情页。
  - **用量详情页 `/usage`**：
    - 在每个上报 `resetCredits` 的提供商区块底部，直接展示「重置次数与到期时间」卡片，列出可用重置次数、各类型明细（若有）以及精确到期时间与剩余倒计时。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/SidebarQuotaWidget.tsx](apps/web/src/custom/SidebarQuotaWidget.tsx)、[apps/web/src/custom/UsageResetCreditsSummary.tsx](apps/web/src/custom/UsageResetCreditsSummary.tsx)
  - 注入点：[apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)、[apps/web/src/components/usage/UsageLimitsPooled.tsx](apps/web/src/components/usage/UsageLimitsPooled.tsx)

---

## 2. 双机中文别名与当前运行设备快捷接续栏（DeviceCustomization）

- **目标行为**：
  - 设备名称映射：`qing0_lap` 显示为「笔记本」，`qingling` 显示为「台式机」，其他设备保留原名或回退为「当前设备」。
  - **新建草稿对话**：设备下拉选项自动应用上述中文别名。
  - **已有对话**：在输入框底部上下文栏左侧显示「● 运行于 笔记本 / 台式机 ⇄」（绿点在线，红点离线），可接续时点击直接打开跨机接续（Handoff）弹窗；同时隐藏 composer 布局中重复的原生设备指示标签。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/DeviceCustomization.tsx](apps/web/src/custom/DeviceCustomization.tsx)
  - 注入点：[apps/web/src/components/ChatView.tsx](apps/web/src/components/ChatView.tsx)、[apps/web/src/components/BranchToolbar.tsx](apps/web/src/components/BranchToolbar.tsx)

---

## 3. 左下角半透明版本号与修改时间标注（CustomBuildStamp）

- **目标行为**：
  - 在左侧栏最底部（工具图标行下方）以 10px 半透明灰色文字显示当前构建的版本号与北京时间构建时间（如 `v0.1.16-custom.4 · 2026-12-18 11:25`），不显眼但清晰可读，支持选中复制。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/CustomBuildStamp.tsx](apps/web/src/custom/CustomBuildStamp.tsx)、[apps/web/src/custom/customEnv.d.ts](apps/web/src/custom/customEnv.d.ts)
  - 注入点：[apps/web/vite.config.ts](apps/web/vite.config.ts)、[apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)

---

## 4. 软件更名为 `青凌harness` + 手绘雷伊 × 青凌专属图标体系

- **目标行为**：
  - 品牌名、窗口/网页标题、桌面应用名与快捷方式均显示为 **`青凌harness`**（保留 `~/.t3/userdata` 数据目录与升级 GUID 不变，历史对话与配置无缝延续）。
  - **桌面与网页主图标**：基于用户手绘雷伊头像精致重绘 + 青凌青色电光轨道环（[apps/web/src/custom/qingling-harness-icon.png](apps/web/src/custom/qingling-harness-icon.png)），已同步导出替换桌面 `.ico`、任务栏、启动页、网页 favicon 全部图标资源（`assets/prod/*`、`apps/web/public/*`）。
  - **侧边栏左上角小标识**：简洁 `QH` 金色电光折线标识（[apps/web/src/custom/QinglingLogoMark.tsx](apps/web/src/custom/QinglingLogoMark.tsx)），小尺寸清晰利落。
- **涉及文件**：
  - [apps/desktop/package.json](apps/desktop/package.json)（`productName`）
  - [apps/desktop/src/app/DesktopEnvironment.ts](apps/desktop/src/app/DesktopEnvironment.ts)（`APP_BASE_NAME`）
  - [apps/web/src/branding.ts](apps/web/src/branding.ts)（`APP_BASE_NAME`）
  - [apps/web/index.html](apps/web/index.html)、[apps/web/public/manifest.webmanifest](apps/web/public/manifest.webmanifest)
  - [apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)

---

## 5. 个人版云端自动打包与双机更新

- **工作流**：[.github/workflows/custom-windows-release.yml](.github/workflows/custom-windows-release.yml)
- **触发方式**：在 `custom` 分支推送 `custom-*` 格式的标签（如 `custom-20261218-4`），或在 GitHub Actions 页面手动点击 `Run workflow`。
- **双机安装**：通过 Windows 任务计划程序触发静默覆盖安装并自动拉起新版，保证终端回收不会中断安装。
