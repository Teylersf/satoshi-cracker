'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    SATOSHI_HASH160?: Map<string, [string, number]>;
    SATOSHI_TOTAL_BTC?: number;
  }
}

// Worker source template — __SECP_URL__/__SHA256_URL__/__RIPEMD_URL__ are
// replaced at runtime with blob: URLs of pre-fetched bundled modules so the
// worker doesn't have to follow any cross-origin redirects at import time.
const WORKER_SRC_TEMPLATE = `
import { getPublicKey, utils } from '__SECP_URL__';
import { sha256 } from '__SHA256_URL__';
import { ripemd160 } from '__RIPEMD_URL__';

const HEX = Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'));
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function toHex(u8){let s='';for(let i=0;i<u8.length;i++)s+=HEX[u8[i]];return s;}
function b58(b){let lead=0;for(const x of b){if(x!==0)break;lead++;}let n=0n;for(const x of b)n=n*256n+BigInt(x);let out='';while(n>0n){out=B58[Number(n%58n)]+out;n/=58n;}return '1'.repeat(lead)+out;}
function hash160Hex(pk){return toHex(ripemd160(sha256(getPublicKey(pk,false))));}
function addrFromPk(pk){const pub=getPublicKey(pk,true);const h=ripemd160(sha256(pub));const v=new Uint8Array(21);v[0]=0;v.set(h,1);const cs=sha256(sha256(v)).subarray(0,4);const f=new Uint8Array(25);f.set(v);f.set(cs,21);return b58(f);}

self.onmessage = function(ev) {
  const data = ev.data;
  if (data.type !== 'init') return;
  const map = new Map(data.entries);
  let count=0, lastPrivHex='', lastAddr='', lastReport=Date.now(), disp=0;
  for(;;) {
    for (let i=0;i<150;i++) {
      const pk = utils.randomPrivateKey();
      const h = hash160Hex(pk);
      count++;
      const hit = map.get(h);
      if (hit) {
        const privHex = toHex(pk);
        let address=''; try { address = addrFromPk(pk); } catch (e) {}
        self.postMessage({ type: 'match', privHex, address, walletBtc: hit[1] });
        return;
      }
      if (++disp >= 150) { disp=0; lastPrivHex=toHex(pk); try { lastAddr=addrFromPk(pk); } catch (e) {} }
    }
    const now = Date.now();
    if (now - lastReport >= 350) {
      self.postMessage({ type: 'stats', count, lastPrivHex, lastAddr });
      count=0; lastReport=now;
    }
  }
};
`;

const LOG10_KS = 256 * Math.log10(2) - 2;
const fmtProgress = (n: number) => {
  if (n <= 0) return '< 10⁻⁷⁴ %';
  const lp = Math.log10(n) - LOG10_KS;
  if (lp >= 0) return '≥ 1%';
  const e = Math.floor(lp);
  return `${Math.pow(10, lp - e).toFixed(4)} × 10^${e} %`;
};

const fmtElapsed = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
};

const fmtUsd = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type LogEntry = { n: number; addr: string };
type MatchInfo = {
  privkey: string;
  address: string;
  btc: number;
  usd: string;
  totalUsd: string;
  demo: boolean;
};

