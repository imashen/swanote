import { useCallback, useEffect, useRef, useState } from 'react';
import { MESSAGES, type Lang } from '../i18n/messages';

export interface LanPeer {
  id: string;
  name: string;
  device_type: 'desktop' | 'mobile' | 'tablet';
  os: string;
  browser: string;
  joined_at: number;
}

export interface TransferItem {
  id: string;
  direction: 'send' | 'receive';
  peerId: string;
  peerName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  bytesDone: number;
  speedBps: number;
  status: 'queued' | 'connecting' | 'transferring' | 'done' | 'error';
  downloadUrl?: string;
  error?: string;
  ts: number;
}

export interface LanClipboardMsg {
  id: string;
  from: string;
  fromName: string;
  text: string;
  ts: number;
  autoCopied: boolean;
  direction: 'in' | 'out';
}

interface UseLanPeersOptions {
  lang: Lang;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const CHUNK_SIZE = 64 * 1024; // 64 KB
const HIGH_WATER_BYTES = 4 * 1024 * 1024; // 4 MB
const LOW_WATER_BYTES = 1 * 1024 * 1024; // 1 MB
const DEVICE_NAME_KEY = 'swanote_device_name';
const AUTO_CLIP_KEY = 'swanote_auto_clipboard';

function detectDeviceMeta() {
  const ua = navigator.userAgent;
  let deviceType: 'desktop' | 'mobile' | 'tablet' = 'desktop';
  if (/iPad|Tablet|PlayBook/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = 'tablet';
  } else if (/Mobi|iPhone|iPod|Android/i.test(ua)) {
    deviceType = 'mobile';
  }

  let os = 'Unknown';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return { deviceType, os, browser };
}

interface IncomingFileState {
  transferId: string;
  remoteTransferId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  received: number;
  chunks: BlobPart[];
  startedAt: number;
}

interface PeerConnectionEntry {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  incoming: IncomingFileState | null;
  readyWaiters: Array<() => void>;
}

export function useLanPeers({ lang, onToast }: UseLanPeersOptions) {
  const [wsConnected, setWsConnected] = useState(false);
  const [selfPeer, setSelfPeer] = useState<LanPeer | null>(null);
  const [peers, setPeers] = useState<LanPeer[]>([]);
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [lanMessages, setLanMessages] = useState<LanClipboardMsg[]>([]);
  const [autoClipboard, setAutoClipboardState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_CLIP_KEY) === '1' && window.isSecureContext;
    } catch {
      return false;
    }
  });
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [siteUrl, setSiteUrl] = useState<string>('');

  const clipboardSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard && typeof navigator.clipboard.readText === 'function') &&
    (typeof window === 'undefined' ? false : window.isSecureContext);

  const wsRef = useRef<WebSocket | null>(null);
  const selfRef = useRef<LanPeer | null>(null);
  const peersRef = useRef<LanPeer[]>([]);
  const connsRef = useRef<Map<string, PeerConnectionEntry>>(new Map());
  const sendQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  const autoClipRef = useRef(autoClipboard);
  const lastSyncedTextRef = useRef('');
  const langRef = useRef<Lang>(lang);
  const onToastRef = useRef(onToast);

  selfRef.current = selfPeer;
  peersRef.current = peers;
  autoClipRef.current = autoClipboard;
  langRef.current = lang;
  onToastRef.current = onToast;

  // Fetch local LAN IPv4 addresses once so QR code & share link can target Wi-Fi devices.
  useEffect(() => {
    fetch('/api/network')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.lan_ips)) {
          setLanIps(d.lan_ips);
        }
        if (d && typeof d.site_url === 'string') {
          setSiteUrl(d.site_url);
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const updateTransfer = useCallback((id: string, patch: Partial<TransferItem>) => {
    setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const addTransfer = useCallback((item: TransferItem) => {
    setTransfers((prev) => [item, ...prev].slice(0, 50));
  }, []);

  const sendWS = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const closePeerConn = useCallback((peerId: string) => {
    sendQueuesRef.current.delete(peerId);
    const entry = connsRef.current.get(peerId);
    if (!entry) return;
    connsRef.current.delete(peerId);
    try {
      entry.dc?.close();
    } catch {
      // ignore
    }
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
  }, []);

  const handleIncomingClipboard = useCallback(
    async (from: string, fromName: string, text: string, ts: number) => {
      let autoCopied = false;
      if (autoClipRef.current && window.isSecureContext && navigator.clipboard?.writeText) {
        if (document.hasFocus()) {
          try {
            lastSyncedTextRef.current = text;
            await navigator.clipboard.writeText(text);
            autoCopied = true;
          } catch {
            autoCopied = false;
          }
        }
      }
      setLanMessages((prev) => [
        {
          id: `${ts}-${Math.random().toString(36).slice(2, 8)}`,
          from,
          fromName,
          text,
          ts,
          autoCopied,
          direction: 'in',
        },
        ...prev.slice(0, 24),
      ]);
      onToastRef.current(
        autoCopied
          ? MESSAGES[langRef.current].lan.autoSyncedFrom(fromName)
          : MESSAGES[langRef.current].lan.receivedFrom(fromName),
        'success',
      );
    },
    [],
  );

  const attachDataChannel = useCallback(
    (peerId: string, entry: PeerConnectionEntry, dc: RTCDataChannel) => {
      entry.dc = dc;
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = LOW_WATER_BYTES;

      dc.onopen = () => {
        const waiters = entry.readyWaiters.splice(0);
        for (const resolve of waiters) resolve();
      };

      dc.onclose = () => {
        if (entry.dc === dc) {
          entry.dc = null;
        }
      };

      dc.onmessage = (event) => {
        const peerName =
          peersRef.current.find((p) => p.id === peerId)?.name ??
          MESSAGES[langRef.current].lan.fallbackPeer;
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'file-meta') {
              const id = `rx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
              const remoteTransferId = typeof msg.transferId === 'string' ? msg.transferId : '';
              entry.incoming = {
                transferId: id,
                remoteTransferId,
                fileName: String(msg.name || 'file.bin'),
                fileSize: Number(msg.size || 0),
                mimeType: String(msg.mime || 'application/octet-stream'),
                received: 0,
                chunks: [],
                startedAt: performance.now(),
              };
              addTransfer({
                id,
                direction: 'receive',
                peerId,
                peerName,
                fileName: entry.incoming.fileName,
                fileSize: entry.incoming.fileSize,
                mimeType: entry.incoming.mimeType,
                bytesDone: 0,
                speedBps: 0,
                status: 'transferring',
                ts: Date.now(),
              });
            } else if (
              msg.type === 'file-done' &&
              entry.incoming &&
              (!msg.transferId || entry.incoming.remoteTransferId === msg.transferId)
            ) {
              const inc = entry.incoming;
              entry.incoming = null;
              const blob = new Blob(inc.chunks, { type: inc.mimeType });
              const url = URL.createObjectURL(blob);
              const elapsedSec = Math.max(0.05, (performance.now() - inc.startedAt) / 1000);
              updateTransfer(inc.transferId, {
                bytesDone: inc.received,
                speedBps: inc.received / elapsedSec,
                status: 'done',
                downloadUrl: url,
              });
              onToastRef.current(MESSAGES[langRef.current].lan.receivedFile(inc.fileName), 'success');
            } else if (msg.type === 'clipboard' && typeof msg.text === 'string' && msg.text.length > 0) {
              void handleIncomingClipboard(peerId, peerName, msg.text, Date.now());
            }
          } catch {
            // ignore malformed data channel message
          }
          return;
        }

        // Binary chunk
        if (event.data instanceof ArrayBuffer && entry.incoming) {
          const inc = entry.incoming;
          inc.chunks.push(event.data);
          inc.received += event.data.byteLength;
          const elapsedSec = Math.max(0.05, (performance.now() - inc.startedAt) / 1000);
          // Throttle state updates to keep high-speed transfers silky smooth
          if (inc.received === inc.fileSize || inc.chunks.length % 16 === 0) {
            updateTransfer(inc.transferId, {
              bytesDone: inc.received,
              speedBps: inc.received / elapsedSec,
            });
          }
        }
      };
    },
    [addTransfer, handleIncomingClipboard, updateTransfer],
  );

  const ensurePeerConn = useCallback(
    (peerId: string): PeerConnectionEntry => {
      const existing = connsRef.current.get(peerId);
      if (existing && existing.pc.connectionState !== 'failed' && existing.pc.connectionState !== 'closed') {
        return existing;
      }
      if (existing) closePeerConn(peerId);

      // Pure local/LAN ICE configuration (no external STUN required for same-LAN speed).
      const pc = new RTCPeerConnection({ iceServers: [] });
      const entry: PeerConnectionEntry = {
        pc,
        dc: null,
        makingOffer: false,
        ignoreOffer: false,
        incoming: null,
        readyWaiters: [],
      };
      connsRef.current.set(peerId, entry);

      pc.onicecandidate = ({ candidate }) => {
        if (candidate) {
          sendWS({ type: 'signal', to: peerId, data: { candidate } });
        }
      };

      pc.onnegotiationneeded = async () => {
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          sendWS({ type: 'signal', to: peerId, data: { description: pc.localDescription } });
        } catch {
          // ignore negotiation error
        } finally {
          entry.makingOffer = false;
        }
      };

      pc.ondatachannel = (event) => {
        attachDataChannel(peerId, entry, event.channel);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          if (entry.incoming) {
            updateTransfer(entry.incoming.transferId, {
              status: 'error',
              error: MESSAGES[langRef.current].lan.connLost,
            });
            entry.incoming = null;
          }
        }
      };

      return entry;
    },
    [attachDataChannel, closePeerConn, sendWS, updateTransfer],
  );

  const handleSignal = useCallback(
    async (fromId: string, data: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) => {
      const entry = ensurePeerConn(fromId);
      const selfId = selfRef.current?.id ?? '';
      const polite = selfId < fromId;

      try {
        if (data.description) {
          const desc = data.description;
          const offerCollision =
            desc.type === 'offer' && (entry.makingOffer || entry.pc.signalingState !== 'stable');
          entry.ignoreOffer = !polite && offerCollision;
          if (entry.ignoreOffer) return;

          await entry.pc.setRemoteDescription(desc);
          if (desc.type === 'offer') {
            await entry.pc.setLocalDescription();
            sendWS({ type: 'signal', to: fromId, data: { description: entry.pc.localDescription } });
          }
        } else if (data.candidate) {
          try {
            await entry.pc.addIceCandidate(data.candidate);
          } catch (err) {
            if (!entry.ignoreOffer) throw err;
          }
        }
      } catch {
        // ignore transient signaling race errors
      }
    },
    [ensurePeerConn, sendWS],
  );

  const waitForChannelOpen = useCallback(
    async (peerId: string): Promise<RTCDataChannel> => {
      const entry = ensurePeerConn(peerId);
      if (entry.dc && entry.dc.readyState === 'open') {
        return entry.dc;
      }
      if (!entry.dc) {
        const dc = entry.pc.createDataChannel('swanote-p2p', { ordered: true });
        attachDataChannel(peerId, entry, dc);
      }
      return new Promise<RTCDataChannel>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          reject(new Error(MESSAGES[langRef.current].lan.connTimeout));
        }, 12000);
        entry.readyWaiters.push(() => {
          window.clearTimeout(timer);
          if (entry.dc && entry.dc.readyState === 'open') {
            resolve(entry.dc);
          } else {
            reject(new Error(MESSAGES[langRef.current].lan.channelNotReady));
          }
        });
      });
    },
    [attachDataChannel, ensurePeerConn],
  );

  // WebSocket lifecycle with exponential backoff reconnect
  useEffect(() => {
    let closedByEffect = false;
    let reconnectTimer = 0;
    let attempt = 0;

    const connect = () => {
      if (closedByEffect) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/api/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setWsConnected(true);
        const meta = detectDeviceMeta();
        let savedName = '';
        try {
          savedName = localStorage.getItem(DEVICE_NAME_KEY) ?? '';
        } catch {
          // ignore
        }
        ws.send(
          JSON.stringify({
            type: 'hello',
            device_type: meta.deviceType,
            os: meta.os,
            browser: meta.browser,
            name: savedName,
          }),
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          switch (msg.type) {
            case 'welcome':
              setSelfPeer(msg.self);
              setPeers(Array.isArray(msg.peers) ? msg.peers : []);
              break;
            case 'peer-joined':
              if (msg.peer?.id) {
                setPeers((prev) =>
                  prev.some((p) => p.id === msg.peer.id) ? prev : [...prev, msg.peer],
                );
              }
              break;
            case 'peer-left':
              if (msg.id) {
                closePeerConn(msg.id);
                setPeers((prev) => prev.filter((p) => p.id !== msg.id));
              }
              break;
            case 'peer-updated':
              if (msg.peer?.id) {
                if (msg.peer.id === selfRef.current?.id) {
                  setSelfPeer(msg.peer);
                } else {
                  setPeers((prev) => prev.map((p) => (p.id === msg.peer.id ? msg.peer : p)));
                }
              }
              break;
            case 'signal':
              if (msg.from && msg.data) {
                void handleSignal(msg.from, msg.data);
              }
              break;
            case 'lan-clipboard':
              if (msg.from && typeof msg.text === 'string') {
                void handleIncomingClipboard(
                  msg.from,
                  String(msg.from_name || MESSAGES[langRef.current].lan.fallbackPeer),
                  msg.text,
                  Number(msg.ts || Date.now()),
                );
              }
              break;
          }
        } catch {
          // ignore invalid frame
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (closedByEffect) return;
        const delay = Math.min(8000, 800 * Math.pow(1.6, attempt++));
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closedByEffect = true;
      window.clearTimeout(reconnectTimer);
      for (const peerId of Array.from(connsRef.current.keys())) {
        closePeerConn(peerId);
      }
      wsRef.current?.close();
    };
  }, [closePeerConn, handleIncomingClipboard, handleSignal]);

  const renameSelf = useCallback(
    (name: string) => {
      const clean = name.trim().slice(0, 32);
      if (!clean) return;
      try {
        localStorage.setItem(DEVICE_NAME_KEY, clean);
      } catch {
        // ignore
      }
      sendWS({ type: 'rename', name: clean });
    },
    [sendWS],
  );

  const sendLanClipboard = useCallback(
    (text: string, targetPeerIds?: string[]) => {
      if (!text.trim()) return;
      lastSyncedTextRef.current = text;
      const targets =
        targetPeerIds && targetPeerIds.length > 0
          ? targetPeerIds
          : peersRef.current.map((p) => p.id);

      if (targets.length === 0) {
        onToastRef.current(MESSAGES[langRef.current].lan.noPeers, 'info');
        return;
      }

      if (targetPeerIds && targetPeerIds.length > 0) {
        for (const id of targetPeerIds) {
          sendWS({ type: 'lan-clipboard', to: id, text });
        }
      } else {
        sendWS({ type: 'lan-clipboard', text });
      }

      setLanMessages((prev) => [
        {
          id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          from: selfRef.current?.id ?? 'self',
          fromName:
            targets.length === 1
              ? peersRef.current.find((p) => p.id === targets[0])?.name ??
                MESSAGES[langRef.current].lan.fallbackPeer
              : MESSAGES[langRef.current].lan.multiPeersLabel(targets.length),
          text,
          ts: Date.now(),
          autoCopied: false,
          direction: 'out',
        },
        ...prev.slice(0, 24),
      ]);
    },
    [sendWS],
  );

  const sendFileToPeer = useCallback(
    async (peerId: string, file: File) => {
      const peerName =
        peersRef.current.find((p) => p.id === peerId)?.name ??
        MESSAGES[langRef.current].lan.fallbackPeer;
      const transferId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const prevQueue = sendQueuesRef.current.get(peerId);
      addTransfer({
        id: transferId,
        direction: 'send',
        peerId,
        peerName,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'application/octet-stream',
        bytesDone: 0,
        speedBps: 0,
        status: prevQueue ? 'queued' : 'connecting',
        ts: Date.now(),
      });

      // Serialize outgoing file transfers per peer so chunks never interleave on the shared DataChannel.
      const runOne = async () => {
        try {
          updateTransfer(transferId, { status: 'connecting' });
          const dc = await waitForChannelOpen(peerId);
          const startedAt = performance.now();
          updateTransfer(transferId, { status: 'transferring' });

          dc.send(
            JSON.stringify({
              type: 'file-meta',
              transferId,
              name: file.name,
              size: file.size,
              mime: file.type || 'application/octet-stream',
            }),
          );

          let offset = 0;
          let chunkCount = 0;
          while (offset < file.size) {
            if (dc.bufferedAmount > HIGH_WATER_BYTES) {
              await new Promise<void>((resolve) => {
                const onLow = () => {
                  dc.removeEventListener('bufferedamountlow', onLow);
                  resolve();
                };
                dc.addEventListener('bufferedamountlow', onLow);
                window.setTimeout(onLow, 120);
              });
            }
            const slice = file.slice(offset, offset + CHUNK_SIZE);
            const buf = await slice.arrayBuffer();
            dc.send(buf);
            offset += buf.byteLength;
            chunkCount++;

            if (offset === file.size || chunkCount % 16 === 0) {
              const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
              updateTransfer(transferId, {
                bytesDone: offset,
                speedBps: offset / elapsedSec,
              });
            }
          }

          dc.send(JSON.stringify({ type: 'file-done', transferId }));
          const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
          updateTransfer(transferId, {
            bytesDone: file.size,
            speedBps: file.size / elapsedSec,
            status: 'done',
          });
          onToastRef.current(MESSAGES[langRef.current].lan.sentFile(file.name), 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : MESSAGES[langRef.current].lan.sendFail;
          updateTransfer(transferId, { status: 'error', error: msg });
          onToastRef.current(msg, 'error');
        }
      };

      const nextPromise = (prevQueue ?? Promise.resolve()).then(runOne, runOne);
      sendQueuesRef.current.set(peerId, nextPromise);
      await nextPromise;
      if (sendQueuesRef.current.get(peerId) === nextPromise) {
        sendQueuesRef.current.delete(peerId);
      }
    },
    [addTransfer, updateTransfer, waitForChannelOpen],
  );

  const pushLocalClipboard = useCallback(
    async (targetPeerIds?: string[]) => {
      const m = MESSAGES[langRef.current].lan;
      if (!clipboardSupported) {
        onToastRef.current(m.clipboardHttpLimit, 'info');
        return;
      }
      try {
        const text = await navigator.clipboard.readText();
        if (!text.trim()) {
          onToastRef.current(m.clipboardEmpty, 'info');
          return;
        }
        sendLanClipboard(text, targetPeerIds);
        onToastRef.current(m.clipboardPushed, 'success');
      } catch {
        onToastRef.current(m.clipboardNoPerm, 'error');
      }
    },
    [clipboardSupported, sendLanClipboard],
  );

  const setAutoClipboard = useCallback(
    async (enabled: boolean) => {
      const m = MESSAGES[langRef.current].lan;
      if (!enabled) {
        setAutoClipboardState(false);
        try {
          localStorage.setItem(AUTO_CLIP_KEY, '0');
        } catch {
          // ignore
        }
        return;
      }
      if (!clipboardSupported) {
        onToastRef.current(m.autoClipHttpLimit, 'info');
        return;
      }
      try {
        // Trigger browser clipboard permission prompt on direct user gesture.
        const initial = await navigator.clipboard.readText();
        lastSyncedTextRef.current = initial;
        setAutoClipboardState(true);
        try {
          localStorage.setItem(AUTO_CLIP_KEY, '1');
        } catch {
          // ignore
        }
        onToastRef.current(m.autoClipEnabled, 'success');
      } catch {
        onToastRef.current(m.autoClipPermHint, 'error');
      }
    },
    [clipboardSupported],
  );

  // Auto-sync OS clipboard when enabled & tab is focused
  useEffect(() => {
    if (!autoClipboard || !clipboardSupported) return;

    const checkClipboard = async () => {
      if (!document.hasFocus() || peersRef.current.length === 0) return;
      try {
        const text = await navigator.clipboard.readText();
        if (text && text !== lastSyncedTextRef.current) {
          lastSyncedTextRef.current = text;
          sendLanClipboard(text);
        }
      } catch {
        // ignore permission loss when unfocused
      }
    };

    const onFocus = () => void checkClipboard();
    const timer = window.setInterval(() => void checkClipboard(), 1500);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [autoClipboard, clipboardSupported, sendLanClipboard]);

  const dismissTransfer = useCallback((id: string) => {
    setTransfers((prev) => {
      const target = prev.find((t) => t.id === id);
      if (target?.downloadUrl) {
        URL.revokeObjectURL(target.downloadUrl);
      }
      return prev.filter((t) => t.id !== id);
    });
  }, []);

  const dismissLanMessage = useCallback((id: string) => {
    setLanMessages((prev) => prev.filter((m) => m.id !== id));
  }, []);

  return {
    wsConnected,
    selfPeer,
    peers,
    lanIps,
    siteUrl,
    transfers,
    lanMessages,
    autoClipboard,
    clipboardSupported,
    renameSelf,
    setAutoClipboard,
    pushLocalClipboard,
    sendLanClipboard,
    sendFileToPeer,
    dismissTransfer,
    dismissLanMessage,
  };
}
