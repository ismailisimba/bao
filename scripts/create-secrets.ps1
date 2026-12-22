#!/usr/bin/env pwsh
# scripts/create-secrets.ps1 - Provision Secret Manager entries for Bao Game in GCP project ismizo.
param(
    [string]$Project = "ismizo",
    [string]$Account = "nerdyjinnyas@gmail.com"
)

$ErrorActionPreference = "Stop"

$secrets = @(
    "BAO_MONGO_URI",
    "BAO_JWT_SECRET",
    "BAO_GOOGLE_CLIENT_ID"
)

Write-Host "Ensuring Secret Manager entries exist in project '$Project'..." -ForegroundColor Cyan
foreach ($sec in $secrets) {
    $null = gcloud secrets describe $sec --project $Project --account $Account 2>$null
    if ($LASTEXITCODE -ne 0) {
        gcloud secrets create $sec --replication-policy="automatic" --project $Project --account $Account
        Write-Host "  Created empty secret: $sec" -ForegroundColor Yellow
    } else {
        Write-Host "  Exists: $sec" -ForegroundColor Gray
    }
}

Write-Host ""
Write-Host "Populate each secret version with:" -ForegroundColor Green
Write-Host "  Write-Output '<value>' | gcloud secrets versions add BAO_MONGO_URI --data-file=- --project $Project --account $Account"
Write-Host "  Write-Output '<value>' | gcloud secrets versions add BAO_JWT_SECRET --data-file=- --project $Project --account $Account"
Write-Host "  Write-Output '<value>' | gcloud secrets versions add BAO_GOOGLE_CLIENT_ID --data-file=- --project $Project --account $Account"
