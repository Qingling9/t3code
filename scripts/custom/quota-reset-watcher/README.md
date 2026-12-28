# 青凌额度监控（Quota Reset Watcher）

轻量、零常驻内存的 Windows 定时检测脚本，用于监控 **GPT / Codex** 与 **Gemini / Antigravity** 的官方额度重置公告，有新消息时通过 Windows 右下角原生 Toast 弹窗提醒（点击弹窗直接打开原公告链接）。

后续可直接通过 `-JsonOutput` 或复用其中的规范化逻辑整合进 **青凌harness**。

## 数据源

- **GPT / Codex**：`https://codex-resets.com/api/v1/status`（追踪 `@thsottiaux`）
- **Gemini / Antigravity**：`https://gemini-resets.com/api/v1/status`（追踪 `@_mohansolo` 等团队账号）

监测三类状态变化：

1. `latest_reset`：已落地的常规重置 / 全量重置 / 备用重置额度（Banked Reset）
2. `scheduled_reset`：官方明确预告的定时重置
3. `active_watch`：负责人发出的高概率重置暗示

## 文件说明

- `check-quota-resets.ps1`：核心检测与 Windows Toast 通知脚本
- `run-silent.vbs`：无黑框静默启动包装器（供任务计划程序调用）
- `install-task.ps1`：一键注册 / 卸载 Windows 定时任务（默认每 3 小时 + 登录/解锁补检）

运行时状态与日志存放在仓库之外，避免污染 git 工作区：

- 状态文件：`%LOCALAPPDATA%\QinglingQuotaWatcher\state.json`
- 运行日志：`%LOCALAPPDATA%\QinglingQuotaWatcher\watcher.log`

## 常用命令

```powershell
# 手动执行一次检测并弹出测试通知
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\custom\quota-reset-watcher\check-quota-resets.ps1 -TestNotify

# 以 JSON 格式输出当前检测结果（便于后续整合进青凌harness）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\custom\quota-reset-watcher\check-quota-resets.ps1 -JsonOutput

# 注册定时任务（默认每 3 小时，可加 -IntervalHours 2 调整）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\custom\quota-reset-watcher\install-task.ps1

# 卸载定时任务
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\custom\quota-reset-watcher\install-task.ps1 -Uninstall
```
