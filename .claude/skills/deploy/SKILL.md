---
name: deploy
description: Build, check, and deploy the sign-to-speech web app (Cloudflare Pages with Pages Functions and Workers AI). Use when publishing a change, testing the app in a browser, or checking the live site.
---

# Build, check, deploy

The app is one Cloudflare Pages project, `sign-to-speech`:
- `web/dist/`: the static app (Vite build).
- `web/functions/api/`: Pages Functions (Workers runtime) with the `AI`
  binding: `sentence.js` (sign words → sentence) and `speak.js` (Arabic
  speech, only when `TTS_MODEL` is set in `web/wrangler.jsonc`).

Credentials come from `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the
environment. Never write them into the repository.

## 1. Build

```bash
cd web
npm ci
npm run build        # also fetches the MediaPipe model and wasm into public/
```

## 2. Check before deploying

- Endpoints locally: `npx wrangler pages dev dist --port 8788`. The `AI`
  binding is remote and needs the token; without it, test with a copy of
  the config that drops `ai` (sentence falls back to joining the words).
  - `POST /api/sentence {"words":["مريض","صداع"]}` → a sentence.
  - `POST /api/sentence {"words":["hello"]}` → 400 `unknown_word`.
- Browser: Playwright's Chromium with a fake camera fed from a video:
  `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream
  --use-file-for-fake-video-capture=<file.y4m>` (make the `.y4m` with
  ffmpeg at 1280x720). Check the board text, the hand meters, the console
  for errors, and no horizontal scroll at 390px width. Headless rendering
  runs MediaPipe at ~1 frame per second, so judge function, not speed.
- UI changes: follow the `impeccable` skill and run its detector.

## 3. Deploy

```bash
cd web
npx wrangler pages deploy dist --project-name sign-to-speech --branch main
```

The first deploy creates the project (`npx wrangler pages project create
sign-to-speech --production-branch main` if it asks). Note the deployment
URL it prints; that is the rollback point.

## 4. After deploying

- Open the production URL: page loads, `/model/sign.onnx` and
  `/mediapipe/holistic_landmarker.task` return 200.
- `POST /api/sentence` with two vocabulary words returns `"source":"ai"`.
- If anything fails, roll back to the previous deployment from the Pages
  dashboard or redeploy the previous commit, then record it.
- Record the deploy (date, URL, what changed) in `docs/PLAN.md`.

## Choosing Workers AI models

List what the account offers before changing `LLM_MODEL` or `TTS_MODEL`:

```bash
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/models/search?task=Text-to-Speech"
```

Only set `TTS_MODEL` to a model that actually speaks Arabic; otherwise leave
it empty and the browser's Arabic voice is used.
