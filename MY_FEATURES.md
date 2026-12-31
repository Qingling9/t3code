# 我的「青凌harness」定制功能清单（MY_FEATURES.md）

> **给 AI 的说明**：本仓库是 `pingdotgg/t3code` 的个人定制 Fork（`Qingling9/t3code`）。
>
> - `main` 分支：保持与官方 `upstream/main` 同步，**不要直接修改**。
> - `custom` 分支：所有个人定制功能都在这里。
> - **新增或修改自定义功能后，务必同步更新本文件**，记录功能目标、交互行为和涉及文件。
> - **同步官方更新时**：若 `git rebase upstream/main` 或 `git merge upstream/main` 遇到大重构导致冲突难以直接解决，请以本清单为规格，在最新上游代码上重新实现对应功能，确保“代码可随官方演进，但功能行为不变”。

---

## 1. 侧边栏剩余额度卡片与用量详情（重置次数、实时公告、到期自动隐藏）

- **目标行为**：
  - **左侧栏底部额度卡片**：
    - 左列使用「提供商图标 + 简写」（`Codex`、`Gem`、`C/G`、`Claude`），避免长名称截断遮挡；`5时` 列更紧凑弱化占比，突出「本周」与「周重置」。
    - Antigravity 的 Gemini `session` 与 `weekly` 按 `id`/`stem` 稳定合并为单行 `Gem`（悬停完整名 `AGY Gemini`）。
    - 表头与每一行共用倒计时列。所有提醒点都排在数字右侧的独立列，无提醒的行仍与其他行对齐。
    - **周重置右侧小圆点标记**：
      - **黄点 / 橙红点（自主可用重置次数）**：存在可自行使用的重置次数时显示黄点（次数 > 1 时附数字）；若最早一次到期在 **7 天以内** 自动变为**橙红色**。悬停或点击弹出气泡，逐条展示每次重置的可用次数与精确到期时间/倒计时。
      - **红点（重置公告与手动提醒）**：按提供商展示定时预告（北京时间与倒计时）、高概率刷新暗示、近期已落地重置、原帖摘录与链接。Antigravity 默认显示在 Gem 行，公告标为 `scope: "all"` 时 C/G 行也显示，两行共用已读状态。「立即刷新」只更新公告，不消耗重置次数。
      - 手动强制刷新沿用 `localStorage["ql.forcedRefreshes"]`，例如 `[{"driver":"codex","at":"2026-12-25T00:00:00+08:00","note":"可选说明"}]`，支持 `antigravity`、`claudeAgent` 和 `*`。到点后自动隐藏红点，保留原配置。公告已经落地或到期也停止提醒，历史仍可查看。
      - **只提醒还来得及使用的额度**。一笔重置次数到期后从可用次数中扣除，其余有效次数继续显示。只有汇总数据时，到期后等待下一次有效数据，避免重复提示过期次数。
      - 也可以提前点「标为已读」。悬停、打开和跳转不会清除有效提醒。本机 `ql.quotaDotReadState.v1` 保存各提供商及提醒类别的已读状态。仅部分过期不会让已读项目重新亮起。新公告、新增次数或进入最后 7 天会重新提醒。
    - 点击额度行直接切换 `/usage` 到 **Limits（限额）** 标签页，确保直达额度与重置次数详情。
  - **服务端 Codex 重置次数补全**：
    - [apps/server/src/provider/codexUsageLimits.ts](apps/server/src/provider/codexUsageLimits.ts) 保留 Codex `rateLimitResetCredits.credits[]` 中每一条可用重置次数的独立到期时间（映射为 `options`）。
  - **公告监测**：需要读取权限的 `GET /api/custom/quota-reset-status` 并行查询 [Codex Resets](https://codex-resets.com/zh-CN) 和 [Gemini Resets](https://gemini-resets.com/) 的公开 `/api/v1/status`。两站独立缓存 15 分钟，单站超时 8 秒，失败保留上次成功结果并提示。侧栏和限额页共享首次加载和每 30 分钟的轮询，`?refresh=1` 跳过缓存。两站汇总公开消息，刷新暗示不代表已确认重置。
  - **用量详情页 `/usage`（Limits 视图）**：
    - 每个提供商限额区块底部保留逐条次数、到期时间、倒计时和重置公告。公告显示「已读 / 未读」，即使侧栏已读也能查看。次数与公告可分别「标为已读」或「重新提醒」。
- **实现文件**：
  - [apps/server/src/provider/codexUsageLimits.ts](apps/server/src/provider/codexUsageLimits.ts)
  - [公告接口](apps/server/src/custom/quotaResetStatusRoute.ts)、[鉴权](apps/server/src/http.ts)、[路由注册](apps/server/src/server.ts)、[响应结构](packages/contracts/src/usage.ts)
  - [公告共享状态](apps/web/src/custom/useQuotaResetAnnouncements.ts)、[公告展示](apps/web/src/custom/QuotaResetNotices.tsx)
  - [apps/web/src/custom/quotaResetUtils.ts](apps/web/src/custom/quotaResetUtils.ts)
  - [apps/web/src/custom/SidebarQuotaWidget.tsx](apps/web/src/custom/SidebarQuotaWidget.tsx)
  - [apps/web/src/custom/UsageResetCreditsSummary.tsx](apps/web/src/custom/UsageResetCreditsSummary.tsx)
  - 注入点：[apps/web/src/components/sidebar/SidebarChrome.tsx](apps/web/src/components/sidebar/SidebarChrome.tsx)、[apps/web/src/components/usage/UsageLimitsPooled.tsx](apps/web/src/components/usage/UsageLimitsPooled.tsx)

---

## 2. 一键开启右边栏：项目多对话与 Agent 层级关系图

- **目标行为**：
  - 顶部右上角工具栏新增一键开关按钮（网络拓扑图标），展开右侧「项目对话与 Agent 层级图」侧栏。
  - 展示当前项目内全部对话与 Agent 的树状拓扑关系：同级表示**并列主对话**，缩进连线表示**父子 / 子代理 / 委派 / 跨机委派 / 分支 / 侧栏对话 / AI新建**，标注实时状态（运行中/待回复/待审批/空闲）、模型名与所在设备（台式机/笔记本）。
  - 首次打开显示项目根、箭头、主对话和递归子树。按环境和会话 ID 去重，跟踪同一逻辑项目与跨环境委派。根对话进入可见区时按需读取官方 thread family，补齐空闲子代理。按需加载归档，支持收起、展开和跳转。缺少会话数据时，当前对话的子任务显示为不可跳转的虚线记录。
  - 展开树顶端的「当前对话演变」，按开头、中段、最近回看实际提问和答复，点击可定位原文。历史不足时会提示并按需补读。实现见 `apps/web/src/custom/ProjectThreadEvolution.tsx`，不额外调用模型。
  - 构树与测试见 `apps/web/src/custom/ProjectThreadHierarchy.ts` 和 `ProjectThreadHierarchy.test.ts`。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/ProjectThreadHierarchyPanel.tsx](apps/web/src/custom/ProjectThreadHierarchyPanel.tsx)
  - 注入点：[apps/web/src/components/ChatView.tsx](apps/web/src/components/ChatView.tsx)

