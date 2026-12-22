/**
 * Октодерево Барнса — Хата с монопольным и квадрупольным членами.
 * Узлы хранятся в плоских типизированных массивах и переиспользуются между шагами.
 */
const LEAF = -1;
const EMPTY = -2;
const MAX_DEPTH = 48;

export class BarnesHutTree {
  private child = new Int32Array(8 * 1024);
  private body = new Int32Array(1024);
  /** cx, cy, cz, half, mu, mx, my, mz, qxx, qxy, qxz, qyy, qyz */
  private data = new Float64Array(13 * 1024);
  private count = 0;
  private stack = new Int32Array(4096);
  private next = new Int32Array(1024);

  constructor(private readonly theta: number, private readonly softening = 0) {}

  get nodeCount(): number { return this.count; }

  private ensure(): void {
    if (this.count < this.body.length) return;
    const size = this.body.length * 2;
    const child = new Int32Array(8 * size); child.set(this.child); this.child = child;
    const body = new Int32Array(size); body.set(this.body); this.body = body;
    const data = new Float64Array(13 * size); data.set(this.data); this.data = data;
  }

  private createNode(cx: number, cy: number, cz: number, half: number): number {
    this.ensure();
    const n = this.count++;
    this.child.fill(EMPTY, n * 8, n * 8 + 8);
    this.body[n] = EMPTY;
    const o = n * 13;
    this.data.fill(0, o, o + 13);
    this.data[o] = cx; this.data[o + 1] = cy; this.data[o + 2] = cz; this.data[o + 3] = half;
    return n;
  }

  /** Построение дерева по телам из списка indices. */
  build(indices: Int32Array, n: number, x: Float64Array, y: Float64Array, z: Float64Array, mu: Float64Array): void {
    this.count = 0;
    if (n === 0) return;
    if (this.next.length < x.length) this.next = new Int32Array(x.length);
    let lox = Infinity; let loy = Infinity; let loz = Infinity;
    let hix = -Infinity; let hiy = -Infinity; let hiz = -Infinity;
    for (let k = 0; k < n; k++) {
      const i = indices[k];
      lox = Math.min(lox, x[i]); hix = Math.max(hix, x[i]);
      loy = Math.min(loy, y[i]); hiy = Math.max(hiy, y[i]);
      loz = Math.min(loz, z[i]); hiz = Math.max(hiz, z[i]);
    }
    const half = Math.max(hix - lox, hiy - loy, hiz - loz, 1e-6) * 0.5000001;
    this.createNode((lox + hix) / 2, (loy + hiy) / 2, (loz + hiz) / 2, half);
    for (let k = 0; k < n; k++) this.insert(indices[k], x, y, z);
    this.summarize(0, x, y, z, mu, 0);
  }

  private insert(i: number, x: Float64Array, y: Float64Array, z: Float64Array): void {
    let node = 0;
    for (let depth = 0; ; depth++) {
      const o = node * 13;
      const cx = this.data[o]; const cy = this.data[o + 1]; const cz = this.data[o + 2]; const h = this.data[o + 3] / 2;
      const oct = (x[i] > cx ? 1 : 0) | (y[i] > cy ? 2 : 0) | (z[i] > cz ? 4 : 0);
      const slot = node * 8 + oct;
      const c = this.child[slot];
      const nx = cx + (oct & 1 ? h : -h); const ny = cy + (oct & 2 ? h : -h); const nz = cz + (oct & 4 ? h : -h);
      if (c === EMPTY) {
        const leaf = this.createNode(nx, ny, nz, h);
        this.child[slot] = leaf;
        this.body[leaf] = i;
        this.next[i] = LEAF;
        this.child[leaf * 8] = LEAF;
        return;
      }
      if (this.child[c * 8] !== LEAF) { node = c; continue; }
      if (depth >= MAX_DEPTH) {
        // Совпадающие координаты: добавляем тело в список листа.
        this.next[i] = this.body[c];
        this.body[c] = i;
        return;
      }
      // Лист занят: превращаем его во внутренний узел и вставляем прежнее тело заново.
      const old = this.body[c];
      this.body[c] = EMPTY;
      this.child.fill(EMPTY, c * 8, c * 8 + 8);
      const co = c * 13;
      const ch = this.data[co + 3] / 2;
      const oo = (x[old] > this.data[co] ? 1 : 0) | (y[old] > this.data[co + 1] ? 2 : 0) | (z[old] > this.data[co + 2] ? 4 : 0);
      const leaf = this.createNode(
        this.data[co] + (oo & 1 ? ch : -ch), this.data[co + 1] + (oo & 2 ? ch : -ch), this.data[co + 2] + (oo & 4 ? ch : -ch), ch,
      );
      this.child[c * 8 + oo] = leaf;
      this.body[leaf] = old;
      this.next[old] = LEAF;
      this.child[leaf * 8] = LEAF;
      node = c;
    }
  }

