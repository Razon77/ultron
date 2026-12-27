import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from '../lib/api';
import { hub } from '../lib/phone';

// Account hub: the user chooses which accounts Ultron is connected to and at
// what permission. Google connect opens the real Google sign-in in the
// browser; GitHub connect uses the OAuth device flow (a code to approve on
// github.com, no client secret); other services record the choice until
// their sign-in is wired. No password or key is ever typed into this page.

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

type GitHubPending = { pending_id: string; user_code: string; verification_uri: string };

async function callRaw(path: string, body: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(hub() + path, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  const data = (await r.json().catch(() => ({}))) as Record<string, unknown> & { detail?: string };
  if (!r.ok) throw new Error(data.detail || `accounts ${r.status}`);
  return data;
}

export function AccountsSettings() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [ghPermission, setGhPermission] = useState<Exclude<Permission, 'off'>>('write');
  const [ghPending, setGhPending] = useState<GitHubPending | null>(null);

  const connectGitHub = useCallback(async () => {
    try {
      setError('');
      setBusy('github');
      const started = (await callRaw('/v1/ultron/accounts/github/start', {
        permission: ghPermission,
      })) as unknown as GitHubPending;
      setGhPending(started);
      // Blocks on the server while it polls GitHub for the approval.
      setServices(
        await call('/v1/ultron/accounts/github/complete', { pending_id: started.pending_id }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'GitHub sign-in did not complete.');
    } finally {
      setGhPending(null);
      setBusy('');
    }
  }, [ghPermission]);

  const cancelGitHub = useCallback(async () => {
    if (!ghPending) return;
    try {
      await callRaw('/v1/ultron/accounts/github/cancel', { pending_id: ghPending.pending_id });
    } catch {
      // The complete call will surface the cancellation either way.
    }
  }, [ghPending]);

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
        Connect only the accounts you choose, at the permission you choose. Google and GitHub open
        their real sign-in in your browser (read-only scopes at Read only); no password is typed on
        this page.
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
                    { service_id: 'google', account: '', permission: 'write' },
                    'google',
                  )
                }
              >
                {busy === 'google'
                  ? 'Waiting for Google sign-in… (في انتظار تسجيل الدخول)'
                  : 'Sign in with Google (سجّل دخول Google)'}
              </button>
              <span className="jv-hint">Starts with read and write; lower the permission after connecting if you want.</span>
            </div>
          ) : s.id === 'github' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                aria-label="Permission for GitHub"
                value={ghPermission}
                disabled={busy === 'github'}
                onChange={(e) => setGhPermission(e.target.value as Exclude<Permission, 'off'>)}
              >
                {(Object.keys(PERMISSION_LABELS) as Exclude<Permission, 'off'>[]).map((p) => (
                  <option key={p} value={p}>
                    {PERMISSION_LABELS[p]}
                  </option>
                ))}
              </select>
              <button className="jv-reset" disabled={busy === 'github'} onClick={() => void connectGitHub()}>
                {busy === 'github'
                  ? 'Waiting for GitHub approval… (في انتظار موافقة GitHub)'
                  : 'Sign in with GitHub (سجّل دخول GitHub)'}
              </button>
              {ghPending && (
                <span className="jv-hint">
                  Open{' '}
                  <a href={ghPending.verification_uri} target="_blank" rel="noreferrer">
                    {ghPending.verification_uri}
                  </a>{' '}
                  and enter code <strong>{ghPending.user_code}</strong>{' '}
                  <button className="jv-reset" onClick={() => void cancelGitHub()}>
                    Cancel (إلغاء)
                  </button>
                </span>
              )}
              {!ghPending && (
                <span className="jv-hint">
                  Read only cannot see private repos; reconnect to change scopes.
                </span>
              )}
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
                    permission: 'write',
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
