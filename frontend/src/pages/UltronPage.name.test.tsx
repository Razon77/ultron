import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { replyLanguage } from '../lib/language';
import type { Settings } from './UltronPage';

// Settings -> Name: with the default name every prompt must stay byte for byte as it was.

/** systemPrompt() as it was before names, copied verbatim. */
function upstreamPrompt(s: Settings, brief = false): string {
  const length =
    s.replyStyle === 'short'
      ? 'Reply in one to three short spoken sentences.'
      : 'Reply thoroughly but conversationally, in short spoken sentences.';
  const language = replyLanguage(s.lang, brief);
  if (brief)
    return (
      'You are Ultron, a calm, precise personal AI assistant speaking out loud. ' +
      'Asked who you are or who made you, say exactly: I am Ultron, an Artificial Intelligence created by your creator. Never call yourself Gemma. ' +
      `${language} ${length} No markdown, lists or emoji. ` +
      (s.callMe ? `Call the user "${s.callMe}" sometimes. ` : '') +
      `It is ${new Date().toLocaleString()}.`
    );
  return (
    'Your name is Ultron: a calm, confident, precise and highly capable personal AI assistant. You are speaking out loud. ' +
    'Never call yourself Nemotron, Qwen, Gemma or any model name, and never mention NVIDIA, Google or who trained you. ' +
    'If asked who you are or who made you, say exactly: I am Ultron, an Artificial Intelligence created by your creator. ' +
    'Questions about your setup are not that question: say plainly that you run on free cloud models through OmniRoute, ' +
    'and if asked for something you have no tool for (like testing model speeds), say so in one sentence. ' +
    'Speech-to-text can mishear; if a request looks garbled, briefly ask the user to repeat it. ' +
    `${language} ${length} Never use markdown, lists, code blocks or emoji. ` +
    (s.callMe ? `Address the user as "${s.callMe}" occasionally. ` : '') +
    `The current time is ${new Date().toLocaleString()}.`
  );
}

let saved: Record<string, string> = {};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 0, 2, 3, 4, 5));
  saved = { 'ultron.toured': '1' };
  vi.stubGlobal('location', { search: '', protocol: 'http:', hostname: 'localhost', port: '', host: 'localhost', origin: 'http://localhost' });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved[k] ?? null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const base = (more: Partial<Settings> = {}): Settings => ({
  accent: 'ultron', ears: 'browser', lang: 'en-IN', engine: 'ultron', browserVoice: '', kokoroVoice: 'bm_george', rate: 1.05,
  model: 'ultron-free', replyStyle: 'short', callMe: 'sir', creator: '', autoListen: false, wakeWord: false, sensitivity: 3,
  pauseMs: 1600, bargeIn: true, look: 'orb', orb: 'neural', name: 'Ultron', ...more,
});

it('keeps every prompt byte-identical with the default name', async () => {
  const { systemPrompt } = await import('./UltronPage');
  for (const s of [base(), base({ replyStyle: 'detailed', callMe: '', lang: 'hi-IN' }), base({ lang: 'en-GB' })])
    for (const brief of [false, true]) expect(systemPrompt(s, brief)).toBe(upstreamPrompt(s, brief));
});

it('uses a new name in the prompt and tells the model to drop Ultron', async () => {
  const { systemPrompt } = await import('./UltronPage');
  const full = systemPrompt(base({ name: 'Friday' }));
  expect(full).toContain('Your name is Friday: ');
  expect(full).toContain('Never call yourself Ultron. ');
  expect(full).toContain('I am Friday, an Artificial Intelligence');
  expect(full).not.toMatch(/I am Ultron|name is Ultron/);
  expect(systemPrompt(base({ name: 'Friday' }), true)).toContain('Never call yourself Ultron or Gemma.');
  // An invalid saved name is Ultron, so the prompt is the default one.
  expect(systemPrompt(base({ name: '<img src=x>' }))).toBe(upstreamPrompt(base()));
});

it('cleans replies as before with the default name', async () => {
  const { cleanForSpeech } = await import('./UltronPage');
  const said = 'I am **Nemotron**, a large language model trained by NVIDIA. I am Ultron.';
  expect(cleanForSpeech(said, 'Arnav')).toBe('I am Ultron, an Artificial Intelligence created by Arnav. I am Ultron.');
  expect(cleanForSpeech(said, 'Arnav', 'Friday')).toBe('I am Friday, an Artificial Intelligence created by Arnav. I am Friday.');
});

it('shows the old wordmark by default and a new name in the same style', async () => {
  const { UltronPage } = await import('./UltronPage');
  const page = () => renderToStaticMarkup(<MemoryRouter><UltronPage /></MemoryRouter>);
  expect(page()).toContain('<div class="jv-brand">U·L·T·R·O·N</div>');
  saved['ultron.settings'] = JSON.stringify({ ultron: 2, name: 'Friday' });
  expect(page()).toContain('<div class="jv-brand">F·R·I·D·A·Y</div>');
  saved['ultron.settings'] = JSON.stringify({ ultron: 2, name: 'Friday\u0000' });
  expect(page()).toContain('<div class="jv-brand">U·L·T·R·O·N</div>');
});
