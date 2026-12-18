# 我的 T3 Code 定制功能清单（MY_FEATURES.md）

> **给 AI 的说明**：本仓库是 `pingdotgg/t3code` 的个人定制 Fork（`Qingling9/t3code`）。
> - `main` 分支：保持与官方 `upstream/main` 同步，**不要直接修改**。
> - `custom` 分支：所有个人定制功能都在这里。
> - **新增或修改自定义功能后，务必同步更新本文件**，记录功能目标、交互行为和涉及文件。
> - **同步官方更新时**：若 `git rebase upstream/main` 或 `git merge upstream/main` 遇到大重构导致冲突难以直接解决，请以本清单为规格，在最新上游代码上重新实现对应功能，确保“代码可随官方演进，但功能行为不变”。

---

## 1. 侧边栏底部剩余额度卡片（SidebarQuotaWidget）

- **目标行为**：
  - 在左侧栏底部工具栏上方显示一个紧凑的「剩余额度」按钮卡片（表头：剩余额度 | 5 小时/短期 | 本周）。
  - 使用 T3 原生的账号去重与额度池汇总逻辑（`collectLimitAccounts`、`collectLimitPools`、`displayLimitWindows`），展示 Codex、AGY Gemini、AGY Claude/GPT、Claude 等剩余百分比和进度条。
  - 剩余 ≤ 10% 显示红色警告色，≤ 20% 显示橙色提醒色；悬停显示详细重置时间。
  - 点击整个卡片直接跳转到 `/usage` 用量详情页。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/SidebarQuotaWidget.tsx](apps/web/src/custom/SidebarQuotaWidget.tsx)
  - 注入点：[apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)（在 `SidebarFooter` 顶部渲染 `<SidebarQuotaWidget />`）

---

## 2. 双机中文别名与当前运行设备快捷接续栏（DeviceCustomization）

- **目标行为**：
  - 设备名称映射：`qing0_lap` 显示为「笔记本」，`qingling` 显示为「台式机」，其他设备保留原名或回退为「当前设备」。
  - **新建草稿对话**：设备下拉选项自动应用上述中文别名。
  - **已有对话**：在输入框底部的上下文栏左侧显示「● 运行于 笔记本 / 台式机 ⇄」（绿点表示在线，红点表示离线）。
    - 当设备在线、对话空闲、未归档、非子代理且允许跨机接续时，按钮可点击，点击后直接打开「在另一台设备上继续（Handoff）」弹窗。
    - 为避免重复显示，在已有对话的 composer 布局中隐藏原生的设备指示标签。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/DeviceCustomization.tsx](apps/web/src/custom/DeviceCustomization.tsx)
  - 注入点：
    - [apps/web/src/components/ChatView.tsx](apps/web/src/components/ChatView.tsx)
    - [apps/web/src/components/BranchToolbar.tsx](apps/web/src/components/BranchToolbar.tsx)

---

## 3. 左下角半透明版本号与修改时间标注（CustomBuildStamp）

- **目标行为**：
  - 在左侧栏最底部（工具图标行下方）以 10px 半透明灰色文字显示当前构建的版本号与北京时间修改/构建时间（如 `v0.1.16-custom.3 · 2026-12-18 10:45`），不显眼但一眼能辨认版本，支持选中复制。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/CustomBuildStamp.tsx](apps/web/src/custom/CustomBuildStamp.tsx)、[apps/web/src/custom/customEnv.d.ts](apps/web/src/custom/customEnv.d.ts)
  - 注入点：[apps/web/vite.config.ts](apps/web/vite.config.ts)（注入 `VITE_CUSTOM_BUILT_AT` 与 `APP_VERSION`）、[apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)

---

## 4. 软件更名为 `qingling code`

- **目标行为**：
  - 左侧栏顶部品牌文字、网页/窗口标题、桌面应用名称与快捷方式均显示为 `qingling code`（同时保留 `~/.t3/userdata` 数据目录与升级 GUID 不变，历史对话与配置无缝延续）。
- **实现文件**：
  - [apps/desktop/package.json](apps/desktop/package.json)（`productName`）
  - [apps/desktop/src/app/DesktopEnvironment.ts](apps/desktop/src/app/DesktopEnvironment.ts)（`APP_BASE_NAME`）
  - [apps/web/src/branding.ts](apps/web/src/branding.ts)（`APP_BASE_NAME`）
  - [apps/web/index.html](apps/web/index.html)（`<title>`）
  - [apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)（`SidebarBrandMark`）

---

## 5. 个人版云端自动打包与双机更新

- **工作流**：[.github/workflows/custom-windows-release.yml](.github/workflows/custom-windows-release.yml)
- **触发方式**：
  - 在 `custom` 分支推送 `custom-*` 格式的标签（如 `custom-20261218-1`），或在 GitHub Actions 页面手动点击 `Run workflow`。
  - 云端自动构建 Windows x64 安装包（`.exe`），并发布到 `Qingling9/t3code` 的 Releases。
- **日常操作速查（直接发给 AI 执行即可）**：
  - **同步官方更新并出新包**：对 AI 说「同步官方最新代码到 custom 分支，确保 MY_FEATURES.md 里的功能都正常，然后打个新标签发布 Windows 安装包」。
  - **加新功能并出新包**：对 AI 说「帮我加 XXX 功能，更新 MY_FEATURES.md，然后打标签发布新版安装包」。
  - **台式机 / 笔记本升级**：去 `https://github.com/Qingling9/t3code/releases` 下载最新 `.exe` 双击覆盖安装即可。
