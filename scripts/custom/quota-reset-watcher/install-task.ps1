<#
.SYNOPSIS
  Installs or uninstalls the Windows Scheduled Task for Qingling Quota Reset Watcher.

.DESCRIPTION
  Registers a user-level scheduled task (no admin required) that runs silently every N hours
  (default 3h) plus on logon and workstation unlock, with zero resident memory usage.
#>
[CmdletBinding()]
param(
  [int]$IntervalHours = 3,
  [string]$TaskName = "Qingling-QuotaResetWatcher",
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"

if ($Uninstall) {
  $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($existing) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Output "已卸载定时任务：$TaskName"
  } else {
    Write-Output "未找到定时任务：$TaskName"
  }
  exit 0
}

if ($IntervalHours -lt 1 -or $IntervalHours -gt 24) {
  throw "IntervalHours 必须在 1 到 24 之间。"
}

$vbsPath = Resolve-Path (Join-Path $PSScriptRoot "run-silent.vbs")
$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

$service = New-Object -ComObject "Schedule.Service"
$service.Connect()
$rootFolder = $service.GetFolder("\")

$taskDef = $service.NewTask(0)
$taskDef.RegistrationInfo.Description = "青凌额度监控：每 ${IntervalHours} 小时及登录/解锁时静默检测 GPT/Codex 与 Gemini 额度重置公告并弹窗提醒。"
$taskDef.RegistrationInfo.Author = $currentUser

# 1. Repeating time trigger (every N hours, indefinitely)
$timeTrigger = $taskDef.Triggers.Create(1) # TASK_TRIGGER_TIME
$timeTrigger.StartBoundary = (Get-Date).AddMinutes(1).ToString("yyyy-MM-ddTHH:mm:ss")
$timeTrigger.Repetition.Interval = "PT${IntervalHours}H"
$timeTrigger.Repetition.StopAtDurationEnd = $false
$timeTrigger.Enabled = $true

# 2. Logon trigger (1-minute delay for network readiness)
$logonTrigger = $taskDef.Triggers.Create(9) # TASK_TRIGGER_LOGON
$logonTrigger.UserId = $currentUser
$logonTrigger.Delay = "PT1M"
$logonTrigger.Enabled = $true

# 3. Workstation unlock trigger (15-second delay so waking from sleep catches up)
$unlockTrigger = $taskDef.Triggers.Create(11) # TASK_TRIGGER_SESSION_STATE_CHANGE
$unlockTrigger.StateChange = 8 # TASK_SESSION_UNLOCK
$unlockTrigger.UserId = $currentUser
$unlockTrigger.Delay = "PT15S"
$unlockTrigger.Enabled = $true

# Action: wscript.exe runs run-silent.vbs with zero console window flash
$action = $taskDef.Actions.Create(0) # TASK_ACTION_EXEC
$action.Path = "wscript.exe"
$action.Arguments = "//B //Nologo `"$($vbsPath.Path)`""
$action.WorkingDirectory = $PSScriptRoot

# Principal: current interactive user, no elevation needed
$taskDef.Principal.UserId = $currentUser
$taskDef.Principal.LogonType = 3 # TASK_LOGON_INTERACTIVE_TOKEN
$taskDef.Principal.RunLevel = 0  # TASK_RUNLEVEL_LUA

# Settings: low resource, laptop-friendly, skip when offline
$settings = $taskDef.Settings
$settings.Enabled = $true
$settings.Hidden = $false
$settings.DisallowStartIfOnBatteries = $false
$settings.StopIfGoingOnBatteries = $false
$settings.RunOnlyIfNetworkAvailable = $true
$settings.StartWhenAvailable = $true
$settings.MultipleInstances = 2 # TASK_INSTANCES_IGNORE_NEW
$settings.ExecutionTimeLimit = "PT2M"

# Register (TASK_CREATE_OR_UPDATE = 6)
[void]$rootFolder.RegisterTaskDefinition($TaskName, $taskDef, 6, $null, $null, 3)

Write-Output "已注册定时任务：$TaskName"
Write-Output "触发规则：每 ${IntervalHours} 小时检测一次 + 登录延迟 1 分钟 + 解锁屏幕延迟 15 秒"
Write-Output "执行脚本：$($vbsPath.Path)"
