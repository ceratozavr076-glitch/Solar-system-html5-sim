/**
 * Каталог тел: физические параметры и справочные данные.
 * μ — NAIF gm_de440.tpc и Horizons (система Плутона); μ спутников Урана уточнены по эфемериде ura184;
 * радиусы — IAU WGCCRE 2015; гармоники — решения JPL для спутниковых систем.
 */
import type { BodyKind, TidalResponse, ZonalField } from '../core/types';

export interface LocalizedText { ru: string; en: string }

export interface Constituent { formula: string; name: LocalizedText; percent: number }

export interface AtmosphereInfo { pressurePa: number | null; composition: readonly Constituent[]; note?: LocalizedText }

export interface CatalogBody {
  id: string;
  name: LocalizedText;
  /** Знак для списка (астрономический символ или условный). */
  symbol: string;
  kind: BodyKind;
  parent: string | null;
  mu: number;
  /** Средний, экваториальный и полярный радиусы, км; для трёхосных тел — три полуоси. */
  radius: number;
  axes: readonly [number, number, number];
  zonal?: ZonalField;
  tide?: TidalResponse;
  /** k₂/Q для оценки приливного нагрева. */
  tidalQuality?: number;
  bondAlbedo: number;
  geometricAlbedo: number;
  /** Температура поверхности: минимум, среднее, максимум, К. */
  temperature: readonly [number, number, number];
  color: string;
  composition: readonly Constituent[];
  atmosphere: AtmosphereInfo | null;
  description: LocalizedText;
  discovered?: LocalizedText;
  /** Тело входит в обязательный набор из 30 тел. */
  primary: boolean;
}

const t = (ru: string, en: string): LocalizedText => ({ ru, en });
const c = (formula: string, ru: string, en: string, percent: number): Constituent => ({ formula, name: t(ru, en), percent });
const N2 = (p: number): Constituent => c('N₂', 'азот', 'nitrogen', p);
const CO2 = (p: number): Constituent => c('CO₂', 'углекислый газ', 'carbon dioxide', p);
const O2 = (p: number): Constituent => c('O₂', 'кислород', 'oxygen', p);
const H2 = (p: number): Constituent => c('H₂', 'водород', 'hydrogen', p);
const HE = (p: number): Constituent => c('He', 'гелий', 'helium', p);
const CH4 = (p: number): Constituent => c('CH₄', 'метан', 'methane', p);
const ICE = (p: number): Constituent => c('H₂O', 'водяной лёд', 'water ice', p);
const ROCK = (p: number): Constituent => c('SiO₂…', 'силикаты', 'silicates', p);
const IRON = (p: number): Constituent => c('Fe', 'железо и никель', 'iron and nickel', p);
const sphere = (r: number): [number, number, number] => [r, r, r];
const spheroid = (a: number, b: number): [number, number, number] => [a, a, b];

