# TokenArmy installer for Windows (PowerShell 5.1+ or PowerShell 7).
#
#   irm https://raw.githubusercontent.com/margesh10/TokenArmy/main/install.ps1 | iex
#
# Installs the `tokenarmy` command (npm, Node 18+), then runs `tokenarmy setup`, which turns
# TokenArmy on for every coding agent it finds (Claude Code, GitHub Copilot, Devin) in every
# project. Safe to run again: it updates in place. Undo with `tokenarmy uninstall`.
$ErrorActionPreference = 'Stop'

function Fail($msg) { Write-Host "tokenarmy install: $msg" -ForegroundColor Red; exit 1 }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Fail "Node.js 18 or newer is needed and was not found.`n  Install it with:  winget install OpenJS.NodeJS.LTS`n  (or from https://nodejs.org), open a new terminal, then run this installer again."
}
$major = [int](node -p 'process.versions.node.split(".")[0]')
if ($major -lt 18) { Fail "Node.js $(node -v) is too old; TokenArmy needs 18 or newer (winget upgrade OpenJS.NodeJS.LTS)." }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail 'npm was not found next to Node.js. Reinstall Node.js, then run this again.' }

# From npm when it is published there, otherwise straight from GitHub (same code, no build step).
$src = $env:TOKENARMY_SOURCE
if (-not $src) {
  npm view tokenarmy version *> $null
  if ($LASTEXITCODE -eq 0) { $src = 'tokenarmy' } else { $src = 'github:margesh10/TokenArmy' }
}

Write-Host "Installing TokenArmy from $src ..."
npm install -g $src *> $null
if ($LASTEXITCODE -ne 0) { Fail "npm install failed. Run: npm install -g $src" }

$cli = Join-Path (npm root -g) 'tokenarmy\bin\tokenarmy.js'
if (-not (Test-Path $cli)) { Fail "installed, but $cli is missing. Run: npm install -g $src" }
Write-Host ''
node $cli setup @args
