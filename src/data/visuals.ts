/** Облик тел: карты поверхности, отражение, атмосферы, кольца, вулканы, сияния. */
import type { LocalizedText } from './bodies';

/** Оптические свойства атмосферы, 1/км у поверхности. */
export interface AtmosphereParams {
  /** Высота верхней границы, км. */
  top: number;
  rayleigh: readonly [number, number, number];
  rayleighHeight: number;
  mie: readonly [number, number, number];
  mieExtinction: readonly [number, number, number];
  mieHeight: number;
  /** Параметр асимметрии рассеяния по каналам. */
  mieG: readonly [number, number, number];
  absorption: readonly [number, number, number];
  /** Центр и полуширина поглощающего слоя, км. */
  absorptionLayer: readonly [number, number];
  groundAlbedo: number;
}

export interface RingBand { inner: number; outer: number; opacity: number }
export interface RingSpec {
  /** 'saturn' — профиль Cassini; иначе узкие кольца из таблицы. */
  profile: 'saturn' | 'bands';
  inner: number;
  outer: number;
  bands?: readonly RingBand[];
  color: readonly [number, number, number];
  brightness: number;
}

/** Выброс: вулканический султан или струя гейзера. */
export interface PlumeSpec {
  name: LocalizedText;
  /** Планетоцентрическая широта и восточная долгота, градусы. */
  lat: number;
  lon: number;
  height: number;
  width: number;
  shape: 'umbrella' | 'jet';
  color: readonly [number, number, number];
  strength: number;
  /** Температура лавы, К (0 — без свечения). */
  lava?: number;
}

export type SurfaceStyle = 'rocky' | 'cratered' | 'icy' | 'gas' | 'lava' | 'ocean' | 'nucleus';

export interface BodyVisual {
  /** Имена карт в data/textures; отсутствуют у тел, не снятых вблизи. */
  albedo?: string;
  normal?: string;
  heights?: string;
  night?: string;
  clouds?: string;
  water?: string;
  /** Поверхность под непрозрачными облаками и дымкой. */
  hidden?: string;
  /** Процедурный облик, если карт не существует. */
  style?: SurfaceStyle;
  seed?: number;
  /** Нормальное альбедо, к которому приводится средняя яркость карты (0 — оставить как есть). */
  reflectance: number;
  saturation?: number;
  roughness: number;
  metallic?: number;
  specular?: number;
  /** Доля закона Ламберта: 0 — реголит без атмосферы, 1 — облака и лёд. */
  lambert: number;
  /** Микрорельеф, восстановленный по яркости карты (для тел без карты высот). */
  bump?: number;
  detail?: number;
  atmosphere?: AtmosphereParams;
  haze?: { opacity: number; color: readonly [number, number, number] };
  rings?: RingSpec;
  plumes?: readonly PlumeSpec[];
  aurora?: { bottom: number; top: number; ovalInner: number; ovalOuter: number; low: readonly [number, number, number]; high: readonly [number, number, number]; strength: number };
  /** Магнитный полюс: коширота и восточная долгота, градусы; размер магнитосферы в радиусах. */
  magnetosphere?: { colatitude: number; longitude: number; standoff: number; tail: number; color: string };
  cloudLayer?: readonly [number, number];
}

const NO_LAYER: readonly [number, number] = [0, 1];
const t = (ru: string, en: string): LocalizedText => ({ ru, en });

