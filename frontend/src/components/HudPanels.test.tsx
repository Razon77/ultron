import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DOCK, DEFAULT_ORDER, dockOf, orderOf, panelsOn, ScratchPanel, SidebarSettings } from './HudPanels';

describe('saved layout', () => {
  it("is today's layout with nothing saved", () => {
    expect(dockOf(undefined)).toEqual(DEFAULT_DOCK);
    expect(orderOf(undefined)).toEqual(DEFAULT_ORDER);
    expect(panelsOn('left', true, DEFAULT_DOCK, DEFAULT_ORDER)).toEqual(['transcript']);
    expect(panelsOn('right', true, DEFAULT_DOCK, DEFAULT_ORDER)).toEqual(['system', 'now', 'test', 'bounty']);
  });

  it('keeps only known panels and sides', () => {
    const dock = dockOf({ transcript: 'right', reminders: 'left', scratch: 'top', nope: 'left', system: 42 });
    expect(dock.transcript).toBe('right');
    expect(dock.reminders).toBe('left');
    expect(dock.scratch).toBe('off'); // 'top' isn't a side here
    expect(dock.system).toBe('right');
    expect(Object.keys(dock)).not.toContain('nope');
    expect(dockOf('junk')).toEqual(DEFAULT_DOCK);
  });

  it('keeps the saved order, once each, and adds missing panels at the end', () => {
    expect(orderOf(['now', 'now', 'x', 'transcript'])).toEqual(['now', 'transcript', 'system', 'test', 'bounty', 'reminders', 'scratch']);
    expect(orderOf({})).toEqual(DEFAULT_ORDER);
  });

  it('shows nothing with the sidebars off', () => {
    expect(panelsOn('left', false, DEFAULT_DOCK, DEFAULT_ORDER)).toEqual([]);
  });
});

describe('Settings', () => {
  it('lists every panel with a side and an up button', () => {
    const html = renderToStaticMarkup(<SidebarSettings show dock={DEFAULT_DOCK} order={[...DEFAULT_ORDER]} onChange={() => undefined} />);
    for (const label of ['Transcript', 'System', 'Now', 'Reminders', 'Scratchpad']) expect(html).toContain(`aria-label="${label} position"`);
    expect(html).toContain('Restore the default layout');
  });
});

describe('panels in the HUD', () => {
  let saved: Record<string, string> = {};
  const page = async () => {
    vi.stubGlobal('location', { search: '', protocol: 'http:', hostname: 'localhost', port: '', host: 'localhost', origin: 'http://localhost' });
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved[k] ?? null, setItem: () => undefined, removeItem: () => undefined });
    const { UltronPage } = await import('../pages/UltronPage');
    return renderToStaticMarkup(<MemoryRouter><UltronPage /></MemoryRouter>).replace(/<style>.*?<\/style>/gs, '');
  };
  afterEach(() => vi.unstubAllGlobals());

  it("renders today's layout with nothing saved", async () => {
    saved = { 'ultron.toured': '1' };
    const html = await page();
    expect(html).toMatch(/<main class="jv-stage"><aside class="jv-panel jv-log /);
    expect(html).toMatch(/<div class="jv-right"><aside class="jv-panel jv-sys [^"]*" aria-label="System status">/);
    expect(html).toContain('aria-label="What Ultron is doing"');
    expect(html).not.toContain('jv-left');
    expect(html).not.toContain('Scratchpad');
  });

  it('moves panels where Settings says and hides them all when sidebars are off', async () => {
    saved = { 'ultron.toured': '1', 'ultron.settings': JSON.stringify({ ultron: 2, dock: { scratch: 'left', system: 'off' } }) };
    let html = await page();
    expect(html).toMatch(/<div class="jv-left"><aside class="jv-panel jv-log [^"]*" aria-label="Transcript">.*aria-label="Scratchpad"/);
    expect(html).not.toContain('aria-label="System status"');
    saved['ultron.settings'] = JSON.stringify({ ultron: 2, sidebars: false });
    html = await page();
    expect(html).not.toContain('jv-log');
    expect(html).not.toContain('jv-right');
  });
});

it('the scratchpad starts from what this window saved, capped', () => {
  vi.stubGlobal('localStorage', { getItem: () => 'x'.repeat(9000), setItem: () => undefined });
  const html = renderToStaticMarkup(<ScratchPanel folded={false} onFold={() => undefined} />);
  expect(html).toContain('x'.repeat(5000) + '</textarea>');
  expect(html).not.toContain('x'.repeat(5001));
  vi.unstubAllGlobals();
});