---

## 3. 常用模型、推理强度与 Fast

- **目标行为**：
  - 左上角新建和 Ctrl+N 走同一路径，独立新建无项目临时草稿。按当前可用模型列表优先选择最新 GPT、最低支持的推理强度和快速模式。若无可用 GPT 会提示检查。按住 Shift 点击保留在当前项目新建的用法。实现见 `useScratchProject.ts`、`useHandleNewThread.ts`、`chatRouteCommands.ts` 与 `packages/client-runtime/src/modelTraits.ts`。
  - 常用模型和推理强度均可直接操作。
    - 宽窗口右侧按提供方与模型系列排列常用模型。保留自选列表、设置和完整模型选择器。常用项同时显示对应的推理和 Fast 偏好，切回时按模型当下支持的能力恢复。
    - 竖向推理滑块使用模型实际提供的英文档位名称，例如 `Extra High`、`Max` 和 `Ultra`。可以点击整行、拖动滑块或用方向键切换，选中行与滑块一起高亮。动效遵循系统的减少动态效果设置。
    - **Fast 快速模式**只在当前模型和连接支持时显示。点击打开，再点恢复标准速度。沿用提供方的服务档位或快速模式开关，不改变推理强度。
    - **对话权限**在已有对话中也能直接选择，空间不足时可从更多菜单进入。运行或待审批时可预选下一回合的权限。追发到当前回合的补充消息继续沿用原权限，已有审批仍需单独处理。提交失败时保留选择，成功后以服务端权限为准。
- **实现文件**：
  - 独立模块：[apps/web/src/custom/QuickModelEffortBar.tsx](apps/web/src/custom/QuickModelEffortBar.tsx)
  - 注入点：[apps/web/src/components/chat/ChatComposer.tsx](apps/web/src/components/chat/ChatComposer.tsx)

---

## 4. 双机中文别名与当前运行设备快捷接续栏

- **目标行为**：
  - 会话顶部或紧凑布局的上下文栏显示「● 运行于 台式机 / 笔记本 ⇄」，可接续时一键打开跨机接续弹窗。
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
  - 品牌名、窗口/网页标题、桌面主程序与快捷方式统一为 **`青凌harness`**（旧覆盖版沿用 `~/.t3/userdata`，Windows 独立版改用 `~/.qingling-harness/userdata`）。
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

## 8. Windows 独立安装、连接与更新

