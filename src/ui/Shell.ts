import { DAY_S, EARTH_MASS_KG, G_KM } from '../constants';
import { bodyName, type App } from '../app/App';
import type { Action } from '../app/Input';
import type { Quality } from '../app/Settings';
import type { CameraMode } from '../camera/types';
import { stateToElements } from '../core/OrbitalMechanics';
import { CATALOG_BY_ID } from '../data/bodies';
import { L, language, localized } from '../i18n';
import { BodyEditor } from '../tools/BodyEditor';
import { CollisionTool } from '../tools/CollisionTool';
import { HohmannCalculator } from '../tools/HohmannCalculator';
import { Recorder } from '../tools/Recorder';
import { Ruler } from '../tools/Ruler';
import { takeScreenshot } from '../tools/Screenshot';
import { sub } from '../utils/math';
import * as U from '../utils/units';
import { BodyList, kindName } from './BodyList';
import { button, el, FloatingWindow, icon, section, select, slider, toggle, type IconName } from './dom';
import { HUD } from './HUD';
import { Inspector } from './Inspector';
import { Labels } from './Labels';
import { TimePanel } from './TimePanel';

const PLANETS = ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;
const PREVIEWS = import.meta.glob<string>('../data/textures/*_low.webp', { query: '?url', import: 'default', eager: true });
const CAMERAS: readonly (readonly [CameraMode, string, string])[] = [
  ['orbit', 'Орбита вокруг тела', 'Orbit around body'], ['overview', 'Обзор системы', 'System overview'], ['top', 'Вид сверху', 'Top view'], ['follow', 'Сопровождение', 'Follow'], ['free', 'Свободный полёт', 'Free flight'], ['chase', 'Погоня', 'Chase'], ['cockpit', 'Кабина', 'Cockpit'], ['polar', 'Вид с полюса', 'Polar view'], ['cinematic', 'Кинематограф', 'Cinematic'], ['lock', 'Захват цели', 'Target lock'], ['orbital', 'Вид орбиты', 'Orbital view'], ['surface', 'На поверхности', 'On the surface'], ['look', 'Свободный взгляд', 'Look around'], ['replay', 'Воспроизведение', 'Replay'],
];
const PERIODS: Readonly<Record<string, number>> = { mercury: 87.97, venus: 224.7, earth: 365.256, mars: 686.98, jupiter: 4332.59, saturn: 10759.22, uranus: 30688.5, neptune: 60182 };
const DESCRIPTIONS: Readonly<Record<string, readonly [string, string]>> = {
  sun: ['Звезда, которая держит систему вместе. В ней сосредоточено 99,86% всей массы Солнечной системы.', 'The star that holds our system together. It contains 99.86% of the Solar System’s entire mass.'],
  mercury: ['Самая маленькая планета и ближайшая к Солнцу. Её древняя поверхность покрыта ударными кратерами.', 'The smallest planet and closest to the Sun. Its ancient surface is covered in impact craters.'],
  venus: ['Наш яркий сосед с плотной атмосферой. Здесь жарче, чем на любой другой планете.', 'Our bright neighbour with a thick atmosphere. It is hotter than any other planet.'],
  earth: ['Наш дом и единственная известная планета с жизнью. Океаны покрывают больше 70% её поверхности.', 'Our home and the only known planet with life. Oceans cover more than 70% of its surface.'],
  mars: ['Красная планета с огромными вулканами, глубокими каньонами и следами древних рек.', 'The red planet, with enormous volcanoes, deep canyons and the traces of ancient rivers.'],
  jupiter: ['Самая большая планета. Её полосатая атмосфера скрывает штормы, которые длятся столетиями.', 'The largest planet. Its striped atmosphere hides storms that have raged for centuries.'],
  saturn: ['Газовый гигант с великолепными ледяными кольцами. Их диаметр составляет около 280 000 км.', 'A gas giant with magnificent icy rings spanning roughly 280,000 kilometres.'],
  uranus: ['Ледяной гигант, который вращается почти на боку. Его атмосфера окрашена в мягкий голубой цвет.', 'An ice giant that rotates almost on its side. Its atmosphere glows a soft blue-green.'],
  neptune: ['Самая дальняя планета. В её холодной атмосфере дуют самые быстрые ветры Солнечной системы.', 'The most distant planet. The fastest winds in the Solar System race through its cold atmosphere.'],
};

