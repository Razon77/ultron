/**
 * An AI phones a real number for you, from the phone alone, through a call service you chose and pay.
 * "Call +1 415 555 0100 and ask if a table is free": Ultron says the number and the words, and dials
 * only after your "yes". The PC has the same in ai_calls.py; docs/development/call-services.md says how to add a service.
 */
import { invoke } from '@tauri-apps/api/core';
import { errorText } from './brain';
import type { PhoneLink } from './phone';

type Keys = Record<string, string>;
type Send = (method: 'GET' | 'POST' | 'PUT', url: string, header: string, key: string, body?: unknown) => Promise<any>;
export type CallService = {
  label: string;
  site: string;
  price: string;
  needs: [key: string, name: string][];
  start: (send: Send, k: Keys, number: string, message: string) => Promise<string>;
  result: (send: Send, k: Keys, id: string) => Promise<{ ended: boolean; said?: string }>;
};

const MINUTES = 5;
const opening = (message: string) => `Hello, this is an AI assistant calling on behalf of someone. ${message}`;
const prompt = (message: string) =>
  'You are an AI assistant on a phone call for the person who sent you. Start by saying you are an AI assistant, and never claim to be human. ' +
  `Your only task: ${message} ` +
  'Be short and polite. Never agree to pay, buy or sign anything, and never give or ask for passwords, codes or card numbers. If they don\'t want to talk, say sorry and end the call.';

export const CALL_SERVICES: Record<string, CallService> = {
  bland: {
    label: 'Bland',
    site: 'bland.ai',
    price: 'about $0.14 a minute',
    needs: [['key', 'API key']],
    start: async (send, k, number, message) =>
      (await send('POST', 'https://api.bland.ai/v1/calls', 'authorization', k.key, { phone_number: number, task: prompt(message), first_sentence: opening(message), max_duration: MINUTES, record: false })).call_id,
    result: async (send, k, id) => {
      const r = await send('GET', `https://api.bland.ai/v1/calls/${id}`, 'authorization', k.key);
      return { ended: !!r.completed, said: r.summary || r.concatenated_transcript || r.error_message };
    },
  },
  vapi: {
    label: 'Vapi',
    site: 'vapi.ai',
    price: 'Vapi’s own price, plus your phone company’s',
    needs: [['key', 'Private API key'], ['from', 'Phone number ID, to call from']],
    start: async (send, k, number, message) =>
      (await send('POST', 'https://api.vapi.ai/call', 'authorization', `Bearer ${k.key}`, {
        phoneNumberId: k.from,
        customer: { number },
        assistant: { firstMessage: opening(message), maxDurationSeconds: MINUTES * 60, artifactPlan: { recordingEnabled: false }, model: { provider: 'openai', model: 'gpt-6-luna', messages: [{ role: 'system', content: prompt(message) }] } },
      })).id,
    result: async (send, k, id) => {
      const r = await send('GET', `https://api.vapi.ai/call/${id}`, 'authorization', `Bearer ${k.key}`);
      return { ended: r.status === 'ended', said: r.analysis?.summary || r.artifact?.transcript };
    },
  },
  vomyra: {
    label: 'Vomyra (India)',
    site: 'vomyra.com',
    price: 'about 6 rupees a minute, plus the monthly plan',
    needs: [['key', 'API key'], ['assistant', 'ID of an assistant only for Ultron (its text gets rewritten)']],
    start: async (send, k, number, message) => {
      // A call can't carry its own text here, so the assistant gets it first.
      await send('PUT', `https://api.vomyra.com/v1/assistants/${encodeURIComponent(k.assistant)}`, 'x-api-key', k.key, { system_prompt: prompt(message), welcome_message: opening(message) });
      return (await send('POST', 'https://api.vomyra.com/v1/calls', 'x-api-key', k.key, { customer_number: number, customer_name: 'Customer', assistant_id: k.assistant })).data.id;
    },
    result: async (send, k, id) => {
      const { data } = await send('GET', `https://api.vomyra.com/v1/calls/${id}`, 'x-api-key', k.key);
      return { ended: data.active === false, said: (data.transcript ?? []).map((t: { role: string; content: string }) => `${t.role}: ${t.content}`).join(' ') };
    },
  },
};

const viaAndroid: Send = async (method, url, header, key, body) =>
  JSON.parse((await invoke<{ text: string }>('plugin:ultronbrain|call', { method, url, header, key, body: body ? JSON.stringify(body) : '' })).text);

