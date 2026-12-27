/**
 * Lightweight Standard MIDI File (SMF Format 0/1) Parser + Web Audio Synth Engine
 * Plays the exact .mid files from assets/midi/ with warm lo-fi / acoustic instrument timbres.
 */
class MidiAudioEngine {
  constructor(basePath = "assets/midi/") {
    this.basePath = basePath;
    this.ctx = null;
    this.masterGain = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.muted = false;
    this.cache = new Map();

    // BGM scheduler state
    this.currentBgmName = null;
    this.bgmTimer = null;
    this.bgmStartTime = 0;
    this.bgmLoopIndex = 0;
    this.activeBgmNodes = new Set();
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;
      this.masterGain.connect(this.ctx.destination);

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = 0.42;
      this.bgmGain.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.72;
      this.sfxGain.connect(this.masterGain);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, now, 0.04);
    }
  }

  toggleMute() {
    this.ensureContext();
    this.setMuted(!this.muted);
    return this.muted;
  }

  async loadMidi(filename) {
    if (this.cache.has(filename)) return this.cache.get(filename);
    const res = await fetch(this.basePath + filename);
    if (!res.ok) throw new Error(`Failed to fetch MIDI: ${filename}`);
    const buf = await res.arrayBuffer();
    const parsed = this.parseSmf(new Uint8Array(buf));
    this.cache.set(filename, parsed);
    return parsed;
  }

  parseSmf(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const ntrks = view.getUint16(10);
    const tpq = view.getUint16(12);
    let pos = 14;

    const rawEvents = [];
    const tempos = [{ tick: 0, usPerBeat: 500000 }]; // default 120 BPM
    let maxTick = 0;

    const readVLQ = (pObj) => {
      let val = 0;
      while (true) {
        const b = data[pObj.p++];
        val = (val << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) break;
      }
      return val;
    };

    for (let t = 0; t < ntrks; t++) {
      const trkLen = view.getUint32(pos + 4);
      const end = pos + 8 + trkLen;
      const pObj = { p: pos + 8 };
      let tick = 0;
      let running = 0;

      while (pObj.p < end) {
        tick += readVLQ(pObj);
        if (tick > maxTick) maxTick = tick;
        let st = data[pObj.p];
        if (st & 0x80) {
          running = st;
          pObj.p++;
        } else {
          st = running;
        }

        if (st === 0xff) {
          const mtype = data[pObj.p++];
          const mlen = readVLQ(pObj);
          if (mtype === 0x51 && mlen === 3) {
            const us = (data[pObj.p] << 16) | (data[pObj.p + 1] << 8) | data[pObj.p + 2];
            tempos.push({ tick, usPerBeat: us });
          }
          pObj.p += mlen;
        } else if (st === 0xf0 || st === 0xf7) {
          const mlen = readVLQ(pObj);
          pObj.p += mlen;
        } else {
          const cmd = st & 0xf0;
          const ch = st & 0x0f;
          if (cmd === 0xc0 || cmd === 0xd0) {
            const d1 = data[pObj.p++];
            if (cmd === 0xc0) rawEvents.push({ tick, type: "prog", ch, prog: d1 });
          } else {
            const d1 = data[pObj.p++];
            const d2 = data[pObj.p++];
            if (cmd === 0x90 && d2 > 0) {
              rawEvents.push({ tick, type: "on", ch, note: d1, vel: d2 });
            } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
              rawEvents.push({ tick, type: "off", ch, note: d1 });
            }
          }
        }
      }
      pos = end;
    }

    // Sort events & tempos
    tempos.sort((a, b) => a.tick - b.tick);
    const activeTempo = tempos[tempos.length - 1].usPerBeat;
    const secPerTick = (activeTempo / 1_000_000) / tpq;

    rawEvents.sort((a, b) => a.tick - b.tick || (a.type === "prog" ? -1 : 0));

    const chProgram = new Array(16).fill(0);
    const openNotes = new Map();
    const notes = [];

    for (const ev of rawEvents) {
      if (ev.type === "prog") {
        chProgram[ev.ch] = ev.prog;
      } else if (ev.type === "on") {
        const key = `${ev.ch}:${ev.note}`;
        openNotes.set(key, {
          startSec: ev.tick * secPerTick,
          note: ev.note,
          vel: ev.vel / 127,
          prog: chProgram[ev.ch]
        });
      } else if (ev.type === "off") {
        const key = `${ev.ch}:${ev.note}`;
        const open = openNotes.get(key);
        if (open) {
          const endSec = ev.tick * secPerTick;
          notes.push({
            ...open,
            durSec: Math.max(0.05, endSec - open.startSec)
          });
          openNotes.delete(key);
        }
      }
    }
    // Close any lingering notes
    for (const open of openNotes.values()) {
      notes.push({ ...open, durSec: 0.4 });
    }

    // Snap BGM loop length to whole 4/4 bars for seamless looping
    const barTicks = tpq * 4;
    const bars = Math.max(1, Math.ceil(maxTick / barTicks));
    const loopDurationSec = bars * barTicks * secPerTick;
    const rawDurationSec = maxTick * secPerTick;

    return { notes, loopDurationSec, rawDurationSec };
  }

  midiToFreq(note) {
    return 440 * Math.pow(2, (note - 69) / 12);
  }

  scheduleNote(dest, noteObj, startTime, isBgm) {
    const ctx = this.ctx;
    const freq = this.midiToFreq(noteObj.note);
    const dur = noteObj.durSec;
    const vel = noteObj.vel;
    const prog = noteObj.prog;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.connect(dest);

    const nodesToTrack = [];
    const register = (osc) => {
      if (isBgm) {
        this.activeBgmNodes.add(osc);
        osc.onended = () => this.activeBgmNodes.delete(osc);
      }
      nodesToTrack.push(osc);
    };

    let release = 0.25;
    let peak = vel * 0.28;

    if (prog === 4) {
      // Electric Piano 1: warm Rhodes-like sine + soft 2nd/3rd harmonic bell
      peak = vel * 0.22;
      release = 0.45;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      osc1.type = "sine";
      osc2.type = "triangle";
      osc1.frequency.setValueAtTime(freq, startTime);
      osc2.frequency.setValueAtTime(freq * 2, startTime);
      g2.gain.setValueAtTime(0.16, startTime);
      g2.gain.exponentialRampToValueAtTime(0.01, startTime + Math.min(dur, 0.35));

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1900, startTime);

      osc1.connect(lp);
      osc2.connect(g2);
      g2.connect(lp);
      lp.connect(env);

      env.gain.linearRampToValueAtTime(peak, startTime + 0.012);
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, peak * 0.35), startTime + dur);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + release);

      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + release + 0.03);
      osc2.stop(startTime + dur + release + 0.03);
      register(osc1);
      register(osc2);
      return;
    }

    if (prog === 11) {
      // Vibraphone: glassy sine + gentle tremolo
      peak = vel * 0.20;
      release = 0.65;
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, startTime);
      lfo.frequency.setValueAtTime(5.2, startTime);
      lfoGain.gain.setValueAtTime(peak * 0.16, startTime);
      lfo.connect(lfoGain);
      lfoGain.connect(env.gain);
      osc.connect(env);

      env.gain.linearRampToValueAtTime(peak, startTime + 0.008);
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, peak * 0.3), startTime + dur);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + release);

      osc.start(startTime);
      lfo.start(startTime);
      osc.stop(startTime + dur + release + 0.03);
      lfo.stop(startTime + dur + release + 0.03);
      register(osc);
      register(lfo);
      return;
    }

    if (prog === 12) {
      // Marimba: crisp woody pop
      peak = vel * 0.34;
      release = 0.16;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      osc1.type = "sine";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(freq, startTime);
      osc2.frequency.setValueAtTime(freq * 4, startTime);
      g2.gain.setValueAtTime(0.22, startTime);
      g2.gain.exponentialRampToValueAtTime(0.001, startTime + 0.05);

      osc1.connect(env);
      osc2.connect(g2);
      g2.connect(env);

      env.gain.linearRampToValueAtTime(peak, startTime + 0.005);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(dur, 0.14) + release);

      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + Math.max(dur, 0.14) + release + 0.02);
      osc2.stop(startTime + Math.max(dur, 0.14) + release + 0.02);
      register(osc1);
      register(osc2);
      return;
    }

    if (prog === 9) {
      // Glockenspiel: bright crystal bell
      peak = vel * 0.18;
      release = 0.7;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      osc1.type = "sine";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(freq, startTime);
      osc2.frequency.setValueAtTime(freq * 2.756, startTime); // metallic overtone
      g2.gain.setValueAtTime(0.14, startTime);
      g2.gain.exponentialRampToValueAtTime(0.001, startTime + 0.18);

      osc1.connect(env);
      osc2.connect(g2);
      g2.connect(env);

      env.gain.linearRampToValueAtTime(peak, startTime + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + release);

      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + release + 0.03);
      osc2.stop(startTime + dur + release + 0.03);
      register(osc1);
      register(osc2);
      return;
    }

    if (prog === 33) {
      // Electric Bass (finger): rounded warm low-end
      peak = vel * 0.34;
      release = 0.18;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, startTime);

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(520, startTime);

      osc.connect(lp);
      lp.connect(env);

      env.gain.linearRampToValueAtTime(peak, startTime + 0.015);
      env.gain.exponentialRampToValueAtTime(Math.max(0.001, peak * 0.55), startTime + dur);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + release);

      osc.start(startTime);
      osc.stop(startTime + dur + release + 0.03);
      register(osc);
      return;
    }

    if (prog === 48 || prog === 89) {
      // String Ensemble (48) / Warm Pad (89): slow attack detuned stereo-like warmth
      peak = vel * (prog === 89 ? 0.14 : 0.13);
      release = 0.65;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = prog === 89 ? "triangle" : "sawtooth";
      osc2.type = "triangle";
      osc1.frequency.setValueAtTime(freq * 0.997, startTime);
      osc2.frequency.setValueAtTime(freq * 1.003, startTime);

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(prog === 89 ? 850 : 1400, startTime);

      osc1.connect(lp);
      osc2.connect(lp);
      lp.connect(env);

      const atk = Math.min(0.28, dur * 0.45);
      env.gain.linearRampToValueAtTime(peak, startTime + atk);
      env.gain.setValueAtTime(peak * 0.85, startTime + dur);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + release);

      osc1.start(startTime);
      osc2.start(startTime);
      osc1.stop(startTime + dur + release + 0.05);
      osc2.stop(startTime + dur + release + 0.05);
      register(osc1);
      register(osc2);
      return;
    }

    // Default (prog === 0): Acoustic Piano
    peak = vel * 0.24;
    release = 0.42;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    osc1.type = "triangle";
    osc2.type = "sine";
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    g2.gain.setValueAtTime(0.18, startTime);
    g2.gain.exponentialRampToValueAtTime(0.02, startTime + Math.min(dur, 0.5));

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(2400, startTime);

    osc1.connect(lp);
    osc2.connect(g2);
    g2.connect(lp);
    lp.connect(env);

    env.gain.linearRampToValueAtTime(peak, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, peak * 0.28), startTime + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + release);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + release + 0.03);
    osc2.stop(startTime + dur + release + 0.03);
    register(osc1);
    register(osc2);
  }

  stopBgm() {
    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
    this.currentBgmName = null;
    for (const node of this.activeBgmNodes) {
      try { node.stop(); } catch (_) {}
    }
    this.activeBgmNodes.clear();
  }

  async playBgm(filename, loop = true) {
    this.ensureContext();
    if (this.currentBgmName === filename) return;
    this.stopBgm();
    this.currentBgmName = filename;

    let midi;
    try {
      midi = await this.loadMidi(filename);
    } catch (e) {
      console.warn(e);
      return;
    }
    if (this.currentBgmName !== filename) return;

    const schedulePass = (passStart) => {
      if (this.currentBgmName !== filename) return;
      for (const n of midi.notes) {
        this.scheduleNote(this.bgmGain, n, passStart + n.startSec, true);
      }
      if (loop) {
        const nextPass = passStart + midi.loopDurationSec;
        const delayMs = Math.max(100, (nextPass - this.ctx.currentTime - 0.18) * 1000);
        this.bgmTimer = setTimeout(() => schedulePass(nextPass), delayMs);
      }
    };

    schedulePass(this.ctx.currentTime + 0.06);
  }

  async playSfx(filename) {
    this.ensureContext();
    if (this.muted) return;
    try {
      const midi = await this.loadMidi(filename);
      const start = this.ctx.currentTime + 0.01;
      for (const n of midi.notes) {
        this.scheduleNote(this.sfxGain, n, start + n.startSec, false);
      }
    } catch (e) {
      console.warn(e);
    }
  }
}

window.midiAudio = new MidiAudioEngine("assets/midi/");
