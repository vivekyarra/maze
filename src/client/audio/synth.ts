// WebAudio-synthesized cues for every engine Sfx + a soft ambient bed. No audio files.
import type { Sfx } from '../engine/contract';
import type { UiFx } from '../ui/fx';

export type Synth = {
  play: (sfx: Sfx, intensity?: number) => void;
  /** Interface cues: button taps, pops, the result stamp, count-up ticks. */
  ui: (kind: UiFx) => void;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
  /** Create/resume the AudioContext. Must run inside a user gesture. */
  unlock: () => void;
  setAmbient: (on: boolean) => void;
  /** Dim the ambient bed (pause/result). */
  duck: (ducked: boolean) => void;
};

type Ctx = {
  ac: AudioContext;
  master: GainNode;
  sfx: GainNode;
  amb: GainNode;
  noise: AudioBuffer;
};

const makeNoise = (ac: AudioContext): AudioBuffer => {
  const len = ac.sampleRate * 2;
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    // Slightly brown-ish noise: warmer than white.
    const w = Math.random() * 2 - 1;
    last = (last + 0.04 * w) / 1.04;
    d[i] = w * 0.6 + last * 3;
  }
  return buf;
};

export const createSynth = (startMuted: boolean): Synth => {
  let c: Ctx | null = null;
  let muted = startMuted;
  let ambientWanted = false;
  let ambientNodes: AudioScheduledSourceNode[] = [];
  let ducked = false;
  let lastStep = 0;

  const ensure = (): Ctx | null => {
    if (c) return c;
    const AC = window.AudioContext;
    if (typeof AC !== 'function') return null;
    try {
      const ac = new AC();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      const master = ac.createGain();
      master.gain.value = muted ? 0 : 0.9;
      const sfx = ac.createGain();
      sfx.gain.value = 0.8;
      const amb = ac.createGain();
      amb.gain.value = 0;
      sfx.connect(master);
      amb.connect(master);
      master.connect(comp);
      comp.connect(ac.destination);
      c = { ac, master, sfx, amb, noise: makeNoise(ac) };
      return c;
    } catch {
      return null;
    }
  };

  // ---------- primitives ----------
  const env = (g: GainNode, t: number, a: number, peak: number, d: number): void => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  };

  const tone = (
    x: Ctx,
    type: OscillatorType,
    f0: number,
    f1: number,
    t: number,
    dur: number,
    peak: number,
    attack = 0.005,
    dest: AudioNode = x.sfx
  ): void => {
    const o = x.ac.createOscillator();
    const g = x.ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    env(g, t, attack, peak, dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + attack + dur + 0.05);
  };

  const noise = (
    x: Ctx,
    t: number,
    dur: number,
    peak: number,
    filter: BiquadFilterType,
    f0: number,
    f1 = f0,
    q = 1,
    attack = 0.004
  ): void => {
    const s = x.ac.createBufferSource();
    s.buffer = x.noise;
    const f = x.ac.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = x.ac.createGain();
    env(g, t, attack, peak, dur);
    s.connect(f).connect(g).connect(x.sfx);
    s.start(t, Math.random() * 1.5);
    s.stop(t + attack + dur + 0.05);
  };

  // ---------- cues ----------
  const cues: Record<Sfx, (x: Ctx, t: number, k: number) => void> = {
    step: (x, t, k) => {
      // soft sand crunch, alternating pitch
      const f = 700 + Math.random() * 500;
      noise(x, t, 0.07, 0.11 * k, 'bandpass', f, f * 0.7, 1.4, 0.003);
      tone(x, 'sine', 110 + Math.random() * 20, 70, t, 0.06, 0.06 * k);
    },
    jump: (x, t) => {
      // springy "boing-up": a fifth glide with a soft airy tail
      tone(x, 'sine', 262, 784, t, 0.2, 0.2, 0.008);
      tone(x, 'triangle', 523, 1175, t + 0.03, 0.14, 0.04, 0.01);
      noise(x, t, 0.12, 0.035, 'highpass', 2200, 4200, 0.7, 0.02);
    },
    roll: (x, t) => {
      noise(x, t, 0.38, 0.16, 'bandpass', 380, 2200, 1.6, 0.06);
      tone(x, 'sine', 180, 90, t + 0.05, 0.3, 0.06, 0.03);
    },
    bump: (x, t) => {
      tone(x, 'sine', 150, 62, t, 0.13, 0.24, 0.004);
      noise(x, t, 0.07, 0.08, 'lowpass', 600, 280, 0.8);
    },
    turn: (x, t) => {
      noise(x, t, 0.09, 0.05, 'bandpass', 1400, 2400, 2, 0.02);
    },
    nope: (x, t) => {
      tone(x, 'triangle', 311, 294, t, 0.08, 0.1, 0.006);
      tone(x, 'triangle', 233, 208, t + 0.1, 0.14, 0.1, 0.006);
    },
    'death-fire': (x, t) => {
      for (let i = 0; i < 16; i++) {
        const tt = t + Math.random() * 0.7;
        noise(x, tt, 0.025 + Math.random() * 0.03, 0.1 * Math.random() + 0.04, 'bandpass', 2200 + Math.random() * 2200, 1800, 1.2);
      }
      noise(x, t, 0.8, 0.12, 'lowpass', 1200, 200, 0.8, 0.02);
      tone(x, 'triangle', 466, 139, t + 0.05, 0.7, 0.07, 0.02);
    },
    'death-hole': (x, t) => {
      tone(x, 'sine', 1300, 260, t, 0.65, 0.16, 0.01); // falling whistle
      tone(x, 'sine', 520, 90, t + 0.68, 0.22, 0.3, 0.005); // plop
      tone(x, 'sine', 900, 1500, t + 0.8, 0.08, 0.06, 0.005); // bloop
    },
    'death-thorns': (x, t) => {
      for (let i = 0; i < 10; i++) {
        noise(x, t + i * 0.05 + Math.random() * 0.03, 0.06, 0.09, 'bandpass', 2200 + Math.random() * 1800, 1600, 2.2);
      }
      tone(x, 'triangle', 420, 160, t + 0.45, 0.25, 0.12, 0.01); // boink tumble
      tone(x, 'triangle', 300, 120, t + 0.68, 0.2, 0.08, 0.01);
    },
    bubble: (x, t) => {
      // two-note "blip-bloop" pop (E5 → A5)
      tone(x, 'sine', 420, 659, t, 0.06, 0.13, 0.003);
      tone(x, 'sine', 880, 880, t + 0.06, 0.09, 0.07, 0.003);
    },
    escape: (x, t) => {
      // rising major arpeggio into a warm held chord with a shimmer on top
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((f, i) => {
        tone(x, 'triangle', f, f, t + i * 0.09, 0.3, 0.13, 0.01);
        tone(x, 'sine', f * 2, f * 2, t + i * 0.09, 0.2, 0.03, 0.01);
      });
      for (const f of [261.63, 523.25, 659.25, 783.99]) tone(x, 'sine', f, f, t + 0.5, 1.1, 0.08, 0.03);
      noise(x, t + 0.5, 0.7, 0.03, 'highpass', 6000, 9000, 0.5, 0.02);
    },
    ghost: (x, t) => {
      [880, 1108.7, 1318.5, 1760].forEach((f, i) => {
        tone(x, 'sine', f, f * 1.01, t + i * 0.07, 0.9, 0.045, 0.15);
      });
      noise(x, t, 1.0, 0.04, 'bandpass', 3000, 6000, 4, 0.3);
    },
    reveal: (x, t) => {
      noise(x, t, 0.35, 0.09, 'bandpass', 600, 4000, 1.2, 0.3);
      // "wah-waah": two soft descending notes
      tone(x, 'triangle', 233, 220, t + 0.36, 0.2, 0.1, 0.01);
      tone(x, 'triangle', 175, 147, t + 0.58, 0.45, 0.11, 0.01);
    },
  };

  // ---------- interface cues (quiet, round, musical) ----------
  const uiCues: Record<UiFx, (x: Ctx, t: number) => void> = {
    tap: (x, t) => {
      tone(x, 'sine', 520, 330, t, 0.05, 0.1, 0.002);
      noise(x, t, 0.02, 0.03, 'bandpass', 2400, 1800, 1.5, 0.001);
    },
    pop: (x, t) => {
      tone(x, 'sine', 392, 784, t, 0.07, 0.13, 0.003);
      tone(x, 'sine', 1175, 1175, t + 0.06, 0.1, 0.05, 0.003);
    },
    stamp: (x, t) => {
      tone(x, 'sine', 170, 55, t, 0.22, 0.34, 0.003);
      noise(x, t, 0.09, 0.12, 'lowpass', 900, 250, 0.8, 0.002);
      tone(x, 'triangle', 311, 233, t + 0.16, 0.3, 0.07, 0.01);
    },
    tick: (x, t) => tone(x, 'sine', 1320, 1320, t, 0.025, 0.035, 0.001),
    deny: (x, t) => {
      tone(x, 'triangle', 294, 277, t, 0.08, 0.1, 0.005);
      tone(x, 'triangle', 220, 196, t + 0.1, 0.14, 0.1, 0.005);
    },
    win: (x, t) => {
      [783.99, 1046.5, 1318.5, 1568].forEach((f, i) => tone(x, 'sine', f, f, t + i * 0.07, 0.35, 0.07, 0.01));
    },
    whoosh: (x, t) => noise(x, t, 0.22, 0.06, 'bandpass', 500, 2600, 1.2, 0.08),
  };

  // ---------- ambient: wind + a gentle drone ----------
  const startAmbient = (x: Ctx): void => {
    if (ambientNodes.length) return;
    const t = x.ac.currentTime;
    const wind = x.ac.createBufferSource();
    wind.buffer = x.noise;
    wind.loop = true;
    const lp = x.ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.Q.value = 0.6;
    const lfo = x.ac.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = x.ac.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain).connect(lp.frequency);
    const wg = x.ac.createGain();
    wg.gain.value = 0.5;
    wind.connect(lp).connect(wg).connect(x.amb);
    const droneG = x.ac.createGain();
    droneG.gain.value = 0.06;
    const d1 = x.ac.createOscillator();
    d1.frequency.value = 110;
    const d2 = x.ac.createOscillator();
    d2.frequency.value = 164.8;
    d2.detune.value = 6;
    const trem = x.ac.createOscillator();
    trem.frequency.value = 0.13;
    const tremG = x.ac.createGain();
    tremG.gain.value = 0.03;
    trem.connect(tremG).connect(droneG.gain);
    d1.connect(droneG);
    d2.connect(droneG);
    droneG.connect(x.amb);
    for (const n of [wind, lfo, d1, d2, trem]) n.start(t);
    ambientNodes = [wind, lfo, d1, d2, trem];
    x.amb.gain.cancelScheduledValues(t);
    x.amb.gain.setValueAtTime(0, t);
    x.amb.gain.linearRampToValueAtTime(ducked ? 0.05 : 0.16, t + 2.5);
  };

  const stopAmbient = (x: Ctx): void => {
    const t = x.ac.currentTime;
    x.amb.gain.cancelScheduledValues(t);
    x.amb.gain.setTargetAtTime(0, t, 0.3);
    const nodes = ambientNodes;
    ambientNodes = [];
    for (const n of nodes) n.stop(t + 1.5);
  };

  return {
    unlock: () => {
      const x = ensure();
      if (!x) return;
      if (x.ac.state === 'suspended') void x.ac.resume();
      if (ambientWanted) startAmbient(x);
    },
    play: (sfx, intensity = 1) => {
      if (muted || !c || c.ac.state !== 'running') return;
      const t = c.ac.currentTime + 0.005;
      if (sfx === 'step') {
        if (t - lastStep < 0.085) return;
        lastStep = t;
      }
      try {
        cues[sfx](c, t, Math.max(0.2, Math.min(1.5, intensity)));
      } catch {
        /* never let audio break the game */
      }
    },
    ui: (kind) => {
      if (muted || !c || c.ac.state !== 'running') return;
      try {
        uiCues[kind](c, c.ac.currentTime + 0.003);
      } catch {
        /* never let audio break the game */
      }
    },
    setMuted: (m) => {
      muted = m;
      if (c) c.master.gain.setTargetAtTime(m ? 0 : 0.9, c.ac.currentTime, 0.05);
    },
    isMuted: () => muted,
    setAmbient: (on) => {
      ambientWanted = on;
      if (!c) return;
      if (on) startAmbient(c);
      else stopAmbient(c);
    },
    duck: (d) => {
      ducked = d;
      if (c && ambientNodes.length) c.amb.gain.setTargetAtTime(d ? 0.05 : 0.16, c.ac.currentTime, 0.25);
    },
  };
};
