/** Настройки приложения: значения по умолчанию, наборы качества, сохранение в браузере. */
import { DEFAULT_PHYSICS, type PhysicsConfig } from '../core/types';
import { createLogger, describeError } from '../utils/logger';

const log = createLogger('Настройки');

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type Antialias = 'off' | 'fxaa' | 'taa' | 'msaa';
export type Language = 'ru' | 'en';

export interface GraphicsSettings {
  quality: Quality;
  textureSize: 2048 | 4096 | 8192;
  resolutionScale: number;
  adaptiveResolution: boolean;
  antialias: Antialias;
  meshQuality: number;
  surfaceDetail: number;
  /** Множитель высот рельефа: 1 — естественный. */
  relief: number;
  shadows: boolean;
  atmosphere: boolean;
  atmosphereSteps: number;
  clouds: boolean;
  aurora: boolean;
  rings: boolean;
  plumes: boolean;
  cityLights: boolean;
  revealSurfaces: boolean;
  bloom: number;
  lensFlare: boolean;
  ssao: boolean;
  motionBlur: boolean;
  depthOfField: boolean;
  aperture: number;
  chromaticAberration: number;
  vignette: number;
  lensing: boolean;
  /** Усиление гравитационного линзирования для наглядности (1 — реальное). */
  lensingGain: number;
  exposure: number;
  starBrightness: number;
  milkyWay: number;
  asteroids: boolean;
  kuiperBelt: boolean;
  comets: boolean;
  meteors: boolean;
  magnetosphere: boolean;
}

export interface OverlaySettings {
  orbits: boolean;
  trails: boolean;
  /** Длина следа, точек. */
  trailLength: number;
  labels: boolean;
  smallMoons: boolean;
  lagrange: boolean;
  hillSpheres: boolean;
  grid: boolean;
  minimap: boolean;
  compass: boolean;
  stats: boolean;
}

export interface AudioSettings { volume: number; ambient: boolean; effects: boolean }
export interface ControlSettings { bindings: Record<string, string>; sensitivity: number; invertY: boolean; gamepad: boolean }

export interface Settings {
  graphics: GraphicsSettings;
  overlays: OverlaySettings;
  physics: PhysicsConfig;
  audio: AudioSettings;
  controls: ControlSettings;
  language: Language;
}

type QualityPreset = Pick<GraphicsSettings, 'textureSize' | 'resolutionScale' | 'antialias' | 'meshQuality' | 'surfaceDetail' | 'atmosphereSteps' | 'ssao' | 'motionBlur' | 'aurora' | 'bloom'>;
export const QUALITY_PRESETS: Readonly<Record<Quality, QualityPreset>> = {
  low: { textureSize: 2048, resolutionScale: 0.7, antialias: 'fxaa', meshQuality: 0.6, surfaceDetail: 0, atmosphereSteps: 8, ssao: false, motionBlur: false, aurora: false, bloom: 0.6 },
  medium: { textureSize: 4096, resolutionScale: 0.85, antialias: 'fxaa', meshQuality: 0.8, surfaceDetail: 0.7, atmosphereSteps: 12, ssao: false, motionBlur: false, aurora: true, bloom: 0.7 },
  high: { textureSize: 8192, resolutionScale: 1, antialias: 'msaa', meshQuality: 1, surfaceDetail: 1, atmosphereSteps: 16, ssao: true, motionBlur: false, aurora: true, bloom: 0.7 },
  ultra: { textureSize: 8192, resolutionScale: 1, antialias: 'taa', meshQuality: 1.6, surfaceDetail: 1, atmosphereSteps: 32, ssao: true, motionBlur: true, aurora: true, bloom: 0.8 },
};

export const DEFAULT_SETTINGS: Settings = {
  graphics: {
    quality: 'high', ...QUALITY_PRESETS.high, adaptiveResolution: true, relief: 1, shadows: true, atmosphere: true, clouds: true, rings: true, plumes: true, cityLights: true,
    revealSurfaces: false, lensFlare: true, depthOfField: false, aperture: 0.35, chromaticAberration: 0.25, vignette: 0.3, lensing: true, lensingGain: 1, exposure: 0,
    starBrightness: 1, milkyWay: 1, asteroids: true, kuiperBelt: true, comets: true, meteors: true, magnetosphere: false,
  },
  overlays: { orbits: true, trails: false, trailLength: 512, labels: true, smallMoons: true, lagrange: false, hillSpheres: false, grid: false, minimap: true, compass: true, stats: true },
  physics: { ...DEFAULT_PHYSICS },
  audio: { volume: 0.5, ambient: false, effects: true },
  controls: { bindings: {}, sensitivity: 1, invertY: false, gamepad: true },
  language: 'ru',
};

const STORAGE_KEY = 'solar-system.settings.v1';
export type Section = Exclude<keyof Settings, 'language'>;

const mobile = (): boolean => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
const defaults = (): Settings => {
  const values = structuredClone(DEFAULT_SETTINGS);
  if (mobile()) Object.assign(values.graphics, { quality: 'medium', ...QUALITY_PRESETS.medium, textureSize: 2048 });
  return values;
};

export class SettingsStore {
  private values: Settings = defaults();
  private readonly listeners = new Set<(section: keyof Settings) => void>();

  constructor() { this.load(); }

  get graphics(): Readonly<GraphicsSettings> { return this.values.graphics; }
  get overlays(): Readonly<OverlaySettings> { return this.values.overlays; }
  get physics(): Readonly<PhysicsConfig> { return this.values.physics; }
  get audio(): Readonly<AudioSettings> { return this.values.audio; }
  get controls(): Readonly<ControlSettings> { return this.values.controls; }
  get language(): Language { return this.values.language; }

  onChange(listener: (section: keyof Settings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  update<S extends Section>(section: S, patch: Partial<Settings[S]>): void {
    this.values[section] = { ...this.values[section], ...patch };
    this.commit(section);
  }

  setQuality(quality: Quality): void { const preset = QUALITY_PRESETS[quality]; this.update('graphics', { quality, ...preset, ...(mobile() && quality === 'medium' ? { textureSize: 2048 } : mobile() && quality === 'high' ? { textureSize: 4096 } : {}) }); }
  setLanguage(language: Language): void { this.values.language = language; this.commit('language'); }

  reset(): void {
    const { language } = this.values;
    this.values = { ...defaults(), language };
    for (const s of Object.keys(this.values) as (keyof Settings)[]) this.commit(s);
  }

  private commit(section: keyof Settings): void {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values)); } catch (error) { log.warn('Настройки не сохранены', describeError(error)); }
    for (const l of this.listeners) l(section);
  }

  private load(): void {
    try {
      const text = localStorage.getItem(STORAGE_KEY);
      if (!text) return;
      const saved = JSON.parse(text) as Partial<Settings>;
      // Неизвестные и устаревшие поля отбрасываются: берутся только ключи текущей версии.
      for (const section of ['graphics', 'overlays', 'physics', 'audio', 'controls'] as const) {
        const target = this.values[section] as unknown as Record<string, unknown>; const source = saved[section] as unknown as Record<string, unknown> | undefined;
        if (!source) continue;
        for (const key of Object.keys(target)) if (typeof source[key] === typeof target[key]) target[key] = source[key];
      }
      if (saved.language === 'ru' || saved.language === 'en') this.values.language = saved.language;
    } catch (error) { log.warn('Сохранённые настройки не прочитаны', describeError(error)); }
  }
}
