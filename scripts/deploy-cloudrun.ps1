#!/usr/bin/env pwsh
# scripts/deploy-cloudrun.ps1 - Deploy Bao Game to Google Cloud Run (ismizo / europe-west4) for bao.mnembo.com.
# Prerequisites:
#   1. Run `npm run sync:vendor` locally so public/vendor/ is up to date.
#   2. Run `scripts/create-secrets.ps1` and populate BAO_MONGO_URI & BAO_JWT_SECRET (+ optional BAO_GOOGLE_CLIENT_ID).
param(
    [string]$Project = "ismizo",
    [string]$Region  = "europe-west4",
    [string]$Service = "bao-game",
    [string]$Domain  = "bao.mnembo.com",
    [string]$Account = "nerdyjinnyas@gmail.com",
    [string]$AndroidCertSha256 = ""
)

$ErrorActionPreference = "Continue"

Write-Host "Syncing offline vendor bundle before Cloud Run build..." -ForegroundColor Cyan
npm run sync:vendor
if ($LASTEXITCODE -ne 0) { throw "sync:vendor failed." }

$secretMappings = @(
    "MONGO_URI=BAO_MONGO_URI:latest"
    "JWT_SECRET=BAO_JWT_SECRET:latest"
)

# Attach optional Google Sign-In Client ID if secret has a version
$null = gcloud secrets versions access latest --secret="BAO_GOOGLE_CLIENT_ID" --project $Project --account $Account 2>$null
if ($LASTEXITCODE -eq 0) {
    $secretMappings += "GOOGLE_CLIENT_ID=BAO_GOOGLE_CLIENT_ID:latest"
}

$envYaml = @"
NODE_ENV: "production"
CLIENT_ORIGIN: "https://$Domain,https://ismizo-bao.hf.space"
ANDROID_APP_PACKAGE: "com.mnembo.bao"
ANDROID_CERT_SHA256: "$AndroidCertSha256"
"@

$tmpEnvFile = [System.IO.Path]::ChangeExtension([System.IO.Path]::GetTempFileName(), ".yaml")
[System.IO.File]::WriteAllText($tmpEnvFile, $envYaml, (New-Object System.Text.UTF8Encoding($false)))

try {
    gcloud run deploy $Service `
        --project $Project `
        --region $Region `
        --account $Account `
        --source . `
        --env-vars-file $tmpEnvFile `
        --set-secrets ($secretMappings -join ",") `
        --port 8080 `
        --memory 512Mi `
        --cpu 1 `
        --min-instances 0 `
        --max-instances 3 `
        --session-affinity `
        --timeout 3600 `
        --allow-unauthenticated `
        --quiet
} finally {
    if (Test-Path $tmpEnvFile) { Remove-Item $tmpEnvFile -Force }
}

if ($LASTEXITCODE -eq 0) {
    $url = gcloud run services describe $Service --project $Project --region $Region --account $Account --format "value(status.url)"
    Write-Host ""
    Write-Host "Deploy complete: $url" -ForegroundColor Green
    Write-Host "Map custom domain:" -ForegroundColor Cyan
    Write-Host "  gcloud beta run domain-mappings create --service $Service --domain $Domain --region $Region --project $Project --account $Account"
    Write-Host "GoDaddy DNS record:" -ForegroundColor Yellow
    Write-Host "  Type: CNAME | Name: bao | Value: ghs.googlehosted.com. | TTL: 600"
}
