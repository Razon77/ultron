import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from '../lib/api';
import { hub } from '../lib/phone';

// Account hub: the user chooses which accounts Ultron is connected to and at
// what permission. Google connect opens the real Google sign-in in the
// browser; other services record the choice until their sign-in is wired.
// No password or key is ever typed into this page.

type Permission = 'off' | 'read' | 'ask' | 'write';

type Service = {
  id: string;
  name: string;
  auth: string;
  capabilities: string[];
  connected: boolean;
  account: string;
  permission: Permission;
};

const PERMISSION_LABELS: Record<Exclude<Permission, 'off'>, string> = {
  read: 'Read only (قراءة بس)',
  ask: 'Ask first (يسألني أول)',
  write: 'Act freely (ينفذ بحرية)',
};

async function call(path: string, body?: unknown): Promise<Service[]> {
  const r = await fetch(hub() + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: authHeaders(body === undefined ? undefined : { 'Content-Type': 'application/json' }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const data = (await r.json().catch(() => ({}))) as { detail?: string };
    throw new Error(data.detail || `accounts ${r.status}`);
  }
  const data = (await r.json()) as { services: Service[] };
  return data.services;
}

export function AccountsSettings() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const run = useCallback(async (path: string, body?: unknown, busyId = '') => {
    try {
      setError('');
      setBusy(busyId);
      setServices(await call(path, body));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach the accounts service on this PC.');
    } finally {
      setBusy('');
    }
  }, []);

  useEffect(() => {
    void run('/v1/ultron/accounts');
  }, [run]);

  return (
    <fieldset>
      <legend>Accounts (الحسابات)</legend>
      <p className="jv-hint">
        Connect only the accounts you choose, at the permission you choose. Google opens its real
        sign-in in your browser (read-only scopes at Read only); no password is typed on this page.
      </p>
      {error && <p className="jv-hint">{error}</p>}
      {services === null && !error && <p className="jv-hint">Loading accounts…</p>}
      {services?.map((s) => (
        <div key={s.id} style={{ marginBottom: 12 }}>
          <div>
            <strong>{s.name}</strong>{' '}
            <span className="jv-hint">
              {s.connected ? `connected${s.account ? `: ${s.account}` : ''}` : 'not connected'} ·{' '}
              {s.capabilities.join(', ')}
            </span>
          </div>
          {s.connected ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <select
                aria-label={`Permission for ${s.name}`}
                value={s.permission}
                onChange={(e) =>
                  void run('/v1/ultron/accounts/permission', {
                    service_id: s.id,
                    permission: e.target.value,
                  })
                }
              >
                {(Object.keys(PERMISSION_LABELS) as Exclude<Permission, 'off'>[]).map((p) => (
                  <option key={p} value={p}>
                    {PERMISSION_LABELS[p]}
                  </option>
                ))}
              </select>
              <button
                className="jv-reset"
                onClick={() => void run('/v1/ultron/accounts/disconnect', { service_id: s.id })}
              >
                Disconnect (افصل)
              </button>
            </div>
          ) : s.id === 'google' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                className="jv-reset"
                disabled={busy === 'google'}
                onClick={() =>
                  void run(
                    '/v1/ultron/accounts/connect',
                    { service_id: 'google', account: '', permission: 'read' },
                    'google',
                  )
                }
              >
                {busy === 'google'
                  ? 'Waiting for Google sign-in… (في انتظار تسجيل الدخول)'
                  : 'Sign in with Google (سجّل دخول Google)'}
              </button>
              <span className="jv-hint">Starts read-only; raise the permission after connecting.</span>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                aria-label={`Account for ${s.name}`}
                placeholder="Account (email or username)"
                value={labels[s.id] ?? ''}
                onChange={(e) => setLabels((m) => ({ ...m, [s.id]: e.target.value }))}
              />
              <button
                className="jv-reset"
                onClick={() =>
                  void run('/v1/ultron/accounts/connect', {
                    service_id: s.id,
                    account: (labels[s.id] ?? '').trim(),
                    permission: 'read',
                  })
                }
              >
                Connect (اربط)
              </button>
            </div>
          )}
        </div>
      ))}
    </fieldset>
  );
}