const logo = (): HTMLElement => {
  const mark = el('span', { class: 'brand-mark', aria: { hidden: 'true' } });
  mark.innerHTML = '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="9" stroke="currentColor" stroke-width="1.6"/><ellipse cx="24" cy="24" rx="22" ry="9" transform="rotate(-35 24 24)" stroke="currentColor" stroke-width="1.6"/><circle cx="39" cy="13" r="3" fill="#ffb86b"/></svg>';
  return mark;
};

const mobile = (): boolean => window.matchMedia('(max-width: 700px)').matches;
const get = (root: ParentNode, selector: string): HTMLElement => root.querySelector<HTMLElement>(selector)!;
const text = (root: ParentNode, selector: string, value: string): void => { const node = root.querySelector(selector); if (node) node.textContent = value; };

/** Браузерная оболочка: интерфейс остаётся независимым от движка и перестраивается при смене языка. */
export class Shell {
  private readonly root: HTMLElement;
  private readonly hud: HUD;
  private readonly labels: Labels;
  private readonly time: TimePanel;
  private readonly recorder: Recorder;
  private readonly cleanups: (() => void)[] = [];
  private readonly observer: MutationObserver;
  private readonly backdrop = el('div', { class: 'window-backdrop', hidden: true });
  private readonly context = el('div', { class: 'context-menu', hidden: true });
  private active: { kind: string; close: () => void } | null = null;
  private bodyList: BodyList | null = null;
  private inspector: Inspector | null = null;

  constructor(private readonly app: App) {
    this.root = document.getElementById('interface')!;
    this.root.innerHTML = `
      <header class="topbar">
        <button type="button" class="brand" data-action="home" aria-label="Орбита — главная"><span class="brand-name">ОРБИТА<span>.</span><small>СОЛНЕЧНАЯ СИСТЕМА</small></span></button>
        <nav class="main-nav" aria-label="Основная навигация"><button type="button" class="nav-link active" data-action="home"><span>Симулятор</span></button><button type="button" class="nav-link" data-action="objects"><span>Объекты</span></button><button type="button" class="nav-link" data-action="tools"><span>Инструменты</span></button></nav>
        <div class="header-actions"><button type="button" class="language" data-action="language" title="Сменить язык"><span data-language>RU</span><span class="language-dot"></span></button><button type="button" class="header-icon" data-action="search" title="Поиск" aria-label="Поиск"></button><button type="button" class="header-icon desktop-only" data-action="help" title="Справка" aria-label="Справка"></button><button type="button" class="header-icon" data-action="settings" title="Настройки" aria-label="Настройки"></button><button type="button" class="header-icon mobile-only" data-action="tools" title="Инструменты" aria-label="Инструменты"></button></div>
      </header>
      <main class="mission"><div class="eyebrow"><i></i><span data-mission>ВАШ КОСМИЧЕСКИЙ АТЛАС</span></div><h1 data-title>Солнечная<br>система<span>.</span></h1><p data-description>Исследуйте планеты, орбиты и время в интерактивной 3D-модели.</p><div class="simulation-status"><i></i><span data-status>СИМУЛЯЦИЯ АКТИВНА</span></div></main>
      <section class="camera-box" aria-label="Камера"><div class="control-title" data-camera-title>РЕЖИМ КАМЕРЫ</div><div class="camera-select"></div><button type="button" class="overview-button" data-action="overview"><span></span><span data-overview>Обзор системы</span><span class="overview-arrow"></span></button></section>
      <aside class="scene-tools" aria-label="Инструменты сцены"><button type="button" class="tool-button mobile-only" data-action="camera" title="Камера" aria-label="Камера"></button><button type="button" class="tool-button desktop-only" data-action="focus" title="Приблизить" aria-label="Приблизить"></button><button type="button" class="tool-button" data-action="layers" title="Слои" aria-label="Слои"></button><button type="button" class="tool-button desktop-only" data-action="ruler" title="Линейка" aria-label="Линейка"></button><button type="button" class="tool-button" data-action="screenshot" title="Снимок экрана" aria-label="Снимок экрана"></button><button type="button" class="tool-button desktop-only" data-action="fullscreen" title="Полный экран" aria-label="Полный экран"></button></aside>
      <section class="summary panel" aria-label="Выбранный объект"><div class="summary-top"><span class="eyebrow"><i></i><span data-selected>ВЫБРАННЫЙ ОБЪЕКТ</span></span><span class="summary-index"></span></div><div class="summary-title"><div><h2></h2><p></p></div><span class="summary-symbol" aria-hidden="true"></span></div><p class="summary-description"></p><div class="summary-stats"></div><button type="button" class="details-button" data-action="details"><span data-details>Подробнее</span><span></span></button><div class="summary-footer"><i></i><span data-source>ДАННЫЕ NASA / JPL</span></div></section>
      <button type="button" class="mobile-selection" data-action="details"><span class="mobile-selection-dot"></span><span class="mobile-selection-name"></span><span class="mobile-selection-more"></span></button>
      <div class="scene-hint"><span></span><div><strong data-hint-title>ОСМОТРИТЕСЬ ВОКРУГ</strong><small data-hint>Перетаскивайте, чтобы вращать.<br> Сведите пальцы, чтобы приблизить.</small></div></div>
      <section class="planet-dock" aria-label="Планеты"><div class="dock-heading"><span data-planets>ПЛАНЕТЫ И СОЛНЦЕ</span><span data-count>08 ПЛАНЕТ <i></i> 01 ЗВЕЗДА</span></div><div class="planet-rail" role="group" aria-label="Выбор планеты"></div></section>
      <section class="time-dock" aria-label="Время симуляции"><div class="time-caption"><i></i><span data-time>ВРЕМЯ СИМУЛЯЦИИ</span><span class="time-caption-line"></span></div><div class="time-mount"></div></section>
      <div class="footer-left"><i></i><span>NASA / JPL HORIZONS</span></div><div class="footer-right"><span data-version>ВЕРСИЯ 1.0</span><i></i><span>WEBGL 2.0</span></div>
      <button type="button" class="restore-ui" data-action="show-ui" title="Показать интерфейс" aria-label="Показать интерфейс"></button>`;
    get(this.root, '.brand').prepend(logo());
    this.translate();
    this.root.addEventListener('click', this.handleClick);
    this.backdrop.addEventListener('click', () => this.closeWindows());
    this.hud = new HUD(app);
    this.labels = new Labels(app);
    this.time = new TimePanel(app, document.getElementById('windows')!);
    this.recorder = new Recorder(app);
    document.getElementById('hud')!.append(this.hud.root);
    document.getElementById('labels')!.append(this.labels.root);
    get(this.root, '.time-mount').append(this.time.root);
    document.getElementById('windows')!.append(this.backdrop, this.context);
    this.buildCamera(); this.buildRail(); this.updateSummary(); this.syncMode(); this.syncStatus();
    this.cleanups.push(app.events.on('select', () => this.updateSummary()), app.events.on('bodies', () => this.updateSummary()), app.events.on('mode', () => this.syncMode()), app.events.on('uiVisible', (visible) => this.visibility(visible)), app.events.on('action', (action) => this.action(action)), app.events.on('context', (e) => this.showContext(e.x, e.y, e.id)));
    this.cleanups.push(app.time.onChange(() => this.syncStatus()));
    this.observer = new MutationObserver(() => this.syncWindows());
    this.observer.observe(document.getElementById('windows')!, { childList: true, subtree: false });
    document.addEventListener('keydown', this.keydown);
    document.addEventListener('pointerdown', this.outsideContext);
    this.syncWindows();
  }