- 官方基线为 `v0.1.18`。Windows x64 独立版使用应用 ID `com.qingling.harness` 和包名 `qingling-harness`，独立 Electron 配置及用户目录，首次启动不改官方 t3 命令。Windows 正式版使用独立的 `t3code-qh://` 登录回调，保留 `t3code://` 给官方。QH 默认从 3873 探测可用端口，Tailscale Serve 默认选择 8443，避免先启动 QH 时占用官方 3773 和 443。已有显式配置优先。旧覆盖版用户应先保留原始数据，恢复官方安装后通过连接访问原环境，不复制运行中的数据库、登录资料或设备身份。
- `共享与访问`、环境管理、配对与中继沿用官方实现。构建从官方 `.env.example` 提取四个公开连接参数。设备需分别登录或直接配对，登录状态、网络与权限决定可用性。
- Windows 独立版在仅监听本机时，可以发现已有的 Tailscale Serve 私网 TCP 转发。只有本机尾网 IPv6、转发目标都唯一且能读回同一环境身份时，才向已连接的设备提供这条线路。发现过程不会新建转发、启用公网访问或打开 VPN。客户端沿用官方选路逻辑，备用的私网线路需要两端的 Tailscale 都在线。见 `apps/server/src/environment/DirectEndpoints.ts`。
- 需要把一组已授权环境接入 QH 客户端时，可在本机直接运行 `青凌harness.exe --qh-connect-linked=本机环境UUID,目标UUID,另一目标UUID`。只允许独立 Windows QH 使用。目标须已通过 T3 正式关联、可达且为完整访问。通过官方「连接以交互」流程逐个核验身份并保存，已有或关闭的连接不会被覆盖。参数不接收网址或配对码，网页和协议链接无法触发此命令。在「设置 → 环境」可关闭或移除连接，对端可在「共享与访问」撤销授权。
- 推送 `custom-*` 标签触发 [Windows 工作流](.github/workflows/custom-windows-release.yml)，以只读仓库权限打包并保存 5 天。正式版本为产品版本加 `-qh.N`，其中 N 是构建序号。先确认该次运行成功、目标提交和 `custom` 一致，再核对下载的构建产物 SHA-256、其中的 `qh.yml`、安装包大小、文件名、目标网址及 SHA-512。
- 由已获授权的维护者在本机以同一提交和标签 `qh-v<完整版本>` 发布安装包 `Qingling-Harness-<完整版本>-x64.exe` 和专用 `qh.yml`。核对发布资产后标为最新，复查客户端能收到更新。这样无需向工作流提供个人令牌。原来与官方共用目录的版本需首次独立安装。已有独立更新器只接受本仓库 QH 清单、版本专属下载地址和 SHA-512 校验，禁止降级。
- 实现见 `scripts/build-desktop-artifact.ts`、`apps/desktop/src/app/DesktopEnvironment.ts`、`DesktopCliCommand.ts`、`apps/desktop/src/updates/DesktopUpdates.ts`。本机指定关联环境走 `DesktopClerk.ts` 与 `DesktopWebLinks.ts` 的单独 IPC 消息，客户端实现见 `apps/web/src/custom/qhLinkedClients.ts`。

## 9. 设置 → QH · 版本与差异

- QH 1.0 的产品版本独立于 T3。更新时按完整的 QH 构建号对齐，官方提醒和跨应用兼容性按实际 T3 基线判断。基线由 `apps/web/src/custom/qhVersion.ts` 提供，发布前核对工作流中的官方标签和源码版本。

