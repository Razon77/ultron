/**
 * Settings -> Name: what Ultron is called on screen, in its replies and as the wake word.
 * The same rules as src/ultron/assistant_name.py, which keeps the name for the desktop
 * voice and Telegram. With the default name everything is exactly as before.
 */

export const DEFAULT_NAME = 'Ultron';
export const NAME_MAX = 24;
/** Letters a name needs before it can wake Ultron: "Al" or "J" turn up in everyday speech. */
export const WAKE_MIN = 3;
/** Up to this many letters the wordmark is spaced capitals with dots, like U·L·T·R·O·N. */
export const DOTTED_MAX = 8;

const NAME_OK = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'-]*$/u;

/** The name, or Ultron when it isn't one: letters, digits, spaces and . ' - only. */
export function cleanName(name: unknown): string {
  if (typeof name !== 'string') return DEFAULT_NAME;
  const n = name.normalize('NFC').replace(/\s+/g, ' ').trim();
  return n && [...n].length <= NAME_MAX && NAME_OK.test(n) ? n : DEFAULT_NAME;
}

/** While typing: drop what a name can't have, but keep spaces so two words can be typed. */
export const typedName = (s: string): string => [...s.replace(/[^\p{L}\p{M}\p{N} .'-]/gu, '')].slice(0, NAME_MAX).join('');

// Intl.Segmenter keeps a letter and its accents or vowel signs together; not in this TS lib yet.
type Segmenter = new (locale?: string, o?: { granularity: 'grapheme' }) => { segment(s: string): Iterable<{ segment: string }> };

function letters(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: Segmenter }).Segmenter;
  return Seg ? Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment) : [...s];
}

/** The top-left wordmark: U·L·T·R·O·N for the default; a long or two-word name in plain capitals. */
export function wordmark(name: string): { text: string; long: boolean } {
  const caps = name.toUpperCase();
  const each = letters(caps);
  return !caps.includes(' ') && each.length <= DOTTED_MAX ? { text: each.join('·'), long: false } : { text: caps, long: true };
}

/** The name as it is said: parts of the name, in lower case, or none when it can't wake Ultron. */
function spoken(name: string): string[] {
  const parts = name.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  return parts.join('').length >= WAKE_MIN && parts.join(' ') !== 'ultron' ? parts : [];
}

/** What the wake word is for this name: the name itself, or Ultron for a very short one. */
export const wakeName = (name: string): string => (spoken(name).length ? name : DEFAULT_NAME);

// ponytail: fuzzy list of how speech-to-text tends to mishear "Ultron".
const ULTRON = 'ultron|ultrons|ultran|altron|alltron|all tron|ul tron|ultra on';

/**
 * heard: is the wake word in what was said; strip: removes everything up to it.
 * The chosen name matches in any case, with spaces, dots or dashes between its parts
 * ("J.A.R.V.I.S." also matches "Jarvis"), and Ultron still works as a backup.
 */
export function wakeWords(name: string): { heard: RegExp; strip: RegExp } {
  const parts = spoken(name);
  if (!parts.length) {
    const heard = new RegExp(`\\b(${ULTRON})\\b`, 'i');
    return { heard, strip: new RegExp(`^.*?${heard.source}[,.!?]?\\s*`, 'i') };
  }
  // \b only knows English letters; these edges work for any script.
  const word = `(?<![\\p{L}\\p{M}\\p{N}])(${parts.join("[\\s.'-]*")}|${ULTRON})(?![\\p{L}\\p{M}\\p{N}])`;
  return { heard: new RegExp(word, 'iu'), strip: new RegExp(`^.*?${word}[,.!?]?\\s*`, 'iu') };
}

/** The model's own "I am Ultron" lines with the chosen name; "Open Ultron" keeps the word. */
export function renamed(text: string, name: string): string {
  return name === DEFAULT_NAME ? text : text.replace(/\b(I am|I'm|my name is|call me|this is) Ultron\b/g, `$1 ${name}`);
}
