from __future__ import annotations

import asyncio
import io
import multiprocessing
import queue
import re
import shutil
import tempfile
import threading
import time
import uuid
import zipfile
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from backend.models import JobDetail, JobStatus, JobSummary, SourceType

EMPTY_WARNING_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png"}
EMPTY_OUTPUT_WARNING = (
    "转换结果为空：可能是扫描版 PDF 或纯图片（markitdown 默认不包含 OCR 识别）"
)

_INVALID_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _worker_main(cmd_queue: Any, res_queue: Any) -> None:
    """Top-level picklable worker loop executed inside a spawned child process."""
    from markitdown import MarkItDown, StreamInfo

    md = MarkItDown(enable_builtins=True, enable_plugins=False)

    while True:
        try:
            cmd = cmd_queue.get()
        except (EOFError, KeyboardInterrupt):
            break

        if cmd is None:
            break

        job_id, source_type, target, filename, extension, keep_data_uris, charset = cmd
        try:
            if source_type == "file":
                stream_info = StreamInfo(
                    extension=extension or None,
                    filename=filename or None,
                    local_path=target,
                    charset=charset or None,
                )
                result = md.convert_local(
                    target,
                    stream_info=stream_info,
                    keep_data_uris=keep_data_uris,
                )
            elif source_type == "url":
                result = md.convert_uri(target, keep_data_uris=keep_data_uris)
            else:
                raise ValueError(f"Unsupported source_type: {source_type}")

            markdown = (
                getattr(result, "markdown", None)
                or getattr(result, "text_content", "")
                or ""
            )
            if source_type == "file" and target and filename:
                markdown = markdown.replace(target, filename)
            title = getattr(result, "title", None)
            res_queue.put((job_id, True, markdown, title, None))
        except Exception as exc:
            detail = str(exc).strip()
            readable_error = f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__
            res_queue.put((job_id, False, "", None, readable_error))


def sanitize_basename(filename: str) -> str:
    """Return a safe single-segment filename preserving extension."""
    normalized = (filename or "").replace("\\", "/")
    raw_name = PurePosixPath(normalized).name
    cleaned = _INVALID_FILENAME_CHARS.sub("_", raw_name).strip().strip(".")
    if not cleaned or cleaned in {".", ".."}:
        return "untitled"
    return cleaned


def sanitize_relative_path(relative_path: Optional[str]) -> Optional[str]:
    """Sanitize a client-supplied relative path against traversal."""
    if not relative_path:
        return None
    normalized = relative_path.replace("\\", "/")
    parts: List[str] = []
    for part in normalized.split("/"):
        seg = part.strip()
        if not seg or seg in {".", ".."}:
            continue
        cleaned = _INVALID_FILENAME_CHARS.sub("_", seg).strip()
        if cleaned and cleaned not in {".", ".."}:
            parts.append(cleaned)
    if not parts:
        return None
    return "/".join(parts)


def make_markdown_filename(name: str, source_type: SourceType, title: Optional[str] = None) -> str:
    """Derive a clean .md filename for single-file download or zip export."""
    if source_type == "url":
        if title and title.strip():
            base = sanitize_basename(title.strip())
        else:
            parsed = urlparse(name)
            host = parsed.netloc or "webpage"
            path_part = parsed.path.strip("/").replace("/", "_")
            base = sanitize_basename(f"{host}_{path_part}" if path_part else host)
        if base.lower().endswith(".md"):
            return base
        return f"{base}.md"

    safe = sanitize_basename(name)
    stem = Path(safe).stem or "document"
    return f"{stem}.md"


@dataclass
class _JobRecord:
    id: str
    source_type: SourceType
    name: str
    target: str
    relative_path: Optional[str] = None
    extension: Optional[str] = None
    file_size: Optional[int] = None
    status: JobStatus = "queued"
    title: Optional[str] = None
    char_count: int = 0
    duration_ms: Optional[int] = None
    warning: Optional[str] = None
    error: Optional[str] = None
    keep_data_uris: bool = False
    charset: Optional[str] = None
    created_at: float = field(default_factory=time.time)
    completed_at: Optional[float] = None
    markdown: str = ""
    job_dir: Optional[Path] = None
    cancel_event: threading.Event = field(default_factory=threading.Event)

    def to_summary(self) -> JobSummary:
        return JobSummary(
            id=self.id,
            source_type=self.source_type,
            name=self.name,
            relative_path=self.relative_path,
            extension=self.extension,
            file_size=self.file_size,
            status=self.status,
            title=self.title,
            char_count=self.char_count,
            duration_ms=self.duration_ms,
            warning=self.warning,
            error=self.error,
            keep_data_uris=self.keep_data_uris,
            charset=self.charset,
            created_at=self.created_at,
            completed_at=self.completed_at,
        )

    def to_detail(self) -> JobDetail:
        return JobDetail(
            **self.to_summary().model_dump(),
            markdown=self.markdown,
        )