const EARTH_AIR: AtmosphereParams = {
  top: 100, rayleigh: [5.802e-3, 13.558e-3, 33.1e-3], rayleighHeight: 8, mie: [3.996e-3, 3.996e-3, 3.996e-3], mieExtinction: [4.44e-3, 4.44e-3, 4.44e-3],
  mieHeight: 1.2, mieG: [0.8, 0.8, 0.8], absorption: [0.65e-3, 1.881e-3, 0.085e-3], absorptionLayer: [25, 15], groundAlbedo: 0.3,
};
const MARS_AIR: AtmosphereParams = {
  top: 110, rayleigh: [0.2e-3, 0.45e-3, 1.1e-3], rayleighHeight: 11, mie: [25e-3, 19.5e-3, 13e-3], mieExtinction: [26e-3, 23.5e-3, 20.5e-3],
  mieHeight: 11, mieG: [0.62, 0.7, 0.8], absorption: [0, 0, 0], absorptionLayer: NO_LAYER, groundAlbedo: 0.25,
};
const VENUS_AIR: AtmosphereParams = {
  top: 70, rayleigh: [2e-3, 4.6e-3, 11e-3], rayleighHeight: 5, mie: [38e-3, 36e-3, 30e-3], mieExtinction: [38.5e-3, 37.5e-3, 35e-3],
  mieHeight: 5, mieG: [0.68, 0.68, 0.68], absorption: [0, 0, 0], absorptionLayer: NO_LAYER, groundAlbedo: 0.7,
};
const TITAN_AIR: AtmosphereParams = {
  top: 620, rayleigh: [0.3e-3, 0.7e-3, 1.7e-3], rayleighHeight: 55, mie: [8.6e-3, 5.9e-3, 2.7e-3], mieExtinction: [8.8e-3, 7.4e-3, 5.6e-3],
  mieHeight: 62, mieG: [0.5, 0.52, 0.55], absorption: [0.02e-3, 0.05e-3, 0.1e-3], absorptionLayer: [480, 60], groundAlbedo: 0.2,
};
const giantAir = (top: number, H: number, k: number, haze: readonly [number, number, number], methane = 0): AtmosphereParams => ({
  top, rayleigh: [0.9e-3 * k, 2.1e-3 * k, 5.2e-3 * k], rayleighHeight: H, mie: haze, mieExtinction: [haze[0] * 1.03, haze[1] * 1.08, haze[2] * 1.25],
  mieHeight: H * 0.75, mieG: [0.6, 0.6, 0.6], absorption: [methane, methane * 0.12, 0], absorptionLayer: [0, H * 3], groundAlbedo: 0.5,
});

/** Узкие кольца Урана: радиус и ширина, км (French et al. 1991; ν и μ — слабые внешние). */
const URANUS_RINGS: readonly RingBand[] = [
  [41837, 2, 0.3], [42234, 2, 0.35], [42571, 2.5, 0.3], [44718, 8, 0.35], [45661, 8, 0.35], [47176, 2, 0.5], [47627, 3, 0.7], [48300, 5, 0.45], [50023, 2, 0.1], [51149, 58, 0.85],
].map(([r, w, o]) => ({ inner: r - Math.max(w, 24) / 2, outer: r + Math.max(w, 24) / 2, opacity: o * Math.min(1, w / 24 + 0.35) }));
const NEPTUNE_RINGS: readonly RingBand[] = [
  { inner: 41000, outer: 43000, opacity: 0.012 }, { inner: 53150, outer: 53260, opacity: 0.06 }, { inner: 53260, outer: 57200, opacity: 0.008 }, { inner: 62890, outer: 62970, opacity: 0.09 },
];
const JUPITER_RINGS: readonly RingBand[] = [
  { inner: 92000, outer: 122500, opacity: 0.006 }, { inner: 122500, outer: 129000, opacity: 0.028 }, { inner: 129000, outer: 182000, opacity: 0.0018 },
];

const SULFUR = [0.75, 0.78, 1.0] as const;
const ICE_JET = [0.82, 0.92, 1.0] as const;

