/**
 * Settings -> Sidebars: which HUD panels show and on which side, plus the two opt-in panels
 * (Reminders and Scratchpad). With nothing saved the layout is today's: Transcript on the
 * left; System, Now, Self test and Bug bounty on the right; the new panels off.
 */
import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { ArrowUp, ChevronDown } from 'lucide-react';
import { authHeaders } from '../lib/api';
import { hub } from '../lib/phone';

export type Side = 'left' | 'right' | 'off';
export type PanelId = 'transcript' | 'system' | 'now' | 'test' | 'bounty' | 'reminders' | 'scratch';

/** Every panel the sidebars can hold, in today's order. */
export const PANELS: ReadonlyArray<{ id: PanelId; label: string; hint: string }> = [
  { id: 'transcript', label: 'Transcript', hint: 'What you and Ultron said' },
  { id: 'system', label: 'System', hint: 'CPU, RAM, GPU, which AI answers and how fast' },
  { id: 'now', label: 'Now', hint: 'What Ultron is doing and the tools it just used' },
  { id: 'test', label: 'Self test', hint: 'Shown while a self test runs' },
  { id: 'bounty', label: 'Bug bounty', hint: 'Shown while a bug-bounty hunt is active' },
  { id: 'reminders', label: 'Reminders', hint: 'Reminders you asked Ultron for' },
  { id: 'scratch', label: 'Scratchpad', hint: 'Quick notes, kept in this window only' },
];

export const DEFAULT_DOCK: Readonly<Record<PanelId, Side>> = {
  transcript: 'left', system: 'right', now: 'right', test: 'right', bounty: 'right', reminders: 'off', scratch: 'off',
};
export const DEFAULT_ORDER: readonly PanelId[] = PANELS.map((p) => p.id);
const SIDES: ReadonlyArray<[Side, string]> = [['left', 'Left'], ['right', 'Right'], ['off', 'Off']];

/** The saved sides, keeping only known panels and sides; anything else is today's place. */
export function dockOf(saved: unknown): Record<PanelId, Side> {
  const out = { ...DEFAULT_DOCK };
  const s = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  for (const p of PANELS) {
    const v = s[p.id];
    if (v === 'left' || v === 'right' || v === 'off') out[p.id] = v;
  }
  return out;
}

/** The saved order, keeping only known panels once each; missing ones follow in today's order. */
export function orderOf(saved: unknown): PanelId[] {
  const known = Array.isArray(saved) ? saved.filter((id): id is PanelId => PANELS.some((p) => p.id === id)) : [];
  return [...new Set([...known, ...DEFAULT_ORDER])];
}

/** Moves a panel above the one before it on the same side (or among the panels that are off). */
export function moveUp(order: readonly PanelId[], dock: Record<PanelId, Side>, id: PanelId): PanelId[] {
  const i = order.indexOf(id);
  let j = i - 1;
  while (j >= 0 && dock[order[j]] !== dock[id]) j--;
  const next = [...order];
  if (i > 0 && j >= 0) [next[j], next[i]] = [next[i], next[j]];
  return next;
}

/** True when moveUp would change something: another panel on the same side comes first. */
export const canMoveUp = (order: readonly PanelId[], dock: Record<PanelId, Side>, id: PanelId) =>
  order.slice(0, Math.max(0, order.indexOf(id))).some((o) => dock[o] === dock[id]);

/** The panels on one side, in order. With sidebars off there are none. */
export const panelsOn = (side: Exclude<Side, 'off'>, show: boolean, dock: Record<PanelId, Side>, order: readonly PanelId[]) =>
  show ? order.filter((id) => dock[id] === side) : [];

/** A new panel, built like the HUD's own: a fold button with a title and summary, then the body. */
function Panel({ id, title, summary, folded, onFold, children }: {
  id: string; title: string; summary?: string; folded: boolean; onFold: (id: string) => void; children: React.ReactNode;
}) {
  return (
    <aside className={`jv-panel jv-p-${id} ${folded ? 'jv-folded' : ''}`} aria-label={title}>
      <button className="jv-fold" onClick={() => onFold(id)} aria-expanded={!folded}>
        <h2>{title}</h2>
        {folded && summary && <span className="jv-sum">{summary}</span>}
        <ChevronDown className="jv-chev" size={16} aria-hidden />
      </button>
      <div className="jv-body" inert={folded}>
        <div>{children}</div>
      </div>
    </aside>
  );
}

type Reminders = { error?: string; reminders?: { id: number; when: string; text: string }[] };

