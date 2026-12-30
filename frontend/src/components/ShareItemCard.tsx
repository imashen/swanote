import { useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileCode,
  FileText,
  Film,
  Flame,
  Image as ImageIcon,
  Lock,
  Music,
  Pin,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  ApiError,
  accessTextItem,
  downloadFileItem,
  fetchFilePreviewBlob,
  updateItemPolicy,
} from '../api/client';
import type { DeleteMode, ItemDTO, ItemDeletePolicy } from '../types/clipboard';
import { MESSAGES, type Lang } from '../i18n/messages';

export interface ImagePreviewData {
  url: string;
  fileName: string;
  sizeBytes: number;
}

interface ShareItemCardProps {
  lang: Lang;
  code: string;
  item: ItemDTO;
  roomDeleteMode: DeleteMode;
  isOwner: boolean;
  isUploader: boolean;
  copied: boolean;
  removing?: boolean;
  onCopy: (id: string, text: string, label: string) => void;
  onDelete: (item: ItemDTO) => void;
  onChanged: () => void;
  onOpenImagePreview?: (preview: ImagePreviewData) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  renderSafeText: (text: string) => React.ReactNode;
  formatBytes: (bytes: number) => string;
  formatTime: (ts: number) => string;
}

const SAFE_PREVIEW_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function isPreviewableImage(item: ItemDTO): boolean {
  if (item.kind !== 'file') return false;
  const mime = (item.mime_type || '').toLowerCase().split(';')[0].trim();
  if (SAFE_PREVIEW_MIMES.has(mime)) return true;
  if (mime === 'image/svg+xml') return false;
  const lower = (item.file_name || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif)$/.test(lower);
}

function FileCategoryIcon({ mimeType, fileName }: { mimeType?: string; fileName?: string }) {
  const mime = (mimeType || '').toLowerCase();
  const name = (fileName || '').toLowerCase();

  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|ico)$/.test(name)) {
    return <ImageIcon size={15} className="file-ico" aria-hidden="true" />;
  }
  if (
    mime.includes('zip') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('7z') ||
    mime.includes('rar') ||
    /\.(zip|tar|gz|tgz|bz2|7z|rar|xz)$/.test(name)
  ) {
    return <FileArchive size={15} className="file-ico" aria-hidden="true" />;
  }
  if (
    mime.startsWith('video/') ||
    /\.(mp4|webm|mov|mkv|avi)$/.test(name)
  ) {
    return <Film size={15} className="file-ico" aria-hidden="true" />;
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|ogg|flac|m4a|aac)$/.test(name)
  ) {
    return <Music size={15} className="file-ico" aria-hidden="true" />;
  }
  if (
    mime.includes('json') ||
    mime.includes('javascript') ||
    mime.includes('xml') ||
    /\.(json|js|mjs|ts|tsx|jsx|go|py|rs|java|c|cpp|h|css|scss|html|md|yaml|yml|toml|sh|sql)$/.test(
      name,
    )
  ) {
    return <FileCode size={15} className="file-ico" aria-hidden="true" />;
  }
  return <FileText size={15} className="file-ico" aria-hidden="true" />;
}