  private translate(): void {
    const r = this.root; const en = language() === 'en';
    text(r, '.brand-name', '');
    const brand = get(r, '.brand-name'); brand.append(document.createTextNode(L('ОРБИТА', 'ORBIT')), el('span', {}, '.'), el('small', {}, L('СОЛНЕЧНАЯ СИСТЕМА', 'SOLAR SYSTEM')));
    get(r, '.brand').setAttribute('aria-label', L('Орбита — главная', 'Orbit — home'));
    const nav = r.querySelectorAll('.nav-link span'); nav[0].textContent = L('Симулятор', 'Simulator'); nav[1].textContent = L('Объекты', 'Objects'); nav[2].textContent = L('Инструменты', 'Tools');
    text(r, '[data-language]', en ? 'EN' : 'RU'); text(r, '[data-mission]', L('ВАШ КОСМИЧЕСКИЙ АТЛАС', 'YOUR COSMIC ATLAS'));
    const title = get(r, '[data-title]'); title.replaceChildren(document.createTextNode(L('Солнечная', 'Solar')), el('br'), document.createTextNode(L('система', 'system')), el('span', {}, '.'));
    text(r, '[data-description]', L('Исследуйте планеты, орбиты и время в интерактивной 3D-модели.', 'Explore planets, orbits and time in an interactive 3D model.'));
    text(r, '[data-camera-title]', L('РЕЖИМ КАМЕРЫ', 'CAMERA MODE')); text(r, '[data-overview]', L('Обзор системы', 'System overview'));
    text(r, '[data-selected]', L('ВЫБРАННЫЙ ОБЪЕКТ', 'SELECTED OBJECT')); text(r, '[data-details]', L('Подробнее', 'Learn more')); text(r, '[data-source]', L('ДАННЫЕ NASA / JPL', 'NASA / JPL DATA'));
    text(r, '[data-hint-title]', L('ОСМОТРИТЕСЬ ВОКРУГ', 'LOOK AROUND')); get(r, '[data-hint]').innerHTML = L('Перетаскивайте, чтобы вращать.<br> Сведите пальцы, чтобы приблизить.', 'Drag to rotate.<br> Pinch to zoom.');
    text(r, '[data-planets]', L('ПЛАНЕТЫ И СОЛНЦЕ', 'PLANETS AND THE SUN')); get(r, '[data-count]').replaceChildren(document.createTextNode(L('08 ПЛАНЕТ', '08 PLANETS')), el('i'), document.createTextNode(L('01 ЗВЕЗДА', '01 STAR')));
    text(r, '[data-time]', L('ВРЕМЯ СИМУЛЯЦИИ', 'SIMULATION TIME')); text(r, '[data-version]', L('ВЕРСИЯ 1.0', 'VERSION 1.0'));
    get(r, '.overview-button > span:first-child').replaceChildren(icon('orbit')); get(r, '.overview-arrow').replaceChildren(icon('arrow')); get(r, '.details-button > span:last-child').replaceChildren(icon('arrow')); get(r, '.scene-hint > span').replaceChildren(icon('focus')); get(r, '.mobile-selection-more').replaceChildren(icon('arrow'));
    const actions: Record<string, [IconName, string, string]> = { search: ['search', 'Поиск', 'Search'], help: ['help', 'Справка', 'Help'], settings: ['settings', 'Настройки', 'Settings'], tools: ['menu', 'Инструменты', 'Tools'], camera: ['orbit', 'Камера', 'Camera'], focus: ['focus', 'Приблизить', 'Focus'], layers: ['layers', 'Слои', 'Layers'], ruler: ['ruler', 'Линейка', 'Ruler'], screenshot: ['camera', 'Снимок экрана', 'Screenshot'], fullscreen: ['fullscreen', 'Полный экран', 'Fullscreen'], 'show-ui': ['eye', 'Показать интерфейс', 'Show interface'] };
    for (const [action, [name, ru, english]] of Object.entries(actions)) for (const node of r.querySelectorAll<HTMLElement>(`[data-action="${action}"]`)) if (node.classList.contains('header-icon') || node.classList.contains('tool-button') || node.classList.contains('restore-ui')) { node.replaceChildren(icon(name)); node.title = L(ru, english); node.setAttribute('aria-label', L(ru, english)); }
    get(r, '.language').title = L('Сменить язык', 'Change language');
  }

