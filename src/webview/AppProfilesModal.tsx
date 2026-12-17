import React, { useEffect, useState } from 'react';
import {
  createTemplateAppProfile,
  sanitizeAppProfiles,
} from '../shared/appProfiles';
import {
  buildFontStack,
  extractPrimaryFontName,
  getButtonId,
} from '../shared/customButtons';
import {
  AppAutoProfile,
  CustomCommandButton,
  DirectionMode,
  InputMode,
  TerminalSettings,
} from '../shared/protocol';

interface AppProfilesModalProps {
  settings: TerminalSettings;
  installedFonts: string[];
  onUpdateSetting: <K extends keyof TerminalSettings>(
    key: K,
    value: TerminalSettings[K]
  ) => void;
  onClose: () => void;
}

export const AppProfilesModal: React.FC<AppProfilesModalProps> = ({
  settings,
  installedFonts,
  onUpdateSetting,
  onClose,
}) => {
  const profiles = settings.appProfiles ?? [];
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [matchProcess, setMatchProcess] = useState('');
  const [matchCwd, setMatchCwd] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [direction, setDirection] = useState<DirectionMode | ''>('');
  const [inputMode, setInputMode] = useState<InputMode | ''>('');
  const [bidiMode, setBidiMode] = useState<'inherit' | 'on' | 'off'>('inherit');
  const [persianFont, setPersianFont] = useState('');
  const [monoFont, setMonoFont] = useState('');
  const [fontSize, setFontSize] = useState('');
  const [lineHeight, setLineHeight] = useState('');
  const [selectedBtnIds, setSelectedBtnIds] = useState<string[]>([]);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonImportOpen, setJsonImportOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');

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

  const resetForm = () => {
    setEditingIdx(null);
    setName('');
    setMatchProcess('');
    setMatchCwd('');
    setEnabled(true);
    setDirection('');
    setInputMode('');
    setBidiMode('inherit');
    setPersianFont('');
    setMonoFont('');
    setFontSize('');
    setLineHeight('');
    setSelectedBtnIds([]);
  };

  const loadForEdit = (p: AppAutoProfile, idx: number) => {
    setEditingIdx(idx);
    setName(p.name);
    setMatchProcess(p.matchProcess);
    setMatchCwd(p.matchCwd ?? '');
    setEnabled(p.enabled !== false);
    setDirection(p.direction ?? '');
    setInputMode(p.inputMode ?? '');
    setBidiMode(
      p.bidiIsolateTokens === true
        ? 'on'
        : p.bidiIsolateTokens === false
          ? 'off'
          : 'inherit'
    );
    setPersianFont(
      p.persianFontFamily ? extractPrimaryFontName(p.persianFontFamily) : ''
    );
    setMonoFont(p.monoFontFamily ? extractPrimaryFontName(p.monoFontFamily) : '');
    setFontSize(p.fontSize !== undefined ? String(p.fontSize) : '');
    setLineHeight(p.lineHeight !== undefined ? String(p.lineHeight) : '');
    setSelectedBtnIds(p.visibleButtonIds ?? []);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanMatch = matchProcess.trim();
    if (!cleanName || (!cleanMatch && !matchCwd.trim())) {
      return;
    }

    const parsedSize = fontSize.trim() ? Number(fontSize) : NaN;
    const parsedLine = lineHeight.trim() ? Number(lineHeight) : NaN;
    const existingId =
      editingIdx !== null ? profiles[editingIdx]?.id : undefined;

    const nextProfile: AppAutoProfile = {
      id: existingId || `profile-${Date.now()}`,
      name: cleanName,
      enabled,
      matchProcess: cleanMatch,
      ...(matchCwd.trim() ? { matchCwd: matchCwd.trim() } : {}),
      ...(direction ? { direction } : {}),
      ...(inputMode ? { inputMode } : {}),
      ...(bidiMode !== 'inherit'
        ? { bidiIsolateTokens: bidiMode === 'on' }
        : {}),
      ...(persianFont.trim()
        ? { persianFontFamily: buildFontStack(persianFont, 'persian') }
        : {}),
      ...(monoFont.trim()
        ? { monoFontFamily: buildFontStack(monoFont, 'mono') }
        : {}),
      ...(Number.isFinite(parsedSize)
        ? { fontSize: Math.max(10, Math.min(28, parsedSize)) }
        : {}),
      ...(Number.isFinite(parsedLine)
        ? {
            lineHeight: Number(
              Math.max(1.0, Math.min(2.5, parsedLine)).toFixed(2)
            ),
          }
        : {}),
      ...(selectedBtnIds.length > 0
        ? { visibleButtonIds: selectedBtnIds }
        : {}),
    };

    if (editingIdx !== null && editingIdx >= 0 && editingIdx < profiles.length) {
      const next = profiles.map((p, i) => (i === editingIdx ? nextProfile : p));
      onUpdateSetting('appProfiles', next);
    } else {
      onUpdateSetting('appProfiles', [...profiles, nextProfile]);
    }
    resetForm();
  };

  const addTemplate = (kind: 'agy' | 'python' | 'ssh') => {
    const tpl = createTemplateAppProfile(kind);
    onUpdateSetting('appProfiles', [...profiles, tpl]);
  };

  const toggleButtonFilter = (btnId: string) => {
    setSelectedBtnIds((prev) =>
      prev.includes(btnId)
        ? prev.filter((id) => id !== btnId)
        : [...prev, btnId]
    );
  };

  return (
    <div
      className="rtl-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="App Auto Profiles and Notifications"
    >
      <div
        className="rtl-explorer-modal rtl-profiles-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rtl-explorer-header">
          <div className="rtl-runner-title-group">
            <span className="rtl-runner-title">
              App Auto-Profiles & Shared Preferences
            </span>
            <span className="rtl-shell-badge">
              Synced across Desktop & VS Code (~/.flowterm/config.json)
            </span>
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

        <div className="rtl-profiles-body">
          {/* Notification Settings */}
          <div className="rtl-profiles-section">
            <div className="rtl-profiles-section-header">
              <span>Notifications</span>
            </div>
            <div className="rtl-profiles-notif-row">
              <label className="rtl-inline-field">
                <span>Long command alert after (sec, 0 = off):</span>
                <input
                  type="number"
                  min={0}
                  max={3600}
                  className="rtl-text-input rtl-num-input"
                  value={settings.toastOnLongCommandSec ?? 10}
                  onChange={(e) =>
                    onUpdateSetting(
                      'toastOnLongCommandSec',
                      Math.max(0, Math.min(3600, Number(e.target.value) || 0))
                    )
                  }
                />
              </label>
              <label className="rtl-checkbox-row">
                <input
                  type="checkbox"
                  checked={settings.toastOnRunnerEvents !== false}
                  onChange={(e) =>
                    onUpdateSetting('toastOnRunnerEvents', e.target.checked)
                  }
                />
                <span>Notify on runner dev-server URL & exit</span>
              </label>
            </div>
          </div>

          {/* Starter Templates + JSON Import/Export */}
          <div className="rtl-profiles-toolbar">
            <div className="rtl-explorer-btn-group">
              <button
                type="button"
                className="rtl-icon-btn"
                onClick={() => addTemplate('agy')}
              >
                + Antigravity (agy)
              </button>
              <button
                type="button"
                className="rtl-icon-btn"
                onClick={() => addTemplate('python')}
              >
                + Python / Logs
              </button>
              <button
                type="button"
                className="rtl-icon-btn"
                onClick={() => addTemplate('ssh')}
              >
                + SSH / Remote
              </button>
            </div>
            <div className="rtl-explorer-btn-group">
              <button
                type="button"
                className="rtl-icon-btn"
                onClick={() => {
                  setJsonError(null);
                  setJsonText(JSON.stringify(profiles, null, 2));
                  setJsonImportOpen((v) => !v);
                }}
              >
                {jsonImportOpen ? 'Hide JSON' : 'Import / Export JSON'}
              </button>
            </div>
          </div>

          {jsonImportOpen && (
            <div className="rtl-profiles-section">
              <textarea
                rows={5}
                className="rtl-text-input rtl-cmd-textarea"
                dir="ltr"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
              />
              {jsonError && <div className="rtl-json-error">{jsonError}</div>}
              <div className="rtl-form-actions">
                <button
                  type="button"
                  className="rtl-send-btn"
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(jsonText);
                      const cleaned = sanitizeAppProfiles(parsed);
                      onUpdateSetting('appProfiles', cleaned);
                      setJsonError(null);
                      setJsonImportOpen(false);
                    } catch (err) {
                      setJsonError(
                        err instanceof Error ? err.message : 'Invalid JSON'
                      );
                    }
                  }}
                >
                  Apply JSON Profiles
                </button>
                <button
                  type="button"
                  className="rtl-secondary-btn"
                  onClick={() => setJsonImportOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
          )}

          {/* Configured Profiles List */}
          {profiles.length > 0 && (
            <div className="rtl-profiles-section">
              <div className="rtl-profiles-section-header">
                <span>Active Auto-Profile Rules ({profiles.length})</span>
              </div>
              <div className="rtl-profiles-list">
                {profiles.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`rtl-btn-list-item ${
                      editingIdx === idx ? 'rtl-btn-list-item-editing' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={p.enabled !== false}
                      title="Enable or disable rule"
                      onChange={(e) => {
                        const next = profiles.map((item, i) =>
                          i === idx ? { ...item, enabled: e.target.checked } : item
                        );
                        onUpdateSetting('appProfiles', next);
                      }}
                    />
                    <div className="rtl-btn-meta">
                      <span className="rtl-btn-name">{p.name}</span>
                      <span className="rtl-btn-cmd">
                        Match: {p.matchProcess || '*'}
                        {p.matchCwd ? ` | CWD: ${p.matchCwd}` : ''}
                        {p.direction ? ` | ${p.direction.toUpperCase()}` : ''}
                        {p.inputMode ? ` | ${p.inputMode}` : ''}
                        {p.lineHeight ? ` | LH ${p.lineHeight}` : ''}
                        {p.visibleButtonIds?.length
                          ? ` | ${p.visibleButtonIds.length} buttons`
                          : ''}
                      </span>
                    </div>
                    <div className="rtl-btn-item-actions">
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Edit rule"
                        onClick={() => loadForEdit(p, idx)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="rtl-icon-btn"
                        title="Delete rule"
                        onClick={() => {
                          onUpdateSetting(
                            'appProfiles',
                            profiles.filter((_, i) => i !== idx)
                          );
                          if (editingIdx === idx) {
                            resetForm();
                          }
                        }}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Add / Edit Rule Form */}
          <form className="rtl-profiles-section" onSubmit={handleSaveProfile}>
            <div className="rtl-profiles-section-header">
              <span>
                {editingIdx !== null
                  ? 'Edit Auto-Profile Rule'
                  : 'New Auto-Profile Rule'}
              </span>
            </div>

            <div className="rtl-profiles-grid">
              <label className="rtl-setting-row">
                <span>Profile Name</span>
                <input
                  className="rtl-text-input"
                  placeholder="e.g. Antigravity CLI"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>

              <label className="rtl-setting-row">
                <span>Match Command / App (comma separated)</span>
                <input
                  className="rtl-text-input"
                  dir="ltr"
                  placeholder="e.g. agy, agy.cmd, claude"
                  value={matchProcess}
                  onChange={(e) => setMatchProcess(e.target.value)}
                />
              </label>

              <label className="rtl-setting-row">
                <span>Optional Folder Filter (substring)</span>
                <input
                  className="rtl-text-input"
                  dir="ltr"
                  placeholder="e.g. Project\\AI"
                  value={matchCwd}
                  onChange={(e) => setMatchCwd(e.target.value)}
                />
              </label>

              <label className="rtl-setting-row">
                <span>Direction Override</span>
                <select
                  className="rtl-select"
                  value={direction}
                  onChange={(e) =>
                    setDirection(e.target.value as DirectionMode | '')
                  }
                >
                  <option value="">Inherit</option>
                  <option value="auto">Auto</option>
                  <option value="rtl">RTL</option>
                  <option value="ltr">LTR</option>
                </select>
              </label>

              <label className="rtl-setting-row">
                <span>Input Mode Override</span>
                <select
                  className="rtl-select"
                  value={inputMode}
                  onChange={(e) =>
                    setInputMode(e.target.value as InputMode | '')
                  }
                >
                  <option value="">Inherit</option>
                  <option value="direct">Direct PTY</option>
                  <option value="composer">Composer</option>
                </select>
              </label>

              <label className="rtl-setting-row">
                <span>BiDi Token Isolation</span>
                <select
                  className="rtl-select"
                  value={bidiMode}
                  onChange={(e) =>
                    setBidiMode(e.target.value as 'inherit' | 'on' | 'off')
                  }
                >
                  <option value="inherit">Inherit</option>
                  <option value="on">Enabled</option>
                  <option value="off">Disabled</option>
                </select>
              </label>

              <label className="rtl-setting-row">
                <span>Persian Font Override</span>
                <select
                  className="rtl-select"
                  value={persianFont}
                  onChange={(e) => setPersianFont(e.target.value)}
                >
                  <option value="">Inherit</option>
                  <option value="Vazir">Vazir</option>
                  {installedFonts
                    .filter((f) => f !== 'Vazir')
                    .map((font) => (
                      <option key={`p-${font}`} value={font}>
                        {font}
                      </option>
                    ))}
                </select>
              </label>

              <label className="rtl-setting-row">
                <span>English / Code Font Override</span>
                <select
                  className="rtl-select"
                  value={monoFont}
                  onChange={(e) => setMonoFont(e.target.value)}
                >
                  <option value="">Inherit</option>
                  {installedFonts.map((font) => (
                    <option key={`m-${font}`} value={font}>
                      {font}
                    </option>
                  ))}
                </select>
              </label>

              <label className="rtl-setting-row">
                <span>Font Size (px, optional)</span>
                <input
                  type="number"
                  min={10}
                  max={28}
                  className="rtl-text-input"
                  placeholder="Inherit"
                  value={fontSize}
                  onChange={(e) => setFontSize(e.target.value)}
                />
              </label>

              <label className="rtl-setting-row">
                <span>Line Height (optional)</span>
                <input
                  type="number"
                  min={1.0}
                  max={2.5}
                  step={0.05}
                  className="rtl-text-input"
                  placeholder="Inherit"
                  value={lineHeight}
                  onChange={(e) => setLineHeight(e.target.value)}
                />
              </label>
            </div>

            {settings.customButtons.length > 0 && (
              <div className="rtl-setting-row">
                <span>
                  Show Only Selected Right-Dock Buttons When Matched (leave
                  unchecked to show all)
                </span>
                <div className="rtl-profile-btn-chips">
                  {settings.customButtons.map(
                    (btn: CustomCommandButton, i: number) => {
                      const bid = getButtonId(btn, i);
                      const checked = selectedBtnIds.includes(bid);
                      return (
                        <label key={bid} className="rtl-profile-btn-chip">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleButtonFilter(bid)}
                          />
                          <span>{btn.label}</span>
                        </label>
                      );
                    }
                  )}
                </div>
              </div>
            )}

            <div className="rtl-form-actions">
              <button
                type="submit"
                className="rtl-send-btn"
                style={{ flex: 1 }}
                disabled={!name.trim() || (!matchProcess.trim() && !matchCwd.trim())}
              >
                {editingIdx !== null ? 'Save Profile' : 'Add Profile'}
              </button>
              {editingIdx !== null && (
                <button
                  type="button"
                  className="rtl-secondary-btn"
                  onClick={resetForm}
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                className="rtl-secondary-btn"
                onClick={onClose}
              >
                Close
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
