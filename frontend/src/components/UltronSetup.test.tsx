import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGES } from '../lib/languages';
import { setUiLang } from '../lib/tr';
import type { Settings } from '../pages/UltronPage';
import { languagePatch, SetupBasics, SetupVoice, type SetupProps } from './UltronSetup';
import { UltronTour, VOICE } from './UltronTour';

const SETTINGS: Settings = {
  accent: 'ultron', ears: 'browser', lang: 'en-IN', engine: 'ultron', browserVoice: '', kokoroVoice: 'bm_george', rate: 1, model: 'ultron-free',
  replyStyle: 'short', callMe: 'sir', creator: '', autoListen: false, wakeWord: false, sensitivity: 3, pauseMs: 1600, bargeIn: true, look: 'orb', orb: 'neural',
};
const props = (settings: Partial<Settings> = {}): SetupProps => ({
  settings: { ...SETTINGS, ...settings },
  update: vi.fn(),
  accents: { ultron: { label: 'Ultron red', c: '#ff2a1f' }, gold: { label: 'Gold', c: '#ffc247' } },
  browserVoice: true,
  onTryVoice: vi.fn(),
  onQuiet: vi.fn(),
});

afterEach(() => setUiLang('en'));

describe('languagePatch', () => {
  it.each([
    ['es-CO', {}, { lang: 'es-CO', callMe: '' }],
    ['es-CO', { callMe: 'Ana' }, { lang: 'es-CO' }],
    ['es-CO', { callMe: 'Ana', engine: 'kokoro' }, { lang: 'es-CO', engine: 'ultron' }],
    ['es-CO', { callMe: 'Ana', engine: 'browser' }, { lang: 'es-CO' }],
    ['hi-IN', {}, { lang: 'hi-IN' }],
    ['en-GB', { engine: 'kokoro' }, { lang: 'en-GB' }],
    ['en-GB', { callMe: '' }, { lang: 'en-GB' }],
    ['en-GB', { lang: 'es-CO', callMe: '' }, { lang: 'en-GB', callMe: 'sir' }],
    ['en-GB', { lang: 'es-CO', callMe: 'Ana' }, { lang: 'en-GB' }],
  ] as const)('to %s from %j', (lang, from, patch) => {
    expect(languagePatch(lang, { ...SETTINGS, ...from })).toEqual(patch);
  });
});

describe('the first two steps', () => {
  it('offer every language Ultron has, with the current one selected', () => {
    const html = renderToStaticMarkup(<SetupBasics {...props({ lang: 'es-CO' })} />);
    for (const { tag } of LANGUAGES) expect(html).toContain(`value="${tag}"`);
    expect(html).toContain('<option value="es-CO" selected="">');
  });

  it('offer only voices that can speak here', () => {
    const voices = (p: SetupProps) => [...renderToStaticMarkup(<SetupVoice {...p} />).split('</select>')[0].matchAll(/value="(ultron|browser|kokoro)"/g)].map((m) => m[1]);
    expect(voices(props())).toEqual(['ultron', 'browser', 'kokoro']);
    expect(voices(props({ lang: 'es-CO' }))).toEqual(['ultron', 'browser']);
    expect(voices({ ...props({ lang: 'es-CO' }), browserVoice: false })).toEqual(['ultron']);
  });
});

describe('the tour', () => {
  const tour = (start: number) => renderToStaticMarkup(<UltronTour start={start} onClose={vi.fn()} setup={props()} />);

  it('starts with the language', () => {
    expect(tour(0)).toContain('Language you speak');
    setUiLang('es-CO');
    expect(tour(0)).toContain('Idioma que hablas');
  });

  it('still opens on the voice recording from Settings', () => {
    expect(tour(VOICE)).toContain('<h2>Your voice</h2>');
    expect(tour(VOICE)).toContain('Step 7 of 8 · Your voice');
  });
});
