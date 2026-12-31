import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Mic, Square, Volume2, X } from 'lucide-react';
import { LANGS, earsError, keepPair, langOf, NoBrain, translate, voiceCode, type Pair, type Said } from '../lib/interpret';
import { NeuralOrb } from '../lib/neuralOrb';
import { OrbParams, resolveOrbState, type HudPhase, type OrbState } from '../lib/orbStates';
import { canSay, listenOnce, speakNative, stopNative } from '../lib/phone';

/**
 * The interpreter's screen: the phone lies between two people, each half faces its reader.
 * Tap your half and talk. The other person reads and hears it in their language, and then the
 * phone listens to them. Nothing is kept: the talk is gone when you close it.
 */
type Turn = { mine: boolean; phase: Exclude<HudPhase, 'idle'> } | null;

const QUIET = 2; // silences in a row before the microphone goes off

function Core({ phase, accent }: { phase: HudPhase; accent: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const now = useRef(phase);
  now.current = phase;
  useEffect(() => {
    const c = ref.current;
    const orb = c && NeuralOrb.create(c, 24000);
    if (!c || !orb) return; // the glow behind it is enough
    c.width = c.height = Math.round(c.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
    const params = new OrbParams();
    let raf = 0, last = 0, since = 0;
    let state: OrbState | null = null;
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 32 || orb.contextLost) return;
      const next = resolveOrbState({ phase: now.current, effort: 'easy', tools: 0, wakeAt: -1e9, doneAt: -1e9, errorAt: -1e9, now: t });
      if (next !== state) [state, since] = [next, t];
      const dt = last ? (t - last) / 1000 : 0;
      last = t;
      const level = 0.35 + 0.25 * Math.sin(t / 90) * Math.sin(t / 233);
      orb.render({ t: t / 1000, dt, params: params.step(next, dt), stateAge: (t - since) / 1000, amp: now.current === 'speaking' ? level : 0, listen: now.current === 'listening' ? level : 0, sinceWake: Infinity, sinceDone: Infinity, accent });
    };
    raf = requestAnimationFrame(draw);
    return () => (cancelAnimationFrame(raf), orb.dispose());
  }, [accent]);
  return <div className={`pi-core pi-${phase}`} aria-hidden><canvas ref={ref} /></div>;
}