- 全新 Windows QH 配置跟随操作系统语言，已有语言偏好不变。检查更新时同时查询官方 GitHub 的最新稳定版，不上传本机版本、设备列表或令牌。上游请求失败不会阻断 QH 自己的更新。
- 独立 QH 桌面端默认开启「官方新版提醒」。运行时每 6 小时检查 T3 官方公开的稳定版，首次启动或恢复焦点时补查到期的结果，失败后 30 分钟重试。侧栏提示比本机青凌基线更新的版本，点击查看详情，关闭后本机对同一版本不再提醒。可在设置中关闭提醒，仍可手动检查。仅缓存版本、时间与本机提醒偏好。见 `apps/web/src/custom/QhOfficialNotice.tsx`、`qhAlignment.ts` 和 `apps/web/src/components/sidebar/SidebarChrome.tsx`。
- 兼容旧补丁设置的 `T3CODE_DISABLE_AUTO_UPDATE=true`。上述提醒只读取官方公开发布信息，不会合并、下载或安装更新。独立 QH 的安装包仍由用户手动检查并确认对齐。管理员禁止更新时禁用提醒和更新按钮。官方应用的设置保持不变。
- 检查更新后显示本机目标和各已连接环境报告的版本。确认后先下载本机包，再通过官方桌面更新能力更新有维护权限的在线旧版独立 QH，最后重启本机。远端失败时保留本机运行，重连后按实际版本复核。不会批量升级官方 T3、旧覆盖版、CLI 服务或模型提供商。
- 侧栏批量更新将 QH 与官方 T3 分开，避免把官方 npm 最新版当成 QH 构建。QH 的远端更新核对请求版本与实际下载版本。检查期间如果发布了不同版本，需要重新检查后再对齐。
- 文件搜索按需读取本次构建的相同文件索引，支持功能、目录、文件名及状态筛选。在层级图中，尚未载入的跨机委派可从官方关联对话路径查看，不自动授予交互权限。
- 如需把旧版本自动保存的英文恢复成原先的中文，可在本机向独立桌面应用传递唯一参数 `--qh-language=<本机QH环境ID>,zh`。仅允许本机普通启动，环境匹配并且语言受支持后，走桌面设置保存逻辑。不会读取或写入官方 T3 的配置。
- 默认先看「与官方相同」和「有差异」两个比例。需要时展开「对使用有什么影响」或「技术详情与文件清单」。按路径计算的比例无法衡量功能变化的大小。最新稳定版与基线不同会单独提示。见 `apps/web/src/custom/QhDiffSummary.tsx`。
- 设备列表按各环境报告的连接状态显示隧道是否可用。仅发布通知且已关闭托管隧道时显示「仅通知 · 不占隧道」。隧道可用时，客户端仍可能走本机或 Tailscale。请在「设置 → 环境」查看实际使用的线路。见 `apps/web/src/custom/QhSettings.tsx`。
- 差异清单由 Git 在构建时比较固定官方提交与当前发布提交，排除外部参考库 `.repos/`，按路径分组统计未变文件，列出新增、修改、移除。每个文件只计一次，工作区开发模式显示开发快照。切换基线时一并更新工作流的标签、校验提交和 `apps/web/vite/qhManifest.ts`。文件相同不代表线上配置及权限相同。
- 检查更新发现官方稳定版与基线不同时，发布版提供「与最新稳定版逐文件对照」。主动点击才读取公开 GitHub 目录，对照本次 QH 提交的路径、Git 模式和对象 ID。只取与 QH 不同的一级目录，下钻时跳过外部参考库，检查未截断且返回目录身份正确。当前对照区分「仅 QH 有」「仅官方有」「两边不同」，避免把官方后续变化当作本地定制。网络失败或上游的清单不完整时，仍可使用离线基线。开发工作树不声称是已发布版本。
- 实现见 `apps/web/src/custom/QhSettings.tsx`、`qhAlignment.ts`、`apps/web/src/versionSkew.ts`、`apps/web/src/components/sidebar/useUpdateEverything.ts`、`apps/web/src/routes/_chat.settings.qh.tsx` 与设置导航、搜索模块。

## 10. Windows 待办提醒

- Windows 初次使用默认选择「仅审批和回复」。只有需要你处理时才弹窗，会话完成时不弹系统横幅或应用内提醒。QH 在前台也可收到横幅，启动时不会把旧记录逐条弹出。在「设置」搜索「会话通知」可更改或关闭。
- 全屏、演示或系统要求安静时保留任务栏计数，暂缓弹出。恢复后只补发仍有效的提醒，合并同一会话的重复事件。Windows 系统通知权限、横幅开关与勿扰策略仍然生效。
- 任务栏按仍需处理的会话数计数，同一会话及其子代理合并计一次，超过 99 显示「99+」。打开窗口不清零，在其他设备处理后也会同步减少。侧栏和层级图标出「待回复」「待审批」。
- 原来选用其他通知方式的设备保留原选择。没有主动选过通知方式的 Windows 版 QH 默认使用静音横幅。可以随时选「关闭」，本机记住选择。设置保存在本设备，不给官方 T3 添加新的设置值。
- 实现见 `apps/web/src/components/ThreadNotificationCoordinator.tsx`、`ThreadRequestBadge.tsx`、`apps/web/src/custom/qhPendingNotifications.ts`、`apps/desktop/src/electron/WindowsNotificationState.ts` 与 `apps/desktop/src/ipc/methods/notificationBadge.ts`。

## 11. 设置 → 会话 → 新会话 → 自动选模