export default function Cracker() {
  // ── React state (what's rendered) ──
  const [statusLabel, setStatusLabel] = useState('Loading');
  const [statusKind, setStatusKind] = useState<'loading' | 'running' | 'error'>('loading');
  const [loadingDetail, setLoadingDetail] = useState('preparing engine…');
  const [showLoading, setShowLoading] = useState(true);
  const [threadLabel, setThreadLabel] = useState('—');
  const [gpuLabel, setGpuLabel] = useState('detecting…');
  const [gpuDeviceLabel, setGpuDeviceLabel] = useState('Device: detecting…');
  const [currentPriv, setCurrentPriv] = useState('waiting for engine…');
  const [currentAddr, setCurrentAddr] = useState('—');
  const [attempts, setAttempts] = useState(0);
  const [speed, setSpeed] = useState(0);
  const [elapsed, setElapsed] = useState('00:00:00');
  const [progress, setProgress] = useState('< 10⁻⁷⁴ %');
  const [logEntries, setLogEntries] = useState<LogEntry[]>([]);
  const [btcPrice, setBtcPrice] = useState<number | null>(null);
  const [usdValue, setUsdValue] = useState('calculating…');
  const [matchInfo, setMatchInfo] = useState<MatchInfo | null>(null);
  const [matchStatus, setMatchStatus] = useState('✗ No Match');
  const [showSettings, setShowSettings] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [foundKeys, setFoundKeys] = useState('');
  const [saveMatchEnabled, setSaveMatchEnabled] = useState(true);
  const [gpuStatus, setGpuStatus] = useState<{
    nvidia:
      | { ok: true; name: string; tempC: number; powerW: number; utilizationPct: number; memoryUsedMB: number; memoryTotalMB: number; driver: string }
      | { ok: false; error: string };
    bitcrack:
      | { running: true; speedMKeysSec: number; totalKeys: number; targets: number; lastLine: string }
      | { running: false; reason?: string; lastLine?: string };
    ts: number;
  } | null>(null);

  // Settings draft state (live while drawer is open)
  const [draftThreads, setDraftThreads] = useState(4);

  const HW = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const [threadCount, setThreadCount] = useState(Math.min(HW, 16));

  // ── Refs (mutated by workers, not rendered) ──
  const totalAttemptsRef = useRef(0);
  const speedSampleRef = useRef(0);
  const lastSpeedTsRef = useRef(Date.now());
  const currentSpeedRef = useRef(0);
  const startTsRef = useRef(Date.now());
  const lastPrivRef = useRef('');
  const lastAddrRef = useRef('');
  const workersRef = useRef<Worker[]>([]);
  const crackedRef = useRef(false);
  const fbStoppedRef = useRef(true);
  const fbRunningRef = useRef(false);
  const logRef = useRef<LogEntry[]>([]);
  const logTickRef = useRef(0);
  const cachedWorkerSrcRef = useRef<string | null>(null);
  const dataLoadedRef = useRef(false);
  const btcPriceRef = useRef<number | null>(null);
  const saveMatchRef = useRef(true);
  const fallbackBlobRefs = useRef<{ secp?: any; sha256f?: any; ripemd160f?: any }>({});

  // Keep refs in sync with state where appropriate
  useEffect(() => {
    saveMatchRef.current = saveMatchEnabled;
  }, [saveMatchEnabled]);
  useEffect(() => {
    btcPriceRef.current = btcPrice;
  }, [btcPrice]);

  // ── Helpers ──
  const refreshUsd = useCallback(() => {
    const price = btcPriceRef.current;
    const total = window.SATOSHI_TOTAL_BTC;
    if (price !== null && total) {
      setUsdValue('$' + fmtUsd(price * total));
    }
  }, []);

  const fetchPrice = useCallback(async () => {
    try {
      const r = await fetch(
        'https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT'
      );
      const d = await r.json();
      const p = parseFloat(d.price);
      setBtcPrice(p);
      btcPriceRef.current = p;
      refreshUsd();
    } catch (e) {
      console.warn('BTC price fetch failed:', e);
    }
  }, [refreshUsd]);

  const onMatch = useCallback(
    (privHex: string, address: string, walletBtc: number, demo = false) => {
      if (!demo) {
        crackedRef.current = true;
        workersRef.current.forEach((w) => {
          try {
            w.terminate();
          } catch (e) {}
        });
        fbStoppedRef.current = true;
      }
      const wBtc = walletBtc ?? 50;
      const price = btcPriceRef.current;
      const total = window.SATOSHI_TOTAL_BTC || 1097650;
      const wUsd = price !== null ? '$' + fmtUsd(price * wBtc) : 'live price loading…';
      const totUsd =
        price !== null
          ? `${total.toLocaleString()} BTC ≈ $${fmtUsd(price * total)}`
          : 'live price loading…';

      setMatchInfo({
        privkey: privHex,
        address,
        btc: wBtc,
        usd: wUsd,
        totalUsd: totUsd,
        demo,
      });

      if (!demo) {
        setMatchStatus('✓ Match Found');

        // 1. Persist locally
        if (saveMatchRef.current) {
          try {
            localStorage.setItem('CRACKED_PRIVKEY', privHex);
            localStorage.setItem('CRACKED_ADDRESS', address);
            localStorage.setItem('CRACKED_WALLET_BTC', String(wBtc));
            localStorage.setItem('CRACKED_TIMESTAMP', new Date().toISOString());
          } catch (e) {}
        }

        // 2. Trigger browser download of a .txt file
        try {
          const ts = new Date().toISOString();
          const text = [
            '==================== MATCH FOUND ====================',
            'Timestamp:    ' + ts,
            'Private Key:  ' + privHex,
            'Address:      ' + address,
            'BTC Balance:  ' + wBtc.toFixed(8) + ' BTC',
            'USD Value:    ' + wUsd,
            'Source:       Satoshi Cracker (Next.js)',
            '=====================================================',
          ].join('\n');
          const blob = new Blob([text], { type: 'text/plain' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `satoshi_match_${ts.replace(/[:.]/g, '-')}.txt`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        } catch (e) {
          console.warn('Download failed:', e);
        }

        // 3. POST to server (appends to found_keys.txt and refreshes the panel)
        (async () => {
          try {
            await fetch('/api/save-match', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                privkey: privHex,
                address,
                btc: wBtc.toFixed(8) + ' BTC',
                usd: wUsd,
              }),
            });
            const r = await fetch('/api/found-keys', { cache: 'no-store' });
            if (r.ok) {
              const t = await r.text();
              if (t.trim().length > 0) setFoundKeys(t);
            }
          } catch (e) {
            console.warn('Server save failed:', e);
          }
        })();
      }
    },
    []
  );

  // ── Worker source: fetch bundled noble libs as text, wrap as blob URLs ──
  //
  // jsdelivr's `/+esm` returns the noble bundles, but the hashes sub-modules
  // import a small shared "/npm/@noble/hashes@1.5.0/crypto/+esm" via a
  // relative URL. A blob: worker has no base to resolve that against, so it
  // fails with "Invalid relative url or base scheme isn't hierarchical". Fix:
  // fetch that shared module too, make a blob URL for it, and rewrite the
  // relative reference in the sha256/ripemd160 bundles before blobbing them.
  const getWorkerSrc = useCallback(async () => {
    if (cachedWorkerSrcRef.current) return cachedWorkerSrcRef.current;
    setLoadingDetail('fetching crypto libraries…');
    const fetchText = async (url: string) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
      return r.text();
    };
    const [secpText, shaText, ripText, cryptoText] = await Promise.all([
      fetchText('https://cdn.jsdelivr.net/npm/@noble/secp256k1@2.1.0/+esm'),
      fetchText('https://cdn.jsdelivr.net/npm/@noble/hashes@1.5.0/sha256/+esm'),
      fetchText('https://cdn.jsdelivr.net/npm/@noble/hashes@1.5.0/ripemd160/+esm'),
      fetchText('https://cdn.jsdelivr.net/npm/@noble/hashes@1.5.0/crypto/+esm'),
    ]);
    const mk = (t: string) =>
      URL.createObjectURL(new Blob([t], { type: 'application/javascript' }));
    const cryptoUrl = mk(cryptoText);
    // Rewrite the relative shared-module reference to point at our blob URL.
    const rewrite = (t: string) =>
      t.replace(/\/npm\/@noble\/hashes@1\.5\.0\/crypto\/\+esm/g, cryptoUrl);
    cachedWorkerSrcRef.current = WORKER_SRC_TEMPLATE
      .replace('__SECP_URL__', mk(secpText))
      .replace('__SHA256_URL__', mk(rewrite(shaText)))
      .replace('__RIPEMD_URL__', mk(rewrite(ripText)));
    return cachedWorkerSrcRef.current;
  }, []);

  const stopAllEngines = useCallback(() => {
    workersRef.current.forEach((w) => {
      try {
        w.terminate();
      } catch (e) {}
    });
    workersRef.current = [];
    fbStoppedRef.current = true;
  }, []);

  const attachWorker = useCallback(
    (w: Worker) => {
      w.onmessage = (ev) => {
        const data = ev.data;
        if (data.type === 'stats') {
          totalAttemptsRef.current += data.count;
          speedSampleRef.current += data.count;
          if (data.lastPrivHex) lastPrivRef.current = data.lastPrivHex;
          if (data.lastAddr) lastAddrRef.current = data.lastAddr;
        } else if (data.type === 'match') {
          if (!crackedRef.current) onMatch(data.privHex, data.address, data.walletBtc);
        }
      };
    },
    [onMatch]
  );

  const startFallback = useCallback(async () => {
    if (crackedRef.current) return;
    if (fbRunningRef.current) return;
    fbRunningRef.current = true;
    fbStoppedRef.current = false;

    setStatusKind('loading');
    setStatusLabel('Loading');
    setLoadingDetail('loading secp256k1 (single-thread fallback)…');
    setShowLoading(true);

    let secp = fallbackBlobRefs.current.secp;
    let sha256f = fallbackBlobRefs.current.sha256f;
    let ripemd160f = fallbackBlobRefs.current.ripemd160f;
    if (!secp) {
      try {
        const fetchText = async (u: string) => {
          const r = await fetch(u);
          if (!r.ok) throw new Error(`${u} → HTTP ${r.status}`);
          return r.text();
        };
        const mkUrl = (t: string) =>
          URL.createObjectURL(new Blob([t], { type: 'application/javascript' }));
        const [secpText, shaText, ripText, cryptoText] = await Promise.all([
          fetchText('https://cdn.jsdelivr.net/npm/@noble/secp256k1@2.1.0/+esm'),
          fetchText('https://cdn.jsdelivr.net/npm/@noble/hashes@1.5.0/sha256/+esm'),
          fetchText('https://cdn.jsdelivr.net/npm/@noble/hashes@1.5.0/ripemd160/+esm'),
          fetchText('https://cdn.jsdelivr.net/npm/@noble/hashes@1.5.0/crypto/+esm'),
        ]);
        const cryptoBlobUrl = mkUrl(cryptoText);
        const rewrite = (t: string) =>
          t.replace(/\/npm\/@noble\/hashes@1\.5\.0\/crypto\/\+esm/g, cryptoBlobUrl);
        const [s, h, r] = await Promise.all([
          import(/* webpackIgnore: true */ mkUrl(secpText) as any),
          import(/* webpackIgnore: true */ mkUrl(rewrite(shaText)) as any),
          import(/* webpackIgnore: true */ mkUrl(rewrite(ripText)) as any),
        ]);
        secp = s;
        sha256f = h.sha256;
        ripemd160f = r.ripemd160;
        fallbackBlobRefs.current = { secp, sha256f, ripemd160f };
      } catch (err: any) {
        fbRunningRef.current = false;
        setStatusKind('error');
        setStatusLabel('Engine failed');
        setLoadingDetail(err?.message ?? String(err));
        return;
      }
    }

    setShowLoading(false);
    setStatusKind('running');
    setStatusLabel('Running');
    setThreadLabel('1 (fallback)');
    if (!bannerDismissed) setShowBanner(true);

    const HEXf = Array.from({ length: 256 }, (_, i) =>
      i.toString(16).padStart(2, '0')
    );
    const toHexF = (u8: Uint8Array) => {
      let s = '';
      for (let i = 0; i < u8.length; i++) s += HEXf[u8[i]];
      return s;
    };
    const B58f = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const b58 = (bytes: Uint8Array) => {
      let lead = 0;
      for (const b of bytes) {
        if (b !== 0) break;
        lead++;
      }
      let n = 0n;
      for (const b of bytes) n = n * 256n + BigInt(b);
      let out = '';
      while (n > 0n) {
        out = B58f[Number(n % 58n)] + out;
        n /= 58n;
      }
      return '1'.repeat(lead) + out;
    };
    const deriveAddr = (pk: Uint8Array) => {
      const pub = secp.getPublicKey(pk, true);
      const h160 = ripemd160f(sha256f(pub));
      const v = new Uint8Array(21);
      v[0] = 0;
      v.set(h160, 1);
      const cs = sha256f(sha256f(v)).subarray(0, 4);
      const f = new Uint8Array(25);
      f.set(v);
      f.set(cs, 21);
      return b58(f);
    };

    let fbBatch = 3;
    let fbLastTs = performance.now();
    let fbDisp = 0;

    const fbLoop = (now: number) => {
      if (crackedRef.current || fbStoppedRef.current) {
        fbRunningRef.current = false;
        return;
      }
      const dt = Math.min(now - fbLastTs, 100);
      fbLastTs = now;
      if (dt < 11 && fbBatch < 30) fbBatch++;
      else if (dt > 20 && fbBatch > 1) fbBatch--;

      for (let i = 0; i < fbBatch; i++) {
        try {
          const pk = secp.utils.randomPrivateKey();
          const pub = secp.getPublicKey(pk, false);
          const h160 = ripemd160f(sha256f(pub));
          const hex = toHexF(h160);
          totalAttemptsRef.current++;
          speedSampleRef.current++;
          const hit = window.SATOSHI_HASH160!.get(hex);
          if (hit) {
            onMatch(toHexF(pk), deriveAddr(pk), hit[1]);
            return;
          }
          if (++fbDisp >= 100) {
            fbDisp = 0;
            lastPrivRef.current = toHexF(pk);
            try {
              lastAddrRef.current = deriveAddr(pk);
            } catch (e) {}
          }
        } catch (e) {}
      }
      requestAnimationFrame(fbLoop);
    };
    requestAnimationFrame(fbLoop);
  }, [onMatch, bannerDismissed]);

  const startWorkers = useCallback(
    async (count: number) => {
      if (crackedRef.current) return;
      if (!dataLoadedRef.current) {
        setLoadingDetail('waiting for wallet data…');
        return;
      }
      stopAllEngines();
      speedSampleRef.current = 0;
      lastSpeedTsRef.current = Date.now();

      let workerSrc: string;
      try {
        workerSrc = await getWorkerSrc();
      } catch (e) {
        console.warn('Could not fetch crypto libs, falling back:', e);
        startFallback();
        return;
      }

      let anyFailed = false;
      try {
        const blob = new Blob([workerSrc], { type: 'application/javascript' });
        const blobUrl = URL.createObjectURL(blob);
        const entries = [...window.SATOSHI_HASH160!.entries()];

        for (let i = 0; i < count; i++) {
          const w = new Worker(blobUrl, { type: 'module' });
          attachWorker(w);
          w.onerror = () => {
            if (anyFailed) return;
            anyFailed = true;
            stopAllEngines();
            startFallback();
          };
          w.postMessage({ type: 'init', entries });
          workersRef.current.push(w);
        }
        setShowLoading(false);
        setStatusKind('running');
        setStatusLabel('Running');
        setThreadLabel(count + ' thread' + (count > 1 ? 's' : ''));
        setShowBanner(false);
      } catch (e) {
        console.warn('Worker setup threw:', e);
        startFallback();
      }
    },
    [attachWorker, getWorkerSrc, startFallback, stopAllEngines]
  );

  // ── Initial mount: load data, detect GPU, start engine, fetch found keys ──
  useEffect(() => {
    let mounted = true;

    // 1. Inject the satoshi-data.js script (defines window.SATOSHI_HASH160 + TOTAL_BTC)
    if (window.SATOSHI_HASH160) {
      dataLoadedRef.current = true;
      startWorkers(threadCount);
    } else {
      const s = document.createElement('script');
      s.src = '/satoshi-data.js';
      s.onload = () => {
        if (!mounted) return;
        dataLoadedRef.current = true;
        startWorkers(threadCount);
      };
      s.onerror = () => {
        setStatusKind('error');
        setStatusLabel('Data load failed');
        setLoadingDetail('Could not load satoshi-data.js');
      };
      document.head.appendChild(s);
    }

    // 2. Restore prior match (if any)
    const savedKey = typeof localStorage !== 'undefined' ? localStorage.getItem('CRACKED_PRIVKEY') : null;
    if (savedKey) {
      const savedAddr = localStorage.getItem('CRACKED_ADDRESS') || '';
      const savedBtc = parseFloat(localStorage.getItem('CRACKED_WALLET_BTC') ?? '50');
      // schedule after first paint so the UI is up
      setTimeout(() => onMatch(savedKey, savedAddr, savedBtc), 100);
    }

    // 3. BTC price loop
    fetchPrice();
    const priceTimer = setInterval(fetchPrice, 10_000);

    // 4. WebGPU detection (device info only)
    (async () => {
      if (!('gpu' in navigator)) {
        setGpuLabel('N/A');
        setGpuDeviceLabel('Device: WebGPU not supported by this browser');
        return;
      }
      try {
        // @ts-ignore - WebGPU types
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) {
          setGpuLabel('N/A');
          setGpuDeviceLabel('Device: no adapter available');
          return;
        }
        let info = adapter.info;
        if (!info && typeof adapter.requestAdapterInfo === 'function') {
          info = await adapter.requestAdapterInfo();
        }
        const name =
          (info && (info.description || info.architecture || info.vendor)) || 'WebGPU device';
        setGpuLabel(name);
        setGpuDeviceLabel('Device: ' + name);
      } catch {
        setGpuLabel('Error');
        setGpuDeviceLabel('Device: detection failed');
      }
    })();

    // 5. Load existing found-keys log (if any)
    (async () => {
      try {
        const r = await fetch('/api/found-keys', { cache: 'no-store' });
        if (!r.ok) return;
        const t = await r.text();
        if (t.trim().length > 0) setFoundKeys(t);
      } catch (e) {}
    })();

    // 5b. Poll /api/gpu-status every 2s for live nvidia-smi + BitCrack stats
    const pollGpu = async () => {
      try {
        const r = await fetch('/api/gpu-status', { cache: 'no-store' });
        if (r.ok) setGpuStatus(await r.json());
      } catch (e) {}
    };
    pollGpu();
    const gpuTimer = setInterval(pollGpu, 2000);

    // 6. UI tick (decouples engine from React renders)
    const tick = setInterval(() => {
      if (crackedRef.current) return;
      const now = Date.now();
      if (now - lastSpeedTsRef.current >= 600) {
        currentSpeedRef.current = Math.round(
          speedSampleRef.current / ((now - lastSpeedTsRef.current) / 1000)
        );
        speedSampleRef.current = 0;
        lastSpeedTsRef.current = now;
      }
      setAttempts(totalAttemptsRef.current);
      setSpeed(currentSpeedRef.current);
      setElapsed(fmtElapsed(now - startTsRef.current));
      setProgress(fmtProgress(totalAttemptsRef.current));
      if (lastPrivRef.current) setCurrentPriv(lastPrivRef.current);
      if (lastAddrRef.current) setCurrentAddr(lastAddrRef.current);

      logTickRef.current++;
      if (logTickRef.current >= 6 && lastAddrRef.current) {
        logTickRef.current = 0;
        logRef.current = [
          { n: totalAttemptsRef.current, addr: lastAddrRef.current },
          ...logRef.current,
        ].slice(0, 12);
        setLogEntries([...logRef.current]);
      }
    }, 500);

    return () => {
      mounted = false;
      clearInterval(priceTimer);
      clearInterval(tick);
      clearInterval(gpuTimer);
      stopAllEngines();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Settings handlers ──
  const openSettings = () => {
    setDraftThreads(threadCount);
    setShowSettings(true);
  };
  const closeSettings = () => setShowSettings(false);
  const applySettings = () => {
    if (crackedRef.current) {
      closeSettings();
      return;
    }
    if (draftThreads !== threadCount) {
      setThreadCount(draftThreads);
      setStatusKind('loading');
      setStatusLabel('Restarting');
      setLoadingDetail(`restarting with ${draftThreads} thread${draftThreads > 1 ? 's' : ''}…`);
      startWorkers(draftThreads);
    }
    closeSettings();
  };
  const resetStats = () => {
    totalAttemptsRef.current = 0;
    speedSampleRef.current = 0;
    lastSpeedTsRef.current = Date.now();
    startTsRef.current = Date.now();
    logRef.current = [];
    setLogEntries([]);
  };

  const showDemoMatch = () => {
    const fakeKey = Array.from({ length: 64 }, () =>
      '0123456789abcdef'[Math.floor(Math.random() * 16)]
    ).join('');
    if (!window.SATOSHI_HASH160) return;
    const vals = [...window.SATOSHI_HASH160.values()];
    const [demoAddr, demoBtc] = vals[Math.floor(Math.random() * vals.length)];
    onMatch(fakeKey, demoAddr, demoBtc, true);
  };

  const closeMatchOverlay = () => setMatchInfo(null);

  // ── Render ──
  const prize = btcPrice !== null && window.SATOSHI_TOTAL_BTC
    ? '$' + fmtUsd(btcPrice * window.SATOSHI_TOTAL_BTC)
    : 'loading…';

  return (
    <>
      {showLoading && (
        <div className="loading-overlay">
          <div className="spinner" />
          <div className="lo-main">Initializing Cryptographic Engine</div>
          <div className="lo-sub">{loadingDetail}</div>
        </div>
      )}

      {showSettings && (
        <>
          <div className="settings-backdrop" onClick={closeSettings} />
          <div className="settings-drawer" role="dialog" aria-label="Settings">
            <div className="drawer-header">
              <div className="drawer-title">Settings</div>
              <button className="drawer-close" onClick={closeSettings} aria-label="Close">
                ×
              </button>
            </div>
            <div className="drawer-body">
              <div className="setting">
                <div className="setting-label">
                  <span className="setting-name">CPU Threads</span>
                  <span className="setting-value">{draftThreads}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={Math.max(HW * 2, 16)}
                  step={1}
                  value={draftThreads}
                  onChange={(e) => setDraftThreads(parseInt(e.target.value, 10))}
                />
                <div className="setting-desc">
                  Your CPU: {HW} logical cores. More threads = more keys/sec, up to the core count.
                  Apply restarts the worker pool.
                </div>
                {draftThreads > HW && (
                  <div className="setting-warning">
                    ⚠ Above your CPU&apos;s logical core count — extra threads will compete for the
                    same cores and slow things down.
                  </div>
                )}
              </div>

              <div className="setting">
                <div className="setting-label">
                  <span className="setting-name">GPU Acceleration</span>
                  <div className="toggle disabled" />
                </div>
                <div className="setting-desc">
                  Disabled in browser. WebGPU secp256k1 compute is a multi-month port (256-bit
                  elliptic-curve math in WGSL). For genuine GPU brute-force on your card, see the{' '}
                  <strong>GPU Mode</strong> section in the README — it uses BitCrack (native CUDA)
                  via a Python wrapper and writes to the same <code>found_keys.txt</code>.
                </div>
                <div className="setting-desc" style={{ marginTop: 8 }}>
                  {gpuDeviceLabel}
                </div>
              </div>

              <div className="setting">
                <div className="setting-label">
                  <span className="setting-name">Save Match to Server + Download</span>
                  <div
                    className={'toggle ' + (saveMatchEnabled ? 'on' : '')}
                    onClick={() => setSaveMatchEnabled((v) => !v)}
                  />
                </div>
                <div className="setting-desc">
                  When ON: a match is appended to <code>found_keys.txt</code> in the project folder
                  (via <code>/api/save-match</code>) AND your browser is offered a download of the
                  key. The key never leaves your machine.
                </div>
              </div>
            </div>
            <div className="drawer-footer">
              <button className="btn btn-danger" onClick={resetStats}>
                Reset Stats
              </button>
              <button className="btn btn-primary" onClick={applySettings}>
                Apply Threads
              </button>
            </div>
          </div>
        </>
      )}

      {matchInfo && (
        <div className="match-overlay">
          <div className="match-card">
            {matchInfo.demo && (
              <div className="match-demo-tag">[ Preview Mode — Not a Real Crack ]</div>
            )}
            <div className="match-title">PRIVATE KEY FOUND</div>
            <div className="match-sub">A Satoshi wallet has been unlocked</div>

            <div className="match-field">
              <div className="match-field-label">
                Private Key — import into Electrum / Bitcoin Core
              </div>
              <div className="match-field-value">{matchInfo.privkey}</div>
            </div>
            <div className="match-field">
              <div className="match-field-label">Matched Patoshi Wallet Address</div>
              <div className="match-field-value">{matchInfo.address}</div>
            </div>
            <div className="match-field">
              <div className="match-field-label">This Wallet — BTC Balance</div>
              <div className="match-field-value warn">{matchInfo.btc.toFixed(8)} BTC</div>
            </div>
            <div className="match-field">
              <div className="match-field-label">This Wallet — USD Value</div>
              <div className="match-field-value warn">{matchInfo.usd}</div>
            </div>
            <div className="match-field">
              <div className="match-field-label">Satoshi Total (All Wallets)</div>
              <div className="match-field-value warn">{matchInfo.totalUsd}</div>
            </div>

            {!matchInfo.demo ? (
              <div className="match-note">
                <strong>▸</strong> Key saved to localStorage, downloaded as a .txt, and appended to{' '}
                <code>found_keys.txt</code> in the project folder.
                <br />
                <strong>▸</strong> Import into Electrum: Wallet → Private Keys → Import.
                <br />
                <strong>▸</strong> Send funds immediately — anyone who generates the same key can
                claim them.
              </div>
            ) : (
              <button
                className="btn btn-secondary"
                style={{ marginTop: 18, width: '100%' }}
                onClick={closeMatchOverlay}
              >
                Close Preview
              </button>
            )}
          </div>
        </div>
      )}

      <div className="container">
        <header className="topbar">
          <div className="brand">
            <div className="brand-icon">₿</div>
            <div className="brand-text">
              <h1>Satoshi Nakamoto Wallet Cracker</h1>
              <p>21,953 Patoshi wallets · ~1,097,650 BTC · real secp256k1 · no simulation</p>
            </div>
          </div>
          <div className="topbar-actions">
            <button className="btn btn-secondary" onClick={showDemoMatch}>
              Preview Match
            </button>
            <button
              className="btn btn-secondary btn-icon"
              onClick={openSettings}
              title="Settings"
              aria-label="Open settings"
            >
              ⚙
            </button>
            <div className={'status-pill ' + statusKind}>
              <div className="status-dot" />
              <span>{statusLabel}</span>
            </div>
          </div>
        </header>

        <div className="hero">
          <div className="hero-label">★&nbsp;&nbsp;Total Prize Pool&nbsp;&nbsp;★</div>
          <div className="hero-amount">{prize}</div>
          <div className="hero-sub">
            untouched since 2009 · no authority can stop the holder of the key
          </div>
        </div>

        {showBanner && !bannerDismissed && (
          <div className="banner">
            <button
              className="banner-close"
              onClick={() => {
                setShowBanner(false);
                setBannerDismissed(true);
              }}
              aria-label="Dismiss"
            >
              ×
            </button>
            <div className="banner-title">⚠ Single-thread fallback active</div>
            <p>
              The engine failed to spawn module workers and fell back to <strong>1 thread</strong>.
              This is usually a CORS issue with the noble-crypto CDN imports.
            </p>
            <p style={{ marginTop: 8 }}>
              On <code>localhost</code> (npm run dev), workers typically work — try a hard reload.
              If they continue to fail, the single-thread fallback still works correctly, just
              slower. For real GPU speed, see the README&apos;s GPU Mode section.
            </p>
          </div>
        )}

        <div className="card">
          <div className="card-header">
            <div className="card-title">Target — Satoshi Nakamoto (Patoshi) Wallets</div>
          </div>
          <div className="target-grid">
            <div className="target-row">
              <span className="label">Wallets</span>
              <span className="value">21,953</span>
            </div>
            <div className="target-row">
              <span className="label">Total BTC</span>
              <span className="value accent">≈ 1,097,650</span>
            </div>
            <div className="target-row">
              <span className="label">Origin</span>
              <span className="value">2009–2010</span>
            </div>
            <div className="target-row">
              <span className="label">Per Wallet</span>
              <span className="value">~50 BTC</span>
            </div>
            <div className="target-row">
              <span className="label">USD Value</span>
              <span className="value accent">{usdValue}</span>
            </div>
            <div className="target-row">
              <span className="label">BTC Price</span>
              <span className="value">
                {btcPrice !== null ? '$' + fmtUsd(btcPrice) : 'querying…'}
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">Current Key Under Test</div>
            <div className={'card-status' + (matchStatus.startsWith('✓') ? ' match' : '')}>
              {matchStatus}
            </div>
          </div>
          <div className="key-label">Private Key (256-bit hex)</div>
          <div className="key-display priv">{currentPriv}</div>
          <div className="key-label">Derived P2PKH Address</div>
          <div className="key-display addr">{currentAddr}</div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">Runtime Statistics</div>
          </div>
          <div className="stats-grid">
            <div className="stat">
              <div className="stat-label">Attempts</div>
              <div className="stat-value">{attempts.toLocaleString()}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Speed</div>
              <div className="stat-value sm">
                {speed > 0 ? speed.toLocaleString() + ' /s' : 'measuring…'}
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Elapsed</div>
              <div className="stat-value sm">{elapsed}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Keyspace</div>
              <div className="stat-value sm">2²⁵⁶</div>
            </div>
            <div className="stat">
              <div className="stat-label">Progress</div>
              <div className="stat-value xs">{progress}</div>
            </div>
            <div className="stat">
              <div className="stat-label">ETA</div>
              <div className="stat-value xs">∞</div>
            </div>
            <div className="stat">
              <div className="stat-label">CPU Threads</div>
              <div className="stat-value sm">{threadLabel}</div>
            </div>
            <div className="stat">
              <div className="stat-label">GPU</div>
              <div className="stat-value xs">{gpuLabel}</div>
            </div>
          </div>
          <div className="progress-wrap">
            <div className="progress-bar">
              <div className="progress-fill" />
            </div>
            <div className="progress-label">PROGRESS: {progress}</div>
          </div>
        </div>

        {gpuStatus?.nvidia.ok && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">GPU — Native Brute Force</div>
              <div className={'card-status' + (gpuStatus.bitcrack.running ? ' match' : '')}>
                {gpuStatus.bitcrack.running ? '● BitCrack live' : '○ BitCrack idle'}
              </div>
            </div>
            <div className="stats-grid">
              <div className="stat">
                <div className="stat-label">Device</div>
                <div className="stat-value xs">{gpuStatus.nvidia.name}</div>
              </div>
              <div className="stat">
                <div className="stat-label">Temperature</div>
                <div className="stat-value" style={{
                  color: gpuStatus.nvidia.tempC >= 75 ? 'var(--error)'
                       : gpuStatus.nvidia.tempC >= 65 ? 'var(--warning)'
                       : 'var(--success)'
                }}>{gpuStatus.nvidia.tempC}°C</div>
              </div>
              <div className="stat">
                <div className="stat-label">Power Draw</div>
                <div className="stat-value">{gpuStatus.nvidia.powerW.toFixed(0)}W</div>
              </div>
              <div className="stat">
                <div className="stat-label">Utilization</div>
                <div className="stat-value">{gpuStatus.nvidia.utilizationPct}%</div>
              </div>
              <div className="stat">
                <div className="stat-label">GPU Speed</div>
                <div className="stat-value sm">
                  {gpuStatus.bitcrack.running
                    ? `${gpuStatus.bitcrack.speedMKeysSec.toFixed(1)} MKey/s`
                    : '—'}
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">GPU Total Keys</div>
                <div className="stat-value xs">
                  {gpuStatus.bitcrack.running
                    ? gpuStatus.bitcrack.totalKeys.toLocaleString()
                    : '—'}
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">GPU Targets</div>
                <div className="stat-value sm">
                  {gpuStatus.bitcrack.running ? gpuStatus.bitcrack.targets.toLocaleString() : '—'}
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">VRAM</div>
                <div className="stat-value sm">
                  {gpuStatus.nvidia.memoryUsedMB} / {gpuStatus.nvidia.memoryTotalMB} MB
                </div>
              </div>
            </div>
            {!gpuStatus.bitcrack.running && (
              <div style={{ marginTop: 14, fontSize: 12, color: 'var(--text-4)', lineHeight: 1.6 }}>
                BitCrack isn&apos;t running. To engage the GPU:{' '}
                <code style={{
                  fontFamily: 'JetBrains Mono, monospace',
                  background: 'var(--bg-deep)',
                  padding: '2px 6px',
                  borderRadius: 4,
                  border: '1px solid var(--border)',
                  color: 'var(--accent)',
                  fontSize: 11.5,
                }}>npm run gpu:run</code>
                {' '}in a separate shell (Admin shell to enable the 250W power cap).
              </div>
            )}
          </div>
        )}

        <div className="card">
          <div className="card-header">
            <div className="card-title">Attempt Log</div>
          </div>
          <div className="log-list">
            {logEntries.length === 0 ? (
              <div className="log-empty">engine starting…</div>
            ) : (
              logEntries.map((e, i) => (
                <div className="log-entry" key={i}>
                  <span className="n">#{e.n.toLocaleString()}</span>
                  <span className="addr">{e.addr}</span>
                  <span className="x">✗</span>
                </div>
              ))
            )}
          </div>
        </div>

        {foundKeys.trim().length > 0 && (
          <div className="card found-card">
            <div className="card-header">
              <div className="card-title" style={{ color: 'var(--error)' }}>
                ✓ Found Keys
              </div>
              <div className="card-status">from found_keys.txt</div>
            </div>
            <pre className="found-pre">{foundKeys}</pre>
          </div>
        )}

        <div className="card explain">
          <h3>You Could Get Rich From This Tab Right Now</h3>
          <p>
            This is not a game and there is no catch. Every key this tool generates is a{' '}
            <strong>real cryptographic attempt</strong> against real Bitcoin wallets holding real
            money. If this tool finds a match — right now, on your screen — you walk away with a
            private key that unlocks one of Satoshi Nakamoto&apos;s wallets. You import it into
            any Bitcoin wallet app and the coins are yours. No middleman. No password reset. No
            authority to stop you.
          </p>

          <h3>Why It&apos;s Actually Possible (Not Just a Gimmick)</h3>
          <p>
            Bitcoin private keys are just numbers. There is no registry, no owner field, no lock
            that knows who it belongs to. <strong>Whoever holds the key controls the coins —
            period.</strong> The security is purely statistical: the keyspace is 2²⁵⁶ (~10⁷⁷), so
            the odds of any single attempt hitting are astronomically low. But the probability is{' '}
            <em>never exactly zero</em>. By checking all <strong>21,953 known Satoshi wallets</strong>{' '}
            simultaneously, your effective target is 21,953× larger than checking a single address —
            still a lottery, but the biggest possible prize pool in existence.
          </p>

          <h3>Who Is Satoshi Nakamoto?</h3>
          <p>
            Satoshi Nakamoto is the anonymous inventor of Bitcoin. Between 2009 and 2010 he mined
            thousands of early blocks using a distinctive pattern — now called the{' '}
            <strong>Patoshi pattern</strong> — identified by researcher Sergio Lerner. Those blocks
            paid out ~50 BTC each into <strong>21,953 separate wallets</strong>, totalling roughly{' '}
            <strong>1,097,650 BTC</strong>. Satoshi vanished from the internet in 2011. His true
            identity has never been confirmed. <strong>Not a single satoshi has ever moved.</strong>
          </p>

          <h3>How This Tool Works</h3>
          <p>
            Every Bitcoin wallet is locked by a <strong>256-bit private key</strong>. This tool
            generates real random private keys using the actual{' '}
            <strong>secp256k1 elliptic curve</strong>, derives the public key, and checks whether
            it matches any of the 21,953 Patoshi wallet fingerprints — all preloaded in memory for
            instant O(1) lookup. No tricks, no simulation. Real cryptography running entirely in
            your browser.
          </p>
        </div>

        <footer>
          <a
            href="https://github.com/swompythesecond/satoshicracker"
            target="_blank"
            rel="noopener noreferrer"
          >
            ↗ Original inspiration: github.com/swompythesecond/satoshicracker
          </a>
        </footer>
      </div>
    </>
  );
}