class _WorkerSlot:
    """Manages a single lazily-spawned warm markitdown worker process."""

    def __init__(self, ctx: multiprocessing.context.BaseContext) -> None:
        self._ctx = ctx
        self._lock = threading.Lock()
        self.process: Optional[multiprocessing.process.BaseProcess] = None
        self.cmd_queue: Optional[Any] = None
        self.res_queue: Optional[Any] = None
        self.current_job_id: Optional[str] = None

    def ensure_started(self) -> Tuple[Any, Any]:
        with self._lock:
            if self.process is not None and self.process.is_alive():
                return self.cmd_queue, self.res_queue
            self._cleanup_locked()
            cmd_q = self._ctx.Queue()
            res_q = self._ctx.Queue()
            proc = self._ctx.Process(
                target=_worker_main,
                args=(cmd_q, res_q),
                daemon=True,
            )
            proc.start()
            self.process = proc
            self.cmd_queue = cmd_q
            self.res_queue = res_q
            return cmd_q, res_q

    def is_alive(self) -> bool:
        with self._lock:
            return self.process is not None and self.process.is_alive()

    def terminate_and_discard(self) -> None:
        with self._lock:
            proc = self.process
            if proc is not None and proc.is_alive():
                try:
                    proc.terminate()
                    proc.join(timeout=0.5)
                    if proc.is_alive():
                        proc.kill()
                        proc.join(timeout=0.5)
                except Exception:
                    pass
            self._cleanup_locked()
            self.current_job_id = None

    def shutdown(self) -> None:
        with self._lock:
            proc = self.process
            cmd_q = self.cmd_queue
            if proc is not None and proc.is_alive():
                try:
                    if cmd_q is not None:
                        cmd_q.put_nowait(None)
                    proc.join(timeout=0.5)
                except Exception:
                    pass
                if proc.is_alive():
                    try:
                        proc.terminate()
                        proc.join(timeout=0.5)
                        if proc.is_alive():
                            proc.kill()
                            proc.join(timeout=0.5)
                    except Exception:
                        pass
            self._cleanup_locked()
            self.current_job_id = None

    def _cleanup_locked(self) -> None:
        for q in (self.cmd_queue, self.res_queue):
            if q is not None:
                try:
                    q.close()
                    q.cancel_join_thread()
                except Exception:
                    pass
        if self.process is not None:
            try:
                self.process.close()
            except Exception:
                pass
        self.process = None
        self.cmd_queue = None
        self.res_queue = None


