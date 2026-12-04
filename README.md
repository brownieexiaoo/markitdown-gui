English | [简体中文](README_ZH.md)

# MarkItDown Web GUI (Unofficial)

A local web workbench for converting documents, folders, webpages, and YouTube links into clean Markdown, powered by [microsoft/markitdown](https://github.com/microsoft/markitdown).

> [!NOTE]
> **Attribution & Disclaimer**
> This project is built on Microsoft's open-source [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT License), which provides the underlying conversion engine. This repository is an **independent, unofficial community web interface** and has no affiliation with, sponsorship from, or endorsement by Microsoft Corporation.

## Screenshots

### Main Workbench & Rendered Preview

Multi-format task queue alongside rendered Markdown preview and editable source mode:

![Main workbench with multi-format queue and rendered preview](docs/screenshots/preview.png)

### Initial Drop Canvas

Clean starting workspace ready for drag-and-drop files, folders, or URLs:

![Initial drop canvas](docs/screenshots/empty.png)

## Features

- **Drag-and-drop files & folders**: Drop single files, multi-file batches, or entire directories while preserving original folder structure.
- **Webpage & YouTube URL conversion**: Paste `http://`, `https://`, or YouTube URLs to fetch and convert web content into Markdown.
- **Real-time SSE task queue**: Track conversion progress live over Server-Sent Events (SSE), cancel running conversions mid-file, retry failed jobs, or clear the queue.
- **Rendered Preview & editable Source**: Inspect output side-by-side in Rendered Preview (GFM tables, KaTeX math, syntax-highlighted code blocks) or switch to editable Markdown Source mode for quick tweaks.
- **Encoding override retry**: Re-run conversions with an explicit character encoding (`UTF-8`, `GB18030`, `GBK`, `Big5`, or `Shift-JIS`) when automatic detection produces garbled text.
- **Data URI control**: Optional `keep_data_uris` toggle to preserve or omit inline base64 data URIs.
- **Flexible export**: One-click copy to clipboard, single `.md` file download, and folder-preserving ZIP batch export.

## Quick Start

### Option 1: One-Click Local Launcher

**Requirements**: Python `3.10`–`3.14` and Node.js `>= 20`.

- **macOS**: Double-click `start.command` in Finder.
  *(If macOS reports missing execute permission on first run, run `chmod +x start.command` once in Terminal.)*
- **Windows**: Double-click `start.bat`.
- **Linux / macOS CLI**:

  ```bash
  ./start.sh
  ```

On the first run, the launcher automatically creates a local `.venv`, installs Python dependencies, and builds `frontend/dist` if it does not exist yet. It then starts the local server on `http://127.0.0.1:8765` (automatically incrementing the port if busy) and opens the UI in your default browser.

To use a specific Python interpreter, set the `MARKITDOWN_PYTHON` environment variable before launching:

```bash
MARKITDOWN_PYTHON=/path/to/python3 ./start.sh
```

### Option 2: Docker (No Local Python or Node Required)

```bash
docker compose up --build
```

Once the container is running, open [http://127.0.0.1:8765](http://127.0.0.1:8765) in your browser.

### Option 3: Manual & Development Mode

1. **Install backend dependencies**:

   ```bash
   pip install -e .
   # or: pip install -r requirements.txt
   ```

2. **Start the backend server** (binds `127.0.0.1:8765` by default):

   ```bash
   python -m backend.app
   # or use the installed CLI entry point and auto-open the browser:
   markitdown-gui --open
   ```

3. **Start the frontend dev server** (listens on `http://localhost:5173` and proxies `/api` to the backend):

   ```bash
   cd frontend
   pnpm install
   pnpm dev
   ```

   *(Prefer `npm`? Run `npm install && npm run dev` instead.)*

To build static frontend assets so the backend can serve the UI directly without Vite:

```bash
cd frontend
pnpm build
# or: npm run build
```

## Supported Formats & Limitations

MarkItDown's built-in converters support:

- **Office documents**: PDF (`.pdf`), Word (`.docx`), PowerPoint (`.pptx`), Excel (`.xlsx`, `.xls`)
- **Web & e-books**: HTML (`.html`, `.htm`), EPUB (`.epub`), HTTP/HTTPS webpages, YouTube URLs
- **Text & structured data**: CSV, JSON, XML, TXT
- **Archives & email**: ZIP (recursively extracts supported files inside the archive), Outlook messages (`.msg`)

**Limitations**:

- **No OCR**: This tool wraps `markitdown`'s built-in converters without OCR. Scanned image-only PDFs and plain images will trigger an empty-output warning instead of extracting text.
- **External tools for media metadata/audio**: Audio transcription and EXIF extraction are not bundled; if you need those `markitdown` capabilities, install `ffmpeg` and/or `exiftool` separately on your system `PATH`.

## Privacy & Security

- **Local file processing**: Uploaded files are converted strictly on your local machine, and temporary upload files are cleaned up when the server exits.
- **Local URL fetching**: Webpage and YouTube conversions issue outbound HTTP requests directly from your machine.
- **Localhost binding by default**: The server binds to `127.0.0.1` by default.

> [!WARNING]
> Do **not** expose this server to untrusted networks with `--host 0.0.0.0` unless you place it behind your own authentication and network restrictions. The `/api/convert/url` endpoint performs outbound HTTP requests without authentication.

## Credits & License

- Built on [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT License). Thanks to Microsoft and the MarkItDown contributors for the core conversion engine.
- Released under the [MIT License](LICENSE) — Copyright (c) 2026 [brownieexiaoo](https://github.com/brownieexiaoo).
- Third-party license notices are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
