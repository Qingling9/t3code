<#
.SYNOPSIS
  Periodically checks public GPT/Codex and Gemini/Antigravity quota reset status APIs
  and shows a native Windows toast notification when new reset news arrives.

.DESCRIPTION
  Data sources:
    - GPT / Codex: https://codex-resets.com/api/v1/status
    - Gemini / Antigravity: https://gemini-resets.com/api/v1/status

  Runtime state & logs live outside the git repo at:
    %LOCALAPPDATA%\QinglingQuotaWatcher\
#>
[CmdletBinding()]
param(
  [switch]$TestNotify,
  [switch]$NotifyOnFirstRun,
  [switch]$NoWatchAlerts,
  [switch]$JsonOutput,
  [string]$StateDir = (Join-Path $env:LOCALAPPDATA "QinglingQuotaWatcher"),
  [int]$TimeoutSec = 12,
  [int]$FailureAlertThreshold = 3
)

$ErrorActionPreference = "Stop"

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
  # Ignore if already configured by OS defaults
}

$AppId = "Qingling.QuotaResetWatcher"
$AppDisplayName = "青凌额度监控"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
$CustomIconPath = Join-Path $RepoRoot "apps\web\src\custom\qingling-harness-icon.png"

if (-not (Test-Path -LiteralPath $StateDir)) {
  New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
}

$StateFile = Join-Path $StateDir "state.json"
$LogFile = Join-Path $StateDir "watcher.log"

$Sources = @(
  @{
    Key = "codex"
    Name = "GPT / Codex"
    ApiUrl = "https://codex-resets.com/api/v1/status"
    FallbackUrl = "https://codex-resets.com/zh-CN"
  },
  @{
    Key = "gemini"
    Name = "Gemini / Antigravity"
    ApiUrl = "https://gemini-resets.com/api/v1/status"
    FallbackUrl = "https://gemini-resets.com/"
  }
)

function Write-Log {
  param([string]$Message)
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  $line = "[$ts] $Message"
  try {
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
    $lines = Get-Content -LiteralPath $LogFile -Encoding UTF8 -ErrorAction SilentlyContinue
    if ($lines -and $lines.Count -gt 300) {
      $lines | Select-Object -Last 200 | Set-Content -LiteralPath $LogFile -Encoding UTF8
    }
  } catch {
    # Non-fatal
  }
}

function Ensure-ToastAppRegistration {
  try {
    $regPath = "HKCU:\Software\Classes\AppUserModelId\$AppId"
    if (-not (Test-Path -LiteralPath $regPath)) {
      New-Item -Path $regPath -Force | Out-Null
    }
    Set-ItemProperty -Path $regPath -Name "DisplayName" -Value $AppDisplayName -Type String
    Set-ItemProperty -Path $regPath -Name "ShowInSettings" -Value 1 -Type DWord
    if (Test-Path -LiteralPath $CustomIconPath) {
      Set-ItemProperty -Path $regPath -Name "IconUri" -Value $CustomIconPath -Type String
    }
    return $AppId
  } catch {
    return "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"
  }
}

function Escape-XmlText {
  param([string]$Text)
  if ([string]::IsNullOrEmpty($Text)) { return "" }
  return [System.Security.SecurityElement]::Escape($Text)
}

function Truncate-Text {
  param([string]$Text, [int]$MaxLen = 140)
  if ([string]::IsNullOrWhiteSpace($Text)) { return "" }
  $clean = ($Text -replace "[\r\n]+", " " -replace "\s{2,}", " ").Trim()
  if ($clean.Length -le $MaxLen) { return $clean }
  return $clean.Substring(0, $MaxLen - 1) + "…"
}

function Format-LocalTime {
  param([string]$IsoTime)
  if ([string]::IsNullOrWhiteSpace($IsoTime)) { return "" }
  try {
    $dto = [DateTimeOffset]::Parse($IsoTime, [Globalization.CultureInfo]::InvariantCulture)
    return $dto.ToLocalTime().ToString("MM-dd HH:mm")
  } catch {
    return $IsoTime
  }
}

function Format-ResetTypeLabel {
  param([string]$ResetType)
  switch ($ResetType) {
    "regular" { return "常规重置" }
    "full"    { return "全量重置" }
    "partial" { return "部分重置" }
    "banked"  { return "备用重置额度（需手动兑换）" }
    default   {
      if ([string]::IsNullOrWhiteSpace($ResetType)) { return "额度重置" }
      return $ResetType
    }
  }
}