class ConversionManager:
    """Manages conversion jobs, warm spawned worker slots, SSE broadcasts, and temp storage."""

    def __init__(self, max_workers: int = 2) -> None:
        self._max_workers = max(1, max_workers)
        self._ctx = multiprocessing.get_context("spawn")
        self._temp_dir = Path(tempfile.mkdtemp(prefix="markitdown_gui_"))

        self._lock = threading.Lock()
        self._jobs: OrderedDict[str, _JobRecord] = OrderedDict()
        self._pending_queue: queue.Queue[str] = queue.Queue()

        self._slots: List[_WorkerSlot] = []
        self._threads: List[threading.Thread] = []
        self._shutdown_event = threading.Event()

        self._sub_lock = threading.Lock()
        self._subscribers: List[Tuple[asyncio.AbstractEventLoop, asyncio.Queue[Dict[str, Any]]]] = []

    def _ensure_workers_initialized(self) -> None:
        with self._lock:
            if self._shutdown_event.is_set() or self._threads:
                return
            for idx in range(self._max_workers):
                slot = _WorkerSlot(self._ctx)
                self._slots.append(slot)
                thread = threading.Thread(
                    target=self._slot_loop,
                    args=(slot,),
                    name=f"markitdown-worker-{idx}",
                    daemon=True,
                )
                self._threads.append(thread)
                thread.start()

    def subscribe(self) -> Tuple[asyncio.AbstractEventLoop, asyncio.Queue[Dict[str, Any]]]:
        loop = asyncio.get_running_loop()
        q: asyncio.Queue[Dict[str, Any]] = asyncio.Queue(maxsize=256)
        with self._sub_lock:
            self._subscribers.append((loop, q))
        return loop, q

    def unsubscribe(
        self, subscriber: Tuple[asyncio.AbstractEventLoop, asyncio.Queue[Dict[str, Any]]]
    ) -> None:
        with self._sub_lock:
            try:
                self._subscribers.remove(subscriber)
            except ValueError:
                pass

    def _broadcast(self, summary: JobSummary) -> None:
        payload = {"type": "job_updated", "job": summary.model_dump()}
        with self._sub_lock:
            subscribers = list(self._subscribers)

        def _enqueue(q: asyncio.Queue[Dict[str, Any]], item: Dict[str, Any]) -> None:
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(item)
            except asyncio.QueueFull:
                pass

        for loop, q in subscribers:
            try:
                loop.call_soon_threadsafe(_enqueue, q, payload)
            except RuntimeError:
                pass

    def enqueue_file(
        self,
        filename: str,
        content_bytes: bytes,
        relative_path: Optional[str] = None,
        keep_data_uris: bool = False,
        charset: Optional[str] = None,
    ) -> JobSummary:
        job_id = uuid.uuid4().hex
        safe_name = sanitize_basename(filename)
        safe_rel = sanitize_relative_path(relative_path)
        ext = Path(safe_name).suffix.lower() or None
        clean_charset = charset.strip() if charset and charset.strip() else None

        job_dir = self._temp_dir / job_id
        job_dir.mkdir(parents=True, exist_ok=True)
        dest_path = (job_dir / safe_name).resolve()
        if self._temp_dir.resolve() not in dest_path.parents:
            raise ValueError("Invalid filename path")
        dest_path.write_bytes(content_bytes)

        record = _JobRecord(
            id=job_id,
            source_type="file",
            name=safe_name,
            target=str(dest_path),
            relative_path=safe_rel,
            extension=ext,
            file_size=len(content_bytes),
            status="queued",
            keep_data_uris=bool(keep_data_uris),
            charset=clean_charset,
            job_dir=job_dir,
        )

        with self._lock:
            self._jobs[job_id] = record
            self._jobs.move_to_end(job_id, last=False)
            summary = record.to_summary()

        self._ensure_workers_initialized()
        self._pending_queue.put(job_id)
        self._broadcast(summary)
        return summary

    def enqueue_url(self, url: str, keep_data_uris: bool = False) -> JobSummary:
        clean_url = url.strip()
        job_id = uuid.uuid4().hex
        record = _JobRecord(
            id=job_id,
            source_type="url",
            name=clean_url,
            target=clean_url,
            relative_path=None,
            extension=None,
            file_size=None,
            status="queued",
            keep_data_uris=bool(keep_data_uris),
            charset=None,
            job_dir=None,
        )

        with self._lock:
            self._jobs[job_id] = record
            self._jobs.move_to_end(job_id, last=False)
            summary = record.to_summary()

        self._ensure_workers_initialized()
        self._pending_queue.put(job_id)
        self._broadcast(summary)
        return summary

    def list_jobs(self) -> List[JobSummary]:
        with self._lock:
            return [rec.to_summary() for rec in self._jobs.values()]

    def get_job(self, job_id: str) -> Optional[JobDetail]:
        with self._lock:
            rec = self._jobs.get(job_id)
            return rec.to_detail() if rec is not None else None

    def cancel_job(self, job_id: str) -> JobSummary:
        slot_to_terminate: Optional[_WorkerSlot] = None
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None:
                raise KeyError(job_id)
            if rec.status in ("done", "error", "cancelled"):
                return rec.to_summary()

            was_running = rec.status == "running"
            rec.cancel_event.set()
            rec.status = "cancelled"
            rec.completed_at = time.time()
            rec.error = None
            summary = rec.to_summary()

            if was_running:
                for slot in self._slots:
                    if slot.current_job_id == job_id:
                        slot_to_terminate = slot
                        break

        if slot_to_terminate is not None:
            slot_to_terminate.terminate_and_discard()

        self._broadcast(summary)
        return summary

    def retry_job(
        self,
        job_id: str,
        keep_data_uris: Optional[bool] = None,
        charset: Optional[str] = None,
        update_charset: bool = False,
    ) -> JobSummary:
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None:
                raise KeyError(job_id)
            if rec.status in ("queued", "running"):
                raise ValueError("任务正在队列或转换中，无法重试")
            if rec.source_type == "file" and not Path(rec.target).is_file():
                raise ValueError("源文件已不存在，无法重试")

            if keep_data_uris is not None:
                rec.keep_data_uris = bool(keep_data_uris)
            if update_charset or charset is not None:
                rec.charset = charset.strip() or None if charset else None

            rec.status = "queued"
            rec.title = None
            rec.markdown = ""
            rec.char_count = 0
            rec.duration_ms = None
            rec.warning = None
            rec.error = None
            rec.completed_at = None
            rec.cancel_event = threading.Event()
            summary = rec.to_summary()

        self._ensure_workers_initialized()
        self._pending_queue.put(job_id)
        self._broadcast(summary)
        return summary

    def delete_job(self, job_id: str) -> bool:
        slot_to_terminate: Optional[_WorkerSlot] = None
        job_dir: Optional[Path] = None
        with self._lock:
            rec = self._jobs.pop(job_id, None)
            if rec is None:
                raise KeyError(job_id)
            if rec.status == "running":
                rec.cancel_event.set()
                for slot in self._slots:
                    if slot.current_job_id == job_id:
                        slot_to_terminate = slot
                        break
            job_dir = rec.job_dir

        if slot_to_terminate is not None:
            slot_to_terminate.terminate_and_discard()
        if job_dir is not None and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
        return True

    def clear_jobs(self, clear_all: bool = False) -> int:
        slots_to_terminate: List[_WorkerSlot] = []
        dirs_to_remove: List[Path] = []
        removed_count = 0

        with self._lock:
            to_delete: List[str] = []
            for job_id, rec in self._jobs.items():
                if clear_all or rec.status in ("done", "error", "cancelled"):
                    to_delete.append(job_id)

            for job_id in to_delete:
                rec = self._jobs.pop(job_id)
                removed_count += 1
                if rec.status == "running":
                    rec.cancel_event.set()
                    for slot in self._slots:
                        if slot.current_job_id == job_id and slot not in slots_to_terminate:
                            slots_to_terminate.append(slot)
                if rec.job_dir is not None:
                    dirs_to_remove.append(rec.job_dir)

        for slot in slots_to_terminate:
            slot.terminate_and_discard()
        for job_dir in dirs_to_remove:
            if job_dir.exists():
                shutil.rmtree(job_dir, ignore_errors=True)
        return removed_count

    def build_zip(self, job_ids: Optional[List[str]] = None) -> bytes:
        with self._lock:
            if job_ids is not None:
                records = [
                    self._jobs[jid]
                    for jid in job_ids
                    if jid in self._jobs and self._jobs[jid].status == "done"
                ]
            else:
                records = [rec for rec in self._jobs.values() if rec.status == "done"]

            items = [
                (rec.name, rec.relative_path, rec.source_type, rec.title, rec.markdown)
                for rec in records
            ]

        if not items:
            raise ValueError("没有可导出的已完成任务")

        used_paths: set[str] = set()
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            for name, rel_path, source_type, title, markdown in items:
                arc_path = self._build_archive_path(name, rel_path, source_type, title)
                unique_path = self._deduplicate_path(arc_path, used_paths)
                zf.writestr(unique_path, markdown.encode("utf-8"))

        return buffer.getvalue()

    @staticmethod
    def _build_archive_path(
        name: str,
        relative_path: Optional[str],
        source_type: SourceType,
        title: Optional[str],
    ) -> str:
        safe_rel = sanitize_relative_path(relative_path)
        if safe_rel:
            posix = PurePosixPath(safe_rel)
            md_name = make_markdown_filename(posix.name, source_type, title)
            if str(posix.parent) not in {"", "."}:
                return str(posix.parent / md_name)
            return md_name
        return make_markdown_filename(name, source_type, title)

    @staticmethod
    def _deduplicate_path(path_str: str, used_paths: set[str]) -> str:
        candidate = path_str
        if candidate.lower() not in used_paths:
            used_paths.add(candidate.lower())
            return candidate

        posix = PurePosixPath(path_str)
        parent = posix.parent
        stem = posix.stem
        suffix = posix.suffix or ".md"
        counter = 2
        while True:
            next_name = f"{stem}-{counter}{suffix}"
            candidate = str(parent / next_name) if str(parent) not in {"", "."} else next_name
            if candidate.lower() not in used_paths:
                used_paths.add(candidate.lower())
                return candidate
            counter += 1

    def _slot_loop(self, slot: _WorkerSlot) -> None:
        while not self._shutdown_event.is_set():
            try:
                job_id = self._pending_queue.get(timeout=0.3)
            except queue.Empty:
                continue

            with self._lock:
                rec = self._jobs.get(job_id)
                if rec is None or rec.status != "queued" or rec.cancel_event.is_set():
                    continue
                rec.status = "running"
                rec.error = None
                rec.warning = None
                rec.completed_at = None
                cancel_event = rec.cancel_event
                payload = (
                    rec.id,
                    rec.source_type,
                    rec.target,
                    rec.name,
                    rec.extension,
                    rec.keep_data_uris,
                    rec.charset,
                )
                slot.current_job_id = job_id
                running_summary = rec.to_summary()

            self._broadcast(running_summary)
            start_time = time.monotonic()

            try:
                cmd_q, res_q = slot.ensure_started()
                if cancel_event.is_set() or self._shutdown_event.is_set():
                    slot.current_job_id = None
                    continue
                cmd_q.put(payload)
            except Exception as exc:
                slot.terminate_and_discard()
                self._finish_job_error(
                    job_id,
                    cancel_event,
                    f"启动转换进程失败: {exc}",
                    int((time.monotonic() - start_time) * 1000),
                )
                continue

            while True:
                if self._shutdown_event.is_set():
                    slot.terminate_and_discard()
                    return

                if cancel_event.is_set():
                    slot.terminate_and_discard()
                    break

                try:
                    result = res_q.get(timeout=0.1)
                except queue.Empty:
                    if not slot.is_alive():
                        # Check once more in case result arrived right before process exit
                        try:
                            result = res_q.get_nowait()
                        except Exception:
                            slot.terminate_and_discard()
                            self._finish_job_error(
                                job_id,
                                cancel_event,
                                "转换进程意外退出",
                                int((time.monotonic() - start_time) * 1000),
                            )
                            break
                    else:
                        continue
                except (EOFError, OSError, ValueError):
                    if not cancel_event.is_set():
                        slot.terminate_and_discard()
                        self._finish_job_error(
                            job_id,
                            cancel_event,
                            "转换进程通信中断",
                            int((time.monotonic() - start_time) * 1000),
                        )
                    break

                res_job_id, ok, markdown, title, error_msg = result
                if res_job_id != job_id:
                    continue

                duration_ms = int((time.monotonic() - start_time) * 1000)
                slot.current_job_id = None

                if ok:
                    self._finish_job_success(job_id, cancel_event, markdown, title, duration_ms)
                else:
                    self._finish_job_error(
                        job_id,
                        cancel_event,
                        error_msg or "转换失败",
                        duration_ms,
                    )
                break

    def _finish_job_success(
        self,
        job_id: str,
        cancel_event: threading.Event,
        markdown: str,
        title: Optional[str],
        duration_ms: int,
    ) -> None:
        summary: Optional[JobSummary] = None
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None or cancel_event.is_set() or rec.status != "running":
                return
            rec.status = "done"
            rec.markdown = markdown
            rec.title = title
            rec.char_count = len(markdown)
            rec.duration_ms = duration_ms
            rec.completed_at = time.time()
            rec.error = None
            if (
                markdown.strip() == ""
                and (rec.extension or "").lower() in EMPTY_WARNING_EXTENSIONS
            ):
                rec.warning = EMPTY_OUTPUT_WARNING
            else:
                rec.warning = None
            summary = rec.to_summary()

        if summary is not None:
            self._broadcast(summary)

    def _finish_job_error(
        self,
        job_id: str,
        cancel_event: threading.Event,
        error_msg: str,
        duration_ms: int,
    ) -> None:
        summary: Optional[JobSummary] = None
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None or cancel_event.is_set() or rec.status != "running":
                return
            rec.status = "error"
            rec.error = error_msg
            rec.duration_ms = duration_ms
            rec.completed_at = time.time()
            summary = rec.to_summary()

        if summary is not None:
            self._broadcast(summary)

    def shutdown(self) -> None:
        self._shutdown_event.set()
        with self._lock:
            slots = list(self._slots)
            threads = list(self._threads)
        for slot in slots:
            slot.shutdown()
        for thread in threads:
            thread.join(timeout=1.0)
        if self._temp_dir.exists():
            shutil.rmtree(self._temp_dir, ignore_errors=True)
