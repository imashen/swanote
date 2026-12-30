import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Info } from 'lucide-react';
import { ClipboardWorkspace } from './components/ClipboardWorkspace';
import { SplashIntro, type SplashPhase } from './components/SplashIntro';
import { normalizeCode } from './api/client';
import { MESSAGES, type Lang } from './i18n/messages';

export type Theme = 'light' | 'dark';

interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
  leaving?: boolean;
}

const THEME_STORAGE_KEY = 'swanote_clip_theme';
const LANG_STORAGE_KEY = 'swanote_clip_lang';

function readInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function readInitialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  return 'zh';
}

function readCodeFromPath(): string | null {
  const match = window.location.pathname.match(/^\/c\/([^/]+)$/);
  if (!match) return null;
  const code = normalizeCode(decodeURIComponent(match[1]));
  return code.length === 8 ? code : null;
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => readInitialTheme());
  const [lang, setLang] = useState<Lang>(() => readInitialLang());
  const [routeCode, setRouteCode] = useState<string | null>(() => readCodeFromPath());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [splashPhase, setSplashPhase] = useState<SplashPhase>('playing');
  const timersRef = useRef<number[]>([]);

  const handleInitialReady = useCallback(() => {
    setWorkspaceReady(true);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    document.title = MESSAGES[lang].pageTitle;
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
  }, [lang]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    };
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const rmTimer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 280);
    timersRef.current.push(rmTimer);
  }, []);

  const pushToast = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info') => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev.slice(-2), { id, message, tone, leaving: false }]);
      const leaveTimer = window.setTimeout(() => {
        setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
      }, 2450);
      const rmTimer = window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 2750);
      timersRef.current.push(leaveTimer, rmTimer);
    },
    [],
  );

  useEffect(() => {
    const onPop = () => setRouteCode(readCodeFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigateHome = useCallback(() => {
    window.history.pushState({}, '', '/');
    setRouteCode(null);
  }, []);

  const navigateCode = useCallback((code: string) => {
    const norm = normalizeCode(code);
    if (norm.length !== 8) return;
    window.history.pushState({}, '', `/c/${norm}`);
    setRouteCode(norm);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const toggleLang = useCallback(() => {
    setLang((prev) => (prev === 'zh' ? 'en' : 'zh'));
  }, []);

  return (
    <>
      <ClipboardWorkspace
        theme={theme}
        onToggleTheme={toggleTheme}
        lang={lang}
        onToggleLang={toggleLang}
        routeCode={routeCode}
        onGoHome={navigateHome}
        onOpenCode={navigateCode}
        onToast={pushToast}
        onInitialReady={handleInitialReady}
        hideBrandLogo={splashPhase !== 'done'}
        splashPhase={splashPhase}
      />

      <SplashIntro theme={theme} lang={lang} ready={workspaceReady} onPhaseChange={setSplashPhase} />

      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`toast ${t.tone} ${t.leaving ? 'leaving' : ''}`}
            onClick={() => dismissToast(t.id)}
            title={MESSAGES[lang].toastClose}
          >
            {t.tone === 'success' ? (
              <Check size={14} className="toast-ico" aria-hidden="true" />
            ) : t.tone === 'error' ? (
              <AlertCircle size={14} className="toast-ico" aria-hidden="true" />
            ) : (
              <Info size={14} className="toast-ico" aria-hidden="true" />
            )}
            <span>{t.message}</span>
          </button>
        ))}
      </div>
    </>
  );
}
