import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileUp,
  FolderOpen,
  Loader2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import type { DroppedFileItem, JobDetail, JobSummary } from '../types';
import { extractFilesFromDataTransfer, extractFilesFromInput } from './DropZone';

interface PreviewPanelProps {
  job: JobSummary | null;
  detail: JobDetail | null;
  loadingDetail: boolean;
  editedMarkdown: string | undefined;
  onEditMarkdown: (jobId: string, value: string) => void;
  onResetEdit: (jobId: string) => void;
  onFilesSelected: (items: DroppedFileItem[]) => void;
  onCopy: (content: string) => Promise<void>;
  onDownload: (job: JobSummary, overrideContent?: string) => void;
  onRetryJob: (jobId: string, charset?: string | null) => void;
  onCancelJob: (jobId: string) => void;
}

const SUPPORTED_FORMATS = [
  'PDF',
  'Word',
  'PowerPoint',
  'Excel',
  'HTML',
  'EPUB',
  'CSV',
  'JSON',
  'ZIP',
  '网页 / YouTube',
];

const CHARSET_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '自动检测' },
  { value: 'utf-8', label: 'utf-8' },
  { value: 'gb18030', label: 'gb18030' },
  { value: 'gbk', label: 'gbk' },
  { value: 'big5', label: 'big5' },
  { value: 'shift_jis', label: 'shift_jis' },
];

const DIRECTORY_INPUT_ATTRS = {
  webkitdirectory: '',
  directory: '',
} as Record<string, string>;

