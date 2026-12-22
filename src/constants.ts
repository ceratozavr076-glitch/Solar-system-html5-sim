/**
 * Все физические, численные и визуальные константы проекта.
 * Единицы ядра: километры, секунды, километры в секунду; μ = GM в км³/с².
 */

// ─── Фундаментальные физические константы ───────────────────────────────────
/** Гравитационная постоянная, км³/(кг·с²) (CODATA 2018). */
export const G_KM = 6.6743e-20;
/** Скорость света в вакууме, км/с. */
export const C_LIGHT = 299792.458;
/** Квадрат скорости света, км²/с². */
export const C2 = C_LIGHT * C_LIGHT;
/** Астрономическая единица, км (IAU 2012). */
export const AU_KM = 149597870.7;
/** Постоянная Стефана — Больцмана, Вт/(м²·К⁴). */
export const STEFAN_BOLTZMANN = 5.670374419e-8;
/** Солнечная постоянная на 1 а.е., Вт/м². */
export const SOLAR_CONSTANT = 1361;
/** Давление солнечного света на 1 а.е., Н/м². */
export const SOLAR_RADIATION_PRESSURE = SOLAR_CONSTANT / (C_LIGHT * 1000);
/** Динамическое давление солнечного ветра на 1 а.е., Н/м² (спокойное Солнце). */
export const SOLAR_WIND_PRESSURE = 2.0e-9;
/** Доля торможения солнечным ветром относительно эффекта Пойнтинга — Робертсона. */
export const SOLAR_WIND_DRAG_FRACTION = 0.35;
/** Тротиловый эквивалент: джоулей в мегатонне. */
export const JOULES_PER_MEGATON = 4.184e15;
/** Ускорение свободного падения Земли для нормировки, м/с². */
export const EARTH_GRAVITY = 9.81;
/** Масса Земли, кг (для относительных величин). */
export const EARTH_MASS_KG = 5.9722e24;

// ─── Время ──────────────────────────────────────────────────────────────────
export const MINUTE_S = 60;
export const HOUR_S = 3600;
export const DAY_S = 86400;
export const JULIAN_YEAR_DAYS = 365.25;
export const JULIAN_YEAR_S = JULIAN_YEAR_DAYS * DAY_S;
export const JULIAN_CENTURY_DAYS = 36525;
export const JULIAN_CENTURY_S = JULIAN_CENTURY_DAYS * DAY_S;
/** Юлианская дата эпохи J2000.0 (TDB). */
export const JD_J2000 = 2451545.0;
/** Юлианская дата начала эпохи Unix (UTC). */
export const JD_UNIX_EPOCH = 2440587.5;
/** Разность TT − TAI, с. */
export const TT_MINUS_TAI = 32.184;
/** Начальный момент симуляции: 15 июля 2019, 00:00:00 UTC. */
export const START_UTC_MS = Date.UTC(2019, 6, 15, 0, 0, 0);
/** Предел календаря JavaScript, лет от начала эры (для проверки ввода). */
export const MAX_CALENDAR_YEAR = 9999;

// ─── Геометрия ──────────────────────────────────────────────────────────────
export const TWO_PI = Math.PI * 2;
export const HALF_PI = Math.PI / 2;
export const DEG = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;
export const ARCSEC = DEG / 3600;
export const RAD_TO_ARCSEC = 1 / ARCSEC;
/** Наклон эклиптики J2000 к экватору ICRF в определении Horizons, угловые секунды. */
export const OBLIQUITY_J2000_ARCSEC = 84381.448;
export const OBLIQUITY_J2000 = OBLIQUITY_J2000_ARCSEC * ARCSEC;

// ─── Солнце ─────────────────────────────────────────────────────────────────
export const GM_SUN = 132712440041.27942;
export const SUN_RADIUS_KM = 695700;
export const SUN_TEMPERATURE_K = 5772;