function Show-ToastNotification {
  param(
    [Parameter(Mandatory = $true)][string]$Title,
    [Parameter(Mandatory = $true)][string]$Body,
    [string]$Attribution = "",
    [string]$Url = ""
  )

  $aumid = Ensure-ToastAppRegistration
  try {
    [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

    $escapedTitle = Escape-XmlText $Title
    $escapedBody = Escape-XmlText $Body
    $escapedAttr = Escape-XmlText $Attribution
    $escapedUrl = Escape-XmlText $Url

    $launchAttr = ""
    $actionsXml = ""
    if (-not [string]::IsNullOrWhiteSpace($escapedUrl)) {
      $launchAttr = " launch=`"$escapedUrl`" activationType=`"protocol`""
      $actionsXml = "<actions><action content=`"查看原公告`" arguments=`"$escapedUrl`" activationType=`"protocol`" /></actions>"
    }

    $iconXml = ""
    if (Test-Path -LiteralPath $CustomIconPath) {
      $iconUri = ([System.Uri]::new($CustomIconPath)).AbsoluteUri
      $iconXml = "<image placement=`"appLogoOverride`" hint-crop=`"circle`" src=`"$(Escape-XmlText $iconUri)`" />"
    }

    $attrXml = ""
    if (-not [string]::IsNullOrWhiteSpace($escapedAttr)) {
      $attrXml = "<text placement=`"attribution`">$escapedAttr</text>"
    }

    $xmlString = @"
<toast$launchAttr>
  <visual>
    <binding template="ToastGeneric">
      $iconXml
      <text>$escapedTitle</text>
      <text>$escapedBody</text>
      $attrXml
    </binding>
  </visual>
  $actionsXml
</toast>
"@

    $xmlDoc = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xmlDoc.LoadXml($xmlString)
    $toast = New-Object Windows.UI.Notifications.ToastNotification $xmlDoc
    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid)
    $notifier.Show($toast)
    Write-Log "Toast shown: $Title"
    return $true
  } catch {
    Write-Log "WinRT Toast failed ($($_.Exception.Message)), trying balloon fallback"
    try {
      Add-Type -AssemblyName System.Windows.Forms
      Add-Type -AssemblyName System.Drawing
      $notifyIcon = New-Object System.Windows.Forms.NotifyIcon
      $notifyIcon.Icon = [System.Drawing.SystemIcons]::Information
      $notifyIcon.BalloonTipTitle = $Title
      $notifyIcon.BalloonTipText = $Body
      $notifyIcon.Visible = $true
      $notifyIcon.ShowBalloonTip(8000)
      Start-Sleep -Milliseconds 1200
      $notifyIcon.Dispose()
      return $true
    } catch {
      Write-Log "Balloon fallback failed: $($_.Exception.Message)"
      return $false
    }
  }
}

function Load-State {
  if (-not (Test-Path -LiteralPath $StateFile)) {
    return @{
      version = 1
      sources = @{}
    }
  }
  try {
    $raw = Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8
    $parsed = $raw | ConvertFrom-Json
    $map = @{}
    if ($parsed.sources) {
      foreach ($prop in $parsed.sources.PSObject.Properties) {
        $v = $prop.Value
        $map[$prop.Name] = @{
          last_reset_id = [string]$v.last_reset_id
          last_reset_at = [string]$v.last_reset_at
          last_scheduled_key = [string]$v.last_scheduled_key
          last_watch_key = [string]$v.last_watch_key
          consecutive_failures = [int]($v.consecutive_failures)
          failure_notified = [bool]($v.failure_notified)
          last_checked_at = [string]$v.last_checked_at
        }
      }
    }
    return @{
      version = 1
      sources = $map
    }
  } catch {
    Write-Log "Failed to parse state.json, resetting: $($_.Exception.Message)"
    return @{
      version = 1
      sources = @{}
    }
  }
}

function Save-State {
  param([hashtable]$State)
  $json = $State | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($StateFile, $json, [System.Text.UTF8Encoding]::new($false))
}

function Normalize-SourcePayload {
  param(
    [hashtable]$SourceDef,
    [psobject]$Data
  )

  $latest = $null
  if ($Data.latest_reset) {
    $lr = $Data.latest_reset
    $lrUrl = $SourceDef.FallbackUrl
    if ($lr.source -and $lr.source.url) { $lrUrl = [string]$lr.source.url }
    elseif ($lr.tweet_url) { $lrUrl = [string]$lr.tweet_url }

    $lrAuthor = ""
    if ($lr.source -and $lr.source.author) { $lrAuthor = [string]$lr.source.author }
    elseif ($lr.author) { $lrAuthor = [string]$lr.author }

    $latest = [ordered]@{
      id = [string]$lr.id
      reset_type = [string]$lr.reset_type
      announced_at = [string]$lr.announced_at
      text = [string]$lr.text
      author = $lrAuthor
      url = $lrUrl
    }
  }

  $scheduled = $null
  if ($Data.scheduled_reset) {
    $sr = $Data.scheduled_reset
    $srId = ""
    if ($sr.id) { $srId = [string]$sr.id }
    elseif ($sr.tweet_id) { $srId = [string]$sr.tweet_id }
    elseif ($sr.scheduled_for) { $srId = [string]$sr.scheduled_for }

    $srUrl = $SourceDef.FallbackUrl
    if ($sr.source -and $sr.source.url) { $srUrl = [string]$sr.source.url }
    elseif ($sr.tweet_url) { $srUrl = [string]$sr.tweet_url }

    $scheduled = [ordered]@{
      key = "$srId|$($sr.scheduled_for)|$($sr.status)|$($sr.reset_type)"
      reset_type = [string]$sr.reset_type
      status = [string]$sr.status
      scheduled_for = [string]$sr.scheduled_for
      text = [string]$sr.text
      url = $srUrl
    }
  }

  $watch = $null
  if ($Data.active_watch) {
    $aw = $Data.active_watch
    $awId = ""
    if ($aw.tweet_id) { $awId = [string]$aw.tweet_id }
    elseif ($aw.observed_at) { $awId = [string]$aw.observed_at }
    elseif ($aw.expires_at) { $awId = [string]$aw.expires_at }

    $awUrl = $SourceDef.FallbackUrl
    if ($aw.source -and $aw.source.url) { $awUrl = [string]$aw.source.url }
    elseif ($aw.tweet_url) { $awUrl = [string]$aw.tweet_url }

    $watch = [ordered]@{
      key = "$awId|$($aw.level)|$($aw.expires_at)"
      level = [string]$aw.level
      chance = $aw.reset_chance_percent
      observed_at = [string]$aw.observed_at
      expires_at = [string]$aw.expires_at
      text = [string]$aw.text
      url = $awUrl
    }
  }

  return [ordered]@{
    key = $SourceDef.Key
    name = $SourceDef.Name
    latest_reset = $latest
    scheduled_reset = $scheduled
    active_watch = $watch
  }
}

$state = Load-State
$isFirstEverRun = ($state.sources.Count -eq 0)
$nowIso = (Get-Date).ToUniversalTime().ToString("o")
$results = @()
$notificationsSent = 0

foreach ($src in $Sources) {
  $prev = $state.sources[$src.Key]
  if (-not $prev) {
    $prev = @{
      last_reset_id = ""
      last_reset_at = ""
      last_scheduled_key = ""
      last_watch_key = ""
      consecutive_failures = 0
      failure_notified = $false
      last_checked_at = ""
    }
  }

  try {
    $headers = @{
      "Accept" = "application/json"
      "User-Agent" = "QinglingQuotaResetWatcher/1.0"
    }
    $resp = Invoke-RestMethod -Uri $src.ApiUrl -Headers $headers -TimeoutSec $TimeoutSec -ErrorAction Stop
    if (-not $resp -or -not $resp.data) {
      throw "Empty API payload from $($src.ApiUrl)"
    }

    $norm = Normalize-SourcePayload -SourceDef $src -Data $resp.data
    $prev.consecutive_failures = 0
    $prev.failure_notified = $false
    $prev.last_checked_at = $nowIso

    $hasBaseline = -not [string]::IsNullOrWhiteSpace($prev.last_reset_id)
    $events = @()

    if ($norm.latest_reset -and -not [string]::IsNullOrWhiteSpace($norm.latest_reset.id)) {
      $isNewReset = ($norm.latest_reset.id -ne $prev.last_reset_id)
      if ($isNewReset -and ($hasBaseline -or $NotifyOnFirstRun)) {
        $typeLabel = Format-ResetTypeLabel $norm.latest_reset.reset_type
        $timeStr = Format-LocalTime $norm.latest_reset.announced_at
        $summary = Truncate-Text $norm.latest_reset.text 140
        $title = "$($src.Name) 额度已重置（$typeLabel）"
        $body = "公告时间：$timeStr`n$summary"
        $attr = if ($norm.latest_reset.author) { "来源：@$($norm.latest_reset.author) · 点击查看" } else { "点击查看详情" }
        [void](Show-ToastNotification -Title $title -Body $body -Attribution $attr -Url $norm.latest_reset.url)
        $notificationsSent++
        $events += "new_reset"
      }
      $prev.last_reset_id = $norm.latest_reset.id
      $prev.last_reset_at = $norm.latest_reset.announced_at
    }

    if (-not $NoWatchAlerts) {
      if ($norm.scheduled_reset) {
        if ($norm.scheduled_reset.key -ne $prev.last_scheduled_key -and ($hasBaseline -or $NotifyOnFirstRun)) {
          $typeLabel = Format-ResetTypeLabel $norm.scheduled_reset.reset_type
          $schedTime = Format-LocalTime $norm.scheduled_reset.scheduled_for
          $summary = Truncate-Text $norm.scheduled_reset.text 130
          $title = "$($src.Name) 官方预告即将重置（$typeLabel）"
          $body = if ($schedTime) { "预计时间：$schedTime`n$summary" } else { $summary }
          [void](Show-ToastNotification -Title $title -Body $body -Attribution "建议尽快用完当前周期剩余额度" -Url $norm.scheduled_reset.url)
          $notificationsSent++
          $events += "scheduled_reset"
        }
        $prev.last_scheduled_key = $norm.scheduled_reset.key
      } else {
        $prev.last_scheduled_key = ""
      }

      if ($norm.active_watch) {
        if ($norm.active_watch.key -ne $prev.last_watch_key -and ($hasBaseline -or $NotifyOnFirstRun)) {
          $levelLabel = if ($norm.active_watch.level -eq "strong") { "强信号" } else { "关注信号" }
          $chanceText = if ($null -ne $norm.active_watch.chance) { "（概率约 $($norm.active_watch.chance)%）" } else { "" }
          $summary = Truncate-Text $norm.active_watch.text 130
          $title = "$($src.Name) 出现重置暗示：$levelLabel$chanceText"
          [void](Show-ToastNotification -Title $title -Body $summary -Attribution "点击查看原帖" -Url $norm.active_watch.url)
          $notificationsSent++
          $events += "active_watch"
        }
        $prev.last_watch_key = $norm.active_watch.key
      } else {
        $prev.last_watch_key = ""
      }
    }

    $state.sources[$src.Key] = $prev
    $results += [ordered]@{
      source = $src.Key
      name = $src.Name
      ok = $true
      latest_reset = $norm.latest_reset
      scheduled_reset = $norm.scheduled_reset
      active_watch = $norm.active_watch
      events = $events
    }
    Write-Log "Checked $($src.Key): ok (latest=$($prev.last_reset_id), events=$($events -join ','))"
  } catch {
    $errMsg = $_.Exception.Message
    $prev.consecutive_failures = [int]$prev.consecutive_failures + 1
    $prev.last_checked_at = $nowIso

    if ($prev.consecutive_failures -ge $FailureAlertThreshold -and -not $prev.failure_notified) {
      $title = "$($src.Name) 额度监控数据源连续异常"
      $body = "已连续 $($prev.consecutive_failures) 次获取失败：$errMsg"
      [void](Show-ToastNotification -Title $title -Body $body -Attribution "请检查网络或追踪站是否可用" -Url $src.FallbackUrl)
      $prev.failure_notified = $true
      $notificationsSent++
    }

    $state.sources[$src.Key] = $prev
    $results += [ordered]@{
      source = $src.Key
      name = $src.Name
      ok = $false
      error = $errMsg
      consecutive_failures = $prev.consecutive_failures
    }
    Write-Log "Checked $($src.Key): FAILED ($($prev.consecutive_failures)x) - $errMsg"
  }
}

Save-State -State $state

if ($TestNotify) {
  $summaryLines = @()
  $clickUrl = "https://codex-resets.com/zh-CN"
  foreach ($r in $results) {
    if ($r.ok -and $r.latest_reset) {
      $t = Format-LocalTime $r.latest_reset.announced_at
      $lbl = Format-ResetTypeLabel $r.latest_reset.reset_type
      $summaryLines += "$($r.name)：最近 $t（$lbl）"
      $clickUrl = $r.latest_reset.url
    } elseif (-not $r.ok) {
      $summaryLines += "$($r.name)：获取失败"
    }
  }
  $body = if ($summaryLines.Count -gt 0) { $summaryLines -join "`n" } else { "监控脚本运行正常，后续有新重置将自动提醒。" }
  [void](Show-ToastNotification -Title "青凌额度监控测试通知" -Body $body -Attribution "每 3 小时自动检测 + 开机/解锁补检" -Url $clickUrl)
  $notificationsSent++
}

if ($JsonOutput) {
  $output = [ordered]@{
    checked_at = $nowIso
    first_run = $isFirstEverRun
    notifications_sent = $notificationsSent
    state_file = $StateFile
    results = $results
  }
  $output | ConvertTo-Json -Depth 6
}
