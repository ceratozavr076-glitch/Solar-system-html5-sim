import { PhysicsEngine } from './core/PhysicsEngine';
import { buildSystem } from './core/SystemFactory';
import { SettingsStore } from './app/Settings';
import { SceneManager } from './rendering/Scene';
import { add, lookRotation, normalize, scale, sub, mulMatVec, fromSpherical, type Vec3 } from './utils/math';
import { getLog } from './utils/logger';
const w = window as any;
const settings = new SettingsStore();
settings.update('graphics', { adaptiveResolution: false, antialias: 'fxaa', ssao: false, textureSize: 2048 });
const engine = new PhysicsEngine(); const sys = buildSystem(); engine.load(sys.bodies, sys.time);
const scene = new SceneManager(document.getElementById('c') as HTMLCanvasElement, settings);
scene.setBodies(engine.system.specs.map((s) => ({ ...s })));
w.scene = scene; w.settings = settings; w.engine = engine; w.THREE_LOG = getLog;
w.ready = scene.load((f, l) => { w.progress = f + l; }).then(() => true);
/** Кадр: цель, направление от цели (в осях эклиптики или тела) и расстояние в радиусах. */
w.shot = async (o: any) => {
  if (o.graphics) settings.update('graphics', o.graphics); if (o.overlays) settings.update('overlays', o.overlays);
  if (o.date) engine.advanceTo((Date.parse(o.date) / 1000 - 946727935.816));
  const snap = engine.advanceTo(engine.time).snapshot; scene.applySnapshot(snap);
  const b = scene.body(o.target)!; const sun = scene.body('sun')!;
  const toSun = normalize(sub(sun.position, b.position), { x: 1, y: 0, z: 0 });
  let d: Vec3;
  if (o.lon !== undefined) d = mulMatVec(b.matrix, fromSpherical(o.lon * Math.PI / 180, o.lat * Math.PI / 180));
  else { const side = normalize({ x: -toSun.y, y: toSun.x, z: 0 }); const a = (o.phase ?? 40) * Math.PI / 180; d = normalize(add(add(scale(toSun, Math.cos(a)), scale(side, Math.sin(a))), { x: 0, y: 0, z: o.up ?? 0.15 })); }
  const pos = add(b.position, scale(d, b.spec.radius * (o.distance ?? 3)));
  const look = o.look ? sub(scene.body(o.look)!.position, pos) : scale(d, -1);
  const pose = { position: pos, orientation: lookRotation(normalize(look), { x: 0, y: 0, z: 1 }), fov: (o.fov ?? 40) * Math.PI / 180, orthoHeight: o.ortho ?? null };
  for (let k = 0; k < (o.frames ?? 3); k++) { scene.render(pose, engine.time, 0.5, 0, o.target, new Set()); if (k === (o.frames ?? 3) - 1) w.image = (document.getElementById('c') as HTMLCanvasElement).toDataURL('image/jpeg', 0.9); await new Promise((r) => setTimeout(r, 30)); }
  return { stats: { ...scene.stats }, pixels: b.pixels, exposure: scene.frame!.exposure, log: getLog().slice(-5).map((e) => e.message) };
};
