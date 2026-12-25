param(
  [ValidateSet('suite', 'emu', 'compare', 'all', 'help')]
  [string]$Mode = 'suite',

  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ExtraArgs = @()
)

$ErrorActionPreference = 'Stop'

function Show-Usage {
  Write-Host @"
Usage: .\emu-tests\run-tests.ps1 [-Mode <suite|emu|compare|all|help>] [extra args...]

Modes:
  suite    Run Vitest suites in emu-tests\ (realRomSmoke + emuSmoke) [default]
  emu      Run headless Snes9x smoke test directly (emu_runner.py)
  compare  Run JP vs. EN side-by-side Snes9x comparison (emu_compare.py)
  all      Run both 'suite' and 'compare'
  help     Show this help message

Requirements for Snes9x tests on Windows:
  - Python 3 (py -3 or python on PATH)
  - Snes9x libretro core at emu-tests\libretro\snes9x_libretro.dll
"@
}

function Find-Python {
  if ($env:PYTHON) {
    return @{ Cmd = $env:PYTHON; Prefix = @() }
  }
  if (Get-Command py -ErrorAction SilentlyContinue) {
    try {
      & py -3 --version *> $null
      if ($LASTEXITCODE -eq 0) {
        return @{ Cmd = 'py'; Prefix = @('-3') }
      }
    } catch {}
  }
  foreach ($candidate in @('python', 'python3')) {
    if (Get-Command $candidate -ErrorAction SilentlyContinue) {
      return @{ Cmd = $candidate; Prefix = @() }
    }
  }
  throw 'Python 3 not found on PATH. Install Python 3 or set the PYTHON environment variable.'
}

if ($Mode -eq 'help') {
  Show-Usage
  exit 0
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
Push-Location $RepoRoot
try {
  switch ($Mode) {
    'suite' {
      Write-Host '==> Running emu-tests Vitest suite...'
      & npx vitest run --config emu-tests/vitest.config.mts @ExtraArgs
      exit $LASTEXITCODE
    }
    'emu' {
      $py = Find-Python
      Write-Host '==> Running headless Snes9x smoke test...'
      & $py.Cmd @($py.Prefix + @('emu-tests/emu_runner.py') + $ExtraArgs)
      exit $LASTEXITCODE
    }
    'compare' {
      $py = Find-Python
      Write-Host '==> Running JP vs. EN Snes9x comparison...'
      & $py.Cmd @($py.Prefix + @('emu-tests/emu_compare.py') + $ExtraArgs)
      exit $LASTEXITCODE
    }
    'all' {
      $py = Find-Python
      Write-Host '==> Running emu-tests Vitest suite...'
      & npx vitest run --config emu-tests/vitest.config.mts
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

      Write-Host '==> Running JP vs. EN Snes9x comparison...'
      & $py.Cmd @($py.Prefix + @('emu-tests/emu_compare.py') + $ExtraArgs)
      exit $LASTEXITCODE
    }
  }
} finally {
  Pop-Location
}
