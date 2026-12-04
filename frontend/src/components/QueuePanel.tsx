import {
  Ban,
  Check,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { DroppedFileItem, JobSummary } from '../types';
import { DropZone } from './DropZone';

interface QueuePanelProps {
  jobs: JobSummary[];
  selectedJobId: string | null;
  uploading: boolean;
  onSelectJob: (id: string) => void;
  onFilesSelected: (items: DroppedFileItem[]) => void;
  onCancelJob: (id: string) => void;
  onRetryJob: (id: string) => void;
  onDeleteJob: (id: string) => void;
  onClearFinished: () => void;
}

function formatTag(job: JobSummary): string {
  if (job.source_type === 'url') return 'URL';
  if (job.extension) {
    return job.extension.startsWith('.')
      ? job.extension.toLowerCase()
      : `.${job.extension.toLowerCase()}`;
  }
  return 'FILE';
}

function formatDuration(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatChars(count: number): string {
  if (count >= 10000) {
    return `${(count / 1000).toFixed(1)}k 字`;
  }
  return `${count.toLocaleString('zh-CN')} 字`;
}

function renderStatusBadge(job: JobSummary) {
  switch (job.status) {
    case 'queued':
      return (
        <span className="status-badge status-badge--queued">
          <span className="status-dot status-dot--muted" />
          排队中
        </span>
      );
    case 'running':
      return (
        <span className="status-badge status-badge--running">
          <Loader2 size={11} className="spin" />
          转换中
        </span>
      );
    case 'done':
      return (
        <span className="status-badge status-badge--done">
          <Check size={11} strokeWidth={2.2} />
          已完成
          {job.warning ? (
            <span
              className="status-warning-dot"
              title={job.warning}
              aria-label="包含警告"
            />
          ) : null}
        </span>
      );
    case 'error':
      return (
        <span className="status-badge status-badge--error">
          <X size={11} strokeWidth={2.2} />
          失败
        </span>
      );
    case 'cancelled':
      return (
        <span className="status-badge status-badge--cancelled">
          <Ban size={10} strokeWidth={2} />
          已取消
        </span>
      );
  }
}

export function QueuePanel({
  jobs,
  selectedJobId,
  uploading,
  onSelectJob,
  onFilesSelected,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
  onClearFinished,
}: QueuePanelProps) {
  const doneCount = jobs.filter((job) => job.status === 'done').length;
  const clearableCount = jobs.filter(
    (job) => job.status === 'done' || job.status === 'error' || job.status === 'cancelled',
  ).length;

  return (
    <aside className="queue-panel" aria-label="转换队列">
      <div className="queue-panel__top">
        <DropZone onFilesSelected={onFilesSelected} disabled={uploading} />
      </div>

      <div className="queue-panel__list">
        {jobs.length === 0 ? (
          <div className="queue-empty">
            <p className="queue-empty__title">暂无转换任务</p>
            <p className="queue-empty__desc">添加本地文档或粘贴上方链接即可开始</p>
          </div>
        ) : (
          jobs.map((job, index) => {
            const isSelected = job.id === selectedJobId;
            const showRelativePath =
              Boolean(job.relative_path) && job.relative_path !== job.name;
            const durationText = formatDuration(job.duration_ms);
            const canCancel = job.status === 'queued' || job.status === 'running';
            const canRetry = job.status === 'error' || job.status === 'cancelled';

            return (
              <div
                key={job.id}
                role="button"
                tabIndex={0}
                className={`queue-item${isSelected ? ' queue-item--selected' : ''}`}
                style={{ animationDelay: `${Math.min(index * 24, 180)}ms` }}
                onClick={() => onSelectJob(job.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectJob(job.id);
                  }
                }}
              >
                <div className="queue-item__head">
                  <span className="queue-item__name" title={job.name}>
                    {job.name}
                  </span>
                  <div className="queue-item__quick">
                    {canCancel ? (
                      <button
                        type="button"
                        className="icon-btn"
                        title="取消转换"
                        aria-label="取消转换"
                        onClick={(event) => {
                          event.stopPropagation();
                          onCancelJob(job.id);
                        }}
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                    {canRetry ? (
                      <button
                        type="button"
                        className="icon-btn"
                        title="重试"
                        aria-label="重试"
                        onClick={(event) => {
                          event.stopPropagation();
                          onRetryJob(job.id);
                        }}
                      >
                        <RotateCcw size={12} />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      title="删除任务"
                      aria-label="删除任务"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteJob(job.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {showRelativePath ? (
                  <div className="queue-item__path" title={job.relative_path ?? undefined}>
                    {job.relative_path}
                  </div>
                ) : null}

                <div className="queue-item__meta">
                  <span className="format-tag">{formatTag(job)}</span>
                  {renderStatusBadge(job)}
                  <span className="queue-item__metrics">
                    {durationText ? <span>{durationText}</span> : null}
                    {job.status === 'done' ? <span>{formatChars(job.char_count)}</span> : null}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      <footer className="queue-panel__footer">
        <span className="queue-panel__summary">
          {jobs.length === 0 ? '0 项任务' : `共 ${jobs.length} 项 · 已完成 ${doneCount}`}
        </span>
        <button
          type="button"
          className="btn btn--ghost btn--xs"
          onClick={onClearFinished}
          disabled={clearableCount === 0}
        >
          清空已完成
        </button>
      </footer>
    </aside>
  );
}
