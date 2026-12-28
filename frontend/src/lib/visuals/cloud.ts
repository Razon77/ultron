/**
 * Cloud form: Ultron's cyberspace body from Avengers: Age of Ultron, as a full-stage look.
 *
 * Three layers, back to front:
 * - a cavern of data blocks: a few hundred wireframe cubes on a grid at several depths, stacked
 *   into maze-like walls toward the edges, drifting toward the viewer and sliding one cell at a
 *   time as if the data were being copied and rearranged;
 * - the entity: tendrils grown once, procedurally, from a central origin (a branching random
 *   walk in 3D with curl, like vessels or neurons), drawn as thin tapered filaments in
 *   perspective. Light pulses run along them, outward when Ultron speaks and inward when it
 *   listens, so the flow of information is visible. While thinking, every node snaps outward
 *   from the centre onto a cubic lattice with a small overshoot, and cross links weave in;
 * - the core: three geodesic shells around a dense bright centre.
 *
 * Conventions shared with looks.ts: colours only from frame.accent / deep / hot plus white;
 * phase weights through a two-stage exponential filter (~450 ms); voice envelope 60 ms attack,
 * 250 ms release; everything integrated with dt; reduced motion moves about a third as much and
 * never flashes; nothing allocated per frame (typed arrays, bucketed strokes, glow sprites drawn
 * with 'lighter'); the focal point sits in the centre column and everything under the side
 * panels, the header and the bottom controls is dimmed.
 */

import type { RGB, Visual, VisualFrame, VisualPhase, VisualSpec } from './types';

const TAU = Math.PI * 2;
const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (e0: number, e1: number, x: number) => {
  const u = clamp01((x - e0) / (e1 - e0));
  return u * u * (3 - 2 * u);
};
const finite = (x: number, fallback: number) => (Number.isFinite(x) ? x : fallback);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r: () => number) => (r() + r() + r() + r() - 2) * 1.7320508;

const PHASES: readonly VisualPhase[] = ['idle', 'listening', 'thinking', 'speaking'];
const IDLE = 0;
const LISTEN = 1;
const THINK = 2;
const SPEAK = 3;

/** eased phase weights, voice envelope and reduced-motion amount (same filter as looks.ts) */
class Motion {
  readonly w = new Float64Array(4);
  private readonly w1 = new Float64Array(4);
  level = 0;
  amt = 1;
  pulse = 1;
  private started = false;

  update(f: VisualFrame, dt: number) {
    let idx = PHASES.indexOf(f.phase);
    if (idx < 0) idx = IDLE;
    const lv = clamp01(finite(f.level, 0));
    if (!this.started) {
      this.started = true;
      for (let i = 0; i < 4; i++) this.w[i] = this.w1[i] = i === idx ? 1 : 0;
      this.level = lv;
      this.amt = f.reduced ? 0.35 : 1;
      this.pulse = f.reduced ? 0 : 1;
      return;
    }
    const e = ease(11, dt);
    for (let i = 0; i < 4; i++) {
      this.w1[i] += ((i === idx ? 1 : 0) - this.w1[i]) * e;
      this.w[i] += (this.w1[i] - this.w[i]) * e;
    }
    this.level += (lv - this.level) * ease(lv > this.level ? 1 / 0.06 : 1 / 0.25, dt);
    this.amt += ((f.reduced ? 0.35 : 1) - this.amt) * ease(4, dt);
    this.pulse += ((f.reduced ? 0 : 1) - this.pulse) * ease(4, dt);
  }
}

type Sprite = HTMLCanvasElement | OffscreenCanvas;

function makeCanvas(size: number): Sprite | null {
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const c = document.createElement('canvas');
      c.width = c.height = size;
      return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size, size);
  } catch {
    /* no canvas available */
  }
  return null;
}

