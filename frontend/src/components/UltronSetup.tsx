import type React from 'react';
import { useEffect } from 'react';
import { LANGUAGES } from '../lib/languages';
import { tr } from '../lib/tr';
import type { Settings } from '../pages/UltronPage';

export type SetupProps = {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  accents: Readonly<Record<string, { label: string; c: string }>>;
  browserVoice: boolean; // this window can speak by itself
  onTryVoice: () => void;
  onQuiet: () => void;
};

const isEnglish = (tag: string) => tag.startsWith('en');

/** What changes with the language. "sir" is what English and Hindi speakers get by
 *  default, and Kokoro's voices here are all English: neither fits another language. */
export function languagePatch(lang: string, s: Settings): Partial<Settings> {
  const saysSir = (tag: string) => isEnglish(tag) || tag === 'hi-IN';
  const patch: Partial<Settings> = { lang };
  if (saysSir(lang) && !saysSir(s.lang) && !s.callMe) patch.callMe = 'sir';
  if (!saysSir(lang) && s.callMe === 'sir') patch.callMe = '';
  if (!isEnglish(lang) && s.engine === 'kokoro') patch.engine = 'ultron';
  return patch;
}

/** First step of the setup: language first, so the rest is read in it. Every choice is
 *  saved as it is made, in the same settings the Settings panel shows. */
export function SetupBasics({ settings, update, accents }: SetupProps) {
  return (
    <div className="jv-setup">
      <h2>{tr('Make me yours')}</h2>
      <p>{tr('You can change all of this later in Settings.')}</p>
      <label>
        {tr('Language you speak')}
        <select value={settings.lang} onChange={(e) => update(languagePatch(e.target.value, settings))}>
          <option value="en-IN">English (India)</option>
          <option value="en-GB">English (UK)</option>
          <option value="en-US">English (US)</option>
          <option value="hi-IN">हिन्दी (Hindi)</option>
          {LANGUAGES.map((l) => (
            <option key={l.tag} value={l.tag}>
              {l.native} ({l.name})
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>{tr('Theme')}</legend>
        <div className="jv-swatches">
          {Object.entries(accents).map(([k, a]) => (
            <button
              key={k}
              className={settings.accent === k ? 'on' : ''}
              style={{ '--sw': a.c } as React.CSSProperties}
              onClick={() => update({ accent: k as Settings['accent'] })}
              aria-label={tr(a.label)}
              aria-pressed={settings.accent === k}
            />
          ))}
        </div>
      </fieldset>
      <label>
        {tr('Ultron calls you')}
        <input value={settings.callMe} onChange={(e) => update({ callMe: e.target.value })} placeholder={tr('Your name')} />
      </label>
    </div>
  );
}

/** Second step: how Ultron sounds, listens and thinks. */
export function SetupVoice({ settings, update, browserVoice, onTryVoice, onQuiet }: SetupProps) {
  // The next steps record the owner: the sample must not still be talking.
  useEffect(() => onQuiet, [onQuiet]);
  return (
    <div className="jv-setup">
      <h2>{tr('How I sound and listen')}</h2>
      <label>
        {tr('Voice engine')}
        <select value={settings.engine} onChange={(e) => update({ engine: e.target.value as Settings['engine'] })}>
          <option value="ultron">{tr('Ultron (deep, metallic)')}</option>
          {browserVoice && <option value="browser">{tr('Instant (browser neural voices)')}</option>}
          {(isEnglish(settings.lang) || settings.engine === 'kokoro') && (
            <option value="kokoro">{tr('Kokoro (local, ~3 s per sentence)')}</option>
          )}
        </select>
      </label>
      <button className="jv-reset" onClick={onTryVoice}>{tr('Try the voice')}</button>
      <label>
        {tr('Speech recognition')}
        <select value={settings.ears} onChange={(e) => update({ ears: e.target.value as Settings['ears'] })}>
          <option value="browser">{tr('Instant (browser, live captions; audio goes to Microsoft/Google)')}</option>
          <option value="whisper">{tr('Private (local Whisper, ~2–4 s slower)')}</option>
        </select>
      </label>
      <label>
        {tr('Brain')}
        <select value={settings.model} onChange={(e) => update({ model: e.target.value as Settings['model'] })}>
          <option value="ultron-free">{tr('Cloud first (fast, free, auto-fallback)')}</option>
          <option value="qwen3.5:2b">{tr('Local only (private, slower)')}</option>
        </select>
      </label>
      <label>
        {tr('Replies')}
        <select value={settings.replyStyle} onChange={(e) => update({ replyStyle: e.target.value as Settings['replyStyle'] })}>
          <option value="short">{tr('Short and snappy')}</option>
          <option value="detailed">{tr('Detailed')}</option>
        </select>
      </label>
    </div>
  );
}
