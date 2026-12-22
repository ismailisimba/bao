# scripts/build-android.ps1 - Build offline Capacitor mobile bundle, sync Android, and compile APK & signed Play Store AAB.
param(
    [ValidateSet("debug", "release", "both")]
    [string]$Mode = "both",
    [string]$ApiBase = "https://bao.mnembo.com"
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

# Auto-detect Android Studio JBR and Android SDK on Windows
if (-not $env:JAVA_HOME) {
    $jbr = "C:\Program Files\Android\Android Studio\jbr"
    if (Test-Path "$jbr\bin\java.exe") { $env:JAVA_HOME = $jbr }
}
if (-not $env:ANDROID_HOME) {
    $sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    if (Test-Path $sdk) {
        $env:ANDROID_HOME = $sdk
        $env:ANDROID_SDK_ROOT = $sdk
    }
}
if ($env:JAVA_HOME) { $env:PATH = "$env:JAVA_HOME\bin;$env:PATH" }

Write-Host "Using JAVA_HOME=$env:JAVA_HOME" -ForegroundColor Gray
Write-Host "Using ANDROID_HOME=$env:ANDROID_HOME" -ForegroundColor Gray

$env:BAO_MOBILE_API_BASE = $ApiBase
Write-Host "1. Building offline mobile web bundle (apiBase=$ApiBase)..." -ForegroundColor Cyan
npm run build:mobile
if ($LASTEXITCODE -ne 0) { throw "build:mobile failed ($LASTEXITCODE)" }

Write-Host "2. Syncing Capacitor Android project..." -ForegroundColor Cyan
npx.cmd cap sync android
if ($LASTEXITCODE -ne 0) { throw "cap sync android failed ($LASTEXITCODE)" }

Set-Location (Join-Path $Root "android")

if ($Mode -eq "debug" -or $Mode -eq "both") {
    Write-Host "3. Building Debug APK..." -ForegroundColor Cyan
    .\gradlew.bat assembleDebug
    if ($LASTEXITCODE -ne 0) { throw "assembleDebug failed ($LASTEXITCODE)" }
}

if ($Mode -eq "release" -or $Mode -eq "both") {
    if (-not (Test-Path "keystore.properties")) {
        Write-Warning "android/keystore.properties not found - release bundle will be UNSIGNED."
    }
    Write-Host "4. Building Release Android App Bundle (.aab) for Google Play..." -ForegroundColor Cyan
    .\gradlew.bat bundleRelease
    if ($LASTEXITCODE -ne 0) { throw "bundleRelease failed ($LASTEXITCODE)" }
}

Write-Host ""
Write-Host "Build outputs:" -ForegroundColor Green
$apk = Join-Path $Root "android\app\build\outputs\apk\debug\app-debug.apk"
$aab = Join-Path $Root "android\app\build\outputs\bundle\release\app-release.aab"
if (Test-Path $apk) {
    $apkMb = [math]::Round((Get-Item $apk).Length / 1MB, 2)
    Write-Host "  Debug APK:   $apk ($apkMb MB)"
}
if (Test-Path $aab) {
    $aabMb = [math]::Round((Get-Item $aab).Length / 1MB, 2)
    Write-Host "  Release AAB: $aab ($aabMb MB)"
}
