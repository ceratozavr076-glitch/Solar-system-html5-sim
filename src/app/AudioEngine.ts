/** Звук синтезируется в браузере: фоновый гул космоса и удары, сила которых зависит от энергии. */
import { JOULES_PER_MEGATON } from '../constants';
import type { AudioSettings } from './Settings';
import { clamp, createRandom } from '../utils/math';

const CHORD_HZ: readonly number[] = [55, 82.41, 110, 164.81, 220];
const FADE_S = 2.5;

export class AudioEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambient: { gain: GainNode; nodes: AudioScheduledSourceNode[] } | null = null;
  private noise: AudioBuffer | null = null;

  constructor(private settings: AudioSettings) {
    // Браузер разрешает звук только после действия пользователя.
    const unlock = (): void => { void this.context?.resume(); if (this.settings.ambient) this.startAmbient(); };
    addEventListener('pointerdown', unlock, { once: true }); addEventListener('keydown', unlock, { once: true });
  }

  apply(settings: AudioSettings): void {
    this.settings = settings;
    if (this.master && this.context) this.master.gain.setTargetAtTime(settings.volume, this.context.currentTime, 0.1);
    if (settings.ambient) this.startAmbient(); else this.stopAmbient();
  }

  private ensure(): AudioContext | null {
    if (this.context) return this.context;
    try {
      this.context = new AudioContext();
      this.master = this.context.createGain(); this.master.gain.value = this.settings.volume; this.master.connect(this.context.destination);
      const rnd = createRandom(5); const length = this.context.sampleRate * 3;
      this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
      const data = this.noise.getChannelData(0); let brown = 0;
      for (let i = 0; i < length; i++) { brown = (brown + 0.02 * (rnd() * 2 - 1)) / 1.02; data[i] = brown * 3.5; }
      return this.context;
    } catch { return null; }
  }

  private startAmbient(): void {
    const c = this.ensure();
    if (!c || !this.master || this.ambient) return;
    const gain = c.createGain(); gain.gain.setValueAtTime(0, c.currentTime); gain.gain.linearRampToValueAtTime(0.16, c.currentTime + FADE_S);
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420; filter.connect(gain); gain.connect(this.master);
    const nodes: AudioScheduledSourceNode[] = [];
    CHORD_HZ.forEach((f, k) => {
      const o = c.createOscillator(); o.type = k % 2 ? 'triangle' : 'sine'; o.frequency.value = f * (1 + (k - 2) * 0.0015);
      const g = c.createGain(); g.gain.value = 0.22 / (k + 1);
      // Медленное дыхание громкости каждого тона со своим периодом.
      const lfo = c.createOscillator(); lfo.frequency.value = 0.021 + k * 0.013; const depth = c.createGain(); depth.gain.value = 0.12 / (k + 1); lfo.connect(depth); depth.connect(g.gain);
      o.connect(g); g.connect(filter); o.start(); lfo.start(); nodes.push(o, lfo);
    });
    const wind = c.createBufferSource(); wind.buffer = this.noise; wind.loop = true; const w = c.createGain(); w.gain.value = 0.25; wind.connect(w); w.connect(filter); wind.start(); nodes.push(wind);
    this.ambient = { gain, nodes };
  }

  private stopAmbient(): void {
    const a = this.ambient;
    if (!a || !this.context) return;
    this.ambient = null;
    a.gain.gain.cancelScheduledValues(this.context.currentTime); a.gain.gain.setTargetAtTime(0, this.context.currentTime, 0.4);
    setTimeout(() => { for (const n of a.nodes) n.stop(); a.gain.disconnect(); }, 2000);
  }

  /** Удар: чем больше энергия, тем ниже и длиннее раскат. */
  impact(joules: number): void {
    if (!this.settings.effects || this.settings.volume <= 0) return;
    const c = this.ensure();
    if (!c || !this.master || !this.noise) return;
    void c.resume();
    const power = clamp((Math.log10(Math.max(joules / JOULES_PER_MEGATON, 1e-3)) + 3) / 16, 0.1, 1); const t = c.currentTime; const length = 1.5 + power * 5;
    const source = c.createBufferSource(); source.buffer = this.noise; source.loop = true;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.setValueAtTime(1400 - power * 900, t); filter.frequency.exponentialRampToValueAtTime(45, t + length);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * (0.4 + power), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    source.connect(filter); filter.connect(g); g.connect(this.master); source.start(t); source.stop(t + length);
    const boom = c.createOscillator(); boom.frequency.setValueAtTime(90 - power * 45, t); boom.frequency.exponentialRampToValueAtTime(22, t + length * 0.6);
    const bg = c.createGain(); bg.gain.setValueAtTime(0.8 * power, t); bg.gain.exponentialRampToValueAtTime(0.0001, t + length * 0.7); boom.connect(bg); bg.connect(this.master); boom.start(t); boom.stop(t + length);
  }

  dispose(): void { void this.context?.close(); this.context = null; }
}
