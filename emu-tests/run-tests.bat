@echo off
setlocal enabledelayedexpansion

set "SCRIPT_DIR=%~dp0"
pushd "%SCRIPT_DIR%.." >nul || exit /b 1

set "MODE=%~1"
if "%MODE%"=="" set "MODE=suite"

if /i "%MODE%"=="-h" goto :usage
if /i "%MODE%"=="--help" goto :usage
if /i "%MODE%"=="help" goto :usage

set "EXTRA_ARGS="
if not "%~1"=="" shift
:collect_args
if "%~1"=="" goto :args_done
set "EXTRA_ARGS=!EXTRA_ARGS! %1"
shift
goto :collect_args
:args_done

if /i "%MODE%"=="suite" (
  echo ==^> Running emu-tests Vitest suite...
  call npx vitest run --config emu-tests/vitest.config.mts !EXTRA_ARGS!
  set "EXIT_CODE=!ERRORLEVEL!"
  goto :done
)

call :find_python
if errorlevel 1 (
  set "EXIT_CODE=1"
  goto :done
)

if /i "%MODE%"=="emu" (
  echo ==^> Running headless Snes9x smoke test...
  !PY_CMD! emu-tests\emu_runner.py !EXTRA_ARGS!
  set "EXIT_CODE=!ERRORLEVEL!"
  goto :done
)

if /i "%MODE%"=="compare" (
  echo ==^> Running JP vs. EN Snes9x comparison...
  !PY_CMD! emu-tests\emu_compare.py !EXTRA_ARGS!
  set "EXIT_CODE=!ERRORLEVEL!"
  goto :done
)

if /i "%MODE%"=="all" (
  echo ==^> Running emu-tests Vitest suite...
  call npx vitest run --config emu-tests/vitest.config.mts
  if errorlevel 1 (
    set "EXIT_CODE=!ERRORLEVEL!"
    goto :done
  )
  echo ==^> Running JP vs. EN Snes9x comparison...
  !PY_CMD! emu-tests\emu_compare.py !EXTRA_ARGS!
  set "EXIT_CODE=!ERRORLEVEL!"
  goto :done
)

echo ERROR: Unknown mode "%MODE%".
call :usage
set "EXIT_CODE=2"
goto :done

:find_python
if defined PYTHON (
  set "PY_CMD=%PYTHON%"
  exit /b 0
)
where py >nul 2>nul
if not errorlevel 1 (
  py -3 --version >nul 2>nul
  if not errorlevel 1 (
    set "PY_CMD=py -3"
    exit /b 0
  )
)
where python >nul 2>nul
if not errorlevel 1 (
  set "PY_CMD=python"
  exit /b 0
)
where python3 >nul 2>nul
if not errorlevel 1 (
  set "PY_CMD=python3"
  exit /b 0
)
echo ERROR: Python 3 not found on PATH. Install Python 3 or set PYTHON env var.
exit /b 1

:usage
echo Usage: emu-tests\run-tests.bat [mode] [extra args...]
echo.
echo Modes:
echo   suite     Run Vitest suites in emu-tests\ (realRomSmoke + emuSmoke) [default]
echo   emu       Run headless Snes9x smoke test directly (emu_runner.py)
echo   compare   Run JP vs. EN side-by-side Snes9x comparison (emu_compare.py)
echo   all       Run both 'suite' and 'compare'
echo   --help    Show this help message
echo.
echo Requirements for Snes9x tests on Windows:
echo   - Python 3 (py -3 or python on PATH)
echo   - Snes9x libretro core at emu-tests\libretro\snes9x_libretro.dll
set "EXIT_CODE=0"
goto :done

:done
popd >nul
exit /b %EXIT_CODE%