// ─── Численное интегрирование ───────────────────────────────────────────────
/** Наименьший внешний шаг, с. */
export const MIN_OUTER_STEP_S = DAY_S / 2 ** 22;
/** Пары с характерным временем короче этого порога образуют кластер с собственным шагом, с. */
export const CLUSTER_TIMESCALE_S = 40 * DAY_S;
/** Гистерезис выхода из кластера, чтобы состав не мерцал на границе. */
export const CLUSTER_HYSTERESIS = 1.6;
/** Предельное число внутренних подшагов кластера на один этап. */
export const MAX_SUBSTEPS = 4096;
/** Тела с μ больше порога (Солнце и планеты) создают релятивистские поправки (уравнения ЭИХ), км³/с². */
export const RELATIVISTIC_SOURCE_GM = 20000;
/** Число итераций неявной средней точки для сил, зависящих от скорости. */
export const IMPLICIT_ITERATIONS = 2;
/** Период обновления направлений полюсов в силовой модели, с. */
export const POLE_UPDATE_INTERVAL_S = JULIAN_YEAR_S;
/** Предельное число тел в системе (планеты, аппараты, осколки). */
export const MAX_BODIES = 4096;
/** Допуск на относительный дрейф энергии, заявленный в требованиях. */
export const ENERGY_DRIFT_LIMIT = 1e-9;
/** Число лёгких тел, начиная с которого самогравитация считается по Барнсу — Хату. */
export const BARNES_HUT_THRESHOLD = 64;
/** Критерий раскрытия узла в методе Барнса — Хата. */
export const BARNES_HUT_THETA = 0.5;
/** Наибольший внешний шаг, пока в системе есть осколки: выпавшие обломки фиксируются без задержки, с. */
export const FRAGMENT_OUTER_STEP_S = 900;
/** Внешний шаг одиночного тела в долях √(r³/μ) относительно звезды. */
export const SINGLE_STEP_FRACTION = 0.12;
/** Доля времени до контакта, на которую разрешено продвинуться за один шаг. */
export const CONTACT_STEP_FRACTION = 0.6;
/** Время до контакта, при котором столкновение считается наступившим, с. */
export const CONTACT_TIME_EPSILON_S = 0.25;

// ─── Столкновения ───────────────────────────────────────────────────────────
/** Показатель распределения осколков по размерам (Leinhardt & Stewart 2012). */
export const FRAGMENT_SIZE_EXPONENT = 2.85;
/** Постоянные закона катастрофического разрушения Q*_RD: c*, средний показатель μ̄. */
export const DISRUPTION_C_STAR = 1.9;
export const DISRUPTION_MU_BAR = 0.36;
/** Плотность сравнения ρ₁ в законе Q*_RD, кг/м³. */
export const DISRUPTION_REFERENCE_DENSITY = 1000;
/** Показатель закона сверхкатастрофического разрушения. */
export const SUPERCATASTROPHIC_ETA = 1.5;
/** Наибольшее число осколков — физических тел — на одно столкновение. */
export const MAX_FRAGMENTS_PER_IMPACT = 320;
/** Наибольшее число осколков в системе одновременно. */
export const MAX_ACTIVE_FRAGMENTS = 1600;
/** Наименьший радиус отслеживаемого осколка, км. */
export const MIN_FRAGMENT_RADIUS_KM = 0.02;
/** Плотность кометных ядер (67P по данным «Розетты»), кг/м³. */
export const COMET_DENSITY = 533;
/** Прочность каменных тел, Дж/кг (режим прочности для малых тел). */
export const STRENGTH_SPECIFIC_ENERGY = 1000;

// ─── Кратеры (Collins, Melosh & Marcus 2005) ────────────────────────────────
export const CRATER_SCALE = 1.161;
/** Диаметр перехода простой/сложный кратер на Земле, м. */
export const CRATER_COMPLEX_TRANSITION_EARTH_M = 3200;
/** Наибольшее число кратеров, хранимых и отображаемых на одном теле. */
export const MAX_CRATERS_PER_BODY = 48;

// ─── Рендеринг ──────────────────────────────────────────────────────────────
/** Масштаб сцены: одна единица — один километр. */
export const SCENE_NEAR_KM = 1e-4;
export const SCENE_FAR_KM = 3e10;
export const DEFAULT_FOV_DEG = 45;
export const MIN_FOV_DEG = 0.02;
export const MAX_FOV_DEG = 110;
/** Целевая частота кадров для адаптивного разрешения. */
export const TARGET_FPS = 60;
/** Предел видеопамяти под текстуры поверхности, байт. */
export const TEXTURE_BUDGET_BYTES = 1.4e9;
export const MAX_ATMOSPHERES_PER_FRAME = 3;
/** Число точек на линии орбиты. */
export const ORBIT_SEGMENTS = 384;
/** Длина истории траектории по умолчанию, точек. */
export const TRAIL_POINTS = 1024;

// ─── Управление временем ────────────────────────────────────────────────────
export const MIN_TIME_RATE = 1e-3;
export const MAX_TIME_RATE = 1e6;
/** Наибольшая доля времени кадра, отдаваемая потоку физики, мс. */
export const PHYSICS_BUDGET_MS = 24;

// ─── Камера ─────────────────────────────────────────────────────────────────
export const CAMERA_TRANSITION_S = 1.8;
/** Высота глаз наблюдателя на поверхности, км. */
export const SURFACE_EYE_HEIGHT_KM = 0.0018;
export const CAMERA_DAMPING = 7;

// ─── Текстуры и геометрия поверхностей ──────────────────────────────────────
/** Строк карты, передаваемых в видеопамять за кадр. */
export const TEXTURE_UPLOAD_ROWS = 256;
/** Наибольшее число ударных кратеров, рисуемых шейдером на одном теле. */
export const MAX_SHADER_CRATERS = 16;
