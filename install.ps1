<#
.SYNOPSIS
  Install or update the wps-embed plugin for Google Antigravity on Windows.
.DESCRIPTION
  Copies the self-contained plugin files into %USERPROFILE%\.gemini\config\plugins\wps-embed.
  If dist/ artifacts are missing, automatically runs "npm install" and "npm run build".
#>
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\wps-embed'

$DistServer = Join-Path $RepoRoot 'dist\server.mjs'
$DistHtml = Join-Path $RepoRoot 'dist\app.html'

if (-not (Test-Path $DistServer) -or -not (Test-Path $DistHtml)) {
  Write-Host '[wps-embed] Building dist/ artifacts...' -ForegroundColor Cyan
  Push-Location $RepoRoot
  try {
    if (-not (Test-Path (Join-Path $RepoRoot 'node_modules'))) {
      npm install
      if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
  } finally {
    Pop-Location
  }
}

Write-Host "[wps-embed] Installing to $TargetDir ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$CopyItems = @(
  'plugin.json',
  'mcp_config.json',
  'assets',
  'dist',
  'server',
  'skills',
  'src',
  'scripts'
)

foreach ($item in $CopyItems) {
  $srcPath = Join-Path $RepoRoot $item
  if (Test-Path $srcPath) {
    $dstPath = Join-Path $TargetDir $item
    if (Test-Path $dstPath) {
      Remove-Item -Recurse -Force $dstPath
    }
    Copy-Item -Recurse -Force $srcPath $dstPath
  }
}

Write-Host '[wps-embed] Done!' -ForegroundColor Green
Write-Host 'Next steps:'
Write-Host '  1. Open Antigravity -> Plugins / Customizations and enable "wps-embed" (restart Antigravity once if newly installed).'
Write-Host '  2. If another viewer plugin claims .docx/.xlsx/.pptx/.pdf, disable it or remove those extensions so chat links open directly in WPS.'
