'use strict';
/* Sound engine. No AI model in here: only cutting, tuning and reverb. Runs live and offline (export, tests). */
const SR = 48000,
  hz = (m) => 440 * 2 ** ((m - 69) / 12),
  midi = (f) => 69 + 12 * Math.log2(f / 440),
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function rnd(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.2831853 * r());
const TWIDDLES = {};
function fft(re, im, inv) {
  const n = re.length;
  let w = TWIDDLES[n];
  if (!w) {
    w = TWIDDLES[n] = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) };
    for (let i = 0; i < n / 2; i++) {
      w.c[i] = Math.cos((2 * Math.PI * i) / n);
      w.s[i] = -Math.sin((2 * Math.PI * i) / n);
    }
  }
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let L = 2; L <= n; L <<= 1) {
    const h = L >> 1,
      q = n / L;
    for (let i = 0; i < n; i += L)
      for (let k = 0; k < h; k++) {
        const c = w.c[k * q],
          s = inv ? -w.s[k * q] : w.s[k * q],
          a = i + k,
          b = a + h,
          x = re[b] * c - im[b] * s,
          y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
  }
}
function biq(x, type, f, Q = 0.707) {
  const w = (2 * Math.PI * Math.min(f, SR * 0.45)) / SR,
    c = Math.cos(w),
    a = Math.sin(w) / (2 * Q);
  let b0, b1, b2;
  const a0 = 1 + a,
    a1 = -2 * c,
    a2 = 1 - a;
  if (type == 'lp') {
    b1 = 1 - c;
    b0 = b2 = b1 / 2;
  } else if (type == 'hp') {
    b1 = -(1 + c);
    b0 = b2 = -b1 / 2;
  } else {
    b0 = a;
    b1 = 0;
    b2 = -a;
  }
  const y = new Float32Array(x.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}
const rmsOf = (x, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
function fade(x, a, b) {
  a = Math.min((x.length / 2) | 0, (a * SR) | 0);
  b = Math.min((x.length / 2) | 0, (b * SR) | 0);
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}
const mk = (...ch) => {
  const b = new AudioBuffer({ length: ch[0].length, numberOfChannels: ch.length, sampleRate: SR });
  ch.forEach((c, i) => b.copyToChannel(c instanceof Float32Array ? c : Float32Array.from(c), i));
  return b;
};

/* ---- Music theory, kept out of sight: everything lives in F sharp minor ---- */
const SCALE_NOTES = [1, 2, 4, 6, 8, 9, 11];
const nearestNote = (m) => {
  let b = 0,
    d = 99;
  for (let k = Math.floor(m) - 3; k < m + 4; k++)
    if (SCALE_NOTES.includes(((k % 12) + 12) % 12) && Math.abs(k - m) < d) {
      d = Math.abs(k - m);
      b = k;
    }
  return b;
};
const MOODS = {
  Homesick: {
    ch: [
      [42, 54, 57, 61],
      [50, 57, 61, 66],
      [47, 57, 59, 62],
      [42, 54, 61, 64],
    ],
    root: [30, 38, 35, 30],
  },
  Dreamy: {
    ch: [
      [50, 57, 61, 66],
      [49, 56, 59, 64],
      [47, 57, 59, 62],
      [54, 57, 61, 64],
    ],
    root: [38, 37, 35, 30],
  },
  Lonely: {
    ch: [
      [54, 57, 61, 68],
      [50, 57, 61, 66],
      [52, 57, 61, 64],
      [52, 56, 59, 66],
    ],
    root: [30, 38, 33, 28],
  },
  Haunted: {
    ch: [
      [54, 57, 61, 66],
      [49, 56, 61, 64],
      [50, 57, 62, 66],
      [49, 56, 59, 64],
    ],
    root: [30, 37, 38, 37],
  },
};
const LEADS = [57, 61, 64, 66];

/* ---- Understanding a sound ---- */
function detectPitch(x) {
  const H = 480,
    W = 2400,
    n = Math.max(1, ((x.length - W) / H) | 0),
    f = new Float32Array(n),
    c = new Float32Array(n),
    e = new Float32Array(n);
  const win = new Float64Array(W);
  for (let i = 0; i < W; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W);
  const N = 8192;
  let re = new Float64Array(N),
    im = new Float64Array(N);
  re.set(win);
  fft(re, im);
  for (let i = 0; i < N; i++) {
    re[i] = re[i] ** 2 + im[i] ** 2;
    im[i] = 0;
  }
  fft(re, im, 1);
  const wa = re.slice(0, 900);
  for (let k = 0; k < n; k++) {
    re.fill(0);
    im.fill(0);
    let s = 0;
    for (let i = 0; i < W; i++) {
      const v = x[k * H + i];
      s += v * v;
      re[i] = v * win[i];
    }
    e[k] = Math.sqrt(s / W);
    if (e[k] < 1e-4) continue;
    fft(re, im);
    for (let i = 0; i < N; i++) {
      re[i] = re[i] ** 2 + im[i] ** 2;
      im[i] = 0;
    }
    fft(re, im, 1);
    let b = 0,
      bi = 0;
    const r0 = re[0] / wa[0];
    for (let i = 96; i < 700; i++) {
      const v = (re[i] / wa[i] / r0) * (1 - i * 0.00012);
      if (v > b && re[i] > re[i - 1] && re[i] >= re[i + 1]) {
        b = v;
        bi = i;
      }
    }
    if (bi) {
      f[k] = midi(SR / bi);
      c[k] = b;
    }
  }
  return { f, c, e, H, W };
}
function findOnsets(x, mn = 0.13) {
  const H = 480,
    W = 1024,
    n = (x.length / H) | 0,
    fl = new Float32Array(n),
    re = new Float64Array(W),
    im = new Float64Array(W);
  let prev = null;
  for (let k = 0; k < n; k++) {
    im.fill(0);
    for (let i = 0; i < W; i++) {
      const j = k * H + i - W / 2;
      re[i] = (x[j] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W));
    }
    fft(re, im);
    const S = new Float32Array(W / 2);
    for (let i = 2; i < W / 2; i++) {
      S[i] = Math.log1p(((100 * Math.hypot(re[i], im[i])) / W) * 8);
      if (prev) fl[k] += Math.max(0, S[i] - prev[i]);
    }
    prev = S;
  }
  const P = [];
  for (let k = 2; k < n - 2; k++)
    if (fl[k] >= fl[k - 1] && fl[k] > fl[k + 1] && fl[k] >= fl[k - 2] && fl[k] >= fl[k + 2])
      P.push([fl[k], k * H - 240]);
  P.sort((a, b) => b[0] - a[0]);
  const min = Math.max(mn, x.length / SR / 20) * SR,
    o = [0];
  for (const [v, p] of P) {
    if (o.length >= 8) break;
    if (p > min && x.length - p > min && o.every((q) => Math.abs(q - p) >= min)) o.push(p);
  }
  o.sort((a, b) => a - b);
  const E = [...o, x.length];
  while (E.length < 9) {
    let j = 0;
    for (let i = 1; i < E.length - 1; i++) if (E[i + 1] - E[i] > E[j + 1] - E[j]) j = i;
    E.splice(j + 1, 0, (E[j] + E[j + 1]) >> 1);
  }
  return E;
}
function spectralEnvelope(x, pitch) {
  /* Timbre at six loud spots */
  const W = 4096,
    idx = [...pitch.e.keys()]
      .sort((a, b) => pitch.e[b] * (0.3 + pitch.c[b]) - pitch.e[a] * (0.3 + pitch.c[a]))
      .slice(0, Math.max(6, (pitch.e.length * 0.4) | 0))
      .sort((a, b) => a - b),
    H = [];
  for (let q = 0; q < 6; q++) {
    const a = Math.min(
        Math.max(0, x.length - W),
        idx[Math.min(idx.length - 1, (((q + 0.5) / 6) * idx.length) | 0)] * pitch.H,
      ),
      re = new Float64Array(W),
      im = new Float64Array(W);
    for (let i = 0; i < W; i++) re[i] = (x[a + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W));
    fft(re, im);
    const M = new Float64Array(W / 2);
    for (let i = 0; i < W / 2; i++) M[i] = Math.hypot(re[i], im[i]);
    const mx = new Float64Array(W / 2);
    for (let i = 0; i < W / 2; i++) {
      let v = 0;
      for (let j = Math.max(0, i - 8); j <= Math.min(W / 2 - 1, i + 8); j++) v = Math.max(v, M[j]);
      mx[i] = v;
    }
    const G = new Float32Array(W / 2);
    let tot = 0;
    for (let i = 0; i < W / 2; i++) {
      let s = 0,
        w = 0;
      for (let j = -12; j <= 12; j += 2) {
        const t = i + j;
        if (t < 0 || t >= W / 2) continue;
        const g = Math.exp((-j * j) / 60);
        s += g * mx[t];
        w += g;
      }
      G[i] = s / w;
      tot += G[i] ** 2;
    }
    tot = Math.sqrt(tot) || 1;
    for (let i = 0; i < W / 2; i++) G[i] = G[i] / tot + 2e-5;
    H.push(G);
  }
  return (t, f) => {
    const p = (((t % 1) + 1) % 1) * 6,
      a = p | 0,
      g = p - a,
      b = Math.min(W / 2 - 1, ((f * W) / SR) | 0);
    return H[a % 6][b] * (1 - g) + H[(a + 1) % 6][b] * g;
  };
}
function makeChoirTone(note, env, seed) {
  /* Pad with exactly tuned overtones and the timbre of the sample, loops without a seam */
  const N = 16384,
    HOP = 4096,
    F = 44,
    L = F * HOP,
    l = new Float32Array(L),
    r = new Float32Array(L),
    R = rnd(seed),
    f0 = hz(note),
    wi = new Float32Array(N);
  for (let i = 0; i < N; i++) wi[i] = Math.sin((Math.PI * (i + 0.5)) / N);
  for (let k = 0; k < F; k++) {
    const re = new Float64Array(N),
      im = new Float64Array(N);
    for (let h = 1; f0 * h < 7500; h++) {
      const fb = (f0 * h * N) / SR,
        a = env(k / F, (f0 * h) / 1.12) * h ** -0.25,
        sg = 0.55 + fb * 0.0016;
      for (let b = Math.max(1, Math.floor(fb - 3 * sg)); b <= fb + 3 * sg; b++) {
        const g = (a * Math.exp(-0.5 * ((b - fb) / sg) ** 2)) / Math.sqrt(sg),
          p = 6.2831853 * R(),
          q = 6.2831853 * R(),
          Lr = g * Math.cos(p),
          Li = g * Math.sin(p),
          Rr = g * Math.cos(q) * 0.75 + Lr * 0.45,
          Ri = g * Math.sin(q) * 0.75 + Li * 0.45;
        re[b] += Lr - Ri;
        im[b] += Li + Rr;
        re[N - b] += Lr + Ri;
        im[N - b] += -Li + Rr;
      }
    }
    fft(re, im, 1);
    const o = k * HOP;
    for (let i = 0; i < N; i++) {
      const j = (o + i) % L;
      l[j] += re[i] * wi[i];
      r[j] += im[i] * wi[i];
    }
  }
  const g = 0.1 / ((rmsOf(l) + rmsOf(r)) / 2);
  for (let i = 0; i < L; i++) {
    l[i] *= g;
    r[i] *= g;
  }
  return mk(l, r);
}
function psola(x, pitch, a, b, note, d, form = 2.5) {
  const R = rnd(note),
    T0 = (i) => {
      const k = clamp((i / pitch.H) | 0, 0, pitch.f.length - 1);
      return SR / hz(pitch.g[k]);
    },
    M = [];
  let i = a;
  while (i < b) {
    const T = T0(i),
      lo = M.length ? i - T * 0.3 : i;
    let bi = i | 0,
      bv = -9;
    for (let j = Math.max(0, lo | 0); j <= i + T * 0.3 && j < x.length; j++)
      if (x[j] > bv) {
        bv = x[j];
        bi = j;
      }
    M.push(bi);
    i = Math.max(bi + T, i + T * 0.4);
  }
  const q = 2 ** (form / 12),
    n = (d * SR) | 0,
    o = new Float32Array(n),
    D = (b - a) / SR,
    f = Math.min(0.07, D * 0.4);
  let t = 0;
  while (t < d) {
    const u = t < f ? t : f + ((t - f) * (D - f)) / (d - f);
    let k = 0,
      z = 1e9;
    for (let j = 0; j < M.length; j++) {
      const v = Math.abs(M[j] - a - u * SR);
      if (v < z) {
        z = v;
        k = j;
      }
    }
    if (t > f) k = clamp(k + ((R() * 3) | 0) - 1, 0, M.length - 1);
    const c = M[k],
      L = (T0(c) / q) | 0,
      at = (t * SR) | 0;
    for (let j = 0; j < 2 * L && at + j < n; j++) {
      const p = c + (j - L) * q,
        m = Math.floor(p),
        g = p - m;
      o[at + j] += ((x[m] || 0) * (1 - g) + (x[m + 1] || 0) * g) * (0.5 - 0.5 * Math.cos((Math.PI * j) / L));
    }
    t += 1 / hz(note - 1.1 * Math.exp(-t / 0.045) + 0.18 * Math.sin(30.2 * t) * clamp((t - 0.3) / 0.4));
  }
  return o;
}
function synthTone(note, env, d) {
  const n = (d * SR) | 0,
    o = new Float32Array(n),
    f0 = hz(note);
  for (let h = 1; h < 26 && f0 * h < 8000; h++) {
    const a = env(0.2 + h * 0.01, (f0 * h) / 1.1) * h ** -0.2;
    let ph = h * 1.7;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      ph += (2 * Math.PI * f0 * h * (1 + 0.0045 * Math.sin(30.2 * t) * clamp((t - 0.3) / 0.4))) / SR;
      o[i] += a * Math.sin(ph) * Math.exp(-t * (0.8 + h * 0.16));
    }
  }
  return o;
}

