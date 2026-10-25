---
name: deploy
description: Build, check, and deploy the sign-to-speech web app to Cloudflare Pages. Use when publishing a change, testing the app in a browser, or checking the live site.
---

# Build, check, deploy

The app is one static Cloudflare Pages project, `sign-to-speech` (`web/dist/`).
Everything runs in the browser: MediaPipe tracking, the ONNX sign model,
sentence building (`web/src/sentence.js`), and speech (device Arabic voice,
else the Piper clips in `web/public/voice/`). There is no server code and no
AI service: do not add Workers AI or other hosted model calls.

Credentials come from `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the
environment; never write them into the repository. The token is an account
token: verify it at `/accounts/$CLOUDFLARE_ACCOUNT_ID/tokens/verify`, not
`/user/tokens/verify`. It needs Pages edit permission.

## 1. Build

```bash
cd web
npm ci
npm run build        # also fetches the MediaPipe model and wasm into public/
```

## 2. Check before deploying

- Browser, with Playwright's Chromium and a fake camera fed from a video:
  `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream
  --use-file-for-fake-video-capture=<file.y4m>` (make the `.y4m` with ffmpeg
  at 1280x720). Check the board text, the hand meters, the console for
  errors, and no horizontal scroll at 390px. Headless rendering runs
  MediaPipe at about 1 frame per second, so judge function, not speed.
- Recognition parity: under `npx vite`, import `/src/tracker.js`,
  `/src/features.js` and `/src/recognizer.js` in the page, step a KArSL
  video frame by frame (15 fps, drawn at 1280x720), and check
  `recognizer.classify()` names the right sign.
- Sentences: `node` can import `web/src/sentence.js` directly; check a few
  sign-id sequences read as correct Arabic.
- UI changes: follow the `impeccable` skill and run its detector.

- Offline cache: `npm run build` writes `dist/sw.js` (scripts/build-sw.mjs)
  with a content hash per file. Under `npx vite preview`, load the page,
  wait for `navigator.serviceWorker.ready`, start the camera, then set the
  browser context offline, reload and start again: it must still run.

## 3. Deploy

```bash
cd web
npx wrangler pages project create sign-to-speech --production-branch main --force   # first time only; --force keeps it a Pages project (wrangler 4.149)
npx wrangler pages deploy dist --project-name sign-to-speech --branch main --commit-dirty=true
```

Note the deployment URL it prints; the previous deployment is the rollback
point (Pages dashboard → Deployments → Rollback).

## 4. After deploying

- `https://sign-to-speech.pages.dev/` returns 200, and so do
  `/model/sign.onnx`, `/model/labels.json`, `/voice/index.json` and
  `/mediapipe/holistic_landmarker.task`.
- Open the page in Playwright and press «ابدأ»: no console errors.
- If anything fails, roll back and record it.
- Record the deploy (date, URL, what changed) in `docs/PLAN.md`.