/** Reminders: the same list "what are my reminders" reads, from this PC, every 30 s while open. */
export function RemindersPanel({ folded, onFold }: { folded: boolean; onFold: (id: string) => void }) {
  const [d, setD] = useState<Reminders | null>(null);
  useEffect(() => {
    if (folded) return;
    let live = true;
    const load = () =>
      fetch(hub() + '/v1/ultron/panel/reminders', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : { error: r.status === 404 ? 'Restart Ultron to load this panel.' : `The server answered ${r.status}.` }))
        .then((x) => live && setD(x))
        .catch(() => live && setD({ error: 'The Ultron server is not answering.' }));
    void load();
    const id = setInterval(() => !document.hidden && void load(), 30000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [folded]);
  const list = d?.reminders ?? [];
  return (
    <Panel id="reminders" title="Reminders" folded={folded} onFold={onFold} summary={d ? (list[0]?.text ?? 'None') : undefined}>
      {!d ? (
        <p className="jv-hint">Reading…</p>
      ) : d.error ? (
        <p className="jv-hint">{d.error}</p>
      ) : !list.length ? (
        <p className="jv-hint">None yet. Say “remind me to … at 5”.</p>
      ) : (
        <ul className="jv-plist">
          {list.slice(0, 8).map((r) => <li key={r.id}><span>{r.text}</span><time>{r.when}</time></li>)}
        </ul>
      )}
    </Panel>
  );
}

export const SCRATCH_KEY = 'ultron.scratch';
export const SCRATCH_MAX = 5000;

const writeScratch = (v: string) => {
  try {
    localStorage.setItem(SCRATCH_KEY, v);
  } catch {
    /* private mode: not kept */
  }
};

/** Saves the latest value `ms` after the last change; flush() saves a waiting value at once. */
export function laterSaver(write: (v: string) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: string | null = null;
  const flush = () => {
    clearTimeout(timer);
    if (waiting !== null) write(waiting);
    waiting = null;
  };
  return {
    set(v: string) {
      waiting = v;
      clearTimeout(timer);
      timer = setTimeout(flush, ms);
    },
    flush,
  };
}

/** Scratchpad: notes saved in this window's storage. Nothing is sent anywhere. */
export function ScratchPanel({ folded, onFold }: { folded: boolean; onFold: (id: string) => void }) {
  const [text, setText] = useState(() => {
    try {
      return (localStorage.getItem(SCRATCH_KEY) ?? '').slice(0, SCRATCH_MAX);
    } catch {
      return '';
    }
  });
  const saver = useRef<ReturnType<typeof laterSaver> | null>(null);
  saver.current ??= laterSaver(writeScratch, 300);
  const change = (v: string) => {
    setText(v);
    saver.current!.set(v);
  };
  // Closing or switching off the panel within the 300 ms still keeps the last words.
  useEffect(() => () => saver.current!.flush(), []);
  return (
    <Panel id="scratch" title="Scratchpad" folded={folded} onFold={onFold} summary={text.split('\n')[0] || 'Empty'}>
      <label className="sr-only" htmlFor="jv-scratch">Scratchpad</label>
      <textarea id="jv-scratch" className="jv-scratch" value={text} maxLength={SCRATCH_MAX} rows={5}
        onChange={(e) => change(e.target.value)} placeholder="Notes for yourself. They stay in this window." />
    </Panel>
  );
}

/** Settings -> Sidebars. */
export function SidebarSettings({ show, dock, order, onChange }: {
  show: boolean; dock: Record<PanelId, Side>; order: PanelId[];
  onChange: (p: { sidebars?: boolean; dock?: Record<PanelId, Side>; dockOrder?: PanelId[] }) => void;
}) {
  const byId = Object.fromEntries(PANELS.map((p) => [p.id, p])) as Record<PanelId, (typeof PANELS)[number]>;
  const up = (id: PanelId) => onChange({ dockOrder: moveUp(order, dock, id) });

  return (
    <fieldset className="jv-sideset">
      <legend>Sidebars</legend>
      <label className="jv-check">
        <input type="checkbox" checked={show} onChange={(e) => onChange({ sidebars: e.target.checked })} />
        <span>Show the side panels</span>
      </label>
      {show && (
        <>
          <p className="jv-hint">Put each panel on the left or right, or turn it off. The arrow moves a panel up its side.</p>
          <ul>
            {order.map((id) => (
              <li key={id}>
                <span>{byId[id].label}<small>{byId[id].hint}</small></span>
                <select aria-label={`${byId[id].label} position`} value={dock[id]} onChange={(e) => onChange({ dock: { ...dock, [id]: e.target.value as Side } })}>
                  {SIDES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <button type="button" className="jv-icon jv-up" onClick={() => up(id)} disabled={!canMoveUp(order, dock, id)} aria-label={`Move ${byId[id].label} up`}>
                  <ArrowUp size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="jv-reset" onClick={() => onChange({ dock: { ...DEFAULT_DOCK }, dockOrder: [...DEFAULT_ORDER] })}>
            Restore the default layout
          </button>
        </>
      )}
    </fieldset>
  );
}