function findVocalWindow(x, len = 12) {
  /* In long songs, find the spot where a voice stands most alone */
  const N = 8192,
    W = 2400,
    re = new Float64Array(N),
    im = new Float64Array(N),
    n = ((x.length - W) / (SR * 0.1)) | 0,
    q = new Float32Array(n);
  let em = 0;
  const E = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    re.fill(0);
    im.fill(0);
    const o = (k * SR * 0.1) | 0;
    let s = 0;
    for (let i = 0; i < W; i++) {
      const v = x[o + i];
      s += v * v;
      re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W));
    }
    E[k] = Math.sqrt(s / W);
    em = Math.max(em, E[k]);
    if (E[k] < 1e-4) continue;
    fft(re, im);
    let ba = 0,
      al = 0;
    for (let i = 0; i < N; i++) {
      re[i] = re[i] ** 2 + im[i] ** 2;
      im[i] = 0;
      if (i < N / 2) {
        al += re[i];
        if ((i * SR) / N < 95) ba += re[i];
      }
    }
    fft(re, im, 1);
    let b = 0;
    for (let i = 110; i < 560; i++) b = Math.max(b, re[i] / re[0]);
    q[k] = Math.max(0, b - 0.6) * 2.5 * (1 - ba / al) ** 3;
  }
  const L = len * 10;
  let s = 0,
    best = -1,
    bi = 0;
  for (let k = 0; k < n; k++) {
    s += q[k] * Math.min(1, (E[k] / em) * 3);
    if (k >= L) s -= q[k - L] * Math.min(1, (E[k - L] / em) * 3);
    if (k >= L - 1 && s > best) {
      best = s;
      bi = k - L + 1;
    }
  }
  return Math.max(0, bi * 0.1 - 0.1);
}
async function analyseSound(buf, report = () => {}, offset = null) {
  /* Audio file -> 16 tuned pads */
  let x = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < x.length; i++) x[i] += d[i] / buf.numberOfChannels;
  }
  let full = x;
  const fullLength = x.length / SR,
    overview = new Float32Array(400);
  for (let i = 0; i < x.length; i++) {
    const j = ((i / x.length) * 400) | 0;
    overview[j] = Math.max(overview[j], Math.abs(x[i]));
  }
  let startPos = 0;
  if (fullLength > 13.5) {
    if (offset == null) {
      report('looking for a voice');
      await new Promise((r) => setTimeout(r));
      offset = findVocalWindow(x);
    }
    startPos = Math.min(offset, fullLength - 12);
    full = x = x.slice((startPos * SR) | 0, ((startPos + 12) * SR) | 0);
  }
  let pk = 0;
  for (const v of x) pk = Math.max(pk, Math.abs(v));
  if (pk < 1e-4) throw Error('silent');
  let a = 0;
  while (a < x.length && Math.abs(x[a]) < pk * 0.03) a++;
  let e = x.length;
  while (e > a && Math.abs(x[e - 1]) < pk * 0.02) e--;
  x = x.slice(Math.max(0, a - 480), Math.min(e + 960, a + 12 * SR));
  if (x.length < 0.4 * SR) {
    const y = new Float32Array(0.4 * SR);
    y.set(x);
    x = y;
  }
  const g = 0.2 / rmsOf(x);
  x = x.map((v) => v * g);
  report('listening');
  await 0;
  const pitch = detectPitch(x),
    emax = Math.max(...pitch.e);
  let loudCount = 0,
    clearCount = 0;
  pitch.e.forEach((v, k) => {
    if (v > emax * 0.2) {
      loudCount++;
      if (pitch.c[k] > 0.82) clearCount++;
    }
  });
  const mono = clearCount / Math.max(1, loudCount) > 0.55;
  /* Pitch curve without gaps */
  const ok = (k) => pitch.c[k] > 0.6 && pitch.e[k] > emax * 0.08,
    V = [...pitch.f].filter((v, k) => ok(k)).sort((p, q) => p - q),
    med = V[V.length >> 1] || 57;
  pitch.g = new Float32Array(pitch.f.length);
  let last = med;
  for (let k = 0; k < pitch.f.length; k++) {
    if (ok(k) && Math.abs(pitch.f[k] - med) < 9) last = pitch.f[k];
    pitch.g[k] = last;
  }
  let runLength = 0,
    longest = 0;
  for (let k = 0; k < pitch.c.length; k++) {
    runLength = ok(k) ? runLength + 1 : 0;
    longest = Math.max(longest, runLength);
  }
  const isSinging = mono && longest > 110;
  let trans = 0;
  if (isSinging) {
    /* Singing: tune it only as a whole, so the notes between the notes survive. Favourite note -> matching scale note */
    const h = new Float64Array(1200);
    for (let k = 0; k < pitch.f.length; k++)
      if (ok(k))
        for (let j = -3; j <= 3; j++)
          h[(((Math.round(pitch.f[k] * 10) + j) % 120) + 120) % 120] += (4 - Math.abs(j)) * pitch.e[k];
    let t = 0;
    for (let i = 1; i < 120; i++) if (h[i] > h[t]) t = i;
    let b = 1e9;
    for (const z of [6, 1, 9, 11]) {
      let sh = z - t / 10;
      while (sh > 5) sh -= 12;
      while (sh < -7) sh += 12;
      let er = 0,
        w = 0;
      for (let k = 0; k < pitch.f.length; k++)
        if (ok(k)) {
          const m = pitch.f[k] + sh;
          er += Math.abs(m - nearestNote(m)) * pitch.e[k];
          w += pitch.e[k];
        }
      er = er / w + Math.abs(sh + 2) * 0.012 + (z == 6 ? 0 : 0.06);
      if (er < b) {
        b = er;
        trans = sh;
      }
    }
  }
  if (!mono) {
    const ch = new Float64Array(12),
      W = 16384,
      re = new Float64Array(W),
      im = new Float64Array(W);
    for (let p = 0; p + W / 2 < x.length; p += W / 2) {
      im.fill(0);
      for (let i = 0; i < W; i++) re[i] = (x[p + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W));
      fft(re, im);
      for (let i = 30; i < 900; i++)
        ch[((Math.round(midi((i * SR) / W)) % 12) + 12) % 12] += Math.hypot(re[i], im[i]) ** 1.2;
    }
    let b = -1;
    for (let s = -6; s < 6; s++) {
      let v = 0;
      for (let p = 0; p < 12; p++) {
        const z = (p + s + 24) % 12;
        if (SCALE_NOTES.includes(z)) v += ch[p] * (z == 6 ? 1.12 : z == 1 || z == 9 ? 1.05 : 1);
      }
      v *= 1 - 0.004 * Math.abs(s);
      if (v > b) {
        b = v;
        trans = s;
      }
    }
  }
  const E = findOnsets(x, isSinging ? 0.55 : 0.13),
    chops = [];
  for (let i = 0; i < 8; i++) {
    const p = E[i],
      q = isSinging
        ? Math.min(p + 4.5 * SR, x.length)
        : Math.min(E[i + 1] + 0.04 * SR, p + 1.7 * SR, x.length),
      s = x.slice(p, q);
    let sh = trans;
    if (mono && !isSinging) {
      const N = [];
      for (let k = (p / pitch.H) | 0; k < q / pitch.H && k < pitch.f.length; k++)
        if (ok(k)) N.push(pitch.g[k]);
      if (N.length > 3) {
        N.sort((p, q) => p - q);
        const m = N[N.length >> 1];
        sh = nearestNote(m - 1) - m;
      } else sh = -1;
    }
    const r = rmsOf(s) || 1;
    for (let j = 0; j < s.length; j++) s[j] *= Math.min(3, 0.16 / r);
    fade(s, isSinging ? 0.02 : 0.004, isSinging ? 0.12 : 0.03);
    let m = nearestNote(med);
    if (mono)
      m = Math.round(
        pitch.g[
          clamp(((p + (isSinging ? Math.min(E[i + 1], q) : q)) / 2 / pitch.H) | 0, 0, pitch.g.length - 1)
        ] + sh,
      );
    chops.push({
      buf: mk(s),
      rate: 2 ** (sh / 12),
      note: nearestNote(m),
      startPos: p / x.length,
      until: Math.min(1, E[i + 1] / x.length),
    });
  }
  const env = spectralEnvelope(x, pitch);
  report('teaching it to sing');
  await new Promise((r) => setTimeout(r));
  let va = 0,
    vb = 0,
    s0 = -1;
  if (mono) {
    let best = 0;
    for (let k = 0; k <= pitch.c.length; k++) {
      if (k < pitch.c.length && pitch.c[k] > 0.7 && pitch.e[k] > emax * 0.3) {
        if (s0 < 0) s0 = k;
      } else if (s0 >= 0) {
        let sc = 0;
        for (let j = s0; j < k; j++) sc += pitch.e[j];
        sc *= Math.min(1, (k - s0) / 25);
        if (sc > best) {
          best = sc;
          va = s0 * pitch.H + 600;
          vb = k * pitch.H + 1200;
        }
        s0 = -1;
      }
    }
    if (vb - va > 0.7 * SR) {
      /* Calmest half second */
      let b = 1e9,
        o = va;
      for (let p = va; p + 0.5 * SR < vb; p += 960) {
        const a = (p / pitch.H) | 0;
        let mi = 99,
          ma = 0,
          e = 0;
        for (let k = a; k < a + 50 && k < pitch.g.length; k++) {
          mi = Math.min(mi, pitch.g[k]);
          ma = Math.max(ma, pitch.g[k]);
          e += pitch.e[k];
        }
        const v = ma - mi - (e / 50 / emax) * 0.8;
        if (v < b) {
          b = v;
          o = p;
        }
      }
      va = o;
      vb = o + 0.5 * SR;
    }
  }
  const sing = (n) => {
    const o =
      mono && vb - va > 0.09 * SR
        ? psola(x, pitch, va, Math.min(vb, x.length - 2500), n, 1.7)
        : synthTone(n, env, 1.7);
    const g = 0.13 / rmsOf(o, 0, 0.8 * SR);
    for (let i = 0; i < o.length; i++) o[i] *= g;
    return mk(fade(o, 0.006, 0.35));
  };
  const leads = LEADS.map(sing),
    choirPad = new Map(),
    K = {
      x,
      full,
      pitch,
      mono,
      isSinging,
      trans,
      startPos,
      fullLength,
      overview,
      chops,
      leads,
      env,
      E,
      choirPad,
      getChoir(n) {
        if (!choirPad.has(n)) choirPad.set(n, makeChoirTone(n, env, n * 31));
        return choirPad.get(n);
      },
    };
  const notes = new Set();
  for (const m of Object.values(MOODS)) for (const c of m.ch) c.forEach((n) => notes.add(n));
  let z = 0;
  for (const n of notes) {
    K.getChoir(n);
    if (++z % 4 == 0) {
      report('growing clouds ' + Math.round((z / notes.size) * 100) + '%');
      await new Promise((r) => setTimeout(r));
    }
  }
  return K;
}

