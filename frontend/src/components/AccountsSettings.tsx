import { useCallback, useEffect, useState } from 'react';
import { authHeaders } from '../lib/api';
import { hub } from '../lib/phone';

// Account hub: the user chooses which accounts Ultron is connected to and at
// what permission. Google connect opens the real Google sign-in in the
// browser; GitHub connect uses the OAuth device flow (a code to approve on
// github.com, no client secret); WhatsApp connect shows a QR code to scan
// with the phone; Telegram connect takes a BotFather bot token in a
// password field, validated server-side and never shown again; Slack,
// Discord and Notion do the same with an app/bot/integration token; other
// services record the choice until their sign-in is wired. New connections
// default to "ask" (read freely, write only after approval).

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

type WhatsAppPending = { pending_id: string; qr_data_url: string };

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
  const [ghPermission, setGhPermission] = useState<Exclude<Permission, 'off'>>('ask');
  const [ghPending, setGhPending] = useState<GitHubPending | null>(null);
  const [waPermission, setWaPermission] = useState<Exclude<Permission, 'off'>>('ask');
  const [waPending, setWaPending] = useState<WhatsAppPending | null>(null);
  const [tgPermission, setTgPermission] = useState<Exclude<Permission, 'off'>>('ask');
  const [tgToken, setTgToken] = useState('');
  const [tokenPerms, setTokenPerms] = useState<Record<string, Exclude<Permission, 'off'>>>({});
  const [tokens, setTokens] = useState<Record<string, string>>({});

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

  const connectWhatsApp = useCallback(async () => {
    try {
      setError('');
      setBusy('whatsapp');
      const started = (await callRaw('/v1/ultron/accounts/whatsapp/start', {
        permission: waPermission,
      })) as unknown as { pending_id: string; state: string; qr_data_url: string };
      setWaPending({ pending_id: started.pending_id, qr_data_url: started.qr_data_url });
      // Poll while the user scans; the QR rotates, so swap in the fresh one.
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const status = (await callRaw('/v1/ultron/accounts/whatsapp/status', {
          pending_id: started.pending_id,
        })) as unknown as {
          state: string;
          qr_data_url: string;
          error: string;
          services?: Service[];
        };
        if (status.state === 'connected') {
          if (status.services) setServices(status.services);
          break;
        }
        if (status.state === 'expired' || status.state === 'error') {
          throw new Error(status.error || 'WhatsApp linking did not complete.');
        }
        if (status.qr_data_url) {
          setWaPending({ pending_id: started.pending_id, qr_data_url: status.qr_data_url });
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'WhatsApp linking did not complete.');
    } finally {
      setWaPending(null);
      setBusy('');
    }
  }, [waPermission]);

  const cancelWhatsApp = useCallback(async () => {
    if (!waPending) return;
    try {
      await callRaw('/v1/ultron/accounts/whatsapp/cancel', { pending_id: waPending.pending_id });
    } catch {
      // The status poll will surface the cancellation either way.
    }
  }, [waPending]);

  const connectTelegram = useCallback(async () => {
    const token = tgToken.trim();
    if (!token) {
      setError('Paste the bot token from @BotFather first. (الصق توكن البوت من BotFather أول.)');
      return;
    }
    setTgToken(''); // never keep or show the token after submit
    try {
      setError('');
      setBusy('telegram');
      setServices(
        await call('/v1/ultron/accounts/telegram/connect', {
          bot_token: token,
          permission: tgPermission,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Telegram linking did not complete.');
    } finally {
      setBusy('');
    }
  }, [tgToken, tgPermission]);

  const connectToken = useCallback(
    async (serviceId: string, label: string) => {
      const token = (tokens[serviceId] ?? '').trim();
      if (!token) {
        setError(`Paste the ${label} token first. (الصق التوكن أول.)`);
        return;
      }
      setTokens((m) => ({ ...m, [serviceId]: '' })); // never keep or show it after submit
      try {
        setError('');
        setBusy(serviceId);
        setServices(
          await call(`/v1/ultron/accounts/${serviceId}/connect`, {
            token,
            permission: tokenPerms[serviceId] ?? 'ask',
          }),
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : `${label} linking did not complete.`);
      } finally {
        setBusy('');
      }
    },
    [tokens, tokenPerms],
  );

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
        Connect only the accounts you choose, at the permission you choose. New connections start
        at Ask first (اسألني أول): read freely, write only after your approval. Google and GitHub
        open their real sign-in in your browser, WhatsApp shows a QR code to scan with your
        phone, Telegram takes a BotFather bot token, and Slack, Discord and Notion take an
        app token pasted here and checked with the service.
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
                    { service_id: 'google', account: '', permission: 'ask' },
                    'google',
                  )
                }
              >
                {busy === 'google'
                  ? 'Waiting for Google sign-in… (في انتظار تسجيل الدخول)'
                  : 'Sign in with Google (سجّل دخول Google)'}
              </button>
              <span className="jv-hint">Starts at Ask first: reads freely, writes only after your approval. Change it any time after connecting.</span>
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
          ) : s.id === 'whatsapp' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                aria-label="Permission for WhatsApp"
                value={waPermission}
                disabled={busy === 'whatsapp'}
                onChange={(e) => setWaPermission(e.target.value as Exclude<Permission, 'off'>)}
              >
                {(Object.keys(PERMISSION_LABELS) as Exclude<Permission, 'off'>[]).map((p) => (
                  <option key={p} value={p}>
                    {PERMISSION_LABELS[p]}
                  </option>
                ))}
              </select>
              <button
                className="jv-reset"
                disabled={busy === 'whatsapp'}
                onClick={() => void connectWhatsApp()}
              >
                {busy === 'whatsapp'
                  ? 'Waiting for QR scan… (في انتظار مسح الكود)'
                  : 'Link WhatsApp by QR (اربط واتساب بالكود)'}
              </button>
              {waPending?.qr_data_url && (
                <span className="jv-hint">
                  <img
                    src={waPending.qr_data_url}
                    alt="WhatsApp QR code"
                    width={180}
                    height={180}
                    style={{ display: 'block', background: '#fff', padding: 6 }}
                  />
                  On your phone: WhatsApp → Settings → Linked devices → Link a device, then scan
                  this code. (من تلفونك: واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز،
                  وامسح الكود ده.){' '}
                  <button className="jv-reset" onClick={() => void cancelWhatsApp()}>
                    Cancel (إلغاء)
                  </button>
                </span>
              )}
              {!waPending && (
                <span className="jv-hint">
                  Needs Node.js 22+ on this PC. Read only never sends; Ask first needs your
                  approval to send.
                </span>
              )}
            </div>
          ) : s.id === 'telegram' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                aria-label="Permission for Telegram"
                value={tgPermission}
                disabled={busy === 'telegram'}
                onChange={(e) => setTgPermission(e.target.value as Exclude<Permission, 'off'>)}
              >
                {(Object.keys(PERMISSION_LABELS) as Exclude<Permission, 'off'>[]).map((p) => (
                  <option key={p} value={p}>
                    {PERMISSION_LABELS[p]}
                  </option>
                ))}
              </select>
              <input
                aria-label="Telegram bot token"
                type="password"
                autoComplete="off"
                placeholder="Bot token (توكن البوت)"
                value={tgToken}
                disabled={busy === 'telegram'}
                onChange={(e) => setTgToken(e.target.value)}
              />
              <button
                className="jv-reset"
                disabled={busy === 'telegram'}
                onClick={() => void connectTelegram()}
              >
                {busy === 'telegram'
                  ? 'Checking bot token… (بنتحقق من التوكن)'
                  : 'Link Telegram bot (اربط بوت تيليجرام)'}
              </button>
              <span className="jv-hint">
                Create a bot with{' '}
                <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">
                  @BotFather
                </a>{' '}
                (/newbot), copy its token, and paste it here. It is checked with Telegram, stored
                on this PC only, and never shown again. This links a bot, not your personal
                account. (اعمل بوت من BotFather بأمر /newbot وانسخ التوكن والصقو هنا؛ بيتحقق
                منو وبيتحفظ في الجهاز ده بس وما بيظهر تاني. ده ربط بوت، ما حسابك الشخصي.)
                Read only never sends; Ask first needs your approval to send.
              </span>
            </div>
          ) : s.id === 'slack' || s.id === 'discord' || s.id === 'notion' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                aria-label={`Permission for ${s.name}`}
                value={tokenPerms[s.id] ?? 'ask'}
                disabled={busy === s.id}
                onChange={(e) =>
                  setTokenPerms((m) => ({ ...m, [s.id]: e.target.value as Exclude<Permission, 'off'> }))
                }
              >
                {(Object.keys(PERMISSION_LABELS) as Exclude<Permission, 'off'>[]).map((p) => (
                  <option key={p} value={p}>
                    {PERMISSION_LABELS[p]}
                  </option>
                ))}
              </select>
              <input
                aria-label={`${s.name} token`}
                type="password"
                autoComplete="off"
                placeholder="Token (التوكن)"
                value={tokens[s.id] ?? ''}
                disabled={busy === s.id}
                onChange={(e) => setTokens((m) => ({ ...m, [s.id]: e.target.value }))}
              />
              <button
                className="jv-reset"
                disabled={busy === s.id}
                onClick={() => void connectToken(s.id, s.name)}
              >
                {busy === s.id
                  ? 'Checking token… (بنتحقق من التوكن)'
                  : `Link ${s.name} (اربط)`}
              </button>
              <span className="jv-hint">
                {s.id === 'slack' && (
                  <>
                    Create an app at{' '}
                    <a href="https://api.slack.com/apps" target="_blank" rel="noreferrer">
                      api.slack.com/apps
                    </a>
                    , add scopes under OAuth &amp; Permissions (bot: chat:write; user: the
                    channels/groups/im read+history scopes), install it to your workspace, and
                    paste the Bot (xoxb-) or User (xoxp-) OAuth Token here. (اعمل تطبيق في سلاك،
                    ضيف الصلاحيات، ثبّتو في مساحة عملك، والصق التوكن هنا.){' '}
                  </>
                )}
                {s.id === 'discord' && (
                  <>
                    Create an app at{' '}
                    <a
                      href="https://discord.com/developers/applications"
                      target="_blank"
                      rel="noreferrer"
                    >
                      discord.com/developers
                    </a>
                    , add a Bot, copy its token, invite the bot to your server, and paste the
                    token here. This links a bot, not your personal account. (اعمل تطبيق وبوت
                    في بوابة مطورين ديسكورد، انسخ توكن البوت، ادعوه لسيرفرك، والصق التوكن
                    هنا. ده ربط بوت، ما حسابك الشخصي.){' '}
                  </>
                )}
                {s.id === 'notion' && (
                  <>
                    Create an internal integration at{' '}
                    <a href="https://www.notion.so/my-integrations" target="_blank" rel="noreferrer">
                      notion.so/my-integrations
                    </a>
                    , copy its secret, share the pages you want with the integration in Notion,
                    and paste the secret here. (اعمل تكامل داخلي في نوشن، انسخ السر، شارك
                    الصفحات العايزها مع التكامل، والصق السر هنا.){' '}
                  </>
                )}
                The token is checked with the service, stored on this PC only, and never shown
                again. Read only never writes; Ask first needs your approval to write.
              </span>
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
                    permission: 'ask',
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