  private readonly handleClick = (e: MouseEvent): void => {
    const node = (e.target as HTMLElement).closest<HTMLElement>('[data-action]'); if (!node) return;
    const action = node.dataset.action!;
    switch (action) {
      case 'home': this.closeWindows(); this.app.select('earth', { focus: true }); break;
      case 'objects': case 'search': this.openObjects(action === 'search'); break;
      case 'tools': this.openTools(); break;
      case 'settings': this.openSettings(); break;
      case 'help': this.openHelp(); break;
      case 'layers': this.openLayers(); break;
      case 'camera': this.openCamera(); break;
      case 'details': this.openInspector(); break;
      case 'ruler': this.openTool('ruler'); break;
      case 'screenshot': void takeScreenshot(this.app); break;
      case 'fullscreen': this.fullscreen(); break;
      case 'overview': if (this.app.camera.mode === 'overview') this.app.camera.setMode('orbit'); else this.app.camera.setMode('overview'); break;
      case 'focus': this.app.camera.setMode('orbit'); this.app.camera.reset(); break;
      case 'language': this.app.settings.setLanguage(language() === 'ru' ? 'en' : 'ru'); break;
      case 'show-ui': this.app.perform('hideUi'); break;
    }
  };

  private action(action: Action): void {
    if (action === 'screenshot') void takeScreenshot(this.app);
    if (action === 'record') this.recorder.toggle();
    if (action === 'search') this.openObjects(true);
    if (action === 'settings') this.openSettings();
    if (action === 'help') this.openHelp();
  }

  private buildCamera(): void {
    const mount = get(this.root, '.camera-select'); const selectNode = el('select', { aria: { label: L('Режим камеры', 'Camera mode') } }, ...CAMERAS.map(([id, ru, en]) => el('option', { value: id }, L(ru, en))));
    selectNode.addEventListener('change', () => this.app.camera.setMode(selectNode.value as CameraMode)); mount.replaceChildren(icon('orbit'), selectNode, icon('chevron'));
  }