/* ---- Room, crackle and the drum kits ---- */
const BASE_TEMPO = 76;
function makeDrums() {
  const R = rnd(77),
    D = {};
  D.kits = {};
  const n = (5.2 * SR) | 0,
    q = [0, 1].map(() => {
      const y = new Float32Array(n);
      let lp = 0,
        l2 = 0;
      for (let i = 0; i < n; i++) {
        const t = i / SR,
          k = 0.5 * Math.exp(-t * 0.75) + 0.07;
        lp += k * (gauss(R) - lp);
        l2 += 0.022 * (lp - l2);
        y[i] = (lp - l2) * Math.exp(-t * 1.45) * Math.min(1, t / 0.04);
      }
      const g = 1 / Math.sqrt(y.reduce((s, v) => s + v * v, 0));
      return y.map((v) => v * g);
    });
  D.ir = mk(...q);
  const c = new Float32Array(6 * SR);
  for (let i = 0; i < c.length; i++) c[i] = (R() < 5 / SR ? gauss(R) * 1.4 : 0) + gauss(R) * 0.012;
  D.crack = mk(biq(biq(c, 'hp', 1100), 'lp', 7000));
  return D;
}
/* Real drums, recorded on tape-like settings: one file per kit, hits at fixed places (seconds) */
const KIT_PARTS = {
  kick: [0, 0.4],
  snare: [0.4, 0.45],
  ghost: [0.85, 0.22],
  hat0: [1.07, 0.15],
  hat1: [1.22, 0.15],
  hat2: [1.37, 0.15],
  hat3: [1.52, 0.15],
  open: [1.67, 0.52],
};
function cutKit(buf) {
  const x = buf.getChannelData(0),
    part = ([a, d]) => mk(fade(x.slice((a * SR) | 0, ((a + d) * SR) | 0), 0, 0.01));
  const o = Object.fromEntries(Object.entries(KIT_PARTS).map(([k, v]) => [k, part(v)]));
  return { ...o, hats: [o.hat0, o.hat1, o.hat2, o.hat3] };
}
/* Deep 808: fundamental between 34 and 58 Hz, long, with overtones so small speakers hear it too */
const deepNote = (n) => {
  while (hz(n) > 58) n -= 12;
  while (hz(n) < 34) n += 12;
  return n;
};
const bassNotes = new Map();
function bassNote(root) {
  const n = deepNote(root);
  if (!bassNotes.has(n)) {
    const y = new Float32Array((3.2 * SR) | 0);
    let p = 0,
      l = 0;
    for (let i = 0; i < y.length; i++) {
      const t = i / SR,
        e = Math.exp(-t * 0.75);
      p += (6.2831853 * hz(n + 19 * Math.exp(-t / 0.018))) / SR;
      l += 0.045 * (Math.tanh(3.4 * Math.sin(p) * e + 0.12 * Math.sin(2 * p) * e) - l);
      y[i] = 0.62 * Math.sin(p) * e + 0.55 * l;
    }
    bassNotes.set(n, mk(fade(y, 0.002, 0.15)));
  }
  return bassNotes.get(n);
}
/* Bends the tone of a hit towards a target, in bands (dB below the loudest band) */
const HIT_BANDS = [35, 60, 90, 130, 200, 300, 500, 800, 1300, 2000, 3200, 5000, 8000, 13000],
  SNARE_TONE = [-10, -8, -11, -6, 0, 0, -10, -10, -12, -9, -5, -7, -17],
  KICK_TONE = [-14, -5, 0, -2, -8, -9, -15, -16, -23, -22, -26, -29, -37];
