#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

has_deps() {
  "$1" -c "import markitdown, fastapi, uvicorn, multipart" >/dev/null 2>&1
}

PYTHON_BIN=""

if [[ -n "${MARKITDOWN_PYTHON:-}" && -x "${MARKITDOWN_PYTHON}" ]]; then
  PYTHON_BIN="$MARKITDOWN_PYTHON"
elif [[ -x "$SCRIPT_DIR/.venv/bin/python" ]] && has_deps "$SCRIPT_DIR/.venv/bin/python"; then
  PYTHON_BIN="$SCRIPT_DIR/.venv/bin/python"
elif [[ -n "${VIRTUAL_ENV:-}" && -x "$VIRTUAL_ENV/bin/python" ]] && has_deps "$VIRTUAL_ENV/bin/python"; then
  PYTHON_BIN="$VIRTUAL_ENV/bin/python"
elif [[ -n "${CONDA_PREFIX:-}" && -x "$CONDA_PREFIX/bin/python" ]] && has_deps "$CONDA_PREFIX/bin/python"; then
  PYTHON_BIN="$CONDA_PREFIX/bin/python"
fi

if [[ -z "$PYTHON_BIN" ]] && command -v conda >/dev/null 2>&1; then
  CONDA_BASE="$(conda info --base 2>/dev/null || true)"
  if [[ -n "$CONDA_BASE" && -x "$CONDA_BASE/envs/markitdown/bin/python" ]] && has_deps "$CONDA_BASE/envs/markitdown/bin/python"; then
    PYTHON_BIN="$CONDA_BASE/envs/markitdown/bin/python"
  fi
fi

if [[ -z "$PYTHON_BIN" ]] && command -v python3 >/dev/null 2>&1 && has_deps python3; then
  PYTHON_BIN="$(command -v python3)"
fi

if [[ -z "$PYTHON_BIN" ]]; then
  echo "No Python environment with required dependencies found. Bootstrapping .venv..."
  if command -v uv >/dev/null 2>&1; then
    echo "Creating .venv and installing dependencies with uv..."
    uv venv .venv
    uv pip install --python .venv/bin/python -e .
  elif command -v python3 >/dev/null 2>&1; then
    echo "Creating .venv and installing dependencies with python3..."
    python3 -m venv .venv
    .venv/bin/pip install -e .
  else
    echo "Error: Python 3.10+ (or uv) is required to run MarkItDown GUI." >&2
    exit 1
  fi
  PYTHON_BIN="$SCRIPT_DIR/.venv/bin/python"
fi

if [[ ! -f "$SCRIPT_DIR/frontend/dist/index.html" ]]; then
  echo "Frontend build not found (frontend/dist/index.html). Building frontend..."
  if command -v pnpm >/dev/null 2>&1; then
    (cd "$SCRIPT_DIR/frontend" && pnpm install --frozen-lockfile && pnpm build)
  elif command -v npm >/dev/null 2>&1; then
    (cd "$SCRIPT_DIR/frontend" && npm install && npm run build)
  else
    echo "Error: Frontend is not built and neither pnpm nor npm was found." >&2
    echo "Please install Node.js >= 20, then run: cd frontend && npm install && npm run build" >&2
    exit 1
  fi
fi

echo "Starting MarkItDown GUI..."
echo "Python: $PYTHON_BIN"
echo "Opening browser automatically. Press Ctrl+C to stop."

exec "$PYTHON_BIN" -m backend.app --open "$@"