export function ShareItemCard({
  lang,
  code,
  item,
  roomDeleteMode,
  isOwner,
  isUploader,
  copied,
  removing = false,
  onCopy,
  onDelete,
  onChanged,
  onOpenImagePreview,
  onToast,
  renderSafeText,
  formatBytes,
  formatTime,
}: ShareItemCardProps) {
  const [revealedText, setRevealedText] = useState<string | null>(null);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockPwd, setUnlockPwd] = useState('');
  const [unlockErr, setUnlockErr] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [expandedText, setExpandedText] = useState(false);

  // Per-item policy editor
  const [editOpen, setEditOpen] = useState(false);
  const [editDelete, setEditDelete] = useState<ItemDeletePolicy>(item.delete_policy);
  const [editMaxAccess, setEditMaxAccess] = useState<number>(item.max_access);
  const [editPinned, setEditPinned] = useState<boolean>(item.pinned);
  const [editPwd, setEditPwd] = useState('');
  const [saving, setSaving] = useState(false);
  const t = MESSAGES[lang].item;
  const tc = MESSAGES[lang];

  const canManage = isOwner || isUploader;
  const effectiveDeleteMode =
    item.delete_policy === 'inherit' ? roomDeleteMode : item.delete_policy;
  const canDelete = canManage || effectiveDeleteMode === 'anyone';

  const remaining = item.max_access > 0 ? Math.max(0, item.max_access - item.access_count) : null;
  const canPreviewImage =
    item.kind === 'file' &&
    isPreviewableImage(item) &&
    !item.password_protected &&
    item.max_access === 0 &&
    Boolean(onOpenImagePreview);

  const toggleEdit = () => {
    if (!editOpen) {
      setEditDelete(item.delete_policy);
      setEditMaxAccess(item.max_access);
      setEditPinned(item.pinned);
      setEditPwd('');
    }
    setEditOpen((v) => !v);
  };

  const handleSavePolicy = async (clearPassword = false) => {
    setSaving(true);
    try {
      await updateItemPolicy(code, item.id, {
        delete_policy: editDelete,
        max_access: editMaxAccess,
        pinned: editPinned,
        password: clearPassword ? undefined : editPwd.trim() || undefined,
        clear_password: clearPassword || undefined,
      });
      setEditPwd('');
      setEditOpen(false);
      onToast(clearPassword ? t.clearedPwdToast : t.updatedPolicyToast, 'success');
      onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.updatePolicyFail, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRevealText = async (e?: FormEvent) => {
    e?.preventDefault();
    if (unlocking) return;
    setUnlocking(true);
    setUnlockErr('');
    try {
      const res = await accessTextItem(
        code,
        item.id,
        item.password_protected ? unlockPwd : undefined,
      );
      setRevealedText(res.content);
      setUnlockPwd('');
      setUnlockOpen(false);
      if (res.burned) {
        onToast(t.burnedTextToast, 'info');
      }
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUnlockErr(t.wrongPwd);
        setShakeKey((k) => k + 1);
      } else {
        setUnlockErr(err instanceof Error ? err.message : t.readFail);
      }
    } finally {
      setUnlocking(false);
    }
  };

  const handleDownload = async (pwd?: string) => {
    if (item.password_protected && pwd === undefined) {
      setUnlockOpen((v) => !v);
      setUnlockErr('');
      return;
    }
    setUnlocking(true);
    setUnlockErr('');
    try {
      const { burned } = await downloadFileItem(
        code,
        item.id,
        item.file_name || 'download.bin',
        pwd,
      );
      setUnlockPwd('');
      setUnlockOpen(false);
      if (burned) {
        onToast(t.burnedFileToast, 'info');
      }
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUnlockErr(t.wrongPwd);
        setShakeKey((k) => k + 1);
      } else {
        onToast(err instanceof Error ? err.message : t.downloadFail, 'error');
      }
    } finally {
      setUnlocking(false);
    }
  };

  const handlePreviewImage = async () => {
    if (!onOpenImagePreview || previewing) return;
    setPreviewing(true);
    try {
      const { blob } = await fetchFilePreviewBlob(code, item.id);
      const url = URL.createObjectURL(blob);
      onOpenImagePreview({
        url,
        fileName: item.file_name || 'image',
        sizeBytes: item.size_bytes,
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.previewFail, 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const showTextContent = item.kind === 'text' && (!item.content_locked || revealedText !== null);
  const textToShow = revealedText !== null ? revealedText : item.content ?? '';
  const lineCount = showTextContent ? textToShow.split('\n').length : 0;
  const isLongText = showTextContent && (textToShow.length > 600 || lineCount > 10);

  return (
    <article className={`stream-item ${item.pinned ? 'is-pinned' : ''} ${removing ? 'is-removing' : ''}`}>
      <div className="stream-head">
        <span className={`art-badge ${item.kind === 'file' ? 'ok' : ''}`}>
          {item.kind === 'file' ? t.file : t.text}
        </span>

        {item.pinned && (
          <span className="art-badge accent">
            <Pin size={10} /> {t.pinned}
          </span>
        )}
        {item.password_protected && (
          <span className="art-badge warn-badge">
            <Lock size={10} /> {t.independentPwd}
          </span>
        )}
        {remaining !== null && (
          <span className="art-badge warn-badge">
            <Flame size={10} /> {item.max_access === 1 ? t.burnOnce : t.leftCount(remaining, item.max_access)}
          </span>
        )}
        {item.delete_policy === 'owner_only' && (
          <span className="art-badge">{t.onlySelfDel}</span>
        )}
        {item.delete_policy === 'anyone' && (
          <span className="art-badge">{t.anyoneDel}</span>
        )}

        <span className="mono-cap muted-cap">
          {formatBytes(item.size_bytes)} · {formatTime(item.created_at)}
        </span>

        <div className="stream-actions">
          {item.kind === 'text' && showTextContent && (
            <button
              type="button"
              className="art-pill-btn art-pill-btn-xs"
              onClick={() => onCopy(item.id, textToShow, tc.toastCopiedText)}
            >
              {copied ? <Check size={12} className="ico-pop" /> : <Copy size={12} />}
              <span>{copied ? t.copied : t.copy}</span>
            </button>
          )}
          {canPreviewImage && (
            <button
              type="button"
              className="art-pill-btn art-pill-btn-xs"
              onClick={() => void handlePreviewImage()}
              disabled={previewing}
            >
              <Eye size={12} />
              <span>{previewing ? t.loading : t.preview}</span>
            </button>
          )}
          {item.kind === 'file' && (
            <button
              type="button"
              className="art-pill-btn art-pill-btn-xs"
              onClick={() => void handleDownload()}
              disabled={unlocking}
            >
              {item.password_protected ? <Lock size={11} /> : <Download size={12} />}
              <span>{item.max_access === 1 ? t.downloadAndBurn : t.download}</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              className={`art-icon-btn ${editOpen ? 'is-on' : ''}`}
              onClick={toggleEdit}
              aria-label={t.policyAria}
              title={t.policyTitle}
            >
              <SlidersHorizontal size={13} />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="art-icon-btn danger"
              onClick={() => onDelete(item)}
              aria-label={t.deleteAria}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Item Body */}
      {item.kind === 'text' ? (
        showTextContent ? (
          <div className={`stream-pre-wrap ${isLongText && !expandedText ? 'is-clamped' : ''}`}>
            <pre className="stream-pre">{renderSafeText(textToShow)}</pre>
            {isLongText && !expandedText && <div className="stream-pre-fade" aria-hidden="true" />}
            {isLongText && (
              <button
                type="button"
                className="text-action expand-text-btn"
                onClick={() => setExpandedText((v) => !v)}
              >
                <ChevronDown size={12} className={`chevron-rot ${expandedText ? 'open' : ''}`} />
                <span>{expandedText ? t.collapse : t.expandAll(lineCount)}</span>
              </button>
            )}
          </div>
        ) : (
          <form
            key={shakeKey}
            className={`item-lock-box ${shakeKey > 0 ? 'is-shaking' : ''}`}
            onSubmit={(e) => void handleRevealText(e)}
          >
            <span className="muted small-note">
              {item.password_protected ? <Lock size={12} /> : <Flame size={12} />}
              <span>
                {item.password_protected && item.max_access === 1
                  ? t.lockPwdAndBurn
                  : item.password_protected
                    ? t.lockPwdOnly
                    : t.lockCountOnly(item.max_access, remaining ?? 0)}
              </span>
            </span>
            <div className="item-lock-row">
              {item.password_protected && (
                <input
                  type="password"
                  className="art-input art-input-sm"
                  placeholder={t.pwdInputPlaceholder}
                  value={unlockPwd}
                  onChange={(e) => setUnlockPwd(e.target.value)}
                />
              )}
              <button
                type="submit"
                className="art-pill-cta art-pill-cta-xs"
                disabled={unlocking || (item.password_protected && !unlockPwd)}
              >
                <Eye size={12} />
                <span>{item.max_access === 1 ? t.revealAndBurn : t.reveal}</span>
              </button>
            </div>
            {unlockErr && <p className="form-error">{unlockErr}</p>}
          </form>
        )
      ) : (
        <>
          <div className="file-row">
            <FileCategoryIcon mimeType={item.mime_type} fileName={item.file_name} />
            <strong>{item.file_name}</strong>
            <span className="mono-cap muted-cap">{item.mime_type}</span>
          </div>
          {item.password_protected && unlockOpen && (
            <form
              key={shakeKey}
              className={`item-lock-box ${shakeKey > 0 ? 'is-shaking' : ''}`}
              onSubmit={(e) => {
                e.preventDefault();
                void handleDownload(unlockPwd);
              }}
            >
              <div className="item-lock-row">
                <input
                  type="password"
                  className="art-input art-input-sm"
                  placeholder={t.filePwdPlaceholder}
                  value={unlockPwd}
                  onChange={(e) => setUnlockPwd(e.target.value)}
                  autoFocus
                />
                <button
                  type="submit"
                  className="art-pill-cta art-pill-cta-xs"
                  disabled={unlocking || !unlockPwd}
                >
                  <Download size={12} />
                  <span>{t.verifyDownload}</span>
                </button>
              </div>
              {unlockErr && <p className="form-error">{unlockErr}</p>}
            </form>
          )}
        </>
      )}

      {/* Smooth Per-Item Policy Editor */}
      {canManage && (
        <div className={`settings-collapse ${editOpen ? 'open' : ''}`} aria-hidden={!editOpen}>
          <div className="settings-collapse-inner">
            <div className="item-policy-box">
              <div className="policy-grid">
                <div className="opt-group">
                  <span className="label-serif">{t.deletePermLabel}</span>
                  <div className="art-seg seg-3">
                    <button
                      type="button"
                      tabIndex={editOpen ? 0 : -1}
                      className={editDelete === 'inherit' ? 'active' : ''}
                      onClick={() => setEditDelete('inherit')}
                    >
                      {t.followRoom}
                    </button>
                    <button
                      type="button"
                      tabIndex={editOpen ? 0 : -1}
                      className={editDelete === 'owner_only' ? 'active' : ''}
                      onClick={() => setEditDelete('owner_only')}
                    >
                      {t.onlySelf}
                    </button>
                    <button
                      type="button"
                      tabIndex={editOpen ? 0 : -1}
                      className={editDelete === 'anyone' ? 'active' : ''}
                      onClick={() => setEditDelete('anyone')}
                    >
                      {t.everyone}
                    </button>
                  </div>
                </div>

                <div className="opt-group">
                  <span className="label-serif">{t.accessLimitLabel}</span>
                  <div className="art-seg seg-4">
                    {[0, 1, 3, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        tabIndex={editOpen ? 0 : -1}
                        className={editMaxAccess === n ? 'active' : ''}
                        onClick={() => setEditMaxAccess(n)}
                      >
                        {n === 0 ? t.unlimited : n === 1 ? t.burnOnceShort : t.timesShort(n)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="policy-bottom-row">
                <input
                  type="password"
                  tabIndex={editOpen ? 0 : -1}
                  className="art-input art-input-sm"
                  placeholder={item.password_protected ? t.pwdOverridePlaceholder : t.pwdOptionalPlaceholder}
                  value={editPwd}
                  onChange={(e) => setEditPwd(e.target.value)}
                  maxLength={72}
                  autoComplete="new-password"
                />

                <button
                  type="button"
                  tabIndex={editOpen ? 0 : -1}
                  className={`art-pill-btn art-pill-btn-xs ${editPinned ? 'is-active' : ''}`}
                  onClick={() => setEditPinned((v) => !v)}
                >
                  <Pin size={11} />
                  <span>{editPinned ? t.pinnedBtn : t.pinBtn}</span>
                </button>

                {item.password_protected && (
                  <button
                    type="button"
                    tabIndex={editOpen ? 0 : -1}
                    className="art-pill-btn art-pill-btn-xs"
                    disabled={saving}
                    onClick={() => void handleSavePolicy(true)}
                  >
                    {t.clearPwdBtn}
                  </button>
                )}

                <button
                  type="button"
                  tabIndex={editOpen ? 0 : -1}
                  className="art-pill-cta art-pill-cta-xs"
                  disabled={saving}
                  onClick={() => void handleSavePolicy(false)}
                >
                  {t.saveBtn}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
