const RAW = { voice1916: '%%VOICE%%', piano: '%%PIANO%%', record1916: '%%RECORD%%', dusty: '%%DUSTY%%', tape: '%%TAPE%%' },
  $ = (q) => document.querySelector(q),
  $$ = (q) => [...document.querySelectorAll(q)];
const P = {
  cloud: 0.55,
  screw: 0.25,
  choir: 0.3,
  chop: 0,
  pump: 0.5,
  dust: 0,
  busy: 0.5,
  b808: 0.65,
  drums: 1,
  kit: 2,
};
let ctx,
  M,
  D,
  K,
  loading = 1,
  playing = 0,
  rec = 0,
  i = 0,
  nextTime = 0,
  pass = 0,
  scene = 0,
  queued = null,
  undoStack = [],
  passSaved = 0;
const sz = [emptyScene(), emptyScene(), emptyScene(), emptyScene()];
const say = (a, b = '') => {
  $('#msg').innerHTML = '';
  $('#msg').append(a);
  if (b) {
    const s = document.createElement('small');
    s.textContent = b;
    $('#msg').append(s);
  }
};
const IS_TOUCH = matchMedia('(hover:none) and (pointer:coarse)').matches;
if (IS_TOUCH) {
  document.documentElement.classList.add('touch');
  $('#load small').textContent = 'any song on this phone';
}
/* iPhone: play even when the ring switch is on silent */
const audioMode = (t) => {
  try {
    if (navigator.audioSession) navigator.audioSession.type = t;
  } catch {}
};
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer,
  decodeAudio = (b) => new OfflineAudioContext(1, 1, SR).decodeAudioData(b);
function start() {
  if (!ctx) {
    audioMode('playback');
    ctx = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' });
    M = new Engine(ctx, D, P);
    M.K = K;
    M.mood = mood;
    M.onPad = (p, t) => setTimeout(() => blitz(p), Math.max(0, (t - ctx.currentTime) * 1e3));
    nextTime = ctx.currentTime + 0.05;
    M.on = 0;
    M.applyParams();
    setInterval(tick, 25);
  }
  if (ctx.state != 'running') ctx.resume();
}
let mood = 'Homesick';
const SEED = 97;
const LOOKAHEAD = 0.11;
function tick() {
  if (!M || ctx.state != 'running') return;
  const T = M.fx.tape ? 0.04 : 1;
  if (Math.abs(M.tape - T) > 0.001) {
    M.tape += (T - M.tape) * (T < 1 ? 0.075 : 0.22);
    if (Math.abs(M.tape - T) < 0.01) M.tape = T;
    tempo();
  }
  if (nextTime < ctx.currentTime - 0.2) nextTime = ctx.currentTime + 0.02;
  while (nextTime < ctx.currentTime + LOOKAHEAD) {
    if (M.tape < 0.12) {
      nextTime += 0.03;
      break;
    }
    if (playing && songMode && i == 0 && song[pos]) M.block(nextTime, song[pos], 1);
    M.playStep(i, nextTime, playing ? sz[scene] : null, pass);
    if (playing && songMode && i == 48 && song[pos]?.noDrums && song[pos + 1] && !song[pos + 1].noDrums)
      M.swell(nextTime + 16 * M.step());
    clock.push([nextTime, i, M.step()]);
    if (clock.length > 40) clock.shift();
    nextTime += M.step();
    i++;
    if (i == 64) {
      i = 0;
      pass++;
      passSaved = 0;
      if (playing && songMode) {
        pos++;
        if (pos >= song.length) {
          pos = 0;
          setTimeout(() => {
            play(0, 1.2);
            scene = song[0].s;
            refresh();
            refreshSong();
            say(
              'That was your song',
              'Press Share to keep it, or Build it for me again for another version.',
            );
          }, LOOKAHEAD * 1e3);
          playing = 0;
          break;
        }
        scene = song[pos].s;
        refresh();
      } else if (queued != null) {
        scene = queued;
        queued = null;
        refresh();
      }
    }
  }
}
const clock = [];
let film = null;
function playhead() {
  /* Current position in steps */
  const t = ctx.currentTime;
  for (let k = clock.length - 1; k >= 0; k--)
    if (clock[k][0] <= t) return clock[k][1] + Math.min(1, (t - clock[k][0]) / clock[k][2]);
  return 0;
}
function tempo() {
  for (const v of M.v) v.s.playbackRate.setTargetAtTime(v.rate * M.r, ctx.currentTime, 0.03);
  M.applyParams();
}
/* ---- Pads ---- */
const KEY_CODES = [
    'KeyZ',
    'KeyX',
    'KeyC',
    'KeyV',
    'KeyA',
    'KeyS',
    'KeyD',
    'KeyF',
    'KeyQ',
    'KeyW',
    'KeyE',
    'KeyR',
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
  ],
  held = new Map();
const ROW_NAMES = ['Chords', 'Chop', 'Chop', 'Sing'];
for (let r = 3; r >= 0; r--) {
  const z = document.createElement('div');
  z.className = 'rowlabel';
  z.textContent = ['chords', 'chops 1-4', 'chops 5-8', 'sing'][r];
  $('#pads').append(z);
  for (let c = 0; c < 4; c++) {
    const p = r * 4 + c,
      b = document.createElement('button');
    b.className = 'pad r' + r;
    b.dataset.p = p;
    b.setAttribute('aria-label', ROW_NAMES[r] + ' ' + (r == 2 ? c + 5 : c + 1));
    b.innerHTML = `<i>${r == 2 ? c + 5 : c + 1}</i><em>${KEY_CODES[p].slice(-1)}</em>`;
    $('#pads').append(b);
    b.onpointerdown = (e) => {
      e.preventDefault();
      try {
        b.setPointerCapture(e.pointerId);
      } catch {}
      padDown('m' + e.pointerId, p);
    };
    b.onpointerup = b.onpointercancel = (e) => padUp('m' + e.pointerId);
    b.onkeydown = (e) => {
      if ((e.key == 'Enter' || e.key == ' ') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        padDown('k' + p, p);
      }
    };
    b.onkeyup = (e) => {
      if (e.key == 'Enter' || e.key == ' ') padUp('k' + p);
    };
  }
}
navigator.keyboard
  ?.getLayoutMap?.()
  .then((m) =>
    KEY_CODES.forEach((t, p) => {
      const v = m.get(t);
      if (v) $(`[data-p="${p}"] em`).textContent = v.toUpperCase();
    }),
  )
  .catch(() => {});