const rock = (albedo: string | undefined, reflectance: number, extra: Partial<BodyVisual> = {}): BodyVisual => ({ albedo, reflectance, roughness: 0.95, lambert: 0.12, specular: 0.3, detail: 1, ...extra });
const ice = (albedo: string | undefined, reflectance: number, extra: Partial<BodyVisual> = {}): BodyVisual => ({ albedo, reflectance, roughness: 0.62, lambert: 0.55, specular: 0.45, detail: 0.8, bump: 0.5, ...extra });
const giant = (albedo: string, reflectance: number, atmosphere: AtmosphereParams, extra: Partial<BodyVisual> = {}): BodyVisual => ({ albedo, reflectance, roughness: 1, lambert: 1, specular: 0, detail: 0, atmosphere, ...extra });

export const VISUALS: Readonly<Record<string, BodyVisual>> = {
  mercury: rock('mercury', 0.142, { normal: 'mercury_normal', heights: 'mercury' }),
  venus: {
    albedo: 'venus', hidden: 'venus_surface', normal: 'venus_normal', heights: 'venus', reflectance: 0.86, roughness: 1, lambert: 0.95, specular: 0, detail: 0, atmosphere: VENUS_AIR,
  },
  earth: {
    albedo: 'earth', normal: 'earth_normal', heights: 'earth', night: 'earth_night', clouds: 'earth_clouds', water: 'earth_water', reflectance: 0, saturation: 0.92,
    roughness: 0.9, lambert: 0.9, specular: 0.3, detail: 0.55, atmosphere: EARTH_AIR, cloudLayer: [1.5, 11],
    aurora: { bottom: 95, top: 340, ovalInner: 0.885, ovalOuter: 0.962, low: [0.12, 1, 0.42], high: [0.85, 0.12, 0.35], strength: 1 },
    magnetosphere: { colatitude: 9.4, longitude: -72.7, standoff: 10.5, tail: 60, color: '#6fc6ff' },
  },
  moon: rock('moon', 0.125, { normal: 'moon_normal', heights: 'moon' }),
  mars: {
    albedo: 'mars', normal: 'mars_normal', heights: 'mars', reflectance: 0.21, roughness: 0.94, lambert: 0.75, specular: 0.25, detail: 0.9, atmosphere: MARS_AIR,
  },
  phobos: rock('phobos', 0.071, { normal: 'phobos_normal', heights: 'phobos' }),
  deimos: rock('deimos', 0.068, { bump: 0.35 }),
  jupiter: giant('jupiter', 0.72, giantAir(320, 27, 1, [2e-3, 1.8e-3, 1.4e-3]), {
    rings: { profile: 'bands', inner: 90000, outer: 183000, bands: JUPITER_RINGS, color: [0.9, 0.72, 0.58], brightness: 0.5 },
    aurora: { bottom: 250, top: 1600, ovalInner: 0.93, ovalOuter: 0.975, low: [0.35, 0.45, 1], high: [0.65, 0.25, 1], strength: 0.7 },
    magnetosphere: { colatitude: 10.3, longitude: 159, standoff: 63, tail: 320, color: '#b99cff' },
  }),
  io: rock('io', 0.62, {
    lambert: 0.4, bump: 0.4, roughness: 0.8,
    plumes: [
      { name: t('Пеле', 'Pele'), lat: -18.7, lon: 104.7, height: 300, width: 520, shape: 'umbrella', color: SULFUR, strength: 0.55, lava: 1400 },
      { name: t('Локи', 'Loki'), lat: 13, lon: 51.2, height: 150, width: 210, shape: 'umbrella', color: SULFUR, strength: 0.5, lava: 1050 },
      { name: t('Прометей', 'Prometheus'), lat: -1.5, lon: -153.9, height: 90, width: 180, shape: 'umbrella', color: SULFUR, strength: 0.9, lava: 1200 },
      { name: t('Тваштар', 'Tvashtar'), lat: 62.8, lon: -123.5, height: 350, width: 560, shape: 'umbrella', color: SULFUR, strength: 0.6, lava: 1500 },
      { name: t('Амирани', 'Amirani'), lat: 24.5, lon: -114.7, height: 80, width: 150, shape: 'umbrella', color: SULFUR, strength: 0.6, lava: 1150 },
      { name: t('Мардук', 'Marduk'), lat: -28, lon: 152, height: 100, width: 160, shape: 'umbrella', color: SULFUR, strength: 0.6, lava: 1100 },
      { name: t('Пиллан', 'Pillan'), lat: -12, lon: 117, height: 120, width: 200, shape: 'umbrella', color: SULFUR, strength: 0.35, lava: 1600 },
    ],
  }),
  europa: ice('europa', 0.68, { specular: 0.6, roughness: 0.5 }),
  ganymede: ice('ganymede', 0.43, { lambert: 0.35 }),
  callisto: ice('callisto', 0.2, { lambert: 0.2, roughness: 0.85 }),
  saturn: giant('saturn', 0.72, giantAir(620, 60, 0.5, [2.2e-3, 1.9e-3, 1.3e-3]), {
    rings: { profile: 'saturn', inner: 74510, outer: 140390, color: [1, 0.93, 0.82], brightness: 1.05 },
    aurora: { bottom: 400, top: 2400, ovalInner: 0.955, ovalOuter: 0.985, low: [0.95, 0.3, 0.55], high: [0.6, 0.2, 0.95], strength: 0.4 },
    magnetosphere: { colatitude: 0.01, longitude: 0, standoff: 22, tail: 110, color: '#ffd59a' },
  }),
  mimas: ice('mimas', 0.8, {}),
  enceladus: ice('enceladus', 0.98, {
    plumes: [
      { name: t('Дамаск', 'Damascus'), lat: -80, lon: 70, height: 480, width: 260, shape: 'jet', color: ICE_JET, strength: 1 },
      { name: t('Багдад', 'Baghdad'), lat: -87, lon: 135, height: 560, width: 320, shape: 'jet', color: ICE_JET, strength: 1 },
      { name: t('Каир', 'Cairo'), lat: -82, lon: -155, height: 440, width: 260, shape: 'jet', color: ICE_JET, strength: 0.8 },
      { name: t('Александрия', 'Alexandria'), lat: -75, lon: 145, height: 380, width: 220, shape: 'jet', color: ICE_JET, strength: 0.6 },
    ],
  }),
  tethys: ice('tethys', 0.9),
  dione: ice('dione', 0.75),
  rhea: ice('rhea', 0.72),
  titan: {
    albedo: 'titan', reflectance: 0.24, roughness: 0.9, lambert: 0.9, specular: 0.2, detail: 0.4, atmosphere: TITAN_AIR, haze: { opacity: 0.97, color: [0.86, 0.5, 0.17] },
  },
  iapetus: ice('iapetus', 0.35, { lambert: 0.3 }),
  uranus: giant('uranus', 0.66, giantAir(330, 28, 1.3, [0.4e-3, 0.5e-3, 0.5e-3], 3e-3), {
    rings: { profile: 'bands', inner: 41500, outer: 51600, bands: URANUS_RINGS, color: [0.62, 0.62, 0.64], brightness: 0.28 },
    magnetosphere: { colatitude: 58.6, longitude: 0, standoff: 18, tail: 80, color: '#9ff0f0' },
  }),
  miranda: ice('miranda', 0.32, { lambert: 0.3 }),
  ariel: ice('ariel', 0.45, { lambert: 0.35 }),
  umbriel: ice('umbriel', 0.21, { lambert: 0.2 }),
  titania: ice('titania', 0.3, { lambert: 0.3 }),
  oberon: ice('oberon', 0.27, { lambert: 0.3 }),
  neptune: giant('neptune', 0.6, giantAir(240, 20, 1.7, [0.5e-3, 0.6e-3, 0.7e-3], 4e-3), {
    rings: { profile: 'bands', inner: 40500, outer: 63500, bands: NEPTUNE_RINGS, color: [0.75, 0.6, 0.5], brightness: 0.3 },
    magnetosphere: { colatitude: 47, longitude: 72, standoff: 23, tail: 90, color: '#7fb0ff' },
  }),
  triton: ice('triton', 0.75, {
    lambert: 0.6, atmosphere: { ...EARTH_AIR, top: 130, rayleigh: [0.05e-3, 0.09e-3, 0.17e-3], rayleighHeight: 18, mie: [0.25e-3, 0.27e-3, 0.3e-3], mieExtinction: [0.26e-3, 0.28e-3, 0.31e-3], mieHeight: 12, absorption: [0, 0, 0], groundAlbedo: 0.7 },
    plumes: [
      { name: t('Гейзер Хили', 'Hili'), lat: -57, lon: 28, height: 8, width: 16, shape: 'jet', color: [0.45, 0.42, 0.4], strength: 0.7 },
      { name: t('Гейзер Махилани', 'Mahilani'), lat: -50, lon: 0, height: 8, width: 14, shape: 'jet', color: [0.45, 0.42, 0.4], strength: 0.7 },
    ],
  }),
  pluto: ice('pluto', 0.58, {
    normal: 'pluto_normal', heights: 'pluto', bump: 0, lambert: 0.55,
    atmosphere: { ...EARTH_AIR, top: 320, rayleigh: [0.07e-3, 0.13e-3, 0.27e-3], rayleighHeight: 48, mie: [0.24e-3, 0.27e-3, 0.32e-3], mieExtinction: [0.25e-3, 0.28e-3, 0.33e-3], mieHeight: 46, mieG: [0.5, 0.5, 0.5], absorption: [0, 0, 0], groundAlbedo: 0.6 },
  }),
  charon: ice('charon', 0.4, { normal: 'charon_normal', heights: 'charon', bump: 0, lambert: 0.35 }),
  ceres: rock('ceres', 0.09, { normal: 'ceres_normal', heights: 'ceres' }),
  vesta: rock('vesta', 0.4, { normal: 'vesta_normal', heights: 'vesta', lambert: 0.3 }),
  pallas: rock(undefined, 0.155, { style: 'cratered', seed: 2 }),
  eris: ice(undefined, 0.93, { style: 'icy', seed: 136199, bump: 0 }),
  makemake: ice(undefined, 0.82, { style: 'icy', seed: 136472, bump: 0 }),
  haumea: ice(undefined, 0.62, { style: 'icy', seed: 136108, bump: 0, rings: { profile: 'bands', inner: 2230, outer: 2345, bands: [{ inner: 2252, outer: 2322, opacity: 0.5 }], color: [0.72, 0.72, 0.75], brightness: 0.6 } }),
};

