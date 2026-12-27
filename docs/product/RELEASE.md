# Release readiness — Nashmi Assistant

Versioning: `pyproject.toml` derives the version from git tags
(`vX.Y.Z`). First product release target: **v0.1.0** (tag only after
Saif confirms the name and a clean Windows run). Do not bump versions in
code by hand.

## One-press connect in official builds

End users must never see client ID/secret fields. Official builds inject
the product's own OAuth app credentials at packaging time; the app then
shows only **Sign in** (`one_press` in the accounts catalog). Source /
developer builds without injected credentials keep the manual one-time
setup fields as a fallback.

Injection options (see `src/ultron/connectors/bundled_oauth.py`):

- Environment at build/run: `NASHMI_GOOGLE_CLIENT_ID`,
  `NASHMI_GOOGLE_CLIENT_SECRET`, `NASHMI_GITHUB_CLIENT_ID`,
  `NASHMI_DROPBOX_CLIENT_ID`, `NASHMI_DROPBOX_CLIENT_SECRET`,
  `NASHMI_SPOTIFY_CLIENT_ID`, `NASHMI_SPOTIFY_CLIENT_SECRET`
- Or a `bundled_oauth.json` placed next to the executable by the
  packaging script. It is gitignored — **never commit real values**.

Prerequisite: Google verification (see
[GOOGLE_VERIFICATION.md](GOOGLE_VERIFICATION.md)). Bundling unverified
credentials still shows Google's "unverified app" warning to everyone
except test users.

## Windows packaging

`scripts/build-windows-release.ps1` (run on Windows):

1. Reads bundled credentials from environment variables (CI secrets),
   writes `bundled_oauth.json` into the staging folder only.
2. Installs Python deps with uv and frontend deps with npm.
3. Builds the frontend.
4. Stages the app + `Start Ultron.cmd` launcher + LICENSE/NOTICE/
   CHANGES-FORK.md into `dist/NashmiAssistant/` and zips it.

A signed installer (MSIX/Inno Setup + code-signing certificate) is the
next step after v0.1.0; unsigned zips trigger SmartScreen warnings.
Android packaging follows after the Windows product stabilizes.

## Release checklist

- [ ] Saif confirms product name and domain
- [ ] Privacy/Terms published at stable URLs; support email live
- [ ] Google verification submitted (restricted scopes may need CASA)
- [ ] GitHub/Dropbox/Spotify product apps registered, credentials in CI secrets
- [ ] Clean-machine Windows test: install → one-press Google/GitHub sign-in
- [ ] Tag `v0.1.0`, attach zip + checksums, write release notes in Arabic + English
