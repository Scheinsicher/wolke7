/* Runs after ui.js inside the plugin window. The page keeps drawing and analysing, the sound comes from the plugin. */
const W7 = (() => {
  const native = window.webkit?.messageHandlers?.wolke,
    send = (type, data = {}) => native?.postMessage({ type, ...data }),
    int16 = (x, scale = 1) => {
      const o = new Int16Array(x.length);
      for (let k = 0; k < x.length; k++) o[k] = Math.round(clamp(x[k] / scale, -1, 1) * 32767);
      return toBase64(new Uint8Array(o.buffer));
    },
    now = () => performance.now() / 1e3;
  window.addEventListener('error', (e) => send('log', { text: `${e.message} (${e.lineno})` }));
  window.addEventListener('unhandledrejection', (e) => send('log', { text: 'rejected ' + e.reason }));

  /* ---- What the plugin needs to know about a sound ---- */
  function describe(K) {
    let peak = 0.01;
    for (const v of K.x) peak = Math.max(peak, Math.abs(v));
    const leads = new Float32Array(K.leads[0].length * 4),
      kit = new Float32Array((2.19 * SR) | 0),
      timbre = new Float32Array(6 * 2048);
    K.leads.forEach((b, k) => leads.set(b.getChannelData(0), k * b.length));
    for (const [name, [at]] of Object.entries(KIT_PARTS)) {
      const b = name.startsWith('hat') ? K.kit.hats[+name[3]] : K.kit[name];
      kit.set(b.getChannelData(0).subarray(0, kit.length - ((at * SR) | 0)), (at * SR) | 0);
    }
    for (let q = 0; q < 6; q++)
      for (let b = 0; b < 2048; b++) timbre[q * 2048 + b] = K.env((q + 1e-9) / 6, ((b + 0.5) * SR) / 4096);
    return {
      singing: !!K.isSinging,
      scale: peak,
      x: int16(K.x, peak),
      leads: int16(leads),
      kit: int16(kit),
      timbre: toBase64(new Uint8Array(timbre.buffer)),
      cuts: K.chops.map((c) => [Math.round(c.startPos * K.x.length), c.buf.length, c.rate, c.note]),
    };
  }

  /* ---- What it needs to know about the beat ---- */
  let change = 1,
    shown = [-1, -1],
    sync = 1;
  const describeBeat = () => ({
    ui: getState(),
    look,
    mood: MOOD_NAMES.indexOf(mood),
    kit: P.kit,
    drums: P.drums,
    scene,
    queued: queued ?? -1,
    change,
    start: Math.max(0, selected),
    songMode,
    sync,
    fx: M ? ['water', 'stutter', 'ghost', 'tape'].map((k) => (M.fx[k] ? 1 : 0)) : [0, 0, 0, 0],
    sz: sz.map((s) => ({
      g: ['k', 's', 'h', 'o'].map((r) => s.grid[r].join('')).join(''),
      ev: s.ev.flatMap((e) => [e.s, e.p, e.d, e.v ?? 1, e.mutedPass ?? -1]),
    })),
    song: song.map((b) => b.s + 4 * (b.noDrums ? 1 : 0) + 8 * (b.underwater ? 1 : 0)),
  });
  if (!native) return { describe, describeBeat };

  /* ---- Stand-ins for the page's own audio ---- */
  let position = 0,
    seen = 0,
    stepLength = 0.2,
    status = null,
    sentKnobs = '',
    sentBeat = '',
    sentSound = null,
    restored = null;
  const silentGain = { setTargetAtTime() {}, cancelScheduledValues() {} };
  start = () => {
    if (ctx) return;
    ctx = { state: 'running', resume() {}, get currentTime() { return now(); } };
    M = {
      P: { ...P },
      K,
      mood,
      on: 0,
      live: 0,
      tape: 1,
      underwater: 0,
      fx: { water: 0, stutter: 0, ghost: 0, tape: 0 },
      v: new Set(),
      n: {
        mus: { gain: silentGain },
        analyser: { getFloatTimeDomainData: (a) => a.fill(status?.playing || level > 0.001 ? (status?.level ?? 0) : 0) },
      },
      get r() {
        return (1 - 0.32 * P.screw) * this.tape;
      },
      step: () => stepLength,
      applyParams() {},
      block() {},
      probe: () => (push(), send('probe')),
      pad(p) {
        push(), send('down', { pad: p });
        return { up: () => send('up', { pad: p }) };
      },
    };
  };
  playhead = () => {
    const w = position + (playing ? (now() - seen) / stepLength : 0);
    return Math.min(w, position + 2) % 64;
  };
  play = (on, softness = 0.15) => {
    if (status?.playing == 2) return say('Your DAW has the wheel', 'Press play or stop over there. Or turn Sync off.');
    push();
    send('play', { on: on ? 1 : softness > 1 ? 2 : 0 });
    showPlaying(on ? 1 : 0);
  };
  function showPlaying(on) {
    if (!!playing == !!on) return;
    playing = on;
    M.on = on;
    $('#play').textContent = on ? 'Stop' : 'Play';
    passSaved = 0;
    if (on) return;
    $$('.progress').forEach((l) => (l.style.width = 0));
    if (rec) {
      rec = 0;
      $('#rec').classList.remove('on');
    }
  }
  /* Only sends what changed, up to 30 times a second */
  function push() {
    if (!K || loading) return;
    if (K != sentSound) {
      sentSound = K;
      if (restored) restored = null;
      else send('sound', describe(K));
    }
    const k = KNOB_KEYS.map((q) => +P[q].toFixed(4));
    if (k.join() != sentKnobs) {
      const before = sentKnobs.split(',');
      k.forEach((v, n) => String(v) != before[n] && send('knob', { id: n, value: v }));
      sentKnobs = k.join();
    }
    if (scene != shown[0] || (queued ?? -1) != shown[1]) {
      change++;
      shown = [scene, queued ?? -1];
    }
    const b = JSON.stringify(describeBeat());
    if (b != sentBeat) send('beat', { json: (sentBeat = b) });
  }
  setInterval(push, 33);

  /* ---- News from the plugin, 30 times a second ---- */
  function news(s) {
    start();
    const before = status;
    status = s;
    position = s.position;
    seen = now();
    stepLength = 15 / Math.max(20, s.tempo);
    showPlaying(s.playing ? 1 : 0);
    i = Math.floor(s.position);
    if (s.pass != pass) {
      pass = s.pass;
      passSaved = 0;
    }
    M.tape = M.fx.tape ? 0.3 : 1;
    M.underwater = s.playing && songMode && song[s.block]?.underwater;
    if (songMode && s.playing) pos = s.block;
    if (s.change == change && s.playing && s.scene != scene) {
      scene = s.scene;
      if (queued == scene) queued = null;
      shown = [scene, queued ?? -1];
      refresh();
      if (songMode) refreshSong();
    }
    if (before && s.playing == 2 && before.playing != 2) say('Following your DAW', 'It has the wheel. Hit pads, turn knobs, hold an effect.');
    if (before && s.playing != 2 && before.playing == 2) say('Stopped', 'Your DAW stopped. Press play over there.');
    if (before && s.finished != before.finished) say('That was your song', 'Build it for me again makes another version.');
    if (s.knobs)
      s.knobs.forEach((v, n) => {
        const k = KNOB_KEYS[n];
        if (Math.abs(P[k] - v) < 1e-4) return;
        REG[k] ? REG[k](v) : (P[k] = v);
        if (!REG[k]) refresh();
      });
    if (s.knobs) sentKnobs = KNOB_KEYS.map((q) => +P[q].toFixed(4)).join();
    for (let p = 0; p < 16; p++) if ((s.hits >> p) & 1) blitz(p);
    const half = s.host > 105,
      t = !s.host ? 'Sync' : !sync ? 'Sync off' : `Sync ${Math.round(s.host * 10) / 10}${half ? ' ÷ 2' : ''} BPM`;
    if (syncButton.textContent != t) syncButton.textContent = t;
  }
  const syncButton = document.createElement('button');
  syncButton.id = 'sync';
  syncButton.className = 'on';
  syncButton.textContent = 'Sync';
  syncButton.title = 'Play when your DAW plays, at its tempo';
  syncButton.onclick = () => {
    sync = sync ? 0 : 1;
    syncButton.classList.toggle('on', !!sync);
    push();
    say(sync ? 'Sync on' : 'Sync off', sync ? 'Plays when your DAW plays, at its tempo.' : 'Plays at its own slow tempo. Use the Play button.');
  };
  $('#dice').before(syncButton);

  /* ---- Files, projects, things a plugin does not need ---- */
  const memory = new Map();
  storage.get = (k) => memory.get(k) ?? null;
  storage.set = (k, v) => (v == null ? memory.delete(k) : memory.set(k, v), 1);
  downloadBlob = async (blob, name) => send('save', { name, data: toBase64(new Uint8Array(await blob.arrayBuffer())) });
  $('#savevideo').remove();
  $('#copylink').remove();
  $('#share').textContent = 'Save';
  $('#sharetitle').textContent = 'Save your beat';
  const firstStart = init;
  init = async () => {
    start();
    const w = await waiting;
    if (!w) {
      P.kit = 2;
      return firstStart();
    }
    await restore(w);
  };
  async function restore({ json, sound, knobs }) {
    try {
      const b = JSON.parse(json),
        u = b.ui;
      if (sound && !u.q) u.t = sound;
      u.p = knobs.map((v) => v * 100);
      setLook(b.look == 'normal' ? 'normal' : 'swag');
      sync = b.sync;
      syncButton.classList.toggle('on', !!sync);
      restored = 1;
      sentSound = null;
      await openBeat(u, 'start');
      sentKnobs = KNOB_KEYS.map((q) => +P[q].toFixed(4)).join();
      lastSaved = JSON.stringify(getState());
      say('Welcome back', 'Your beat is where you left it.');
    } catch (e) {
      send('log', { text: 'restore ' + e.message });
      restored = null;
      await firstStart();
    }
  }
  let answer;
  const waiting = new Promise((done) => (answer = done));
  send('hello');
  return { news, describe, describeBeat, open: (w) => (answer ? (answer(w), (answer = null)) : w && restore(w)) };
})();