/** Облик тел, созданных пользователем, осколков и ядер комет. */
export const STYLE_VISUALS: Readonly<Record<SurfaceStyle, BodyVisual>> = {
  rocky: { style: 'rocky', reflectance: 0.22, roughness: 0.93, lambert: 0.6, specular: 0.3, detail: 1 },
  cratered: { style: 'cratered', reflectance: 0.14, roughness: 0.96, lambert: 0.15, specular: 0.3, detail: 1 },
  icy: { style: 'icy', reflectance: 0.72, roughness: 0.55, lambert: 0.55, specular: 0.5, detail: 0.8 },
  gas: { style: 'gas', reflectance: 0.6, roughness: 1, lambert: 1, specular: 0, detail: 0, atmosphere: giantAir(300, 30, 1, [1.5e-3, 1.5e-3, 1.4e-3]) },
  lava: { style: 'lava', reflectance: 0.08, roughness: 0.8, lambert: 0.6, specular: 0.4, detail: 1 },
  ocean: { style: 'ocean', reflectance: 0.3, roughness: 0.6, lambert: 0.9, specular: 0.5, detail: 0.5, atmosphere: EARTH_AIR },
  nucleus: { style: 'nucleus', reflectance: 0.05, roughness: 0.97, lambert: 0.2, specular: 0.2, detail: 1 },
};