  private buildRail(): void {
    const rail = get(this.root, '.planet-rail'); rail.replaceChildren();
    for (const id of PLANETS) {
      const spec = CATALOG_BY_ID.get(id)!; const disk = el('span', { class: 'planet-disc' }); const visual = el('span', { class: `planet-visual ${id}`, aria: { hidden: 'true' } }, disk);
      const url = PREVIEWS[`../data/textures/${id}_low.webp`]; if (url) disk.style.setProperty('--texture', `url("${url}")`);
      disk.style.setProperty('--planet-color', spec.color);
      const node = el('button', { type: 'button', class: 'planet-card', data: { planet: id }, title: L(spec.name.ru, spec.name.en), aria: { label: L(spec.name.ru, spec.name.en), pressed: 'false' }, onclick: () => this.selectPlanet(id) }, visual, el('span', { class: 'planet-name' }, L(spec.name.ru, spec.name.en)), el('i', { class: 'planet-dot' }));
      rail.append(node);
    }
  }

  private selectPlanet(id: string): void { this.app.select(id, { focus: true }); if (this.app.camera.mode === 'overview') this.app.camera.setMode('orbit'); }

  private updateSummary(): void {
    const id = this.app.selectedId; const spec = this.app.specs.find((s) => s.id === id) ?? (id ? this.app.specs.find((s) => s.id === 'earth') : undefined);
    const rail = get(this.root, '.planet-rail');
    for (const node of rail.querySelectorAll<HTMLElement>('[data-planet]')) { const active = node.dataset.planet === id; node.classList.toggle('active', active); node.setAttribute('aria-pressed', String(active)); if (active && mobile()) { const x = node.offsetLeft - (rail.clientWidth - node.clientWidth) / 2; rail.scrollTo({ left: Math.max(0, x), behavior: 'smooth' }); } }
    if (!spec) return;
    const known = CATALOG_BY_ID.get(spec.id); const parent = this.app.specs.find((s) => s.id === spec.parent); const index = PLANETS.indexOf(spec.id as typeof PLANETS[number]);
    const name = bodyName(spec); text(this.root, '.summary-title h2', name); text(this.root, '.mobile-selection-name', name); text(this.root, '.summary-symbol', known?.symbol ?? '•');
    get(this.root, '.mobile-selection-dot').style.background = spec.color ?? '#70e4e0';
    text(this.root, '.summary-index', index > 0 ? `${String(index).padStart(2, '0')} / 08` : spec.kind === 'star' ? '00 / 08' : '—');
    const order = index > 0 ? L(`${index}-я от Солнца`, `${index}${index === 1 ? 'st' : index === 2 ? 'nd' : index === 3 ? 'rd' : 'th'} from the Sun`) : spec.kind === 'star' ? L('Центр системы', 'Centre of the system') : parent ? bodyName(parent) : '';
    text(this.root, '.summary-title p', `${kindName(spec.kind)}${order ? ` · ${order}` : ''}`);
    const description = DESCRIPTIONS[spec.id]; text(this.root, '.summary-description', description ? L(...description) : known ? localized(known.description) : L('Тело создано пользователем.', 'A user-created body.'));
    const stats = get(this.root, '.summary-stats'); stats.replaceChildren();
    const stat = (title: string, value: string, unit = '', hint = ''): void => { stats.append(el('div', { class: 'summary-stat', title: hint }, el('small', {}, title), el('strong', {}, value, unit ? el('span', {}, ` ${unit}`) : null))); };
    stat(L('РАДИУС', 'RADIUS'), U.number(spec.radius, 5), L('км', 'km'));
    const mass = spec.mu / G_KM; const earths = mass / EARTH_MASS_KG;
    if (mass > 0) { if (earths >= 0.01 && earths < 1e5) stat(L('МАССА', 'MASS'), U.number(earths, 3), 'M⊕', U.mass(mass)); else stat(L('МАССА', 'MASS'), U.scientific(mass, 3), L('кг', 'kg'), U.mass(mass)); } else stat(L('МАССА', 'MASS'), '—');
    const body = this.app.body(spec.id); const primary = this.app.body(spec.parent ?? null); const orbit = body && primary ? stateToElements(sub(body.position, primary.position), sub(body.velocity, primary.velocity), primary.spec.mu + spec.mu) : null;
    const days = orbit && orbit.a > 0 ? orbit.period / DAY_S : PERIODS[spec.id];
    if (days && days < 1000) stat(L('ГОД', 'YEAR'), U.number(days, 5), L('сут', 'd')); else if (days) stat(L('ГОД', 'YEAR'), U.number(days / 365.25, 4), L('лет', 'yr')); else if (spec.id === 'sun') stat(L('ВОЗРАСТ', 'AGE'), '4,6', L('млрд лет', 'Gyr')); else stat(L('ГОД', 'YEAR'), '—');
    const moons = this.app.specs.filter((s) => s.parent === spec.id && s.kind === 'moon').length; stat(L('СПУТНИКИ', 'MOONS'), String(moons).padStart(2, '0'));
  }