function padDown(id, p) {
  if (loading) return;
  start();
  if (held.has(id)) return;
  if (p < 4) M.live = 1;
  const t = ctx.currentTime + 0.004,
    v = M.pad(p, t),
    h = { v, p };
  if (rec && playing) {
    const w = playhead(),
      s = Math.round(w),
      e = { s: s % 64, p, d: p < 4 ? 15.4 : 2, v: 1, mutedPass: s >= 64 ? pass + (i < 32 ? 0 : 1) : pass };
    if (s < w && s < i) (delete e.mutedPass, (e.mutedPass = pass));
    if (!passSaved) {
      undoStack.push([scene, JSON.stringify(sz[scene].ev)]);
      delete sz[scene].auto;
      if (undoStack.length > 30) undoStack.shift();
      passSaved = 1;
    }
    sz[scene].ev = sz[scene].ev.filter((q) => !(q.s == e.s && q.p >> 2 == p >> 2));
    sz[scene].ev.push(e);
    h.e = e;
    h.t = t;
    updateButtons();
  }
  held.set(id, h);
}
function padUp(id) {
  const h = held.get(id);
  if (!h) return;
  held.delete(id);
  h.v?.up(ctx.currentTime);
  if (h.p < 4 && ![...held.values()].some((q) => q.p < 4)) M.live = 0;
  if (h.e) h.e.d = Math.max(h.p < 4 ? 3 : 1, Math.min(h.p < 4 ? 32 : 16, (ctx.currentTime - h.t) / M.step()));
}
function blitz(p) {
  const b = $(`[data-p="${p}"]`);
  b.classList.add('lit');
  clearTimeout(b.z);
  b.z = setTimeout(() => b.classList.remove('lit'), 130);
  ripple(p);
}
addEventListener('keydown', (e) => {
  if ($('dialog[open]') || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  const p = KEY_CODES.indexOf(e.code);
  if (p >= 0) {
    e.preventDefault();
    padDown(e.code, p);
  } else if (e.code == 'Space' && !e.target.closest?.('button,input')) {
    e.preventDefault();
    $('#play').click();
  }
});
addEventListener('keyup', (e) => padUp(e.code));
addEventListener('blur', () => {
  [...held.keys()].forEach(padUp);
  $$('.holds button').forEach((b) => setEffect(b, 0));
});
/* ---- Knobs ---- */
const KNOBS = [
    ['cloud', 'Cloud', 'more sky'],
    ['screw', 'Screw', 'slower, deeper'],
    ['choir', 'Choir', 'it sings along'],
    ['chop', 'Chop', 'cuts it up'],
    ['pump', 'Pump', 'breathes'],
    ['dust', 'Dust', 'old tape'],
  ],
  REG = {};
KNOBS.forEach(([k, n, u]) => {
  const a = document.createElement('div');
  a.className = 'knob';
  a.innerHTML = `<div class="dial" role="slider" tabindex="0" aria-label="${n}" aria-valuemin="0" aria-valuemax="100"><i></i></div><b>${n}</b><span>${u}</span>`;
  $('#knobs').append(a);
  const d = a.firstChild,
    std = P[k];
  const z = (REG[k] = (v) => {
    P[k] = clamp(v);
    d.style.setProperty('--value', P[k]);
    d.setAttribute('aria-valuenow', Math.round(P[k] * 100));
    if (M) {
      M.P[k] = P[k];
      k == 'screw' ? tempo() : M.applyParams();
    }
    if (k == 'screw' && $('#blocks').children.length) refreshSong();
  });
  z(P[k]);
  let y0, v0;
  const axis = (e) => (e.pointerType == 'touch' ? -e.clientX : e.clientY - e.clientX);
  d.onpointerdown = (e) => {
    d.setPointerCapture(e.pointerId);
    y0 = axis(e);
    v0 = P[k];
    if (e.pointerType == 'touch') say(n + ' ' + Math.round(v0 * 100), 'Slide left or right.');
  };
  d.onpointermove = (e) => {
    if (y0 == null || (e.pointerType == 'touch' && Math.abs(y0 - axis(e)) < 5)) return;
    z(v0 + (y0 - axis(e)) / 170);
    say(n + ' ' + Math.round(P[k] * 100), u);
  };
  d.onpointerup = () => {
    y0 = null;
  };
  d.onpointercancel = (e) => {
    if (y0 != null && e.pointerType == 'touch') z(v0);
    y0 = null;
  };
  d.ondblclick = () => z(std);
  d.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      z(P[k] - Math.sign(e.deltaY) * 0.03);
    },
    { passive: false },
  );
  d.onkeydown = (e) => {
    const s = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05 }[e.key];
    if (s) {
      e.preventDefault();
      z(P[k] + s);
    }
  };
});
function setEffect(b, on) {
  if (!M) return;
  b.classList.toggle('on', !!on);
  M.fx[b.dataset.f] = on;
  M.applyParams();
}
$$('.holds button').forEach((b) => {
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId);
    if (!loading) {
      start();
      setEffect(b, 1);
    }
  };
  b.onpointerup = b.onpointercancel = () => setEffect(b, 0);
  b.onkeydown = (e) => {
    if ((e.key == ' ' || e.key == 'Enter') && !e.repeat && !loading) {
      e.preventDefault();
      start();
      setEffect(b, 1);
    }
  };
  b.onkeyup = () => setEffect(b, 0);
});
/* ---- Transport ---- */
function updateButtons() {
  $('#undo').disabled = !undoStack.length;
  $('#clear').disabled = !sz[scene].ev.length;
}
function play(on, softness = 0.15) {
  start();
  playing = on;
  M.on = on;
  M.applyParams();
  $('#play').textContent = on ? 'Stop' : 'Play';
  if (on) {
    i = 0;
    if (songMode) {
      pos = selected >= 0 ? selected : 0;
      scene = song[pos].s;
      refresh();
    }
    pass++;
    passSaved = 0;
    clock.length = 0;
    nextTime = ctx.currentTime + 0.06;
  } else {
    const t = ctx.currentTime;
    M.v.forEach((v) => v.halt(t, softness));
    M.block(t, null, 1);
    $$('.progress').forEach((l) => (l.style.width = 0));
    if (rec) {
      rec = 0;
      $('#rec').classList.remove('on');
    }
    if (queued != null) {
      scene = queued;
      queued = null;
      refresh();
    }
  }
}
$('#play').onclick = () => {
  if (!loading) {
    play(playing ? 0 : 1);
    say(
      playing ? 'Playing' : 'Stopped',
      playing ? 'Hit pads on top, turn knobs, hold an effect.' : 'Roll the dice for a new idea.',
    );
  }
};
$('#rec').onclick = () => {
  if (loading) return;
  if (songMode) setModus(0);
  rec = rec ? 0 : 1;
  $('#rec').classList.toggle('on', !!rec);
  if (rec) {
    if (!playing) play(1);
    say('Recording', 'Play the pads. Your timing gets tidied up, and every round adds a layer.');
  } else say('Got it', 'Undo removes the last layer.');
};
$('#undo').onclick = () => {
  if (undoStack.length) {
    const [a, e] = undoStack.pop();
    if (!songMode && !playing) scene = a;
    sz[a].ev = JSON.parse(e);
    passSaved = 0;
    refresh();
  }
};
$('#clear').onclick = () => {
  undoStack.push([scene, JSON.stringify(sz[scene].ev)]);
  delete sz[scene].auto;
  sz[scene].ev = [];
  updateButtons();
  say('Empty sky', 'Press Record pads and play something.');
};
function roll(seed, quietly, dest = scene) {
  const w = rollDice(seed, K?.isSinging);
  undoStack.push([dest, JSON.stringify(sz[dest].ev)]);
  Object.assign(sz[dest], { ev: w.ev, groove: w.groove, grid: toGrid(w.groove), auto: 0 });
  mood = w.mood;
  if (M) M.mood = mood;
  for (const k in w.P) k == 'busy' ? (P.busy = w.P.busy) : REG[k](w.P[k]);
  if (M) M.P.busy = P.busy;
  refresh();
  if (!quietly) say('Rolled a ' + (1 + (seed % 6)), 'Pure luck plus a few music rules. Keep what you like.');
}
$('#dice').onclick = () => {
  if (loading) return;
  roll((Math.random() * 1e9) | 0);
  if (!playing) play(1);
};
'ABCD'.split('').forEach((n, k) => {
  const b = document.createElement('button');
  b.textContent = n;
  b.onclick = () => {
    if (songMode) setModus(0);
    if (k == scene) {
      queued = null;
    } else if (playing) {
      queued = k;
      say('Scene ' + n + ' comes in after this round');
    } else {
      scene = k;
    }
    refresh();
    if (!sz[k].ev.length && !playing) say('Scene ' + n + ' is empty', 'Record something or roll the dice.');
  };
  $('#scenes').append(b);
});
Object.keys(GROOVES).forEach((g) => {
  const b = document.createElement('button');
  b.textContent = g;
  b.onclick = () => {
    sz[scene].groove = g;
    delete sz[scene].auto;
    sz[scene].grid = toGrid(g);
    refresh();
  };
  $('#grooves').append(b);
});
Object.keys(MOODS).forEach((g) => {
  const b = document.createElement('button');
  b.textContent = g;
  b.onclick = () => {
    mood = g;
    if (M) M.mood = g;
    refresh();
  };
  $('#moods').append(b);
});
$('#drumson').onclick = () => {
  P.drums = P.drums ? 0 : 1;
  if (M) {
    M.P.drums = P.drums;
    M.applyParams();
  }
  refresh();
};
$('#busy').oninput = (e) => {
  P.busy = +e.target.value;
  if (M) M.P.busy = P.busy;
};
$('#bass').oninput = (e) => {
  P.b808 = +e.target.value;
  if (M) {
    M.P.b808 = P.b808;
    M.applyParams();
  }
};
$('#protoggle').onclick = () => {
  const o = $('#proview').hidden;
  $('#proview').hidden = !o;
  $('#protoggle').classList.toggle('on', o);
  $('#protoggle').setAttribute('aria-expanded', o);
};
const DRUM_ROWS = [
    ['h', 'Hat'],
    ['o', 'Open'],
    ['s', 'Snare'],
    ['k', 'Kick'],
  ],
  stepCells = [];
DRUM_ROWS.forEach(([k, n]) => {
  const l = document.createElement('div');
  l.textContent = n;
  $('#stepgrid').append(l);
  for (let s = 0; s < 16; s++) {
    const b = document.createElement('button');
    if (s % 4 == 0) b.classList.add('v');
    b.setAttribute('aria-label', n + ' step ' + (s + 1));
    b.onclick = () => {
      const g = sz[scene].grid[k];
      delete sz[scene].auto;
      g[s] = (g[s] + 1) % (k == 'h' ? 3 : 2);
      refresh();
    };
    $('#stepgrid').append(b);
    stepCells.push([b, k, s]);
  }
});
function refresh() {
  $$('#scenes button').forEach((b, k) => {
    b.classList.toggle('on', k == scene);
    b.style.background = k != scene && sz[k].ev.length ? `var(--sz${k})` : '';
  });
  $$('#grooves button').forEach((b) => b.classList.toggle('on', b.textContent == sz[scene].groove));
  $$('#moods button').forEach((b) => b.classList.toggle('on', b.textContent == mood));
  $('#drumson').classList.toggle('on', !!P.drums);
  $$('#kits button').forEach((b) => b.classList.toggle('on', +b.dataset.k == P.kit));
  $('#drumson').textContent = P.drums ? 'Drums on' : 'Drums off';
  $('#busy').value = P.busy;
  $('#bass').value = P.b808;
  stepCells.forEach(([b, k, s]) => {
    const v = sz[scene].grid[k][s];
    b.classList.toggle('a1', v == 1);
    b.classList.toggle('a2', v == 2);
    b.setAttribute('aria-pressed', !!v);
  });
  updateButtons();
  updateSceneRow();
}
/* ---- Loading sounds ---- */
let source = null,
  qname = '',
  dragPos = null;
const wave = $('#wave');
function drawPicker() {
  const o = K && K.fullLength > 13.5;
  $('#picker').hidden = !o;
  if (!o) return;
  const w = wave.clientWidth,
    h = 46,
    d = Math.min(2, devicePixelRatio || 1),
    c = wave.getContext('2d');
  wave.width = w * d;
  wave.height = h * d;
  c.scale(d, d);
  const v = dragPos ?? K.startPos,
    a = (v / K.fullLength) * w,
    b = ((v + 12) / K.fullLength) * w;
  c.fillStyle = '#d6f7f4';
  c.beginPath();
  c.rect(a, 0, b - a, h);
  c.fill();
  for (let x = 0; x < w; x += 3) {
    const p = K.overview[((x / w) * 400) | 0] * h * 0.42;
    c.fillStyle = x >= a && x <= b ? '#d4259a' : '#8d89a6';
    c.fillRect(x, h / 2 - p, 2, Math.max(1, 2 * p));
  }
  wave.setAttribute('aria-valuenow', Math.round(v));
  wave.setAttribute('aria-valuetext', 'from second ' + Math.round(v));
}
const pickTime = (e) =>
  clamp(
    ((e.clientX - wave.getBoundingClientRect().left) / wave.clientWidth) * K.fullLength - 6,
    0,
    K.fullLength - 12,
  );