- 默认关闭。电脑端和网页版选中一个环境后可开启。连接同一主机的设备共用偏好，不同主机各自保存。关掉后保留列表，重新开启即可恢复。手动新建会话仍走原有默认设置。
- 只要排好「偏好模型」即可。上下箭头调整顺序，留空沿用当前模型。默认让助手根据任务难度、工作量、持续时间、并行需要和出错代价，从该模型实际支持的档位里选择推理强度。也可以单独固定强度。关闭灵活选择后，只给助手提供排在最前的可用候选。
- 「高级设置」可以为轻量、常规或复杂任务单独排序，留空继续使用通用偏好。每个列表最多六项。隐藏、未登录、项目禁用或不支持指定强度的候选会跳过。你明确指定的模型和强度优先，无法使用时要求助手说明。默认使用具体版本，勾选跟随后才在同一账号下匹配数字版本，如 `gemini-*-flash`。
- 助手新建对话或派发任务时，聊天框上方显示本轮可获得的模型和强度，多任务可展开。对话与 Agent 层级图、子任务列表也各自标记。缺少强度记录时显示「强度未报告」。当前会话明显不合适时，助手可以发一张建议卡，点「下一轮使用」才会改选择。可以保持当前、在当前窗口对该会话静音，或在设置关闭提醒。
- 默认连接时约每 10 小时检查一次可用模型，也可以选择 6 小时、24 小时或关闭。每个客户端按环境和账号记录首次可用目录，首次静默，以后发现新增模型会在侧栏提示。点击后可设为首选、加为备选、替换或忽略。暂时不处理会保留提示。结果取决于接入账号能看到的模型，无需额外调用聊天模型。
- 开启后，在有环境写权限的对话中可以说「把第二个偏好模型调到第一位，其他不变」。助手通过 `t3_model_routing_update` 读写偏好。补充偏好最多 240 字，仅随派发查询返回。普通聊天不附加模型表。启动时固定工具或指令的客户端可能需要重开会话。
- 设置入口见 `apps/web/src/custom/ModelRoutingSettings.tsx`，模型匹配见 `packages/shared/src/modelRouting.ts` 和 `apps/server/src/mcp/OrchestratorMcpService.ts`。各适配器共用 `packages/provider-core/src/server/orchestrationInstructions.ts`。行为评估用例在 `evals/mcp-tool-use/cases/model-routing.ndjson`。

## 12. 每题独立回复与保留草稿

- QH 会提示模型在提供多个备选方案时用 `[1]`、`[2]` 等编号，便于回复 `1+3`。提问卡片也会在选项前显示编号。编号仅供指代，原来的选择和审批规则不变。
- 问题卡片内填写当前题的答案，切题后仍保留。选择选项时可恢复原先填写的内容。原消息草稿留在卡片下方，仍可编辑。点「带入草稿」只复制文字，原草稿和附件均保留。
- 对支持反馈的审批，反馈留在对应卡片，只有点「拒绝并回复」才发送。授权按钮不发送反馈。子任务遵循同样规则。
- 入口见 `apps/web/src/components/chat/ChatComposer.tsx`、`ComposerPendingApprovalActions.tsx`、`usePendingThreadRequests.ts`，独立编辑器见 `apps/web/src/custom/ReplyDraft.tsx`。

## 13. 默认应用、侧栏与文件位置

- 在桌面端，普通文档默认交给系统关联的应用，普通网页按系统浏览器偏好打开。右键可选侧栏或在资源管理器中定位文件。写成 `file:///` 的本机文件链接也按路径处理。普通网页地址没有本机文件位置。
- 本机文件优先定位原件。只能通过当前环境下载的远程文件和附件会标明「副本」，每次放入独立的本机临时文件夹。修改副本不会回写原件。超过 256 MiB 的文件请用下载。脚本、程序、快捷方式等不直接执行，副本会加上 `.download` 后缀。
- 文件入口见 `apps/web/src/fileContextMenu.ts`、`apps/web/src/components/ChatMarkdown.tsx` 和 `apps/web/src/components/files/attachmentFileMenu.ts`。副本通过当前环境授权的文件接口读取，文件名校验及系统打开见 `packages/shared/src/fileLinks.ts` 与 `apps/desktop/src/electron/ElectronShell.ts`。

## 14. 本机任务防休眠与常亮

- Windows 版 QH 的「设置 → 维护 → 后台活动」有两个开关。开启「智能体工作时保持唤醒」后，可单独选择「智能体工作时保持屏幕常亮」。两项默认开启，原来已关闭保持唤醒的环境仍按原设置。选中多个不同版本的环境时，可先选一台支持此功能的电脑再调整。
- 由运行任务的环境申请电源保护。在别处查看该任务不会点亮本机。任务结束约一分钟后释放请求，系统按原来的电源策略处理。单纯等待用户回复不会持续占用，后台检查拉取请求不要求亮屏。手动睡眠、合盖和安全锁屏设置保持不变。
- 活动检测和 Windows 电源请求见 `apps/server/src/background/KeepAwake.ts`、`windowsKeepAwake.ts`。设置按环境能力显示，兼容旧版及官方 T3。

## 15. 版本号与官方同步状态

- 侧栏和青凌设置显示 QH 产品版本。悬停查看，右键停留，按 Esc 收起。弹层列出 T3 基础版本、上次成功查到的官方稳定版和检查时间。离线检查失败时保留上次结果并提示失败。
- 「关于」里的版本仍可点击复制完整构建号。更新通道沿用 `-qh.N` 构建标识。官方版本检查独立于 QH 安装更新，不自动合并官方代码。
- 入口见 `apps/web/src/custom/CustomBuildStamp.tsx` 和 `QhOfficialNotice.tsx`。

## 16. 迁入对话的打开与续聊