/** The keys of every service, kept as one encrypted text in the link. */
export function callKeys(link: PhoneLink): Record<string, Keys> {
  try {
    return JSON.parse(link.callKeys || '{}');
  } catch {
    return {};
  }
}

export function callSetup(link: PhoneLink): { id: string; service: CallService; keys: Keys } | null {
  const service = CALL_SERVICES[link.callService];
  const keys = callKeys(link)[link.callService] ?? {};
  return service && service.needs.every(([k]) => keys[k]) ? { id: link.callService, service, keys } : null;
}

/** '098765 43210' with +91 -> '+919876543210'; '' if it isn't a full number, so 112 and 911 are never called. */
export function fullNumber(text: string, country: string): string {
  let n = text.replace(/[\s().-]/g, '').replace(/^00/, '+');
  const home = country.replace(/\D/g, '');
  // A leading 0 is only dialled inside the country, except in Italy.
  if (home && /^\d{7,14}$/.test(n)) n = `+${home}${home === '39' ? n : n.replace(/^0/, '')}`;
  return /^\+[1-9]\d{8,14}$/.test(n) ? n : '';
}

const ASKS = /^(?:please )?(?:call|phone|ring) (\+?[\d ().-]{3,24}?),? and (ask|tell|say)(?: to)?(?: (?:them|him|her|if they))? (.{2,500})$/i;
const RESULT = /^(?:how did (?:the|my|that) call go|what did they say(?: on the (?:phone|call))?|is the call over)$/i;
const YES = /^(?:yes|yeah|yep|sure|ok|okay|haan|हाँ|हां|sí|sim)(?:[\s,]+(?:please|ultron|call|call them|go ahead))*$/i;

let waiting: { number: string; message: string; id: string; at: number } | null = null;
let last: { id: string; call: string } | null = null; // ponytail: the last call only, forgotten when the app closes

/** What Ultron says, or null when the sentence isn't about an AI call. */
export async function callCommand(said: string, link: PhoneLink, send: Send = viaAndroid): Promise<string | null> {
  const text = said.trim().replace(/^(?:(?:hey|ok|okay) )?ultron[\s,.!]+/i, '').replace(/[\s.!?]+$/, '');
  const setup = callSetup(link);
  const asked = waiting;
  waiting = null; // anything but a yes drops it
  if (asked && Date.now() - asked.at < 120_000) {
    if (YES.test(text)) {
      if (setup?.id !== asked.id) return 'I didn’t call, because the call service was changed. Ask me again.';
      try {
        last = { id: setup.id, call: String(await setup.service.start(send, setup.keys, asked.number, asked.message)) };
        return `Calling ${asked.number} now. Ask me “how did the call go” when it’s over.`;
      } catch (e) {
        // The service may have dialled already, so never try again by ourselves.
        const code = errorText(e);
        return /^4\d\d$/.test(code)
          ? `${setup.service.label} refused the call (error ${code}). Check your key and your credit there.`
          : `${setup.service.label} didn’t answer. The call may have started: check there before you try again.`;
      }
    }
    if (/^(?:no|nope|cancel|stop|don['’]?t(?: call)?|nahi|नहीं)\b/i.test(text)) return 'Okay, I won’t call.';
  }
  if (last && RESULT.test(text)) {
    if (setup?.id !== last.id) return 'The call service was changed, so I can’t look that call up.';
    try {
      const r = await setup.service.result(send, setup.keys, last.call);
      return r.ended ? r.said || 'The call is over, but there is no text of it.' : 'The call isn’t over yet.';
    } catch {
      return `I couldn’t reach ${setup.service.label}. Try again in a moment.`;
    }
  }
  const m = text.match(ASKS);
  if (!m) return null;
  if (!setup) return 'An AI can make that call for you, through a service you pay. Set it up in Settings, AI phone calls.';
  const number = fullNumber(m[1], link.callCountry);
  if (!number) return 'That isn’t a full phone number. Say it with its country code, like +1 or +91.';
  const how = m[2].toLowerCase();
  const message = `${how === 'ask' ? 'I have a question: ' : how === 'tell' ? 'I have a message: ' : ''}${m[3]}.`;
  waiting = { number, message, id: setup.id, at: Date.now() };
  return `I’m about to have an AI call ${number} through ${setup.service.label} and say: “${message}” The call costs ${setup.service.price}. Say yes to call, or cancel.`;
}
