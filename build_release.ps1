# MicaBattery One-Click Portable Release Builder (Windows x64)
# Produces:
#   release\MicaBattery-v1.0.0-win64\MicaBattery.exe
#   release\MicaBattery-v1.0.0-win64\apple_battery_collector.exe
#   release\MicaBattery-v1.0.0-win64.zip

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Version = "1.0.0"
$ReleaseDir = Join-Path $Root "release"
$BundleName = "MicaBattery-v$Version-win64"
$BundleDir = Join-Path $ReleaseDir $BundleName
$ZipPath = Join-Path $ReleaseDir "$BundleName.zip"
$VenvPy = Join-Path $Root "collector\.venv\Scripts\python.exe"
$PyInstaller = Join-Path $Root "collector\.venv\Scripts\pyinstaller.exe"

$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

Write-Host "==> [1/4] Stopping running MicaBattery instances (if any)..." -ForegroundColor Cyan
Get-Process -Name "MicaBattery" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-CimInstance Win32_Process -Filter "Name LIKE 'apple_battery_collector%' OR Name LIKE 'python%'" |
    Where-Object { $_.CommandLine -like "*apple_battery_collector*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Write-Host "==> [2/4] Building frontend & MicaBattery.exe (Tauri Release)..." -ForegroundColor Cyan
Push-Location -LiteralPath $Root
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }
Pop-Location

Push-Location -LiteralPath (Join-Path $Root "src-tauri")
& cargo build --release --features custom-protocol
if ($LASTEXITCODE -ne 0) { throw "Rust Release build failed" }
Pop-Location

Write-Host "==> [3/4] Packaging standalone apple_battery_collector.exe (PyInstaller)..." -ForegroundColor Cyan
if (-not (Test-Path -LiteralPath $PyInstaller)) {
    throw "PyInstaller not found at $PyInstaller. Run: collector\.venv\Scripts\pip.exe install pyinstaller"
}

$CollectorBuild = Join-Path $Root "collector\build"
$CollectorDist = Join-Path $Root "collector\dist"
if (Test-Path -LiteralPath $CollectorBuild) { Remove-Item -LiteralPath $CollectorBuild -Recurse -Force }
if (Test-Path -LiteralPath $CollectorDist) { Remove-Item -LiteralPath $CollectorDist -Recurse -Force }

Push-Location -LiteralPath (Join-Path $Root "collector")
& $PyInstaller `
    --noconfirm `
    --clean `
    --onefile `
    --console `
    --name "apple_battery_collector" `
    --collect-submodules pymobiledevice3 `
    --collect-data pymobiledevice3 `
    --collect-submodules bleak `
    --collect-all winrt.runtime `
    --collect-all winrt.windows.foundation `
    --collect-all winrt.windows.foundation.collections `
    --collect-all winrt.windows.storage.streams `
    --collect-all winrt.windows.devices.bluetooth `
    --collect-all winrt.windows.devices.bluetooth.advertisement `
    --collect-all winrt.windows.devices.bluetooth.genericattributeprofile `
    --collect-all winrt.windows.devices.enumeration `
    --collect-all winrt.windows.devices.radios `
    --hidden-import ifaddr `
    --exclude-module IPython `
    --exclude-module jedi `
    --exclude-module parso `
    --exclude-module av `
    --exclude-module PIL `
    --exclude-module fastapi `
    --exclude-module uvicorn `
    --exclude-module starlette `
    --exclude-module matplotlib_inline `
    --exclude-module tkinter `
    "apple_battery_collector.py"
if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed" }
Pop-Location

Write-Host "==> [4/4] Assembling portable folder & zip archive..." -ForegroundColor Cyan
if ([System.IO.Directory]::Exists($BundleDir)) { [System.IO.Directory]::Delete($BundleDir, $true) }
if ([System.IO.File]::Exists($ZipPath)) { [System.IO.File]::Delete($ZipPath) }
[System.IO.Directory]::CreateDirectory($BundleDir) | Out-Null

[System.IO.File]::Copy((Join-Path $Root "src-tauri\target\release\MicaBattery.exe"), (Join-Path $BundleDir "MicaBattery.exe"), $true)
[System.IO.File]::Copy((Join-Path $CollectorDist "apple_battery_collector.exe"), (Join-Path $BundleDir "apple_battery_collector.exe"), $true)
[System.IO.File]::Copy((Join-Path $Root "README.md"), (Join-Path $BundleDir "README.md"), $true)
[System.IO.File]::Copy((Join-Path $Root "LICENSE"), (Join-Path $BundleDir "LICENSE"), $true)

# Clean PyInstaller temporary build outputs
if ([System.IO.Directory]::Exists($CollectorBuild)) { [System.IO.Directory]::Delete($CollectorBuild, $true) }
if ([System.IO.Directory]::Exists($CollectorDist)) { [System.IO.Directory]::Delete($CollectorDist, $true) }
$specFile = Join-Path $Root "collector\apple_battery_collector.spec"
if ([System.IO.File]::Exists($specFile)) { [System.IO.File]::Delete($specFile) }

# Create zip using .NET Compression (handles paths containing brackets cleanly)
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($BundleDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)

$exeSize = [math]::Round((Get-Item -LiteralPath (Join-Path $BundleDir "MicaBattery.exe")).Length / 1MB, 2)
$colSize = [math]::Round((Get-Item -LiteralPath (Join-Path $BundleDir "apple_battery_collector.exe")).Length / 1MB, 2)
$zipSize = [math]::Round((Get-Item -LiteralPath $ZipPath).Length / 1MB, 2)

Write-Host ""
Write-Host "Build complete!" -ForegroundColor Green
Write-Host "  Portable folder : $BundleDir"
Write-Host "  MicaBattery.exe : $exeSize MB"
Write-Host "  Collector exe   : $colSize MB"
Write-Host "  Release zip     : $ZipPath ($zipSize MB)"