function bendTone(x, target) {
  let N = 16384;
  while (N < x.length * 2) N <<= 1;
  const mid = HIT_BANDS.slice(1).map((v, i) => Math.log(Math.sqrt(v * HIT_BANDS[i])));
  let y = Float32Array.from(x);
  for (let turn = 0; turn < 3; turn++) {
    const a = new Float64Array(N),
      b = new Float64Array(N),
      w = (0.12 * SR) | 0;
    for (let i = 0; i < w && i < y.length; i++) a[i] = y[i] * (0.5 + 0.5 * Math.cos((Math.PI * i) / w));
    fft(a, b);
    const level = mid.map((_, k) => {
        let s = 1e-12;
        for (let i = Math.ceil((HIT_BANDS[k] * N) / SR); i < (HIT_BANDS[k + 1] * N) / SR; i++)
          s += a[i] * a[i] + b[i] * b[i];
        return 10 * Math.log10(s);
      }),
      top = Math.max(...level),
      gain = level.map((v, k) => Math.max(-14, Math.min(14, (target[k] - v + top) * 0.8)));
    const re = new Float64Array(N),
      im = new Float64Array(N);
    re.set(y);
    fft(re, im);
    for (let i = 0; i <= N / 2; i++) {
      const f = Math.log(Math.max(20, (i * SR) / N));
      let k = 0;
      while (k < mid.length - 1 && f > mid[k + 1]) k++;
      const u = Math.max(0, Math.min(1, (f - mid[k]) / ((mid[k + 1] ?? mid[k] + 1) - mid[k]))),
        g = 10 ** ((gain[k] * (1 - u) + (gain[k + 1] ?? gain[k]) * u) / 20);
      re[i] *= g;
      im[i] *= g;
      if (i && i < N / 2) {
        re[N - i] = re[i];
        im[N - i] = -im[i];
      }
    }
    fft(re, im, 1);
    y = Float32Array.from(re.subarray(0, x.length));
  }
  return y;
}
/* Old sampler: distorted, fewer samples per second, fewer steps, short */
function oldSampler(x, drive, hold, decay, after) {
  let m = 1e-9;
  for (const v of x) m = Math.max(m, Math.abs(v));
  const y = new Float32Array(x.length);
  for (let i = 0; i < y.length; i++) {
    const v = x[Math.floor(Math.floor(i / hold) * hold)] / m;
    y[i] = Math.round((Math.tanh(drive * v) / Math.tanh(drive)) * 1024) / 1024;
  }
  let q = 0;
  for (let i = 0; i < y.length; i++) {
    q += 0.6 * (y[i] - q);
    const t = i / SR;
    y[i] = q * 0.95 * (t > after ? Math.exp(-(t - after) / decay) : 1);
  }
  return y;
}

