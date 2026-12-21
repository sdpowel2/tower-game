// Procedural sound for Tower stack: every note and noise is synthesised with Web Audio,
// so there are no sound files. createAudio() returns the music engine, the sound effects
// and the mute toggles (remembered between visits).

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mtof = m => 440 * 2 ** ((m - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);

// Four-bar progressions: four chord tones, then the bass root.
const DAY = [[53, 57, 60, 64, 41], [52, 55, 59, 62, 40], [50, 53, 57, 60, 38], [48, 52, 55, 59, 36]];   // Fmaj7 Em7 Dm7 Cmaj7
const NIGHT = [[50, 53, 57, 60, 38], [46, 50, 53, 57, 34], [53, 57, 60, 64, 41], [45, 48, 52, 55, 33]]; // Dm7 Bbmaj7 Fmaj7 Am7
const PENTA = [0, 2, 4, 7, 9];
const MUSIC_VOL = 0.42;

export function createAudio() {
  const load = (k, d) => { try { const v = localStorage.getItem('towerstack.' + k); return v == null ? d : v === '1'; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem('towerstack.' + k, v ? '1' : '0'); } catch {} };
  const prefs = { music: load('music', true), sfx: load('sfx', true) };

  let ctx = null, master, ir, noiseBuf, brownBuf, music, fx, amb, city, wind;
  const st = { level: 0, play: false, slow: false, balance: false, night: 0, over: false };
  let step = 0, bar = 0, nextT = 0, timer = null, prog = DAY, honkT = 6;

  // ---------- graph ----------
  function makeBuffer(sec, fill) {
    const n = ctx.sampleRate * sec, b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) fill(b.getChannelData(c), n);
    return b;
  }
  function bus(on, vol, wet) {
    const input = ctx.createGain(), filter = ctx.createBiquadFilter(), out = ctx.createGain();
    const verb = ctx.createConvolver(), w = ctx.createGain();
    input.gain.value = vol;
    filter.type = 'lowpass'; filter.frequency.value = 18000;
    verb.buffer = ir; w.gain.value = wet;
    input.connect(filter); verb.connect(w).connect(filter);
    filter.connect(out); out.gain.value = on ? 1 : 0; out.connect(master);
    return { input, filter, out, verb };
  }
  function build() {
    master = ctx.createGain(); master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    ir = makeBuffer(2.6, (d, n) => { for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; });
    noiseBuf = makeBuffer(2, (d, n) => { for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; });
    brownBuf = makeBuffer(4, (d, n) => {
      let last = 0;
      for (let i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    });
    music = bus(prefs.music, MUSIC_VOL, 0.35);
    fx = bus(prefs.sfx, 1, 0.22);
    amb = ctx.createGain(); amb.connect(fx.input);
    city = loopNoise(brownBuf, 'lowpass', 420, 0.7);
    wind = loopNoise(noiseBuf, 'bandpass', 650, 0.8);
    const lfo = ctx.createOscillator(), depth = ctx.createGain();     // gusts
    lfo.frequency.value = 0.13; depth.gain.value = 260;
    lfo.connect(depth).connect(wind.fl.frequency); lfo.start();
  }
  function loopNoise(buf, type, f, q) {
    const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = buf; s.loop = true;
    fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    g.gain.value = 0;
    s.connect(fl).connect(g).connect(amb); s.start();
    return { g, fl };
  }

  // ---------- voices ----------
  const now = () => ctx.currentTime;
  function env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function osc({ type = 'sine', f, f2, t = now(), a = 0.005, d = 0.2, vol = 0.2, to = fx, wet = 0, detune = 0, cut }) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    env(g, t, a, vol, d);
    let n = o;
    if (cut) { const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cut; o.connect(fl); n = fl; }
    n.connect(g); g.connect(to.input);
    if (wet) { const s = ctx.createGain(); s.gain.value = wet; g.connect(s).connect(to.verb); }
    o.start(t); o.stop(t + a + d + 0.05);
  }
  function noise({ t = now(), a = 0.004, d = 0.15, vol = 0.2, type = 'bandpass', f = 1000, f2, q = 1, to = fx, wet = 0 }) {
    const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; s.loop = true;
    fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    env(g, t, a, vol, d);
    s.connect(fl).connect(g).connect(to.input);
    if (wet) { const w = ctx.createGain(); w.gain.value = wet; g.connect(w).connect(to.verb); }
    s.start(t, Math.random()); s.stop(t + a + d + 0.05);
  }
  const bell = (m, t, vol = 0.12, d = 0.7) => {
    osc({ f: mtof(m), t, d, vol, wet: 0.5 });
    osc({ f: mtof(m) * 2.01, t, d: d * 0.5, vol: vol * 0.35, wet: 0.5 });
  };

  // ---------- music ----------
  const stepDur = () => 60 / ((88 + Math.min(st.level, 60) * 0.4) * (st.slow ? 0.72 : 1)) / 4;
  function startMusic() {
    if (timer) return;
    nextT = ctx.currentTime + 0.1;
    timer = setInterval(tick, 25);
  }
  function tick() {
    if (ctx.state !== 'running') return;
    if (nextT < ctx.currentTime - 0.05) nextT = ctx.currentTime + 0.02;   // after a pause, don't catch up
    while (nextT < ctx.currentTime + 0.12) {
      if (prefs.music) playStep(step, nextT);
      nextT += stepDur();
      step = (step + 1) % 16;
      if (!step) bar++;
    }
  }
  function playStep(s, t) {
    const L = st.level, play = st.play, d = stepDur(), to = music;
    if (s === 0) prog = st.night > 0.5 ? NIGHT : DAY;
    const ch = prog[bar % 4], root = ch[4];

    if (s === 0) for (const m of ch.slice(0, 4)) for (const dt of [-7, 7])     // warm pad
      osc({ type: 'sawtooth', f: mtof(m), t, a: 0.5, d: d * 16, vol: 0.022, detune: dt, cut: st.night > 0.5 ? 650 : 900, to, wet: 0.4 });

    const bassAt = { 0: 0, 6: 0, 10: 7, 14: 12 };                              // bass line
    if (s in bassAt && (s !== 14 || L >= 15))
      osc({ type: 'triangle', f: mtof(root + bassAt[s]), t, d: d * 3, vol: 0.2, cut: 600, to });

    const arpEvery = L >= 10 ? 2 : 4;                                           // plucked arpeggio
    if (s % arpEvery === 0 && (play ? L >= 1 : true)) {
      const m = ch[[0, 1, 2, 3, 2, 1, 0, 1][(s / 2 | 0) % 8]] + 12;
      osc({ type: 'triangle', f: mtof(m), t, d: 0.35, vol: 0.06, to, wet: 0.45 });
      osc({ f: mtof(m + 12), t, d: 0.15, vol: 0.02, to, wet: 0.45 });
    }
    if (play && L >= 20 && s % 2 === 1 && Math.random() < 0.22)                 // little melody up high
      osc({ type: 'square', f: mtof(ch[0] + 24 + PENTA[Math.random() * 5 | 0]), t, d: 0.25, vol: 0.025, cut: 2200, to, wet: 0.5 });
    if (st.balance) bell(ch[s % 4] + 24, t, 0.03, 0.4);                         // golden shimmer

    if (!play) return;
    if (s === 0 || s === 8 || (L >= 20 && s === 11))                            // kick
      osc({ f: 130, f2: 42, t, a: 0.002, d: 0.24, vol: 0.55, to });
    if (L >= 5 && (s === 4 || s === 12)) {                                      // snare
      noise({ t, d: 0.13, vol: 0.16, f: 1800, q: 0.8, to, wet: 0.2 });
      osc({ type: 'triangle', f: 190, t, d: 0.07, vol: 0.06, to });
    }
    if (L >= 10 && (L >= 30 || s % 2 === 0))                                    // hats
      noise({ t, d: s % 8 === 6 ? 0.12 : 0.035, vol: 0.045, type: 'highpass', f: 7000, to });
  }

  // ---------- ambience ----------
  function honk() {
    const t = now(), f = rand(330, 420);
    for (const [dt, ff] of [[0, f], [0.18, f * 0.84]])
      osc({ type: 'square', f: ff, t: t + dt, a: 0.01, d: 0.14, vol: 0.018, cut: 1400 });
  }

  // ---------- sound effects ----------
  const on = () => ctx && prefs.sfx && ctx.state !== 'closed';
  const sfx = {
    click() { if (on()) osc({ type: 'triangle', f: 900, f2: 1300, d: 0.06, vol: 0.08 }); },
    start() {
      if (!on()) return;
      noise({ a: 0.25, d: 0.25, vol: 0.12, f: 300, f2: 3000, q: 1.2, wet: 0.3 });
      [60, 64, 67, 72].forEach((m, i) => bell(m + 12, now() + 0.12 + i * 0.07, 0.08, 0.5));
    },
    place(level) {                                   // clean landing: a woody thock
      if (!on()) return;
      osc({ f: 220 + Math.min(level, 40) * 3, f2: 90, d: 0.12, vol: 0.32 });
      noise({ d: 0.05, vol: 0.12, f: 900, q: 1.5 });
    },
    slice(level) {                                   // thock plus a saw-like shhk for the cut
      this.place(level);
      if (!on()) return;
      noise({ d: 0.14, vol: 0.16, type: 'highpass', f: 2600, f2: 5000 });
      osc({ type: 'sawtooth', f: 520, f2: 300, d: 0.1, vol: 0.04, cut: 2500 });
    },
    perfect(combo) {                                 // bright bell climbing the scale with the streak
      if (!on()) return;
      const i = Math.min(combo - 1, 14), m = 72 + PENTA[i % 5] + 12 * Math.floor(i / 5);
      this.place(20);
      bell(m, now(), 0.16, 0.8);
      bell(m + 7, now() + 0.06, 0.07, 0.6);
    },
    bonus(kind) {
      if (!on()) return;
      const t = now() + 0.12;
      if (kind === 'wide') [0, 4, 7, 12].forEach((d, i) =>
        osc({ type: 'sawtooth', f: mtof(67 + d), t: t + i * 0.06, d: 0.2, vol: 0.06, cut: 2400, wet: 0.3 }));
      if (kind === 'slow') {
        osc({ f: 700, f2: 140, t, a: 0.02, d: 0.8, vol: 0.18, wet: 0.5 });
        noise({ t, a: 0.05, d: 0.9, vol: 0.1, type: 'lowpass', f: 3000, f2: 200, wet: 0.5 });
      }
      if (kind === 'balance') {
        [0, 4, 7, 11, 12, 16, 19, 24].forEach((d, i) => bell(72 + d, t + i * 0.055, 0.09, 0.9));
        noise({ t, a: 0.3, d: 1.2, vol: 0.05, type: 'highpass', f: 6000, wet: 0.6 });
      }
    },
    slowEnd() { if (on()) osc({ f: 160, f2: 640, a: 0.02, d: 0.5, vol: 0.12, wet: 0.4 }); },
    balance(left) {                                  // each free floor: a soft golden chord
      if (!on()) return;
      this.place(20);
      const m = 76 + PENTA[(5 - left) % 5];
      bell(m, now(), 0.12, 0.9); bell(m + 4, now() + 0.03, 0.06, 0.9);
    },
    fall() { if (on()) noise({ a: 0.05, d: 0.55, vol: 0.07, f: 1400, f2: 250, q: 2 }); },
    land(vol = 1) {
      if (!on() || vol < 0.05) return;
      osc({ f: 95, f2: 38, d: 0.22, vol: 0.35 * vol });
      noise({ d: 0.18, vol: 0.12 * vol, type: 'lowpass', f: 500 });
    },
    gameOver() {
      if (!on()) return;
      const t = now();
      [67, 63, 60, 55].forEach((m, i) => osc({ type: 'triangle', f: mtof(m), t: t + i * 0.16, d: 0.4, vol: 0.12, wet: 0.4 }));
      osc({ f: 70, f2: 35, t, d: 1, vol: 0.25 });
    },
    newBest() {
      if (!on()) return;
      const t = now() + 0.8;
      [60, 64, 67, 72, 76, 79, 84].forEach((m, i) => bell(m, t + i * 0.07, 0.09, 0.7));
    },
    special(kind) {                                  // a new special slab slides in
      if (!on()) return;
      const t = now();
      if (kind === 'glass') [88, 91, 95].forEach((m, i) => bell(m, t + i * 0.05, 0.05, 0.4));
      else { osc({ type: 'sawtooth', f: 98, t, a: 0.03, d: 0.35, vol: 0.09, cut: 500 }); osc({ type: 'sawtooth', f: 73, t: t + 0.18, a: 0.03, d: 0.45, vol: 0.09, cut: 500 }); }
    },
    smash() {                                        // glass shatter: a spray of pings over a noise crash
      if (!on()) return;
      const t = now();
      noise({ t, d: 0.5, vol: 0.22, type: 'highpass', f: 3000, wet: 0.3 });
      for (let i = 0; i < 14; i++) osc({ f: rand(2500, 7000), t: t + rand(0, 0.35), d: rand(0.05, 0.25), vol: 0.035, wet: 0.4 });
    },
    heavy() {                                        // deep boom and a metal clank
      if (!on()) return;
      osc({ f: 75, f2: 30, d: 0.6, vol: 0.6 });
      noise({ d: 0.35, vol: 0.2, type: 'lowpass', f: 400 });
      osc({ type: 'square', f: 180, d: 0.18, vol: 0.05, cut: 1800 }); osc({ type: 'square', f: 267, d: 0.25, vol: 0.04, cut: 1800 });
    },
    creak() {                                        // the tower starts to lean
      if (!on()) return;
      osc({ type: 'sawtooth', f: 110, f2: 55, a: 0.3, d: 1.6, vol: 0.08, cut: 450 });
      noise({ a: 0.4, d: 1.5, vol: 0.05, f: 300, q: 4 });
    },
    crash() {                                        // the toppled top hits the street
      if (!on()) return;
      osc({ f: 60, f2: 25, d: 1.2, vol: 0.7 });
      noise({ d: 1.4, vol: 0.35, type: 'lowpass', f: 900, f2: 200, wet: 0.3 });
      for (let i = 0; i < 8; i++) noise({ t: now() + rand(0.05, 0.6), d: 0.12, vol: 0.1, f: rand(800, 3000), q: 3 });
    },
    birds() {
      if (!on()) return;
      const t = now();
      for (let i = 0; i < 4 + (Math.random() * 4 | 0); i++) {
        const f = rand(2600, 3600);
        osc({ f, f2: f * rand(1.15, 1.4), t: t + i * rand(0.08, 0.2), d: 0.06, vol: 0.025 });
      }
    },
    plane() {
      if (!on()) return;
      noise({ a: 1.6, d: 2.6, vol: 0.06, type: 'lowpass', f: 350, f2: 900 });
      osc({ type: 'sawtooth', f: 85, f2: 70, a: 1.6, d: 2.6, vol: 0.02, cut: 300 });
    }
  };

  // ---------- public ----------
  function unlock() {
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
      build();
    }
    if (ctx.state !== 'running') ctx.resume?.();
    startMusic();
  }
  function update(s, dt) {
    Object.assign(st, s);
    if (!ctx) return;
    const t = now();
    music.filter.frequency.setTargetAtTime(st.slow ? 800 : st.over ? 1100 : 18000, t, 0.25);
    city.g.gain.setTargetAtTime(0.35 * clamp(1 - st.level / 14, 0, 1), t, 0.6);
    wind.g.gain.setTargetAtTime(0.09 * clamp((st.level - 8) / 40, 0, 1), t, 0.6);
    if (st.level < 10 && (honkT -= dt) <= 0) { honkT = rand(7, 18); if (on()) honk(); }
  }
  function setPref(k, v) {
    prefs[k] = v; save(k, v);
    const b = k === 'music' ? music : fx;
    if (b) b.out.gain.setTargetAtTime(v ? 1 : 0, now(), 0.05);
  }
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });

  return { unlock, update, sfx, prefs, setPref };
}