wave.onpointerdown = (e) => {
  if (loading) return;
  wave.setPointerCapture(e.pointerId);
  dragPos = pickTime(e);
  drawPicker();
};
wave.onpointermove = (e) => {
  if (dragPos != null) {
    dragPos = pickTime(e);
    drawPicker();
  }
};
wave.onpointerup = () => {
  if (dragPos != null) {
    const z = dragPos;
    loadSound(source, qname, z);
    dragPos = null;
  }
};
wave.onkeydown = (e) => {
  const s = { ArrowRight: 4, ArrowLeft: -4 }[e.key];
  if (s && !loading) {
    e.preventDefault();
    loadSound(source, qname, clamp(K.startPos + s, 0, K.fullLength - 12));
  }
};
addEventListener('resize', () => measure());
async function loadSound(buf, name, offset = null, fullBuffer = null, opt = {}) {
  loading = 1;
  if (playing) play(0);
  await new Promise((r) => setTimeout(r, 30));
  try {
    buf = await buf;
    const prev = K,
      N = await analyseSound(
        buf,
        (s) => say('Cloud machine is ' + s.replace(/^growing/, 'growing'), name),
        offset,
      );
    if (fullBuffer) N.full = (await fullBuffer).getChannelData(0);
    N.kit = kitFromSound(N, D);
    K = N;
    source = buf;
    qname = name;
    sourceId = opt.q ?? null;
    ownSound = null;
    markSource($(`[data-q="${sourceId}"]`));
    if (M) M.K = K;
    loading = 0;
    drawPicker();
    if (!opt.keep && (!prev || prev.isSinging != K.isSinging)) {
      roll(prev ? (Math.random() * 1e9) | 0 : SEED, 1);
    }
    say(
      name + ' is on the pads',
      K.isSinging
        ? 'That is singing. The notes between the notes stay untouched. Press Play.'
        : 'Press Play, or hit the pads. Everything fits together.',
    );
    return 1;
  } catch (e) {
    loading = !K;
    say(
      'Could not use that sound',
      e.message == 'silent' ? 'It seems to be silent. Try another one.' : 'Try a WAV, MP3 or M4A file.',
    );
  }
}
const loadBuiltIn = (q, keep = 0) =>
  loadSound(
    decodeAudio(b64(RAW[q])),
    $(`[data-q="${q}"]`).textContent,
    null,
    q == 'voice1916' ? decodeAudio(b64(RAW.record1916)) : null,
    { q, keep },
  );
$$('[data-q]').forEach(
  (b) =>
    (b.onclick = () => {
      if (!loading) loadBuiltIn(b.dataset.q);
    }),
);
const markSource = (b) => $$('[data-q]').forEach((q) => q.classList.toggle('on', q == b));
$('#load').onclick = () => $('#fileinput').click();
const openFile = async (f) => {
  if (f && /\.json$/i.test(f.name)) return openProject(f);
  if (f && !loading) {
    loadSound(f.arrayBuffer().then(decodeAudio), f.name.replace(/\.\w+$/, '').slice(0, 40));
  }
};
$('#fileinput').onchange = (e) => {
  openFile(e.target.files[0]);
  e.target.value = '';
};
addEventListener('dragover', (e) => {
  e.preventDefault();
  $('#screen').classList.add('dragging');
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('#screen').classList.remove('dragging');
});
addEventListener('drop', (e) => {
  e.preventDefault();
  if ($('dialog[open]')) return;
  $('#screen').classList.remove('dragging');
  openFile(e.dataTransfer.files[0]);
});
let mr;
const micLabel = (on) => {
  $('#mic b').textContent = on ? 'Stop and use it' : 'Record your voice';
  $('#mic small').textContent = on ? 'stops by itself after 6 seconds' : 'sing, hum or knock on the table';
  $('#mic').classList.toggle('on', !!on);
};
$('#mic').onclick = async () => {
  if (mr) {
    mr.stop();
    return;
  }
  if (loading) return;
  try {
    audioMode('play-and-record');
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (playing) play(0);
    const t = [];
    mr = new MediaRecorder(s);
    mr.ondataavailable = (e) => t.push(e.data);
    mr.onstop = () => {
      s.getTracks().forEach((q) => q.stop());
      audioMode('playback');
      mr = null;
      micLabel();
      loadSound(new Blob(t).arrayBuffer().then(decodeAudio), 'Your recording');
    };
    mr.start();
    micLabel(1);
    say('Say anything', 'Hum, talk, knock on the table. Stops after 6 seconds.');
    setTimeout(() => mr?.state == 'recording' && mr.stop(), 6000);
  } catch {
    mr = null;
    audioMode('playback');
    say('No microphone here', 'Allow the microphone in your browser, or load a sound.');
  }
};
$('#savesound').onclick = () =>
  runJob(async () => {
    shareSay(songMode ? 'Working on your song. This takes about half a minute.' : 'Working on it.');
    await new Promise((r) => setTimeout(r, 60));
    const b = songMode
        ? await renderSong(
            K,
            D,
            P,
            mood,
            song.map((b) => ({ sz: sz[b.s], noDrums: b.noDrums, underwater: b.underwater })),
          )
        : await renderLoop(K, D, P, sz[scene], mood, 2),
      n = 'wolke7-' + (songMode ? 'song' : 'ABCD'[scene]) + '.wav';
    deliver(
      new Blob([toWav(b)], { type: 'audio/wav' }),
      n,
      songMode ? 'The whole song, ' + formatTime(b.duration) + '.' : 'Two rounds of your beat.',
    );
  });
/* ---- Song: blocks of four bars ---- */
let songMode = 0,
  song = [],
  pos = 0,
  selected = -1;
const formatTime = (s) => ((s = Math.round(s)), ((s / 60) | 0) + ':' + String(s % 60).padStart(2, '0')),
  blockLen = () => (64 * 60) / BASE_TEMPO / (1 - 0.32 * P.screw) / 4;
function setModus(m) {
  if (songMode == m) return;
  if (playing) play(0);
  songMode = m;
  if (m) {
    queued = null;
    if (!song.length) buildSong(1);
  } else if (M) M.block(ctx.currentTime, null, 1);
  showMode();
  refreshSong();
  say(
    m ? 'Song mode' : 'Loop mode',
    m ? 'Every block is four bars. Click one to change it.' : 'One scene goes round and round.',
  );
}
const showMode = () => {
  $$('#mode button').forEach((b) => b.classList.toggle('on', +b.dataset.m == songMode));
  $('#songpanel').hidden = !songMode;
  updateSceneRow();
};
const updateSceneRow = () =>
  ($('#scenerow').hidden = !song.length && !scene && !sz.slice(1).some((s) => s.ev.length));
function buildSong(quiet) {
  if (loading) return;
  if (playing) play(0);
  if (!sz[0].ev.length) roll((Math.random() * 1e9) | 0, 1, 0);
  song = arrangeSong(sz, (Math.random() * 1e9) | 0, K?.isSinging);
  selected = -1;
  pos = 0;
  scene = song[0].s;
  refresh();
  refreshSong();
  if (!quiet)
    say('Your idea is a song now', 'Scene A stayed as it was. B, C and D grew out of it. Press Play.');
}
function refreshSong() {
  const f = $('#blocks'),
    prev = f.scrollLeft;
  f.textContent = '';
  song.forEach((b, k) => {
    const e = document.createElement('button');
    e.className =
      'block s' +
      b.s +
      (b.noDrums ? ' nodrums' : '') +
      (b.underwater ? ' under' : '') +
      (k == selected ? ' selected' : '');
    e.innerHTML = `${'ABCD'[b.s]}<small>${b.noDrums ? 'no drums' : ''}</small><i class="progress"></i>`;
    e.setAttribute(
      'aria-label',
      `Block ${k + 1}, scene ${'ABCD'[b.s]}${b.noDrums ? ', no drums' : ''}${b.underwater ? ', underwater' : ''}`,
    );
    e.setAttribute('aria-pressed', k == selected);
    e.onclick = () => {
      selected = selected == k ? -1 : k;
      refreshSong();
    };
    f.append(e);
  });
  f.scrollLeft = prev;
  $('#songlength').textContent = song.length + ' blocks, ' + formatTime(song.length * blockLen());
  $('#addblock').disabled = song.length >= 20;
  const l = $('#blockedit');
  l.textContent = '';
  const b = song[selected];
  if (!b) return;
  const K = (t, fn, on, off) => {
    const e = document.createElement('button');
    e.textContent = t;
    e.classList.toggle('on', !!on);
    e.disabled = !!off;
    e.onclick = () => {
      fn();
      if (playing && songMode && song[pos]) M.block(ctx.currentTime, song[pos], 1);
      refreshSong();
    };
    l.append(e);
    return e;
  };
  'ABCD'.split('').forEach((n, k) => K(n, () => (b.s = k), b.s == k));
  K('No drums', () => (b.noDrums = b.noDrums ? 0 : 1), b.noDrums);
  K('Underwater', () => (b.underwater = b.underwater ? 0 : 1), b.underwater);
  const swapBlock = (d) => () => {
    [song[selected], song[selected + d]] = [song[selected + d], song[selected]];
    selected += d;
  };
  K('←', swapBlock(-1), 0, !selected).setAttribute('aria-label', 'Move left');
  K('→', swapBlock(1), 0, selected == song.length - 1).setAttribute('aria-label', 'Move right');
  K(
    'Copy',
    () => {
      song.splice(selected + 1, 0, { ...b });
      selected++;
    },
    0,
    song.length >= 20,
  );
  K(
    'Remove',
    () => {
      song.splice(selected, 1);
      if (pos >= song.length) pos = Math.max(0, song.length - 1);
      selected = Math.min(selected, song.length - 1);
    },
    0,
    song.length < 2,
  );
}
$$('#mode button').forEach(
  (b) =>
    (b.onclick = () => {
      if (!loading) setModus(+b.dataset.m);
    }),
);
$('#build').onclick = () => buildSong();
$('#addblock').onclick = () => {
  song.push({ s: scene, noDrums: 0, underwater: 0 });
  selected = song.length - 1;
  refreshSong();
  $('#blocks').scrollLeft = 1e4;
};
$$('#kits button').forEach(
  (b) =>
    (b.onclick = () => {
      if (loading) return;
      P.kit = +b.dataset.k;
      start();
      M.P.kit = P.kit;
      const t = ctx.currentTime + 0.03;
      if (!P.drums) $('#drumson').click();
      if (playing) {
        /* Duck the music for a moment so you can hear the drums */
        const q = M.n.mus.gain;
        q.setTargetAtTime(0.12, t, 0.03);
        q.setTargetAtTime(1, t + 3.2, 0.25);
      } else M.probe(t);
      refresh();
      say(
        ['Dusty drums', 'Drums from this sound', 'Tape drums'][P.kit],
        [
          'A real drum kit, squeezed through an old sampler.',
          'Kick, snare and hats are cut out of ' + qname + '.',
          'The same kit, slower tape, more dirt.',
        ][P.kit],
      );
    }),
);
/* ---- Picture: pool, torus, dolphin (WebGL), logo and timeline ---- */
const reducedMotion = matchMedia('(prefers-reduced-motion:reduce)').matches,
  PAD_RGB_SWAG = ['255,227,106', '255,124,196', '179,155,255', '95,230,220'],
  da = new Float32Array(1024),
  sea = $('#sea'),
  timeline = $('#timeline'),
  g = timeline.getContext('2d'),
  ripples = Array.from({ length: 8 }, () => [0, 0, -1, 0]);
