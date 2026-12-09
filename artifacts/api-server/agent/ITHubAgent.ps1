<#
  IT Hub device agent (Windows 10/11 and Windows Server 2016+; PowerShell 5.1).
  Modes:
    -Collect        run as SYSTEM every 15 min (scheduled task "IT Hub Agent"): hardware / security health + daily usage -> IT Hub
    -Pulse          run as SYSTEM every minute (task "IT Hub Agent Pulse"): tiny call that shows the device online in IT Hub;
                    when IT or the user presses "Refresh now" it runs -Collect straight away.
    -UsageMonitor   runs in each signed-in user's session (task "IT Hub Agent Usage"): once a minute records active / idle
                    and the foreground application's process name. No keystrokes, screenshots, window titles or files.
#>
param([switch]$Collect, [switch]$UsageMonitor, [switch]$Pulse, [switch]$Once)
$ErrorActionPreference = 'Stop'
$AgentVersion = '1.6.0'
$Root = Join-Path $env:ProgramData 'ITHubAgent'
$UsageDir = Join-Path $Root 'usage'
$ConfigFile = Join-Path $Root 'config.json'      # readable by users (URL, settings)
$SecretFile = Join-Path $Root 'secret.json'      # SYSTEM / Administrators only (device token, DPAPI machine-protected)
$LogFile = Join-Path $Root 'agent.log'

function Log($m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Move-Item $LogFile "$LogFile.1" -Force }
    Add-Content -Path $LogFile -Value ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $m)
  } catch { }
}
function Try-Get([scriptblock]$b, $default = $null) { try { & $b } catch { $default } }
# 1.5.1 (ITH-245) temporary USB access: when an approved window ends, put USB back to the device policy by itself,
# even if IT Hub cannot be reached (laptop offline). usb-temp.json is written when the window is applied.
function Set-UsbMode([string]$mode) {
  $rk = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices'; $dk = "$rk\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}"
  foreach ($k in $rk, $dk) { if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null } }
  switch ($mode) {
    'block'    { New-ItemProperty $rk 'Deny_All' -Value 1 -PropertyType DWord -Force | Out-Null; New-ItemProperty $dk 'Deny_Write' -Value 1 -PropertyType DWord -Force | Out-Null }
    'readonly' { New-ItemProperty $rk 'Deny_All' -Value 0 -PropertyType DWord -Force | Out-Null; New-ItemProperty $dk 'Deny_Write' -Value 1 -PropertyType DWord -Force | Out-Null; New-ItemProperty $dk 'Deny_Read' -Value 0 -PropertyType DWord -Force | Out-Null }
    default    { New-ItemProperty $rk 'Deny_All' -Value 0 -PropertyType DWord -Force | Out-Null; New-ItemProperty $dk 'Deny_Write' -Value 0 -PropertyType DWord -Force | Out-Null; New-ItemProperty $dk 'Deny_Read' -Value 0 -PropertyType DWord -Force | Out-Null }
  }
}
$usbTempFile = Join-Path $Root 'usb-temp.json'
$ut = Try-Get { Get-Content $usbTempFile -Raw | ConvertFrom-Json }
if ($ut -and $ut.until -and ([datetime]::Parse($ut.until).ToUniversalTime() -le (Get-Date).ToUniversalTime())) {
  try { Set-UsbMode "$($ut.after)"; Remove-Item $usbTempFile -Force -ErrorAction SilentlyContinue; Log "Temporary USB access ended at $($ut.until) - USB back to '$($ut.after)'" } catch { Log "Could not end temporary USB access: $($_.Exception.Message)" }
}
# Signed requests (1.2.0+): every call to IT Hub carries time, a one-time nonce and an HMAC-SHA256 signature made with
# SHA-256(token) as the key over "time`nnonce`nMETHOD`n/agent/v1/...`nSHA-256(body)". A copied or replayed request is refused.
function Hex([byte[]]$b) { -join ($b | ForEach-Object { $_.ToString('x2') }) }
function Sign-Headers([string]$token, [string]$method, [string]$uri, [byte[]]$body) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $key = Hex ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($token)))
  if (-not $body) { $body = [byte[]]@() }
  $bodyHash = Hex ($sha.ComputeHash($body))
  $path = ([Uri]$uri).AbsolutePath -replace '^/api', ''
  $time = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $nonce = [guid]::NewGuid().ToString()
  $hmac = New-Object Security.Cryptography.HMACSHA256 (,[Text.Encoding]::UTF8.GetBytes($key))
  $sig = Hex ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("$time`n$nonce`n$($method.ToUpper())`n$path`n$bodyHash")))
  @{ Authorization = "Bearer $token"; 'X-ITHub-Time' = $time; 'X-ITHub-Nonce' = $nonce; 'X-ITHub-Signature' = $sig }
}
# a new token handed out by IT Hub (rotation every 30 days) is saved machine-protected; the old one keeps working until it is used
function Save-NewToken([string]$t) {
  if ($t -notmatch '^[a-f0-9]{64}$') { return }
  try {
    $prot = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($t), $null, 'LocalMachine'))
    $s2 = Get-Content $SecretFile -Raw | ConvertFrom-Json
    $s2 | Add-Member -NotePropertyName tokenProtected -NotePropertyValue $prot -Force
    $s2 | Add-Member -NotePropertyName rotatedAt -NotePropertyValue (Get-Date).ToString('o') -Force
    ($s2 | ConvertTo-Json) | Set-Content $SecretFile -Encoding UTF8
    Log 'Device token rotated'
  } catch { Log "Token rotation could not be saved: $($_.Exception.Message)" }
}

