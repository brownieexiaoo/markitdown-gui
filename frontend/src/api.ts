import type {
  DroppedFileItem,
  HealthResponse,
  JobDetail,
  JobEvent,
  JobSummary,
} from './types';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return `请求失败 (${response.status})`;
    try {
      const data = JSON.parse(text) as { detail?: unknown; message?: unknown; error?: unknown };
      if (typeof data.detail === 'string' && data.detail.trim()) return data.detail;
      if (typeof data.message === 'string' && data.message.trim()) return data.message;
      if (typeof data.error === 'string' && data.error.trim()) return data.error;
    } catch {
      // Fall back to plain text body.
    }
    return text.slice(0, 240);
  } catch {
    return `请求失败 (${response.status})`;
  }
}

async function requestJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const response = await fetch(input, init);
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as T;
}

export async function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health');
}

export async function listJobs(): Promise<JobSummary[]> {
  const data = await requestJson<{ jobs: JobSummary[] }>('/api/jobs');
  return data.jobs;
}

export async function getJob(id: string): Promise<JobDetail> {
  return requestJson<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`);
}

export async function convertFiles(
  items: DroppedFileItem[],
  options: { keepDataUris: boolean; charset?: string | null },
): Promise<JobSummary[]> {
  const formData = new FormData();
  const hasRelativePaths = items.some(
    (item) => Boolean(item.relativePath && item.relativePath !== item.file.name),
  );

  for (const item of items) {
    formData.append('files', item.file, item.file.name);
  }

  if (hasRelativePaths) {
    const relativePaths = items.map((item) => item.relativePath || item.file.name);
    formData.append('relative_paths', JSON.stringify(relativePaths));
  }

  formData.append('keep_data_uris', options.keepDataUris ? 'true' : 'false');

  if (options.charset) {
    formData.append('charset', options.charset);
  }

  const data = await requestJson<{ jobs: JobSummary[] }>('/api/convert/files', {
    method: 'POST',
    body: formData,
  });
  return data.jobs;
}

export async function convertUrl(url: string, keepDataUris: boolean): Promise<JobSummary> {
  const data = await requestJson<{ job: JobSummary }>('/api/convert/url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, keep_data_uris: keepDataUris }),
  });
  return data.job;
}

export async function cancelJob(id: string): Promise<JobSummary> {
  const data = await requestJson<{ job: JobSummary }>(
    `/api/jobs/${encodeURIComponent(id)}/cancel`,
    { method: 'POST' },
  );
  return data.job;
}

export async function retryJob(
  id: string,
  options: { keepDataUris?: boolean | null; charset?: string | null } = {},
): Promise<JobSummary> {
  const payload: { keep_data_uris?: boolean | null; charset?: string | null } = {};
  if (options.keepDataUris !== undefined) {
    payload.keep_data_uris = options.keepDataUris;
  }
  if (options.charset !== undefined) {
    payload.charset = options.charset;
  }

  const data = await requestJson<{ job: JobSummary }>(
    `/api/jobs/${encodeURIComponent(id)}/retry`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return data.job;
}

export async function deleteJob(id: string): Promise<boolean> {
  const data = await requestJson<{ deleted: boolean }>(
    `/api/jobs/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  return data.deleted;
}

export async function clearFinishedJobs(all = false): Promise<number> {
  const data = await requestJson<{ cleared: number }>(
    `/api/jobs?all=${all ? 'true' : 'false'}`,
    { method: 'DELETE' },
  );
  return data.cleared;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toMarkdownFilename(name: string): string {
  const cleaned = name
    .replace(/^https?:\/\//i, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim();
  const base = cleaned.replace(/\.[^./\\]+$/, '') || 'document';
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`;
}

export function downloadJobMarkdown(
  id: string,
  name: string,
  overrideMarkdown?: string,
): void {
  if (overrideMarkdown !== undefined) {
    const blob = new Blob([overrideMarkdown], {
      type: 'text/markdown;charset=utf-8',
    });
    triggerBlobDownload(blob, toMarkdownFilename(name));
    return;
  }

  const link = document.createElement('a');
  link.href = `/api/jobs/${encodeURIComponent(id)}/download`;
  link.download = toMarkdownFilename(name);
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function parseFilenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const simpleMatch = /filename="?([^";]+)"?/i.exec(header);
  return simpleMatch?.[1] ?? null;
}

export async function exportJobsZip(jobIds?: string[]): Promise<void> {
  const body = jobIds && jobIds.length > 0 ? { job_ids: jobIds } : {};
  const response = await fetch('/api/export/zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const blob = await response.blob();
  const filename =
    parseFilenameFromDisposition(response.headers.get('Content-Disposition')) ||
    'markitdown-export.zip';
  triggerBlobDownload(blob, filename);
}

export function subscribeJobEvents(handlers: {
  onJobUpdated: (job: JobSummary) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  let source: EventSource | null = null;
  let closed = false;
  let retryDelayMs = 1000;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closed) return;

    source = new EventSource('/api/events');

    source.onopen = () => {
      retryDelayMs = 1000;
      handlers.onConnectionChange?.(true);
    };

    source.onmessage = (event: MessageEvent<string>) => {
      if (!event.data) return;
      try {
        const parsed = JSON.parse(event.data) as JobEvent;
        if (parsed.type === 'job_updated' && parsed.job) {
          handlers.onJobUpdated(parsed.job);
        }
      } catch {
        // Ignore heartbeat or malformed non-JSON frames.
      }
    };

    source.onerror = () => {
      handlers.onConnectionChange?.(false);
      if (source) {
        source.close();
        source = null;
      }
      if (!closed) {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, retryDelayMs);
        retryDelayMs = Math.min(retryDelayMs * 2, 8000);
      }
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (source) {
      source.close();
      source = null;
    }
  };
}
