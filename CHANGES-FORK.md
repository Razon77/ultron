# Fork changes

This fork is based on OpenUltron by codeWithNitish01, licensed under Apache 2.0.
The original LICENSE and NOTICE files are kept unchanged. Changes made in this
fork are documented here, as the license requires.

## 2026-12-27

- Added `src/ultron/languages/ar.json`: a Sudanese Arabic language pack
  (approval, refusal, remember, forget and remind phrases, plus an Arabic TTS
  voice). Draft pending phrase-by-phrase check by a native Sudanese speaker.
- Added `configs/ultron/prompts/personas/jarvis.md`: a Jarvis-style persona
  (loyal, calm, proactively helpful, Sudanese dialect aware) that treats voice
  as optional and text as the default.
- Product direction for this fork: text-first interface, voice as a per-user
  opt-in, personal assistant first and a product later.
- Added an account hub: `src/ultron/connectors/account_hub.py` (service
  catalog, user choices, permission levels off/read/ask/write, no secrets),
  API routes under `/v1/ultron/accounts`, and an Accounts section in Settings
  with connect/disconnect and a permission selector. Real per-service OAuth
  sign-in is a later pass; connecting records the chosen account and permission.
