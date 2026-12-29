# AI call services

Ultron can have an AI phone someone for you: "Call +1 415 555 0100 and ask if a table for two is free at eight."
The call goes through a service you choose and pay yourself. Ultron reads out the number, the message and the price first, and dials only after your "yes".

| Service | Setting | Price | Calls to |
|---|---|---|---|
| [Bland](https://www.bland.ai) | `bland` | about $0.14 a minute | many countries; outside the US after a first purchase |
| [Vapi](https://vapi.ai) | `vapi` | Vapi's price plus your phone company's | wherever the number you import can call |
| [Vomyra](https://vomyra.com) | `vomyra` | about ₹6 a minute plus the monthly plan | India; other countries on request |

Prices were read in December 2026. Check the service's own page before you sign up.

**On the PC:** run Ultron's setup again, say yes to the optional extras, then yes to AI phone calls.

**On Android:** open Settings, AI phone calls. While the phone is linked to your PC, the PC makes the call with its own service.

Ultron tells Bland and Vapi not to record, and to end a call after 5 minutes. With Vomyra, check both in your own account.

You are responsible for following your country's rules on automated calls.

## Add a service for your country

Pull requests are welcome. The PC part is in `src/ultron/server/ai_calls.py`:

1. Write a `start` function. It places one call and returns the service's id for it.
2. Write a `result` function. It returns whether the call ended, and the transcript or summary.
3. Add one `Service` entry to `SERVICES`: name, website, price, and the settings it needs. Setup, the question before the call and the tests pick it up from there.
4. Add a row to the table above.

For Android, add the same service to `CALL_SERVICES` in `frontend/src/lib/aiCalls.ts`, and its address to `CALL_SERVICES` in `BrainPlugin.kt`. Settings shows it by itself.

Rules every service must keep:

- The other person hears the opening first, so they know it's an AI. The AI follows the prompt. Both are already written: `_opening` and `_prompt`, or `opening` and `prompt` on Android.
- One request places one call. No retries, no lists of numbers.
- The address of the service is fixed in the code and starts with `https://`.
- No new dependency: use `_send`, or `send` on Android.
- Switch recording off where the service lets you. Some record by default.

In the pull request, link the service's API documentation and say what you tested: a real call to your own phone, from start to transcript. Leave out your key, your phone number and the call id.

Run the tests:

```bash
uv run pytest tests/server/test_ai_calls.py tests/test_first_run.py
cd frontend && npx vitest run src/lib/aiCalls.test.ts
```
