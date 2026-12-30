import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Theme } from '../App';
import { MESSAGES, type Lang } from '../i18n/messages';

export type SplashPhase = 'playing' | 'docking' | 'done';

interface SplashIntroProps {
  theme: Theme;
  lang: Lang;
  ready: boolean;
  onPhaseChange: (phase: SplashPhase) => void;
}

const MIN_PLAY_MS = 1060;
const GIF_LOAD_FALLBACK_MS = 800;
const SLOW_HINT_MS = 1800;
const MAX_WAIT_MS = 4500;
const REDUCED_MAX_WAIT_MS = 900;
const DOCK_DURATION_MS = 640;
const BACKDROP_FADE_MS = 480;
const EASE_OUT_EXPO = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function SplashIntro({ theme, lang, ready, onPhaseChange }: SplashIntroProps) {
  const [phase, setPhase] = useState<SplashPhase>('playing');
  const [mounted, setMounted] = useState(true);
  const [gifFailed, setGifFailed] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [showSlowHint, setShowSlowHint] = useState(false);
  const [reducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const logoRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const gifImgRef = useRef<HTMLImageElement | null>(null);
  const dockingStartedRef = useRef(false);
  const minStartedRef = useRef(false);
  const playTimerRef = useRef<number | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const onPhaseChangeRef = useRef(onPhaseChange);
  onPhaseChangeRef.current = onPhaseChange;

  const beginMinPlayback = useCallback(() => {
    if (minStartedRef.current) return;
    minStartedRef.current = true;
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    playTimerRef.current = window.setTimeout(() => {
      setMinElapsed(true);
    }, MIN_PLAY_MS);
  }, []);

  // Hand off from HTML #pre-splash to React overlay with zero frame gap
  useLayoutEffect(() => {
    const pre = document.getElementById('pre-splash');
    if (pre && pre.parentNode) {
      pre.parentNode.removeChild(pre);
    }
  }, []);

  // Single mount-only timer lifecycle: never cancelled by late GIF onLoad
  useEffect(() => {
    if (reducedMotion) {
      minStartedRef.current = true;
      setMinElapsed(true);
      const maxTimer = window.setTimeout(() => setTimedOut(true), REDUCED_MAX_WAIT_MS);
      return () => window.clearTimeout(maxTimer);
    }

    if (gifImgRef.current?.complete) {
      beginMinPlayback();
    } else {
      fallbackTimerRef.current = window.setTimeout(beginMinPlayback, GIF_LOAD_FALLBACK_MS);
    }

    const hintTimer = window.setTimeout(() => setShowSlowHint(true), SLOW_HINT_MS);
    // Unconditional safety valve: guarantees splash never stays stuck
    const maxTimer = window.setTimeout(() => {
      setMinElapsed(true);
      setTimedOut(true);
    }, MAX_WAIT_MS);

    return () => {
      if (playTimerRef.current !== null) {
        window.clearTimeout(playTimerRef.current);
        playTimerRef.current = null;
      }
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      window.clearTimeout(hintTimer);
      window.clearTimeout(maxTimer);
    };
  }, [reducedMotion, beginMinPlayback]);

  // Step 1: enter docking phase once both minimum playback and workspace ready state finish
  useEffect(() => {
    if (dockingStartedRef.current) return;
    if (!minElapsed || (!ready && !timedOut)) return;

    dockingStartedRef.current = true;
    setPhase('docking');
    onPhaseChangeRef.current(reducedMotion ? 'done' : 'docking');
  }, [minElapsed, ready, timedOut, reducedMotion]);

  // Step 2: run GPU-composited Web Animations API flight & fade, then hand off on exact painted frame
  useEffect(() => {
    if (phase !== 'docking') return;

    if (reducedMotion) {
      const unmountTimer = window.setTimeout(() => {
        setPhase('done');
        setMounted(false);
      }, 220);
      return () => window.clearTimeout(unmountTimer);
    }

    const logoEl = logoRef.current;
    const backdropEl = backdropRef.current;
    const dstEl = document.querySelector<HTMLElement>('.art-brand .brand-logo');

    let finished = false;
    let rafId = 0;
    let fallbackTimer = 0;
    let logoAnim: Animation | null = null;
    let backdropAnim: Animation | null = null;

    const finishDocking = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(fallbackTimer);
      // Reveal real transparent navbar SVG first, then unmount on next painted frame
      onPhaseChangeRef.current('done');
      rafId = window.requestAnimationFrame(() => {
        setPhase('done');
        setMounted(false);
      });
    };

    let dx = 0;
    let dy = 0;
    let scale = 1;
    if (logoEl && dstEl) {
      const src = logoEl.getBoundingClientRect();
      const dst = dstEl.getBoundingClientRect();
      if (src.width > 0 && src.height > 0 && dst.width > 0 && dst.height > 0) {
        dx = dst.left + dst.width / 2 - (src.left + src.width / 2);
        dy = dst.top + dst.height / 2 - (src.top + src.height / 2);
        scale = dst.height / src.height;
      }
    }

    if (logoEl && typeof logoEl.animate === 'function') {
      logoAnim = logoEl.animate(
        [
          { transform: 'translate3d(0, 0, 0) scale(1)' },
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
        ],
        {
          duration: DOCK_DURATION_MS,
          easing: EASE_OUT_EXPO,
          fill: 'forwards',
        },
      );
      if (backdropEl && typeof backdropEl.animate === 'function') {
        backdropAnim = backdropEl.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: BACKDROP_FADE_MS,
          delay: 40,
          easing: EASE_OUT_EXPO,
          fill: 'forwards',
        });
      }
      void logoAnim.finished.then(finishDocking, finishDocking);
      fallbackTimer = window.setTimeout(finishDocking, DOCK_DURATION_MS + 260);
    } else {
      fallbackTimer = window.setTimeout(finishDocking, 0);
    }

    return () => {
      finished = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(fallbackTimer);
      logoAnim?.cancel();
      backdropAnim?.cancel();
    };
  }, [phase, reducedMotion]);

  if (!mounted) return null;

  const gifSrc = `/brand/logo-intro-${theme}.gif`;
  const svgSrc = `/brand/logo-horizontal-${theme}.svg`;
  const isDocking = phase === 'docking' || phase === 'done';

  return (
    <div
      className={`splash-root ${isDocking ? 'is-docking' : ''} ${reducedMotion ? 'is-reduced' : ''}`}
      aria-hidden="true"
    >
      <div ref={backdropRef} className="splash-backdrop" />
      <div className="splash-logo-stage">
        <div ref={logoRef} className="splash-logo-frame">
          {!gifFailed && (
            <img
              ref={gifImgRef}
              src={gifSrc}
              alt=""
              className="splash-logo-gif"
              decoding="sync"
              onLoad={beginMinPlayback}
              onError={() => {
                setGifFailed(true);
                beginMinPlayback();
              }}
            />
          )}
          <img
            src={svgSrc}
            alt=""
            className={`splash-logo-svg ${isDocking || gifFailed ? 'is-visible' : ''}`}
            decoding="sync"
          />
        </div>
        <p className={`splash-status ${showSlowHint && !ready && !isDocking ? 'is-visible' : ''}`}>
          {MESSAGES[lang].splashConnecting}
        </p>
      </div>
    </div>
  );
}