function formatFileSize(bytes: number | null): string | null {
  if (bytes === null || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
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

export function PreviewPanel({
  job,
  detail,
  loadingDetail,
  editedMarkdown,
  onEditMarkdown,
  onResetEdit,
  onFilesSelected,
  onCopy,
  onDownload,
  onRetryJob,
  onCancelJob,
}: PreviewPanelProps) {
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [copied, setCopied] = useState(false);
  const [selectedCharset, setSelectedCharset] = useState('');
  const [emptyDragOver, setEmptyDragOver] = useState(false);

  const copyTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCopied(false);
    setSelectedCharset(job?.charset ?? '');
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [job?.id, job?.charset]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleEmptyDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setEmptyDragOver(false);
    const items = await extractFilesFromDataTransfer(event.dataTransfer);
    if (items.length > 0) {
      onFilesSelected(items);
    }
  };

  const handleEmptyInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const items = extractFilesFromInput(event.target.files);
    event.target.value = '';
    if (items.length > 0) {
      onFilesSelected(items);
    }
  };

  if (!job) {
    return (
      <main className="preview-panel preview-panel--empty">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="sr-only"
          onChange={handleEmptyInputChange}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          className="sr-only"
          onChange={handleEmptyInputChange}
          {...DIRECTORY_INPUT_ATTRS}
        />

        <div
          className={`empty-canvas${emptyDragOver ? ' empty-canvas--active' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setEmptyDragOver(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            setEmptyDragOver(false);
          }}
          onDrop={handleEmptyDrop}
        >
          <div className="empty-canvas__rule" aria-hidden="true" />
          <h1 className="empty-canvas__title">拖入文档，即刻转为 Markdown</h1>
          <p className="empty-canvas__subtitle">
            支持批量拖拽文件与文件夹，或在顶部直接粘贴网页与 YouTube 链接。
          </p>

          <div className="empty-canvas__actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={15} strokeWidth={1.8} />
              <span>选择文件</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => folderInputRef.current?.click()}
            >
              <FolderOpen size={15} strokeWidth={1.8} />
              <span>选择文件夹</span>
            </button>
          </div>

          <div className="empty-canvas__formats" aria-label="支持格式">
            {SUPPORTED_FORMATS.map((fmt) => (
              <span key={fmt} className="format-pill">
                {fmt}
              </span>
            ))}
          </div>
        </div>
      </main>
    );
  }

  const originalMarkdown = detail?.id === job.id ? detail.markdown : '';
  const hasLocalEdit =
    editedMarkdown !== undefined && editedMarkdown !== originalMarkdown;
  const activeMarkdown =
    editedMarkdown !== undefined ? editedMarkdown : originalMarkdown;
  const isDone = job.status === 'done';
  const hasContent = isDone && detail?.id === job.id;

  const displayTitle = job.title || job.name;
  const secondarySubtitle =
    job.title && job.title !== job.name
      ? job.relative_path || job.name
      : job.relative_path && job.relative_path !== job.name
        ? job.relative_path
        : null;

  const fileSizeText = formatFileSize(job.file_size);
  const durationText = formatDuration(job.duration_ms);
  const displayCharCount = hasLocalEdit ? activeMarkdown.length : job.char_count;

  const handleCopyClick = async () => {
    if (!hasContent) return;
    await onCopy(activeMarkdown);
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  const handleDownloadClick = () => {
    if (!isDone) return;
    onDownload(job, hasLocalEdit ? activeMarkdown : undefined);
  };

  return (
    <main className="preview-panel">
      <header className="preview-header">
        <div className="preview-header__info">
          <h2 className="preview-header__title" title={displayTitle}>
            {displayTitle}
          </h2>
          <div className="preview-header__meta">
            <span className="format-tag">{formatTag(job)}</span>
            {secondarySubtitle ? (
              <span className="preview-header__sub" title={secondarySubtitle}>
                {secondarySubtitle}
              </span>
            ) : null}
            {fileSizeText ? <span>{fileSizeText}</span> : null}
            {durationText ? <span>{durationText}</span> : null}
            {isDone ? (
              <span>
                {displayCharCount.toLocaleString('zh-CN')} 字符
                {hasLocalEdit ? ' · 已编辑' : ''}
              </span>
            ) : null}
          </div>
        </div>

        <div className="preview-header__actions">
          <div className="segmented" role="tablist" aria-label="视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'preview'}
              className={`segmented__btn${viewMode === 'preview' ? ' segmented__btn--active' : ''}`}
              onClick={() => setViewMode('preview')}
              disabled={!isDone}
            >
              <Eye size={13} strokeWidth={1.8} />
              <span>渲染预览</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'source'}
              className={`segmented__btn${viewMode === 'source' ? ' segmented__btn--active' : ''}`}
              onClick={() => setViewMode('source')}
              disabled={!isDone}
            >
              <Code2 size={13} strokeWidth={1.8} />
              <span>Markdown 源码</span>
            </button>
          </div>

          <button
            type="button"
            className={`btn btn--secondary btn--sm${copied ? ' btn--copied' : ''}`}
            onClick={handleCopyClick}
            disabled={!hasContent}
          >
            {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.8} />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>

          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={handleDownloadClick}
            disabled={!isDone}
          >
            <Download size={13} strokeWidth={1.8} />
            <span>下载 .md</span>
          </button>

          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => onRetryJob(job.id, job.charset)}
            disabled={job.status === 'running' || job.status === 'queued'}
            title="重新转换"
          >
            <RotateCcw size={13} strokeWidth={1.8} />
            <span>重试</span>
          </button>
        </div>
      </header>

      {job.warning ? (
        <div className="notice-banner notice-banner--warning" role="status">
          <AlertTriangle size={15} className="notice-banner__icon" />
          <div className="notice-banner__text">{job.warning}</div>
        </div>
      ) : null}

      {job.status === 'error' ? (
        <div className="notice-banner notice-banner--error" role="alert">
          <AlertCircle size={15} className="notice-banner__icon" />
          <div className="notice-banner__body">
            <div className="notice-banner__text">
              {job.error || '转换失败，请检查文件格式或尝试更换字符编码。'}
            </div>
            <div className="notice-banner__controls">
              <label className="charset-label" htmlFor="charset-retry-select">
                字符编码
              </label>
              <select
                id="charset-retry-select"
                className="select-input"
                value={selectedCharset}
                onChange={(event) => setSelectedCharset(event.target.value)}
              >
                {CHARSET_OPTIONS.map((option) => (
                  <option key={option.label} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn--danger-outline btn--sm"
                onClick={() => onRetryJob(job.id, selectedCharset || null)}
              >
                <RotateCcw size={12} strokeWidth={1.9} />
                <span>用所选编码重试</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="preview-body">
        {job.status === 'queued' || job.status === 'running' ? (
          <div className="state-stage">
            <div className="state-stage__indicator">
              <Loader2 size={22} className="spin" />
            </div>
            <h3 className="state-stage__title">
              {job.status === 'running' ? '正在转换为 Markdown…' : '正在排队等待处理…'}
            </h3>
            <p className="state-stage__desc">{job.name}</p>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => onCancelJob(job.id)}
            >
              <X size={13} />
              <span>取消转换</span>
            </button>
          </div>
        ) : job.status === 'cancelled' ? (
          <div className="state-stage">
            <div className="state-stage__indicator state-stage__indicator--muted">
              <Ban size={20} strokeWidth={1.7} />
            </div>
            <h3 className="state-stage__title">转换已取消</h3>
            <p className="state-stage__desc">{job.name}</p>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => onRetryJob(job.id, job.charset)}
            >
              <RotateCcw size={13} />
              <span>重新转换</span>
            </button>
          </div>
        ) : job.status === 'error' ? (
          <div className="state-stage">
            <div className="state-stage__indicator state-stage__indicator--error">
              <AlertCircle size={20} strokeWidth={1.7} />
            </div>
            <h3 className="state-stage__title">无法生成 Markdown</h3>
            <p className="state-stage__desc">
              可在上方查看详细错误信息，或切换字符编码后重试。
            </p>
          </div>
        ) : loadingDetail || !hasContent ? (
          <div className="state-stage">
            <div className="state-stage__indicator">
              <Loader2 size={20} className="spin" />
            </div>
            <p className="state-stage__desc">正在载入文档内容…</p>
          </div>
        ) : viewMode === 'preview' ? (
          <div className="preview-scroll">
            <article className="md-prose">
              {activeMarkdown.trim() ? (
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[rehypeKatex, rehypeHighlight]}
                  components={{
                    table: ({ children }) => (
                      <div className="md-table-wrap">
                        <table>{children}</table>
                      </div>
                    ),
                    a: ({ children, href }) => (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {children}
                      </a>
                    ),
                  }}
                >
                  {activeMarkdown}
                </ReactMarkdown>
              ) : (
                <p className="md-empty-note">转换结果为空白内容。</p>
              )}
            </article>
          </div>
        ) : (
          <div className="source-stage">
            <div className="source-stage__bar">
              <span className="source-stage__stats">
                {activeMarkdown.split('\n').length.toLocaleString('zh-CN')} 行 ·{' '}
                {activeMarkdown.length.toLocaleString('zh-CN')} 字符
              </span>
              {hasLocalEdit ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--xs"
                  onClick={() => onResetEdit(job.id)}
                >
                  <Undo2 size={12} />
                  <span>恢复原文</span>
                </button>
              ) : null}
            </div>
            <textarea
              className="source-editor"
              value={activeMarkdown}
              onChange={(event) => onEditMarkdown(job.id, event.target.value)}
              spellCheck={false}
              aria-label="Markdown 源码编辑区"
            />
          </div>
        )}
      </div>
    </main>
  );
}