  private syncMode(): void {
    const mode = this.app.camera.mode; const selectNode = this.root.querySelector<HTMLSelectElement>('.camera-select select'); if (selectNode) selectNode.value = mode;
    document.getElementById('stage')!.dataset.mode = mode;
    get(this.root, '.overview-button').classList.toggle('active', mode === 'overview');
  }

  private syncStatus(): void { const paused = this.app.time.paused; const status = get(this.root, '.simulation-status'); status.classList.toggle('paused', paused); text(status, 'span', paused ? L('СИМУЛЯЦИЯ НА ПАУЗЕ', 'SIMULATION PAUSED') : L('СИМУЛЯЦИЯ АКТИВНА', 'SIMULATION ACTIVE')); }
  private visibility(visible: boolean): void { document.getElementById('app')!.classList.toggle('ui-hidden', !visible); }

  private syncWindows(): void { const host = document.getElementById('windows')!; const open = !!host.querySelector('.window'); host.classList.toggle('has-window', open); this.backdrop.hidden = !open; if (!open) this.active = null; }
  private closeWindows(): void { const windows = document.querySelectorAll<HTMLButtonElement>('#windows .window-head button'); for (const node of windows) node.click(); this.active = null; this.context.hidden = true; }

  private open(kind: string, title: string, width = 390): FloatingWindow | null {
    if (this.active?.kind === kind) { this.closeWindows(); return null; }
    this.closeWindows();
    const w = new FloatingWindow(document.getElementById('windows')!, title, { width, class: `shell-window shell-${kind}` });
    this.active = { kind, close: () => w.close() };
    w.onClose = () => { if (this.active?.kind === kind) this.active = null; if (this.bodyList && !this.bodyList.root.isConnected) { this.bodyList.dispose(); this.bodyList = null; } if (this.inspector && !this.inspector.root.isConnected) { this.inspector.dispose(); this.inspector = null; } };
    this.syncWindows(); return w;
  }

  private openObjects(search = false): void {
    const w = this.open('objects', L('Объекты системы', 'System objects'), 380); if (!w) return;
    this.bodyList = new BodyList(this.app); w.body.append(this.bodyList.root);
    this.bodyList.root.addEventListener('click', (e) => { if (mobile() && (e.target as HTMLElement).closest('.body-row') && !(e.target as HTMLElement).closest('.fold')) w.close(); });
    if (search) setTimeout(() => this.bodyList?.focusSearch(), 30);
  }

  private openInspector(): void {
    const w = this.open('inspector', L('Объект подробно', 'Object details'), 420); if (!w) return;
    this.inspector = new Inspector(this.app); w.body.append(this.inspector.root);
  }

  private openLayers(): void {
    const w = this.open('layers', L('Слои и отображение', 'Layers and display'), 360); if (!w) return;
    const g = this.app.settings.graphics; const o = this.app.settings.overlays;
    w.body.append(section(L('На сцене', 'On the scene'), toggle(L('Орбиты', 'Orbits'), o.orbits, (v) => this.app.settings.update('overlays', { orbits: v })), toggle(L('Подписи тел', 'Body labels'), o.labels, (v) => this.app.settings.update('overlays', { labels: v })), toggle(L('Следы движения', 'Motion trails'), o.trails, (v) => this.app.settings.update('overlays', { trails: v })), toggle(L('Координатная сетка', 'Coordinate grid'), o.grid, (v) => this.app.settings.update('overlays', { grid: v })), toggle(L('Точки Лагранжа', 'Lagrange points'), o.lagrange, (v) => this.app.settings.update('overlays', { lagrange: v }))), section(L('Визуальные эффекты', 'Visual effects'), toggle(L('Атмосферы', 'Atmospheres'), g.atmosphere, (v) => this.app.settings.update('graphics', { atmosphere: v })), toggle(L('Облака', 'Clouds'), g.clouds, (v) => this.app.settings.update('graphics', { clouds: v })), toggle(L('Кольца', 'Rings'), g.rings, (v) => this.app.settings.update('graphics', { rings: v })), toggle(L('Астероиды', 'Asteroids'), g.asteroids, (v) => this.app.settings.update('graphics', { asteroids: v })), toggle(L('Кометы', 'Comets'), g.comets, (v) => this.app.settings.update('graphics', { comets: v }))));
  }