export function PhoneInterpreter({ pair, onPair, onExit, onNoBrain, male, rate, accent }: {
  pair: Pair;
  onPair: (p: Pair) => void;
  onExit: () => void;
  onNoBrain: () => void;
  male: boolean;
  rate: number;
  accent: string;
}) {
  const [turn, setTurn] = useState<Turn>(null);
  const [talk, setTalk] = useState<Said[]>([]);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState<keyof Pair | null>(null);
  const [voices, setVoices] = useState<string[] | null>(null); // null: not known yet
  const run = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const talkRef = useRef(talk);
  talkRef.current = talk;
  const voicesRef = useRef(voices);
  voicesRef.current = voices;

  useEffect(() => {
    keepPair(pair);
    let dead = false;
    // Android's voice may still be starting when the interpreter is the first thing you open.
    const ask = (left: number) => void canSay(LANGS.map(voiceCode)).then((v) => !dead && setVoices(v), () => !dead && left && setTimeout(ask, 1000, left - 1));
    ask(5);
    return () => void (dead = true);
  }, [pair]);

  const stop = useCallback(() => {
    run.current++;
    abort.current?.abort();
    stopNative();
    setTurn(null);
  }, []);
  useEffect(() => {
    // Leaving the app or the screen: no microphone in the background.
    const hide = () => document.hidden && stop();
    document.addEventListener('visibilitychange', hide);
    return () => (document.removeEventListener('visibilitychange', hide), stop());
  }, [stop]);

  const lang = (mine: boolean) => langOf(mine ? pair.mine : pair.theirs);
  const say = (text: string, mine: boolean) => {
    const code = voiceCode(lang(mine));
    if (voicesRef.current && !voicesRef.current.includes(code)) return Promise.resolve();
    return speakNative(text, code, male, rate).catch(() => undefined);
  };

  /** One person speaks, the other hears it, and then it is their turn, until nobody says anything. */
  const start = async (first: boolean) => {
    stop();
    const id = ++run.current;
    const mineNow = () => id === run.current;
    const quit = (abort.current = new AbortController());
    setNote('');
    setPicking(null);
    let quiet = 0;
    for (let mine = first; mineNow(); ) {
      setTurn({ mine, phase: 'listening' });
      let heard = '';
      try {
        heard = (await listenOnce(lang(mine).code, false)).trim();
      } catch (e) {
        if (mineNow()) (setNote(earsError(e, lang(mine))), setTurn(null));
        return;
      }
      if (!mineNow()) return;
      if (!heard) {
        if (++quiet < QUIET) continue;
        return setTurn(null);
      }
      quiet = 0;
      setTurn({ mine, phase: 'thinking' });
      setTalk((t) => [...t.slice(-20), { mine, text: heard, other: '' }]);
      try {
        const { text: other, by } = await translate(heard, lang(mine), lang(!mine), talkRef.current.filter((x) => x.other), quit.signal);
        if (!mineNow()) return;
        setTalk((t) => [...t.slice(0, -1), { mine, text: heard, other, by }]);
        setTurn({ mine: !mine, phase: 'speaking' });
        await say(other, !mine);
      } catch (e) {
        if (!mineNow()) return;
        setTurn(null);
        if (e instanceof NoBrain) return onNoBrain();
        return setNote((e as Error).message);
      }
      mine = !mine;
    }
  };

  const tap = (mine: boolean) => {
    // While it speaks to you, a tap skips the rest and lets you answer.
    if (turn && turn.mine === mine && turn.phase !== 'speaking') stop();
    else void start(mine);
  };
  const again = async (text: string, mine: boolean) => {
    stop();
    const id = ++run.current;
    setTurn({ mine, phase: 'speaking' });
    await say(text, mine);
    if (id === run.current) setTurn(null);
  };
  const pick = (code: string) => {
    const other = picking === 'mine' ? 'theirs' : 'mine';
    // The language the other half has: the two change places.
    onPair(pair[other] === code ? { mine: pair.theirs, theirs: pair.mine } : { ...pair, [picking!]: code });
    setPicking(null);
    setTalk([]);
  };

  const last = talk[talk.length - 1];
  const half = (mine: boolean) => {
    const l = lang(mine);
    const here = turn?.mine === mine ? turn.phase : null;
    const text = last ? (last.mine === mine ? last.text : last.other) : '';
    const heardHere = last && last.mine !== mine && last.other;
    const silent = voices && !voices.includes(voiceCode(l));
    const size = text.length < 60 ? 'l' : text.length < 150 ? 'm' : 's';
    return (
      <section className={`pi-half ${mine ? 'pi-mine' : 'pi-theirs'} ${here ? 'on' : ''}`} aria-label={mine ? 'Your side' : 'Their side'}>
        <div className="pi-text" lang={l.code} dir="auto">
          {text ? (
            <p className={`pi-${size} ${last.mine === mine ? 'pi-own' : ''}`} aria-live="polite">{text}</p>
          ) : last && turn?.phase === 'thinking' ? (
            <p className="pi-dots" aria-label="Translating"><i /><i /><i /></p>
          ) : (
            <p className="pi-m pi-own">{hello(l.code)}</p>
          )}
          {mine && last?.mine && last.other && voices && !voices.includes(voiceCode(lang(false))) && <small>No {lang(false).name} voice on this phone: let them read it.</small>}
          {mine && last?.by === 'Gemma' && <small>By Gemma, a small AI. Double-check medicine, allergies and prices.</small>}
          {heardHere && !silent && (
            <button className="pi-again" onClick={() => void again(text, mine)} aria-label={`Say it again in ${l.name}`}><Volume2 size={20} /></button>
          )}
        </div>
        <div className="pi-bar">
          <button className="pi-lang" onClick={() => (stop(), setPicking(mine ? 'mine' : 'theirs'))} aria-label={`${mine ? 'Your' : 'Their'} language: ${l.name}. Change it`}>
            {l.own} <ChevronDown size={18} aria-hidden />
          </button>
          <button className="pi-mic" onClick={() => tap(mine)} aria-label={here && here !== 'speaking' ? 'Stop' : `Speak ${l.name}`}>
            {here === 'listening' ? <span className="ph-bars" aria-hidden><i /><i /><i /><i /></span> : here === 'thinking' ? <Square size={20} fill="currentColor" /> : <Mic size={28} />}
          </button>
          {mine ? <button className="pi-x" onClick={onExit} aria-label="Close the interpreter"><X size={24} /></button> : <span />}
        </div>
        {picking === (mine ? 'mine' : 'theirs') && (
          <div className="pi-pick" role="listbox" aria-label={mine ? 'Your language' : 'Their language'}>
            {LANGS.map((x) => (
              <button key={x.code} role="option" aria-selected={x.code === l.code} onClick={() => pick(x.code)}>
                <span>{x.own}</span><small>{x.name}</small>{x.code === l.code && <Check size={20} aria-hidden />}
              </button>
            ))}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="pi" role="dialog" aria-label="Interpreter">
      <style>{CSS}</style>
      {half(false)}
      <Core phase={turn?.phase ?? 'idle'} accent={accent} />
      {half(true)}
      {note && <p className="pi-note" role="alert">{note}<button onClick={() => setNote('')} aria-label="Close"><X size={18} /></button></p>}
    </div>
  );
}

/** "Tap and speak", for someone who has never seen the app. */
const HELLO: Record<string, string> = {
  en: 'Tap and speak', hi: 'दबाकर बोलिए', te: 'నొక్కి మాట్లాడండి', ta: 'தட்டிப் பேசுங்கள்', kn: 'ಒತ್ತಿ ಮಾತನಾಡಿ', ml: 'അമർത്തി സംസാരിക്കൂ', mr: 'दाबा आणि बोला', bn: 'চেপে কথা বলুন', gu: 'દબાવીને બોલો', pa: 'ਦਬਾ ਕੇ ਬੋਲੋ', ur: 'دبا کر بولیں',
  es: 'Toca y habla', pt: 'Toque e fale', fr: 'Appuyez et parlez', de: 'Tippen und sprechen', it: 'Tocca e parla', nl: 'Tik en spreek', pl: 'Dotknij i mów', sk: 'Ťuknite a hovorte', uk: 'Торкніться й говоріть', ru: 'Нажмите и говорите', tr: 'Dokunun ve konuşun', ar: 'اضغط وتحدث', fa: 'بزنید و صحبت کنید', id: 'Ketuk dan bicara', vi: 'Chạm và nói', th: 'แตะแล้วพูด', ja: 'タップして話してください', ko: '누르고 말씀하세요', cm: '点一下，然后说话',
};
const hello = (code: string) => HELLO[code.slice(0, 2)];

const CSS = `
.pi{position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;background:#050102;color:var(--text);font-family:"Geist Variable",Roboto,system-ui,sans-serif;animation:jv-fade .25s}
.pi-half{position:relative;flex:1 1 50%;min-height:0;display:flex;flex-direction:column;overflow:hidden;transition:background .4s}
.pi-half::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .4s;background:radial-gradient(120% 90% at 50% 108%,color-mix(in srgb,var(--acc) 46%,transparent),transparent 70%)}
.pi-half.on::before{opacity:1}
.pi-theirs{transform:rotate(180deg);background:#170707}
.pi-text{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:62px 24px 4px;text-align:center}
.pi-text p{margin:0;max-width:100%;max-height:100%;overflow-y:auto;overflow-wrap:anywhere;text-wrap:balance;scrollbar-width:none;animation:ph-up .45s var(--spring)}
.pi-l{font-size:32px;line-height:1.28;font-weight:400}.pi-m{font-size:24px;line-height:1.36}.pi-s{font-size:19px;line-height:1.45}
.pi-text .pi-own{color:var(--muted)}
.pi-text small{font-size:14px;color:var(--muted)}
.pi-again{flex:none;display:grid;place-items:center;width:48px;height:48px;border:0;border-radius:50%;background:rgba(255,255,255,.08);color:var(--text)}
.pi-bar{position:relative;flex:none;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:10px;padding:8px 16px max(env(safe-area-inset-bottom),18px)}
.pi-theirs .pi-bar{padding-bottom:max(env(safe-area-inset-top),34px)}
.pi-lang{justify-self:start;display:inline-flex;align-items:center;gap:6px;max-width:100%;height:48px;padding:0 14px 0 18px;border:1px solid var(--edge);border-radius:24px;background:var(--glass);color:var(--text);font:500 16px "Geist Variable",sans-serif;white-space:nowrap}
.pi-mic{display:grid;place-items:center;width:76px;height:76px;border:0;border-radius:50%;color:#fff;background:linear-gradient(150deg,color-mix(in srgb,var(--acc) 78%,var(--warm)),color-mix(in srgb,var(--acc) 72%,#000));box-shadow:0 8px 30px color-mix(in srgb,var(--acc) 40%,transparent)}
.pi-x{justify-self:end;display:grid;place-items:center;width:48px;height:48px;border:0;border-radius:50%;background:rgba(255,255,255,.08);color:var(--text)}
.pi-core{position:absolute;left:50%;top:50%;z-index:2;width:112px;height:112px;margin:-56px;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--acc) 50%,#050102),#050102 78%);pointer-events:none;box-shadow:0 0 0 1px color-mix(in srgb,var(--acc) 34%,transparent)}
.pi-core canvas{position:absolute;inset:-8px;width:128px;height:128px}
.pi-pick{position:absolute;inset:0;z-index:3;overflow-y:auto;overscroll-behavior:contain;display:grid;grid-template-columns:1fr 1fr;align-content:start;gap:8px;padding:66px 14px 14px;background:#150707}
.pi-pick button{display:flex;align-items:center;gap:8px;min-height:56px;padding:6px 14px;border:1px solid var(--edge);border-radius:18px;background:none;color:var(--text);font:500 17px "Geist Variable",sans-serif;text-align:left}
.pi-pick button small{margin-left:auto;font-size:13px;font-weight:400;color:var(--muted)}
.pi-pick button[aria-selected=true]{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 22%,transparent)}.pi-pick button[aria-selected=true] small{display:none}.pi-pick button svg{margin-left:auto}
.pi-dots{display:flex;gap:9px}.pi-dots i{width:11px;height:11px;border-radius:50%;background:var(--text);animation:pi-dot 1s ease-in-out infinite alternate}.pi-dots i:nth-child(2){animation-delay:.25s}.pi-dots i:nth-child(3){animation-delay:.5s}
@keyframes pi-dot{from{opacity:.2}to{opacity:1}}
.pi-note{position:absolute;left:14px;right:14px;bottom:calc(max(env(safe-area-inset-bottom),18px) + 96px);z-index:4;display:flex;align-items:center;gap:8px;margin:0;padding:8px 6px 8px 18px;border-radius:22px;background:#f7e9e6;color:#1a0505;font-size:15px;line-height:1.4}
.pi-note button{flex:none;display:grid;place-items:center;width:44px;height:44px;margin-left:auto;border:0;border-radius:50%;background:none;color:inherit}
@media (max-height:640px){.pi-text{padding-top:50px}.pi-l{font-size:25px}.pi-m{font-size:20px}.pi-s{font-size:16px}.pi-lang{padding:0 10px 0 14px;font-size:15px}.pi-mic{width:64px;height:64px}.pi-core{width:88px;height:88px;margin:-44px}.pi-core canvas{width:104px;height:104px}}
@media (prefers-reduced-motion:reduce){.pi *,.pi{animation:none!important}}
`;
