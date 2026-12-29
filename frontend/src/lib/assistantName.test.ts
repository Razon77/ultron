import { describe, expect, it } from 'vitest';
import { cleanName, DEFAULT_NAME, renamed, typedName, wakeName, wakeWords, wordmark } from './assistantName';

describe('cleanName', () => {
  it.each([
    ['Jarvis', 'Jarvis'],
    ['  Mr   Smith ', 'Mr Smith'],
    ['J.A.R.V.I.S.', 'J.A.R.V.I.S.'],
    ["O'Brien-2", "O'Brien-2"],
    ['राम', 'राम'],
    ['A'.repeat(24), 'A'.repeat(24)],
  ])('keeps %j', (raw, ok) => expect(cleanName(raw)).toBe(ok));

  it.each(['', '   ', 'A'.repeat(25), '-Jarvis', 'Jar\u0000vis', 'Jar\u200bvis', 'Jarvis!', '<b>x</b>', '🤖 Bot', 42, null, undefined])(
    'turns %j back into Ultron',
    (raw) => expect(cleanName(raw)).toBe(DEFAULT_NAME),
  );

  it('drops what a name cannot have while typing, but keeps the space between words', () => {
    expect(typedName('Mr <Smith>! ')).toBe('Mr Smith ');
    expect(typedName('x'.repeat(30))).toHaveLength(24);
  });
});

describe('wordmark', () => {
  it('is exactly the old wordmark for Ultron', () => {
    expect(wordmark('Ultron')).toEqual({ text: 'U·L·T·R·O·N', long: false });
  });
  it('spaces a short name the same way', () => {
    expect(wordmark('Friday')).toEqual({ text: 'F·R·I·D·A·Y', long: false });
    expect(wordmark('Jarvis42')).toEqual({ text: 'J·A·R·V·I·S·4·2', long: false });
  });
  it('writes a long or two-word name in plain capitals', () => {
    expect(wordmark('Cortana Prime')).toEqual({ text: 'CORTANA PRIME', long: true });
    expect(wordmark('Wintermute')).toEqual({ text: 'WINTERMUTE', long: true });
  });
});

describe('wakeWords', () => {
  const old = /\b(ultron|ultrons|ultran|altron|alltron|all tron|ul tron|ultra on)\b/i;

  it('is exactly the old wake word for Ultron', () => {
    const w = wakeWords('Ultron');
    expect(w.heard.source).toBe(old.source);
    expect(w.heard.flags).toBe('i');
    expect(w.strip.source).toBe(new RegExp(`^.*?${old.source}[,.!?]?\\s*`, 'i').source);
    expect('Hey Ultron, what time is it'.replace(w.strip, '')).toBe('what time is it');
  });

  it('hears a new name in any case and punctuation, and Ultron as a backup', () => {
    const w = wakeWords('J.A.R.V.I.S.');
    for (const said of ['Jarvis, open notepad', 'hey JARVIS what time is it', 'j.a.r.v.i.s. hi', 'ok ultron, hi']) expect(w.heard.test(said)).toBe(true);
    expect(w.heard.test('jarvisness is not a word')).toBe(false);
    expect(w.heard.test('what time is it')).toBe(false);
    expect('Hey Jarvis, what time is it?'.replace(w.strip, '')).toBe('what time is it?');
  });

  it('works for two-word names and other scripts', () => {
    expect(wakeWords('Mr Smith').heard.test('okay mr. smith, lights off')).toBe(true);
    expect(wakeWords('राम').heard.test('राम, समय क्या है')).toBe(true);
  });

  it('keeps Ultron for a name too short to wake on', () => {
    for (const short of ['Al', 'J', 'A B']) {
      expect(wakeWords(short).heard.source).toBe(old.source);
      expect(wakeName(short)).toBe('Ultron');
    }
    expect(wakeName('Max')).toBe('Max');
  });
});

describe('renamed', () => {
  it('swaps the name only where the model names itself', () => {
    const said = 'I am Ultron, sir. Open Ultron is on GitHub.';
    expect(renamed(said, 'Ultron')).toBe(said);
    expect(renamed(said, 'Friday')).toBe('I am Friday, sir. Open Ultron is on GitHub.');
  });
});