/* ---- Drums made from the sound itself: crackle, hits, one cycle of the voice ---- */
function kitFromSound(K, D) {
  const x = K.full,
    H = 480,
    n = (x.length / H) | 0,
    hi = biq(biq(x, 'hp', 2600), 'hp', 2600),
    eh = new Float32Array(n),
    ea = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    eh[k] = rmsOf(hi, k * H, k * H + H);
    ea[k] = rmsOf(x, k * H, k * H + H);
  }
  const N = (d, f) => {
      const m = (d * SR) | 0,
        o = new Float32Array(m);
      for (let i = 0; i < m; i++) o[i] = f(i / SR, i);
      return o;
    },
    mean = (e, a, b = 0) => {
      let s = 0,
        w = 0;
      for (let j = a; j < b; j++)
        if (j >= 0 && j < n) {
          s += e[j];
          w++;
        }
      return s / Math.max(1, w);
    };
  const pickPeaks = (score, count, minGap) => {
    const P = [...Array(n).keys()]
        .filter((k) => k > 2 && k < n - 40)
        .map((k) => [score(k), k])
        .sort((a, b) => b[0] - a[0]),
      o = [];
    for (const [, k] of P) {
      if (o.length >= count) break;
      if (o.every((q) => Math.abs(q - k) >= minGap)) o.push(k);
    }
    while (o.length < count) o.push(o[0] ?? 0);
    return o;
  };
  const crackles = pickPeaks((k) => eh[k] * Math.min(9, eh[k] / (mean(eh, k - 8, k - 1) + 1e-6)), 5, 12),
    hits = pickPeaks((k) => ea[k] * Math.min(6, ea[k] / (mean(ea, k - 10, k - 1) + 1e-6)), 2, 30);
  const exactPeak = (k, y) => {
    let b = 0,
      p = k * H;
    for (let i = Math.max(0, k * H - H); i < k * H + H && i < y.length; i++)
      if (Math.abs(y[i]) > b) {
        b = Math.abs(y[i]);
        p = i;
      }
    return Math.max(0, p - 40);
  };
  /* Remove the colour, keep the fine structure: turns record hiss into usable noise */
  const raw = (p, len, tempo) =>
    N(len, (t, i) => {
      const q = p + i * tempo,
        m = q | 0,
        g = q - m,
        L = x.length - 1;
      return x[m % L] * (1 - g) + x[(m + 1) % L] * g;
    });
  const whiten = (y, dest) => {
    let W = 2048;
    while (W < y.length * 1.2) W <<= 1;
    const re = new Float64Array(W),
      im = new Float64Array(W),
      M = new Float64Array(W / 2 + 1),
      C = new Float64Array(W / 2 + 2);
    re.set(y);
    fft(re, im);
    for (let i = 0; i <= W / 2; i++) {
      M[i] = Math.hypot(re[i], im[i]);
      C[i + 1] = C[i] + M[i];
    }
    const br = Math.max(3, ((220 * W) / SR) | 0);
    let mx = 0;
    const G = new Float64Array(W / 2 + 1);
    for (let i = 0; i <= W / 2; i++) {
      const a = Math.max(0, i - br),
        b = Math.min(W / 2, i + br);
      G[i] = (C[b + 1] - C[a]) / (b - a + 1);
      mx = Math.max(mx, G[i]);
    }
    for (let i = 0; i <= W / 2; i++) {
      const g = dest((i * SR) / W) / Math.max(G[i], mx * 2e-4);
      re[i] *= g;
      im[i] *= g;
      if (i && i < W / 2) {
        re[W - i] = re[i];
        im[W - i] = -im[i];
      }
    }
    fft(re, im, 1);
    const o = new Float32Array(y.length);
    for (let i = 0; i < o.length; i++) o[i] = re[i];
    /* Even out the level, peaks may stay */
    let e = 0;
    const m = rmsOf(o) || 1;
    for (let i = 0; i < o.length; i++) {
      e += 0.012 * (o[i] * o[i] - e);
      o[i] /= m * 0.12 + 0.88 * Math.sqrt(e + 1e-9 * m * m) + 1e-9;
    }
    return o;
  };
  const bandpass = (a, b) => (f) => 1 / (1 + (a / Math.max(f, 1)) ** 4) / (1 + (f / b) ** 4);
  /* The hits come from the recording, the target curves turn them into drums */
  const an0 = exactPeak(hits[0], x),
    an1 = exactPeak(hits[1], x),
    level1 = (y, q) => {
      const o = y.map((v, i) => v * Math.exp((-i / SR) * q)),
        m = rmsOf(o) || 1;
      return o.map((v) => v / m);
    },
    noiseAt = (k, d, lo, hi2, q) => level1(whiten(raw(exactPeak(crackles[k], hi), d, 1), bandpass(lo, hi2)), q);
  const body = level1(
      N(0.4, (t) => Math.sin(6.2831853 * (88 * t + 3.4 * (1 - Math.exp(-t * 34))))),
      15,
    ),
    thump = level1(biq(raw(an0, 0.4, 0.6), 'lp', 1400), 16),
    kick = oldSampler(bendTone(body.map((v, i) => v + 0.7 * thump[i]), KICK_TONE), 2.6, 1.7, 0.055, 0.05);
  const crackSound = level1(biq(raw(an1, 0.45, 1.5), 'hp', 170), 13),
    rattle = noiseAt(0, 0.45, 1500, 7000, 17),
    snare = oldSampler(
      bendTone(crackSound.map((v, i) => v + 0.75 * rattle[i]), SNARE_TONE),
      2.2,
      1.7,
      0.07,
      0.05,
    ),
    ghost = oldSampler(bendTone(level1(raw(an0, 0.22, 1.9), 24), SNARE_TONE), 1.8, 2.2, 0.045, 0.02);
  const hats = [0, 1, 2, 3].map((k) =>
      oldSampler(biq(noiseAt(k, 0.15, 3800, 8500, 30), 'hp', 1500), 1.4, 1.7, 0.035, 0.015),
    ),
    open = oldSampler(biq(noiseAt(4, 0.52, 3500, 8500, 6), 'hp', 1500), 1.4, 1.7, 0.16, 0.02),
    /* As loud as the tape kit: same energy in the first 60 ms, peaks rounded off */
    done = (y, level) => {
      let g = level / (rmsOf(y.subarray(0, (0.06 * SR) | 0)) || 1);
      const o = new Float32Array(y.length);
      for (let turn = 0; turn < 4; turn++) {
        for (let i = 0; i < y.length; i++) o[i] = 0.95 * Math.tanh(g * y[i]);
        g *= Math.min(1.6, level / rmsOf(o.subarray(0, (0.06 * SR) | 0)));
      }
      return mk(fade(o, 0, 0.02));
    };
  return {
    kick: done(kick, 0.6),
    snare: done(snare, 0.42),
    ghost: done(ghost, 0.36),
    hats: hats.map((h) => done(h, 0.17)),
    open: done(open, 0.2),
  };
}

const GROOVES = {
  Drift: { k: '1.........1.....', s: '........1.......', h: '1...1...1...1...', o: '................' },
  Cloud: { k: '1..1...11..1....', s: '....1.......1...', h: '1.1.1.1.1.1.1.1.', o: '................' },
  Based: { k: '1.....1...1.....', s: '....1.......1...', h: '1.1.1.1.1.1.1.1.', o: '................' },
  Float: { k: '1......1..1.....', s: '....1.......1...', h: '1..1..1.1..1..1.', o: '..............1.' },
};
const toGrid = (g) =>
  Object.fromEntries(Object.entries(GROOVES[g]).map(([k, v]) => [k, [...v].map((c) => (c == '.' ? 0 : +c))]));
const emptyScene = () => ({ ev: [], grid: toGrid('Cloud'), groove: 'Cloud' });