const rgbStr = (c: RGB) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
const rgbaStr = (c: RGB, a: number) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.round(a * 1000) / 1000})`;

class Palette {
  private readonly key = new Float64Array(10).fill(-1);
  a: RGB = [0, 0, 0];
  d: RGB = [0, 0, 0];
  h: RGB = [0, 0, 0];
  /** deep, accent, hot as css strings, indexed by colour bucket */
  readonly css: string[] = ['rgb(0,0,0)', 'rgb(0,0,0)', 'rgb(0,0,0)'];
  bright = false;
  gain = 1;

  sync(f: VisualFrame): boolean {
    const k = this.key;
    const tone = f.tone === 'bright' ? 1 : 0;
    if (
      k[0] === f.accent[0] && k[1] === f.accent[1] && k[2] === f.accent[2] &&
      k[3] === f.deep[0] && k[4] === f.deep[1] && k[5] === f.deep[2] &&
      k[6] === f.hot[0] && k[7] === f.hot[1] && k[8] === f.hot[2] && k[9] === tone
    ) return false;
    k[0] = f.accent[0]; k[1] = f.accent[1]; k[2] = f.accent[2];
    k[3] = f.deep[0]; k[4] = f.deep[1]; k[5] = f.deep[2];
    k[6] = f.hot[0]; k[7] = f.hot[1]; k[8] = f.hot[2]; k[9] = tone;
    const fix = (c: RGB): RGB => [finite(c[0], 0), finite(c[1], 0), finite(c[2], 0)];
    this.a = fix(f.accent);
    this.d = fix(f.deep);
    this.h = fix(f.hot);
    this.css[0] = rgbStr(this.d);
    this.css[1] = rgbStr(this.a);
    this.css[2] = rgbStr(this.h);
    this.bright = tone === 1;
    this.gain = this.bright ? 1.4 : 1;
    return true;
  }
}

/** soft round glow: hot centre, accent body, deep fringe */
function glowSprite(p: Palette, size = 128): Sprite | null {
  const c = makeCanvas(size);
  const g = c?.getContext('2d') as CanvasRenderingContext2D | null | undefined;
  if (!c || !g) return null;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, rgbaStr(p.h, 1));
  grad.addColorStop(0.1, rgbaStr(p.h, 0.7));
  grad.addColorStop(0.28, rgbaStr(p.a, 0.28));
  grad.addColorStop(0.6, rgbaStr(p.d, 0.07));
  grad.addColorStop(1, rgbaStr(p.d, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** a small spark with a white centre, for pulse heads and pops */
function sparkSprite(p: Palette, size = 64): Sprite | null {
  const c = makeCanvas(size);
  const g = c?.getContext('2d') as CanvasRenderingContext2D | null | undefined;
  if (!c || !g) return null;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.08, rgbaStr(p.h, 0.85));
  grad.addColorStop(0.25, rgbaStr(p.a, 0.35));
  grad.addColorStop(0.55, rgbaStr(p.d, 0.08));
  grad.addColorStop(1, rgbaStr(p.d, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** soft annulus around the core: layered energy */
const RING_PEAK = 0.7;
function ringSprite(p: Palette, size = 256): Sprite | null {
  const c = makeCanvas(size);
  const g = c?.getContext('2d') as CanvasRenderingContext2D | null | undefined;
  if (!c || !g) return null;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, rgbaStr(p.d, 0));
  grad.addColorStop(0.4, rgbaStr(p.d, 0.04));
  grad.addColorStop(0.6, rgbaStr(p.d, 0.26));
  grad.addColorStop(RING_PEAK, rgbaStr(p.a, 0.4));
  grad.addColorStop(0.8, rgbaStr(p.d, 0.18));
  grad.addColorStop(1, rgbaStr(p.d, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** geodesic sphere: an icosahedron, optionally with every edge split once (42 vertices) */
function geodesic(split: boolean): { v: Float32Array; ea: Uint8Array; eb: Uint8Array } {
  const p = (1 + Math.sqrt(5)) / 2;
  const vs: number[][] = [
    [-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0],
    [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p],
    [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1],
  ];
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const edges = new Map<number, number>();
  const ea: number[] = [];
  const eb: number[] = [];
  const addEdge = (a: number, b: number) => {
    const key = a < b ? a * 256 + b : b * 256 + a;
    if (edges.has(key)) return;
    edges.set(key, ea.length);
    ea.push(a);
    eb.push(b);
  };
  if (!split) {
    for (const [a, b, c] of faces) { addEdge(a, b); addEdge(b, c); addEdge(c, a); }
  } else {
    const mid = new Map<number, number>();
    const m = (a: number, b: number) => {
      const key = a < b ? a * 256 + b : b * 256 + a;
      let i = mid.get(key);
      if (i === undefined) {
        i = vs.length;
        vs.push([(vs[a][0] + vs[b][0]) / 2, (vs[a][1] + vs[b][1]) / 2, (vs[a][2] + vs[b][2]) / 2]);
        mid.set(key, i);
      }
      return i;
    };
    for (const [a, b, c] of faces) {
      const ab = m(a, b), bc = m(b, c), ca = m(c, a);
      addEdge(a, ab); addEdge(ab, b); addEdge(b, bc); addEdge(bc, c); addEdge(c, ca); addEdge(ca, a);
      addEdge(ab, bc); addEdge(bc, ca); addEdge(ca, ab);
    }
  }
  const v = new Float32Array(vs.length * 3);
  vs.forEach((q, i) => {
    const l = Math.hypot(q[0], q[1], q[2]) || 1;
    v[i * 3] = q[0] / l;
    v[i * 3 + 1] = q[1] / l;
    v[i * 3 + 2] = q[2] / l;
  });
  return { v, ea: Uint8Array.from(ea), eb: Uint8Array.from(eb) };
}

// ------------------------------------------------------------------------------------------

const NA = 18; // primary tendrils
const MAXN = 2000; // tendril nodes (one segment each, to its parent)
const MAXL = 360; // weave links between branches of the same tendril
const NP = 28; // light pulses
const NPOP = 10; // angular pops
const MAXC = 250; // data cubes
// segment buckets: 6 alpha levels x 3 colours (deep, accent, hot) x 3 widths
const BA = [0.05, 0.1, 0.18, 0.32, 0.55, 0.85];
const NBA = BA.length;
const BW = [0.6, 0.95, 1.5];
const NB = NBA * 3 * BW.length;
const BC = [0.025, 0.05, 0.085, 0.13]; // cube alpha levels
const LATTICE = 0.095; // lattice cell, in units of the core radius R
const SHELL_RATE = [9, 5, 3]; // inner shells activate first

class CloudLook implements Visual {
  private W = 1;
  private H = 1;
  private dpr = 1;
  private cx = 0.5;
  private cy = 0.4;
  private hw = 0.5;
  private R = 100;
  private readonly m = new Motion();
  private readonly pal = new Palette();
  private glow: Sprite | null = null;
  private spark: Sprite | null = null;
  private ring: Sprite | null = null;
  private disposed = false;
  private sized = false;

  // tendril tree (rest shape in arm-local space, unit = R)
  private n = 0;
  private readonly rx = new Float32Array(MAXN);
  private readonly ry = new Float32Array(MAXN);
  private readonly rz = new Float32Array(MAXN);
  private readonly par = new Int16Array(MAXN);
  private readonly arm = new Uint8Array(MAXN);
  private readonly sN = new Float32Array(MAXN); // arc length from the core, 0..1 over the whole form
  private readonly sA = new Float32Array(MAXN); // arc length, 0..1 within its tendril
  private readonly thick = new Float32Array(MAXN);
  private readonly delay = new Float32Array(MAXN);
  private readonly wcls = new Uint8Array(MAXN);
  // per frame
  private readonly px = new Float32Array(MAXN);
  private readonly py = new Float32Array(MAXN);
  private readonly na = new Float32Array(MAXN); // base alpha incl. growth, depth and panel dimming
  private readonly bo = new Float32Array(MAXN); // pulse light
  private readonly heat = new Float32Array(MAXN);
  // weave links
  private nl = 0;
  private readonly la = new Uint16Array(MAXL);
  private readonly lb = new Uint16Array(MAXL);
  // bucketed drawing
  private readonly key = new Uint8Array(MAXN + MAXL);
  private readonly bCount = new Int32Array(NB + 1);
  private readonly bStart = new Int32Array(NB + 1);
  private readonly order = new Uint16Array(MAXN + MAXL);

  // tendrils
  private readonly aDir = new Float32Array(NA * 3);
  private readonly yaw = new Float32Array(NA);
  private readonly pitch = new Float32Array(NA);
  private readonly mat = new Float32Array(NA * 9);
  private readonly reach = new Float32Array(NA).fill(1);
  private readonly reachT = new Float32Array(NA).fill(1);
  private readonly ox = new Float32Array(NA); // split offset
  private readonly oy = new Float32Array(NA);
  private readonly oz = new Float32Array(NA);
  private readonly oxT = new Float32Array(NA);
  private readonly oyT = new Float32Array(NA);
  private readonly ozT = new Float32Array(NA);
  private readonly spT = new Float32Array(NA); // spear target and value
  private readonly spV = new Float32Array(NA);
  private readonly aPop = new Float32Array(NA); // brief angular snap of one tendril
  private readonly aSx = new Float32Array(NA); // projected spear tip direction (screen)
  private readonly aSy = new Float32Array(NA);
  private readonly rootX = new Float32Array(NA);
  private readonly rootY = new Float32Array(NA);
  private wither = -1;
  private split = -1;
  private splitEnd = 0;

  // pulses
  private readonly pS = new Float32Array(NP);
  private readonly pV = new Float32Array(NP);
  private readonly pStr = new Float32Array(NP);
  private readonly pW = new Float32Array(NP);
  private readonly pMask = new Int32Array(NP);
  private readonly live = new Int8Array(NP);
  private pNext = 0;
  // pops
  private readonly popN = new Int16Array(NPOP).fill(-1);
  private readonly popAge = new Float32Array(NPOP);
  private readonly popStr = new Float32Array(NPOP);
  private popNext = 0;

  // core shells
  private readonly shells = [geodesic(false), geodesic(true), geodesic(true)];
  private readonly shellR = [0.085, 0.15, 0.235];
  private readonly shA = new Float32Array(3);
  private readonly rip = new Float32Array(3);
  private readonly shRot = new Float32Array(6);
  private readonly shX = new Float32Array(42);
  private readonly shY = new Float32Array(42);
  private readonly shZ = new Float32Array(42);

  // data cubes (x, y in px at depth 1 relative to the centre, z = depth)
  private nc = 0;
  private cell = 60;
  private cubeDim = 1;
  private readonly cX = new Float32Array(MAXC);
  private readonly cY = new Float32Array(MAXC);
  private readonly cZ = new Float32Array(MAXC);
  private readonly cS = new Float32Array(MAXC);
  private readonly cMv = new Float32Array(MAXC).fill(-1);
  private readonly cDx = new Float32Array(MAXC);
  private readonly cDy = new Float32Array(MAXC);
  private readonly cKey = new Uint8Array(MAXC);
  private static readonly ZMIN = 1.25;
  private static readonly ZMAX = 7.5;

  // clocks and state
  private clock = 0;
  private ph = 0; // organic drift phase (slowed by reduced motion)
  private phR = 0; // refraction band phase
  private spin = 0;
  private flow = 0;
  private camX = 0;
  private camY = 0;
  private coreKick = 0;
  private lvPrev = 0;
  private peakCool = 0;
  private listenAcc = 0;
  private thinkAcc = 0;
  private cubeAcc = 0;
  private nextIdlePulse = 2;
  private nextPing = 6;
  private nextWither = 9;
  private nextSplit = 2.5;
  private readonly rand = rng(0xc10d5);

  constructor(private readonly ctx: CanvasRenderingContext2D) {
    this.grow();
    for (let k = 0; k < NP; k++) this.live[k] = 0;
  }

  // ---------------------------------------------------------------------------- generation

  /** grow the tendrils once: a branching random walk with curl from the centre outward */
  private grow() {
    const r = rng(0x0a9e1);
    const sArc = new Float32Array(MAXN);
    let n = 0;
    const add = (x: number, y: number, z: number, p: number, a: number, s: number) => {
      this.rx[n] = x; this.ry[n] = y; this.rz[n] = z;
      this.par[n] = p; this.arm[n] = a; sArc[n] = s;
      return n++;
    };
    type Branch = { i: number; dx: number; dy: number; dz: number; budget: number; gen: number; step: number };
    for (let a = 0; a < NA; a++) {
      // fibonacci directions, squashed in depth so most tendrils spread across the screen
      const k = (a + 0.5) / NA;
      const phi = Math.acos(1 - 2 * k);
      const th = Math.PI * (1 + Math.sqrt(5)) * a + 0.4;
      let dx = Math.cos(th) * Math.sin(phi);
      let dy = Math.cos(phi) * 0.85;
      let dz = Math.sin(th) * Math.sin(phi) * 0.6;
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l; dy /= l; dz /= l;
      this.aDir[a * 3] = dx; this.aDir[a * 3 + 1] = dy; this.aDir[a * 3 + 2] = dz;
      const armEnd = Math.min(MAXN, Math.floor((MAXN * (a + 1)) / NA));
      const root = add(dx * 0.05, dy * 0.05, dz * 0.05, -1, a, 0);
      const stack: Branch[] = [{ i: root, dx, dy, dz, budget: 0.95 + r() * 0.3, gen: 0, step: 0.032 }];
      while (stack.length && n < armEnd) {
        const b = stack.pop() as Branch;
        let { dx: ux, dy: uy, dz: uz, budget, step } = b;
        let x = this.rx[b.i], y = this.ry[b.i], z = this.rz[b.i];
        let s = sArc[b.i];
        let p = b.i;
        // a persistent curl direction makes each branch bend like a vessel, not wander like noise
        let qx = gauss(r), qy = gauss(r), qz = gauss(r);
        while (budget > 0 && n < armEnd) {
          const dq = qx * ux + qy * uy + qz * uz;
          qx -= dq * ux; qy -= dq * uy; qz -= dq * uz;
          const ql = Math.hypot(qx, qy, qz) || 1;
          qx /= ql; qy /= ql; qz /= ql;
          const pl = Math.hypot(x, y, z) || 1;
          ux += qx * 0.11 + gauss(r) * 0.1 + (x / pl) * 0.07;
          uy += qy * 0.11 + gauss(r) * 0.1 + (y / pl) * 0.07;
          uz += qz * 0.11 + gauss(r) * 0.1 + (z / pl) * 0.07;
          const ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul; uy /= ul; uz /= ul;
          qx += gauss(r) * 0.25; qy += gauss(r) * 0.25; qz += gauss(r) * 0.25;
          x += ux * step; y += uy * step; z += uz * step;
          if (Math.hypot(x, y * 1.05, z) > 1.22) break;
          s += step;
          p = add(x, y, z, p, a, s);
          budget -= step;
          step *= 0.99;
          const pBranch = b.gen === 0 ? 0.2 : b.gen === 1 ? 0.15 : 0.1;
          if (b.gen < 5 && budget > 0.07 && r() < pBranch) {
            // child turns 25-55 degrees around a random axis perpendicular to the parent
            let ax = gauss(r), ay = gauss(r), az = gauss(r);
            const d = ax * ux + ay * uy + az * uz;
            ax -= d * ux; ay -= d * uy; az -= d * uz;
            const al = Math.hypot(ax, ay, az) || 1;
            ax /= al; ay /= al; az /= al;
            const ang = 0.45 + r() * 0.5;
            const c = Math.cos(ang), sn = Math.sin(ang);
            // rotate u around axis a (a is perpendicular to u): u cos + (a x u) sin
            const cx = ay * uz - az * uy, cy = az * ux - ax * uz, cz = ax * uy - ay * ux;
            stack.push({
              i: p,
              dx: ux * c + cx * sn,
              dy: uy * c + cy * sn,
              dz: uz * c + cz * sn,
              budget: budget * (0.4 + r() * 0.35),
              gen: b.gen + 1,
              step: step * 0.92,
            });
          }
        }
      }
    }
    this.n = n;
    // descendant counts give the thickness (vessels thin out as they divide)
    const desc = new Float32Array(n);
    for (let i = n - 1; i >= 0; i--) if (this.par[i] >= 0) desc[this.par[i]] += desc[i] + 1;
    const armMax = new Float32Array(NA);
    const armDesc = new Float32Array(NA);
    let sMax = 0;
    for (let i = 0; i < n; i++) {
      const a = this.arm[i];
      if (sArc[i] > armMax[a]) armMax[a] = sArc[i];
      if (desc[i] > armDesc[a]) armDesc[a] = desc[i];
      if (sArc[i] > sMax) sMax = sArc[i];
    }
    for (let i = 0; i < n; i++) {
      const a = this.arm[i];
      this.sN[i] = sArc[i] / (sMax || 1);
      this.sA[i] = sArc[i] / (armMax[a] || 1);
      const t = clamp01(Math.pow((desc[i] + 1) / (armDesc[a] + 1), 0.42));
      this.thick[i] = t;
      this.wcls[i] = t > 0.5 ? 2 : t > 0.22 ? 1 : 0;
      this.delay[i] = this.sA[i] * 0.65 + r() * 0.35;
    }
    // weave links: close points on different branches of the same tendril
    let nl = 0;
    for (let i = 0; i < n && nl < MAXL; i++) {
      if (r() > 0.5) continue;
      let best = -1;
      let bestD = 0.13 * 0.13;
      for (let j = i + 1; j < n; j++) {
        if (this.arm[j] !== this.arm[i]) break; // nodes of one tendril are contiguous
        if (this.par[j] === i || this.par[i] === j) continue;
        if (Math.abs(sArc[i] - sArc[j]) < 0.12) continue;
        const d = (this.rx[i] - this.rx[j]) ** 2 + (this.ry[i] - this.ry[j]) ** 2 + (this.rz[i] - this.rz[j]) ** 2;
        if (d < bestD) { bestD = d; best = j; }
      }
      if (best >= 0) {
        this.la[nl] = i;
        this.lb[nl] = best;
        nl++;
      }
    }
    this.nl = nl;
  }

  /** the cavern: cubes on a grid at a few depths, in maze-like runs, denser toward the edges */
  private buildCubes() {
    const r = rng(0xb10c5);
    const { W, H } = this;
    const g = (this.cell = Math.max(30, Math.min(64, Math.min(W, H) * 0.075)));
    const levels = [1.45, 2.0, 2.7, 3.6, 4.8, 6.3];
    // fewer and fainter blocks on small screens, where there are no side panels to sit under
    const cap = Math.round(MAXC * Math.max(0.45, Math.min(1, (W * H) / (1440 * 900))));
    this.cubeDim = W >= 900 ? 1 : 0.7;
    let nc = 0;
    const seen = new Set<number>();
    const halfW = W / 2 + g;
    const halfH = H / 2 + g;
    let guard = 0;
    while (nc < cap && guard++ < 6000) {
      const li = Math.floor(r() * levels.length);
      const z = levels[li];
      // pick a start cell, biased away from the centre column
      const sx = (r() * 2 - 1) * halfW;
      const sy = (r() * 2 - 1) * halfH;
      const ex = Math.abs(sx) / halfW;
      const ey = Math.abs(sy) / halfH;
      const edge = Math.max(smoothstep(0.2, 0.95, ex), smoothstep(0.55, 1, ey) * 0.8);
      if (r() > 0.22 + 0.78 * edge) continue;
      let ix = Math.round((sx * z) / g);
      let iy = Math.round((sy * z) / g);
      const horiz = r() < 0.55;
      const run = 2 + Math.floor(r() * 5);
      for (let k = 0; k < run && nc < cap; k++) {
        const key = (li * 4096 + (ix + 2048)) * 4096 + (iy + 2048);
        if (!seen.has(key)) {
          seen.add(key);
          this.cX[nc] = ix * g;
          this.cY[nc] = iy * g;
          this.cZ[nc] = z + (r() - 0.5) * 0.06;
          this.cS[nc] = g * (0.78 + r() * 0.12);
          this.cMv[nc] = -1;
          nc++;
        }
        if (horiz) ix += 1;
        else iy += 1;
        if (r() < 0.25) {
          // a turn makes it read as a maze wall rather than a bar
          if (horiz) iy += r() < 0.5 ? 1 : -1;
          else ix += r() < 0.5 ? 1 : -1;
        }
      }
    }
    this.nc = nc;
  }

  // ---------------------------------------------------------------------------- Visual

  resize(width: number, height: number, dpr: number) {
    this.W = Math.max(1, finite(width, 1));
    this.H = Math.max(1, finite(height, 1));
    this.dpr = Math.max(0.5, finite(dpr, 1));
    this.cx = this.W / 2;
    this.cy = this.H * 0.4;
    this.hw = this.W >= 900 ? Math.max(220, (this.W - 760) / 2) : this.W / 2;
    this.R = Math.max(40, Math.min(this.hw * 0.95, this.H * 0.33));
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.sized = true;
    this.buildCubes();
  }

  draw(f: VisualFrame) {
    if (this.disposed) return;
    if (!this.sized) {
      const c = this.ctx.canvas as HTMLCanvasElement | undefined;
      const d = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
      this.resize(c && c.width ? c.width / d : 1440, c && c.height ? c.height / d : 900, d);
    }
    const dt = clamp01(finite(f.dt, 0) * 10) / 10;
    this.m.update(f, dt);
    if (this.pal.sync(f)) {
      this.glow = glowSprite(this.pal);
      this.spark = sparkSprite(this.pal);
      this.ring = ringSprite(this.pal);
    }
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.render(dt);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  dispose() {
    this.disposed = true;
    this.glow = null;
    this.spark = null;
    this.ring = null;
  }

  // ---------------------------------------------------------------------------- helpers

  /** 1 in the centre column, `floor` under the side panels, the header and the bottom controls */
  private mask(x: number, y: number, floor: number) {
    const d = Math.abs(x - this.cx);
    const side = 1 - (1 - floor) * smoothstep(this.hw * 0.8, this.hw * 1.5, d);
    const top = 1 - (1 - floor) * (1 - smoothstep(this.H * 0.04, this.H * 0.14, y));
    const bottom = 1 - (1 - floor) * smoothstep(this.H * 0.7, this.H * 0.86, y);
    return side * top * bottom;
  }

  private sprite(s: Sprite | null, x: number, y: number, size: number, alpha: number) {
    if (!s || !(alpha > 0.003) || !(size > 0)) return;
    this.ctx.globalAlpha = clamp01(alpha);
    this.ctx.drawImage(s, x - size / 2, y - size / 2, size, size);
  }

  private pulse(out: boolean, mask: number, str: number, speed: number, width: number) {
    const k = this.pNext;
    this.pNext = (k + 1) % NP;
    this.live[k] = 1;
    this.pS[k] = out ? -0.02 : 1.02;
    this.pV[k] = out ? speed : -speed;
    this.pStr[k] = str;
    this.pW[k] = width;
    this.pMask[k] = mask;
  }

  private pop(node: number, str: number) {
    if (node < 0 || node >= this.n) return;
    const k = this.popNext;
    this.popNext = (k + 1) % NPOP;
    this.popN[k] = node;
    this.popAge[k] = 0;
    this.popStr[k] = str;
    this.aPop[this.arm[node]] = Math.max(this.aPop[this.arm[node]], str);
  }

  /** a node out in the branches of tendril a (or any), for pops */
  private tipNode(a = -1) {
    for (let tries = 0; tries < 12; tries++) {
      const i = Math.floor(this.rand() * this.n);
      if ((a < 0 || this.arm[i] === a) && this.sA[i] > 0.35 && this.reach[this.arm[i]] > 0.6) return i;
    }
    return -1;
  }

  private randomMask(p: number) {
    let mk = 0;
    for (let a = 0; a < NA; a++) if (this.rand() < p) mk |= 1 << a;
    return mk || 1 << Math.floor(this.rand() * NA);
  }

  // ---------------------------------------------------------------------------- frame

  private render(dt: number) {
    const { ctx, m, pal } = this;
    const w = m.w;
    const amt = m.amt;
    const calm = m.pulse; // 0 with reduced motion: no flashing
    const gain = pal.gain;
    const lv = m.level;
    const lvL = lv * w[LISTEN];
    const lvS = lv * w[SPEAK];
    const R = this.R;
    const cx = this.cx;
    const cy = this.cy;
    const n = this.n;
    const rand = this.rand;

    this.clock += dt;
    const clock = this.clock;
    this.ph += dt * amt;
    this.phR += dt * (0.25 + 0.5 * w[THINK]) * amt;
    this.spin += (w[IDLE] * 0.035 + w[LISTEN] * 0.03 + w[THINK] * 0.11 + w[SPEAK] * 0.05) * amt * dt;
    this.flow += (0.018 + w[THINK] * 0.2 + w[SPEAK] * 0.02 + w[LISTEN] * 0.01) * amt * dt;
    this.coreKick *= Math.exp(-dt * 2.6);
    const ph = this.ph;

    // -------------------------------------------------------------- events
    // idle: a slow pulse now and then, a rare ping, and one tendril withering and regrowing
    if (w[IDLE] > 0.5) {
      if (clock > this.nextIdlePulse) {
        this.pulse(true, 1 << Math.floor(rand() * NA), 0.3 + 0.15 * rand(), 0.32, 0.05);
        this.nextIdlePulse = clock + 2.8 + rand() * 3.5;
      }
      if (clock > this.nextPing) {
        if (calm > 0.5) this.pop(this.tipNode(), 0.45);
        this.nextPing = clock + 7 + rand() * 6;
      }
      if (clock > this.nextWither && this.wither < 0) {
        const a = Math.floor(rand() * NA);
        if (a !== this.split) {
          this.wither = a;
          this.reachT[a] = 0.06;
        }
        this.nextWither = clock + 11 + rand() * 7;
      }
    } else {
      this.nextIdlePulse = Math.max(this.nextIdlePulse, clock + 1.5);
    }
    if (this.wither >= 0) {
      const a = this.wither;
      if (this.reachT[a] < 0.5 && this.reach[a] < 0.1) {
        // fully withered: it regrows somewhere else
        this.yaw[a] = (rand() * 2 - 1) * 0.9;
        this.pitch[a] = (rand() * 2 - 1) * 0.6;
        this.reachT[a] = 1;
      } else if (this.reachT[a] > 0.5 && this.reach[a] > 0.97) {
        this.wither = -1;
      }
      if (w[IDLE] < 0.3) this.reachT[a] = 1; // a phase change cancels the withering
    }

    // listening: information flows inward, faster and brighter with the voice
    if (w[LISTEN] > 0.05) {
      this.listenAcc += dt * w[LISTEN] * (1.4 + 7 * lvL);
      while (this.listenAcc >= 1) {
        this.listenAcc -= 1;
        const mk = (1 << Math.floor(rand() * NA)) | (rand() < 0.5 ? 1 << Math.floor(rand() * NA) : 0);
        this.pulse(false, mk, 0.35 + 0.55 * lvL, 0.55 + 0.5 * lvL, 0.045);
      }
    } else this.listenAcc = 0;

    // thinking: signals both ways through the lattice, and a fragment migrates out and back
    if (w[THINK] > 0.05) {
      this.thinkAcc += dt * w[THINK] * 5.5;
      while (this.thinkAcc >= 1) {
        this.thinkAcc -= 1;
        this.pulse(rand() < 0.6, 1 << Math.floor(rand() * NA), 0.5 + 0.3 * rand(), 0.9 + 0.5 * rand(), 0.035);
      }
      if (w[THINK] > 0.6 && this.split < 0 && clock > this.nextSplit) {
        const a = Math.floor(rand() * NA);
        if (a !== this.wither) {
          this.split = a;
          this.splitEnd = clock + 1.7 + rand() * 0.6;
          const d = 0.4 + rand() * 0.15;
          this.oxT[a] = this.aDir[a * 3] * d + (rand() - 0.5) * 0.25;
          this.oyT[a] = this.aDir[a * 3 + 1] * d * 0.7;
          this.ozT[a] = this.aDir[a * 3 + 2] * d;
        }
      }
    } else this.thinkAcc = 0;
    if (this.split >= 0) {
      const a = this.split;
      if (clock > this.splitEnd || w[THINK] < 0.4) {
        this.oxT[a] = this.oyT[a] = this.ozT[a] = 0;
        if (Math.abs(this.ox[a]) + Math.abs(this.oy[a]) + Math.abs(this.oz[a]) < 0.01) {
          this.split = -1;
          this.nextSplit = clock + 3.2 + rand() * 3;
          this.coreKick += 0.3 * calm + 0.1; // the fragment rejoins
        }
      }
    }

    // speaking: each syllable fires light out from the core; strong peaks throw spears
    this.peakCool -= dt;
    const rise = lvS - this.lvPrev;
    this.lvPrev += (lvS - this.lvPrev) * ease(7, dt);
    if (w[SPEAK] > 0.3 && this.peakCool <= 0 && lvS > 0.12 && (rise > 0.05 || this.peakCool < -0.7)) {
      this.peakCool = 0.17;
      this.pulse(true, this.randomMask(0.35 + 0.4 * lvS), 0.45 + 0.6 * lvS, 0.75 + 0.6 * lvS, 0.05);
      this.rip[0] += (0.35 + 0.65 * lvS) * (0.4 + 0.6 * calm);
      this.coreKick += 0.25 * lvS * (0.3 + 0.7 * calm);
      if (calm > 0.5) {
        this.pop(this.tipNode(), 0.5 + 0.5 * lvS);
        if (lvS > 0.6 && rand() < 0.55) {
          const a = Math.floor(rand() * NA);
          if (this.reach[a] > 0.7 && a !== this.split) this.spT[a] = 0.6 + 0.4 * lvS;
        }
      }
    }

    // -------------------------------------------------------------- tendril state
    for (let a = 0; a < NA; a++) {
      const target = this.reachT[a];
      this.reach[a] += (target - this.reach[a]) * ease(target < this.reach[a] ? 0.9 : 0.7, dt);
      this.ox[a] += (this.oxT[a] - this.ox[a]) * ease(3.2, dt);
      this.oy[a] += (this.oyT[a] - this.oy[a]) * ease(3.2, dt);
      this.oz[a] += (this.ozT[a] - this.oz[a]) * ease(3.2, dt);
      this.spT[a] = Math.max(0, this.spT[a] - dt * 2.4);
      this.spV[a] += (this.spT[a] - this.spV[a]) * ease(this.spT[a] > this.spV[a] ? 20 : 4.5, dt);
      this.aPop[a] *= Math.exp(-dt * 7);
      if (calm < 0.5) this.aPop[a] = this.spT[a] = 0;
      // slow sway, then this tendril's own rotation
      const wob = 0.45 + 0.55 * amt;
      const yw = this.yaw[a] + 0.1 * wob * Math.sin(ph * 0.13 + a * 1.9);
      const pt = this.pitch[a] + 0.08 * wob * Math.sin(ph * 0.11 + a * 2.3);
      const cyw = Math.cos(yw), syw = Math.sin(yw), cp = Math.cos(pt), sp = Math.sin(pt);
      const o = a * 9;
      // Ry(yaw) * Rx(pitch)
      this.mat[o] = cyw; this.mat[o + 1] = syw * sp; this.mat[o + 2] = syw * cp;
      this.mat[o + 3] = 0; this.mat[o + 4] = cp; this.mat[o + 5] = -sp;
      this.mat[o + 6] = -syw; this.mat[o + 7] = cyw * sp; this.mat[o + 8] = cyw * cp;
    }

    // global pose
    const breath = 1 - 0.07 * w[IDLE] * (0.5 + 0.5 * Math.sin(ph * 0.42));
    const lat = w[THINK];
    const tight = 1 - 0.3 * lat;
    const outward = 1 + 0.06 * w[LISTEN] + 0.08 * lvL * amt + 0.05 * lvS * amt;
    const lean = (0.32 + 0.25 * lvL) * w[LISTEN] * (0.4 + 0.6 * amt);
    const noiseA = (0.045 * w[IDLE] + 0.03 * w[LISTEN] + 0.006 * w[THINK] + 0.035 * w[SPEAK]) * (0.5 + 0.5 * amt);
    const ry = this.spin;
    const cr = Math.cos(ry), sr = Math.sin(ry);
    const tilt = 0.3 + 0.06 * Math.sin(ph * 0.07);
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const fov = 3;
    const phaseGain = (0.8 * w[IDLE] + 1.0 * w[LISTEN] + 1.1 * w[THINK] + 0.95 * w[SPEAK] + 0.3 * lvS * (0.4 + 0.6 * calm)) * gain;
    const popOn = calm > 0.5;

    // -------------------------------------------------------------- pulses
    let nLive = 0;
    for (let k = 0; k < NP; k++) {
      if (!this.live[k]) continue;
      this.pS[k] += this.pV[k] * (0.45 + 0.55 * amt) * dt;
      this.pStr[k] *= Math.exp(-dt * 0.35);
      if (this.pV[k] < 0 && this.pS[k] < 0.02) {
        this.coreKick += this.pStr[k] * 0.35; // what was heard arrives at the core
        this.live[k] = 0;
      } else if (this.pS[k] > 1.12 || this.pStr[k] < 0.03) this.live[k] = 0;
      else nLive++;
    }

    // -------------------------------------------------------------- tendril nodes
    const px = this.px, py = this.py;
    const pulseLight = 0.55 + 0.45 * calm;
    for (let i = 0; i < n; i++) {
      const a = this.arm[i];
      const s = this.sA[i];
      const lx = this.rx[i], ly = this.ry[i], lz = this.rz[i];
      // organic drift: coherent waves through the rest shape, bigger toward the tips
      const amp = noiseA * (0.2 + s);
      let x = lx + amp * Math.sin(ph * 0.6 + lz * 3.1 + ly * 1.3);
      let y = ly + amp * Math.sin(ph * 0.5 + lx * 2.7 + 1.7);
      let z = lz + amp * Math.sin(ph * 0.7 + ly * 2.9 + 0.6);
      // this tendril's rotation, split offset, reach and lean
      const o = a * 9;
      const mt = this.mat;
      let wx = mt[o] * x + mt[o + 1] * y + mt[o + 2] * z;
      let wy = mt[o + 3] * x + mt[o + 4] * y + mt[o + 5] * z;
      let wz = mt[o + 6] * x + mt[o + 7] * y + mt[o + 8] * z;
      const sc = outward * tight;
      wx = wx * sc + this.ox[a];
      wy = wy * sc + this.oy[a];
      wz = wz * sc + this.oz[a] - lean * s * s;
      // lattice: nodes snap onto cubic cells from the centre outward, overshooting a little
      let u = clamp01((lat * 1.35 - this.delay[i]) / 0.35);
      if (this.aPop[a] > 0.02) u = Math.max(u, this.aPop[a] * (this.delay[i] > 0.5 ? 1 : 0.6));
      if (u > 0) {
        const q = u - 1;
        let b = popOn ? 1 + 2.70158 * q * q * q + 1.70158 * q * q : u * u * (3 - 2 * u);
        b *= 1 - 0.4 * smoothstep(0.75, 1, s); // the finest tips stay a little organic
        const qx = Math.round(wx / LATTICE) * LATTICE;
        const qy = Math.round(wy / LATTICE) * LATTICE;
        const qz = Math.round(wz / LATTICE) * LATTICE;
        wx += (qx - wx) * b;
        wy += (qy - wy) * b;
        wz += (qz - wz) * b;
      }
      // camera
      const x1 = wx * cr + wz * sr;
      const z1 = -wx * sr + wz * cr;
      const y2 = wy * ct - z1 * st;
      const z2 = wy * st + z1 * ct;
      const p = fov / (fov + Math.max(-2.2, z2));
      const sx = cx + x1 * R * p;
      const sy = cy + y2 * R * p;
      px[i] = sx;
      py[i] = sy;
      const grown = clamp01((this.reach[a] * breath - s) * 9);
      const depth = 0.38 + 0.62 * clamp01(0.55 - z2 * 0.55);
      this.na[i] = grown * depth * this.mask(sx, sy, 0.16);
      // pulses: a bright head with a longer tail behind it
      let bo = 0;
      if (nLive > 0) {
        const sn = this.sN[i];
        const bit = 1 << a;
        for (let k = 0; k < NP; k++) {
          if (!this.live[k] || !(this.pMask[k] & bit)) continue;
          let d = (sn - this.pS[k]) / this.pW[k];
          if (this.pV[k] > 0 ? d < 0 : d > 0) d *= 0.3; // tail
          if (d > -3.2 && d < 3.2) bo += this.pStr[k] * Math.exp(-d * d);
        }
      }
      this.bo[i] = bo * pulseLight;
      this.heat[i] = 0.32 * this.thick[i] + 0.22 * Math.sin(this.sN[i] * 10 - this.phR * 3 + a * 1.7) + 0.25 * lat;
    }

    // projected tendril roots and spear directions
    for (let a = 0; a < NA; a++) {
      const o = a * 9;
      const mt = this.mat;
      const dx = this.aDir[a * 3], dy = this.aDir[a * 3 + 1], dz = this.aDir[a * 3 + 2];
      const wx = mt[o] * dx + mt[o + 1] * dy + mt[o + 2] * dz;
      const wy = mt[o + 3] * dx + mt[o + 4] * dy + mt[o + 5] * dz;
      const wz = mt[o + 6] * dx + mt[o + 7] * dy + mt[o + 8] * dz;
      const x1 = wx * cr + wz * sr;
      const z1 = -wx * sr + wz * cr;
      const y2 = wy * ct - z1 * st;
      this.aSx[a] = x1;
      this.aSy[a] = y2;
      const bx = this.ox[a], by = this.oy[a], bz = this.oz[a];
      const bx1 = bx * cr + bz * sr;
      const bz1 = -bx * sr + bz * cr;
      const by2 = by * ct - bz1 * st;
      const bz2 = by * st + bz1 * ct;
      const p = fov / (fov + bz2);
      this.rootX[a] = cx + bx1 * R * p;
      this.rootY[a] = cy + by2 * R * p;
    }

    // -------------------------------------------------------------- background: data cubes
    this.drawCubes(dt, gain, amt, calm);

    // refracted light deep in the cavern: two slow, faint washes
    if (this.glow) {
      const hz = (0.05 + 0.03 * w[THINK]) * gain;
      this.sprite(this.glow, cx + Math.sin(ph * 0.05) * R * 0.9, cy + Math.cos(ph * 0.041) * R * 0.5, R * 3.2, hz * 0.6);
      this.sprite(this.glow, cx - Math.sin(ph * 0.037 + 1) * R * 0.7, cy + Math.sin(ph * 0.03) * R * 0.6, R * 2.4, hz * 0.45);
    }

    // core light behind the filaments
    const cond = 1 - 0.28 * w[THINK] + 0.05 * w[LISTEN];
    const kick = Math.min(1.2, this.coreKick);
    this.sprite(this.glow, cx, cy, R * (0.95 + 0.25 * lvS * amt) * cond, (0.2 + 0.12 * w[THINK] + 0.14 * kick + 0.1 * lv * calm) * gain);

    // -------------------------------------------------------------- tendrils
    // trunk underlay: a wide, faint stroke along the thick vessels reads as bloom
    ctx.strokeStyle = pal.css[0];
    ctx.lineWidth = 4.5;
    ctx.globalAlpha = clamp01((0.16 + 0.12 * lvS * calm + 0.06 * lat) * gain);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p = this.par[i];
      if (p < 0 || this.thick[i] < 0.42 || this.na[i] < 0.2) continue;
      ctx.moveTo(px[p], py[p]);
      ctx.lineTo(px[i], py[i]);
    }
    ctx.stroke();

    // bucket every segment by alpha, colour and width
    const key = this.key;
    const cnt = this.bCount;
    cnt.fill(0);
    for (let i = 0; i < n; i++) {
      key[i] = 255;
      if (this.par[i] < 0) continue;
      const base = this.na[i];
      if (base <= 0.01) continue;
      const v = (0.14 + 0.58 * this.thick[i]) * base * phaseGain + this.bo[i] * 0.85 * base;
      if (v < BA[0] * 0.55) continue;
      let k = 0;
      while (k < NBA - 1 && v > (BA[k] + BA[k + 1]) * 0.5) k++;
      const h = this.heat[i] + this.bo[i] * 1.1;
      const col = h < 0.14 ? 0 : h < 0.78 ? 1 : 2;
      const kk = (this.wcls[i] * 3 + col) * NBA + k;
      key[i] = kk;
      cnt[kk]++;
    }
    // weave links: faint anastomoses at rest, a woven lattice while thinking
    const weave = (0.1 + 0.9 * lat) * phaseGain;
    for (let l = 0; l < this.nl; l++) {
      const j = n + l;
      key[j] = 255;
      if (weave < 0.02) continue;
      const a = this.la[l], b = this.lb[l];
      const v = Math.min(this.na[a], this.na[b]) * 0.55 * weave + (this.bo[a] + this.bo[b]) * 0.3 * Math.min(this.na[a], this.na[b]);
      if (v < BA[0] * 0.55) continue;
      let k = 0;
      while (k < NBA - 1 && v > (BA[k] + BA[k + 1]) * 0.5) k++;
      const kk = (0 * 3 + (lat > 0.5 ? 1 : 0)) * NBA + k;
      key[j] = kk;
      cnt[kk]++;
    }
    const total = n + this.nl;
    let acc = 0;
    for (let k = 0; k < NB; k++) {
      this.bStart[k] = acc;
      acc += cnt[k];
    }
    this.bStart[NB] = acc;
    for (let k = 0; k < NB; k++) cnt[k] = this.bStart[k];
    for (let j = 0; j < total; j++) {
      const kk = key[j];
      if (kk !== 255) this.order[cnt[kk]++] = j;
    }
    for (let kk = 0; kk < NB; kk++) {
      const s0 = this.bStart[kk];
      const s1 = this.bStart[kk + 1];
      if (s1 <= s0) continue;
      const k = kk % NBA;
      const col = Math.floor(kk / NBA) % 3;
      const wc = Math.floor(kk / (NBA * 3));
      ctx.strokeStyle = pal.css[col];
      ctx.lineWidth = BW[wc];
      ctx.globalAlpha = clamp01(BA[k]);
      ctx.beginPath();
      for (let q = s0; q < s1; q++) {
        const j = this.order[q];
        if (j < n) {
          const p = this.par[j];
          ctx.moveTo(px[p], py[p]);
          ctx.lineTo(px[j], py[j]);
        } else {
          const l = j - n;
          ctx.moveTo(px[this.la[l]], py[this.la[l]]);
          ctx.lineTo(px[this.lb[l]], py[this.lb[l]]);
        }
      }
      ctx.stroke();
    }

    // lattice vertices while thinking: small squares where the structure has snapped, in three
    // alpha levels so they cost three fills
    if (lat > 0.05) {
      ctx.strokeStyle = pal.css[2];
      ctx.lineWidth = 2;
      ctx.lineCap = 'butt';
      for (let lvl = 0; lvl < 3; lvl++) {
        const lo = lvl === 0 ? 0.12 : lvl === 1 ? 0.3 : 0.55;
        const hi = lvl === 0 ? 0.3 : lvl === 1 ? 0.55 : 99;
        ctx.globalAlpha = clamp01((lvl === 0 ? 0.16 : lvl === 1 ? 0.34 : 0.6) * gain);
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < n; i += 2) {
          const v = this.na[i] * lat * (0.35 + 0.65 * this.thick[i]) * gain;
          if (v < lo || v >= hi || this.delay[i] > lat * 1.35 - 0.2) continue;
          ctx.moveTo(px[i] - 1, py[i]);
          ctx.lineTo(px[i] + 1, py[i]);
          any = true;
        }
        if (any) ctx.stroke();
      }
      ctx.lineCap = 'round';
    }

    // pulse heads
    if (nLive > 0 && this.spark) {
      let drawn = 0;
      for (let i = 0; i < n && drawn < 40; i += 3) {
        const b = this.bo[i];
        if (b < 0.5 || this.na[i] < 0.15) continue;
        this.sprite(this.spark, px[i], py[i], 9 + 10 * Math.min(1.5, b), Math.min(1, b * 0.55) * this.na[i] * gain);
        drawn++;
      }
    }

    // -------------------------------------------------------------- core shells
    this.drawShells(dt, cond, lvS, gain, amt, calm);

    // ring of layered energy and the dense centre
    this.sprite(this.ring, cx, cy, ((R * 0.2 * cond * (1 + this.rip[1] * 0.3)) / RING_PEAK) * 2, (0.3 + 0.2 * w[THINK] + 0.25 * kick) * gain);
    this.sprite(this.glow, cx, cy, R * 0.42 * cond, (0.6 + 0.4 * w[THINK] + 0.3 * kick + 0.2 * lvS * calm) * gain);
    this.sprite(this.glow, cx, cy, R * 0.2 * cond, (0.35 + 0.45 * w[THINK] + 0.3 * kick) * gain);
    this.sprite(this.spark, cx, cy, R * 0.12 * (1 + 0.15 * kick), clamp01(0.45 + 0.35 * w[THINK] + 0.25 * kick) * gain);

    // -------------------------------------------------------------- split fragment, spears, pops
    if (this.split >= 0) {
      const a = this.split;
      const amtS = Math.min(1, (Math.abs(this.ox[a]) + Math.abs(this.oy[a]) + Math.abs(this.oz[a])) * 3);
      if (amtS > 0.02) {
        // a thin thread back to the core, with data travelling along it
        ctx.strokeStyle = pal.css[1];
        ctx.lineWidth = 0.7;
        ctx.globalAlpha = clamp01(0.3 * amtS * gain);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(this.rootX[a], this.rootY[a]);
        ctx.stroke();
        const u = (clock * 1.3) % 1;
        this.sprite(this.spark, cx + (this.rootX[a] - cx) * u, cy + (this.rootY[a] - cy) * u, 12, 0.7 * amtS * gain);
        this.sprite(this.glow, this.rootX[a], this.rootY[a], R * 0.3, 0.35 * amtS * gain);
      }
    }
    for (let a = 0; a < NA; a++) {
      const s = this.spV[a];
      if (s < 0.02) continue;
      const dx = this.aSx[a], dy = this.aSy[a];
      const l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l;
      const len = R * (0.25 + 1.05 * s);
      // spear: a straight shaft with one angular kink, thick near the core, sharp at the tip
      const kx = cx + ux * len * 0.55 - uy * len * 0.05;
      const ky = cy + uy * len * 0.55 + ux * len * 0.05;
      const tx = cx + ux * len;
      const ty = cy + uy * len;
      const mk = this.mask(tx, ty, 0.2);
      ctx.strokeStyle = pal.css[1];
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = clamp01(0.35 * s * mk * gain);
      ctx.beginPath();
      ctx.moveTo(cx + ux * R * 0.1, cy + uy * R * 0.1);
      ctx.lineTo(kx, ky);
      ctx.stroke();
      ctx.strokeStyle = pal.css[2];
      ctx.lineWidth = 0.9;
      ctx.globalAlpha = clamp01(0.8 * s * mk * gain);
      ctx.beginPath();
      ctx.moveTo(cx + ux * R * 0.1, cy + uy * R * 0.1);
      ctx.lineTo(kx, ky);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      this.sprite(this.spark, tx, ty, 16, 0.8 * s * mk * gain);
    }
    for (let k = 0; k < NPOP; k++) {
      const node = this.popN[k];
      if (node < 0) continue;
      this.popAge[k] += dt;
      const e = this.popAge[k] / 0.38;
      if (e >= 1 || !popOn) {
        this.popN[k] = -1;
        continue;
      }
      const x = px[node], y = py[node];
      const fade = (1 - e) * (1 - e) * this.popStr[k] * this.na[node];
      const sz = 3 + 11 * (1 - (1 - e) * (1 - e));
      // an angular glint: a diamond that opens and fades
      ctx.strokeStyle = pal.css[2];
      ctx.lineWidth = 0.9;
      ctx.globalAlpha = clamp01(0.85 * fade * gain);
      ctx.beginPath();
      ctx.moveTo(x, y - sz);
      ctx.lineTo(x + sz, y);
      ctx.lineTo(x, y + sz);
      ctx.lineTo(x - sz, y);
      ctx.closePath();
      ctx.stroke();
      this.sprite(this.spark, x, y, 14 + 10 * (1 - e), fade * gain);
    }
  }

  private drawShells(dt: number, cond: number, lvS: number, gain: number, amt: number, calm: number) {
    const { ctx, m, pal } = this;
    const w = m.w;
    const R = this.R;
    const cx = this.cx;
    const cy = this.cy;
    // ripple travels from the inner shell outward
    this.rip[0] *= Math.exp(-dt * 5);
    for (let k = 1; k < 3; k++) {
      this.rip[k] += (this.rip[k - 1] - this.rip[k]) * ease(9, dt);
      this.rip[k] *= Math.exp(-dt * 2);
    }
    const target = 0.45 * w[IDLE] + 0.6 * w[LISTEN] + 1 * w[THINK] + (0.65 + 0.35 * lvS) * w[SPEAK];
    const sp = (0.4 + 0.6 * amt) * dt * (1 + 1.5 * w[THINK]);
    this.shRot[0] += 0.35 * sp; this.shRot[1] += 0.21 * sp;
    this.shRot[2] -= 0.18 * sp; this.shRot[3] += 0.12 * sp;
    this.shRot[4] += 0.09 * sp; this.shRot[5] -= 0.07 * sp;
    const tilt = 0.3;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const fov = 3;
    for (let k = 0; k < 3; k++) {
      this.shA[k] += (target - this.shA[k]) * ease(SHELL_RATE[k], dt);
      const sh = this.shells[k];
      const nv = sh.v.length / 3;
      const rad = this.shellR[k] * cond * (1 + Math.min(0.6, this.rip[k]) * 0.35 * (0.4 + 0.6 * calm) + 0.05 * lvS * (k + 1) * amt);
      const a1 = this.shRot[k * 2], a2 = this.shRot[k * 2 + 1];
      const c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(a2), s2 = Math.sin(a2);
      for (let i = 0; i < nv; i++) {
        const x = sh.v[i * 3], y = sh.v[i * 3 + 1], z = sh.v[i * 3 + 2];
        const x1 = x * c1 + z * s1;
        const z1 = -x * s1 + z * c1;
        const y1 = y * c2 - z1 * s2;
        const z2 = y * s2 + z1 * c2;
        const y3 = y1 * ct - z2 * st;
        const z3 = y1 * st + z2 * ct;
        const p = fov / (fov + z3 * rad);
        this.shX[i] = cx + x1 * rad * R * p;
        this.shY[i] = cy + y3 * rad * R * p;
        this.shZ[i] = z3;
      }
      const alpha = this.shA[k] * (k === 0 ? 0.6 : k === 1 ? 0.42 : 0.26) * gain;
      // back edges dim, front edges bright
      for (let front = 0; front < 2; front++) {
        ctx.strokeStyle = front ? pal.css[k === 0 ? 2 : 1] : pal.css[0];
        ctx.lineWidth = front ? 0.8 : 0.7;
        ctx.globalAlpha = clamp01(alpha * (front ? 1 : 0.9));
        ctx.beginPath();
        for (let e = 0; e < sh.ea.length; e++) {
          const a = sh.ea[e], b = sh.eb[e];
          const isFront = this.shZ[a] + this.shZ[b] < 0;
          if (isFront !== (front === 1)) continue;
          ctx.moveTo(this.shX[a], this.shY[a]);
          ctx.lineTo(this.shX[b], this.shY[b]);
        }
        ctx.stroke();
      }
      // vertices of the outer shells as small points
      if (k > 0) {
        ctx.strokeStyle = pal.css[2];
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'butt';
        ctx.globalAlpha = clamp01(alpha * 1.3);
        ctx.beginPath();
        for (let i = 0; i < nv; i++) {
          if (this.shZ[i] > 0.2) continue;
          ctx.moveTo(this.shX[i] - 0.8, this.shY[i]);
          ctx.lineTo(this.shX[i] + 0.8, this.shY[i]);
        }
        ctx.stroke();
        ctx.lineCap = 'round';
      }
    }
  }

  private drawCubes(dt: number, gain: number, amt: number, calm: number) {
    const { ctx, m, pal } = this;
    const w = m.w;
    const cx = this.cx;
    const cy = this.cy;
    const ZMIN = CloudLook.ZMIN;
    const ZR = CloudLook.ZMAX - ZMIN;
    const rand = this.rand;
    const g = this.cell;
    const nc = this.nc;
    if (nc === 0) return;
    // the camera drifts a little, so depth reads as parallax
    const ph = this.ph;
    const tcx = Math.sin(ph * 0.05) * g * 0.9 + Math.sin(ph * 0.023 + 1) * g * 0.5;
    const tcy = Math.sin(ph * 0.041 + 2) * g * 0.5;
    this.camX += (tcx - this.camX) * ease(2, dt);
    this.camY += (tcy - this.camY) * ease(2, dt);

    // rearranging: blocks slide one cell, rarely at rest, constantly while thinking
    this.cubeAcc += dt * (0.35 * w[IDLE] + 0.6 * w[LISTEN] + 7 * w[THINK] + 1.2 * w[SPEAK]) * (0.4 + 0.6 * amt);
    while (this.cubeAcc >= 1) {
      this.cubeAcc -= 1;
      const c = Math.floor(rand() * nc);
      if (this.cMv[c] < 0) {
        this.cMv[c] = 0;
        const h = rand() < 0.5;
        const sgn = rand() < 0.5 ? -1 : 1;
        this.cDx[c] = h ? sgn * g : 0;
        this.cDy[c] = h ? 0 : sgn * g;
      }
    }
    const mvSpeed = (1 / 0.55) * (0.5 + 0.5 * amt);
    const thinkGain = 1 + 0.5 * w[THINK];
    // precompute each cube's alpha bucket; moving cubes go to the hot bucket
    const NBc = BC.length;
    for (let c = 0; c < nc; c++) {
      this.cKey[c] = 255;
      if (this.cMv[c] >= 0) {
        this.cMv[c] += dt * mvSpeed;
        if (this.cMv[c] >= 1) {
          this.cX[c] += this.cDx[c];
          this.cY[c] += this.cDy[c];
          this.cMv[c] = -1;
        }
      }
      let z = this.cZ[c] - this.flow;
      z = ZMIN + (((z - ZMIN) % ZR) + ZR) % ZR;
      const near = smoothstep(ZMIN, ZMIN + 0.5, z);
      const far = Math.pow(1 - (z - ZMIN) / ZR, 1.4);
      const X = this.cX[c] - this.camX * (z - 1);
      const Y = this.cY[c] - this.camY * (z - 1);
      const sx = cx + X / z;
      const sy = cy + Y / z;
      const s = this.cS[c] / z;
      if (sx < -s || sx > this.W + s || sy < -s || sy > this.H + s) continue;
      const v = 0.2 * near * far * this.mask(sx, sy, 0.3) * thinkGain * gain * this.cubeDim;
      if (v < BC[0] * 0.5) continue;
      let k = 0;
      while (k < NBc - 1 && v > (BC[k] + BC[k + 1]) * 0.5) k++;
      this.cKey[c] = this.cMv[c] >= 0 ? NBc : k;
    }
    ctx.lineWidth = 0.7;
    for (let k = 0; k <= NBc; k++) {
      const moving = k === NBc;
      ctx.strokeStyle = moving ? pal.css[2] : pal.css[1];
      ctx.globalAlpha = moving ? clamp01((0.12 + 0.06 * calm) * gain) : BC[k];
      ctx.beginPath();
      let any = false;
      for (let c = 0; c < nc; c++) {
        if (this.cKey[c] !== k) continue;
        any = true;
        let z = this.cZ[c] - this.flow;
        z = ZMIN + (((z - ZMIN) % ZR) + ZR) % ZR;
        let X = this.cX[c] - this.camX * (z - 1);
        let Y = this.cY[c] - this.camY * (z - 1);
        if (moving) {
          const u = this.cMv[c];
          const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
          X += this.cDx[c] * e;
          Y += this.cDy[c] * e;
        }
        const h = this.cS[c] / 2;
        const z2 = z + (h * 2) / (this.cell * 3.2);
        const fx = cx + X / z, fy = cy + Y / z, fs = h / z;
        const bx = cx + X / z2, by = cy + Y / z2, bs = h / z2;
        // front face
        ctx.moveTo(fx - fs, fy - fs);
        ctx.lineTo(fx + fs, fy - fs);
        ctx.lineTo(fx + fs, fy + fs);
        ctx.lineTo(fx - fs, fy + fs);
        ctx.closePath();
        if (z < 4.2) {
          // back face and the four depth edges, only where they are big enough to read
          ctx.moveTo(bx - bs, by - bs);
          ctx.lineTo(bx + bs, by - bs);
          ctx.lineTo(bx + bs, by + bs);
          ctx.lineTo(bx - bs, by + bs);
          ctx.closePath();
          ctx.moveTo(fx - fs, fy - fs); ctx.lineTo(bx - bs, by - bs);
          ctx.moveTo(fx + fs, fy - fs); ctx.lineTo(bx + bs, by - bs);
          ctx.moveTo(fx + fs, fy + fs); ctx.lineTo(bx + bs, by + bs);
          ctx.moveTo(fx - fs, fy + fs); ctx.lineTo(bx - bs, by + bs);
        }
      }
      if (any) ctx.stroke();
    }
    // a few translucent faces, so the blocks read as solid data and not only wire
    ctx.fillStyle = pal.css[0];
    for (let c = 0; c < nc; c += 4) {
      const k = this.cKey[c];
      if (k === 255) continue;
      let z = this.cZ[c] - this.flow;
      z = ZMIN + (((z - ZMIN) % ZR) + ZR) % ZR;
      const X = this.cX[c] - this.camX * (z - 1);
      const Y = this.cY[c] - this.camY * (z - 1);
      const fs = this.cS[c] / 2 / z;
      ctx.globalAlpha = clamp01((k === NBc ? 0.12 : BC[k] * 1.1) * gain);
      ctx.fillRect(cx + X / z - fs, cy + Y / z - fs, fs * 2, fs * 2);
    }
  }
}

export const CLOUD: VisualSpec = {
  id: 'cloud',
  label: 'Cloud form',
  hint: 'Ultron as a living web of light: tendrils grow from a bright core inside a cavern of data blocks and lock into a lattice while it thinks.',
  create: (ctx) => new CloudLook(ctx),
};
