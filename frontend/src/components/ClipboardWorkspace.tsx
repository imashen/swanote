import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import QRCode from 'qrcode';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileText,
  Laptop,
  Link2,
  Lock,
  Maximize2,
  Moon,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Smartphone,
  Sun,
  Tablet,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import {
  ApiError,
  addTextItem,
  clearRoomSession,
  createRoom,
  deleteItem,
  deleteRoom,
  formatCode,
  getActiveHomeCode,
  getItemTokens,
  getRoom,
  normalizeCode,
  releaseEmptyRoom,
  setActiveHomeCode,
  setRoomPassword,
  updateRoomSettings,
  uploadFileItem,
} from '../api/client';
import { useLanPeers, type LanPeer } from '../lan/useLanPeers';
import { ShareItemCard, type ImagePreviewData } from './ShareItemCard';
import type { SplashPhase } from './SplashIntro';
import type {
  DeleteMode,
  GetRoomResponse,
  ItemDTO,
  ItemDeletePolicy,
  ItemPolicyInput,
  WriteMode,
} from '../types/clipboard';
import type { Theme } from '../App';
import { MESSAGES, type Lang } from '../i18n/messages';

type WorkspaceMode = 'share' | 'lan';

interface ClipboardWorkspaceProps {
  theme: Theme;
  onToggleTheme: () => void;
  lang: Lang;
  onToggleLang: () => void;
  routeCode: string | null;
  onGoHome: () => void;
  onOpenCode: (code: string) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  onInitialReady?: () => void;
  hideBrandLogo?: boolean;
  splashPhase?: SplashPhase;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bps: number): string {
  if (!bps || bps < 1024) return '0 KB/s';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatTime(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleTimeString(lang === 'en' ? 'en-US' : 'zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function renderSafeText(text: string) {
  const urlRe = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRe);
  return parts.map((part, i) => {
    if (part.startsWith('http://') || part.startsWith('https://')) {
      return (
        <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="safe-link">
          {part}
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function DeviceIcon({ type, size = 15 }: { type: LanPeer['device_type']; size?: number }) {
  if (type === 'mobile') return <Smartphone size={size} />;
  if (type === 'tablet') return <Tablet size={size} />;
  return <Laptop size={size} />;
}

// Isolated 1-second timer so the entire workspace doesn't re-render every second.
function RoomTimer({
  expiresAt,
  clockOffset,
  hasContent,
  lang,
}: {
  expiresAt: number;
  clockOffset: number;
  hasContent: boolean;
  lang: Lang;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const t = MESSAGES[lang];

  useEffect(() => {
    if (!hasContent) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasContent, expiresAt]);

  if (!hasContent) {
    return (
      <div className="timer-line idle">
        <Clock size={12} />
        <span>{t.timerIdle}</span>
      </div>
    );
  }

  const remainingMs = expiresAt - (nowMs + clockOffset);
  const timerTone = remainingMs < 60_000 ? 'danger' : remainingMs < 180_000 ? 'warning' : 'success';
  return (
    <div className={`timer-line ${timerTone}`}>
      <Clock size={12} />
      <span>{remainingMs > 0 ? t.timerBurningIn(formatCountdown(remainingMs)) : t.timerExpiring}</span>
    </div>
  );
}

export function ClipboardWorkspace({
  theme,
  onToggleTheme,
  lang,
  onToggleLang,
  routeCode,
  onGoHome,
  onOpenCode,
  onToast,
  onInitialReady,
  hideBrandLogo = false,
  splashPhase = 'done',
}: ClipboardWorkspaceProps) {
  const t = MESSAGES[lang];
  const [mode, setMode] = useState<WorkspaceMode>('share');

  // Share-code room state
  const [activeCode, setActiveCode] = useState<string>('');
  const [data, setData] = useState<GetRoomResponse | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const readyFiredRef = useRef(false);

  useEffect(() => {
    if (!loading && !readyFiredRef.current) {
      readyFiredRef.current = true;
      onInitialReady?.();
    }
  }, [loading, onInitialReady]);
  const [refreshing, setRefreshing] = useState(false);
  const [notFoundMsg, setNotFoundMsg] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Join by code input inside header pill
  const [joinInput, setJoinInput] = useState('');

  // Password gate
  const [needsPassword, setNeedsPassword] = useState(false);
  const [pwdInput, setPwdInput] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdShakeKey, setPwdShakeKey] = useState(0);

  // Separate drafts for clean mutual exclusion
  const [shareDraft, setShareDraft] = useState('');
  const [lanDraft, setLanDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [draggingCanvas, setDraggingCanvas] = useState(false);
  const [dragPeerId, setDragPeerId] = useState<string | null>(null);
  const [selectedPeers, setSelectedPeers] = useState<string[]>([]);
  const [removingIds, setRemovingIds] = useState<Record<string, boolean>>({});
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState<ImagePreviewData | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const peerFileInputRef = useRef<HTMLInputElement | null>(null);
  const targetPeerForFileRef = useRef<string | null>(null);
  const shareTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lanTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragCounterRef = useRef(0);
  const imagePreviewUrlRef = useRef<string | null>(null);

  // Sliding pill indicator refs for 2-tab mode switcher
  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<WorkspaceMode, HTMLButtonElement | null>>({
    share: null,
    lan: null,
  });
  const [thumbStyle, setThumbStyle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 4,
    width: 0,
    ready: false,
  });

  // Room & per-item upload policy panel (integrated inside SHARE CODE WORKSPACE)
  const [showSettings, setShowSettings] = useState(false);
  const [settingWrite, setSettingWrite] = useState<WriteMode>('collaborative');
  const [settingDelete, setSettingDelete] = useState<DeleteMode>('owner_only');
  const [settingPwd, setSettingPwd] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Per-item upload preset rules
  const [presetDelete, setPresetDelete] = useState<ItemDeletePolicy>('inherit');
  const [presetMaxAccess, setPresetMaxAccess] = useState<number>(0);
  const [presetPwd, setPresetPwd] = useState('');
  const [presetPinned, setPresetPinned] = useState(false);

  // Device alias editing
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasDraft, setAliasDraft] = useState('');

  // Action feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmBurn, setConfirmBurn] = useState(false);
  const [burning, setBurning] = useState(false);
  const [rotating, setRotating] = useState(false);

  const initPromiseRef = useRef<Promise<void> | null>(null);
  const dataRef = useRef<GetRoomResponse | null>(null);
  const lastSyncRef = useRef<number>(0);
  dataRef.current = data;

  const isHomeMode = routeCode === null;

  const lan = useLanPeers({ lang, onToast });

  useEffect(() => {
    setSelectedPeers((prev) => prev.filter((id) => lan.peers.some((p) => p.id === id)));
  }, [lan.peers]);

  const measureThumb = useCallback(() => {
    const activeBtn = tabRefs.current[mode];
    if (!activeBtn) return;
    setThumbStyle({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [mode, lang]);

  useLayoutEffect(() => {
    measureThumb();
  }, [measureThumb]);

  useEffect(() => {
    const onResize = () => measureThumb();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && navRef.current) {
      ro = new ResizeObserver(measureThumb);
      ro.observe(navRef.current);
    }
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(measureThumb);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [measureThumb]);

  const isLocalhostHost =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const lanOrigin = useMemo(() => {
    if (lan.lanIps.length === 0) return '';
    const port = window.location.port ? `:${window.location.port}` : '';
    return `${window.location.protocol}//${lan.lanIps[0]}${port}`;
  }, [lan.lanIps]);

  const normalizedSiteUrl = useMemo(
    () => (lan.siteUrl ? lan.siteUrl.replace(/\/+$/, '') : ''),
    [lan.siteUrl],
  );
  const siteDisplayHost = useMemo(() => {
    if (!normalizedSiteUrl) return 'swanote.com';
    try {
      return new URL(normalizedSiteUrl).host || 'swanote.com';
    } catch {
      return 'swanote.com';
    }
  }, [normalizedSiteUrl]);

  const shareOrigin = normalizedSiteUrl
    ? normalizedSiteUrl
    : isLocalhostHost && lanOrigin
      ? lanOrigin
      : window.location.origin;
  const shareUrl = useMemo(() => {
    if (!activeCode) return '';
    return `${shareOrigin}/c/${activeCode}`;
  }, [activeCode, shareOrigin]);

  const applyRoomData = useCallback((res: GetRoomResponse) => {
    setData(res);
    setActiveCode(res.room.code);
    setClockOffset(res.server_time - Date.now());
    setSettingWrite(res.room.write_mode);
    setSettingDelete(res.room.delete_mode);
    setNeedsPassword(false);
    setPwdError('');
    setNotFoundMsg('');
    lastSyncRef.current = Date.now();
  }, []);

  const createAndActivateHomeRoom = useCallback(async () => {
    const created = await createRoom({
      write_mode: 'collaborative',
      delete_mode: 'owner_only',
    });
    setActiveHomeCode(created.room.code);
    applyRoomData({
      room: created.room,
      items: [],
      permissions: { is_owner: true, can_write: true, can_delete_room: true },
      server_time: created.room.created_at,
    });
  }, [applyRoomData]);

  const loadByCode = useCallback(
    async (code: string, silent = false) => {
      const norm = normalizeCode(code);
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const res = await getRoom(norm);
        applyRoomData(res);
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.status === 401 && err.passwordProtected) {
            setActiveCode(norm);
            setNeedsPassword(true);
            setData(null);
            if (silent) setPwdError(t.toastPwdExpired);
            return;
          }
          if (err.status === 404 || err.status === 400) {
            clearRoomSession(norm);
            setData(null);
            if (isHomeMode) {
              await createAndActivateHomeRoom();
              return;
            }
            setActiveCode(norm);
            setNotFoundMsg(err.message || t.toastRoomExpired);
            return;
          }
          if (!silent) onToast(err.message, 'error');
        } else if (!silent) {
          onToast(t.toastBackendFail, 'error');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [applyRoomData, createAndActivateHomeRoom, isHomeMode, onToast],
  );

  const ensureShareRoom = useCallback(async () => {
    const saved = getActiveHomeCode();
    setLoading(true);
    try {
      if (saved) {
        try {
          const res = await getRoom(saved);
          applyRoomData(res);
          return;
        } catch {
          clearRoomSession(saved);
        }
      }
      await createAndActivateHomeRoom();
    } catch (err) {
      setNotFoundMsg(err instanceof Error ? err.message : t.toastCannotCreateRoom);
    } finally {
      setLoading(false);
    }
  }, [applyRoomData, createAndActivateHomeRoom, t.toastCannotCreateRoom]);

  // Force share mode when navigating directly to /c/:code
  useEffect(() => {
    if (routeCode) {
      setMode('share');
    }
  }, [routeCode]);

  // Load or auto-create share room on initial mount / routeCode change
  useEffect(() => {
    setConfirmBurn(false);
    setShowSettings(false);
    setNotFoundMsg('');
    setNeedsPassword(false);

    if (routeCode) {
      initPromiseRef.current = null;
      void loadByCode(routeCode, false);
      return;
    }

    if (initPromiseRef.current) return;
    initPromiseRef.current = ensureShareRoom();
  }, [routeCode, loadByCode, ensureShareRoom]);

  useEffect(() => {
    if (routeCode) return;
    return () => {
      initPromiseRef.current = null;
    };
  }, [routeCode]);

  // Generate & cache QR code whenever shareUrl or theme changes (soft mist palette in dark mode!)
  useEffect(() => {
    if (!shareUrl) {
      setQrDataUrl('');
      return;
    }
    let alive = true;
    const qrColors =
      theme === 'dark'
        ? { dark: '#0B1E2B', light: '#9EBBC0' }
        : { dark: '#132F43', light: '#FCFBF7' };
    QRCode.toDataURL(shareUrl, {
      width: 360,
      margin: 1,
      color: qrColors,
    })
      .then((url) => {
        if (alive) setQrDataUrl(url);
      })
      .catch(() => {
        if (alive) setQrDataUrl('');
      });
    return () => {
      alive = false;
    };
  }, [shareUrl, theme]);

  // Auto-release empty owned room on page unload
  useEffect(() => {
    const onPageHide = () => {
      const current = dataRef.current;
      if (
        current &&
        current.permissions.is_owner &&
        !current.room.has_content &&
        current.items.length === 0
      ) {
        void releaseEmptyRoom(current.room.code, true);
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, []);

  // Poll share-code room only while in share mode
  useEffect(() => {
    if (mode !== 'share' || !activeCode || needsPassword || notFoundMsg) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadByCode(activeCode, true);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [mode, activeCode, loadByCode, needsPassword, notFoundMsg]);

  useEffect(() => {
    if (!confirmBurn) return;
    const t = window.setTimeout(() => setConfirmBurn(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmBurn]);

  const markCopied = (key: string, label: string) => {
    setCopiedKey(key);
    onToast(label, 'success');
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
  };

  const handleCopyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      markCopied(key, label);
    } catch {
      onToast(t.toastCopyFailed, 'error');
    }
  };

  const releaseCurrentIfEmpty = async (targetCode?: string) => {
    if (
      data &&
      data.permissions.is_owner &&
      !data.room.has_content &&
      data.items.length === 0 &&
      data.room.code !== targetCode
    ) {
      await releaseEmptyRoom(data.room.code);
      setData(null);
      setActiveCode('');
    }
  };

  // Instant, zero-stutter mode switching (keep share room & QR cached; only background-refresh if stale)
  const switchMode = (next: WorkspaceMode) => {
    if (next === mode) return;
    setMode(next);
    if (next === 'share' && activeCode && !needsPassword && !notFoundMsg) {
      if (Date.now() - lastSyncRef.current > 150_000) {
        void loadByCode(activeCode, true);
      }
    }
  };

  const handleBrandClick = () => {
    setMode('share');
    onGoHome();
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const norm = normalizeCode(joinInput);
    if (norm.length !== 8) {
      onToast(t.toastEnter8Code, 'error');
      return;
    }
    await releaseCurrentIfEmpty(norm);
    setJoinInput('');
    setMode('share');
    onOpenCode(norm);
  };

  const handleRotateCode = async () => {
    if (rotating) return;
    setRotating(true);
    try {
      await releaseCurrentIfEmpty();
      await createAndActivateHomeRoom();
      setShowSettings(false);
      onToast(t.toastRotated, 'success');
      if (!isHomeMode) onGoHome();
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.toastRotateFailed, 'error');
    } finally {
      setRotating(false);
    }
  };

  const closeImagePreview = useCallback(() => {
    if (imagePreviewUrlRef.current) {
      URL.revokeObjectURL(imagePreviewUrlRef.current);
      imagePreviewUrlRef.current = null;
    }
    setImagePreview(null);
  }, []);

  const openImagePreview = useCallback((preview: ImagePreviewData) => {
    if (imagePreviewUrlRef.current) {
      URL.revokeObjectURL(imagePreviewUrlRef.current);
    }
    imagePreviewUrlRef.current = preview.url;
    setImagePreview(preview);
  }, []);

  useEffect(() => {
    return () => {
      if (imagePreviewUrlRef.current) {
        URL.revokeObjectURL(imagePreviewUrlRef.current);
        imagePreviewUrlRef.current = null;
      }
    };
  }, []);

  // Global Escape shortcut to dismiss modals, alias edit, or settings panel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (imagePreview) {
        e.preventDefault();
        closeImagePreview();
      } else if (qrModalOpen) {
        e.preventDefault();
        setQrModalOpen(false);
      } else if (editingAlias) {
        e.preventDefault();
        setEditingAlias(false);
      } else if (showSettings) {
        e.preventDefault();
        setShowSettings(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [imagePreview, qrModalOpen, editingAlias, showSettings, closeImagePreview]);

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pwdInput || !activeCode) return;
    setRoomPassword(activeCode, pwdInput);
    setPwdError('');
    setLoading(true);
    try {
      const res = await getRoom(activeCode);
      applyRoomData(res);
      setPwdInput('');
    } catch (err) {
      setRoomPassword(activeCode, '');
      if (err instanceof ApiError && err.status === 401) {
        setPwdError(t.pwdWrong);
        setPwdShakeKey((k) => k + 1);
      } else {
        setPwdError(err instanceof Error ? err.message : t.pwdFail);
      }
    } finally {
      setLoading(false);
    }
  };

  const effectiveTargetPeerIds = () =>
    selectedPeers.length > 0 ? selectedPeers : lan.peers.map((p) => p.id);

  const buildUploadPolicy = (): ItemPolicyInput | undefined => {
    if (
      presetDelete === 'inherit' &&
      presetMaxAccess === 0 &&
      !presetPwd.trim() &&
      !presetPinned
    ) {
      return undefined;
    }
    return {
      delete_policy: presetDelete,
      max_access: presetMaxAccess || undefined,
      password: presetPwd.trim() || undefined,
      pinned: presetPinned || undefined,
    };
  };

  const resetUploadPolicy = () => {
    setPresetDelete('inherit');
    setPresetMaxAccess(0);
    setPresetPwd('');
    setPresetPinned(false);
  };

  const handleSendShareText = async () => {
    if (!shareDraft.trim() || sending || !activeCode || !data?.permissions.can_write) return;
    setSending(true);
    try {
      const policy = buildUploadPolicy();
      await addTextItem(activeCode, shareDraft, policy);
      setShareDraft('');
      resetUploadPolicy();
      await loadByCode(activeCode, true);
      onToast(t.toastSavedShare, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.toastSaveFailed, 'error');
    } finally {
      setSending(false);
    }
  };

  const handleSendLanText = () => {
    if (!lanDraft.trim()) return;
    if (lan.peers.length === 0) {
      onToast(t.toastNoPeers, 'info');
      return;
    }
    lan.sendLanClipboard(lanDraft, selectedPeers.length > 0 ? selectedPeers : undefined);
    setLanDraft('');
    onToast(t.toastSentLan, 'success');
  };

  const handleUploadShareFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0 || !activeCode || !data?.permissions.can_write) return;
    setUploading(true);
    let okCount = 0;
    try {
      const policy = buildUploadPolicy();
      for (const file of list) {
        if (file.size > 10 * 1024 * 1024) {
          onToast(t.toastFileOver10M(file.name), 'info');
          continue;
        }
        await uploadFileItem(activeCode, file, policy);
        okCount++;
      }
      if (okCount > 0) {
        resetUploadPolicy();
        onToast(t.toastUploadedFiles(okCount), 'success');
        await loadByCode(activeCode, true);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.toastUploadFailed, 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleStreamLanFiles = (files: FileList | File[], forcePeerId?: string) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const targets = forcePeerId ? [forcePeerId] : effectiveTargetPeerIds();
    if (targets.length === 0) {
      onToast(t.toastNoPeers, 'info');
      return;
    }
    for (const peerId of targets) {
      for (const file of list) {
        void lan.sendFileToPeer(peerId, file);
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSharePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void handleUploadShareFiles(files);
    }
  };

  const handleLanPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      handleStreamLanFiles(files);
    }
  };

  const handleCanvasDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDraggingCanvas(false);
    setDragPeerId(null);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      if (mode === 'lan') {
        handleStreamLanFiles(e.dataTransfer.files);
      } else {
        void handleUploadShareFiles(e.dataTransfer.files);
      }
    }
  };

  // Global Ctrl+V paste when user is not focused inside an editable field
  const globalPasteRef = useRef({
    mode,
    needsPassword,
    qrModalOpen,
    hasImagePreview: Boolean(imagePreview),
    canWriteShare: Boolean(data?.permissions.can_write),
    uploadShare: handleUploadShareFiles,
    streamLan: handleStreamLanFiles,
    onToast,
    pastedHint: t.toastPastedHint,
  });
  globalPasteRef.current = {
    mode,
    needsPassword,
    qrModalOpen,
    hasImagePreview: Boolean(imagePreview),
    canWriteShare: Boolean(data?.permissions.can_write),
    uploadShare: handleUploadShareFiles,
    streamLan: handleStreamLanFiles,
    onToast,
    pastedHint: t.toastPastedHint,
  };

  useEffect(() => {
    const onWindowPaste = (e: globalThis.ClipboardEvent) => {
      const ctx = globalPasteRef.current;
      if (ctx.qrModalOpen || ctx.hasImagePreview) return;
      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
          return;
        }
      }
      if (!e.clipboardData) return;
      if (ctx.mode === 'share' && (ctx.needsPassword || !ctx.canWriteShare)) return;

      const files: File[] = [];
      for (const item of Array.from(e.clipboardData.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        if (ctx.mode === 'lan') {
          ctx.streamLan(files);
        } else {
          void ctx.uploadShare(files);
        }
        return;
      }

      const text = e.clipboardData.getData('text/plain');
      if (text) {
        e.preventDefault();
        if (ctx.mode === 'lan') {
          setLanDraft(text);
          lanTextareaRef.current?.focus();
        } else {
          setShareDraft(text);
          shareTextareaRef.current?.focus();
        }
        ctx.onToast(ctx.pastedHint, 'info');
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, []);

  const handleDeleteItem = async (item: ItemDTO) => {
    if (!activeCode || removingIds[item.id]) return;
    setRemovingIds((prev) => ({ ...prev, [item.id]: true }));
    const minDelay = new Promise((resolve) => window.setTimeout(resolve, 160));
    try {
      await Promise.all([deleteItem(activeCode, item.id), minDelay]);
      onToast(t.toastDeletedItem, 'success');
      await loadByCode(activeCode, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.toastDeleteFailed, 'error');
    } finally {
      setRemovingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleBurnRoom = async () => {
    if (!activeCode) return;
    if (!confirmBurn) {
      setConfirmBurn(true);
      return;
    }
    setBurning(true);
    try {
      await deleteRoom(activeCode);
      setConfirmBurn(false);
      onToast(t.toastBurnedRoom, 'success');
      if (isHomeMode) {
        await createAndActivateHomeRoom();
      } else {
        onGoHome();
      }
    } catch (err) {
      setConfirmBurn(false);
      onToast(err instanceof Error ? err.message : t.toastBurnFailed, 'error');
    } finally {
      setBurning(false);
    }
  };

  const handleSaveSettings = async (clearPassword = false) => {
    if (!activeCode || savingSettings) return;
    setSavingSettings(true);
    try {
      const updated = await updateRoomSettings(activeCode, {
        write_mode: settingWrite,
        delete_mode: settingDelete,
        password: clearPassword ? undefined : settingPwd.trim() || undefined,
        clear_password: clearPassword || undefined,
      });
      setSettingPwd('');
      setData((prev) => (prev ? { ...prev, room: updated } : prev));
      onToast(clearPassword ? t.toastClearedPwd : t.toastUpdatedSettings, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : t.toastUpdateSettingsFailed, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const togglePeerSelect = (id: string) => {
    setSelectedPeers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const hasContent = Boolean(data && (data.room.has_content || data.items.length > 0));
  const usedPct = data ? Math.min(100, (data.room.total_bytes / data.room.max_room_bytes) * 100) : 0;
  const ringCircumference = 2 * Math.PI * 10;
  const ringOffset = ringCircumference * (1 - usedPct / 100);
  const ringTone = usedPct >= 90 ? 'danger' : usedPct >= 70 ? 'warning' : 'normal';
  const hasActiveUploadRule =
    presetDelete !== 'inherit' ||
    presetMaxAccess > 0 ||
    Boolean(presetPwd.trim()) ||
    presetPinned;
  const hasAnySecurityRule = hasActiveUploadRule || Boolean(data?.room.password_protected);
  const itemTokens = data ? getItemTokens(data.room.code) : {};
  const windowPath =
    mode === 'lan'
      ? `${siteDisplayHost}/lan`
      : activeCode
        ? `${siteDisplayHost}/c/${formatCode(activeCode)}`
        : siteDisplayHost;

  const hasDraggedFiles = (e: DragEvent<HTMLDivElement>) =>
    Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'));

  const handleDownloadQr = () => {
    if (!qrDataUrl || !activeCode) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `swanote-${normalizeCode(activeCode)}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onToast(t.toastCopiedQrPng, 'success');
  };

  return (
    <div
      className={`art-shell ${splashPhase === 'playing' ? 'intro-playing' : 'intro-ready'}`}
      onDragEnter={(e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
        dragCounterRef.current += 1;
        if (!dragPeerId) setDraggingCanvas(true);
      }}
      onDragOver={(e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
        dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
        if (dragCounterRef.current === 0) {
          setDraggingCanvas(false);
        }
      }}
      onDrop={handleCanvasDrop}
    >
      <div
        className={`drop-overlay ${draggingCanvas && !dragPeerId ? 'visible' : ''}`}
        aria-hidden={!(draggingCanvas && !dragPeerId)}
      >
        <Upload size={36} strokeWidth={1.8} />
        <p>{mode === 'lan' ? t.dropOverlayLan : t.dropOverlayShare}</p>
      </div>

      {/* Hidden input for targeted peer P2P file send */}
      <input
        ref={peerFileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const targetId = targetPeerForFileRef.current;
          if (e.target.files && targetId) {
            handleStreamLanFiles(e.target.files, targetId);
          }
          e.target.value = '';
          targetPeerForFileRef.current = null;
        }}
      />

      {/* 1. Centered Masthead Navigation Bar */}
      <header className="art-header">
        <div className="container art-header-inner">
          <button type="button" className="art-brand" onClick={handleBrandClick} aria-label={t.brandHomeAria}>
            <img
              src={
                theme === 'dark'
                  ? '/brand/logo-horizontal-dark.svg'
                  : '/brand/logo-horizontal-light.svg'
              }
              alt="Swanote"
              width={513}
              height={134}
              className={`brand-logo ${hideBrandLogo ? 'brand-logo-hidden' : ''}`}
            />
          </button>

          {/* Right GitHub, Language & Theme Toggles */}
          <div className="art-header-actions">
            <a
              href="https://github.com/imashen/swanote"
              target="_blank"
              rel="noopener noreferrer"
              className="art-pill-btn art-icon-pill"
              aria-label={t.githubAria}
              title={t.githubTitle}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
              </svg>
            </a>
            <button
              type="button"
              className="art-pill-btn art-lang-btn"
              onClick={onToggleLang}
              aria-label={t.langSwitchAria}
              title={t.langSwitchTitle}
            >
              {t.langSwitchLabel}
            </button>
            <button
              type="button"
              className="art-pill-btn art-theme-btn"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? t.themeToLightAria : t.themeToDarkAria}
              title={theme === 'dark' ? t.themeToLightTitle : t.themeToDarkTitle}
            >
              {theme === 'dark' ? (
                <Sun key="sun" size={14} className="theme-ico" />
              ) : (
                <Moon key="moon" size={14} className="theme-ico" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* 2. Editorial Hero + Control Dock + Persistently Mounted Layered Browser Window */}
      <main className="art-main">
        <div className="container art-container">
          <section className="art-hero">
            <span className="art-overline">SWANOTE · FOLIO TIDE</span>
            <h1>
              <span className="display-en">Swanote</span>{' '}
              {mode === 'lan' ? t.heroTitleLan : t.heroTitleShare}
            </h1>
            <p className="art-hero-sub">
              {mode === 'lan' ? t.heroSubLan : t.heroSubShare}
            </p>
          </section>

          <div className="art-control-dock">
            {/* 2-Tab Mutually Exclusive Pill Switcher */}
            <nav ref={navRef} className="art-pill-nav" aria-label={t.modeNavAria}>
              <span
                className={`pill-thumb ${thumbStyle.ready ? 'ready' : ''}`}
                style={{
                  transform: `translate3d(${thumbStyle.left}px, 0, 0)`,
                  width: `${thumbStyle.width}px`,
                }}
                aria-hidden="true"
              />
              <button
                ref={(el) => {
                  tabRefs.current.share = el;
                }}
                type="button"
                className={mode === 'share' ? 'active' : ''}
                onClick={() => switchMode('share')}
              >
                {t.modeShare}
              </button>
              <button
                ref={(el) => {
                  tabRefs.current.lan = el;
                }}
                type="button"
                className={mode === 'lan' ? 'active' : ''}
                onClick={() => switchMode('lan')}
              >
                {t.modeLan}
              </button>
            </nav>
          </div>

          <div className="art-window-wrap">
            <div className="art-window-sheet" aria-hidden="true" />
            <div className="art-window">
              <div className="win-bar">
                <div className="win-dots" aria-hidden="true">
                  <span className="d1" />
                  <span className="d2" />
                  <span className="d3" />
                </div>
                <span className="win-url">{windowPath}</span>
                <div className="win-meta">
                  {mode === 'lan' ? (
                    <span className={`win-lan ${lan.peers.length > 0 ? 'active' : ''}`}>
                      <span className="lan-beacon" aria-hidden="true">
                        <span className="lan-beacon-core" />
                      </span>
                      <span>
                        {lan.peers.length > 0 ? t.winLanOnline(lan.peers.length) : t.winLanReady}
                      </span>
                    </span>
                  ) : needsPassword ? (
                    <span className="win-role locked">
                      <Lock size={11} /> LOCKED
                    </span>
                  ) : notFoundMsg ? (
                    <span className="win-role">404</span>
                  ) : data ? (
                    <>
                      <span className="win-role">
                        {data.permissions.is_owner ? t.winOwner : t.winGuest}
                      </span>
                      {data.room.password_protected && (
                        <span className="win-role locked">
                          <Lock size={11} /> {t.winLocked}
                        </span>
                      )}
                    </>
                  ) : null}
                </div>
              </div>

              {mode === 'lan' ? (
                <div key="lan" className="win-body lan-only mode-transition">
                  {/* LAN Radar (includes local device card marked self) */}
                  <section className="sub-card">
                    <div className="panel-head">
                      <span className="art-overline">LAN RADAR · P2P</span>
                      <div className="radar-head-right">
                        {isLocalhostHost && lanOrigin && (
                          <button
                            type="button"
                            className="mono-link"
                            onClick={() => handleCopyText('lan-origin', lanOrigin, t.toastCopiedLanAddr)}
                            title={t.lanCopyAddrTitle}
                          >
                            <Wifi size={11} />
                            <span>{lanOrigin.replace(/^https?:\/\//, '')}</span>
                            {copiedKey === 'lan-origin' ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        )}
                        <span className="mono-cap muted-cap">
                          {lan.peers.length > 0 ? t.lanOthersCount(lan.peers.length) : t.lanWaiting}
                        </span>
                      </div>
                    </div>

                    <div className="peer-list">
                      {/* Local device card */}
                      <div className="peer-chip is-self">
                        <span className="peer-ico">
                          <DeviceIcon type={lan.selfPeer?.device_type ?? 'desktop'} size={15} />
                          <span className={`self-dot ${lan.wsConnected ? 'online' : ''}`} />
                        </span>
                        <span className="peer-text">
                          {editingAlias ? (
                            <form
                              className="alias-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (aliasDraft.trim()) lan.renameSelf(aliasDraft);
                                setEditingAlias(false);
                              }}
                            >
                              <input
                                type="text"
                                value={aliasDraft}
                                onChange={(e) => setAliasDraft(e.target.value)}
                                maxLength={32}
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setEditingAlias(false);
                                  }
                                }}
                                onBlur={() => {
                                  if (aliasDraft.trim()) lan.renameSelf(aliasDraft);
                                  setEditingAlias(false);
                                }}
                              />
                            </form>
                          ) : (
                            <strong className="peer-name-row">
                              <span className="peer-name-text">{lan.selfPeer?.name ?? t.lanConnectingName}</span>
                              <span className="self-tag">{t.lanSelfTag}</span>
                            </strong>
                          )}
                          <small>
                            {lan.selfPeer
                              ? `${lan.selfPeer.os} · ${lan.selfPeer.browser}`
                              : t.lanDiscovering}
                          </small>
                        </span>
                        <button
                          type="button"
                          className="peer-send"
                          onMouseDown={(e) => {
                            if (editingAlias) e.preventDefault();
                          }}
                          onClick={() => {
                            if (editingAlias) {
                              if (aliasDraft.trim()) lan.renameSelf(aliasDraft);
                              setEditingAlias(false);
                            } else {
                              setAliasDraft(lan.selfPeer?.name ?? '');
                              setEditingAlias(true);
                            }
                          }}
                          title={editingAlias ? t.lanSaveNameTitle : t.lanRenameTitle}
                        >
                          {editingAlias ? <Check size={11} /> : <Pencil size={11} />}
                          <span>{editingAlias ? t.lanDone : t.lanRename}</span>
                        </button>
                      </div>

                      {/* Remote LAN peers */}
                      {lan.peers.map((peer) => {
                        const selected = selectedPeers.includes(peer.id);
                        const isDragOver = dragPeerId === peer.id;
                        return (
                          <div
                            key={peer.id}
                            className={`peer-chip ${selected ? 'selected' : ''} ${isDragOver ? 'drag-over' : ''}`}
                            onClick={() => togglePeerSelect(peer.id)}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDragPeerId(peer.id);
                            }}
                            onDragLeave={() => setDragPeerId((cur) => (cur === peer.id ? null : cur))}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDragPeerId(null);
                              setDraggingCanvas(false);
                              if (e.dataTransfer.files?.length) {
                                handleStreamLanFiles(e.dataTransfer.files, peer.id);
                              }
                            }}
                            title={t.lanPeerTitle}
                          >
                            <span className="peer-ico">
                              <DeviceIcon type={peer.device_type} size={15} />
                            </span>
                            <span className="peer-text">
                              <strong>{peer.name}</strong>
                              <small>{peer.os} · {peer.browser}</small>
                            </span>
                            <button
                              type="button"
                              className="peer-send"
                              onClick={(e) => {
                                e.stopPropagation();
                                targetPeerForFileRef.current = peer.id;
                                peerFileInputRef.current?.click();
                              }}
                            >
                              <Upload size={12} />
                              <span>{t.lanSendBtn}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {lan.peers.length === 0 && (
                      <p className="radar-note">
                        {t.lanEmptyPrefix}
                        {lanOrigin ? (
                          <button
                            type="button"
                            className="mono-link"
                            onClick={() => handleCopyText('lan-tip', lanOrigin, t.toastCopiedLanAddr)}
                          >
                            {lanOrigin.replace(/^https?:\/\//, '')}
                          </button>
                        ) : (
                          t.lanSameAddr
                        )}
                        {t.lanEmptySuffix}
                      </p>
                    )}
                  </section>

                  {/* LAN Direct Composer */}
                  <section className="editorial-panel">
                    <div className="panel-head">
                      <span className="art-overline">LAN DIRECT SEND</span>
                      <span className="mono-cap muted-cap">
                        {selectedPeers.length > 0
                          ? t.lanTargetSelected(selectedPeers.length)
                          : lan.peers.length > 0
                            ? t.lanTargetAll
                            : t.lanTargetNone}
                      </span>
                    </div>

                    <textarea
                      ref={lanTextareaRef}
                      className="art-textarea"
                      rows={4}
                      placeholder={t.lanPlaceholder}
                      value={lanDraft}
                      onChange={(e) => setLanDraft(e.target.value)}
                      onPaste={handleLanPaste}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          handleSendLanText();
                        }
                      }}
                      maxLength={128 * 1024}
                    />
                    {lanDraft.length > 0 && (
                      <div className="draft-meta-row">
                        <span className="mono-cap muted-cap">{t.charCount(lanDraft.length)}</span>
                        <button
                          type="button"
                          className="text-action"
                          onClick={() => setLanDraft('')}
                        >
                          {t.clearDraft}
                        </button>
                      </div>
                    )}

                    <div className="composer-actions">
                      <div className="composer-left">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          hidden
                          onChange={(e) => {
                            if (e.target.files) handleStreamLanFiles(e.target.files);
                          }}
                        />
                        <button
                          type="button"
                          className="art-pill-btn"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={lan.peers.length === 0}
                        >
                          <Plus size={14} />
                          <span>{t.lanPickFileUnlimited}</span>
                        </button>

                        <button
                          type="button"
                          className={`art-pill-btn ${lan.autoClipboard ? 'is-active' : ''}`}
                          onClick={() => void lan.setAutoClipboard(!lan.autoClipboard)}
                          title={lan.clipboardSupported ? t.lanAutoClipTitleOk : t.lanAutoClipTitleNo}
                        >
                          <ClipboardCheck size={14} />
                          <span>{lan.autoClipboard ? t.lanAutoClipOn : t.lanAutoClipOff}</span>
                        </button>

                        {lan.peers.length > 0 && lan.clipboardSupported && (
                          <button
                            type="button"
                            className="art-pill-btn"
                            onClick={() =>
                              void lan.pushLocalClipboard(
                                selectedPeers.length > 0 ? selectedPeers : undefined,
                              )
                            }
                          >
                            <span>{t.lanPushClip}</span>
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        className="art-pill-cta"
                        onClick={handleSendLanText}
                        disabled={!lanDraft.trim() || lan.peers.length === 0}
                      >
                        <span>{t.lanSendCta}</span>
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </section>

                  {/* P2P Transfers Feed */}
                  {lan.transfers.length > 0 && (
                    <section className="sub-card">
                      <div className="panel-head">
                        <span className="art-overline">P2P TRANSFERS</span>
                        <span className="mono-cap muted-cap">{lan.transfers.length} ITEM(S)</span>
                      </div>
                      <div className="stream-list">
                        {lan.transfers.map((tr) => {
                          const pct =
                            tr.fileSize > 0
                              ? Math.min(100, Math.round((tr.bytesDone / tr.fileSize) * 100))
                              : 0;
                          return (
                            <article key={tr.id} className="stream-item">
                              <div className="stream-head">
                                <span className="art-badge accent">
                                  {tr.direction === 'send'
                                    ? t.lanTrSendTo(tr.peerName)
                                    : t.lanTrRecvFrom(tr.peerName)}
                                </span>
                                <span className="mono-cap muted-cap">
                                  {formatBytes(tr.bytesDone)} / {formatBytes(tr.fileSize)}
                                  {tr.status === 'queued' && t.lanTrQueued}
                                  {tr.status === 'connecting' && t.lanTrConnecting}
                                  {tr.status === 'transferring' && ` · ${formatSpeed(tr.speedBps)}`}
                                  {tr.status === 'done' && t.lanTrDone(formatSpeed(tr.speedBps))}
                                </span>
                                <div className="stream-actions">
                                  {tr.status === 'done' && tr.downloadUrl && (
                                    <a
                                      href={tr.downloadUrl}
                                      download={tr.fileName}
                                      className="art-pill-cta art-pill-cta-xs"
                                    >
                                      <Download size={12} />
                                      <span>{t.lanTrSave}</span>
                                    </a>
                                  )}
                                  {(tr.status === 'done' || tr.status === 'error') && (
                                    <button
                                      type="button"
                                      className="art-icon-btn"
                                      onClick={() => lan.dismissTransfer(tr.id)}
                                      aria-label={t.lanDismissAria}
                                    >
                                      <X size={13} />
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="file-row">
                                <FileText size={15} />
                                <strong>{tr.fileName}</strong>
                              </div>
                              {tr.status === 'error' ? (
                                <p className="form-error">{tr.error || t.lanTrFailed}</p>
                              ) : (
                                <div className="art-progress">
                                  <div className="art-progress-fill" style={{ width: `${pct}%` }} />
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* LAN Instant Clipboard Feed */}
                  {lan.lanMessages.length > 0 && (
                    <section className="sub-card">
                      <div className="panel-head">
                        <span className="art-overline">LAN CLIPBOARD</span>
                        <span className="mono-cap muted-cap">{lan.lanMessages.length} MSG(S)</span>
                      </div>
                      <div className="stream-list">
                        {lan.lanMessages.map((msg) => (
                          <article key={msg.id} className="stream-item">
                            <div className="stream-head">
                              <span className="art-badge accent">
                                {msg.direction === 'out'
                                  ? t.lanMsgOut(msg.fromName)
                                  : t.lanMsgIn(msg.fromName)}
                              </span>
                              <span className="mono-cap muted-cap">
                                {formatTime(msg.ts, lang)}
                                {msg.autoCopied && ' · AUTO-COPIED'}
                              </span>
                              <div className="stream-actions">
                                <button
                                  type="button"
                                  className="art-pill-btn art-pill-btn-xs"
                                  onClick={() => handleCopyText(msg.id, msg.text, t.toastCopied)}
                                >
                                  {copiedKey === msg.id ? <Check size={12} /> : <Copy size={12} />}
                                  <span>{copiedKey === msg.id ? t.lanMsgCopied : t.lanMsgCopy}</span>
                                </button>
                                <button
                                  type="button"
                                  className="art-icon-btn"
                                  onClick={() => lan.dismissLanMessage(msg.id)}
                                  aria-label={t.lanClearRecordAria}
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            </div>
                            <pre className="stream-pre">{renderSafeText(msg.text)}</pre>
                          </article>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : loading && !data ? (
                <div key="share-loading" className="state-body mode-transition">
                  <RefreshCw size={22} className="spin" />
                  <p>{isHomeMode ? t.shareLoadingHome : t.shareLoadingCode(formatCode(routeCode || ''))}</p>
                </div>
              ) : needsPassword ? (
                <div key="share-pwd" className="state-body mode-transition state-narrow">
                  <span className="art-overline">PASSWORD REQUIRED</span>
                  <h2>{t.pwdTitle}</h2>
                  <p className="muted">{t.pwdDesc(formatCode(activeCode))}</p>
                  <form
                    key={pwdShakeKey}
                    onSubmit={handlePasswordSubmit}
                    className={`pwd-form ${pwdShakeKey > 0 ? 'is-shaking' : ''}`}
                  >
                    <input
                      type="password"
                      className="art-input"
                      placeholder={t.pwdPlaceholder}
                      value={pwdInput}
                      onChange={(e) => setPwdInput(e.target.value)}
                      autoFocus
                    />
                    {pwdError && <p className="form-error">{pwdError}</p>}
                    <div className="pwd-actions">
                      <button type="button" className="art-pill-btn" onClick={onGoHome}>
                        {t.pwdBackHome}
                      </button>
                      <button type="submit" className="art-pill-cta" disabled={!pwdInput}>
                        {t.pwdUnlock}
                      </button>
                    </div>
                  </form>
                </div>
              ) : notFoundMsg || !data ? (
                <div key="share-404" className="state-body mode-transition state-narrow">
                  <span className="art-overline">EXPIRED OR MISSING</span>
                  <h2>{t.notFoundTitle}</h2>
                  <p className="muted">{notFoundMsg || t.notFoundFallback}</p>
                  <form className="art-search-pill join-code-pill" onSubmit={handleJoinSubmit}>
                    <Search size={13} className="search-ico" aria-hidden="true" />
                    <input
                      type="text"
                      placeholder={t.jumpPlaceholder}
                      value={formatCode(joinInput)}
                      onChange={(e) => setJoinInput(normalizeCode(e.target.value))}
                      aria-label={t.jumpAria}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="submit"
                      className="art-pill-cta art-pill-cta-sm"
                      disabled={normalizeCode(joinInput).length !== 8}
                    >
                      {t.jumpOpen}
                    </button>
                  </form>
                  <button type="button" className="art-pill-cta" onClick={onGoHome}>
                    {t.notFoundCreateNew}
                  </button>
                </div>
              ) : (
                <div key="share" className="win-body mode-transition">
                  <div className="win-main">
                    {data.permissions.can_write ? (
                      <section className="editorial-panel">
                        <div className="panel-head">
                          <span className="art-overline">SHARE CODE WORKSPACE</span>
                          <button
                            type="button"
                            className={`art-pill-btn art-pill-btn-xs perm-trigger ${showSettings || hasAnySecurityRule ? 'has-rule' : ''}`}
                            onClick={() => setShowSettings((v) => !v)}
                            aria-expanded={showSettings}
                          >
                            <Settings2 size={12} />
                            <span>{t.permBtn}</span>
                            {hasAnySecurityRule && <span className="rule-dot" aria-hidden="true" />}
                            <ChevronDown
                              size={12}
                              className={`chevron-rot ${showSettings ? 'open' : ''}`}
                            />
                          </button>
                        </div>

                        {/* Integrated Collapsible Permissions Panel (Per-Item Presets + Room Global) */}
                        <div
                          className={`settings-collapse ${showSettings ? 'open' : ''}`}
                          aria-hidden={!showSettings}
                        >
                          <div className="settings-collapse-inner">
                            <div className="ws-settings-box">
                              <div className="ws-settings-section">
                                <span className="section-serif">{t.uploadRuleTitle}</span>
                                <div className="policy-grid">
                                  <div className="opt-group">
                                    <span className="label-serif">{t.deletePolicyLabel}</span>
                                    <div className="art-seg seg-3">
                                      <button
                                        type="button"
                                        tabIndex={showSettings ? 0 : -1}
                                        className={presetDelete === 'inherit' ? 'active' : ''}
                                        onClick={() => setPresetDelete('inherit')}
                                      >
                                        {t.followRoom}
                                      </button>
                                      <button
                                        type="button"
                                        tabIndex={showSettings ? 0 : -1}
                                        className={presetDelete === 'owner_only' ? 'active' : ''}
                                        onClick={() => setPresetDelete('owner_only')}
                                      >
                                        {t.onlySelf}
                                      </button>
                                      <button
                                        type="button"
                                        tabIndex={showSettings ? 0 : -1}
                                        className={presetDelete === 'anyone' ? 'active' : ''}
                                        onClick={() => setPresetDelete('anyone')}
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
                                          tabIndex={showSettings ? 0 : -1}
                                          className={presetMaxAccess === n ? 'active' : ''}
                                          onClick={() => setPresetMaxAccess(n)}
                                        >
                                          {n === 0 ? t.unlimited : n === 1 ? t.burnOnce : t.timesCount(n)}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                <div className="policy-bottom-row">
                                  <input
                                    type="password"
                                    tabIndex={showSettings ? 0 : -1}
                                    className="art-input art-input-sm"
                                    placeholder={t.itemPwdPlaceholder}
                                    value={presetPwd}
                                    onChange={(e) => setPresetPwd(e.target.value)}
                                    maxLength={72}
                                    autoComplete="new-password"
                                  />
                                  <button
                                    type="button"
                                    tabIndex={showSettings ? 0 : -1}
                                    className={`art-pill-btn art-pill-btn-xs ${presetPinned ? 'is-active' : ''}`}
                                    onClick={() => setPresetPinned((v) => !v)}
                                  >
                                    <Pin size={11} />
                                    <span>{presetPinned ? t.pinned : t.pin}</span>
                                  </button>
                                  {hasActiveUploadRule && (
                                    <button
                                      type="button"
                                      tabIndex={showSettings ? 0 : -1}
                                      className="text-action"
                                      onClick={resetUploadPolicy}
                                    >
                                      {t.reset}
                                    </button>
                                  )}
                                </div>
                              </div>

                              {data.permissions.is_owner && (
                                <div className="ws-settings-section ws-room-divider">
                                  <span className="section-serif">{t.roomSettingTitle}</span>
                                  <div className="policy-grid">
                                    <div className="opt-group">
                                      <span className="label-serif">{t.writePolicyLabel}</span>
                                      <div className="art-seg">
                                        <button
                                          type="button"
                                          tabIndex={showSettings ? 0 : -1}
                                          className={settingWrite === 'collaborative' ? 'active' : ''}
                                          onClick={() => setSettingWrite('collaborative')}
                                        >
                                          {t.writeCollab}
                                        </button>
                                        <button
                                          type="button"
                                          tabIndex={showSettings ? 0 : -1}
                                          className={settingWrite === 'owner_only' ? 'active' : ''}
                                          onClick={() => setSettingWrite('owner_only')}
                                        >
                                          {t.writeOwnerOnly}
                                        </button>
                                      </div>
                                    </div>
                                    <div className="opt-group">
                                      <span className="label-serif">{t.defaultDeleteLabel}</span>
                                      <div className="art-seg">
                                        <button
                                          type="button"
                                          tabIndex={showSettings ? 0 : -1}
                                          className={settingDelete === 'owner_only' ? 'active' : ''}
                                          onClick={() => setSettingDelete('owner_only')}
                                        >
                                          {t.deleteOwnerOnly}
                                        </button>
                                        <button
                                          type="button"
                                          tabIndex={showSettings ? 0 : -1}
                                          className={settingDelete === 'anyone' ? 'active' : ''}
                                          onClick={() => setSettingDelete('anyone')}
                                        >
                                          {t.deleteAnyone}
                                        </button>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="policy-bottom-row">
                                    <input
                                      id="art-pwd"
                                      type="password"
                                      tabIndex={showSettings ? 0 : -1}
                                      className="art-input art-input-sm"
                                      placeholder={
                                        data.room.password_protected
                                          ? t.roomPwdPlaceholderEdit
                                          : t.roomPwdPlaceholderNew
                                      }
                                      value={settingPwd}
                                      onChange={(e) => setSettingPwd(e.target.value)}
                                      maxLength={72}
                                      autoComplete="new-password"
                                    />
                                    {data.room.password_protected && (
                                      <button
                                        type="button"
                                        tabIndex={showSettings ? 0 : -1}
                                        className="art-pill-btn art-pill-btn-xs"
                                        disabled={savingSettings}
                                        onClick={() => void handleSaveSettings(true)}
                                      >
                                        {t.clearPwd}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      tabIndex={showSettings ? 0 : -1}
                                      className="art-pill-cta art-pill-cta-xs"
                                      disabled={savingSettings}
                                      onClick={() => void handleSaveSettings(false)}
                                    >
                                      {t.saveRoomSettings}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {hasActiveUploadRule && (
                          <div className="active-rules-bar" aria-label={t.uploadRuleTitle}>
                            <span className="rules-label">{t.nextRulePrefix}</span>
                            {presetDelete === 'owner_only' && (
                              <span className="art-badge accent">{t.ruleOnlySelfDel}</span>
                            )}
                            {presetDelete === 'anyone' && (
                              <span className="art-badge accent">{t.ruleAnyoneDel}</span>
                            )}
                            {presetMaxAccess > 0 && (
                              <span className="art-badge warn-badge">
                                {presetMaxAccess === 1 ? t.ruleBurnOnce : t.ruleLimitTimes(presetMaxAccess)}
                              </span>
                            )}
                            {presetPwd.trim() && (
                              <span className="art-badge warn-badge">
                                <Lock size={10} /> {t.rulePwd}
                              </span>
                            )}
                            {presetPinned && (
                              <span className="art-badge accent">
                                <Pin size={10} /> {t.pinned}
                              </span>
                            )}
                            <button
                              type="button"
                              className="rules-clear-btn"
                              onClick={resetUploadPolicy}
                              title={t.clearRulesTitle}
                            >
                              <X size={11} />
                              <span>{t.clearRules}</span>
                            </button>
                          </div>
                        )}

                        <textarea
                          ref={shareTextareaRef}
                          className="art-textarea"
                          rows={4}
                          placeholder={t.sharePlaceholder}
                          value={shareDraft}
                          onChange={(e) => setShareDraft(e.target.value)}
                          onPaste={handleSharePaste}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                              e.preventDefault();
                              void handleSendShareText();
                            }
                          }}
                          maxLength={512 * 1024}
                        />
                        {shareDraft.length > 0 && (
                          <div className="draft-meta-row">
                            <span className="mono-cap muted-cap">{t.charCount(shareDraft.length)}</span>
                            <button
                              type="button"
                              className="text-action"
                              onClick={() => setShareDraft('')}
                            >
                              {t.clearDraft}
                            </button>
                          </div>
                        )}

                        <div className="composer-actions">
                          <div className="composer-left">
                            <input
                              ref={fileInputRef}
                              type="file"
                              multiple
                              hidden
                              onChange={(e) => {
                                if (e.target.files) void handleUploadShareFiles(e.target.files);
                              }}
                            />
                            <button
                              type="button"
                              className="art-pill-btn"
                              onClick={() => fileInputRef.current?.click()}
                              disabled={uploading}
                            >
                              <Plus size={14} />
                              <span>{uploading ? t.uploading : t.pickFileShare}</span>
                            </button>

                            <div
                              className={`ring-quota ${ringTone}`}
                              tabIndex={0}
                              role="img"
                              aria-label={t.quotaAria(
                                formatBytes(data.room.total_bytes),
                                formatBytes(data.room.max_room_bytes),
                              )}
                            >
                              <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
                                <circle
                                  className="ring-track"
                                  cx="13"
                                  cy="13"
                                  r="10"
                                  fill="none"
                                  strokeWidth="3"
                                />
                                <circle
                                  className="ring-arc"
                                  cx="13"
                                  cy="13"
                                  r="10"
                                  fill="none"
                                  strokeWidth="3"
                                  strokeDasharray={ringCircumference}
                                  strokeDashoffset={ringOffset}
                                  strokeLinecap="round"
                                  transform="rotate(-90 13 13)"
                                />
                              </svg>
                              <span className="ring-tooltip" role="tooltip">
                                {t.quotaTooltip(
                                  formatBytes(data.room.total_bytes),
                                  formatBytes(data.room.max_room_bytes),
                                  Math.round(usedPct),
                                )}
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            className="art-pill-cta"
                            onClick={() => void handleSendShareText()}
                            disabled={!shareDraft.trim() || sending}
                          >
                            <span>{sending ? t.saving : t.saveToClipboard}</span>
                            <ArrowRight size={14} />
                          </button>
                        </div>
                      </section>
                    ) : (
                      <section className="sub-card">
                        <div className="lock-line">
                          <Lock size={13} />
                          <span>{t.readOnlyHint}</span>
                        </div>
                      </section>
                    )}

                    {/* Share-Code Items Feed */}
                    <section className="sub-card">
                      <div className="panel-head">
                        <span className="art-overline">
                          SHARE CODE ITEMS · {formatCode(data.room.code)}
                        </span>
                        <button
                          type="button"
                          className="text-action"
                          onClick={() => void loadByCode(data.room.code, true)}
                          disabled={refreshing}
                        >
                          <RefreshCw size={12} className={refreshing ? 'spin' : ''} />
                          <span>{t.syncBtn(data.items.length)}</span>
                        </button>
                      </div>

                      {data.items.length === 0 ? (
                        <p className="empty-note">{t.emptyItemsNote}</p>
                      ) : (
                        <div className="stream-list">
                          {data.items.map((item) => (
                            <ShareItemCard
                              key={item.id}
                              lang={lang}
                              code={data.room.code}
                              item={item}
                              roomDeleteMode={data.room.delete_mode}
                              isOwner={data.permissions.is_owner}
                              isUploader={Boolean(itemTokens[item.id])}
                              copied={copiedKey === item.id}
                              removing={Boolean(removingIds[item.id])}
                              onCopy={(id, text, label) => void handleCopyText(id, text, label)}
                              onDelete={(it) => void handleDeleteItem(it)}
                              onChanged={() => void loadByCode(data.room.code, true)}
                              onOpenImagePreview={openImagePreview}
                              onToast={onToast}
                              renderSafeText={renderSafeText}
                              formatBytes={formatBytes}
                              formatTime={(ts) => formatTime(ts, lang)}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Right Stacked Cards: Jump Input, Share Code, QR & Link */}
                  <aside className="win-side">
                    <form className="art-search-pill join-code-pill" onSubmit={handleJoinSubmit}>
                      <Search size={13} className="search-ico" aria-hidden="true" />
                      <input
                        type="text"
                        placeholder={t.jumpPlaceholder}
                        value={formatCode(joinInput)}
                        onChange={(e) => setJoinInput(normalizeCode(e.target.value))}
                        aria-label={t.jumpAria}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="submit"
                        className="art-pill-cta art-pill-cta-sm"
                        disabled={normalizeCode(joinInput).length !== 8}
                      >
                        {t.jumpOpen}
                      </button>
                    </form>

                    <section className="stat-card">
                      <div className="panel-head">
                        <span className="art-overline overline-brand">
                          <img src="/brand/amber-star.svg" alt="" className="amber-star" aria-hidden="true" />
                          <span>SHARE CODE</span>
                        </span>
                        {isHomeMode && (
                          <button
                            type="button"
                            className="text-action"
                            onClick={handleRotateCode}
                            disabled={rotating}
                          >
                            <RefreshCw size={11} className={rotating ? 'spin' : ''} />
                            <span>{t.rotateBtn}</span>
                          </button>
                        )}
                      </div>

                      <div className="code-row">
                        <button
                          key={data.room.code}
                          type="button"
                          className="code-display-btn fade-swap"
                          onClick={() =>
                            handleCopyText('code', formatCode(data.room.code), t.toastCopiedCode)
                          }
                          title={t.copyCodeTitle}
                        >
                          <strong className="code-display">{formatCode(data.room.code)}</strong>
                        </button>
                        <button
                          type="button"
                          className="art-pill-cta art-pill-cta-xs"
                          onClick={() =>
                            handleCopyText('code', formatCode(data.room.code), t.toastCopiedCode)
                          }
                        >
                          {copiedKey === 'code' ? <Check size={12} className="ico-pop" /> : <Copy size={12} />}
                          <span>{copiedKey === 'code' ? t.copiedBtn : t.copyBtn}</span>
                        </button>
                      </div>

                      <RoomTimer
                        expiresAt={data.room.expires_at}
                        clockOffset={clockOffset}
                        hasContent={hasContent}
                        lang={lang}
                      />
                    </section>

                    <section className="stat-card">
                      <div className="panel-head">
                        <span className="art-overline">QR & SHARE LINK</span>
                        {data.permissions.can_delete_room ? (
                          <button
                            type="button"
                            className={`burn-inline-btn ${confirmBurn ? 'confirm' : ''}`}
                            onClick={handleBurnRoom}
                            disabled={burning}
                          >
                            <Trash2 size={12} />
                            <span>
                              {burning ? t.burning : confirmBurn ? t.burnConfirm : t.burnNow}
                            </span>
                          </button>
                        ) : (
                          <span className="lock-inline">
                            <Lock size={11} />
                            <span>{t.ownerOnlyDel}</span>
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        className="qr-paper qr-paper-btn"
                        onClick={() => qrDataUrl && setQrModalOpen(true)}
                        disabled={!qrDataUrl}
                        title={t.qrTitle}
                      >
                        {qrDataUrl ? (
                          <img
                            key={`${data.room.code}-${theme}`}
                            className="fade-swap"
                            src={qrDataUrl}
                            alt={t.qrAlt(formatCode(data.room.code))}
                            width={168}
                            height={168}
                          />
                        ) : (
                          <div className="qr-placeholder">{t.qrPlaceholder}</div>
                        )}
                        <span className="qr-caption">
                          <Maximize2 size={11} className="qr-zoom-ico" aria-hidden="true" />
                          <span>{t.qrCaption}</span>
                        </span>
                      </button>

                      <div className="share-link-row">
                        <input
                          type="text"
                          readOnly
                          value={shareUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          aria-label={t.shareLinkAria}
                        />
                        <button
                          type="button"
                          className="art-pill-btn art-pill-btn-xs"
                          onClick={() => handleCopyText('link', shareUrl, t.toastCopiedLink)}
                        >
                          {copiedKey === 'link' ? <Check size={12} /> : <Link2 size={12} />}
                          <span>{copiedKey === 'link' ? t.copiedBtn : t.copyBtn}</span>
                        </button>
                      </div>
                    </section>
                  </aside>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* QR Code Zoom & Download Lightbox */}
      {qrModalOpen && data && qrDataUrl && (
        <div
          className="art-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t.qrModalAria}
          onClick={() => setQrModalOpen(false)}
        >
          <div className="art-modal art-modal-qr" onClick={(e) => e.stopPropagation()}>
            <div className="panel-head">
              <span className="art-overline overline-brand">
                <img src="/brand/amber-star.svg" alt="" className="amber-star" aria-hidden="true" />
                <span>SWANOTE QR CODE</span>
              </span>
              <button
                type="button"
                className="art-icon-btn"
                onClick={() => setQrModalOpen(false)}
                aria-label={t.closeModalAria}
              >
                <X size={16} />
              </button>
            </div>
            <div className="qr-paper qr-paper-lg">
              <img
                src={qrDataUrl}
                alt={t.qrAltLarge(formatCode(data.room.code))}
                width={260}
                height={260}
              />
            </div>
            <div className="qr-modal-meta">
              <strong className="code-display">{formatCode(data.room.code)}</strong>
              <span className="mono-cap muted-cap">{shareUrl}</span>
            </div>
            <div className="qr-modal-actions">
              <button
                type="button"
                className="art-pill-btn"
                onClick={() => handleCopyText('qr-link', shareUrl, t.toastCopiedLink)}
              >
                {copiedKey === 'qr-link' ? <Check size={14} className="ico-pop" /> : <Link2 size={14} />}
                <span>{copiedKey === 'qr-link' ? t.copiedLink : t.copyLink}</span>
              </button>
              <button type="button" className="art-pill-cta" onClick={handleDownloadQr}>
                <Download size={14} />
                <span>{t.downloadQrPng}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safe Raster Image Preview Lightbox */}
      {imagePreview && (
        <div
          className="art-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t.imgPreviewAria(imagePreview.fileName)}
          onClick={closeImagePreview}
        >
          <div className="art-modal art-modal-image" onClick={(e) => e.stopPropagation()}>
            <div className="panel-head">
              <div className="image-modal-title">
                <strong>{imagePreview.fileName}</strong>
                <span className="mono-cap muted-cap">{formatBytes(imagePreview.sizeBytes)}</span>
              </div>
              <div className="image-modal-actions">
                <a
                  href={imagePreview.url}
                  download={imagePreview.fileName}
                  className="art-pill-btn art-pill-btn-xs"
                >
                  <Download size={12} />
                  <span>{t.downloadBtn}</span>
                </a>
                <button
                  type="button"
                  className="art-icon-btn"
                  onClick={closeImagePreview}
                  aria-label={t.closePreviewAria}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="image-preview-stage">
              <img src={imagePreview.url} alt={imagePreview.fileName} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