- 仅已在本机完成整批迁移并有对应清单的 Windows QH 生效。按原电脑打开迁入的对话和归档，恢复旧页面和草稿的运行环境。只有清单中记录的对话才会从旧链接跳转，不会复制或发送消息。
- 本次迁入完成后，QH 在「设置 → 环境」中停用已迁入的来源，保留原配对。需要访问原版时可以手动开启。两份记录此后分别保存。
- 本机清单由 `apps/desktop/src/ipc/methods/localEnvironment.ts` 读取。界面恢复和对话跳转见 `apps/web/src/custom/qhImportedConversations.ts`、`connection/storage.ts` 和 `routes/_chat.tsx`。

## 17. QH 1.2 与 T3 0.1.18

- 保留独立升级渠道、原有登录、会话迁入映射和 Windows 提醒。共享与访问沿用本版 T3 的连接协议。旧版 1.0 和 1.1 仍按 T3 0.1.17 对照。
- 保留 QH 的本机默认应用与浏览器打开方式。显式预览、复制和批量下载接入新版 T3。独立回复框也支持新版的密钥引用。
- 在 Windows 安装本项目开发依赖时，自动校正 Cursor 的搜索入口，PowerShell、命令提示符和 Git Bash 选用 Windows 程序，WSL 保留 Linux 程序。不会注册文件打开方式。

## 18. 临时对话

- 在右侧面板或紧凑输入区点「临时」即可切换。标题栏的计时器可查看期限。临时对话用带明暗边缘的外框围住包括标题栏和右侧面板在内的会话区，浅色模式下正文保持白底，深色模式跟随主题，左侧栏不变。侧栏的「临时对话」位于「已搞定」附近，默认折叠，展开可看各个已连接 QH 的活动及已归档临时对话。折叠时仍显示待办。未发出的临时草稿也收入这一栏，发出后才开始计时。
- 连续 24 小时没有消息和活跃任务时自动归档。归档后再空闲 7 天会永久删除。两段时间都包含关机时长，由实际托管这条对话的 QH 按时钟判断，重新上线后补做。若离线期间两个期限均已届满，重新上线后可能很快删除。
- 删除前随时可以选择「取消临时模式」。在归档中取消时保留归档状态，选择「恢复并打开」可继续对话。仅查看消息不重置计时。关闭程序不会暂停计时。
- 普通对话、原有迁入记录和未选用临时模式的独立对话不会自动清理。待回复、待审批、队列、后台任务及受保护的关联对话会延后清理。删除使用 QH 原生删除流程，不会更改其他应用的对话或清理独立备份。
- 由支持该功能的 QH 环境负责保存状态。临时草稿切换到旧版本或官方 T3 时，必须先换回支持的环境或取消临时模式才能发送。
- 官方 T3 手机客户端可在列表、详情和归档中看到标题前的「【临时】」。标记仅用于显示，标题和模型上下文不变。续聊会重新计时，手机沿用原有的归档和恢复操作。实现见 `apps/server/src/orchestration-v2/QhTemporaryTitle.ts`、`ShellStream.ts`、`WireProjection.ts`、`ProjectionStore.ts`、`Orchestrator.ts` 和 `apps/web/src/custom/QhTemporaryThreadControl.tsx`。

## 19. 对话分类、项目说明和右侧面板

- 本机及跨机自动创建的对话按来源归入「自动创建的对话」，排在「临时对话」之后、「已搞定」之前，默认折叠。收起时仍显示工作中与待办。手动跨机接续的对话保留在原有分类，临时对话优先收在临时一栏。分类不改变归档和清理规则。见 `packages/client-runtime/src/state/threadList.ts`、`qhTemporaryThreadList.ts` 和 `QhTemporaryThreadShelf.tsx`。
- 右键项目可只读查看所选环境项目根目录下的 `项目.md`，多个同名项目可选机器和路径。Windows 桌面端支持在用户数据目录的 `qh-project-guides.json` 中登记与源码分开的资料目录。只有本机同一项目缺少文件时才使用匹配的 `workspaceRoot` 和 `guideRoot`，仍通过原有文件读取权限查看。右键菜单和设置内均可用记事本编辑本机全局 `AGENTS.md`，不会打开远端机器的全局文件。见 `QhProjectGuides.tsx`、`apps/desktop/src/ipc/methods/localEnvironment.ts` 和 `globalAgents.ts`。
- 右上角文件夹可显示当前目录、复制路径和按需展开子目录。工作副本、编辑器和项目脚本卡片默认收起，使用会话详情按钮显示。见 `ChatView.tsx`、`FileBrowserPanel.tsx` 和 `rightPanelStore.ts`。

## 20. QH 1.4 的对话工作区