# --------------------------- usage monitor (user session) ---------------------------
if ($UsageMonitor) {
  Add-Type -Namespace ITHub -Name Win -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
[DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
'@
  $user = "$env:USERDOMAIN\$env:USERNAME"
  $safe = ($user -replace '[^A-Za-z0-9._-]', '_')
  # what IT allows to be recorded for this computer's employee (re-read every 10 minutes; set in IT Hub by an administrator)
  $script:trackApps = $true; $script:trackUsage = $true; $script:cfgAt = [datetime]::MinValue
  $readCfg = { try { $c = Get-Content $ConfigFile -Raw | ConvertFrom-Json; $script:trackApps = ($c.trackApps -ne $false); $script:trackUsage = ($c.trackUsage -ne $false) } catch { }; $script:cfgAt = Get-Date }
  $tick = {
    if (((Get-Date) - $script:cfgAt).TotalMinutes -ge 10) { & $readCfg }
    if (-not $script:trackUsage) { return }
    try {
      $li = New-Object ITHub.Win+LASTINPUTINFO; $li.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($li)
      [void][ITHub.Win]::GetLastInputInfo([ref]$li)
      $idleSec = ([Environment]::TickCount - $li.dwTime) / 1000
      $proc = $null
      $h = [ITHub.Win]::GetForegroundWindow(); $procId = 0
      if ($h -ne [IntPtr]::Zero) { [void][ITHub.Win]::GetWindowThreadProcessId($h, [ref]$procId); $proc = Try-Get { (Get-Process -Id $procId).ProcessName } }
      $locked = ($proc -eq 'LockApp') -or ($null -eq $proc)
      $active = ($idleSec -lt 300) -and -not $locked
      $day = Get-Date -Format 'yyyy-MM-dd'; $now = (Get-Date).ToUniversalTime().ToString('o')
      $file = Join-Path $UsageDir "$day`_$safe.json"
      $u = Try-Get { Get-Content $file -Raw | ConvertFrom-Json }
      if (-not $u) { $u = [pscustomobject]@{ day = $day; user = $user; firstSeen = $now; lastSeen = $now; activeMins = 0; idleMins = 0; apps = [pscustomobject]@{} } }
      $u.lastSeen = $now
      if ($active) {
        $u.activeMins++
        if ($script:trackApps -and $proc) {
          $k = "$proc.exe".ToUpper()
          if ($u.apps.PSObject.Properties[$k]) { $u.apps.$k++ } else { $u.apps | Add-Member -NotePropertyName $k -NotePropertyValue 1 }
        }
      } else { $u.idleMins++ }
      ($u | ConvertTo-Json -Depth 4 -Compress) | Set-Content -Path $file -Encoding UTF8
    } catch { }
  }
  if ($Once) { & $tick; exit 0 }
  # NIYTRI icon in the notification area while the agent runs (no exit option: the agent is managed by IT)
  function Get-TrayIcon {
    foreach ($n in 'tray.ico', 'niytri.ico') {
      $fp = Join-Path $Root $n
      if (Test-Path $fp) { try { return New-Object System.Drawing.Icon($fp, [System.Windows.Forms.SystemInformation]::SmallIconSize) } catch { } }
    }
    return $null
  }
  $tray = $null
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $tray = New-Object System.Windows.Forms.NotifyIcon
    $ic = Get-TrayIcon; $script:iconOk = [bool]$ic
    $tray.Icon = if ($ic) { $ic } else { [System.Drawing.SystemIcons]::Shield }
    $tray.Text = 'IT Hub Agent - managed by IT'
    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $hdr = $menu.Items.Add("IT Hub Agent $AgentVersion"); $hdr.Enabled = $false
    $last = $menu.Items.Add('Last report: -'); $last.Enabled = $false
    [void]$menu.Items.Add('-')
    $mine = $menu.Items.Add('My device health'); $mine.Font = New-Object System.Drawing.Font($mine.Font, [System.Drawing.FontStyle]::Bold)
    $mine.add_Click({ $c = Try-Get { Get-Content $ConfigFile -Raw | ConvertFrom-Json }; if ($c.url) { Start-Process "$($c.url)/my-device" } })
    $open = $menu.Items.Add('Open IT Hub'); $open.add_Click({ $c = Try-Get { Get-Content $ConfigFile -Raw | ConvertFrom-Json }; if ($c.url) { Start-Process $c.url } })
    $pol = $menu.Items.Add('My Policies'); $pol.add_Click({ $c = Try-Get { Get-Content $ConfigFile -Raw | ConvertFrom-Json }; if ($c.url) { Start-Process "$($c.url)/my-policies" } })
    $menu.add_Opening({
      $c = Try-Get { Get-Content $ConfigFile -Raw | ConvertFrom-Json }
      $last.Text = if ($c.lastCheckin) { 'Last report: ' + ([datetime]$c.lastCheckin).ToString('dd-MMM-yyyy HH:mm') } else { 'Last report: not yet' }
    })
    $tray.ContextMenuStrip = $menu
    # left click: open this computer's health page in IT Hub (right click shows the menu)
    $tray.add_MouseClick({ param($s, $e) if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { $c = Try-Get { Get-Content $ConfigFile -Raw | ConvertFrom-Json }; if ($c.url) { Start-Process "$($c.url)/my-device" } } })
    $tray.Visible = $true
  } catch { $tray = $null }
  if ($tray) {
    # 1.6.0 (ITH-249) notifications from IT: every 15 s only the inbox file's time is checked (very light)
    $script:ibAt = [datetime]::MinValue; $script:ibLink = $null
    $seenFile = Join-Path $env:LOCALAPPDATA 'ITHubAgent\seen.json'
    $showInbox = {
      try {
        $ib = Join-Path $Root 'inbox.json'; if (-not (Test-Path $ib)) { return }
        $w = (Get-Item $ib).LastWriteTime; if ($w -le $script:ibAt) { return }; $script:ibAt = $w
        $seen = @(Try-Get { Get-Content $seenFile -Raw | ConvertFrom-Json } @())
        foreach ($m in @(Get-Content $ib -Raw | ConvertFrom-Json)) {
          if (-not $m -or ($seen -contains [int]$m.id) -or ($m.expiresAt -and ([datetime]$m.expiresAt) -lt (Get-Date))) { continue }
          $ico = switch ("$($m.severity)") { 'critical' { [System.Windows.Forms.ToolTipIcon]::Error } 'warning' { [System.Windows.Forms.ToolTipIcon]::Warning } default { [System.Windows.Forms.ToolTipIcon]::Info } }
          $script:ibLink = "$($m.link)"; $tray.ShowBalloonTip(15000, "$($m.title)", "$($m.body)", $ico)
          $seen = @($seen + [int]$m.id | Select-Object -Last 200)
          New-Item -ItemType Directory -Force -Path (Split-Path $seenFile) | Out-Null; (ConvertTo-Json -InputObject $seen -Compress) | Set-Content $seenFile -Encoding UTF8
          $script:ibAt = [datetime]::MinValue; break   # one at a time; the next one shows on the next check (15 s)
        }
      } catch { }
    }
    $tray.add_BalloonTipClicked({ $c = Try-Get { Get-Content $ConfigFile -Raw | ConvertFrom-Json }; $l = $script:ibLink
      if ($l -match '^https://') { Start-Process $l } elseif ($c.url) { Start-Process ("$($c.url)" + $(if ($l) { $l } else { '/my-device' })) } })
    $ibTimer = New-Object System.Windows.Forms.Timer; $ibTimer.Interval = 15000
    $ibTimer.add_Tick({ & $showInbox }); $ibTimer.Start()
    & $tick
    $timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 60000
    $timer.add_Tick({ & $tick; if (-not $script:iconOk) { $ic = Get-TrayIcon; if ($ic) { $tray.Icon = $ic; $script:iconOk = $true } } })
    $timer.Start()
    try { [System.Windows.Forms.Application]::Run() } finally { $tray.Visible = $false; $tray.Dispose() }
  } else {
    while ($true) { & $tick; Start-Sleep -Seconds 60 }
  }
  exit 0
}

