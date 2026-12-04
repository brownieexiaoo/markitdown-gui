export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export type SourceType = 'file' | 'url';

export interface JobSummary {
  id: string;
  source_type: SourceType;
  name: string;
  relative_path: string | null;
  extension: string | null;
  file_size: number | null;
  status: JobStatus;
  title: string | null;
  char_count: number;
  duration_ms: number | null;
  warning: string | null;
  error: string | null;
  keep_data_uris: boolean;
  charset: string | null;
  created_at: number;
  completed_at: number | null;
}

export interface JobDetail extends JobSummary {
  markdown: string;
}

export interface HealthResponse {
  status: string;
  markitdown_version: string;
  python_version: string;
}

export interface JobEvent {
  type: 'job_updated';
  job: JobSummary;
}

export interface DroppedFileItem {
  file: File;
  relativePath?: string;
}

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
}
