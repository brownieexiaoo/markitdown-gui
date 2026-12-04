import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { FileUp, FolderOpen } from 'lucide-react';
import type { DroppedFileItem } from '../types';

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
}

interface WebkitFileSystemFileEntry extends WebkitFileSystemEntry {
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (err: DOMException) => void,
  ) => void;
}

interface WebkitFileSystemDirectoryReader {
  readEntries: (
    successCallback: (entries: WebkitFileSystemEntry[]) => void,
    errorCallback?: (err: DOMException) => void,
  ) => void;
}

interface WebkitFileSystemDirectoryEntry extends WebkitFileSystemEntry {
  createReader: () => WebkitFileSystemDirectoryReader;
}

type DataTransferItemWithEntry = Omit<DataTransferItem, 'webkitGetAsEntry'> & {
  webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
};

const IGNORED_FILENAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

function readFileEntry(entry: WebkitFileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    entry.file(
      (file) => resolve(file),
      () => resolve(null),
    );
  });
}

function readAllDirectoryEntries(
  reader: WebkitFileSystemDirectoryReader,
): Promise<WebkitFileSystemEntry[]> {
  return new Promise((resolve) => {
    const all: WebkitFileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(all);
          } else {
            all.push(...batch);
            readBatch();
          }
        },
        () => resolve(all),
      );
    };
    readBatch();
  });
}

async function traverseEntry(
  entry: WebkitFileSystemEntry,
  fromDirectory: boolean,
): Promise<DroppedFileItem[]> {
  if (entry.isFile) {
    if (fromDirectory && IGNORED_FILENAMES.has(entry.name)) {
      return [];
    }
    const file = await readFileEntry(entry as WebkitFileSystemFileEntry);
    if (!file) return [];
    const normalizedPath = entry.fullPath.replace(/^\/+/, '');
    return [
      {
        file,
        relativePath: fromDirectory && normalizedPath ? normalizedPath : undefined,
      },
    ];
  }

  if (entry.isDirectory) {
    const dirEntry = entry as WebkitFileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    const nested = await Promise.all(children.map((child) => traverseEntry(child, true)));
    return nested.flat();
  }

  return [];
}

export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<DroppedFileItem[]> {
  const items = Array.from(dataTransfer.items || []) as DataTransferItemWithEntry[];
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is WebkitFileSystemEntry => entry !== null);

  if (entries.length > 0) {
    const results = await Promise.all(
      entries.map((entry) => traverseEntry(entry, entry.isDirectory)),
    );
    return results.flat();
  }

  const files = Array.from(dataTransfer.files || []);
  return files.map((file) => ({
    file,
    relativePath: file.webkitRelativePath || undefined,
  }));
}

export function extractFilesFromInput(fileList: FileList | null): DroppedFileItem[] {
  if (!fileList || fileList.length === 0) return [];
  return Array.from(fileList)
    .filter((file) => !IGNORED_FILENAMES.has(file.name))
    .map((file) => ({
      file,
      relativePath: file.webkitRelativePath || undefined,
    }));
}

interface DropZoneProps {
  onFilesSelected: (items: DroppedFileItem[]) => void;
  disabled?: boolean;
}

const DIRECTORY_INPUT_ATTRS = {
  webkitdirectory: '',
  directory: '',
} as Record<string, string>;

export function DropZone({ onFilesSelected, disabled = false }: DropZoneProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    if (disabled) return;

    const items = await extractFilesFromDataTransfer(event.dataTransfer);
    if (items.length > 0) {
      onFilesSelected(items);
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const items = extractFilesFromInput(event.target.files);
    event.target.value = '';
    if (items.length > 0) {
      onFilesSelected(items);
    }
  };

  return (
    <div
      className={`dropzone${isDragOver ? ' dropzone--active' : ''}${disabled ? ' dropzone--disabled' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={handleInputChange}
        disabled={disabled}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={handleInputChange}
        disabled={disabled}
        {...DIRECTORY_INPUT_ATTRS}
      />

      <p className="dropzone__hint">拖入文件或文件夹开始转换</p>
      <div className="dropzone__actions">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled}
        >
          <FileUp size={13} strokeWidth={1.75} />
          <span>选择文件</span>
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => folderInputRef.current?.click()}
          disabled={disabled}
        >
          <FolderOpen size={13} strokeWidth={1.75} />
          <span>选择文件夹</span>
        </button>
      </div>
    </div>
  );
}
