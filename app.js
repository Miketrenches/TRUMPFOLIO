/* ============================================================
   TRUMPFOLIO · Minimalist Edition
   - background video load detection (graceful fallback)
   - countdown anchored to wall-clock
   - view switcher: dashboard ↔ mechanics
   - live stats polled from the bot's /api/stats every 10s
   ============================================================ */

(function () {
  'use strict';

  /* ---------- Contract address (CA) ----------
     Paste your $TRUMPFOLIO mint here once you've launched the coin
     (or ground a vanity address). The Buy button links to it. */
  let CA =
    (typeof window !== 'undefined' && window.TRUMPFOLIO_CA) ||
    ''; // ← paste the mint here, e.g. 'Tf...trump'

  /* ---------- API base ----------
     Production (Vercel): same-origin /api/* → proxied to VPS (vercel.json).
     Local dev: localhost:3001. Override with window.TRUMPFOLIO_API_BASE if needed. */
  const API_BASE =
    (typeof window !== 'undefined' && window.TRUMPFOLIO_API_BASE) ||
    ((typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' ||
       window.location.hostname === '127.0.0.1'))
      ? 'http://localhost:3001'
      : (typeof window !== 'undefined' ? window.location.origin : ''));

  /* ---------- Background video: detect load state for the fallback ---------- */
  const video = document.querySelector('.bg-video');
  if (video) {
    const markOk = () => document.body.setAttribute('data-video', 'ok');
    const markError = () => document.body.setAttribute('data-video', 'error');

    if (video.readyState >= 3) {
      markOk();
    } else {
      video.addEventListener('canplay',         markOk,    { once: true });
      video.addEventListener('loadeddata',      markOk,    { once: true });
      video.addEventListener('error',           markError, { once: true });
      // some browsers don't fire 'error' on missing <source>; check after a delay
      setTimeout(() => {
        if (document.body.getAttribute('data-video') === 'loading' &&
            video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
          markError();
        }
      }, 1500);
    }
    // Safari sometimes pauses autoplay after focus changes — nudge it back on.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && video.paused) video.play().catch(() => {});
    });
  }

  /* ---------- Wire Buy CTA ---------- */
  const buyEl = document.getElementById('buyCta');
  function setBuy(mint) {
    if (!buyEl) return;
    if (mint) {
      buyEl.setAttribute('href', `https://pump.fun/coin/${mint}`);
      buyEl.removeAttribute('aria-disabled');
    } else {
      buyEl.setAttribute('href', '#');
      buyEl.setAttribute('aria-disabled', 'true');
    }
  }

  /* prefer the CA we render in the markup if we haven't been given one
     via window.TRUMPFOLIO_CA — keeps the Buy button + CA pill in sync */
  if (!CA) {
    const seedEl = document.querySelector('[data-ca]');
    if (seedEl) CA = seedEl.getAttribute('data-ca') || '';
  }
  setBuy(CA);

  /* ---------- Click-to-copy for any [data-ca] element ---------- */
  document.querySelectorAll('[data-ca]').forEach((btn) => {
    btn.addEventListener('click', async (ev) => {
      ev.preventDefault();
      const value = btn.getAttribute('data-ca');
      if (!value) return;
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(value);
          ok = true;
        } else {
          // legacy fallback for non-secure contexts
          const ta = document.createElement('textarea');
          ta.value = value;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          document.body.removeChild(ta);
        }
      } catch {
        ok = false;
      }
      if (ok) {
        btn.classList.add('is-copied');
        setTimeout(() => btn.classList.remove('is-copied'), 1400);
      }
    });
  });

  /* ---------- Next drop countdown (synced to bot /api/stats nextCycleAt) ---------- */
  const cdEl = document.getElementById('countdown');
  let nextDropAtMs = null;

  function wallClockDropMs() {
    const now = new Date();
    const seconds = now.getMinutes() * 60 + now.getSeconds();
    const remainingSec = 300 - (seconds % 300);
    return now.getTime() + remainingSec * 1000;
  }

  function formatCountdown(ms) {
    const remaining = Math.max(0, Math.ceil(ms / 1000));
    const m = String(Math.floor(remaining / 60)).padStart(2, '0');
    const s = String(remaining % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function tickCountdown() {
    if (!cdEl) return;
    const target = nextDropAtMs ?? wallClockDropMs();
    cdEl.textContent = formatCountdown(target - Date.now());
  }

  if (cdEl) {
    tickCountdown();
    setInterval(tickCountdown, 1000);
  }

  /* ---------- View switcher: dashboard ↔ mechanics ---------- */
  const setView = (view) => {
    if (view !== 'dashboard' && view !== 'mechanics') return;
    document.body.setAttribute('data-view', view);
    document.querySelectorAll('.link').forEach((a) => {
      const target = a.getAttribute('data-view-link');
      const href   = a.getAttribute('href') || '';
      const isActive =
        target === view &&
        (view === 'mechanics' ? href === '#mechanics' : href === '#dashboard');
      a.classList.toggle('link--active', isActive);
    });
  };

  document.querySelectorAll('[data-view-link]').forEach((a) => {
    a.addEventListener('click', (ev) => {
      const target = a.getAttribute('data-view-link');
      if (!target) return;
      ev.preventDefault();
      setView(target);
      const hash = a.getAttribute('href');
      if (hash && hash.startsWith('#')) history.replaceState(null, '', hash);
    });
  });
  if (location.hash === '#mechanics') setView('mechanics');

  /* ---------- Live stats: poll /api/stats and update counters ---------- */
  const counterNodes = document.querySelectorAll('[data-counter]');
  // order matches the status panel: Treasury · Distributed · Holders · Cycles
  const fields = ['treasurySol', 'totalSpendSol', 'holders', 'cycles'];
  const formatters = [
    (v) => Number(v).toFixed(2),
    (v) => Number(v).toFixed(2),
    (v) => Math.round(Number(v)).toLocaleString(),
    (v) => Math.round(Number(v)).toLocaleString(),
  ];

  let last = { treasurySol: 0, totalSpendSol: 0, holders: 0, cycles: 0 };

  function animateTo(node, from, to, fmt) {
    const start = performance.now();
    const dur = 800;
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = from + (to - from) * eased;
      node.textContent = fmt(v);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  async function pollStats() {
    try {
      const res = await fetch(`${API_BASE}/api/stats`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      counterNodes.forEach((n, i) => {
        const field = fields[i];
        const fmt = formatters[i];
        if (!field || !fmt) return;
        const next = Number(data[field] ?? 0);
        const prev = Number(last[field] ?? 0);
        if (Number.isFinite(next) && next !== prev) {
          animateTo(n, prev, next, fmt);
          last[field] = next;
        } else if (!Number.isFinite(prev) || prev === 0) {
          n.textContent = fmt(next);
          last[field] = next;
        }
      });
      // surface the live cycle number into the status header chip
      const cycleEl = document.querySelector('.status__cycle');
      if (cycleEl && Number.isFinite(Number(data.cycles))) {
        cycleEl.textContent = String(Math.max(1, Math.round(Number(data.cycles))));
      }
      // sync countdown to the bot's next scheduled cycle
      if (data.nextCycleAt) {
        const t = Date.parse(data.nextCycleAt);
        if (Number.isFinite(t)) nextDropAtMs = t;
      }
    } catch {
      // bot not reachable — fine, counters stay where they are
    }
  }

  // pick up the CA from the bot if we don't have it hard-coded yet
  async function pollMint() {
    if (CA) return;
    try {
      const res = await fetch(`${API_BASE}/api/config`, { cache: 'no-store' });
      if (!res.ok) return;
      const cfg = await res.json();
      if (cfg && cfg.mint) {
        CA = cfg.mint;
        setBuy(CA);
      }
    } catch { /* ignore */ }
  }

  pollStats();
  pollMint();
  setInterval(pollStats, 10_000);
})();
