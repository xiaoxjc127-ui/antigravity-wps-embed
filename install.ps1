<#
.SYNOPSIS
  Install or update the wps-embed plugin for Google Antigravity on Windows.
.DESCRIPTION
  Copies the self-contained plugin files into %USERPROFILE%\.gemini\config\plugins\wps-embed
  (or a custom -TargetDir). Guards against in-place self-deletion, validates required files
  before writing, and overwrites directories in-place so held folder handles do not leave a
  half-installed plugin.
#>
param(
  [string]$TargetDir = ''
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
if ([string]::IsNullOrWhiteSpace($TargetDir)) {
  $TargetDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\wps-embed'
}

$NormSrc = [System.IO.Path]::GetFullPath($RepoRoot).TrimEnd('\', '/')
$NormDst = [System.IO.Path]::GetFullPath($TargetDir).TrimEnd('\', '/')

if ($NormSrc -ieq $NormDst) {
  throw "Refusing in-place install: source and target resolve to the same directory ($NormDst). Extract or clone into a separate folder before running install.ps1."
}

$DistServer = Join-Path $NormSrc 'dist\server.mjs'
$DistHtml = Join-Path $NormSrc 'dist\app.html'

if (-not (Test-Path -LiteralPath $DistServer -PathType Leaf) -or -not (Test-Path -LiteralPath $DistHtml -PathType Leaf)) {
  Write-Host '[wps-embed] Building dist/ artifacts...' -ForegroundColor Cyan
  Push-Location -LiteralPath $NormSrc
  try {
    if (-not (Test-Path -LiteralPath (Join-Path $NormSrc 'node_modules') -PathType Container)) {
      npm install
      if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
  } finally {
    Pop-Location
  }
}

# Pre-flight validation: verify all required runtime manifests/artifacts BEFORE touching TargetDir
$RequiredFiles = @(
  'plugin.json',
  'mcp_config.json',
  'dist\server.mjs',
  'dist\app.html',
  'server\win_embed.py'
)
foreach ($rel in $RequiredFiles) {
  $checkPath = Join-Path $NormSrc $rel
  if (-not (Test-Path -LiteralPath $checkPath -PathType Leaf)) {
    throw "Required plugin file is missing from source package: $rel"
  }
}

function Copy-TreeInPlace {
  param(
    [string]$SourceDir,
    [string]$DestDir
  )
  [System.IO.Directory]::CreateDirectory($DestDir) | Out-Null
  $srcPrefix = $SourceDir.TrimEnd('\', '/') + '\'
  $expectedFiles = @{}

  foreach ($dir in Get-ChildItem -LiteralPath $SourceDir -Directory -Recurse -Force) {
    $relDir = $dir.FullName.Substring($srcPrefix.Length)
    [System.IO.Directory]::CreateDirectory((Join-Path $DestDir $relDir)) | Out-Null
  }

  foreach ($file in Get-ChildItem -LiteralPath $SourceDir -File -Recurse -Force) {
    $relFile = $file.FullName.Substring($srcPrefix.Length)
    $expectedFiles[$relFile.ToLowerInvariant()] = $true
    $dstFile = Join-Path $DestDir $relFile
    [System.IO.Directory]::CreateDirectory((Split-Path -Parent $dstFile)) | Out-Null
    Copy-Item -LiteralPath $file.FullName -Destination $dstFile -Force
  }

  # Best-effort cleanup of stale files inside DestDir without deleting directory handles
  $dstPrefix = $DestDir.TrimEnd('\', '/') + '\'
  foreach ($existing in Get-ChildItem -LiteralPath $DestDir -File -Recurse -Force) {
    $relExisting = $existing.FullName.Substring($dstPrefix.Length).ToLowerInvariant()
    if (-not $expectedFiles.ContainsKey($relExisting)) {
      Remove-Item -LiteralPath $existing.FullName -Force -ErrorAction SilentlyContinue
    }
  }
}

Write-Host "[wps-embed] Installing to $NormDst ..." -ForegroundColor Cyan
[System.IO.Directory]::CreateDirectory($NormDst) | Out-Null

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
  $srcPath = Join-Path $NormSrc $item
  $dstPath = Join-Path $NormDst $item
  if (Test-Path -LiteralPath $srcPath -PathType Container) {
    Copy-TreeInPlace -SourceDir $srcPath -DestDir $dstPath
  } elseif (Test-Path -LiteralPath $srcPath -PathType Leaf) {
    Copy-Item -LiteralPath $srcPath -Destination $dstPath -Force
  }
}

Write-Host '[wps-embed] Done!' -ForegroundColor Green
Write-Host 'Next steps:'
Write-Host '  1. Open Antigravity -> Plugins / Customizations and enable "wps-embed" (restart Antigravity once if newly installed).'
Write-Host '  2. If another viewer plugin claims .docx/.xlsx/.pptx/.pdf, disable it or remove those extensions so chat links open directly in WPS.'
