import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOUD } from './cloud';
import type { VisualFrame, VisualPhase } from './types';

type Call = { name: string; args: unknown[] };

/** A minimal CanvasRenderingContext2D that records every call and property write. */
function fakeContext(width = 1440, height = 900) {
  const calls: Call[] = [];
  const record = (name: string) => (...args: unknown[]) => {
    calls.push({ name, args });
    return undefined;
  };
  const gradient = () => ({ addColorStop: record('addColorStop') });
  const ctx = {
    canvas: { width, height },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    strokeStyle: '#000' as unknown,
    fillStyle: '#000' as unknown,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    setTransform: record('setTransform'),
    clearRect: record('clearRect'),
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    scale: record('scale'),
    rotate: record('rotate'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    bezierCurveTo: record('bezierCurveTo'),
    arc: record('arc'),
    stroke: record('stroke'),
    fill: record('fill'),
    fillRect: record('fillRect'),
    drawImage: record('drawImage'),
    createRadialGradient: (...args: unknown[]) => {
      calls.push({ name: 'createRadialGradient', args });
      return gradient();
    },
    createLinearGradient: (...args: unknown[]) => {
      calls.push({ name: 'createLinearGradient', args });
      return gradient();
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, raw: ctx, calls };
}

const PHASES: VisualPhase[] = ['idle', 'listening', 'thinking', 'speaking'];
const SIZES: [number, number][] = [[1440, 900], [390, 844]];

function frame(t: number, phase: VisualPhase, over: Partial<VisualFrame> = {}): VisualFrame {
  return {
    t,
    dt: 1 / 60,
    phase,
    level: phase === 'listening' || phase === 'speaking' ? 0.5 + 0.5 * Math.sin(t * 9) : 0,
    accent: [232, 36, 61],
    deep: [110, 12, 28],
    hot: [255, 140, 150],
    tone: 'deep',
    reduced: false,
    ...over,
  };
}

/** every numeric argument of every drawing call must be finite */
function badCalls(calls: Call[]) {
  return calls.filter((c) => c.args.some((a) => typeof a === 'number' && !Number.isFinite(a)));
}

/** line segments drawn per frame: one per moveTo or lineTo after the first point of a path */
function segmentsIn(calls: Call[]) {
  return calls.filter((c) => c.name === 'lineTo').length;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CLOUD', () => {
  it('has the id, a label and a one-sentence plain hint', () => {
    expect(CLOUD.id).toBe('cloud');
    expect(CLOUD.label).toBe('Cloud form');
    expect(CLOUD.hint.length).toBeGreaterThan(20);
    expect(CLOUD.hint).not.toContain('!');
    expect(CLOUD.hint.trim().endsWith('.')).toBe(true);
    expect(CLOUD.hint.split('. ').length).toBe(1);
    expect(typeof CLOUD.create).toBe('function');
  });

  for (const [w, h] of SIZES) {
    it(`draws every phase at ${w}x${h} without throwing or NaN coordinates`, () => {
      const { ctx, calls } = fakeContext(w * 1.5, h * 1.5);
      const v = CLOUD.create(ctx);
      v.resize(w, h, 1.5);
      expect(calls.some((c) => c.name === 'setTransform' && c.args[0] === 1.5 && c.args[3] === 1.5)).toBe(true);
      let t = 0;
      for (const phase of PHASES) {
        for (let i = 0; i < 90; i++) {
          t += 1 / 60;
          v.draw(frame(t, phase));
        }
      }
      // hard switches through every phase pair, reduced motion and the bright tone
      for (let i = 0; i < 120; i++) {
        t += 1 / 60;
        v.draw(frame(t, PHASES[i % 4], { reduced: i > 60, tone: i % 2 ? 'bright' : 'deep' }));
      }
      expect(calls.filter((c) => c.name === 'stroke').length).toBeGreaterThan(0);
      expect(badCalls(calls)).toEqual([]);
    });
  }

  it('keeps the segment count inside the budget', () => {
    const { ctx, calls } = fakeContext();
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1.5);
    let t = 0;
    let worst = 0;
    for (const phase of PHASES) {
      for (let i = 0; i < 120; i++) {
        calls.length = 0;
        v.draw(frame((t += 1 / 60), phase));
        worst = Math.max(worst, segmentsIn(calls));
      }
    }
    // membrane facets (<= ~3400 with the flat-fill fallback used here), creases and torn edges
    // (<= ~2200), glints (700), stream and fragments (<= ~1900), cracks, the cube field
    expect(worst).toBeLessThan(10000);
    expect(worst).toBeGreaterThan(300);
  });

  it('survives odd frames: zero and huge dt, out-of-range level, clock jumps', () => {
    const { ctx, calls, raw } = fakeContext();
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1);
    v.draw(frame(0, 'idle', { dt: 0 }));
    v.draw(frame(1, 'speaking', { dt: 5, level: 7 }));
    v.draw(frame(0.5, 'listening', { level: -3 }));
    v.draw(frame(100000, 'thinking', { level: Number.NaN }));
    v.draw(frame(100000.02, 'speaking', { dt: Number.NaN }));
    v.draw(frame(3, 'bogus' as VisualPhase));
    expect(badCalls(calls)).toEqual([]);
    expect(raw.globalAlpha).toBeGreaterThanOrEqual(0);
    expect(raw.globalAlpha).toBeLessThanOrEqual(1);
    expect(raw.globalCompositeOperation).toBe('source-over');
  });

  it('never sets an alpha outside 0..1 or a NaN alpha', () => {
    const { ctx, raw } = fakeContext();
    const seen: number[] = [];
    let a = 1;
    Object.defineProperty(raw, 'globalAlpha', {
      get: () => a,
      set: (x: number) => {
        a = x;
        seen.push(x);
      },
    });
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1);
    let t = 0;
    for (const phase of PHASES) for (let i = 0; i < 60; i++) v.draw(frame((t += 1 / 60), phase, { tone: 'bright', level: 1 }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)).toBe(true);
  });

  it('uses glow sprites when an offscreen canvas exists, and dispose stops drawing', () => {
    class FakeOffscreen {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return fakeContext(this.width, this.height).ctx;
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreen);
    const { ctx, calls } = fakeContext();
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1);
    let t = 0;
    for (const phase of PHASES) {
      for (let i = 0; i < 30; i++) v.draw(frame((t += 1 / 60), phase));
    }
    expect(calls.some((c) => c.name === 'drawImage')).toBe(true);
    expect(badCalls(calls)).toEqual([]);
    v.dispose();
    const before = calls.length;
    v.draw(frame(t + 1, 'speaking'));
    expect(calls.length).toBe(before);
    expect(() => v.dispose()).not.toThrow();
  });

  it('fills the membranes in every phase', () => {
    const { ctx, calls } = fakeContext();
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1.5);
    let t = 0;
    for (const phase of PHASES) {
      for (let i = 0; i < 60; i++) v.draw(frame((t += 1 / 60), phase));
      calls.length = 0;
      v.draw(frame((t += 1 / 60), phase));
      expect(calls.filter((c) => c.name === 'fill').length).toBeGreaterThan(10);
      expect(calls.filter((c) => c.name === 'closePath').length).toBeGreaterThan(300);
    }
  });

  it('uses the etched-glass patterns when the canvas supports them', () => {
    class FakeOffscreen {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return fakeContext(this.width, this.height).ctx;
      }
    }
    class FakeMatrix {
      a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreen);
    vi.stubGlobal('DOMMatrix', FakeMatrix);
    const { ctx, raw, calls } = fakeContext();
    const transforms: unknown[] = [];
    const pattern = { setTransform: (m: unknown) => transforms.push(m) };
    (raw as Record<string, unknown>).createPattern = (...args: unknown[]) => {
      calls.push({ name: 'createPattern', args });
      return pattern;
    };
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1);
    let t = 0;
    for (let i = 0; i < 30; i++) {
      v.draw(frame((t += 1 / 60), 'idle'));
    }
    expect(calls.filter((c) => c.name === 'createPattern').length).toBe(2); // once per palette
    expect(transforms.length).toBeGreaterThan(30);
    expect(badCalls(calls)).toEqual([]);
    // a palette change rebuilds the tiles
    v.draw(frame((t += 1 / 60), 'idle', { accent: [63, 140, 255] }));
    expect(calls.filter((c) => c.name === 'createPattern').length).toBe(4);
  });

  it('resizes between desktop and phone without breaking', () => {
    const { ctx, calls } = fakeContext();
    const v = CLOUD.create(ctx);
    v.resize(1440, 900, 1);
    v.draw(frame(0.1, 'speaking'));
    v.resize(390, 844, 3);
    v.draw(frame(0.2, 'speaking'));
    v.resize(0, 0, 0);
    v.draw(frame(0.3, 'thinking'));
    expect(badCalls(calls)).toEqual([]);
  });

  it('draws without an explicit resize, from the canvas size', () => {
    const { ctx, calls } = fakeContext(1440, 900);
    const v = CLOUD.create(ctx);
    v.draw(frame(0.1, 'idle'));
    expect(calls.some((c) => c.name === 'setTransform')).toBe(true);
    expect(badCalls(calls)).toEqual([]);
  });
});