let level = 0,
  punch = 0,
  zt = 0,
  lt = performance.now(),
  wn = 0,
  resScale = Math.min(1.5, (devicePixelRatio || 1) * 0.75),
  lastScale = 0;
const gl = sea.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
let U = {},
  ready = 0;
const FS = `precision highp float;uniform vec2 R;uniform float dp,t,pg,cl,un,st;uniform vec4 rp[8];uniform sampler2D D;uniform vec3 Tz;
vec2 h2(vec2 p){p=mod(p,289.);p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));return fract(sin(p)*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i).x,h2(i+vec2(1,0)).x,f.x),mix(h2(i+vec2(0,1)).x,h2(i+1.).x,f.x),f.y);}
float cells(vec2 p,float t){vec2 i=floor(p),f=fract(p);float a=8.,b=8.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 q=vec2(x,y),o=h2(i+q);o=.5+.4*sin(t+6.283*o);float d=length(q+o-f);if(d<a){b=a;a=d;}else if(d<b)b=d;}return b-a;}
vec3 water(vec2 p,float hl){vec2 q=p/104.;q+=.34*vec2(sin(q.y*1.9+t*.31),cos(q.x*1.6-t*.27))+.12*vec2(sin(q.y*5.1-t*.5),cos(q.x*4.7+t*.4));float a=cells(q*vec2(.72,1.),t*.42),b=cells(q*vec2(1.25,1.6)+7.3,t*.55+2.);
 float thick=.025+.085*pow(vn(q*.9+3.),1.6),l=pow(1.-smoothstep(0.,thick*2.4,a),2.4),m=pow(1.-smoothstep(0.,.09,b),2.)*.30;float depth=vn(q*.45+t*.03);
 vec3 c=mix(vec3(.0,.15,.36),vec3(.01,.36,.64),depth*.85+.12*sin(p.y*.004));c+=vec3(.13,.55,.72)*m;c+=vec3(.36,.80,.86)*l*(.50+.55*vn(q*.6-4.)+.6*pg)+vec3(.05,.30,.42)*pow(1.-smoothstep(0.,.42,a),3.)*.55;
 float s=pow(1.-smoothstep(0.,thick*.8,a),3.)*smoothstep(.45,.85,vn(q*1.3-t*.05));c+=vec3(.6,.55,.25)*s;c.g+=.10*pow(1.-smoothstep(0.,thick*3.4,a),2.);return c+hl;}
void over(inout vec4 a,vec3 c,float k){k*=1.-a.a;a.rgb+=c*k;a.a+=k;}
void main(){vec2 p=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/dp;float hl=0.;for(int i=0;i<8;i++){vec4 r=rp[i];if(r.z<0.)continue;vec2 v=p-r.xy;float d=length(v)+.01,w=sin(d*.11-r.z*14.)*exp(-r.z*1.7)*exp(-pow((d-r.z*230.)/46.,2.));p+=v/d*w*13.;hl+=w*.16;}
 vec3 c=water(p,hl);
 float n=vn(p/vec2(210.,95.)+vec2(t*.05,0.))*.6+vn(p/vec2(90.,42.)-vec2(t*.07,3.))*.28+vn(p/vec2(38.,20.)+9.)*.12;c=mix(c,mix(vec3(1.,.66,.86),vec3(.80,.86,1.),vn(p/160.)),smoothstep(.70-.28*cl,1.02-.22*cl,n)*(.15+.75*cl));
 vec2 q=(p-Tz.xy)/Tz.z;q.y=-q.y;
 if(dot(q,q)<2.4){vec3 A=normalize(vec3(.55+.05*sin(t*.5),.60+.05*cos(t*.43),.55)),X=normalize(cross(A,vec3(0,1,0))),Y=cross(X,A);vec2 ri=normalize(A.xy);float s=dot(q,ri),nn=dot(q,vec2(-ri.y,ri.x)),hub=.07+.05*sin(t*.9)+.16*st;
  float zS=-dot(q,A.xy)/A.z,rS=length(vec3(q,zS)),zD=s*1.05+.12;vec2 uv=vec2(.42,.60)+(q-ri*hub)*vec2(1.,-1.)/1.86;vec4 de=vec4(0);if(all(greaterThan(uv,vec2(0)))&&all(lessThan(uv,vec2(1)))&&s>-.30*sqrt(max(0.,1.-pow(nn/.42,2.))))de=texture2D(D,uv);
  vec4 a=vec4(0);bool dd=false,sd=false;float z=1.25;vec3 li=normalize(vec3(.35,.75,.6));
  float b0=st*0.;for(int i=0;i<84;i++){vec3 w=vec3(q,z);vec3 l=vec3(dot(w,X),dot(w,Y),dot(w,A));float k=length(l.xy),e=length(vec2(k-.74,l.z))-.285,ae=abs(e);if(ae<.005){
    if(!dd&&z<zD){over(a,de.rgb/max(de.a,.01),de.a);dd=true;}
    if(!sd&&z<zS&&rS<.60){float g=fract(s*.9+.5);vec3 h=mix(vec3(.45,1.,.78),vec3(1.),smoothstep(.25,.5,g));h=mix(h,vec3(.55,.9,1.),smoothstep(.55,.9,g));over(a,h,1.);sd=true;}
    vec3 nl=vec3(l.xy/k*(k-.74),l.z)/.285,no=normalize(X*nl.x+Y*nl.y+A*nl.z);if(e<0.&&no.z>0.||z<0.&&no.z<0.)no=no;float sol=smoothstep(-.35,.35,q.x*.9-q.y*.35+.05);
    float u=atan(l.y,l.x)+t*.12,v=atan(l.z,k-.74);vec2 gi=abs(fract(vec2(u*5.73,v*2.55))-.5);float li2=max(smoothstep(.43,.49,gi.x),smoothstep(.41,.48,gi.y));
    float di=max(0.,dot(no,li)),sp=pow(max(0.,dot(reflect(-li,no),vec3(0,0,1))),22.);vec3 bl=mix(vec3(.03,.05,.40),vec3(.20,.36,.98),di)+sp*vec3(.8,.9,1.)+.12*pg;
    over(a,mix(mix(vec3(.10,.22,.66),vec3(.74,.84,1.),li2),bl,sol),mix(mix(.26,.80,li2)*(no.z>0.?1.:.6),1.,sol));if(a.a>.985)break;z-=.04;}else z-=max(ae*.96,.006);if(z<-1.25)break;}
  if(!dd)over(a,de.rgb/max(de.a,.01),de.a);if(!sd&&rS<.60)over(a,vec3(.7,1.,.93),1.);c=c*(1.-a.a)+a.rgb;}
 if(un>.01)c=mix(c,c*vec3(.25,.55,.85)+vec3(0.,.02,.08),un);
 float gr=h2(floor(p*1.2)+floor(t*14.)).x-.5;gl_FragColor=vec4(c+gr*.035,1.);}`;