  private openCamera(): void {
    const w = this.open('camera', L('Режим камеры', 'Camera mode'), 350); if (!w) return;
    w.body.append(el('div', { class: 'menu-grid' }, ...CAMERAS.map(([id, ru, en]) => button(L(ru, en), () => { this.app.camera.setMode(id); w.close(); }, { icon: id === 'overview' ? 'globe' : id === 'orbit' ? 'orbit' : id === 'surface' ? 'focus' : 'camera', class: this.app.camera.mode === id ? 'menu-item active' : 'menu-item' }))));
  }

  private openSettings(): void {
    const w = this.open('settings', L('Настройки', 'Settings'), 400); if (!w) return;
    const g = this.app.settings.graphics; const a = this.app.settings.audio; const o = this.app.settings.overlays;
    const quality = select<Quality>(L('Качество графики', 'Graphics quality'), [['low', L('Низкое', 'Low')], ['medium', L('Среднее', 'Medium')], ['high', L('Высокое', 'High')], ['ultra', L('Ультра', 'Ultra')]], g.quality, (v) => this.app.settings.setQuality(v));
    w.body.append(section(L('Графика', 'Graphics'), quality, toggle(L('Адаптивное разрешение', 'Adaptive resolution'), g.adaptiveResolution, (v) => this.app.settings.update('graphics', { adaptiveResolution: v })), slider(L('Яркость звёзд', 'Star brightness'), g.starBrightness, { min: 0, max: 3, step: 0.05 }, (v) => U.fixed(v, 2), (v) => this.app.settings.update('graphics', { starBrightness: v })), slider(L('Экспозиция', 'Exposure'), g.exposure, { min: -2, max: 2, step: 0.05 }, (v) => U.fixed(v, 2), (v) => this.app.settings.update('graphics', { exposure: v }))), section(L('Интерфейс', 'Interface'), toggle(L('Мини-карта', 'Minimap'), o.minimap, (v) => this.app.settings.update('overlays', { minimap: v })), toggle(L('Компас', 'Compass'), o.compass, (v) => this.app.settings.update('overlays', { compass: v })), toggle(L('Показатели производительности', 'Performance stats'), o.stats, (v) => this.app.settings.update('overlays', { stats: v })), select(L('Язык', 'Language'), [['ru', 'Русский'], ['en', 'English']], language(), (v) => this.app.settings.setLanguage(v))), section(L('Звук', 'Audio'), toggle(L('Фоновый звук', 'Ambient sound'), a.ambient, (v) => this.app.settings.update('audio', { ambient: v })), toggle(L('Звуки столкновений', 'Impact sounds'), a.effects, (v) => this.app.settings.update('audio', { effects: v })), slider(L('Громкость', 'Volume'), a.volume, { min: 0, max: 1, step: 0.05 }, (v) => `${Math.round(v * 100)}%`, (v) => this.app.settings.update('audio', { volume: v }))), el('div', { class: 'row' }, button(L('Сбросить настройки', 'Reset settings'), () => { this.app.settings.reset(); this.app.notify(L('Настройки восстановлены', 'Settings reset'), 'success'); }, { icon: 'reset' })));
  }

  private openTools(): void {
    const w = this.open('tools', L('Инструменты', 'Tools'), 370); if (!w) return;
    const items: readonly (readonly [string, IconName, string, string, string, string])[] = [
      ['editor', 'add', 'Редактор тел', 'Body editor', 'Создавайте и меняйте объекты', 'Create and change objects'], ['collision', 'impact', 'Столкновения', 'Collisions', 'Запускайте ударники и наблюдайте', 'Launch impactors and observe'], ['transfer', 'transfer', 'Перелёты', 'Transfers', 'Хохман, Ламберт и манёвры', 'Hohmann, Lambert and manoeuvres'], ['ruler', 'ruler', 'Линейка', 'Ruler', 'Расстояния между телами', 'Distances between bodies'], ['recorder', 'record', 'Запись и видео', 'Recording and video', 'Сохраняйте и воспроизводите сеансы', 'Save and replay sessions'], ['screenshot', 'camera', 'Снимок экрана', 'Screenshot', 'Сохраните изображение в PNG', 'Save the scene as a PNG'], ['help', 'help', 'Справка', 'Help', 'Управление и возможности', 'Controls and features'],
    ];
    w.body.append(el('div', { class: 'tool-menu' }, ...items.map(([id, symbol, ru, en, hintRu, hintEn]) => el('button', { type: 'button', class: 'tool-menu-item', onclick: () => { if (id === 'screenshot') { w.close(); void takeScreenshot(this.app); } else if (id === 'help') this.openHelp(); else this.openTool(id); } }, el('span', { class: 'tool-menu-icon' }, icon(symbol)), el('span', {}, el('strong', {}, L(ru, en)), el('small', {}, L(hintRu, hintEn))), icon('arrow')))));
  }

