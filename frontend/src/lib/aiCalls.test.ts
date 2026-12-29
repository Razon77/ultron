import { describe, expect, it, vi } from 'vitest';
import { CALL_SERVICES, callCommand, callSetup, fullNumber } from './aiCalls';
import { loadLink } from './phone';

const setup = (id: string) => ({
  ...loadLink(),
  callService: id,
  callCountry: '+91',
  callKeys: JSON.stringify({ [id]: Object.fromEntries((CALL_SERVICES[id]?.needs ?? []).map(([k]) => [k, `test-${k}`])) }),
});
const answer = () => vi.fn(async (..._: unknown[]) => ({ call_id: 'c1', id: 'c1', completed: true, summary: 'Yes, it is free.', data: { id: 'c1' } }) as any);
const ASK = 'Call +1 415 555 0100 and ask if a table for two is free';

describe('AI phone calls', () => {
  it('dials only after a yes, once', async () => {
    const send = answer();
    const link = setup('bland');
    const said = await callCommand(ASK, link, send);
    for (const part of ['+14155550100', 'a table for two is free', 'Bland', '$0.14']) expect(said).toContain(part);
    expect(send).not.toHaveBeenCalled();
    expect(await callCommand('yes', link, send)).toContain('Calling +14155550100');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await callCommand('yes', link, send)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await callCommand('How did the call go?', link, send)).toBe('Yes, it is free.');
  });

  it.each(['no', 'cancel', 'what time is it', 'yes but later'])('“%s” calls nobody, and neither does a later yes', async (reply) => {
    const send = answer();
    await callCommand(ASK, setup('bland'), send);
    await callCommand(reply, setup('bland'), send);
    expect(await callCommand('yes', setup('bland'), send)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('a yes two minutes later calls nobody', async () => {
    vi.useFakeTimers();
    const send = answer();
    await callCommand(ASK, setup('bland'), send);
    vi.advanceTimersByTime(121_000);
    expect(await callCommand('yes', setup('bland'), send)).toBeNull();
    vi.useRealTimers();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(Object.keys(CALL_SERVICES))('%s: says it is an AI, and calls the right number', async (id) => {
    const send = answer();
    await callCommand(ASK, setup(id), send);
    await callCommand('yes', setup(id), send);
    const sent = JSON.stringify(send.mock.calls);
    for (const part of ['+14155550100', 'this is an AI assistant', 'never claim to be human', 'a table for two']) expect(sent).toContain(part);
    expect(send.mock.calls.every(([, url]) => String(url).startsWith('https://'))).toBe(true);
  });

  it('asks Bland and Vapi not to record', async () => {
    for (const [id, off] of [['bland', '"record":false'], ['vapi', '"recordingEnabled":false']]) {
      const send = answer();
      await callCommand(ASK, setup(id), send);
      await callCommand('yes', setup(id), send);
      expect(JSON.stringify(send.mock.calls)).toContain(off);
    }
  });

  it('says why a call failed, and never tries twice', async () => {
    const send = vi.fn(async () => { throw { message: '402' }; }); // how Android's plugins reject
    await callCommand(ASK, setup('bland'), send);
    expect(await callCommand('yes', setup('bland'), send)).toContain('error 402');
    for (const unsure of ['SocketTimeoutException', '504']) {
      const slow = vi.fn(async () => { throw { message: unsure }; });
      await callCommand(ASK, setup('bland'), slow);
      expect(await callCommand('yes', setup('bland'), slow)).toContain('may have started');
      expect(slow).toHaveBeenCalledTimes(1);
    }
  });

  it('is off without a key, and leaves other sentences alone', async () => {
    const none = { ...setup('bland'), callKeys: '' };
    expect(callSetup(none)).toBeNull();
    expect(await callCommand(ASK, none)).toContain('Settings');
    for (const other of ['call 98765 43210', 'call mom and ask her about dinner', 'yes'])
      expect(await callCommand(other, setup('vapi'))).toBeNull();
  });

  it.each([
    ['+1 (415) 555-0100', '', '+14155550100'],
    ['0044 20 7946 0958', '', '+442079460958'],
    ['098765 43210', '+91', '+919876543210'],
    ['06 1234 5678', '39', '+390612345678'],
    ['98765 43210', '', ''],
    ['112', '+91', ''],
    ['911', '+1', ''],
  ])('number %s with %s', (typed, home, full) => expect(fullNumber(typed, home)).toBe(full));
});