export const CATALOG: readonly CatalogBody[] = [
  {
    id: 'sun', name: t('Солнце', 'Sun'), symbol: '☉', kind: 'star', parent: null, mu: 132712440041.27942, radius: 695700, axes: sphere(695700),
    zonal: { refRadius: 696000, j2: 2.2e-7 }, bondAlbedo: 0, geometricAlbedo: 0, temperature: [3800, 5772, 6400], color: '#ffd27a', primary: true,
    composition: [H2(73.5), HE(24.9), c('O', 'кислород', 'oxygen', 0.8), c('C', 'углерод', 'carbon', 0.3), IRON(0.2)], atmosphere: null,
    description: t('Звезда спектрального класса G2V, содержит 99,86 % массы Солнечной системы. В ядре при 15,7 млн К водород превращается в гелий.',
      'A G2V star holding 99.86% of the Solar System’s mass. In its core, at 15.7 million K, hydrogen fuses into helium.'),
  },
  {
    id: 'mercury', name: t('Меркурий', 'Mercury'), symbol: '☿', kind: 'planet', parent: 'sun', mu: 22031.868551, radius: 2439.4, axes: spheroid(2440.53, 2438.26),
    zonal: { refRadius: 2440, j2: 5.03e-5 }, bondAlbedo: 0.088, geometricAlbedo: 0.142, temperature: [100, 440, 700], color: '#a89f97', primary: true,
    composition: [IRON(70), ROCK(30)],
    atmosphere: { pressurePa: 5e-10, composition: [O2(42), c('Na', 'натрий', 'sodium', 29), H2(22), HE(6)], note: t('Экзосфера: атомы не сталкиваются друг с другом', 'An exosphere: atoms rarely collide') },
    description: t('Ближайшая к Солнцу планета. Вращается в резонансе 3:2, перигелий смещается на 43″ в столетие сверх ньютоновой теории.',
      'The planet closest to the Sun. It rotates in a 3:2 resonance and its perihelion advances 43″ per century beyond Newtonian theory.'),
  },
  {
    id: 'venus', name: t('Венера', 'Venus'), symbol: '♀', kind: 'planet', parent: 'sun', mu: 324858.592, radius: 6051.8, axes: sphere(6051.8),
    zonal: { refRadius: 6051.8, j2: 4.458e-6 }, bondAlbedo: 0.76, geometricAlbedo: 0.689, temperature: [735, 737, 738], color: '#e8cf9c', primary: true,
    composition: [ROCK(68), IRON(32)], atmosphere: { pressurePa: 9.2e6, composition: [CO2(96.5), N2(3.5), c('SO₂', 'диоксид серы', 'sulfur dioxide', 0.015)] },
    description: t('Вращается в обратную сторону: сутки длятся 243 земных дня. Парниковый эффект разогрел поверхность до 464 °C.',
      'Rotates backwards with a 243-day sidereal day. A runaway greenhouse keeps the surface at 464 °C.'),
  },
  {
    id: 'earth', name: t('Земля', 'Earth'), symbol: '🜨', kind: 'planet', parent: 'sun', mu: 398600.435507, radius: 6371.0084, axes: spheroid(6378.1366, 6356.7519),
    zonal: { refRadius: 6378.137, j2: 1.08262545e-3, j3: -2.5325e-6, j4: -1.6199e-6 }, tide: { k2: 0.3, lag: 638 },
    bondAlbedo: 0.306, geometricAlbedo: 0.434, temperature: [184, 288, 330], color: '#5b8fd6', primary: true,
    composition: [IRON(34), c('O', 'кислород', 'oxygen', 30), c('Si', 'кремний', 'silicon', 15), c('Mg', 'магний', 'magnesium', 14), c('S', 'сера', 'sulfur', 2)],
    atmosphere: { pressurePa: 101325, composition: [N2(78.08), O2(20.95), c('Ar', 'аргон', 'argon', 0.93), CO2(0.042)] },
    description: t('Единственная известная обитаемая планета. Ось прецессирует с периодом 25 772 года, нутация достигает 17″.',
      'The only known inhabited planet. Its axis precesses with a period of 25,772 years and nutates by up to 17″.'),
  },
  {
    id: 'moon', name: t('Луна', 'Moon'), symbol: '☾', kind: 'moon', parent: 'earth', mu: 4902.800118, radius: 1737.4, axes: sphere(1737.4),
    zonal: { refRadius: 1738, j2: 2.033e-4 }, tidalQuality: 6e-4, bondAlbedo: 0.11, geometricAlbedo: 0.12, temperature: [95, 250, 390], color: '#b9b5ae', primary: true,
    composition: [c('O', 'кислород', 'oxygen', 43), c('Si', 'кремний', 'silicon', 20), c('Mg', 'магний', 'magnesium', 19), IRON(10), c('Ca', 'кальций', 'calcium', 3)], atmosphere: null,
    description: t('Повёрнута к Земле одной стороной и удаляется на 3,8 см в год из-за приливного трения.',
      'Tidally locked to Earth and receding by 3.8 cm per year because of tidal friction.'),
  },
  {
    id: 'mars', name: t('Марс', 'Mars'), symbol: '♂', kind: 'planet', parent: 'sun', mu: 42828.373620699, radius: 3389.5, axes: spheroid(3396.19, 3376.2),
    zonal: { refRadius: 3396.19, j2: 1.95661e-3, j3: 3.1446e-5, j4: -1.5377e-5, c22: -5.463e-5, s22: 3.1587e-5 }, tide: { k2: 0.169, lag: 35 },
    bondAlbedo: 0.25, geometricAlbedo: 0.17, temperature: [130, 210, 308], color: '#cf7a4c', primary: true,
    composition: [ROCK(76), IRON(24)], atmosphere: { pressurePa: 636, composition: [CO2(95), N2(2.8), c('Ar', 'аргон', 'argon', 2), O2(0.17)] },
    description: t('Планета с высочайшим вулканом (Олимп, 21,9 км) и полярными шапками из водяного льда и сухого льда.',
      'Home to the tallest volcano (Olympus Mons, 21.9 km) and polar caps of water ice and dry ice.'),
  },
  {
    id: 'phobos', name: t('Фобос', 'Phobos'), symbol: '•', kind: 'moon', parent: 'mars', mu: 7.087546066894452e-4, radius: 11.08, axes: [13, 11.4, 9.1],
    tidalQuality: 1e-6, bondAlbedo: 0.03, geometricAlbedo: 0.071, temperature: [161, 233, 269], color: '#8f8177', primary: true,
    composition: [ROCK(100)], atmosphere: null,
    description: t('Обращается быстрее, чем вращается Марс, и снижается на 1,8 см в год. Через 30–50 млн лет разрушится приливными силами.',
      'Orbits faster than Mars rotates and spirals in by 1.8 cm per year; tides will tear it apart in 30–50 million years.'), discovered: t('А. Холл, 1877', 'A. Hall, 1877'),
  },
  {
    id: 'deimos', name: t('Деймос', 'Deimos'), symbol: '•', kind: 'moon', parent: 'mars', mu: 9.615569648120313e-5, radius: 6.2, axes: [7.8, 6, 5.1],
    tidalQuality: 1e-6, bondAlbedo: 0.03, geometricAlbedo: 0.068, temperature: [160, 233, 270], color: '#a39382', primary: true,
    composition: [ROCK(100)], atmosphere: null,
    description: t('Меньший спутник Марса. Кратеры сглажены слоем реголита толщиной до 100 м.', 'The smaller moon of Mars; its craters are softened by up to 100 m of regolith.'), discovered: t('А. Холл, 1877', 'A. Hall, 1877'),
  },
  {
    id: 'jupiter', name: t('Юпитер', 'Jupiter'), symbol: '♃', kind: 'planet', parent: 'sun', mu: 126686531.90042, radius: 69911, axes: spheroid(71492, 66854),
    zonal: { refRadius: 71492, j2: 1.46965735e-2, j4: -5.866085e-4, j6: 3.42007e-5 }, bondAlbedo: 0.503, geometricAlbedo: 0.538, temperature: [110, 165, 165], color: '#d8b48c', primary: true,
    composition: [H2(90), HE(10)], atmosphere: { pressurePa: null, composition: [H2(89.8), HE(10.2), CH4(0.3), c('NH₃', 'аммиак', 'ammonia', 0.026)] },
    description: t('Крупнейшая планета: в 2,5 раза массивнее всех остальных вместе. Большое Красное Пятно — антициклон размером больше Земли.',
      'The largest planet, 2.5 times as massive as all the others combined. The Great Red Spot is an anticyclone wider than Earth.'),
  },
  {
    id: 'io', name: t('Ио', 'Io'), symbol: '•', kind: 'moon', parent: 'jupiter', mu: 5959.915466180539, radius: 1821.49, axes: [1829.4, 1819.4, 1815.7],
    tidalQuality: 0.015, bondAlbedo: 0.63, geometricAlbedo: 0.63, temperature: [90, 110, 1900], color: '#e6d27a', primary: true,
    composition: [ROCK(80), IRON(20)], atmosphere: { pressurePa: 1e-4, composition: [c('SO₂', 'диоксид серы', 'sulfur dioxide', 90), c('SO', 'монооксид серы', 'sulfur monoxide', 5)] },
    description: t('Самое вулканически активное тело: приливы Юпитера выделяют в недрах около 10¹⁴ Вт.', 'The most volcanically active body: Jupiter’s tides release about 10¹⁴ W inside it.'), discovered: t('Г. Галилей, 1610', 'G. Galilei, 1610'),
  },
  {
    id: 'europa', name: t('Европа', 'Europa'), symbol: '•', kind: 'moon', parent: 'jupiter', mu: 3202.712099607, radius: 1560.8, axes: [1562.6, 1560.3, 1559.5],
    tidalQuality: 0.002, bondAlbedo: 0.62, geometricAlbedo: 0.67, temperature: [50, 102, 125], color: '#d9cdb8', primary: true,
    composition: [ROCK(85), ICE(8), IRON(7)], atmosphere: { pressurePa: 1e-7, composition: [O2(100)] },
    description: t('Под ледяной корой скрыт океан глубиной около 100 км.', 'An ocean about 100 km deep lies beneath the ice shell.'), discovered: t('Г. Галилей, 1610', 'G. Galilei, 1610'),
  },
  {
    id: 'ganymede', name: t('Ганимед', 'Ganymede'), symbol: '•', kind: 'moon', parent: 'jupiter', mu: 9887.832752719, radius: 2631.2, axes: sphere(2631.2),
    tidalQuality: 0.001, bondAlbedo: 0.35, geometricAlbedo: 0.43, temperature: [70, 110, 152], color: '#a89a86', primary: true,
    composition: [ICE(46), ROCK(40), IRON(14)], atmosphere: { pressurePa: 1e-6, composition: [O2(100)] },
    description: t('Крупнейший спутник Солнечной системы, больше Меркурия; имеет собственное магнитное поле.', 'The largest moon, bigger than Mercury, and the only one with its own magnetic field.'), discovered: t('Г. Галилей, 1610', 'G. Galilei, 1610'),
  },
  {
    id: 'callisto', name: t('Каллисто', 'Callisto'), symbol: '•', kind: 'moon', parent: 'jupiter', mu: 7179.283402579, radius: 2410.3, axes: sphere(2410.3),
    tidalQuality: 0.001, bondAlbedo: 0.22, geometricAlbedo: 0.17, temperature: [80, 134, 165], color: '#7d7060', primary: true,
    composition: [ICE(50), ROCK(50)], atmosphere: { pressurePa: 7.5e-7, composition: [CO2(99), O2(1)] },
    description: t('Одна из самых старых и кратерированных поверхностей. Бассейн Вальхалла окружён кольцами диаметром до 3800 км.', 'One of the oldest, most cratered surfaces. The Valhalla basin is ringed out to 3,800 km.'), discovered: t('Г. Галилей, 1610', 'G. Galilei, 1610'),
  },
  {
    id: 'saturn', name: t('Сатурн', 'Saturn'), symbol: '♄', kind: 'planet', parent: 'sun', mu: 37931206.2347, radius: 58232, axes: spheroid(60268, 54364),
    zonal: { refRadius: 60330, j2: 1.629055e-2, j4: -9.35314e-4, j6: 8.634e-5 }, bondAlbedo: 0.342, geometricAlbedo: 0.499, temperature: [82, 134, 134], color: '#e3cf9f', primary: true,
    composition: [H2(96.3), HE(3.3)], atmosphere: { pressurePa: null, composition: [H2(96.3), HE(3.25), CH4(0.45)] },
    description: t('Планета с самой заметной системой колец: диаметр около 280 000 км при толщине порядка 10 м.', 'Its rings span about 280,000 km yet are only some 10 m thick.'),
  },
  {
    id: 'mimas', name: t('Мимас', 'Mimas'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 2.503488768152587, radius: 198.2, axes: [207.8, 196.7, 190.6],
    bondAlbedo: 0.6, geometricAlbedo: 0.962, temperature: [57, 64, 92], color: '#b8b8b6', primary: false, composition: [ICE(75), ROCK(25)], atmosphere: null,
    description: t('Кратер Гершель шириной 139 км занимает треть диаметра спутника.', 'The 139-km crater Herschel spans a third of the moon’s diameter.'), discovered: t('У. Гершель, 1789', 'W. Herschel, 1789'),
  },
  {
    id: 'enceladus', name: t('Энцелад', 'Enceladus'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 7.210366688598896, radius: 252.1, axes: [256.6, 251.4, 248.3],
    tidalQuality: 0.01, bondAlbedo: 0.81, geometricAlbedo: 1.38, temperature: [33, 75, 145], color: '#e9eef2', primary: true, composition: [ICE(43), ROCK(57)],
    atmosphere: { pressurePa: null, composition: [c('H₂O', 'водяной пар', 'water vapour', 91), N2(4), CO2(3.2), CH4(1.7)] },
    description: t('Гейзеры у южного полюса выбрасывают воду подлёдного океана и питают кольцо E.', 'South-polar geysers vent water from a buried ocean and feed the E ring.'), discovered: t('У. Гершель, 1789', 'W. Herschel, 1789'),
  },
  {
    id: 'tethys', name: t('Тефия', 'Tethys'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 41.21352885489587, radius: 531, axes: [538.4, 528.3, 526.3],
    bondAlbedo: 0.67, geometricAlbedo: 1.229, temperature: [80, 86, 90], color: '#dcdad4', primary: false, composition: [ICE(97), ROCK(3)], atmosphere: null,
    description: t('Почти целиком состоит из льда; каньон Итака тянется на 2000 км.', 'Almost pure ice; the canyon Ithaca Chasma runs for 2,000 km.'), discovered: t('Дж. Кассини, 1684', 'G. Cassini, 1684'),
  },
  {
    id: 'dione', name: t('Диона', 'Dione'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 73.11607172482067, radius: 561.4, axes: [563.4, 561.3, 559.6],
    bondAlbedo: 0.63, geometricAlbedo: 0.998, temperature: [80, 87, 95], color: '#cfccc5', primary: false, composition: [ICE(50), ROCK(50)], atmosphere: null,
    description: t('Яркие полосы на ведомом полушарии — ледяные обрывы высотой в сотни метров.', 'Bright streaks on its trailing side are ice cliffs hundreds of metres high.'), discovered: t('Дж. Кассини, 1684', 'G. Cassini, 1684'),
  },
  {
    id: 'rhea', name: t('Рея', 'Rhea'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 153.9417519146563, radius: 763.5, axes: [765, 763.1, 762.4],
    tidalQuality: 0.001, bondAlbedo: 0.49, geometricAlbedo: 0.949, temperature: [53, 76, 99], color: '#cbc5ba', primary: true, composition: [ICE(75), ROCK(25)], atmosphere: { pressurePa: 5e-7, composition: [O2(70), CO2(30)] },
    description: t('Второй по величине спутник Сатурна, древняя ледяная поверхность покрыта кратерами.', 'Saturn’s second-largest moon, an ancient icy surface saturated with craters.'), discovered: t('Дж. Кассини, 1672', 'G. Cassini, 1672'),
  },
  {
    id: 'titan', name: t('Титан', 'Titan'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 8978.137095521046, radius: 2574.76, axes: [2575.15, 2574.78, 2574.47],
    tidalQuality: 0.004, bondAlbedo: 0.265, geometricAlbedo: 0.22, temperature: [90, 94, 94], color: '#d79a45', primary: true, composition: [ICE(45), ROCK(55)],
    atmosphere: { pressurePa: 146700, composition: [N2(95), CH4(4.9), H2(0.2)] },
    description: t('Единственный спутник с плотной атмосферой. На поверхности текут реки и плещутся моря из метана и этана.', 'The only moon with a dense atmosphere; rivers and seas of methane and ethane cover parts of its surface.'), discovered: t('Х. Гюйгенс, 1655', 'C. Huygens, 1655'),
  },
  {
    id: 'iapetus', name: t('Япет', 'Iapetus'), symbol: '•', kind: 'moon', parent: 'saturn', mu: 120.5151060137642, radius: 734.3, axes: spheroid(745.7, 712.1),
    bondAlbedo: 0.3, geometricAlbedo: 0.6, temperature: [90, 110, 130], color: '#a59a86', primary: false, composition: [ICE(80), ROCK(20)], atmosphere: null,
    description: t('Одно полушарие чёрное, другое белое; вдоль экватора тянется хребет высотой до 20 км.', 'One hemisphere is dark, the other bright; a ridge up to 20 km high follows the equator.'), discovered: t('Дж. Кассини, 1671', 'G. Cassini, 1671'),
  },
  {
    id: 'uranus', name: t('Уран', 'Uranus'), symbol: '♅', kind: 'planet', parent: 'sun', mu: 5793950.3524, radius: 25362, axes: spheroid(25559, 24973),
    zonal: { refRadius: 25559, j2: 3.51069e-3, j4: -3.42e-5 }, bondAlbedo: 0.3, geometricAlbedo: 0.488, temperature: [47, 76, 76], color: '#9fd6dc', primary: true,
    composition: [ICE(63), ROCK(24), H2(10), HE(3)], atmosphere: { pressurePa: null, composition: [H2(82.5), HE(15.2), CH4(2.3)] },
    description: t('Вращается «лёжа на боку»: ось наклонена на 97,8°, вращение обратное.', 'Rotates on its side: the axis is tilted by 97.8° and the spin is retrograde.'), discovered: t('У. Гершель, 1781', 'W. Herschel, 1781'),
  },
  {
    id: 'miranda', name: t('Миранда', 'Miranda'), symbol: '•', kind: 'moon', parent: 'uranus', mu: 4.1244, radius: 235.8, axes: [240.4, 234.2, 232.9],
    bondAlbedo: 0.2, geometricAlbedo: 0.32, temperature: [55, 60, 84], color: '#b3b1ad', primary: false, composition: [ICE(60), ROCK(40)], atmosphere: null,
    description: t('Обрыв Верона высотой около 20 км — один из высочайших в Солнечной системе.', 'Verona Rupes, about 20 km high, is among the tallest cliffs known.'), discovered: t('Дж. Койпер, 1948', 'G. Kuiper, 1948'),
  },
  {
    id: 'ariel', name: t('Ариэль', 'Ariel'), symbol: '•', kind: 'moon', parent: 'uranus', mu: 83.4724, radius: 578.9, axes: [581.1, 577.9, 577.7],
    bondAlbedo: 0.23, geometricAlbedo: 0.53, temperature: [55, 60, 84], color: '#c3bfb8', primary: false, composition: [ICE(50), ROCK(50)], atmosphere: null,
    description: t('Самый яркий из крупных спутников Урана, изрезан каньонами.', 'The brightest of the large Uranian moons, cut by canyons.'), discovered: t('У. Лассел, 1851', 'W. Lassell, 1851'),
  },
  {
    id: 'umbriel', name: t('Умбриэль', 'Umbriel'), symbol: '•', kind: 'moon', parent: 'uranus', mu: 85.3665, radius: 584.7, axes: sphere(584.7),
    bondAlbedo: 0.1, geometricAlbedo: 0.26, temperature: [61, 75, 85], color: '#7e7c79', primary: false, composition: [ICE(60), ROCK(40)], atmosphere: null,
    description: t('Тёмный спутник; светлое кольцо в кратере Ванда — загадка миссии «Вояджер-2».', 'A dark moon; the bright ring in crater Wunda is a Voyager 2 puzzle.'), discovered: t('У. Лассел, 1851', 'W. Lassell, 1851'),
  },
  {
    id: 'titania', name: t('Титания', 'Titania'), symbol: '•', kind: 'moon', parent: 'uranus', mu: 222.9264, radius: 788.9, axes: sphere(788.9),
    tidalQuality: 0.001, bondAlbedo: 0.17, geometricAlbedo: 0.35, temperature: [60, 70, 89], color: '#a89d92', primary: true, composition: [ICE(50), ROCK(50)], atmosphere: null,
    description: t('Крупнейший спутник Урана. «Вояджер-2» снял только южное полушарие.', 'The largest moon of Uranus. Voyager 2 imaged only its southern hemisphere.'), discovered: t('У. Гершель, 1787', 'W. Herschel, 1787'),
  },
  {
    id: 'oberon', name: t('Оберон', 'Oberon'), symbol: '•', kind: 'moon', parent: 'uranus', mu: 214.1714, radius: 761.4, axes: sphere(761.4),
    tidalQuality: 0.001, bondAlbedo: 0.14, geometricAlbedo: 0.31, temperature: [70, 75, 80], color: '#8f847b', primary: true, composition: [ICE(50), ROCK(50)], atmosphere: null,
    description: t('Внешний из крупных спутников Урана; дно кратеров покрыто тёмным веществом.', 'The outermost large Uranian moon; dark material covers its crater floors.'), discovered: t('У. Гершель, 1787', 'W. Herschel, 1787'),
  },
  {
    id: 'neptune', name: t('Нептун', 'Neptune'), symbol: '♆', kind: 'planet', parent: 'sun', mu: 6835103.145, radius: 24622, axes: spheroid(24764, 24341),
    zonal: { refRadius: 25225, j2: 3.40843e-3, j4: -3.34e-5 }, bondAlbedo: 0.29, geometricAlbedo: 0.442, temperature: [55, 72, 72], color: '#7ea6d8', primary: true,
    composition: [ICE(67), ROCK(18), H2(12), HE(3)], atmosphere: { pressurePa: null, composition: [H2(80), HE(19), CH4(1.5)] },
    description: t('Ветры достигают 2100 км/ч. Планету нашли по расчётам Леверье и Адамса.', 'Winds reach 2,100 km/h. It was found from the predictions of Le Verrier and Adams.'), discovered: t('И. Галле, 1846', 'J. Galle, 1846'),
  },
  {
    id: 'triton', name: t('Тритон', 'Triton'), symbol: '•', kind: 'moon', parent: 'neptune', mu: 1428.495462910464, radius: 1352.6, axes: sphere(1352.6),
    tidalQuality: 0.001, bondAlbedo: 0.76, geometricAlbedo: 0.76, temperature: [36, 38, 40], color: '#cdb9ae', primary: true, composition: [ICE(35), ROCK(45), N2(15)], atmosphere: { pressurePa: 1.4, composition: [N2(99.9), CH4(0.03)] },
    description: t('Обращается в обратную сторону — вероятно, захваченное тело пояса Койпера. Бьют азотные гейзеры.', 'A retrograde orbit marks it as a captured Kuiper belt object. Nitrogen geysers erupt here.'), discovered: t('У. Лассел, 1846', 'W. Lassell, 1846'),
  },
  {
    id: 'pluto', name: t('Плутон', 'Pluto'), symbol: '♇', kind: 'dwarf', parent: 'sun', mu: 869.326, radius: 1188.3, axes: sphere(1188.3),
    bondAlbedo: 0.72, geometricAlbedo: 0.52, temperature: [33, 44, 55], color: '#cdb397', primary: true, composition: [ROCK(65), ICE(30), N2(5)], atmosphere: { pressurePa: 1, composition: [N2(99), CH4(0.5), c('CO', 'угарный газ', 'carbon monoxide', 0.5)] },
    description: t('Карликовая планета с азотным ледником «Равнина Спутника». Вместе с Хароном обращается вокруг точки вне Плутона.', 'A dwarf planet with the nitrogen glacier Sputnik Planitia; it and Charon circle a point outside Pluto.'), discovered: t('К. Томбо, 1930', 'C. Tombaugh, 1930'),
  },
  {
    id: 'charon', name: t('Харон', 'Charon'), symbol: '•', kind: 'moon', parent: 'pluto', mu: 106.1, radius: 606, axes: sphere(606),
    bondAlbedo: 0.25, geometricAlbedo: 0.41, temperature: [40, 53, 60], color: '#a39a91', primary: true, composition: [ICE(45), ROCK(55)], atmosphere: null,
    description: t('Взаимно синхронизирован с Плутоном: оба всегда повёрнуты друг к другу одной стороной.', 'Mutually locked with Pluto: each always shows the other the same face.'), discovered: t('Дж. Кристи, 1978', 'J. Christy, 1978'),
  },
  {
    id: 'ceres', name: t('Церера', 'Ceres'), symbol: '⚳', kind: 'dwarf', parent: 'sun', mu: 62.62888864440993, radius: 469.7, axes: spheroid(487.3, 446),
    bondAlbedo: 0.034, geometricAlbedo: 0.09, temperature: [110, 168, 235], color: '#8b857d', primary: true, composition: [ROCK(75), ICE(25)], atmosphere: { pressurePa: null, composition: [c('H₂O', 'водяной пар', 'water vapour', 100)] },
    description: t('Крупнейшее тело пояса астероидов. Яркие пятна кратера Оккатор — солевые отложения.', 'The largest object in the asteroid belt. The bright spots in Occator crater are salt deposits.'), discovered: t('Дж. Пиацци, 1801', 'G. Piazzi, 1801'),
  },
  {
    id: 'pallas', name: t('Паллада', 'Pallas'), symbol: '⚴', kind: 'asteroid', parent: 'sun', mu: 13.66587814596742, radius: 256, axes: [284, 265, 225],
    bondAlbedo: 0.05, geometricAlbedo: 0.155, temperature: [120, 164, 265], color: '#8e9499', primary: true, composition: [ROCK(90), ICE(10)], atmosphere: null,
    description: t('Третий по массе астероид с сильно наклонённой орбитой (34,8°). Аппараты его не посещали.', 'The third most massive asteroid, on an orbit inclined by 34.8°. No spacecraft has visited it.'), discovered: t('Г. Ольберс, 1802', 'H. Olbers, 1802'),
  },
  {
    id: 'vesta', name: t('Веста', 'Vesta'), symbol: '⚶', kind: 'asteroid', parent: 'sun', mu: 17.288232879171513, radius: 262.7, axes: [289, 280, 229],
    bondAlbedo: 0.18, geometricAlbedo: 0.4228, temperature: [85, 178, 270], color: '#b1a99c', primary: true, composition: [ROCK(82), IRON(18)], atmosphere: null,
    description: t('Протопланета с железным ядром. Бассейн Реясильвия у южного полюса имеет 505 км в поперечнике.', 'A protoplanet with an iron core. The Rheasilvia basin at its south pole is 505 km wide.'), discovered: t('Г. Ольберс, 1807', 'H. Olbers, 1807'),
  },
  {
    id: 'eris', name: t('Эрида', 'Eris'), symbol: '⯰', kind: 'dwarf', parent: 'sun', mu: 1107.9, radius: 1163, axes: sphere(1163),
    bondAlbedo: 0.99, geometricAlbedo: 0.96, temperature: [30, 42, 56], color: '#e4e0da', primary: true, composition: [ROCK(85), ICE(10), CH4(5)], atmosphere: null,
    description: t('Самая массивная карликовая планета. Её открытие привело к новому определению планеты.', 'The most massive dwarf planet; its discovery led to the new definition of a planet.'), discovered: t('М. Браун и др., 2005', 'M. Brown et al., 2005'),
  },
  {
    id: 'makemake', name: t('Макемаке', 'Makemake'), symbol: '🝼', kind: 'dwarf', parent: 'sun', mu: 206.9, radius: 715, axes: [717, 717, 710],
    bondAlbedo: 0.74, geometricAlbedo: 0.82, temperature: [32, 40, 44], color: '#c98f6d', primary: true, composition: [ROCK(70), CH4(20), ICE(10)], atmosphere: null,
    description: t('Красноватое тело пояса Койпера, покрытое метановым и этановым льдом.', 'A reddish Kuiper belt world coated in methane and ethane ice.'), discovered: t('М. Браун и др., 2005', 'M. Brown et al., 2005'),
  },
  {
    id: 'haumea', name: t('Хаумеа', 'Haumea'), symbol: '🝻', kind: 'dwarf', parent: 'sun', mu: 267.4, radius: 780, axes: [1161, 852, 513],
    bondAlbedo: 0.48, geometricAlbedo: 0.51, temperature: [32, 40, 50], color: '#dcd8d2', primary: true, composition: [ROCK(88), ICE(12)], atmosphere: null,
    description: t('Делает оборот за 3,9 часа и потому вытянута в эллипсоид. Имеет кольцо и два спутника.', 'Spins once in 3.9 hours, stretching it into an ellipsoid. It has a ring and two moons.'), discovered: t('М. Браун / Х. Ортис, 2004–2005', 'M. Brown / J. Ortiz, 2004–2005'),
  },
];

export const CATALOG_BY_ID: ReadonlyMap<string, CatalogBody> = new Map(CATALOG.map((b) => [b.id, b]));