class Engine {
  constructor(ctx, D, P) {
    this.c = ctx;
    this.D = D;
    this.P = { ...P };
    this.fx = { water: 0, stutter: 0, ghost: 0, tape: 0 };
    this.tape = 1;
    this.v = new Set();
    this.choke = {};
    this.rev = new Map();
    this.mood = 'Dreamy';
    this.rootNote = null;
    this.on = 1;
    const G = (v = 1) => {
        const g = ctx.createGain();
        g.gain.value = v;
        return g;
      },
      F = (t, f, q = 0.7) => {
        const b = ctx.createBiquadFilter();
        b.type = t;
        b.frequency.value = f;
        b.Q.value = q;
        return b;
      };
    const n = (this.n = {
      chop: G(0.64),
      lead: G(1.05),
      choirPad: G(1.0),
      in: G(),
      shim: G(0.0),
      water: F('lowpass', 19000),
      gate: G(),
      dry: G(),
      wetHp: F('highpass', 260),
      conv: ctx.createConvolver(),
      wet: G(),
      pump: G(),
      sh: ctx.createWaveShaper(),
      lp: F('lowpass', 16000),
      mus: G(1),
      kn: G(0),
      b808: G(0.34),
      kick: G(0.6),
      snare: G(0.62),
      hats: G(0.05),
      drum: G(1),
      snS: G(0.08),
      bus: G(),
      tape: ctx.createWaveShaper(),
      glue: ctx.createDynamicsCompressor(),
      busOut: G(0.8),
      warm: F('peaking', 210, 0.7),
      dark: F('highshelf', 1000),
      room: F('highpass', 125),
      level: G(0.72),
      dl: ctx.createDelay(2),
      fb: G(0.42),
      dlg: G(0.4),
      sum: G(),
      hp: F('highpass', 24),
      mud: F('peaking', 290, 0.8),
      comp: ctx.createDynamicsCompressor(),
      out: G(0.76),
      clip: ctx.createWaveShaper(),
      analyser: ctx.createAnalyser(),
      lfo: ctx.createOscillator(),
      lfoG: G(0),
      st: G(),
    });
    n.mud.gain.value = 0;
    n.warm.gain.value = 4;
    n.dark.gain.value = -7;
    n.conv.normalize = false;
    n.conv.buffer = D.ir;
    const K = (f, m = 1) => {
      const a = new Float32Array(2049);
      for (let i = 0; i < 2049; i++) a[i] = f(((i - 1024) / 1024) * m);
      return a;
    };
    n.sh.curve = K((x) => Math.tanh(1.5 * x) / 1.25, 1);
    n.clip.curve = K((x) => {
      const a = Math.abs(x);
      return a < 0.6 ? x : Math.sign(x) * (0.6 + 0.32 * Math.tanh((a - 0.6) / 0.32));
    }, 2);
    n.preclip = G(0.74);
    n.tape.curve = K((x) => Math.tanh(1.8 * x) / Math.tanh(1.8), 1);
    n.tape.oversample = '2x';
    const V = (...a) => a.reduce((p, q) => (p.connect(q), q));
    V(n.chop, n.in);
    V(n.lead, n.in);
    V(n.choirPad, n.in);
    V(n.lead, n.dl, n.dlg, n.in);
    V(n.dl, n.fb, n.dl);
    V(n.in, n.water, n.gate);
    V(n.gate, n.dry, n.pump);
    V(n.gate, n.wetHp, n.conv, n.wet, n.pump);
    V(n.shim, n.wetHp);
    V(n.pump, n.sh, n.lp, n.mud, n.warm, n.dark, n.room, n.level, n.mus, n.sum);
    V(n.b808, n.drum);
    /* Kick, snare and hats share one distorted, squashed bus */
    V(n.kick, n.bus);
    V(n.snare, n.bus);
    V(n.hats, n.bus);
    V(n.bus, n.tape, n.glue, n.busOut, n.drum);
    n.glue.threshold.value = -18;
    n.glue.ratio.value = 5;
    n.glue.attack.value = 0.008;
    n.glue.release.value = 0.07;
    n.glue.knee.value = 4;
    V(n.snare, n.snS, n.conv);
    V(n.drum, n.sum);
    const kr = ctx.createBufferSource();
    kr.buffer = D.crack;
    kr.loop = true;
    V(kr, n.kn, n.sum);
    kr.start();
    n.comp.threshold.value = -20;
    n.comp.ratio.value = 4;
    n.comp.attack.value = 0.012;
    n.comp.release.value = 0.11;
    n.comp.knee.value = 8;
    V(n.sum, n.hp, n.comp, n.out, n.preclip, n.clip, n.analyser, ctx.destination);
    n.analyser.fftSize = 1024;
    n.lfo.frequency.value = 0.55;
    V(n.lfo, n.lfoG);
    n.lfo.start();
    this.applyParams(true);
  }
  applyParams(instant) {
    const { P, n, fx } = this,
      t = this.c.currentTime,
      S = (p, v, tc = 0.05) => (instant ? (p.value = v) : p.setTargetAtTime(v, t, tc));
    S(n.wet.gain, P.cloud * 1.35 * (fx.ghost ? 1.5 : 1));
    S(n.dry.gain, (1 - 0.55 * P.cloud) * (fx.ghost ? 0.25 : 1));
    S(n.shim.gain, P.cloud * 0.5);
    const wa = fx.water || this.underwater;
    S(n.water.frequency, wa ? (fx.water ? 340 : 520) : 19000, wa ? 0.12 : 0.2);
    S(n.water.Q, fx.water ? 4 : 0.9);
    S(n.lp.frequency, Math.exp(Math.log(17000) - P.dust * 1.75));
    S(n.kn.gain, this.on ? Math.max(0, P.dust - 0.4) * 0.12 : 0);
    S(n.lfoG.gain, P.dust * 14);
    S(n.mus.gain, 1.0 - 0.05 * P.dust);
    S(n.b808.gain, 0.68 * P.b808);
    S(n.drum.gain, P.drums ? 1 : 0, 0.01);
    S(n.dl.delayTime, 0.75 * this.beat(), 0.1);
  }
  get r() {
    return (1 - 0.32 * this.P.screw) * this.tape;
  }
  beat() {
    return 60 / BASE_TEMPO / Math.max(0.05, this.r);
  }
  step() {
    return this.beat() / 4;
  }
  reversed(b) {
    if (!this.rev.has(b)) {
      const ch = [];
      for (let c = 0; c < b.numberOfChannels; c++) ch.push(b.getChannelData(c).slice().reverse());
      this.rev.set(b, mk(...ch));
    }
    return this.rev.get(b);
  }
  playBuffer(buf, t, o = {}) {
    const c = this.c,
      s = c.createBufferSource(),
      g = c.createGain(),
      k = c.createGain();
    s.buffer = o.rev ? this.reversed(buf) : buf;
    s.loop = !!o.loop;
    const rate = o.rate || 1;
    s.playbackRate.value = rate * this.r;
    if (!o.noWobble) this.n.lfoG.connect(s.detune);
    const v = o.gain ?? 1,
      a = o.att ?? 0.003;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + a);
    s.connect(g);
    g.connect(k);
    let z = k;
    if (o.pan) {
      z = c.createStereoPanner();
      z.pan.value = o.pan;
      k.connect(z);
    }
    z.connect(o.dest);
    if (o.shimmer) z.connect(this.n.shim);
    s.start(t, o.offset || 0);
    const V = {
      s,
      k,
      rate,
      fadeOut: (t2, tc = 0.02) => {
        if (V.dead) return;
        V.dead = 1;
        k.gain.setTargetAtTime(0, t2, tc);
        try {
          s.stop(t2 + tc * 8);
        } catch {}
      },
      halt: (t2, tc) => {
        V.dead = 1;
        k.gain.cancelScheduledValues(t2);
        k.gain.setTargetAtTime(0, t2, tc);
        try {
          s.stop(t2 + tc * 8);
        } catch {}
      },
    };
    this.v.add(V);
    s.onended = () => {
      this.v.delete(V);
      try {
        if (!o.noWobble) this.n.lfoG.disconnect(s.detune);
      } catch {}
      z.disconnect();
    };
    if (o.group) {
      this.choke[o.group]?.forEach((q) => q.fadeOut(t, o.chokeTime ?? 0.012));
      this.choke[o.group] = [V];
    }
    if (o.dur != null) V.fadeOut(t + o.dur, o.rel ?? 0.05);
    return V;
  }
  choirPad(notes, t, o) {
    const vs = notes.map((n, i) =>
      this.playBuffer(this.K.getChoir(n), t, {
        loop: true,
        offset: (n * 0.37) % 3,
        gain: (i ? 0.5 : 0.62) * (o.gain ?? 1),
        att: o.att ?? 0.35,
        dest: this.n.choirPad,
        pan: [-0.1, 0.45, -0.5, 0.25][i % 4],
        shimmer: i > 1,
      }),
    );
    return vs;
  }
  pad(p, t, { dur = null, vel = 1 } = {}) {
    const K = this.K,
      n = this.n,
      G = this.fx.ghost;
    if (!K) return null;
    let vs = [];
    const d = dur == null ? null : dur * this.step();
    if (p < 4) {
      const m = MOODS[this.mood];
      this.rootNote = m.root[p];
      this.choke.chordVoices?.forEach((q) => q.fadeOut(t, 0.25));
      vs = this.choirPad(m.ch[p], t, { gain: vel * 0.9 });
      this.choke.chordVoices = vs;
      if (d != null) vs.forEach((v) => v.fadeOut(t + d, 0.35));
    } else if (p < 12) {
      const c = K.chops[p - 4];
      vs = [this.playBuffer(c.buf, t, { rate: c.rate, gain: vel, dest: n.chop, group: 'chop', rev: G })];
      if (this.P.choir > 0.03) {
        this.choke.choirVoices?.forEach((q) => q.fadeOut(t, 0.2));
        const b = c.note + (c.note < 50 ? 12 : 0);
        const w = this.choirPad([b, nearestNote(b + 7)], t, {
          gain: this.P.choir * (K.isSinging ? 0.6 : 0.95),
          att: K.isSinging ? 0.5 : 0.12,
        });
        w.forEach((v) =>
          v.fadeOut(t + (K.isSinging ? (c.buf.duration / c.rate / this.r) * 0.85 : (d ?? 0.5)), 0.35),
        );
        this.choke.choirVoices = w;
      }
    } else {
      vs = [
        this.playBuffer(K.leads[p - 12], t, {
          gain: vel,
          dest: n.lead,
          group: 'lead',
          chokeTime: 0.03,
          rev: G,
          shimmer: true,
          pan: (p - 13.5) * 0.12,
        }),
      ];
      if (d != null) vs[0].fadeOut(t + Math.max(d, this.step() * 1.5), 0.09);
      if (this.P.choir > 0.03) {
        const w = this.choirPad([LEADS[p - 12] - 12], t, { gain: this.P.choir * 0.6, att: 0.1 });
        w.forEach((v) => v.fadeOut(t + (d ?? 0.6), 0.3));
      }
    }
    this.onPad?.(p, t);
    return {
      up: (t2) => {
        if (p < 4) vs.forEach((v) => v.fadeOut(t2, 0.35));
        else if (p >= 12) vs.forEach((v) => v.fadeOut(Math.max(t2, t + 0.12), 0.12));
      },
    };
  }
  block(t, b, hadBlock) {
    /* Song block: drums and underwater per block */
    this.noDrums = !!b?.noDrums;
    const w = !!b?.underwater;
    if (w != !!this.underwater || !hadBlock) {
      this.underwater = w;
      this.n.water.frequency.setTargetAtTime(w ? 520 : 19000, t, w ? 0.03 : 0.09);
    }
  }
  swell(t) {
    /* Reverse swell into the next block, t = block border */
    const K = this.K,
      c = K.chops.reduce((a, b) => (b.buf.duration > a.buf.duration ? b : a)),
      r = c.rate * this.r,
      d = c.buf.duration / r,
      L = Math.min(d, this.step() * 14);
    this.playBuffer(c.buf, t - L, {
      rate: c.rate,
      rev: 1,
      offset: Math.max(0, c.buf.duration - L * r),
      gain: 0.75,
      att: L * 0.8,
      dest: this.n.chop,
      shimmer: true,
      dur: L,
      rel: 0.02,
    });
  }
  drumKit() {
    return this.P.kit == 1 ? this.K?.kit : this.D.kits[this.P.kit == 2 ? 'tape' : 'dusty'];
  }
  probe(t) {
    /* One bar of drums only */
    const D = this.drumKit(),
      n = this.n,
      L = this.step(),
      S = (b, k, z, g = 1) => this.playBuffer(b, t + k * L, { dest: z, noWobble: 1, gain: g, att: 0.0003 });
    if (!D) return 0;
    for (const k of [0, 6, 10]) S(D.kick, k, n.kick);
    for (const k of [4, 12]) S(D.snare, k, n.snare);
    for (let k = 0; k < 14; k += 2) S(D.hats[(k / 2) % 4], k, n.hats, k % 4 ? 1 : 0.8);
    S(D.open, 14, n.hats, 0.7);
    return 16 * L;
  }
  duck(t) {
    const g = this.n.pump.gain,
      d = this.P.pump * 0.75;
    if (d < 0.01) return;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - d, t, 0.006);
    g.setTargetAtTime(1, t + 0.045, 0.17);
  }
  gateStep(i, t) {
    const g = this.n.gate.gain,
      st = this.fx.stutter,
      c = st ? 1 : this.P.chop,
      L = this.step();
    if (c < 0.03) {
      if (this.gz) {
        g.cancelScheduledValues(t);
        g.setTargetAtTime(1, t, 0.01);
        this.gz = 0;
      }
      return;
    }
    this.gz = 1;
    const depth = st ? 1 : Math.min(1, c * 1.35);
    const pulses = st ? 2 : c < 0.4 ? 0.5 : c < 0.75 ? 1 : 2;
    if (pulses < 1) {
      if (i % 2 == 0) {
        g.setTargetAtTime(1, t, 0.003);
        g.setTargetAtTime(1 - depth, t + L * 1.15, 0.012);
      }
    } else
      for (let k = 0; k < pulses; k++) {
        const q = t + (k * L) / pulses;
        g.setTargetAtTime(1, q, 0.002);
        g.setTargetAtTime(1 - depth, q + (L / pulses) * 0.55, 0.006);
      }
  }
  playStep(i, t, sz, pass) {
    /* i = 0..63 */
    const L = this.step(),
      s = i % 16,
      bar = i >> 4;
    if (i % 2) t += L * 0.09;
    this.gateStep(i, t);
    if (!sz) return;
    for (const e of sz.ev)
      if (e.s == i && e.mutedPass !== pass) this.pad(e.p, t, { dur: e.d, vel: e.v ?? 1 });
    if (!sz.ev.some((e) => e.p < 4) && s == 0 && !this.live) this.rootNote = MOODS[this.mood].root[bar];
    if (!this.P.drums || this.noDrums) return;
    const D = this.drumKit();
    if (!D) return;
    const g = sz.grid,
      busy = this.P.busy,
      n = this.n,
      x = Math.sin(i * 127.1) * 43758.5,
      z = x - Math.floor(x),
      /* nobody hits exactly on the line */
      late = (i % 2 ? L * 0.08 : 0) + (z - 0.5) * 0.006,
      hit = (b, dest, gain, dt = 0) =>
        this.playBuffer(b, t + late + dt, { dest, noWobble: 1, gain, att: 0.0003 }),
      /* Bars 2 and 4 answer bars 1 and 3: a double kick loses its first hit, the end moves */
      odd = bar % 2 && busy > 0.3,
      last = g.k.lastIndexOf(1),
      kickAt = (k) =>
        odd && g.k[k] && g.k[k + 1]
          ? 0
          : odd && bar == 1 && k > 8 && (k == last || k == last - 1) && !g.k[last - 1]
            ? +(k == last - 1)
            : odd && bar == 3 && k == 14 && !g.k[13] && !g.k[15] && g.k.some((v) => v)
              ? 1
              : g.k[k],
      /* The deep note leaves space: never on double kicks, fewer in the answering bars */
      bassAt = (k) =>
        kickAt(k) && !kickAt(k - 1) && !kickAt(k + 1) && !(odd && k % 8 && k < 11) ? 1 : 0;
    if (kickAt(s)) {
      hit(D.kick, n.kick, 1);
      this.duck(t);
    }
    if (bassAt(s)) {
      let len = 1;
      while (s + len < 16 && !bassAt(s + len)) len++;
      this.playBuffer(bassNote(this.rootNote ?? 38), t, {
        dest: n.b808,
        noWobble: 1,
        group: '808',
        chokeTime: 0.02,
        att: 0.006,
        dur: len * L * 0.9,
        rel: 0.06,
      });
    }
    if (g.s[s]) hit(D.snare, n.snare, 1, 0.012);
    else if (
      g.s.some((v) => v) &&
      ((busy > 0.25 && s == (bar == 1 ? 8 : 7)) ||
        (busy > 0.4 && s == 15 && bar != 1) ||
        (busy > 0.45 && bar == 3 && (s == 9 || s == 14)))
    )
      hit(D.ghost, n.snare, 0.28);
    const breath = odd && s == 10 && busy > 0.4 && g.h[s] == 1,
      h = breath ? 0 : g.h[s];
    if (h && !(busy < 0.06) && !(busy < 0.2 && s % 4))
      for (let j = 0; j < (h == 2 ? 3 : 1); j++)
        hit(
          D.hats[(z * 4) | 0],
          n.hats,
          (s % 4 == 0 ? 0.8 : 1) * (0.85 + 0.3 * z) * (h == 2 ? 0.6 + 0.2 * j : 1),
          (j * L) / 3,
        );
    else if (busy > 0.75 && g.h.some((v) => v) && s % 2) hit(D.hats[(z * 4) | 0], n.hats, 0.4);
    if (breath || (g.o[s] && busy > 0.12)) hit(D.open, n.hats, 0.7);
  }
}
/* ---- Dice: luck plus rules, nothing else ---- */
function rollDice(seed, isSinging) {
  const R = rnd(seed),
    w = (a) => a[(R() * a.length) | 0],
    ev = [],
    order = w([
      [0, 1, 2, 3],
      [0, 1, 2, 3],
      [0, 3, 2, 1],
      [3, 0, 2, 1],
      [0, 0, 2, 3],
    ]);
  order.forEach((p, b) => ev.push({ s: b * 16, p, d: 15.4, v: 1 }));
  const rh = w([
      [0, 6, 10],
      [0, 3, 6, 12],
      [2, 6, 8],
      [0, 6, 8, 14],
      [4, 7, 10],
    ]),
    mel = rh.map(() => 12 + ((R() * 4) | 0));
  for (let b = 0; b < 4; b++)
    rh.forEach((s, k) => {
      if (b == 3 && k == rh.length - 1) return;
      const p = b % 2 && k == rh.length - 1 ? 12 + ((R() * 4) | 0) : mel[k],
        n = rh[k + 1] ?? 16;
      ev.push({ s: b * 16 + s, p, d: Math.min(6, (n - s) * 0.9), v: 0.8 + 0.2 * R() });
    });
  if (isSinging) {
    /* Singing needs room: whole phrases, few answers */
    const a = 4 + ((R() * 8) | 0),
      b = 4 + ((a - 4 + 1 + ((R() * 3) | 0)) % 8),
      c = 4 + ((R() * 8) | 0),
      off = w([0, 2, 4]);
    for (let i = ev.length - 1; i >= 0; i--) if (ev[i].p >= 12 && (ev[i].s >> 4) % 2 == 0) ev.splice(i, 1);
    ev.push({ s: off, p: a, d: 8, v: 1 }, { s: 32 + off, p: R() < 0.6 ? a : c, d: 8, v: 1 });
    if (R() < 0.7) ev.push({ s: 16 + w([0, 4]), p: b, d: 8, v: 0.9 });
    if (R() < 0.5) ev.push({ s: 48 + w([4, 8]), p: c, d: 8, v: 0.85 });
  } else {
    const c1 = 4 + ((R() * 8) | 0),
      c2 = 4 + ((R() * 8) | 0),
      ch = w([
        [
          [8, c1],
          [11, c2],
        ],
        [
          [4, c1],
          [6, c1],
          [14, c2],
        ],
        [
          [12, c1],
          [13, c1],
          [14, c1],
        ],
        [[10, c2]],
      ]);
    [0, 1, 2, 3].forEach((b) => {
      if (b % 2 || R() < 0.4) ch.forEach(([s, p]) => ev.push({ s: b * 16 + s, p, d: 2, v: 0.85 }));
    });
  }
  const z = (a, b) => a + (b - a) * R();
  return {
    ev,
    groove: w(Object.keys(GROOVES)),
    mood: isSinging ? w(['Homesick', 'Homesick', 'Lonely', 'Dreamy']) : w(Object.keys(MOODS)),
    P: {
      cloud: z(0.42, 0.75),
      screw: z(0.05, 0.45),
      choir: z(0.1, 0.6),
      chop: R() < 0.75 ? 0 : z(0.15, 0.35),
      pump: z(0.35, 0.75),
      dust: z(0, 0.35),
      busy: z(0.3, 0.8),
    },
  };
}
/* ---- Song: one idea becomes four scenes and an arrangement ---- */
function makeVariation(ev, variant, R, isSinging) {
  const w = (a) => a[(R() * a.length) | 0],
    ak = ev.filter((e) => e.p < 4),
    ch = ev.filter((e) => e.p >= 4 && e.p < 12),
    le = ev.filter((e) => e.p >= 12),
    kl = (e) => ({ s: e.s, p: e.p, d: e.d, v: e.v ?? 1 }),
    chordEvents = (ak.length ? ak : [0, 1, 2, 3].map((k) => ({ s: k * 16, p: k, d: 15.4, v: 1 }))).map(kl);
  const phrase = ch.length
      ? ch.map(kl)
      : [
          { s: 2, p: 4 + ((R() * 8) | 0), d: 8, v: 1 },
          { s: 34, p: 4 + ((R() * 8) | 0), d: 8, v: 1 },
        ],
    shiftChop = (p) => 4 + ((p - 4 + 2 + ((R() * 5) | 0)) % 8);
  if (variant == 'hook') {
    const m = w([
        [13, 12, 14, 13],
        [14, 13, 12, 13],
        [15, 14, 13, 12],
        [12, 13, 15, 14],
      ]),
      t = w([
        [6, 10],
        [4, 10],
        [8, 12],
      ]);
    return {
      ev: [
        ...chordEvents,
        ...phrase,
        ...[1, 3].flatMap((b, k) =>
          t.map((s, j) => ({ s: b * 16 + s, p: m[k * 2 + j], d: j ? 5 : 4, v: 0.85 })),
        ),
      ],
      groove: w(['Based', 'Cloud']),
    };
  }
  if (variant == 'turn') {
    const r = phrase.map((e) => ({ ...e, p: shiftChop(e.p) }));
    const s0 = r[0];
    return {
      ev: [
        ...chordEvents,
        ...r,
        { s: (s0.s + 48) % 64, p: s0.p, d: 2, v: 0.8 },
        { s: (s0.s + 50) % 64, p: s0.p, d: 2, v: 0.7 },
        ...(R() < 0.6 ? [{ s: 28, p: w([12, 13]), d: 4, v: 0.8 }] : []),
      ],
      groove: w(['Based', 'Float']),
    };
  }
  /* air */
  return {
    ev: [...chordEvents, kl(phrase[0]), ...(isSinging ? [] : le.slice(0, 3).map(kl))],
    groove: 'Drift',
  };
}
/* Each block is [scene, flags]: w = underwater, o = no drums */
const ARRANGEMENTS = [
  [
    [0, 'w'],
    [0, ''],
    [1, ''],
    [1, ''],
    [3, 'o'],
    [2, ''],
    [1, ''],
    [1, ''],
    [3, 'wo'],
  ],
  [
    [3, 'wo'],
    [0, ''],
    [0, ''],
    [1, ''],
    [2, ''],
    [3, 'o'],
    [1, ''],
    [1, ''],
    [0, 'w'],
  ],
  [
    [0, 'wo'],
    [0, ''],
    [1, ''],
    [2, ''],
    [2, ''],
    [0, 'wo'],
    [1, ''],
    [1, ''],
    [3, 'o'],
  ],
];
function arrangeSong(sz, seed, isSinging) {
  /* Only fills scenes that are empty or were built automatically */
  const R = rnd(seed);
  ['', 'hook', 'turn', 'air'].forEach((a, k) => {
    if (k && (!sz[k].ev.length || sz[k].auto)) {
      const v = makeVariation(sz[0].ev, a, R, isSinging);
      Object.assign(sz[k], { ev: v.ev, groove: v.groove, grid: toGrid(v.groove), auto: 1 });
    }
  });
  return ARRANGEMENTS[(R() * ARRANGEMENTS.length) | 0].map(([s, f]) => ({
    s,
    noDrums: +f.includes('o') || (f == 'w' ? 1 : 0),
    underwater: +f.includes('w'),
  }));
}
async function renderSong(K, D, P, mood, parts, fadeOut = 6) {
  /* parts: [{sz,drums|noDrums,underwater}], four bars each */
  const L = 60 / BASE_TEMPO / (1 - 0.32 * P.screw) / 4,
    n = ((parts.length * 64 * L + fadeOut) * SR) | 0,
    c = new OfflineAudioContext(2, n, SR),
    m = new Engine(c, D, { ...P, drums: P.drums ?? 1 });
  m.K = K;
  m.mood = mood;
  parts.forEach((t, r) => {
    const t0 = 0.03 + r * 64 * L,
      o = t.noDrums ?? (t.drums === 0 ? 1 : 0);
    m.block(t0, { noDrums: o, underwater: t.underwater }, r);
    for (let i = 0; i < 64; i++) m.playStep(i, t0 + i * L, t.sz, -1);
    const w = parts[r + 1];
    if (w && o && !(w.noDrums ?? w.drums === 0)) m.swell(t0 + 64 * L);
  });
  const E = 0.03 + parts.length * 64 * L;
  m.n.pump.gain.setTargetAtTime(1, E, 0.1);
  m.n.out.gain.setValueAtTime(m.n.out.gain.value, E + 1.5);
  m.n.out.gain.linearRampToValueAtTime(0, E + fadeOut - 0.1);
  return c.startRendering();
}
async function renderLoop(K, D, P, sz, mood, rounds = 2, fadeOut = 5) {
  const L = 60 / BASE_TEMPO / (1 - 0.32 * P.screw) / 4,
    n = ((rounds * 64 * L + fadeOut) * SR) | 0,
    c = new OfflineAudioContext(2, n, SR),
    m = new Engine(c, D, P);
  m.K = K;
  m.mood = mood;
  for (let r = 0; r < rounds; r++)
    for (let i = 0; i < 64; i++) m.playStep(i, 0.03 + (r * 64 + i) * L, sz, -1);
  const E = 0.03 + rounds * 64 * L;
  m.n.pump.gain.setTargetAtTime(1, E, 0.1);
  m.n.out.gain.setValueAtTime(m.n.out.gain.value, E + 1.5);
  m.n.out.gain.linearRampToValueAtTime(0, E + fadeOut - 0.1);
  return c.startRendering();
}
function toWav(b) {
  const n = b.length,
    o = new DataView(new ArrayBuffer(44 + n * 4)),
    W = (p, s) => [...s].forEach((c, i) => o.setUint8(p + i, c.charCodeAt(0)));
  W(0, 'RIFF');
  o.setUint32(4, 36 + n * 4, 1);
  W(8, 'WAVEfmt ');
  o.setUint32(16, 16, 1);
  o.setUint16(20, 1, 1);
  o.setUint16(22, 2, 1);
  o.setUint32(24, SR, 1);
  o.setUint32(28, SR * 4, 1);
  o.setUint16(32, 4, 1);
  o.setUint16(34, 16, 1);
  W(36, 'data');
  o.setUint32(40, n * 4, 1);
  const l = b.getChannelData(0),
    r = b.getChannelData(1);
  for (let i = 0; i < n; i++) {
    o.setInt16(44 + i * 4, clamp(l[i], -1, 1) * 32767, 1);
    o.setInt16(46 + i * 4, clamp(r[i], -1, 1) * 32767, 1);
  }
  return o.buffer;
}
