@echo off
setlocal

cd /d "%~dp0"
set "PYTHON_BIN="

if defined MARKITDOWN_PYTHON (
  if exist "%MARKITDOWN_PYTHON%" (
    set "PYTHON_BIN=%MARKITDOWN_PYTHON%"
  )
)

if not defined PYTHON_BIN (
  if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -c "import markitdown, fastapi, uvicorn, multipart" >nul 2>&1
    if not errorlevel 1 (
      set "PYTHON_BIN=%~dp0.venv\Scripts\python.exe"
    )
  )
)

if not defined PYTHON_BIN (
  where python >nul 2>&1
  if not errorlevel 1 (
    python -c "import markitdown, fastapi, uvicorn, multipart" >nul 2>&1
    if not errorlevel 1 (
      set "PYTHON_BIN=python"
    )
  )
)

if not defined PYTHON_BIN (
  echo No Python environment with required dependencies found. Bootstrapping .venv...
  where uv >nul 2>&1
  if not errorlevel 1 (
    echo Creating .venv and installing dependencies with uv...
    uv venv .venv || exit /b 1
    uv pip install --python .venv\Scripts\python.exe -e . || exit /b 1
  ) else (
    where python >nul 2>&1
    if errorlevel 1 (
      echo Error: Python 3.10+ ^(or uv^) is required to run MarkItDown GUI.
      exit /b 1
    )
    echo Creating .venv and installing dependencies with python...
    python -m venv .venv || exit /b 1
    ".venv\Scripts\pip.exe" install -e . || exit /b 1
  )
  set "PYTHON_BIN=%~dp0.venv\Scripts\python.exe"
)

if not exist "frontend\dist\index.html" (
  echo Frontend build not found ^(frontend\dist\index.html^). Building frontend...
  where pnpm >nul 2>&1
  if not errorlevel 1 (
    pushd frontend
    call pnpm install --frozen-lockfile && call pnpm build
    if errorlevel 1 (
      popd
      exit /b 1
    )
    popd
  ) else (
    where npm >nul 2>&1
    if not errorlevel 1 (
      pushd frontend
      call npm install && call npm run build
      if errorlevel 1 (
        popd
        exit /b 1
      )
      popd
    ) else (
      echo Error: Frontend is not built and neither pnpm nor npm was found.
      echo Please install Node.js ^>= 20, then run: cd frontend ^&^& npm install ^&^& npm run build
      exit /b 1
    )
  )
)

echo Starting MarkItDown GUI...
echo Python: %PYTHON_BIN%
echo Opening browser automatically. Press Ctrl+C to stop.

"%PYTHON_BIN%" -m backend.app --open %*
