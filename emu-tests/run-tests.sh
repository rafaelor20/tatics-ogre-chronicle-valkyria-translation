#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

usage() {
  cat <<'EOF'
Usage: ./emu-tests/run-tests.sh [mode] [extra args...]

Modes:
  suite     Run Vitest suites in emu-tests/ (realRomSmoke + emuSmoke) [default]
  emu       Run headless Snes9x smoke test directly (emu_runner.py)
  compare   Run JP vs. EN side-by-side Snes9x comparison (emu_compare.py)
  all       Run both 'suite' and 'compare'
  -h|--help Show this help message

Requirements for Snes9x tests:
  - Python 3 (python3 or python on PATH)
  - Snes9x libretro core at emu-tests/libretro/snes9x_libretro.so (Linux)
    or emu-tests/libretro/snes9x_libretro.dylib (macOS)
EOF
}

find_python() {
  if [[ -n "${PYTHON:-}" ]]; then
    echo "${PYTHON}"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    echo "python3"
    return 0
  fi
  if command -v python >/dev/null 2>&1; then
    echo "python"
    return 0
  fi
  echo "ERROR: Python 3 not found on PATH." >&2
  return 1
}

MODE="${1:-suite}"
if [[ $# -gt 0 ]]; then
  shift
fi

case "${MODE}" in
  -h|--help|help)
    usage
    exit 0
    ;;
  suite)
    echo "==> Running emu-tests Vitest suite..."
    npx vitest run --config emu-tests/vitest.config.mts "$@"
    ;;
  emu)
    PY_BIN="$(find_python)"
    echo "==> Running headless Snes9x smoke test..."
    "${PY_BIN}" emu-tests/emu_runner.py "$@"
    ;;
  compare)
    PY_BIN="$(find_python)"
    echo "==> Running JP vs. EN Snes9x comparison..."
    "${PY_BIN}" emu-tests/emu_compare.py "$@"
    ;;
  all)
    PY_BIN="$(find_python)"
    echo "==> Running emu-tests Vitest suite..."
    npx vitest run --config emu-tests/vitest.config.mts
    echo "==> Running JP vs. EN Snes9x comparison..."
    "${PY_BIN}" emu-tests/emu_compare.py "$@"
    ;;
  *)
    echo "ERROR: Unknown mode '${MODE}'." >&2
    usage >&2
    exit 2
    ;;
esac
