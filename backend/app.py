from __future__ import annotations

import argparse
import asyncio
import importlib.metadata
import json
import platform
import socket
import threading
import webbrowser
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional
from urllib.parse import quote

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.converter import ConversionManager, make_markdown_filename
from backend.models import (
    ConvertUrlRequest,
    ExportZipRequest,
    HealthResponse,
    JobDetail,
    RetryJobRequest,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

manager = ConversionManager(max_workers=2)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        manager.shutdown()


app = FastAPI(title="MarkItDown GUI", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_markitdown_version() -> str:
    try:
        return importlib.metadata.version("markitdown")
    except importlib.metadata.PackageNotFoundError:
        return "unknown"


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        markitdown_version=_get_markitdown_version(),
        python_version=platform.python_version(),
    )


@app.post("/api/convert/files")
async def convert_files(
    files: List[UploadFile] = File(...),
    relative_paths: Optional[str] = Form(None),
    keep_data_uris: bool = Form(False),
    charset: Optional[str] = Form(None),
) -> Dict[str, Any]:
    parsed_rel_paths: Optional[List[Optional[str]]] = None
    if relative_paths:
        try:
            raw = json.loads(relative_paths)
            if not isinstance(raw, list):
                raise ValueError("relative_paths must be a JSON list")
            parsed_rel_paths = [str(p) if p is not None else None for p in raw]
        except (json.JSONDecodeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=f"无效的 relative_paths 参数: {exc}") from exc

    jobs = []
    for idx, upload in enumerate(files):
        content = await upload.read()
        rel_path = (
            parsed_rel_paths[idx]
            if parsed_rel_paths is not None and idx < len(parsed_rel_paths)
            else None
        )
        summary = manager.enqueue_file(
            filename=upload.filename or f"file_{idx + 1}",
            content_bytes=content,
            relative_path=rel_path,
            keep_data_uris=keep_data_uris,
            charset=charset,
        )
        jobs.append(summary)

    return {"jobs": jobs}


@app.post("/api/convert/url")
async def convert_url(req: ConvertUrlRequest) -> Dict[str, Any]:
    url = req.url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=400, detail="URL 必须以 http:// 或 https:// 开头")
    summary = manager.enqueue_url(url=url, keep_data_uris=req.keep_data_uris)
    return {"job": summary}


@app.get("/api/jobs")
async def list_jobs() -> Dict[str, Any]:
    return {"jobs": manager.list_jobs()}


@app.get("/api/jobs/{job_id}", response_model=JobDetail)
async def get_job(job_id: str) -> JobDetail:
    detail = manager.get_job(job_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return detail


@app.post("/api/jobs/{job_id}/cancel")
async def cancel_job(job_id: str) -> Dict[str, Any]:
    try:
        summary = manager.cancel_job(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在") from exc
    return {"job": summary}


@app.post("/api/jobs/{job_id}/retry")
async def retry_job(
    job_id: str,
    req: Optional[RetryJobRequest] = Body(default=None),
) -> Dict[str, Any]:
    try:
        summary = manager.retry_job(
            job_id=job_id,
            keep_data_uris=req.keep_data_uris if req is not None else None,
            charset=req.charset if req is not None else None,
            update_charset=req is not None and "charset" in req.model_fields_set,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"job": summary}


@app.delete("/api/jobs/{job_id}")
async def delete_job(job_id: str) -> Dict[str, bool]:
    try:
        manager.delete_job(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在") from exc
    return {"deleted": True}


@app.delete("/api/jobs")
async def clear_jobs(all: bool = Query(False)) -> Dict[str, int]:
    cleared = manager.clear_jobs(clear_all=all)
    return {"cleared": cleared}


@app.get("/api/jobs/{job_id}/download")
async def download_job(job_id: str) -> Response:
    detail = manager.get_job(job_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    if detail.status != "done":
        raise HTTPException(status_code=400, detail="任务尚未完成，无法下载")

    md_filename = make_markdown_filename(detail.name, detail.source_type, detail.title)
    ascii_fallback = md_filename.encode("ascii", "ignore").decode("ascii").strip() or "document.md"
    if not ascii_fallback.lower().endswith(".md"):
        ascii_fallback = f"{ascii_fallback}.md"
    encoded_utf8 = quote(md_filename, safe="")
    content_disposition = (
        f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded_utf8}'
    )

    return Response(
        content=detail.markdown.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": content_disposition},
    )


@app.post("/api/export/zip")
async def export_zip(req: Optional[ExportZipRequest] = Body(default=None)) -> Response:
    try:
        zip_bytes = manager.build_zip(req.job_ids if req is not None else None)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="markitdown-export.zip"'},
    )


@app.get("/api/events")
async def events() -> StreamingResponse:
    subscriber = manager.subscribe()
    _loop, queue_obj = subscriber

    async def event_stream() -> AsyncIterator[str]:
        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue_obj.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        except asyncio.CancelledError:
            raise
        finally:
            manager.unsubscribe(subscriber)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# Static frontend serving
_INDEX_HTML = FRONTEND_DIST / "index.html"
_ASSETS_DIR = FRONTEND_DIST / "assets"

if _ASSETS_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="assets")

_UNBUILT_HTML = """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MarkItDown GUI</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 640px; margin: 4rem auto; padding: 0 1.5rem; color: #1c1917; line-height: 1.6; }
    code { background: #f5f5f4; padding: 0.15rem 0.4rem; border-radius: 4px; }
    pre { background: #f5f5f4; padding: 1rem; border-radius: 6px; overflow-x: auto; }
  </style>
</head>
<body>
  <h1>MarkItDown GUI 后端已运行</h1>
  <p>尚未检测到前端构建产物 <code>frontend/dist/index.html</code>。</p>
  <p>请先构建前端：</p>
  <pre>cd frontend &amp;&amp; npm install &amp;&amp; npm run build</pre>
  <p>或启动前端开发服务器：<code>cd frontend &amp;&amp; npm run dev</code></p>
</body>
</html>
"""


@app.get("/", include_in_schema=False)
async def serve_root() -> Response:
    if _INDEX_HTML.is_file():
        return FileResponse(str(_INDEX_HTML))
    return HTMLResponse(_UNBUILT_HTML)


@app.get("/{full_path:path}", include_in_schema=False)
async def serve_spa_fallback(full_path: str) -> Response:
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not Found")

    if _INDEX_HTML.is_file():
        candidate = (FRONTEND_DIST / full_path).resolve()
        if (
            FRONTEND_DIST.resolve() in candidate.parents
            and candidate.is_file()
        ):
            return FileResponse(str(candidate))
        return FileResponse(str(_INDEX_HTML))

    return HTMLResponse(_UNBUILT_HTML)


def _find_available_port(host: str, start_port: int, max_offset: int = 20) -> int:
    for offset in range(max_offset + 1):
        port = start_port + offset
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"无法找到可用端口（已尝试 {start_port}..{start_port + max_offset}）")


def main() -> None:
    import uvicorn

    parser = argparse.ArgumentParser(description="MarkItDown GUI server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="Starting port (default: 8765)")
    parser.add_argument(
        "--open",
        action="store_true",
        help="Automatically open the UI in the default browser",
    )
    args = parser.parse_args()

    port = _find_available_port(args.host, args.port, max_offset=20)
    url = f"http://{args.host}:{port}"

    if args.open:
        timer = threading.Timer(0.8, webbrowser.open, args=(url,))
        timer.daemon = True
        timer.start()

    uvicorn.run(app, host=args.host, port=port, log_level="info")


if __name__ == "__main__":
    main()
