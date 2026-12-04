import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Archive,
  ArrowRight,
  FileUp,
  Image as ImageIcon,
  Link2,
  Loader2,
} from 'lucide-react';
import {
  cancelJob,
  clearFinishedJobs,
  convertFiles,
  convertUrl,
  deleteJob,
  downloadJobMarkdown,
  exportJobsZip,
  getHealth,
  getJob,
  listJobs,
  retryJob,
  subscribeJobEvents,
} from './api';
import { extractFilesFromDataTransfer } from './components/DropZone';
import { PreviewPanel } from './components/PreviewPanel';
import { QueuePanel } from './components/QueuePanel';
import type {
  DroppedFileItem,
  HealthResponse,
  JobDetail,
  JobSummary,
  ToastMessage,
} from './types';

function sortJobs(jobs: JobSummary[]): JobSummary[] {
  return [...jobs].sort((a, b) => b.created_at - a.created_at);
}

function upsertJob(list: JobSummary[], incoming: JobSummary): JobSummary[] {
  const index = list.findIndex((item) => item.id === incoming.id);
  if (index === -1) {
    return sortJobs([incoming, ...list]);
  }
  const next = [...list];
  next[index] = incoming;
  return next;
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [sseConnected, setSseConnected] = useState(true);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobDetails, setJobDetails] = useState<Record<string, JobDetail>>({});
  const [localEdits, setLocalEdits] = useState<Record<string, string>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [submittingUrl, setSubmittingUrl] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [keepDataUris, setKeepDataUris] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [windowDragActive, setWindowDragActive] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const selectedJobIdRef = useRef<string | null>(null);
  const dragDepthRef = useRef(0);
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  selectedJobIdRef.current = selectedJobId;

  const pushToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
      toastTimersRef.current.delete(id);
    }, 3200);
    toastTimersRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const fetchJobDetail = useCallback(
    async (jobId: string) => {
      setLoadingDetailId(jobId);
      try {
        const detail = await getJob(jobId);
        setJobDetails((prev) => ({ ...prev, [jobId]: detail }));
      } catch (error) {
        const message = error instanceof Error ? error.message : '加载转换结果失败';
        pushToast(message, 'error');
      } finally {
        setLoadingDetailId((current) => (current === jobId ? null : current));
      }
    },
    [pushToast],
  );

  // Initial load: health + existing jobs + SSE subscription.
  useEffect(() => {
    let active = true;

    getHealth()
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch(() => {
        if (active) setHealth(null);
      });

    listJobs()
      .then((initialJobs) => {
        if (!active) return;
        const sorted = sortJobs(initialJobs);
        setJobs(sorted);
        if (sorted.length > 0 && !selectedJobIdRef.current) {
          setSelectedJobId(sorted[0].id);
        }
      })
      .catch((error) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : '无法连接到本地转换服务';
        pushToast(message, 'error');
      });

    const unsubscribe = subscribeJobEvents({
      onJobUpdated: (updatedJob) => {
        setJobs((prev) => upsertJob(prev, updatedJob));
        if (
          updatedJob.status === 'done' &&
          selectedJobIdRef.current === updatedJob.id
        ) {
          void fetchJobDetail(updatedJob.id);
        }
      },
      onConnectionChange: (connected) => {
        setSseConnected(connected);
        if (connected) {
          getHealth()
            .then((data) => {
              if (active) setHealth(data);
            })
            .catch(() => {});
        }
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [fetchJobDetail, pushToast]);

  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedJobId) ?? null,
    [jobs, selectedJobId],
  );

  const selectedDetail = selectedJob ? (jobDetails[selectedJob.id] ?? null) : null;

  // Fetch JobDetail whenever a 'done' job is selected and not yet cached or refreshed.
  useEffect(() => {
    if (!selectedJob || selectedJob.status !== 'done') return;
    const cached = jobDetails[selectedJob.id];
    const isStale =
      !cached ||
      cached.completed_at !== selectedJob.completed_at ||
      cached.char_count !== selectedJob.char_count;
    if (isStale) {
      void fetchJobDetail(selectedJob.id);
    }
  }, [selectedJob, jobDetails, fetchJobDetail]);

  const handleFilesSelected = useCallback(
    async (items: DroppedFileItem[]) => {
      if (items.length === 0) return;
      setUploadingFiles(true);
      try {
        const createdJobs = await convertFiles(items, { keepDataUris });
        setJobs((prev) => {
          let next = prev;
          for (const job of createdJobs) {
            next = upsertJob(next, job);
          }
          return next;
        });

        if (createdJobs.length > 0 && (createdJobs.length === 1 || !selectedJobIdRef.current)) {
          setSelectedJobId(createdJobs[0].id);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '上传文件失败';
        pushToast(message, 'error');
      } finally {
        setUploadingFiles(false);
      }
    },
    [keepDataUris, pushToast],
  );

  // Full-window drag-and-drop overlay so users can drop files anywhere.
  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const handleDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setWindowDragActive(true);
    };

    const handleDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setWindowDragActive(false);
      }
    };

    const resetDragOverlay = () => {
      dragDepthRef.current = 0;
      setWindowDragActive(false);
    };

    const handleDrop = async (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      resetDragOverlay();
      if (!event.dataTransfer) return;

      const items = await extractFilesFromDataTransfer(event.dataTransfer);
      if (items.length > 0) {
        void handleFilesSelected(items);
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', resetDragOverlay, true);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', resetDragOverlay, true);
      window.removeEventListener('drop', handleDrop);
    };
  }, [handleFilesSelected]);

  const handleUrlSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || submittingUrl) return;

    const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    setSubmittingUrl(true);
    try {
      const created = await convertUrl(normalizedUrl, keepDataUris);
      setJobs((prev) => upsertJob(prev, created));
      setSelectedJobId(created.id);
      setUrlInput('');
    } catch (error) {
      const message = error instanceof Error ? error.message : '提交链接失败';
      pushToast(message, 'error');
    } finally {
      setSubmittingUrl(false);
    }
  };

  const handleCancelJob = useCallback(
    async (id: string) => {
      try {
        const updated = await cancelJob(id);
        setJobs((prev) => upsertJob(prev, updated));
      } catch (error) {
        const message = error instanceof Error ? error.message : '取消任务失败';
        pushToast(message, 'error');
      }
    },
    [pushToast],
  );

  const handleRetryJob = useCallback(
    async (id: string, charset?: string | null) => {
      try {
        setJobDetails((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setLocalEdits((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });

        const updated = await retryJob(id, {
          keepDataUris,
          charset: charset === undefined ? undefined : charset,
        });
        setJobs((prev) => upsertJob(prev, updated));
      } catch (error) {
        const message = error instanceof Error ? error.message : '重试任务失败';
        pushToast(message, 'error');
      }
    },
    [keepDataUris, pushToast],
  );

  const handleDeleteJob = useCallback(
    async (id: string) => {
      try {
        await deleteJob(id);
        setJobs((prev) => {
          const remaining = prev.filter((item) => item.id !== id);
          if (selectedJobIdRef.current === id) {
            setSelectedJobId(remaining[0]?.id ?? null);
          }
          return remaining;
        });
        setJobDetails((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setLocalEdits((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : '删除任务失败';
        pushToast(message, 'error');
      }
    },
    [pushToast],
  );

  const handleClearFinished = useCallback(async () => {
    try {
      const cleared = await clearFinishedJobs(false);
      setJobs((prev) => {
        const remaining = prev.filter(
          (item) => item.status === 'queued' || item.status === 'running',
        );
        if (
          selectedJobIdRef.current &&
          !remaining.some((item) => item.id === selectedJobIdRef.current)
        ) {
          setSelectedJobId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
      if (cleared > 0) {
        pushToast(`已清理 ${cleared} 项已结束任务`, 'info');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '清理任务失败';
      pushToast(message, 'error');
    }
  }, [pushToast]);

  const handleCopyMarkdown = useCallback(
    async (content: string) => {
      try {
        await copyTextToClipboard(content);
        pushToast('Markdown 已复制到剪贴板', 'success');
      } catch {
        pushToast('复制失败，请手动全选复制', 'error');
      }
    },
    [pushToast],
  );

  const handleDownloadMarkdown = useCallback(
    (job: JobSummary, overrideContent?: string) => {
      downloadJobMarkdown(job.id, job.name, overrideContent);
    },
    [],
  );

  const handleEditMarkdown = useCallback((jobId: string, value: string) => {
    setLocalEdits((prev) => ({ ...prev, [jobId]: value }));
  }, []);

  const handleResetEdit = useCallback((jobId: string) => {
    setLocalEdits((prev) => {
      if (!(jobId in prev)) return prev;
      const next = { ...prev };
      delete next[jobId];
      return next;
    });
  }, []);

  const doneJobs = useMemo(
    () => jobs.filter((job) => job.status === 'done'),
    [jobs],
  );

  const handleExportZip = async () => {
    if (doneJobs.length === 0 || exportingZip) return;
    setExportingZip(true);
    try {
      await exportJobsZip(doneJobs.map((job) => job.id));
      pushToast(`已导出 ${doneJobs.length} 份 Markdown 到 ZIP`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '打包导出 ZIP 失败';
      pushToast(message, 'error');
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="workbench">
      <header className="topbar">
        <div className="topbar__brand">
          <span className="wordmark">
            MarkItDown<span className="wordmark__dot">.</span>
          </span>
          {health ? (
            <span
              className="version-badge"
              title={`Python ${health.python_version}`}
            >
              v{health.markitdown_version}
            </span>
          ) : (
            <span
              className={`version-badge${!sseConnected ? ' version-badge--offline' : ''}`}
            >
              {sseConnected ? '连接中' : '离线'}
            </span>
          )}
        </div>

        <form className="url-form" onSubmit={handleUrlSubmit}>
          <Link2 size={14} className="url-form__icon" strokeWidth={1.8} />
          <input
            type="text"
            className="url-form__input"
            value={urlInput}
            onChange={(event) => setUrlInput(event.target.value)}
            placeholder="粘贴网页或 YouTube 链接，按回车转换…"
            aria-label="网页或 YouTube 链接"
            disabled={submittingUrl}
          />
          <button
            type="submit"
            className="url-form__submit"
            disabled={!urlInput.trim() || submittingUrl}
          >
            {submittingUrl ? (
              <Loader2 size={13} className="spin" />
            ) : (
              <>
                <span>转换</span>
                <ArrowRight size={12} strokeWidth={2} />
              </>
            )}
          </button>
        </form>

        <div className="topbar__controls">
          <label
            className="toggle-pill"
            title="开启后将文档内嵌图片以 Base64 Data URI 保留在 Markdown 中"
          >
            <input
              type="checkbox"
              checked={keepDataUris}
              onChange={(event) => setKeepDataUris(event.target.checked)}
            />
            <span className="toggle-pill__track" aria-hidden="true">
              <span className="toggle-pill__thumb" />
            </span>
            <ImageIcon size={13} strokeWidth={1.8} />
            <span className="toggle-pill__label">保留内嵌图</span>
          </label>

          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={handleExportZip}
            disabled={doneJobs.length === 0 || exportingZip}
          >
            {exportingZip ? (
              <Loader2 size={13} className="spin" />
            ) : (
              <Archive size={13} strokeWidth={1.8} />
            )}
            <span>打包导出 ZIP</span>
            {doneJobs.length >= 1 ? (
              <span className="count-pill">{doneJobs.length}</span>
            ) : null}
          </button>
        </div>
      </header>

      <div className="workbench__body">
        <QueuePanel
          jobs={jobs}
          selectedJobId={selectedJobId}
          uploading={uploadingFiles}
          onSelectJob={setSelectedJobId}
          onFilesSelected={handleFilesSelected}
          onCancelJob={handleCancelJob}
          onRetryJob={(id) => void handleRetryJob(id)}
          onDeleteJob={(id) => void handleDeleteJob(id)}
          onClearFinished={() => void handleClearFinished()}
        />

        <PreviewPanel
          job={selectedJob}
          detail={selectedDetail}
          loadingDetail={Boolean(selectedJob && loadingDetailId === selectedJob.id)}
          editedMarkdown={selectedJob ? localEdits[selectedJob.id] : undefined}
          onEditMarkdown={handleEditMarkdown}
          onResetEdit={handleResetEdit}
          onFilesSelected={handleFilesSelected}
          onCopy={handleCopyMarkdown}
          onDownload={handleDownloadMarkdown}
          onRetryJob={(id, charset) => void handleRetryJob(id, charset)}
          onCancelJob={(id) => void handleCancelJob(id)}
        />
      </div>

      {windowDragActive ? (
        <div className="window-drop-overlay" aria-live="polite">
          <div className="window-drop-overlay__card">
            <FileUp size={28} strokeWidth={1.6} />
            <p className="window-drop-overlay__title">释放以添加文件或文件夹</p>
            <p className="window-drop-overlay__sub">将自动保留文件夹目录结构并加入转换队列</p>
          </div>
        </div>
      ) : null}

      {toasts.length > 0 ? (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast toast--${toast.kind}`}>
              {toast.text}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