# --------------------------- pulse (SYSTEM, every minute) ---------------------------
if ($Pulse) {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Add-Type -AssemblyName System.Security
    $cfg = Get-Content $ConfigFile -Raw | ConvertFrom-Json
    $sec = Get-Content $SecretFile -Raw | ConvertFrom-Json
    $token = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($sec.tokenProtected), $null, 'LocalMachine'))
    $pu = "$($cfg.url)/api/agent/v1/pulse"
    $r = Invoke-RestMethod -Method Get -Uri $pu -Headers (Sign-Headers $token 'GET' $pu $null) -TimeoutSec 20 -UseBasicParsing
    # 1.6.0 (ITH-249) push notifications from IT: kept in inbox.json; the tray in the user's session shows them
    if ($r.msgs) {
      $ib = Join-Path $Root 'inbox.json'; $old = @(Try-Get { Get-Content $ib -Raw | ConvertFrom-Json } @())
      $keep = @($old | Where-Object { $_.expiresAt -and ([datetime]$_.expiresAt) -gt (Get-Date) }) + @($r.msgs)
      (ConvertTo-Json -InputObject @($keep | Select-Object -Last 20) -Depth 3 -Compress) | Set-Content $ib -Encoding UTF8
      Log "$(@($r.msgs).Count) notification(s) from IT received"
    }
    if ($r.refresh) {
      Log 'Refresh requested from IT Hub - collecting now'
      $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      & $ps -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File (Join-Path $Root 'ITHubAgent.ps1') -Collect
    }
  } catch {
    $code = Try-Get { [int]$_.Exception.Response.StatusCode }
    if ($code -eq 410) { Disable-ScheduledTask -TaskName 'IT Hub Agent Pulse' -ErrorAction SilentlyContinue | Out-Null }
  }
  exit 0
}