if (gl) {
  const S = (a, s) => {
      const o = gl.createShader(a);
      gl.shaderSource(o, s);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o));
      return o;
    },
    pr = gl.createProgram();
  gl.attachShader(pr, S(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'));
  gl.attachShader(pr, S(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(pr);
  if (gl.getProgramParameter(pr, gl.LINK_STATUS)) {
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(pr, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['R', 'dp', 't', 'pg', 'cl', 'un', 'st', 'rp', 'D', 'Tz'])
      U[n] = gl.getUniformLocation(pr, n);
    const im = new Image();
    im.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      for (const [k, v] of [
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      ])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      ready = 1;
    };
    im.src = 'data:image/webp;base64,%%DOLPHIN%%';
  }
}
function drawLogo() {
  /* Letters with depth, like from a 3D program from 1996 */
  const c = $('#logo'),
    d = Math.min(2, devicePixelRatio || 1),
    w = c.clientWidth,
    h = c.clientHeight,
    x = c.getContext('2d');
  c.width = w * d;
  c.height = h * d;
  x.scale(d, d);
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  const word = (s, cx, cy, gr, win, sx, sy, ti, F, S) => {
    x.save();
    x.translate(cx, cy);
    x.transform(1, win, -0.12, 1, 0, 0);
    x.font = gr + 'px Dela';
    const br = x.measureText(s).width;
    for (let k = ti; k > 0; k--) {
      x.fillStyle = x.strokeStyle = '#5a2fb0';
      x.lineWidth = 2.4;
      if (k == ti) x.strokeText(s, k * sx, k * sy);
      const G = x.createLinearGradient(-br / 2, 0, br / 2, 0);
      S.forEach((f, i) => G.addColorStop(i / (S.length - 1), f));
      x.fillStyle = G;
      x.fillText(s, k * sx, k * sy);
    }
    x.strokeStyle = '#5a2fb0';
    x.lineWidth = 2.4;
    x.strokeText(s, 0, 0);
    const G = x.createLinearGradient(-br / 2, -gr / 2, br / 2, gr / 2);
    F.forEach((f, i) => G.addColorStop(i / (F.length - 1), f));
    x.fillStyle = G;
    x.fillText(s, 0, 0);
    x.restore();
  };
  const e = Math.min(w / 300, h / 172);
  x.translate(w / 2, h / 2);
  x.scale(e, e);
  word(
    '雲7',
    4,
    -34,
    86,
    0.05,
    0.8,
    0.75,
    20,
    ['#9fd4ff', '#e6a6f0', '#ffe15e'],
    ['#6f9dff', '#ff8fd0', '#ff6fae'],
  );
  word(
    'WOLKE',
    0,
    42,
    56,
    -0.05,
    0.8,
    0.8,
    15,
    ['#ffe98a', '#ff9fd6', '#a9c8ff'],
    ['#ff7cc4', '#b27bff', '#5fd8ff'],
  );
}
let brush;
function paintBrush(w, h, d) {
  /* The paper cup squiggle */
  const c = (brush = document.createElement('canvas'));
  c.width = w * d;
  c.height = h * d;
  const x = c.getContext('2d'),
    R = rnd(11);
  x.scale(d, d);
  const Y = [0.6, 0.3, 0.72, 0.36, 0.66, 0.28, 0.62],
    path = (u) => {
      const p = u * (Y.length - 1),
        k = Math.min(Y.length - 2, p | 0),
        q = p - k;
      return Y[k] + (Y[k + 1] - Y[k]) * q;
    };
  for (let k = 0; k < 230; k++) {
    const o = (R() - 0.5) * h * 0.62,
      a = R() * 0.12,
      b = 1 - R() * 0.12;
    x.strokeStyle = R() < 0.12 ? '#7ff5ea' : '#00c5bd';
    x.globalAlpha = 0.55 + 0.45 * R();
    x.lineWidth = 0.8 + R() * 1.8;
    x.beginPath();
    let on = 1;
    for (let u = a; u < b; u += 0.012) {
      if (R() < 0.035 + 0.1 * Math.abs(o / h)) on = !on;
      const X = u * w,
        Z = h * 0.3 + path(u) * h * 0.42 + o + (R() - 0.5) * 1.2;
      on ? x.lineTo(X, Z) : x.moveTo(X, Z);
    }
    x.stroke();
  }
  for (const [f, v] of [
    ['#e01fb4', 4],
    ['#4a1a96', 0],
  ])
    for (let k = 0; k < 11; k++) {
      x.strokeStyle = f;
      x.globalAlpha = 0.85;
      x.lineWidth = 1.2;
      x.beginPath();
      const o = (R() - 0.5) * 7 + v;
      for (let j = 0; j < Y.length * 2; j++) {
        const u = (j + 0.6) / (Y.length * 2),
          X = u * w + R() * 4,
          Z = h * (j % 2 ? 0.34 : 0.74) + o;
        j ? x.lineTo(X, Z) : x.moveTo(X, Z);
      }
      x.stroke();
    }
}
const measure = () => {
  brush = null;
  if (look == 'swag') drawLogo();
  drawPicker();
};
function ripple(p) {
  if (look == 'normal') {
    glows.push({ p, t: performance.now(), x: Math.random() });
    return;
  }
  const b = $(`[data-p="${p}"]`).getBoundingClientRect(),
    o = sea.getBoundingClientRect(),
    s = $('#screen').getBoundingClientRect();
  ripples[wn++ % 8] = [b.left - o.left + b.width / 2, b.top - o.top + b.height / 2, 0, p];
  ripples[wn++ % 8] = [
    s.left - o.left + s.width * (0.2 + 0.16 * (p % 4)),
    s.top - o.top + s.height * (0.25 + 0.14 * (p >> 2)),
    0,
    p,
  ];
}
let nextFrame = 0,
  avgFrame = 16;
function drawFrame() {
  requestAnimationFrame(drawFrame);
  if (document.hidden) return;
  const now = performance.now(),
    dt = Math.min(0.1, (now - lt) / 1e3);
  lt = now;
  avgFrame += (dt * 1e3 - avgFrame) * 0.05;
  if (!reducedMotion) zt += dt * (M ? 0.25 + 0.75 * M.r * 1.1 : 0.9);
  if (!film && now > 4000 && avgFrame > 30 && resScale > 0.4 && now - lastScale > 2500) {
    resScale *= 0.75;
    lastScale = now;
  }
  if (M) {
    (film?.analyser || M.n.analyser).getFloatTimeDomainData(da);
    let s = 0;
    for (let k = 0; k < 1024; k += 4) s += da[k] * da[k];
    const v = Math.sqrt(s / 256);
    punch = Math.max(punch * 0.92, Math.min(1, Math.max(0, v - level) * 4));
    level += (v - level) * 0.12;
  }
  ripples.forEach((r) => {
    if (r[2] >= 0) {
      r[2] += dt;
      if (r[2] > 2.6) r[2] = -1;
    }
  });
  if (gl && U.R && look == 'swag') {
    const W = film ? 720 : Math.round(sea.clientWidth * resScale),
      H = film ? 1280 : Math.round(sea.clientHeight * resScale);
    if (sea.width != W || sea.height != H) {
      sea.width = W;
      sea.height = H;
      gl.viewport(0, 0, W, H);
    }
    const s = $('#screen'),
      ey = s.offsetTop,
      eh = s.clientHeight,
      ew = s.clientWidth,
      sm = ew < 560,
      r = sm ? 84 : Math.min(eh * 0.345, ew * 0.155);
    gl.uniform2f(U.R, W, H);
    gl.uniform1f(U.dp, film ? 1 : resScale);
    gl.uniform1f(U.t, zt + 20);
    gl.uniform1f(U.pg, Math.min(1, level * 2.2));
    gl.uniform1f(U.st, reducedMotion ? 0 : punch);
    gl.uniform1f(U.cl, P.cloud);
    const depth = M?.fx.water || M?.underwater ? 1 : 0;
    drawFrame.u = (drawFrame.u || 0) + (depth - (drawFrame.u || 0)) * 0.12;
    gl.uniform1f(U.un, drawFrame.u);
    gl.uniform4fv(U.rp, ripples.flat());
    film
      ? gl.uniform3f(U.Tz, 352, 334, ready ? 104 : 0.001)
      : gl.uniform3f(
          U.Tz,
          s.offsetLeft + (sm ? ew * 0.7 : ew - r * 1.32),
          ey + (sm ? 180 : eh * 0.5),
          ready ? r : 0.001,
        );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  if (!reducedMotion)
    $('#helios').style.transform = `rotate(${(Math.sin(zt * 0.5) * 1.1 + punch * 2.2).toFixed(2)}deg)`;
  drawTimeline();
  if (film) drawClip();
}
let look = 'swag',
  glows = [];
const PAD_RGB_NORMAL = ['255,178,125', '233,166,184', '185,180,230', '159,196,224'],
  cloudRnd = rnd(5),
  clouds = Array.from({ length: 34 }, () => ({
    x: cloudRnd(),
    y: 0.2 + cloudRnd() * 0.75,
    r: 0.1 + cloudRnd() * 0.22,
    v: 0.3 + cloudRnd(),
    c: cloudRnd(),
  }));
function setLook(l) {
  look = l;
  $('#app').classList.toggle('normal', l == 'normal');
  $$('#look button').forEach((b) => {
    b.classList.toggle('on', b.dataset.l == l);
    b.setAttribute('aria-pressed', b.dataset.l == l);
  });
  try {
    localStorage.setItem('wolke7-look', l);
  } catch {}
  brush = null;
  timeline.width = 0;
  if (l == 'swag') drawLogo();
  drawPicker();
  refresh();
}
$$('#look button').forEach(
  (b) =>
    (b.onclick = () => {
      setLook(b.dataset.l);
      if (!loading)
        say(
          look == 'swag' ? 'Swag mode' : 'Normal mode',
          look == 'swag' ? 'Same machine, more dolphin.' : 'Same machine, less dolphin.',
        );
    }),
);
function drawClouds(g, w, h, padUp) {
  const now = performance.now();
  const H = g.createLinearGradient(0, 0, 0, h);
  H.addColorStop(0, '#191b26');
  H.addColorStop(0.62, '#3a3548');
  H.addColorStop(1, '#a5614c');
  g.fillStyle = H;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'screen';
  const density = 0.1 + P.cloud * 0.3;
  for (const c of clouds) {
    const x = (((c.x + zt * 0.006 * c.v) % 1.3) - 0.15) * w,
      r = c.r * w * (0.55 + P.cloud * 0.5) * (1 + level * 0.7),
      y = c.y * h,
      G = g.createRadialGradient(x, y, 0, x, y, r),
      f = c.y > 0.62 ? '236,170,146' : c.c > 0.5 ? '174,170,205' : '146,160,196';
    G.addColorStop(0, `rgba(${f},${density * (0.5 + c.c * 0.5)})`);
    G.addColorStop(1, `rgba(${f},0)`);
    g.fillStyle = G;
    g.save();
    g.translate(0, y * 0.55);
    g.scale(1, 0.45);
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
    g.restore();
  }
  for (let k = glows.length - 1; k >= 0; k--) {
    const b = glows[k],
      a = (now - b.t) / 1400;
    if (a > 1) {
      glows.splice(k, 1);
      continue;
    }
    const x = (0.08 + 0.84 * (((b.p % 4) + 0.5) / 4) * 0.9 + b.x * 0.06) * w,
      y = h * (0.34 + 0.12 * (3 - (b.p >> 2))) - a * 18,
      r = 30 + a * 95,
      G = g.createRadialGradient(x, y, 0, x, y, r);
    G.addColorStop(0, `rgba(${PAD_RGB_NORMAL[b.p >> 2]},${0.75 * (1 - a) ** 2})`);
    G.addColorStop(1, `rgba(${PAD_RGB_NORMAL[b.p >> 2]},0)`);
    g.fillStyle = G;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  g.globalCompositeOperation = 'source-over';
}
function drawSky() {
  const w = timeline.clientWidth,
    h = timeline.clientHeight,
    d = Math.min(2, devicePixelRatio || 1);
  if (!w) return;
  if (timeline.width != ((w * d) | 0)) {
    timeline.width = w * d;
    timeline.height = h * d;
  }
  g.setTransform(d, 0, 0, d, 0, 0);
  drawClouds(g, w, h);
  const x0 = 16,
    B = w - 32,
    yb = h - 15;
  for (let s = 0; s < 64; s++) {
    g.fillStyle = s % 16 == 0 ? '#ffffffcc' : s % 4 == 0 ? '#ffffff66' : '#ffffff2e';
    g.fillRect(x0 + (s / 64) * B, yb, 1, s % 16 == 0 ? 7 : 4);
  }
  for (const e of sz[scene].ev) {
    g.fillStyle = `rgb(${PAD_RGB_NORMAL[e.p >> 2]})`;
    const y = yb - 8 - (e.p >> 2) * 8;
    g.globalAlpha = 0.92;
    g.beginPath();
    g.roundRect(x0 + (e.s / 64) * B, y, Math.max(3, (Math.min(e.d, 64 - e.s) / 64) * B - 2), 4, 2);
    g.fill();
    g.globalAlpha = 1;
  }
  if (playing && ctx) {
    const p = playhead() % 64,
      x = x0 + (p / 64) * B;
    g.fillStyle = '#ff5a1f';
    g.fillRect(x - 1, yb - 38, 2, 45);
    if (!$('#proview').hidden) stepCells.forEach(([b, , s]) => b.classList.toggle('now', s == (p | 0) % 16));
  } else stepCells.forEach(([b]) => b.classList.remove('now'));
}
function drawTimeline() {
  if (look == 'normal') return drawSky();
  const w = timeline.clientWidth,
    h = timeline.clientHeight,
    d = Math.min(2, devicePixelRatio || 1);
  if (!w) return;
  if (timeline.width != ((w * d) | 0) || !brush) {
    timeline.width = w * d;
    timeline.height = h * d;
    paintBrush(w, h, d);
  }
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  const sm = w < 560,
    x0 = sm ? 10 : w * 0.25,
    B = w - x0 - (sm ? 10 : w * 0.03),
    yb = h - 14;
  g.drawImage(brush, 0, 0, w, h);
  g.fillStyle = '#15113ad8';
  g.fillRect(x0 - 7, yb - 40, B + 14, 50);
  for (let s = 0; s <= 64; s += 4) {
    g.fillStyle = s % 16 == 0 ? '#fff' : '#ffffff66';
    g.fillRect(x0 + (s / 64) * B, yb, 1, s % 16 == 0 ? 7 : 4);
  }
  for (const e of sz[scene].ev) {
    g.fillStyle = `rgb(${PAD_RGB_SWAG[e.p >> 2]})`;
    g.fillRect(
      x0 + (e.s / 64) * B,
      yb - 7 - (e.p >> 2) * 9,
      Math.max(3, (Math.min(e.d, 64 - e.s) / 64) * B - 2),
      6,
    );
  }
  if (playing && ctx) {
    const p = playhead() % 64;
    g.fillStyle = '#fff';
    g.fillRect(x0 + (p / 64) * B - 1, yb - 40, 2, 48);
    if (songMode && song[pos]) {
      const l = $('#blocks').children[pos]?.querySelector('.progress');
      if (l) l.style.width = (p / 64) * 100 + '%';
    }
    if (!$('#proview').hidden) stepCells.forEach(([b, , s]) => b.classList.toggle('now', s == (p | 0) % 16));
  } else stepCells.forEach(([b]) => b.classList.remove('now'));
}
/* ---- Save, open, share ---- */
let sourceId = 'voice1916',
  ownSound = null,
  lastSaved = '',
  foreign = 0;
const GROOVE_NAMES = Object.keys(GROOVES),
  MOOD_NAMES = Object.keys(MOODS),
  KNOB_KEYS = ['cloud', 'screw', 'choir', 'chop', 'pump', 'dust', 'busy', 'b808'];
const storage = {
  get: (k) => {
    try {
      return localStorage.getItem('w7-' + k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      v == null ? localStorage.removeItem('w7-' + k) : localStorage.setItem('w7-' + k, v);
      return 1;
    } catch {
      return 0;
    }
  },
};
const getState = () => ({
  v: 1,
  q: sourceId,
  n: qname,
  m: mood,
  p: KNOB_KEYS.map((k) => Math.round(P[k] * 100)),
  d: P.drums,
  k: P.kit,
  a: songMode ? 0 : scene,
  o: songMode,
  s: sz.map((s) => [
    GROOVE_NAMES.indexOf(s.groove),
    ['k', 's', 'h', 'o'].map((r) => s.grid[r].join('')).join(''),
    s.ev.map((e) => [e.s, e.p, Math.round(e.d * 10), Math.round((e.v ?? 1) * 100)]).flat(),
    s.auto ? 1 : 0,
  ]),
  l: song.map((b) => b.s + 4 * (b.noDrums ? 1 : 0) + 8 * (b.underwater ? 1 : 0)),
});
function parseState(o) {
  /* Links and files come from strangers: only accept numbers within fixed limits */
  if (!o || o.v !== 1 || !Array.isArray(o.s)) throw Error('format');
  const z = (v, a, b, d = a) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d),
    A = (v) => (Array.isArray(v) ? v : []),
    R = {
      q: ['voice1916', 'piano'].includes(o.q) ? o.q : null,
      n: String(o.n ?? '').slice(0, 40),
      m: MOOD_NAMES.includes(o.m) ? o.m : MOOD_NAMES[0],
      p: KNOB_KEYS.map((k, i) => z(A(o.p)[i], 0, 100, 50) / 100),
      d: o.d ? 1 : 0,
      k: z(o.k, 0, 2) | 0,
      a: z(o.a, 0, 3) | 0,
      o: o.o ? 1 : 0,
      l: A(o.l)
        .slice(0, 20)
        .map((b) => {
          b = z(b, 0, 15) | 0;
          return { s: b & 3, noDrums: (b >> 2) & 1, underwater: (b >> 3) & 1 };
        }),
    };
  R.s = [0, 1, 2, 3].map((i) => {
    const q = A(o.s[i]),
      gr = GROOVE_NAMES[z(q[0], 0, GROOVE_NAMES.length - 1, 1) | 0],
      t = String(q[1] ?? ''),
      grid = /^[012]{64}$/.test(t)
        ? Object.fromEntries(
            ['k', 's', 'h', 'o'].map((r, j) => [
              r,
              [...t.slice(j * 16, j * 16 + 16)].map((c) => (r == 'h' ? +c : Math.min(1, +c))),
            ]),
          )
        : toGrid(gr),
      e = A(q[2]).slice(0, 1600),
      ev = [];
    for (let j = 0; j + 3 < e.length; j += 4)
      ev.push({
        s: z(e[j], 0, 63) | 0,
        p: z(e[j + 1], 0, 15) | 0,
        d: z(e[j + 2], 5, 640, 20) / 10,
        v: z(e[j + 3], 10, 100, 100) / 100,
      });
    return { groove: gr, grid, ev, auto: q[3] ? 1 : 0 };
  });
  if (typeof o.t == 'string' && o.t.length < 5e6 && o.t.startsWith('UklGR')) R.t = o.t;
  return R;
}
function monoWav(x) {
  let p = 1;
  for (const v of x) p = Math.max(p, Math.abs(v));
  const n = x.length,
    o = new DataView(new ArrayBuffer(44 + n * 2)),
    W = (p, s) => [...s].forEach((c, i) => o.setUint8(p + i, c.charCodeAt(0)));
  W(0, 'RIFF');
  o.setUint32(4, 36 + n * 2, 1);
  W(8, 'WAVEfmt ');
  o.setUint32(16, 16, 1);
  o.setUint16(20, 1, 1);
  o.setUint16(22, 1, 1);
  o.setUint32(24, SR, 1);
  o.setUint32(28, SR * 2, 1);
  o.setUint16(32, 2, 1);
  o.setUint16(34, 16, 1);
  W(36, 'data');
  o.setUint32(40, n * 2, 1);
  for (let i = 0; i < n; i++) o.setInt16(44 + i * 2, (x[i] / p) * 32767, 1);
  return toBase64(new Uint8Array(o.buffer));
}
const toBase64 = (v) => {
  let s = '';
  for (let i = 0; i < v.length; i += 32768) s += String.fromCharCode(...v.subarray(i, i + 32768));
  return btoa(s);
};
async function openBeat(raw, how) {
  const o = parseState(raw);
  if (playing) play(0);
  queued = null;
  songMode = 0;
  selected = -1;
  if (o.t) {
    if (!(await loadSound(decodeAudio(b64(o.t)), o.n || 'Your sound', null, null, { keep: 1 }))) return;
  } else if (!K || sourceId != (o.q || 'voice1916') || how != 'link')
    if (!(await loadBuiltIn(o.q || 'voice1916', 1))) return;
  mood = o.m;
  if (M) M.mood = mood;
  KNOB_KEYS.forEach((k, i) => (REG[k] ? REG[k](o.p[i]) : (P[k] = o.p[i])));
  P.drums = o.d;
  P.kit = o.k;
  if (M) {
    Object.assign(M.P, P);
    M.applyParams();
  }
  o.s.forEach((s, i) => (sz[i] = s));
  song = o.l;
  scene = o.a;
  undoStack = [];
  passSaved = 0;
  pos = 0;
  if (o.o && song.length) {
    songMode = 1;
    scene = song[0].s;
  }
  showMode();
  refresh();
  refreshSong();
  return o;
}
async function packState(s) {
  const by = new TextEncoder().encode(s);
  let v = by,
    a = '0';
  if (window.CompressionStream) {
    v = new Uint8Array(
      await new Response(
        new Blob([by]).stream().pipeThrough(new CompressionStream('deflate-raw')),
      ).arrayBuffer(),
    );
    a = '1';
  }
  return a + toBase64(v).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function unpackState(t) {
  if (t.length > 12000 || !/^[01][\w-]+$/.test(t)) throw Error('format');
  const v = new Uint8Array(b64(t.slice(1).replace(/-/g, '+').replace(/_/g, '/')));
  if (t[0] == '0') return JSON.parse(new TextDecoder().decode(v));
  const r = new Blob([v]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let s = '',
    n = 0;
  const d = new TextDecoder();
  for (;;) {
    const q = await r.read();
    if (q.done) break;
    n += q.value.length;
    if (n > 2e5) throw Error('format');
    s += d.decode(q.value, { stream: true });
  }
  return JSON.parse(s);
}
const fromLink = () => (location.hash.startsWith('#b=') ? location.hash.slice(3) : null);
function downloadBlob(a, n) {
  const l = document.createElement('a');
  l.href = URL.createObjectURL(a);
  l.download = n;
  l.click();
  setTimeout(() => URL.revokeObjectURL(l.href), 6e4);
}
/* Fill these in once everything is online. Empty means: not published yet */
const SITE_URL = 'https://scheinsicher.github.io/wolke7/',
  COMMENTS_URL = '',
  REPO_URL = 'https://github.com/Scheinsicher/wolke7';
const shareSay = (t) => ($('#sharestatus').textContent = t);
/* Phones get the share menu, computers just save the file */
const report = (a, b) => window.ON_REPORT?.(a, b);
function deliver(b, n, text) {
  report('file', [n, b.size, b.type]);
  if (!b.size) throw Error('empty');
  if (!IS_TOUCH) {
    downloadBlob(b, n);
    return shareSay('Saved as ' + n + '. ' + text);
  }
  const f = new File([b], n, { type: b.type });
  let k = 0;
  try {
    k = !!navigator.canShare?.({ files: [f] });
  } catch {}
  if (b.type.startsWith('video/')) {
    const v = $('#clipvideo');
    v.poster = $('#clipcanvas').toDataURL('image/jpeg', 0.8);
    v.src = URL.createObjectURL(b);
    v.hidden = false;
    v.play().catch(() => {});
  }
  shareSay('Your file is ready. ' + text);
  const e = document.createElement('button');
  e.className = 'send';
  e.textContent = k ? 'Save or send it' : 'Save it';
  e.onclick = async () => {
    if (!k) return downloadBlob(b, n);
    try {
      await navigator.share({ files: [f] });
    } catch (x) {
      report('share', String(x));
      if (x?.name != 'AbortError') downloadBlob(b, n);
    }
  };
  $('#sharestatus').append(e);
}
const hideVideo = () => {
  const v = $('#clipvideo');
  if (v.src) {
    v.pause();
    URL.revokeObjectURL(v.src);
    v.removeAttribute('src');
    v.load();
  }
  v.hidden = true;
};
async function runJob(f) {
  if (loading || film) return;
  if (playing) play(0);
  const k = $$('#sharebox .ways button');
  k.forEach((b) => (b.disabled = true));
  hideVideo();
  try {
    await f();
  } catch (e) {
    report('ERROR', String(e) + ' ' + (e?.stack || '').slice(0, 300));
    if (e?.message != 'cancelled') shareSay('That did not work in this browser. Please try it in Chrome.');
  }
  k.forEach((b) => (b.disabled = false));
}
$$('dialog').forEach((d) => {
  d.querySelector('.close').onclick = () => d.close();
  d.onclick = (e) => {
    if (e.target == d) {
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    }
  };
});
$('#sharebox').onclose = () => {
  film?.cancel();
  hideVideo();
};
$('#share').onclick = () => {
  if (loading) return;
  [...held.keys()].forEach(padUp);
  $('#savesound small').textContent = songMode
    ? 'Your whole song as a WAV file, for any music program'
    : 'Your beat as a WAV file, for any music program';
  $('#copylink small').textContent = sourceId
    ? 'Whoever opens it can play your beat and change it'
    : 'Your own sound stays with you, so they hear your beat with the 1916 record';
  shareSay('');
  hideVideo();
  $('#sharebox').showModal();
};
$('#copylink').onclick = () =>
  runJob(async () => {
    const web = /^https?:$/.test(location.protocol),
      isFile = location.protocol == 'file:';
    if (!web && !isFile) return shareSay('Links need the real page.');
    const z = getState();
    if (!z.q) z.q = 'voice1916';
    delete z.n;
    const u = location.href.split('#')[0] + '#b=' + (await packState(JSON.stringify(z))),
      hint = isFile ? ' It only works on this computer, because the tool is not online yet.' : '';
    try {
      await navigator.clipboard.writeText(u);
      shareSay('Link copied.' + hint);
    } catch {
      shareSay('Copy this link.' + hint);
      const f = document.createElement('input');
      f.readOnly = true;
      f.value = u;
      f.className = 'linkbox';
      f.setAttribute('aria-label', 'Link');
      $('#sharestatus').append(f);
      f.select();
    }
  });
$('#saveproject').onclick = () =>
  runJob(async () => {
    const z = getState();
    if (!sourceId) z.t = ownSound ??= monoWav(K.full);
    downloadBlob(new Blob([JSON.stringify(z)], { type: 'application/json' }), 'my-beat.wolke7.json');
    shareSay('Project saved.' + (sourceId ? '' : ' Your sound is inside the file. Nothing was uploaded.'));
  });
/* ---- Video: one round, upright, with the pads in the picture ---- */
const clipPadRect = (p) => [72 + (p % 4) * 148, 452 + (3 - (p >> 2)) * 128, 132, 112];
$('#savevideo').onclick = () =>
  runJob(async () => {
    const mime = [
        'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm',
      ].find((a) => window.MediaRecorder?.isTypeSupported(a)),
      c = $('#clipcanvas');
    if (!mime || !c.captureStream) throw Error('unsupported');
    start();
    shareSay('Getting your beat ready.');
    const b = await renderLoop(K, D, P, sz[scene], mood, 1, 1.4);
    if (!$('#sharebox').open) return;
    const src = ctx.createBufferSource(),
      dest = ctx.createMediaStreamDestination(),
      analyser = ctx.createAnalyser();
    src.buffer = b;
    src.connect(dest);
    src.connect(analyser);
    analyser.connect(ctx.destination);
    const st = c.captureStream(30);
    st.addTrack(dest.stream.getAudioTracks()[0]);
    const rec = new MediaRecorder(st, { mimeType: mime, videoBitsPerSecond: 9e6, audioBitsPerSecond: 192e3 }),
      t = [];
    rec.ondataavailable = (e) => e.data.size && t.push(e.data);
    rec.onerror = (e) => report('ERROR', 'rec ' + (e.error || e.type));
    report('film', [
      mime,
      b.duration,
      ctx.state,
      st
        .getTracks()
        .map((q) => q.kind + q.readyState)
        .join(),
    ]);
    c.hidden = false;
    ripples.forEach((r) => (r[2] = -1));
    shareSay('Filming. Please stay on this tab.');
    let ready = 0;
    film = {
      analyser,
      L: blockLen() / 64,
      t0: ctx.currentTime + 0.45,
      dur: b.duration,
      until: -1,
      ev: sz[scene].ev,
      finish() {
        ready = 1;
        rec.stop();
      },
      cancel() {
        if (rec.state != 'inactive') rec.stop();
      },
    };
    await new Promise((r) => {
      rec.onstop = r;
      rec.start(500);
      src.start(film.t0);
    });
    try {
      src.stop();
    } catch {}
    analyser.disconnect();
    st.getTracks().forEach((q) => q.stop());
    film = null;
    c.hidden = true;
    ripples.forEach((r) => (r[2] = -1));
    if (!ready) throw Error('cancelled');
    const n = 'wolke7-beat.' + (mime.startsWith('video/mp4') ? 'mp4' : 'webm');
    deliver(new Blob(t, { type: mime.split(';')[0] }), n, 'Post it anywhere you like.');
  });
function drawClip() {
  const x = $('#clipcanvas').getContext('2d'),
    t = ctx.currentTime - film.t0 - 0.03,
    k = t / film.L,
    sw = look == 'swag',
    F = sw ? PAD_RGB_SWAG : PAD_RGB_NORMAL;
  if (sw && gl) x.drawImage(sea, 0, 0, 720, 1280);
  else drawClouds(x, 720, 1280, 1);
  for (const e of film.ev)
    if (e.s > film.until && e.s <= k) {
      const [a, b, w, h] = clipPadRect(e.p);
      if (sw) ripples[wn++ % 8] = [a + w / 2, b + h / 2, 0, e.p];
      else glows.push({ p: e.p, t: performance.now(), x: Math.random() });
    }
  film.until = Math.max(film.until, k);
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  if (sw) {
    const l = $('#logo');
    x.save();
    x.translate(360, 112);
    x.rotate(-0.05);
    const w = 320,
      h = (w * l.height) / l.width;
    x.drawImage(l, -w / 2, -h / 2, w, h);
    x.restore();
  } else {
    x.font = '850 92px Fig';
    x.letterSpacing = '-3px';
    const a = x.measureText('Wolke ').width,
      b = x.measureText('7').width;
    x.textAlign = 'left';
    x.fillStyle = '#f3efe9';
    x.fillText('Wolke ', 360 - (a + b) / 2, 250);
    x.fillStyle = '#ff5a1f';
    x.fillText('7', 360 - (a + b) / 2 + a, 250);
    x.letterSpacing = '0px';
    x.textAlign = 'center';
  }
  for (let p = 0; p < 16; p++) {
    const [a, b, w, h] = clipPadRect(p),
      q = film.ev
        .filter((e) => e.p == p && k >= e.s && k < e.s + Math.max(2.5, Math.min(e.d, 7)))
        .map((e) => 1 - (k - e.s) / Math.max(2.5, Math.min(e.d, 7))),
      v = Math.max(0, ...q),
      r = sw ? 0 : 20,
      y = b + (v > 0 ? 5 : 0),
      f = `rgb(${F[p >> 2]})`;
    x.save();
    if (v > 0) {
      x.shadowColor = f;
      x.shadowBlur = 60 * v;
    }
    x.beginPath();
    x.roundRect(a, y, w, h, r);
    x.fillStyle = sw ? f : '#e6e3e0';
    x.fill();
    x.restore();
    if (v > 0) {
      x.globalAlpha = v;
      x.fillStyle = sw ? '#fff' : f;
      x.beginPath();
      x.roundRect(a, y, w, h, r);
      x.fill();
      x.globalAlpha = 1;
    }
    if (sw) {
      x.strokeStyle = '#3b2a86';
      x.lineWidth = 4;
      x.strokeRect(a, y, w, h);
    } else {
      x.fillStyle = f;
      x.beginPath();
      x.roundRect(a + w - 46, y + h - 24, 30, 8, 4);
      x.fill();
    }
  }
  const x0 = 72,
    B = 576,
    yb = 1046;
  x.fillStyle = sw ? '#15113ad8' : '#191b2699';
  x.beginPath();
  x.roundRect(x0 - 14, yb - 66, B + 28, 82, sw ? 0 : 14);
  x.fill();
  for (const e of film.ev) {
    x.fillStyle = `rgb(${F[e.p >> 2]})`;
    x.fillRect(
      x0 + (e.s / 64) * B,
      yb - 12 - (e.p >> 2) * 14,
      Math.max(4, (Math.min(e.d, 64 - e.s) / 64) * B - 3),
      8,
    );
  }
  x.fillStyle = sw ? '#fff' : '#ff5a1f';
  x.fillRect(x0 + Math.min(1, Math.max(0, k / 64)) * B - 2, yb - 64, 4, 78);
  x.fillStyle = '#fff';
  x.font = '600 27px ' + (sw ? 'Tahoma,Geneva,sans-serif' : 'Fig');
  x.shadowColor = '#04184a';
  x.shadowBlur = 10;
  x.fillText(SITE_URL.replace(/^https?:\/\//, '').replace(/\/$/, '') || 'one sound, one track', 360, 1112);
  x.shadowBlur = 0;
  if (t > film.dur - 0.1) film.finish();
}
/* ---- Feedback: nothing is sent from here, people post it themselves ---- */
{
  const w = $('#feedbackways'),
    fs = (t) => ($('#feedbackstatus').textContent = t),
    txt = () => $('#feedbacktext').value.trim(),
    addButton = (n, f) => {
      const b = document.createElement('button');
      b.textContent = n;
      b.onclick = () => {
        if (!txt()) {
          fs('Write something first. One sentence is enough.');
          $('#feedbacktext').focus();
          return;
        }
        f();
      };
      w.append(b);
    },
    copyText = () => navigator.clipboard.writeText(txt());
  if (COMMENTS_URL)
    addButton('Copy and open YouTube comments', async () => {
      try {
        await copyText();
        fs('Copied. Paste it into the comments.');
      } catch {
        fs('Please copy the text yourself.');
      }
      open(COMMENTS_URL, '_blank', 'noopener');
    });
  if (REPO_URL)
    addButton('Post it on GitHub', () =>
      open(
        REPO_URL +
          '/issues/new?title=' +
          encodeURIComponent(txt().split('\n')[0].slice(0, 80)) +
          '&body=' +
          encodeURIComponent(txt()),
        '_blank',
        'noopener',
      ),
    );
  if (!COMMENTS_URL && !REPO_URL)
    addButton('Copy text', async () => {
      try {
        await copyText();
        fs('Copied.');
      } catch {
        $('#feedbacktext').select();
        fs('Please copy the marked text.');
      }
    });
  $('#feedbacktext').oninput = () => fs('Nothing is sent from here. You post it yourself.');
  $('#feedback').onclick = () => {
    fs('Nothing is sent from here. You post it yourself.');
    $('#feedbackbox').showModal();
  };
}
async function openProject(f) {
  if (!f || loading) return;
  try {
    if (f.size > 6e6) throw 0;
    const o = JSON.parse(await f.text());
    parseState(o);
    setAside();
    if (await openBeat(o, 'file')) {
      saveLocal();
      say('Your project is open', 'Press Play and keep building.');
    }
  } catch {
    say('That is not a Wolke 7 project', 'Look for a file that ends in .wolke7.json.');
  }
}
/* Remember automatically: the current beat and the one before */
function saveLocal() {
  const z = getState();
  lastSaved = JSON.stringify(z);
  if (!sourceId) ownSound ??= monoWav(K.full);
  if (!storage.set('sound', sourceId ? null : ownSound)) z.q = 'voice1916';
  storage.set('beat', JSON.stringify(z));
  foreign = 0;
  updateBackButton();
}
function setAside() {
  const b = storage.get('beat');
  if (b) {
    storage.set('previous-sound', storage.get('sound'));
    storage.set('previous', b);
  }
  updateBackButton();
}
const updateBackButton = () => ($('#back').hidden = !storage.get('previous'));
const readBeat = (k) => {
  try {
    const o = JSON.parse(storage.get(k == 'beat' ? 'beat' : 'previous'));
    if (!o) return null;
    if (!o.q) o.t = storage.get(k == 'beat' ? 'sound' : 'previous-sound');
    if (!o.q && !o.t) o.q = 'voice1916';
    parseState(o);
    return o;
  } catch {
    return null;
  }
};
setInterval(() => {
  if (loading || rec || !lastSaved) return;
  const s = JSON.stringify(getState());
  if (s == lastSaved) return;
  if (foreign) {
    setAside();
    if (fromLink()) history.replaceState(null, '', location.href.split('#')[0]);
  }
  saveLocal();
}, 1500);
$('#newbeat').onclick = () => {
  if (loading) return;
  if (playing) play(0);
  saveLocal();
  setAside();
  songMode = 0;
  song = [];
  selected = -1;
  scene = 0;
  for (let k = 0; k < 4; k++) sz[k] = emptyScene();
  undoStack = [];
  roll((Math.random() * 1e9) | 0, 1);
  undoStack = [];
  showMode();
  refresh();
  refreshSong();
  saveLocal();
  say('New beat', 'Your last one is safe behind Back to last beat.');
};
$('#back').onclick = async () => {
  if (loading) return;
  const o = readBeat('previous');
  if (!o) return;
  saveLocal();
  const b = storage.get('beat'),
    t = storage.get('sound');
  if (await openBeat(o, 'previous')) {
    storage.set('previous', b);
    storage.set('previous-sound', t);
    saveLocal();
    say('Your last beat is back', 'Press it again to switch.');
  }
};
addEventListener('hashchange', async () => {
  const l = fromLink();
  if (!l || loading) return;
  try {
    const o = await unpackState(l);
    parseState(o);
    await openBeat(o, 'link');
    lastSaved = JSON.stringify(getState());
    foreign = 1;
    say('Someone sent you a beat', 'Press Play. Change whatever you like.');
  } catch {
    say('This link is broken', 'Ask for a new one.');
  }
});
async function init() {
  const l = fromLink();
  updateBackButton();
  if (l)
    try {
      const o = await unpackState(l);
      await openBeat(o, 'start');
      lastSaved = JSON.stringify(getState());
      foreign = 1;
      return say('Someone sent you a beat', 'Press Play. Change whatever you like.');
    } catch {}
  const b = readBeat('beat');
  if (b && (await openBeat(b, 'start').catch(() => 0))) {
    lastSaved = JSON.stringify(getState());
    return say('Welcome back', 'Your last beat is still here. Press Play.');
  }
  mood = 'Homesick';
  Object.entries({ cloud: 0.55, screw: 0.25, choir: 0.3, chop: 0, pump: 0.5, dust: 0 }).forEach(([k, v]) =>
    REG[k](v),
  );
  P.busy = 0.5;
  await loadBuiltIn('voice1916');
  mood = 'Homesick';
  Object.assign(sz[0], { groove: 'Cloud', grid: toGrid('Cloud') });
  if (M) M.mood = mood;
  undoStack = [];
  refresh();
  lastSaved = JSON.stringify(getState());
  if (l) say('This link is broken', 'Here is a fresh beat instead.');
}
/* ---- Go ---- */
try {
  look = localStorage.getItem('wolke7-look') || 'swag';
} catch {}
setLook(look);
document.fonts.load('40px Dela', 'WOLKE7雲').finally(drawLogo);
drawFrame();
setTimeout(async () => {
  D = makeDrums();
  for (const k of ['dusty', 'tape']) D.kits[k] = cutKit(await decodeAudio(b64(RAW[k])));
  refresh();
  await init();
}, 60);
