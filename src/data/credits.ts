/** Источники карт поверхностей и условия использования. */
import type { LocalizedText } from './bodies';

const t = (ru: string, en: string): LocalizedText => ({ ru, en });
const USGS = 'USGS Astrogeology';

export const CREDITS: Readonly<Record<string, LocalizedText>> = {
  default: t('NASA / USGS', 'NASA / USGS'),
  sun: t('Solar System Scope, CC BY 4.0', 'Solar System Scope, CC BY 4.0'),
  mercury: t('MESSENGER; обработка Solar System Scope, CC BY 4.0; рельеф USGS', 'MESSENGER; processed by Solar System Scope, CC BY 4.0; relief USGS'),
  venus: t('Облака: Solar System Scope, CC BY 4.0', 'Clouds: Solar System Scope, CC BY 4.0'),
  venus_surface: t(`Радар «Магеллан», ${USGS}`, `Magellan radar, ${USGS}`),
  earth: t('NASA Blue Marble, июль 2004; рельеф NOAA ETOPO1', 'NASA Blue Marble, July 2004; relief NOAA ETOPO1'),
  earth_night: t('NASA Black Marble; обработка Solar System Scope, CC BY 4.0', 'NASA Black Marble; processed by Solar System Scope, CC BY 4.0'),
  earth_clouds: t('Solar System Scope, CC BY 4.0', 'Solar System Scope, CC BY 4.0'),
  moon: t('Камера LROC WAC, NASA SVS 4720; рельеф LOLA', 'LROC WAC, NASA SVS 4720; relief LOLA'),
  mars: t('«Викинг» и MGS; обработка Solar System Scope, CC BY 4.0; рельеф MOLA', 'Viking and MGS; processed by Solar System Scope, CC BY 4.0; relief MOLA'),
  phobos: t(`«Викинг», ${USGS}; рельеф Mars Express HRSC`, `Viking, ${USGS}; relief Mars Express HRSC`),
  deimos: t('А. Анпилогов, Дж. ван Влит, CC BY-SA 3.0', 'A. Anpilogov, J. van Vliet, CC BY-SA 3.0'),
  jupiter: t('Cassini и Juno, карта создана Б. Йонссоном', 'Cassini and Juno, created by Björn Jónsson'),
  io: t(`Galileo и Voyager, ${USGS}`, `Galileo and Voyager, ${USGS}`),
  europa: t('Galileo и Voyager, карта создана Б. Йонссоном', 'Galileo and Voyager, created by Björn Jónsson'),
  ganymede: t(`Galileo и Voyager, ${USGS}; цвет — Б. Йонссон`, `Galileo and Voyager, ${USGS}; colour by Björn Jónsson`),
  callisto: t(`Galileo и Voyager, ${USGS}; цвет — Б. Йонссон`, `Galileo and Voyager, ${USGS}; colour by Björn Jónsson`),
  saturn: t('Cassini; обработка Solar System Scope, CC BY 4.0; кольца — Б. Йонссон', 'Cassini; processed by Solar System Scope, CC BY 4.0; rings by Björn Jónsson'),
  mimas: t('Cassini, NASA/JPL/SSI/LPI, PIA18437', 'Cassini, NASA/JPL/SSI/LPI, PIA18437'), enceladus: t('Cassini, NASA/JPL/SSI/LPI, PIA18435', 'Cassini, NASA/JPL/SSI/LPI, PIA18435'),
  tethys: t('Cassini, NASA/JPL/SSI/LPI, PIA18439', 'Cassini, NASA/JPL/SSI/LPI, PIA18439'), dione: t('Cassini, NASA/JPL/SSI/LPI, PIA18434', 'Cassini, NASA/JPL/SSI/LPI, PIA18434'),
  rhea: t('Cassini, NASA/JPL/SSI/LPI, PIA18438', 'Cassini, NASA/JPL/SSI/LPI, PIA18438'), iapetus: t('Cassini, NASA/JPL/SSI/LPI, PIA18436', 'Cassini, NASA/JPL/SSI/LPI, PIA18436'),
  titan: t(`Cassini ISS в ближнем инфракрасном свете, ${USGS}`, `Cassini ISS, near infrared, ${USGS}`),
  uranus: t('Solar System Scope, CC BY 4.0', 'Solar System Scope, CC BY 4.0'),
  miranda: t('Voyager 2, NASA 3D Resources', 'Voyager 2, NASA 3D Resources'), ariel: t('Voyager 2, NASA 3D Resources', 'Voyager 2, NASA 3D Resources'), umbriel: t('Voyager 2, NASA 3D Resources', 'Voyager 2, NASA 3D Resources'),
  titania: t('Voyager 2, NASA 3D Resources', 'Voyager 2, NASA 3D Resources'), oberon: t('Voyager 2, NASA 3D Resources', 'Voyager 2, NASA 3D Resources'),
  neptune: t('Voyager 2, карта создана Б. Йонссоном', 'Voyager 2, created by Björn Jónsson'), triton: t(`Voyager 2, ${USGS}`, `Voyager 2, ${USGS}`),
  pluto: t(`New Horizons, ${USGS}; цвет NASA PIA11707`, `New Horizons, ${USGS}; colour NASA PIA11707`), charon: t(`New Horizons, ${USGS}`, `New Horizons, ${USGS}`),
  ceres: t(`Dawn FC, DLR / ${USGS}`, `Dawn FC, DLR / ${USGS}`), vesta: t(`Dawn FC, DLR / ${USGS}`, `Dawn FC, DLR / ${USGS}`),
  sky: t('Млечный Путь: NASA SVS 4851 (Gaia, Hipparcos, Tycho-2)', 'Milky Way: NASA SVS 4851 (Gaia, Hipparcos, Tycho-2)'),
};
