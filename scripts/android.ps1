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
  found again by adb's mDNS discovery on its own; no `adb connect` is needed.

.EXAMPLE
  ./scripts/android.ps1 install
  ./scripts/android.ps1 launch
  ./scripts/android.ps1 devices
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('install', 'launch', 'devices')]
  [string] $Action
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