# --------------------------- collector (SYSTEM) ---------------------------
if (-not $Collect) { Write-Output 'Use -Collect (SYSTEM task), -Pulse (SYSTEM task) or -UsageMonitor (user task)'; exit 1 }
# the 1-minute pulse task (online status + "Refresh now"); added here so devices that self-update get it too
if (-not (Get-ScheduledTask -TaskName 'IT Hub Agent Pulse' -ErrorAction SilentlyContinue)) {
  try {
    $psP = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $aP = New-ScheduledTaskAction -Execute $psP -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Root\ITHubAgent.ps1`" -Pulse"
    $tP = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
    $sP = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName 'IT Hub Agent Pulse' -Action $aP -Trigger $tP -Settings $sP -Principal (New-ScheduledTaskPrincipal -UserId 'SYSTEM' -RunLevel Highest) -Force | Out-Null
    Log 'Pulse task added (online status / Refresh now)'
  } catch { Log "Pulse task could not be added: $($_.Exception.Message)" }
}
# keep the Apps & features entry (NIYTRI icon) in step with self-updates
$appKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\ITHubAgent'
if (Test-Path $appKey) { Set-ItemProperty -Path $appKey -Name DisplayVersion -Value $AgentVersion -ErrorAction SilentlyContinue }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Security
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch { }   # 1.6.0: never compete with the user's work
$script:RunStart = Get-Date
$cfg = Get-Content $ConfigFile -Raw | ConvertFrom-Json
$sec = Get-Content $SecretFile -Raw | ConvertFrom-Json
$token = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($sec.tokenProtected), $null, 'LocalMachine'))

$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$bios = Try-Get { Get-CimInstance Win32_BIOS }
$isServer = $os.ProductType -ne 1
$cpuAll = @(Get-CimInstance Win32_Processor)
$cpuPct = [math]::Round((($cpuAll | Measure-Object -Property LoadPercentage -Average).Average), 1)
$memTot = [double]$os.TotalVisibleMemorySize; $memFree = [double]$os.FreePhysicalMemory
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  [pscustomobject]@{ drive = $_.DeviceID; sizeGb = [math]::Round($_.Size / 1GB, 1); freeGb = [math]::Round($_.FreeSpace / 1GB, 1); freePct = if ($_.Size) { [math]::Round($_.FreeSpace * 100 / $_.Size, 1) } else { $null } } })
$phys = @(Try-Get { Get-PhysicalDisk | ForEach-Object { [pscustomobject]@{ name = $_.FriendlyName; mediaType = "$($_.MediaType)"; health = "$($_.HealthStatus)"; opStatus = "$($_.OperationalStatus)"; sizeGb = [math]::Round($_.Size / 1GB) } } } @())
$battery = $null
$b = Try-Get { Get-CimInstance Win32_Battery }
if ($b) {
  $design = Try-Get { (Get-CimInstance -Namespace root\wmi -ClassName BatteryStaticData | Select-Object -First 1).DesignedCapacity }
  $full = Try-Get { (Get-CimInstance -Namespace root\wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity }
  $battery = [pscustomobject]@{ present = $true; chargePct = $b.EstimatedChargeRemaining; onPower = ($b.BatteryStatus -in 2, 6, 7, 8, 9); designMwh = $design; fullMwh = $full; healthPct = if ($design -and $full) { [math]::Min(100, [math]::Round($full * 100 / $design, 1)) } else { $null }; cycleCount = $null; chemistry = $null; maker = $null; source = 'wmi' }
  # many laptops (e.g. HP) do not fill the WMI battery classes: fall back to the Windows battery report
  if (-not $battery.healthPct) {
    try {
      $bx = Join-Path $env:TEMP ('ithub-batt-' + [guid]::NewGuid().ToString('N') + '.xml')
      & "$env:SystemRoot\System32\powercfg.exe" /batteryreport /xml /output $bx | Out-Null
      [xml]$br = Get-Content $bx -Raw; Remove-Item $bx -Force -ErrorAction SilentlyContinue
      $bt = @($br.BatteryReport.Batteries.Battery)[0]
      if ($bt) {
        $d = [double]$bt.DesignCapacity; $f = [double]$bt.FullChargeCapacity
        $battery.designMwh = $d; $battery.fullMwh = $f; $battery.source = 'battery report'
        if ($d -gt 0) { $battery.healthPct = [math]::Min(100, [math]::Round($f * 100 / $d, 1)) }
        $battery.cycleCount = Try-Get { [int]$bt.CycleCount }; $battery.chemistry = "$($bt.Chemistry)"; $battery.maker = "$($bt.Manufacturer)"
      }
    } catch { }
  }
}
# antivirus: Security Center on workstations, Defender status on servers
$av = @()
if (-not $isServer) {
  $av = @(Try-Get { Get-CimInstance -Namespace root\SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object {
    $hex = '{0:X6}' -f [int]$_.productState
    [pscustomobject]@{ name = $_.displayName; enabled = ($hex.Substring(2, 2) -in @('10', '11')); upToDate = ($hex.Substring(4, 2) -eq '00') } } } @())
} else {
  $mp = Try-Get { Get-MpComputerStatus }
  if ($mp) { $av = @([pscustomobject]@{ name = 'Microsoft Defender'; enabled = [bool]$mp.AntivirusEnabled; upToDate = ($mp.AntivirusSignatureAge -le 3) }) }
}
$bitlocker = @(Try-Get { Get-BitLockerVolume | ForEach-Object { [pscustomobject]@{ drive = $_.MountPoint; status = "$($_.ProtectionStatus)"; encryption = "$($_.VolumeStatus)" } } } @())
$fw = Try-Get { $p = Get-NetFirewallProfile; [pscustomobject]@{ domain = [bool]($p | Where-Object Name -eq 'Domain').Enabled; private = [bool]($p | Where-Object Name -eq 'Private').Enabled; public = [bool]($p | Where-Object Name -eq 'Public').Enabled } }
# last Windows update: the Windows Update history (cumulative / monthly updates), else the hotfix list - whichever is newer
$lastHotfix = Try-Get { (Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn -Descending | Select-Object -First 1).InstalledOn }
$wu = Try-Get {
  $se = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher(); $n = $se.GetTotalHistoryCount()
  if ($n -gt 0) { $se.QueryHistory(0, [Math]::Min($n, 300)) | Where-Object { $_.Operation -eq 1 -and $_.ResultCode -in 2, 3 -and $_.Title -notmatch 'Defender|Security Intelligence|Malicious Software Removal' } | Sort-Object Date -Descending | Select-Object -First 1 }
}
$lastUpd = @($lastHotfix, $(if ($wu) { $wu.Date.ToLocalTime() })) | Where-Object { $_ } | Sort-Object -Descending | Select-Object -First 1
$lastHotfix = if ($lastUpd) { ([datetime]$lastUpd).ToString('yyyy-MM-dd') } else { $null }
$lastUpdTitle = if ($wu) { [string]$wu.Title } else { $null }
$pendingReboot = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')
$ip = Try-Get { (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Sort-Object InterfaceMetric | Select-Object -First 1).IPAddress }
# ---- OS details, activation and update status (ITH-094)
$cv = Try-Get { Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' }
$lic = $null
if (-not $cfg.licenseAt -or ((Get-Date) - [datetime]$cfg.licenseAt).TotalHours -gt 23 -or -not $cfg.license) {
  $lic = Try-Get {
    $l = Get-CimInstance SoftwareLicensingProduct -Filter "ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" | Select-Object -First 1
    if ($l) { [pscustomobject]@{ status = @('Unlicensed', 'Licensed', 'Grace period', 'Grace period (out of tolerance)', 'Grace period (non-genuine)', 'Notification', 'Extended grace')[[int]$l.LicenseStatus]; channel = "$($l.ProductKeyChannel)"; description = "$($l.Description)"; partialKey = "$($l.PartialProductKey)" } }
  }
  if ($lic) { $cfg | Add-Member -NotePropertyName license -NotePropertyValue $lic -Force; $cfg | Add-Member -NotePropertyName licenseAt -NotePropertyValue (Get-Date).ToString('o') -Force }
} else { $lic = $cfg.license }
$wuHist = @(Try-Get {
  $se2 = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher(); $n2 = $se2.GetTotalHistoryCount()
  if ($n2 -gt 0) { $se2.QueryHistory(0, [Math]::Min($n2, 60)) | Where-Object { $_.Operation -eq 1 -and $_.Title } | Sort-Object Date -Descending | Select-Object -First 10 | ForEach-Object {
    [pscustomobject]@{ title = [string]$_.Title; date = $_.Date.ToUniversalTime().ToString('o'); result = @('Not started', 'In progress', 'Succeeded', 'Succeeded with errors', 'Failed', 'Aborted')[[int]$_.ResultCode] } } }
} @())
$au = Try-Get { (New-Object -ComObject Microsoft.Update.AutoUpdate).Results }
$wus = Try-Get { Get-Service wuauserv }
$osd = [ordered]@{ name = $os.Caption; version = $os.Version; build = $os.BuildNumber; ubr = $cv.UBR; displayVersion = $cv.DisplayVersion; edition = $cv.EditionID; arch = $os.OSArchitecture
  installDate = $os.InstallDate.ToString('yyyy-MM-dd'); lastBoot = $os.LastBootUpTime.ToUniversalTime().ToString('o'); activation = $lic }
# ---- ports, USB and open access (ITH-095)
$usbStart = Try-Get { (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR').Start }
$denyAll = Try-Get { (Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices' -ErrorAction Stop).Deny_All }
$denyWrite = Try-Get { (Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}' -ErrorAction Stop).Deny_Write }
$usbDisks = @(Try-Get { Get-CimInstance Win32_DiskDrive | Where-Object { $_.InterfaceType -eq 'USB' } | ForEach-Object { [pscustomobject]@{ model = "$($_.Model)".Trim(); sizeGb = [math]::Round($_.Size / 1GB, 1); serial = "$($_.SerialNumber)".Trim() } } } @())
$removable = @(Try-Get { Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' | ForEach-Object { $_.DeviceID } } @())
$cd = @(Try-Get { Get-CimInstance Win32_CDROMDrive } @()).Count
$ts = Try-Get { Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server' }
$admins = @(Try-Get { Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop | ForEach-Object { "$($_.Name)" } } @())
if (-not $admins.Count) { $admins = @(Try-Get { ([ADSI]'WinNT://./Administrators,group').psbase.Invoke('Members') | ForEach-Object { $_.GetType().InvokeMember('Name', 'GetProperty', $null, $_, $null) } } @()) }
$guest = Try-Get { (Get-LocalUser | Where-Object { "$($_.SID)" -like '*-501' }).Enabled }
$shares = @(Try-Get { Get-SmbShare | Where-Object { -not $_.Special -and $_.Name -notmatch '\$$' } | ForEach-Object { "$($_.Name)" } } @())
$bt2 = @(Try-Get { Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction Stop } @()).Count
$smb = Try-Get { Get-SmbServerConfiguration }
$pol = Try-Get { Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' }
$expl = Try-Get { Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer' -ErrorAction Stop }
$sb = Try-Get { Confirm-SecureBootUEFI -ErrorAction Stop }
$tpm = Try-Get { Get-Tpm -ErrorAction Stop }
$access = [ordered]@{
  usbStorage = if ($usbStart -eq 4 -or $denyAll -eq 1) { 'Blocked' } elseif ($denyWrite -eq 1) { 'Read only' } else { 'Allowed' }
  usbDisks = $usbDisks; removableDrives = $removable; cdDrives = $cd; bluetooth = ($bt2 -gt 0)
  rdpEnabled = if ($ts) { $ts.fDenyTSConnections -eq 0 } else { $null }
  localAdmins = @($admins | Select-Object -First 30); guestEnabled = $guest; shares = @($shares | Select-Object -First 30)
  autorunOff = if ($expl -and $expl.NoDriveTypeAutoRun -ge 255) { $true } elseif ($expl) { $false } else { $null }
  smb1 = if ($smb) { [bool]$smb.EnableSMB1Protocol } else { $null }
  uac = if ($pol) { $pol.EnableLUA -eq 1 } else { $null }
  screenLockSecs = if ($pol -and $pol.InactivityTimeoutSecs) { [int]$pol.InactivityTimeoutSecs } else { $null }
  secureBoot = $sb; tpm = if ($tpm) { [pscustomobject]@{ present = [bool]$tpm.TpmPresent; ready = [bool]$tpm.TpmReady } } else { $null }
}
# ---- this agent (ITH-097)
$tasks = [ordered]@{}
foreach ($tn in 'IT Hub Agent', 'IT Hub Agent Usage', 'IT Hub Agent Pulse') { $tasks[$tn] = Try-Get { "$((Get-ScheduledTask -TaskName $tn -ErrorAction Stop).State)" } 'Missing' }
$monList = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*ITHubAgent.ps1*-UsageMonitor*' })
$monRunning = $monList.Count -gt 0
$errs = @(Try-Get { Get-Content $LogFile -Tail 300 | Where-Object { $_ -match 'failed|error|rejected' -and $_ -ge (Get-Date).AddDays(-1).ToString('yyyy-MM-dd HH:mm') } } @())
# ---- what the agent itself uses (ITH-114): this health report run, and the tray / usage monitor that stays running
$me = Try-Get { Get-Process -Id $PID }
$cores = [math]::Max(1, [int](Try-Get { (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors } 1))
$monProcs = @($monList | ForEach-Object { Try-Get { Get-Process -Id $_.ProcessId } } | Where-Object { $_ })
$monCpu = [double](($monProcs | Measure-Object -Property CPU -Sum).Sum); $monMem = [double](($monProcs | Measure-Object -Property WorkingSet64 -Sum).Sum)
$monUp = if ($monProcs.Count) { [math]::Max(1, ((Get-Date) - ($monProcs | Sort-Object StartTime | Select-Object -First 1).StartTime).TotalSeconds) } else { 0 }
$self = [ordered]@{
  runCpuSec = if ($me) { [math]::Round($me.CPU, 1) } else { $null }; runMemMb = if ($me) { [math]::Round($me.PeakWorkingSet64 / 1MB, 1) } else { $null }
  runSec = [math]::Round(((Get-Date) - $script:RunStart).TotalSeconds, 1)
  monitorMemMb = [math]::Round($monMem / 1MB, 1); monitorCpuPct = if ($monUp) { [math]::Round(100 * $monCpu / $monUp / $cores, 2) } else { $null }; monitorCount = $monProcs.Count
}
$agentInfo = [ordered]@{ version = $AgentVersion; url = $cfg.url; tasks = $tasks; trayRunning = $monRunning; errors24h = $errs.Count; lastError = if ($errs.Count) { [string]$errs[-1] } else { $null }; installedAt = $cfg.installedAt; ps = "$($PSVersionTable.PSVersion)"; self = $self }
$health = [ordered]@{
  hostname = $env:COMPUTERNAME; serial = "$($bios.SerialNumber)".Trim(); manufacturer = $cs.Manufacturer; model = $cs.Model; user = $cs.UserName
  platform = if ($isServer) { 'Server' } else { 'Workstation' }
  os = $osd
  uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
  cpu = @{ pct = $cpuPct; name = $cpuAll[0].Name; cores = ($cpuAll | Measure-Object NumberOfCores -Sum).Sum }
  mem = @{ totalGb = [math]::Round($memTot / 1MB, 1); usedPct = [math]::Round(($memTot - $memFree) * 100 / $memTot, 1) }
  disks = $disks; physicalDisks = $phys; battery = $battery
  security = @{ av = $av; bitlocker = $bitlocker; firewall = $fw }
  patches = @{ lastInstalled = $lastHotfix; lastTitle = $lastUpdTitle; pendingReboot = $pendingReboot; history = $wuHist
    lastSearch = if ($au -and $au.LastSearchSuccessDate) { $au.LastSearchSuccessDate.ToUniversalTime().ToString('o') } else { $null }
    service = if ($wus) { "$($wus.Status) / $($wus.StartType)" } else { $null } }
  access = $access
  agent = $agentInfo
  network = @{ ip = $ip }
}
# daily usage written by the user-session monitor (last 7 days)
$usage = @()
if (Test-Path $UsageDir) {
  Get-ChildItem $UsageDir -Filter '*.json' | ForEach-Object {
    if ($_.LastWriteTime -lt (Get-Date).AddDays(-8)) { Remove-Item $_.FullName -Force; return }
    $u = Try-Get { Get-Content $_.FullName -Raw | ConvertFrom-Json }; if ($u) { $usage += $u }
  }
}
$body = [ordered]@{ agentVersion = $AgentVersion; health = $health; usage = $usage }
# ---- 1.3.0 (ITH-210): sign-in events from the Windows Security log — logon, logoff, failed logon (always), screen lock / unlock (if allowed)
$evtFile = Join-Path $Root 'signin-state.json'
$lastRec = [int64]0; $st0 = Try-Get { Get-Content $evtFile -Raw | ConvertFrom-Json }; if ($st0 -and $st0.last) { $lastRec = [int64]$st0.last }
$ids = @(4624, 4634, 4647, 4625); if ($cfg.collectLocks -ne $false) { $ids += 4800, 4801 }
$evs = Try-Get { Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = $ids; StartTime = (Get-Date).AddDays(-3) } -MaxEvents 3000 -ErrorAction Stop } @()
$signIns = @(); $maxRec = $lastRec
foreach ($e in @($evs | Where-Object { $_.RecordId -gt $lastRec } | Sort-Object RecordId)) {
  if ($e.RecordId -gt $maxRec) { $maxRec = $e.RecordId }
  $x = Try-Get { [xml]$e.ToXml() }; if (-not $x) { continue }
  $d = @{}; foreach ($n in $x.Event.EventData.Data) { $d[$n.Name] = [string]$n.'#text' }
  $u = $d['TargetUserName']; $dom = $d['TargetDomainName']; $lt = $d['LogonType']
  if (-not $u -or $u -match '\$$' -or $u -match '^(SYSTEM|LOCAL SERVICE|NETWORK SERVICE|ANONYMOUS LOGON|DWM-\d+|UMFD-\d+|-)$') { continue }
  $kind = switch ($e.Id) { 4624 { 'Sign-in' } 4634 { 'Sign-out' } 4647 { 'Sign-out' } 4625 { 'Failed sign-in' } 4800 { 'Locked' } 4801 { 'Unlocked' } }
  if (($e.Id -in @(4624, 4634)) -and ($lt -notin @('2', '7', '10', '11'))) { continue }   # people at the device or by Remote Desktop only
  $how = switch ($lt) { '2' { 'At the device' } '7' { 'Unlock' } '10' { 'Remote Desktop' } '11' { 'Cached (offline)' } '3' { 'Network' } default { if ($lt) { "Type $lt" } else { $null } } }
  $why = $null; if ($e.Id -eq 4625) { $why = switch ($d['SubStatus']) { '0xc000006a' { 'Wrong password' } '0xc0000064' { 'Unknown user name' } '0xc0000234' { 'Account locked' } '0xc0000072' { 'Account disabled' } '0xc000006f' { 'Outside allowed hours' } '0xc0000071' { 'Password expired' } '0xc0000193' { 'Account expired' } '0xc0000224' { 'Password must change' } default { $d['FailureReason'] } } }
  $src = $d['IpAddress']; if ($src -in @('-', '127.0.0.1', '::1')) { $src = $null }
  $signIns += [ordered]@{ rec = $e.RecordId; at = $e.TimeCreated.ToUniversalTime().ToString('o'); event = $kind; user = if ($dom -and $dom -ne '-') { "$dom\$u" } else { $u }; how = $how; source = $src; reason = $why }
  if ($signIns.Count -ge 500) { break }
}
$body.signIns = $signIns
$swEvery = if ($cfg.softwareHours) { [math]::Max(6, [int]$cfg.softwareHours) - 1 } else { 23 }
if ($cfg.sendSoftware -ne $false -and (-not $cfg.softwareAt -or ((Get-Date) - [datetime]$cfg.softwareAt).TotalHours -gt $swEvery)) {
  $sw = foreach ($k in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*') {
    Try-Get { Get-ItemProperty $k | Where-Object { $_.DisplayName -and -not $_.SystemComponent } | ForEach-Object { [pscustomobject]@{ name = $_.DisplayName; version = $_.DisplayVersion; publisher = $_.Publisher; installDate = $_.InstallDate } } } @()
  }
  $body.software = @($sw | Sort-Object name, version -Unique)
}
try {
  $json = $body | ConvertTo-Json -Depth 6 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $cu = "$($cfg.url)/api/agent/v1/checkin"
  $r = Invoke-RestMethod -Method Post -Uri $cu -Headers (Sign-Headers $token 'POST' $cu $bytes) -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 60 -UseBasicParsing
  if ($body.software) { $cfg | Add-Member -NotePropertyName softwareAt -NotePropertyValue (Get-Date).ToString('o') -Force }
  if ($maxRec -gt $lastRec) { (@{ last = $maxRec } | ConvertTo-Json) | Set-Content $evtFile -Encoding UTF8 }
  $cfg | Add-Member -NotePropertyName collectLocks -NotePropertyValue ($r.collectLocks -ne $false) -Force
  $cfg | Add-Member -NotePropertyName trackApps -NotePropertyValue ([bool]$r.trackApps) -Force
  $cfg | Add-Member -NotePropertyName trackUsage -NotePropertyValue ($r.trackUsage -ne $false) -Force
  $cfg | Add-Member -NotePropertyName lastCheckin -NotePropertyValue (Get-Date).ToString('o') -Force
  # 1.6.0 (ITH-249) how often to report is set by the administrator in IT Hub: re-schedule only when it changes
  if ($r.softwareHours) { $cfg | Add-Member -NotePropertyName softwareHours -NotePropertyValue ([int]$r.softwareHours) -Force }
  foreach ($iv in @(@{ n = 'IT Hub Agent'; k = 'checkinMinutes'; v = [int]$r.checkinMinutes; min = 5; boot = $true }, @{ n = 'IT Hub Agent Pulse'; k = 'pulseMinutes'; v = [int]$r.pulseMinutes; min = 1; boot = $false })) {
    if ($iv.v -ge $iv.min -and [int]$cfg.($iv.k) -ne $iv.v) {
      try { $tr = @(New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes($iv.v) -RepetitionInterval (New-TimeSpan -Minutes $iv.v)); if ($iv.boot) { $tr = @((New-ScheduledTaskTrigger -AtStartup)) + $tr }
        Set-ScheduledTask -TaskName $iv.n -Trigger $tr -ErrorAction Stop | Out-Null
        $cfg | Add-Member -NotePropertyName $iv.k -NotePropertyValue $iv.v -Force; Log "$($iv.n) now runs every $($iv.v) min (set in IT Hub)" } catch { Log "Could not change $($iv.n) schedule: $($_.Exception.Message)" }
    }
  }
  ($cfg | ConvertTo-Json) | Set-Content $ConfigFile -Encoding UTF8
  Log "Check-in OK: $($r.state)"
  if ($r.newToken) { Save-NewToken ([string]$r.newToken) }
  # 1.5.0 (ITH-233) NIYTRI device policies, applied as SYSTEM: screen lock, USB storage, Remote Desktop, Guest, autorun,
  # firewall, website block / allow lists (Chrome, Edge, Firefox). Each item reports ok or the error back to IT Hub.
  # 1.6.0: settings unchanged and applied OK in the last 6 hours -> nothing to do (keeps each run light)
  $pf0 = Join-Path $Root 'policy-state.json'; $prev = Try-Get { Get-Content $pf0 -Raw | ConvertFrom-Json }
  $samePolicy = $r.enforce -and $prev -and $prev.hash -eq "$($r.enforce.hash)" -and $prev.ok -and ((Get-Date) - [datetime]$prev.at).TotalHours -lt 6 -and -not $r.enforce.usbUntil
  if ($r.enforce -and -not $samePolicy) {
    $e = $r.enforce; $res = [ordered]@{}
    function Set-Reg([string]$path, [string]$name, $value, [string]$type = 'DWord') { if (-not (Test-Path $path)) { New-Item -Path $path -Force | Out-Null }; New-ItemProperty -Path $path -Name $name -Value $value -PropertyType $type -Force | Out-Null }
    function Clear-RegValues([string]$path) { if (Test-Path $path) { Remove-Item -Path $path -Recurse -Force -ErrorAction SilentlyContinue } }
    function Write-List([string]$path, $items) { Clear-RegValues $path; $i = 1; if (@($items).Count) { New-Item -Path $path -Force | Out-Null; foreach ($x in @($items)) { New-ItemProperty -Path $path -Name "$i" -Value "$x" -PropertyType String -Force | Out-Null; $i++ } } }
    if ($e.screenLockSecs) {
      try { $want = [int]$e.screenLockSecs; $pk = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
        $cur = Try-Get { (Get-ItemProperty $pk -ErrorAction Stop).InactivityTimeoutSecs }
        if ($want -ge 60 -and $want -le 599940 -and $cur -ne $want) { Set-Reg $pk 'InactivityTimeoutSecs' $want; Log "Screen lock set to $([math]::Round($want / 60)) min (was $cur) - applies from the next restart" }
        $res.screenLockMins = 'ok' } catch { $res.screenLockMins = "error: $($_.Exception.Message)" }
    }
    if ($e.usb) {
      try { $rk = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices'; $dk = "$rk\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}"
        switch ("$($e.usb)") {
          'block'    { Set-Reg $rk 'Deny_All' 1; Set-Reg $dk 'Deny_Write' 1 }
          'readonly' { Set-Reg $rk 'Deny_All' 0; Set-Reg $dk 'Deny_Write' 1; Set-Reg $dk 'Deny_Read' 0 }
          'allow'    { Set-Reg $rk 'Deny_All' 0; Set-Reg $dk 'Deny_Write' 0; Set-Reg $dk 'Deny_Read' 0 }
        }
        if ($e.usbUntil) { @{ until = "$($e.usbUntil)"; after = "$($e.usbAfter)" } | ConvertTo-Json -Compress | Set-Content -Path $usbTempFile -Encoding UTF8; Log "Temporary USB access ($($e.usb)) until $($e.usbUntil)" }
        elseif (Test-Path $usbTempFile) { Remove-Item $usbTempFile -Force -ErrorAction SilentlyContinue }
        $res.usb = 'ok' } catch { $res.usb = "error: $($_.Exception.Message)" }
    }
    if ($e.rdp) { try { Set-Reg 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server' 'fDenyTSConnections' $(if ("$($e.rdp)" -eq 'off') { 1 } else { 0 }); $res.rdp = 'ok' } catch { $res.rdp = "error: $($_.Exception.Message)" } }
    if ($e.guest -eq 'off') { try { $g = Get-LocalUser | Where-Object { "$($_.SID)" -like '*-501' }; if ($g -and $g.Enabled) { Disable-LocalUser -SID $g.SID }; $res.guest = 'ok' } catch { $res.guest = "error: $($_.Exception.Message)" } }
    if ($e.autorun -eq 'off') { try { Set-Reg 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer' 'NoDriveTypeAutoRun' 255; $res.autorun = 'ok' } catch { $res.autorun = "error: $($_.Exception.Message)" } }
    if ($e.firewall -eq 'on') { try { Set-NetFirewallProfile -Profile Domain, Private, Public -Enabled True -ErrorAction Stop; $res.firewall = 'ok' } catch { $res.firewall = "error: $($_.Exception.Message)" } }
    # websites: the agent owns these browser policy lists; no website rules = lists removed
    try {
      $block = @(); $allow = @(); if ($e.web) { $block = @($e.web.block); $allow = @($e.web.allow) }
      foreach ($b in @('HKLM:\SOFTWARE\Policies\Google\Chrome', 'HKLM:\SOFTWARE\Policies\Microsoft\Edge')) { Write-List "$b\URLBlocklist" $block; Write-List "$b\URLAllowlist" $allow }
      $ff = 'HKLM:\SOFTWARE\Policies\Mozilla\Firefox\WebsiteFilter'
      Write-List "$ff\Block" @($block | ForEach-Object { "*://*.$_/*"; "*://$_/*" }); Write-List "$ff\Exceptions" @($allow | ForEach-Object { "*://*.$_/*"; "*://$_/*" })
      if ($e.web) { $res.web = 'ok' }
    } catch { $res.web = "error: $($_.Exception.Message)" }
    # report what was applied (when the settings changed, after a failure, or hourly)
    $pf = Join-Path $Root 'policy-state.json'; $last = Try-Get { Get-Content $pf -Raw | ConvertFrom-Json }
    $bad = @($res.Values | Where-Object { "$_" -ne 'ok' }).Count
    if (-not $last -or $last.hash -ne $e.hash -or $bad -or ((Get-Date) - [datetime]$last.at).TotalMinutes -gt 60) {
      try { $pb = [Text.Encoding]::UTF8.GetBytes((@{ hash = "$($e.hash)"; results = $res } | ConvertTo-Json -Depth 4 -Compress)); $pu = "$($cfg.url)/api/agent/v1/policy-result"
        $null = Invoke-RestMethod -Method Post -Uri $pu -Headers (Sign-Headers $token 'POST' $pu $pb) -ContentType 'application/json; charset=utf-8' -Body $pb -TimeoutSec 30 -UseBasicParsing
        (@{ hash = "$($e.hash)"; at = (Get-Date).ToString('o'); ok = ($bad -eq 0) } | ConvertTo-Json) | Set-Content $pf -Encoding UTF8
        Log "Device policy $($e.hash): $(($res.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', ')" } catch { Log "Policy result not sent: $($_.Exception.Message)" }
    }
  }
  # tray / usage monitor closed by the user (e.g. Task Manager): start it again for signed-in users
  $mon = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*ITHubAgent.ps1*-UsageMonitor*' })
  if (-not $mon.Count -and @(Get-CimInstance Win32_Process -Filter "Name='explorer.exe'").Count) { Start-ScheduledTask -TaskName 'IT Hub Agent Usage' -ErrorAction SilentlyContinue; Log 'Usage monitor was not running - restarted' }
  # keep the uninstaller current (admin-only removal that reports to IT)
  $unf = Join-Path $Root 'Uninstall-ITHubAgent.ps1'
  if (-not (Test-Path $unf) -or -not (Select-String -Path $unf -Pattern 'X-ITHub-Signature' -SimpleMatch -Quiet)) {
    try { $fu = "$($cfg.url)/api/agent/v1/files/Uninstall-ITHubAgent.ps1"; Invoke-WebRequest -Uri $fu -Headers (Sign-Headers $token 'GET' $fu $null) -OutFile $unf -UseBasicParsing -TimeoutSec 30; Log 'Uninstaller updated' } catch { Log "Uninstaller update failed: $($_.Exception.Message)" }
  }
  foreach ($icn in 'niytri.ico', 'tray.ico') {
    $ico = Join-Path $Root $icn
    if (-not (Test-Path $ico)) { try { $fu = "$($cfg.url)/api/agent/v1/files/$icn"; Invoke-WebRequest -Uri $fu -Headers (Sign-Headers $token 'GET' $fu $null) -OutFile $ico -UseBasicParsing -TimeoutSec 30; Log "Downloaded $icn" } catch { Log "Icon download failed ($icn): $($_.Exception.Message)" } }
  }
  $appKey3 = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\ITHubAgent'
  if ((Test-Path $appKey3) -and (Test-Path (Join-Path $Root 'tray.ico'))) { Set-ItemProperty -Path $appKey3 -Name DisplayIcon -Value (Join-Path $Root 'tray.ico') -ErrorAction SilentlyContinue }
  # IT Hub moved to a new address (e.g. UAT -> production): switch only after the new address accepts this device's token
  if ($r.serverUrl -and $r.serverUrl -match '^https://' -and $r.serverUrl.TrimEnd('/') -ne $cfg.url) {
    $new = $r.serverUrl.TrimEnd('/')
    try {
      $nu = "$new/api/agent/v1/checkin"
      $null = Invoke-RestMethod -Method Post -Uri $nu -Headers (Sign-Headers $token 'POST' $nu $bytes) -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 60 -UseBasicParsing
      Log "IT Hub address changed: $($cfg.url) -> $new"
      $cfg.url = $new; ($cfg | ConvertTo-Json) | Set-Content $ConfigFile -Encoding UTF8
      $appKey2 = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\ITHubAgent'; if (Test-Path $appKey2) { Set-ItemProperty -Path $appKey2 -Name URLInfoAbout -Value $new -ErrorAction SilentlyContinue }
    } catch { Log "New IT Hub address $new not reachable yet, staying on $($cfg.url): $($_.Exception.Message)" }
  }
  # self-update: IT Hub always holds the current agent; replace this script only if the download matches the published SHA-256
  if ($r.latestVersion -and $r.agentSha256 -and $r.latestVersion -ne $AgentVersion) {
    try {
      $tmp = Join-Path $Root 'ITHubAgent.new.ps1'
      $au = "$($cfg.url)/api/agent/v1/files/ITHubAgent.ps1"
      Invoke-WebRequest -Uri $au -Headers (Sign-Headers $token 'GET' $au $null) -OutFile $tmp -UseBasicParsing -TimeoutSec 60
      $hash = (Get-FileHash -Path $tmp -Algorithm SHA256).Hash.ToLower()
      if ($hash -eq $r.agentSha256.ToLower()) {
        Copy-Item $tmp (Join-Path $Root 'ITHubAgent.ps1') -Force; Remove-Item $tmp -Force
        Log "Updated agent $AgentVersion -> $($r.latestVersion)"
        # restart the usage monitors so they run the new version
        Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*ITHubAgent.ps1*-UsageMonitor*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-ScheduledTask -TaskName 'IT Hub Agent Usage' -ErrorAction SilentlyContinue
      } else { Remove-Item $tmp -Force; Log "Update rejected: checksum mismatch ($hash)" }
    } catch { Log "Update failed: $($_.Exception.Message)" }
  }
} catch {
  $err = $_
  $code = Try-Get { [int]$err.Exception.Response.StatusCode }
  Log "Check-in failed ($code): $($err.Exception.Message)"
  if ($code -eq 410) { Log 'Device removed in IT Hub - disabling agent tasks'; Disable-ScheduledTask -TaskName 'IT Hub Agent' -ErrorAction SilentlyContinue | Out-Null; Disable-ScheduledTask -TaskName 'IT Hub Agent Usage' -ErrorAction SilentlyContinue | Out-Null }
  exit 1
}
