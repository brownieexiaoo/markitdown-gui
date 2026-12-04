from __future__ import annotations

from typing import List, Literal, Optional

from pydantic import BaseModel

JobStatus = Literal["queued", "running", "done", "error", "cancelled"]
SourceType = Literal["file", "url"]


class JobSummary(BaseModel):
    id: str
    source_type: SourceType
    name: str
    relative_path: Optional[str] = None
    extension: Optional[str] = None
    file_size: Optional[int] = None
    status: JobStatus
    title: Optional[str] = None
    char_count: int = 0
    duration_ms: Optional[int] = None
    warning: Optional[str] = None
    error: Optional[str] = None
    keep_data_uris: bool = False
    charset: Optional[str] = None
    created_at: float
    completed_at: Optional[float] = None


class JobDetail(JobSummary):
    markdown: str = ""


class ConvertUrlRequest(BaseModel):
    url: str
    keep_data_uris: bool = False


class RetryJobRequest(BaseModel):
    keep_data_uris: Optional[bool] = None
    charset: Optional[str] = None


class ExportZipRequest(BaseModel):
    job_ids: Optional[List[str]] = None


class HealthResponse(BaseModel):
    status: str
    markitdown_version: str
    python_version: str