- 宽窗口使用独立的窄面板。输入框保留正文、语音、发送以及正在进行的操作。左栏、面板和输入框使用统一的边缘明暗，临时对话的淡色边缘包围整个会话区。小窗口保留紧凑控件。见 `QhWorkspace.css`、`QuickModelEffortBar.tsx`、`ChatComposer.tsx` 和 `ChatView.tsx`。
- 侧栏支持直接或右键切换已读、未读，不清除实际待处理请求。创建项目用应用内表单，可指定名称和源文件夹。面板顶部可查看和更换所属项目，运行中或对话状态不允许移动时禁止操作。见 `QhSidebarRead.tsx`、`QhCreateProject.tsx`、`ThreadWorkspaceDialog.tsx`。
- 新对话可在首次发送前指定标题，避免被自动命名覆盖。已有对话的标题历史和主题演变从右上角打开。明显换题时提供本地建议，确认后再改名。历史从现存事件和标题变动记录读取，无法还原的旧标题及时间不补造。见 `QhTitleHistory.tsx`、`qhTitleTopic.ts`、`ProjectThreadEvolution.tsx` 和服务端的 `QhTitleHistory.ts`。
- 有正在进行的任务且支持引导时，普通发送优先引导。右键发送可单次选择排队或引导，不改变之后的默认行为。问题和回复成对、轻量展示，长内容折叠，可点击展开。每条对话的便签只存于当前设备，不参与发送。草稿成功建立会话后带入原便签，归档保留，删除确认后清理。见 `ComposerPrimaryActions.tsx`、`useComposerSend.ts`、`TimelineWorkEntryRow.tsx`、`QhThreadNote.tsx` 和 `qhThreadNotes.ts`。

## 21. 上下文、技能和项目约定

- 面板的上下文用量和右上角图表均可打开详情。按当前环境上报显示占用、剩余、分步变化、压缩等事件。只读取可信会话和回合对应的本机记录。用量以提供方数据为准，可见文本分类为粗估，未知项保持未知。仅列出可证实的原文匹配及可见摘要，不能还原完整模型输入。缓存包含在输入中。模型、子任务和账户额度分列，不将共享额度变化归因于单次对话。见 `QhMonitor.tsx`、`QhContextDetails.tsx` 和服务端的 `QhContext.ts`、`QhRollout.ts`、`QhRolloutFile.ts`。
- 左下角「指令与扩展」分组查看技能、Markdown 文件、额外指令和 Hooks。隐藏 PR 和 Issue 快捷入口。可见的技能读取或调用记录在对应回合旁标记。支持的提供方在空闲时可切换本对话技能，保留其他技能及 MCP 设置。只读已知说明文件和配置字段，Hook 不展开执行命令。详查需要相应的文件、会话及环境维护权限。见 `QhInstructionDialog.tsx`、`qhSkillSwitch.ts`、`QhInstructions.ts` 和 `CodexDriver.ts`。
- 成功发送的明确长期约定可触发「建议写入项目.md」。按本地文字规则识别，可能漏报，默认跳过临时和无项目对话。用户可以忽略或编辑后确认。只向所属项目或其既有资料目录中的项目说明追加一条，确认前不写。文件、目录或项目变更时需重核。见 `qhRuleSuggestions.ts`、`QhGuidePrompt.tsx`、`QhProjectGuide.ts` 与 `RpcAuthorization.ts`。

## 22. QH 1.4.1–1.4.2 的模型面板、额度与对话偏好

- 右侧第一组显示当前模型、Fast 状态与推理档位。第二组集中切换 Fast、临时对话和青凌模式。打开 Fast 时，模型名旁只显示闪电图标，关闭时隐藏。新建对话时展开常用模型，开始对话后默认折叠，点标题可重新展开。空出的区域可以直接记便签，点便签标题可放大，收起后显示前几行。便签仍仅保存在本机。常用模型保留各自预设，平时用灰色显示，悬停或键盘聚焦时只突出对应的一行。滑轨在 Max 和 Persistent 处有分界，拖过边界需要多移动一点，直接点击或用方向键仍逐档切换。输入框在空白时压低，长输入自动增高。短期和每周额度用圆环表示剩余百分比，周重置提醒另占一列。
- 左侧项目图标放大。对话行显示待回复、审批、运行、待办、已搞定等状态，保留定时提醒的唤醒时间，隐藏普通对话的相对时间。已读标记和会话排序保持独立。
- 青凌模式默认开启。当前对话的小面板开关和明确的文字指令使用同一个状态，换题、压缩或重开后继续生效，其他对话和审批权限不受影响。通过提供方上下文传递模式，不覆盖原消息。参见 `QhMode.ts`、`ProviderTurnStartService.ts`、`ProviderTurnControlService.ts`。
- 右上角的「本对话使用记录」按当前对话实际匹配到的提供方回合汇总技能、钩子、提示词文件和额外指令。单列仅配置与无法确认的内容，不展示命令或提示词正文。载入记录无法证明模型遵循了每条要求。参见 `QhSourceActivity.tsx` 和 `QhSourceUsage.ts`。
- 正式版 Windows 桌面端在「指令与扩展」中可单独开启或暂停个人规则更新。已授权的配置通过本机 GitHub CLI 只读检查私有发布，启动时和每六小时核对，离线后退避重试。核对来源、版本、摘要和指定段落，遇到本地差异保留原文并提醒。更新前备份，写入保留硬链接。个人内容和授权资料不随软件分发。参见 `qhModeUpdater.ts`、`qhModePackage.ts` 与 `qhModeFiles.ts`。

