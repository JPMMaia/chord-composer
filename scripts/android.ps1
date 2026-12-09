<#
.SYNOPSIS
  Install or launch the debug APK on the one Android device that is actually online.

.DESCRIPTION
  `adb devices` collects junk on a wireless setup: every `adb connect` to a
  wireless-debugging port leaves an `offline` IP:port entry behind when the
  port changes, and a local program listening near port 5555 can show up as an
  `offline` emulator. With more than one entry listed, a bare `adb install`
  refuses to pick, so everything here targets the device by serial.

  A phone paired once (Wireless debugging → Pair device with pairing code) is
  usually found again by adb's mDNS discovery on its own. When it is not — the
  adb server started before the phone was on the network, or mDNS was slow —
  `connect` asks mDNS for the phone's current wireless-debugging address and
  connects to it, or connects to the IP:port given (shown on the phone under
  Wireless debugging, and different every time it is switched on).

.EXAMPLE
  ./scripts/android.ps1 install
  ./scripts/android.ps1 launch
  ./scripts/android.ps1 devices
  ./scripts/android.ps1 connect
  ./scripts/android.ps1 connect 192.168.1.20:41234
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('install', 'launch', 'devices', 'connect')]
  [string] $Action,

  # For `connect`: the phone's IP:port. Empty to find it through mDNS.
  [string] $Address = ''
)

$ErrorActionPreference = 'Stop'

$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$adb = Join-Path $sdk 'platform-tools\adb.exe'
if (-not (Test-Path $adb)) { throw "adb not found at $adb. Is ANDROID_HOME set?" }

$appId = 'com.jpmmaia.chord_composer'
$apk = Join-Path $PSScriptRoot '..\src-tauri\gen\android\app\build\outputs\apk\universal\debug\app-universal-debug.apk'

function Get-OnlineDevice {
  # Lines look like: "<serial>   device product:... model:Pixel_6 ...".
  # Only state `device` is usable; `offline` and `unauthorized` are not.
  $online = & $adb devices -l |
    Select-Object -Skip 1 |
    Where-Object { $_ -match '^(\S+)\s+device\b' } |
    ForEach-Object {
      [pscustomobject]@{
        Serial = ($_ -split '\s+')[0]
        Model  = if ($_ -match 'model:(\S+)') { $Matches[1] } else { '?' }
      }
    }

  if (-not $online) {
    throw 'No Android device is online. Check that Wireless debugging is on and the phone is on the same Wi-Fi, then run "Android: List devices".'
  }

  # One phone can be online twice: once under its mDNS name and once as an
  # IP:port someone `adb connect`ed to. Group by the phone's own serial (not
  # `adb get-serialno`, which only echoes the transport name) and keep the
  # mDNS name, which survives the port changing.
  $online = @($online) |
    ForEach-Object { $_ | Add-Member -PassThru Hardware ((& $adb -s $_.Serial shell getprop ro.serialno) -join '').Trim() } |
    Group-Object Hardware |
    ForEach-Object { $_.Group | Sort-Object { $_.Serial -notmatch '_adb-tls-connect' } | Select-Object -First 1 }
  if (@($online).Count -gt 1) {
    $names = ($online | ForEach-Object { "$($_.Serial) ($($_.Model))" }) -join ', '
    throw "More than one device is online: $names. Disconnect the extra ones, or set ANDROID_SERIAL to choose one."
  }
  return @($online)[0]
}

switch ($Action) {
  'devices' {
    & $adb devices -l
  }
  'connect' {
    $addresses = if ($Address.Trim()) {
      @($Address.Trim())
    } else {
      # Lines look like: "adb-<serial>-<id>\t_adb-tls-connect._tcp\t192.168.1.20:41234".
      # Only paired phones advertise `_adb-tls-connect`; `_adb-tls-pairing` is the
      # pairing screen, which needs a code and is the pair task's job.
      @(& $adb mdns services |
        Where-Object { $_ -match '_adb-tls-connect\._tcp\s+(\S+:\d+)' } |
        ForEach-Object { $Matches[1] } |
        Select-Object -Unique)
    }
    if (-not $addresses) {
      throw 'No paired phone found on the network. On the phone, check that Wireless debugging is on and it is on the same Wi-Fi, or run this again with the IP:port shown under Wireless debugging.'
    }
    foreach ($target in $addresses) {
      Write-Host "Connecting to $target"
      $out = (& $adb connect $target) -join "`n"
      Write-Host $out
      # adb exits 0 even when it fails to connect; the message is the only signal.
      if ($out -notmatch 'connected to') { throw "Could not connect to $target. Is it still the address shown under Wireless debugging?" }
    }
    $device = Get-OnlineDevice
    Write-Host "Online: $($device.Serial) $($device.Model)"
  }
  'install' {
    if (-not (Test-Path $apk)) { throw "No APK at $apk. Run the build task first." }
    $device = if ($env:ANDROID_SERIAL) { [pscustomobject]@{ Serial = $env:ANDROID_SERIAL; Model = '' } } else { Get-OnlineDevice }
    Write-Host "Installing on $($device.Serial) $($device.Model)"
    # -r keeps the app's data (projects, autosave) across reinstalls.
    & $adb -s $device.Serial install -r $apk
    if ($LASTEXITCODE -ne 0) { throw "adb install failed ($LASTEXITCODE)" }
  }
  'launch' {
    $device = if ($env:ANDROID_SERIAL) { [pscustomobject]@{ Serial = $env:ANDROID_SERIAL; Model = '' } } else { Get-OnlineDevice }
    & $adb -s $device.Serial shell am start -n "$appId/.MainActivity"
    if ($LASTEXITCODE -ne 0) { throw "adb launch failed ($LASTEXITCODE)" }
  }
}