  private openTool(kind: string): void {
    this.closeWindows(); const host = document.getElementById('windows')!; const close = (): void => { if (this.active?.kind === kind) this.active = null; };
    let tool: { close(): void } | null = null;
    if (kind === 'editor') tool = new BodyEditor(this.app, host, close);
    if (kind === 'collision') tool = new CollisionTool(this.app, host, close);
    if (kind === 'transfer') tool = new HohmannCalculator(this.app, host, close);
    if (kind === 'ruler') tool = new Ruler(this.app, host, close);
    if (kind === 'recorder') { this.recorder.open(host, close); tool = this.recorder; }
    if (tool) { const instance = tool; this.active = { kind, close: () => instance.close() }; this.syncWindows(); }
  }

  private openHelp(): void {
    const w = this.open('help', L('Как исследовать космос', 'How to explore space'), 420); if (!w) return;
    w.body.append(section(L('На телефоне', 'On your phone'), el('p', {}, L('Проведите пальцем по сцене, чтобы вращать камеру. Сведите или разведите два пальца для масштаба. Нажмите на планету внизу, чтобы выбрать её; нажмите ещё раз, чтобы приблизить.', 'Drag across the scene to rotate the camera. Pinch with two fingers to zoom. Tap a planet below to select it; tap it again to focus.'))), section(L('На компьютере', 'On a computer'), el('p', {}, L('Мышь: вращение — перетаскивание, масштаб — колесо. Пробел — пауза, F — фокус, R — сброс камеры, O — орбиты, L — подписи, / — поиск, H — скрыть интерфейс.', 'Mouse: drag to rotate, scroll to zoom. Space — pause, F — focus, R — reset camera, O — orbits, L — labels, / — search, H — hide interface.'))), section(L('О симуляторе', 'About the simulator'), el('p', {}, L('Положения тел основаны на эфемеридах NASA/JPL Horizons. Физика рассчитывается в отдельном потоке. Размеры и расстояния физически точны; масштаб можно менять.', 'Body positions are based on NASA/JPL Horizons ephemerides. Physics runs in a separate worker. Sizes and distances are physically accurate; the view can be zoomed.'))));
  }

  private fullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else if (document.documentElement.requestFullscreen) void document.documentElement.requestFullscreen().catch(() => this.app.notify(L('Полный экран недоступен в этом браузере', 'Fullscreen is unavailable in this browser'), 'info'));
    else this.app.notify(L('Полный экран недоступен в этом браузере', 'Fullscreen is unavailable in this browser'), 'info');
  }

  private showContext(x: number, y: number, id: string | null): void {
    if (id) this.app.select(id);
    this.context.replaceChildren(button(L('Приблизить', 'Focus'), () => { if (id) this.app.select(id, { focus: true }); this.context.hidden = true; }, { icon: 'focus' }), button(L('Подробнее', 'Details'), () => { this.context.hidden = true; this.openInspector(); }, { icon: 'info' }));
    this.context.hidden = false; this.context.style.left = `${Math.min(x, innerWidth - 190)}px`; this.context.style.top = `${Math.min(y, innerHeight - 110)}px`;
  }

  private readonly keydown = (e: KeyboardEvent): void => { if (e.key === 'Escape') { if (!this.context.hidden) { this.context.hidden = true; return; } this.closeWindows(); } };
  private readonly outsideContext = (e: PointerEvent): void => { if (!this.context.hidden && !this.context.contains(e.target as Node)) this.context.hidden = true; };

  dispose(): void {
    this.closeWindows(); for (const clean of this.cleanups) clean(); this.observer.disconnect(); this.root.removeEventListener('click', this.handleClick); document.removeEventListener('keydown', this.keydown); document.removeEventListener('pointerdown', this.outsideContext); this.backdrop.remove(); this.context.remove(); this.hud.dispose(); this.labels.dispose(); this.time.dispose(); this.recorder.dispose(); this.bodyList?.dispose(); this.inspector?.dispose(); this.root.replaceChildren();
  }
}