## 23. QH 1.4.3 的常用模型、运行设备与紧凑布局

- 从本版起，常用模型的推理档位与 Fast 只在「常用模型」旁的设置里修改。第一次升级沿用已有的模型选择记录，此后当前对话改档、切换速度或切换对话都不会覆盖常用设置。再次点同一常用模型也会应用其预设。提供方临时不支持的选项保留在设置中，不强行发送。
- 右侧项目下显示运行设备，自动分配前显示自动选择状态。左栏紧凑行显示所属设备和最近活动时间，待答复、审批、运行等状态优先。此项取代 1.4.2 的普通行时间隐藏规则。
- 「无项目」已有分组即使只剩临时、自动创建或已搞定的对话，也保留新建入口。各分类继续分开显示，避免重复。
- 缩短底部分类、额度和工具区域。宽窗口的版本入口移到右下角，小窗口回到工具行。正文使用原有滚动区，滚动条延伸至控制面板外侧。

## 24. QH 1.4.4 的双机常用模型同步

- 对已指定的台式机与笔记本，在两端 QH 在线时通过原有受信任连接同步常用模型列表、各自保存的推理强度和 Fast。单次对话调档、临时模式、草稿和其他设置不参与同步。
- 离线时仍可编辑，重连后合并互不冲突的改动。首次不一致或同一项发生冲突时并排比较两边的设置，预选台式机，确认前分别保留。选择「稍后」可从常用模型设置返回比较，也可暂停同步。
- 仅在本机配置了指定配对的桌面端启用，台式机按受信任会话核验笔记本。参见 `QhFavoriteMailbox.ts`、`qhFavorites.ts`、`qhFavoriteReplica.ts` 与 `QhFavoriteStatus.tsx`。

## 25. QH 1.4.5 的桌面提醒、聊天快捷键与强度提示

- Windows 的「仅通知」会在你离开当前对话时静默提醒结果、失败、提问和审批。全屏结束后只补发仍有效的提醒。后台自动创建的任务不单独弹窗或加待办标记，由主对话汇总需要处理的请求。只想收到提问与审批时，可选对应的提醒模式。
- Windows 聊天框里 Ctrl+Enter 换行。Shift+Enter 在忙时排队，空闲时发送。终端外 Ctrl+N 新建无项目临时对话，原有草稿和终端快捷键保留。快捷键设置会标出占用冲突。
- 子任务独立提供推理强度时显示它自己的值。未提供时，仅在提供方和模型匹配时显示主对话本轮发送的选择，缺少历史选择时才单独标出面板的选择。显示来源不会更改任务参数。

## 26. QH 1.4.6 的单行列表与跨设备提醒

- 左侧紧凑列表用一行显示对话标题和最近时间或待办状态。普通、置顶、临时、自动创建和草稿都不再额外列出设备、模型。运行位置和当前模型仍可在对话右侧查看。此项取代 1.4.3 的紧凑行设备展示。
- 连接到同一个环境时，一端看过任务结果或把它标为已搞定，另一端会收起对应提醒。提问和审批会等实际处理后再消除，仅读取不等于答复。没有改变系统通知权限。
- Windows 在全屏结束、网络重连时重新核对状态。旧结果的已读记录不会关闭新一轮的提醒。只撤回 QH 自己发出的对应提醒，手动划走一条横幅不会代替另一台电脑处理对话。

## 27. QH 1.5.0 的大型任务、多模型核验和新模型提醒

- 右侧「青凌模式」「大型任务」「多模型核验」各自保存到当前对话。新对话默认只开启青凌模式。草稿、发送和重开保留选择。明确要求本轮使用大型任务、多模型参考或 Neon 检查只对当前请求生效，引用和否定不作为开启指令。
- 大型任务使用运行端已安装且允许使用的 `large-task`。应用不内置个人技能内容。保留用户选的主模型，分工时优先采用大型任务偏好，默认 GPT-6.3 Astra。开启大型任务本身不会安排 Neon 核验。
- 多模型核验可单独开启，会使用 Neon 额度。主模型通过现有派发工具把必要的问题摘要交给本机可用的 Neon，重连沿用原请求。主模型独立判断，遇到实质分歧先说明理由和影响，再请用户决定。模型或工具不可用时应明确告知。
- 设置的「会话 → 自动选模」里，发现新模型后可分别调整通用和大型任务偏好，两项都可保留原设置。对话中临时调整模型或强度不会改写这两个列表。
- 主要实现位于 `QhModeControl.tsx`、`ModelDiscoveryNotice.tsx`、`ModelRoutingSettings.tsx`、`QhTaskIntent.ts`、`QhTaskContext.ts`、`Orchestrator.ts` 和 `OrchestratorMcpService.ts`。
