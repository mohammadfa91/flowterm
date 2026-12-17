import React, { useEffect, useMemo, useState } from 'react';
import { DirectoryListing } from '../shared/protocol';
import { getTerminalTransport } from './transport';

interface ExplorerModalProps {
  listing: DirectoryListing;
  onNavigate: (dirPath: string) => void;
  onOpenFile: (filePath: string) => void;
  onCdHere: (dirPath: string) => void;
  onNewTabHere: (dirPath: string) => void;
  onInsertPath: (fullPath: string) => void;
  onRevealInOs: (fullPath: string) => void;
  onClose: () => void;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export const ExplorerModal: React.FC<ExplorerModalProps> = ({
  listing,
  onNavigate,
  onOpenFile,
  onCdHere,
  onNewTabHere,
  onInsertPath,
  onRevealInOs,
  onClose,
}) => {
  const [filterText, setFilterText] = useState('');
  const [pathInput, setPathInput] = useState(listing.dirPath);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  useEffect(() => {
    setFilterText('');
    setPathInput(listing.dirPath);
  }, [listing.dirPath]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const filteredEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) {
      return listing.entries;
    }
    return listing.entries.filter((entry) =>
      entry.name.toLowerCase().includes(q)
    );
  }, [listing.entries, filterText]);

  const handleCopy = (fullPath: string) => {
    void getTerminalTransport().writeClipboard(fullPath);
    setCopiedPath(fullPath);
    setTimeout(() => {
      setCopiedPath((prev) => (prev === fullPath ? null : prev));
    }, 1200);
  };

  return (
    <div
      className="rtl-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Folder Explorer"
    >
      <div
        className="rtl-explorer-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header: Up, Refresh, Breadcrumbs, Close */}
        <div className="rtl-explorer-header">
          <div className="rtl-explorer-nav">
            <button
              type="button"
              className="rtl-icon-btn"
              disabled={!listing.parentPath}
              title="Parent Folder"
              onClick={() => {
                if (listing.parentPath) {
                  onNavigate(listing.parentPath);
                }
              }}
            >
              ↑ Up
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Refresh Folder"
              onClick={() => onNavigate(listing.dirPath)}
            >
              ↻
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Go to ~/ (Home / User folder)"
              onClick={() => onNavigate('~/')}
            >
              ~
            </button>
            <div className="rtl-breadcrumbs" dir="ltr">
              {listing.breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb.path}>
                  {idx > 0 && <span className="rtl-crumb-sep">›</span>}
                  <button
                    type="button"
                    className={`rtl-crumb-btn ${
                      idx === listing.breadcrumbs.length - 1
                        ? 'rtl-crumb-current'
                        : ''
                    }`}
                    onClick={() => onNavigate(crumb.path)}
                  >
                    {crumb.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="rtl-icon-btn"
            title="Close (Esc)"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {/* Direct Path Bar (supports ~/ for Documents on Windows or Home on Linux) */}
        <form
          className="rtl-explorer-pathbar"
          onSubmit={(e) => {
            e.preventDefault();
            const target = pathInput.trim();
            if (target) {
              onNavigate(target);
            }
          }}
        >
          <input
            className="rtl-text-input rtl-explorer-path-input"
            dir="ltr"
            placeholder="Enter path (supports ~/...)"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
          />
          <button type="submit" className="rtl-icon-btn" title="Open path">
            Go
          </button>
        </form>

        {/* Folder Actions & Filter */}
        <div className="rtl-explorer-actions">
          <div className="rtl-explorer-btn-group">
            <button
              type="button"
              className="rtl-send-btn rtl-explorer-primary-btn"
              title={`Change active shell directory to ${listing.dirPath}`}
              onClick={() => onCdHere(listing.dirPath)}
            >
              cd Here
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Open a new terminal editor tab in this folder"
              onClick={() => onNewTabHere(listing.dirPath)}
            >
              New Tab Here
            </button>
            <button
              type="button"
              className="rtl-icon-btn"
              title="Reveal in OS File Explorer"
              onClick={() => onRevealInOs(listing.dirPath)}
            >
              OS Explorer
            </button>
          </div>
          <input
            className="rtl-text-input rtl-explorer-filter"
            dir="auto"
            placeholder="Filter files & folders..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            autoFocus
          />
        </div>

        {/* Directory Listing */}
        <div className="rtl-explorer-list">
          {listing.error ? (
            <div className="rtl-explorer-empty">Error: {listing.error}</div>
          ) : filteredEntries.length === 0 ? (
            <div className="rtl-explorer-empty">
              {listing.entries.length === 0
                ? 'This folder is empty.'
                : 'No matching files or folders.'}
            </div>
          ) : (
            filteredEntries.map((entry) => (
              <div
                key={entry.fullPath}
                className="rtl-explorer-row"
                onClick={() => {
                  if (entry.isDirectory) {
                    onNavigate(entry.fullPath);
                  } else {
                    onOpenFile(entry.fullPath);
                  }
                }}
              >
                <span className="rtl-explorer-icon" aria-hidden="true">
                  {entry.isDirectory ? '📁' : '📄'}
                </span>
                <span className="rtl-explorer-name" dir="auto">
                  {entry.name}
                </span>
                {!entry.isDirectory && entry.size !== undefined && (
                  <span className="rtl-explorer-meta">
                    {formatBytes(entry.size)}
                  </span>
                )}
                <div className="rtl-explorer-row-actions">
                  {entry.isDirectory ? (
                    <>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="cd into this folder"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCdHere(entry.fullPath);
                        }}
                      >
                        cd
                      </button>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Open new terminal tab here"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNewTabHere(entry.fullPath);
                        }}
                      >
                        New Tab
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Insert quoted path into terminal"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInsertPath(entry.fullPath);
                        }}
                      >
                        Insert
                      </button>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Copy full path"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopy(entry.fullPath);
                        }}
                      >
                        {copiedPath === entry.fullPath ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Reveal in OS Explorer"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRevealInOs(entry.fullPath);
                        }}
                      >
                        Reveal
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
