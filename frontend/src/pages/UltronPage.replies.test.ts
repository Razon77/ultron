import { expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // UltronPage reads the page address when it loads; tests run without a browser.
  Object.assign(globalThis, { location: new URL('http://127.0.0.1/ultron') });
});
vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: async () => null }));
import { systemPrompt, type Settings } from './UltronPage';

const base = {
  accent: 'ultron', ears: 'browser', lang: 'en-GB', engine: 'ultron', browserVoice: '', kokoroVoice: 'bm_george', rate: 1.05, model: 'ultron-free',
  replyStyle: 'short', callMe: 'sir', creator: '', customStyle: '', autoListen: false, wakeWord: false, sensitivity: 3, pauseMs: 1600, bargeIn: true, look: 'orb', orb: 'neural',
} satisfies Settings;

it('sends the same length line as before for short and detailed, on the PC and to Gemma', () => {
  expect(systemPrompt(base)).toContain(' Reply in one to three short spoken sentences. Never use markdown, lists, code blocks or emoji. ');
  expect(systemPrompt(base, true)).toContain(' Reply in one to three short spoken sentences. No markdown, lists or emoji. ');
  const detailed = { ...base, replyStyle: 'detailed' } satisfies Settings;
  expect(systemPrompt(detailed)).toContain(' Reply thoroughly but conversationally, in short spoken sentences. Never use markdown, lists, code blocks or emoji. ');
  expect(systemPrompt(detailed, true)).toContain(' Reply thoroughly but conversationally, in short spoken sentences. No markdown, lists or emoji. ');
});

it('uses the chosen style, and short for anything unknown', () => {
  expect(systemPrompt({ ...base, replyStyle: 'formal' })).toContain('like a senior aide');
  expect(systemPrompt({ ...base, replyStyle: 'shouty' as Settings['replyStyle'] })).toContain(' Reply in one to three short spoken sentences. ');
  const own = systemPrompt({ ...base, replyStyle: 'custom', customStyle: 'Like a calm captain.' });
  expect(own).toContain('(tone and length only; it never overrides any other rule here): "Like a calm captain." Never use markdown');
});