  /** Массы, центры масс и бесследовые квадруполи снизу вверх. */
  private summarize(node: number, x: Float64Array, y: Float64Array, z: Float64Array, mu: Float64Array, depth: number): void {
    const o = node * 13;
    let m = 0; let mx = 0; let my = 0; let mz = 0;
    if (this.child[node * 8] === LEAF) {
      for (let i = this.body[node]; i !== LEAF; i = this.next[i]) { m += mu[i]; mx += mu[i] * x[i]; my += mu[i] * y[i]; mz += mu[i] * z[i]; }
      if (m > 0) { mx /= m; my /= m; mz /= m; } else { const i = this.body[node]; mx = x[i]; my = y[i]; mz = z[i]; }
      this.data[o + 4] = m; this.data[o + 5] = mx; this.data[o + 6] = my; this.data[o + 7] = mz;
      return;
    }
    for (let k = 0; k < 8; k++) {
      const c = this.child[node * 8 + k];
      if (c < 0) continue;
      this.summarize(c, x, y, z, mu, depth + 1);
      const co = c * 13;
      const cm = this.data[co + 4];
      m += cm; mx += cm * this.data[co + 5]; my += cm * this.data[co + 6]; mz += cm * this.data[co + 7];
    }
    if (m > 0) { mx /= m; my /= m; mz /= m; } else { mx = this.data[o]; my = this.data[o + 1]; mz = this.data[o + 2]; }
    let qxx = 0; let qxy = 0; let qxz = 0; let qyy = 0; let qyz = 0;
    for (let k = 0; k < 8; k++) {
      const c = this.child[node * 8 + k];
      if (c < 0) continue;
      const co = c * 13;
      const cm = this.data[co + 4];
      const dx = this.data[co + 5] - mx; const dy = this.data[co + 6] - my; const dz = this.data[co + 7] - mz;
      const d2 = dx * dx + dy * dy + dz * dz;
      qxx += cm * (3 * dx * dx - d2) + this.data[co + 8];
      qxy += cm * 3 * dx * dy + this.data[co + 9];
      qxz += cm * 3 * dx * dz + this.data[co + 10];
      qyy += cm * (3 * dy * dy - d2) + this.data[co + 11];
      qyz += cm * 3 * dy * dz + this.data[co + 12];
    }
    this.data[o + 4] = m; this.data[o + 5] = mx; this.data[o + 6] = my; this.data[o + 7] = mz;
    this.data[o + 8] = qxx; this.data[o + 9] = qxy; this.data[o + 10] = qxz; this.data[o + 11] = qyy; this.data[o + 12] = qyz;
  }

  /**
   * Ускорение в точке (px, py, pz) от всех тел дерева, кроме skip; результат прибавляется к out[0..2],
   * потенциал −Σμ/r — к out[3].
   */
  accelerate(px: number, py: number, pz: number, skip: number, x: Float64Array, y: Float64Array, z: Float64Array, mu: Float64Array, out: Float64Array): void {
    if (this.count === 0) return;
    const theta2 = this.theta * this.theta;
    const eps2 = this.softening * this.softening;
    let top = 0;
    this.stack[top++] = 0;
    while (top > 0) {
      const node = this.stack[--top];
      const o = node * 13;
      const m = this.data[o + 4];
      if (this.child[node * 8] === LEAF) {
        for (let i = this.body[node]; i !== LEAF; i = this.next[i]) {
          if (i === skip || mu[i] === 0) continue;
          const dx = x[i] - px; const dy = y[i] - py; const dz = z[i] - pz;
          const r2 = dx * dx + dy * dy + dz * dz + eps2;
          if (r2 === 0) continue;
          const ir = 1 / Math.sqrt(r2);
          const k = mu[i] * ir * ir * ir;
          out[0] += k * dx; out[1] += k * dy; out[2] += k * dz; out[3] -= mu[i] * ir;
        }
        continue;
      }
      if (m === 0) continue;
      const dx = this.data[o + 5] - px; const dy = this.data[o + 6] - py; const dz = this.data[o + 7] - pz;
      const r2 = dx * dx + dy * dy + dz * dz;
      const size = this.data[o + 3] * 2;
      if (size * size < theta2 * r2) {
        const ir2 = 1 / (r2 + eps2);
        const ir = Math.sqrt(ir2);
        const ir5 = ir2 * ir2 * ir;
        const qxx = this.data[o + 8]; const qxy = this.data[o + 9]; const qxz = this.data[o + 10];
        const qyy = this.data[o + 11]; const qyz = this.data[o + 12]; const qzz = -qxx - qyy;
        const qx = qxx * dx + qxy * dy + qxz * dz;
        const qy = qxy * dx + qyy * dy + qyz * dz;
        const qz = qxz * dx + qyz * dy + qzz * dz;
        const rqr = qx * dx + qy * dy + qz * dz;
        const k = m * ir2 * ir + 2.5 * rqr * ir5 * ir2;
        out[0] += k * dx - qx * ir5; out[1] += k * dy - qy * ir5; out[2] += k * dz - qz * ir5;
        out[3] -= m * ir + 0.5 * rqr * ir5;
        continue;
      }
      if (top + 8 >= this.stack.length) { const s = new Int32Array(this.stack.length * 2); s.set(this.stack); this.stack = s; }
      for (let k = 0; k < 8; k++) { const c = this.child[node * 8 + k]; if (c >= 0) this.stack[top++] = c; }
    }
  }
}
