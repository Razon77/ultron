import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Brand, DEFAULT_DOCK, DockSettings, dockOf, orderOf, WIDGETS } from './HudWidgets';

describe('sidebar layout', () => {
  it("keeps today's layout by default", () => {
    const d = dockOf(undefined);
    expect(d.transcript).toBe('left');
    expect([d.system, d.now]).toEqual(['right', 'right']);
    expect(WIDGETS.filter((w) => !['transcript', 'system', 'now', 'test', 'bounty'].includes(w.id)).every((w) => d[w.id] === 'off')).toBe(true);
  });
  it('reads a saved layout, drops nonsense and fills in panels added later', () => {
    const d = dockOf({ transcript: 'bottom', project: 'top', clock: 'sideways' as never, ghost: 'left' } as never);
    expect([d.transcript, d.project, d.clock, d.system]).toEqual(['bottom', 'top', DEFAULT_DOCK.clock, 'right']);
    const o = orderOf(['project', 'ghost', 'transcript']);
    expect(o.slice(0, 2)).toEqual(['project', 'transcript']);
    expect(new Set(o).size).toBe(WIDGETS.length);
  });
  it('lists every panel with a position picker in Settings', () => {
    const html = renderToStaticMarkup(
      <DockSettings show dock={dockOf(undefined)} order={orderOf(undefined)} projectPath="" weatherPlace="" onChange={() => {}} />,
    );
    for (const w of WIDGETS) expect(html).toContain(`${w.label} position`);
  });
});

describe('wordmark', () => {
  it('B (live dot) shows the name with a dot that turns crimson while busy', () => {
    expect(renderToStaticMarkup(<Brand name="Friday" style="live" busy={false} />)).toMatch(/jv-brand-dot.*Friday/);
    expect(renderToStaticMarkup(<Brand name="Friday" style="live" busy />)).toContain('data-busy');
  });
  it('keeps the original dotted capitals and can hide the name for screen readers only', () => {
    expect(renderToStaticMarkup(<Brand name="Ultron" style="dotted" busy={false} />)).toContain('U·L·T·R·O·N');
    expect(renderToStaticMarkup(<Brand name="Ultron" style="hidden" busy={false} />)).toContain('sr-only');
  });
});
