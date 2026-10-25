# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
delegated: Vite + vanilla JavaScript, built to static files for Cloudflare Pages; Cloudflare Workers for server endpoints. Chosen because the page is a single camera tool, MediaPipe and the model run in the browser, and Pages serves static output with no framework runtime.

## Users
Deaf and mute people who sign. The deaf person holds or props up their own phone, faces its camera, and signs; a hearing person in front of them hears the spoken result. Contexts: clinics and hospitals, government offices and shops, home and family, schools and universities.

## Product Purpose
Turn sign language captured by an ordinary camera into audible Arabic speech, so a deaf person can be understood by someone who does not sign, without an interpreter.

## Positioning
Runs on the user's own phone in a browser, with the camera video never leaving the device; only landmarks or recognized words reach the server.

## Operating Context
Two people face to face. The signer needs both hands free, so the phone sits on a table or stand, often at arm's length; the screen is glanced at, not studied. The hearing listener may also glance at the screen to read the recognized text. Environments are noisy and brightly or poorly lit (waiting rooms, counters).

## Capabilities and Constraints
- Sign language: Saudi Arabic Sign Language first (KArSL dataset), local Syrian/Levantine signs later.
- Recognition: MediaPipe Holistic landmarks in the browser, plus a trained classifier.
- Arabic RTL interface.
- Undecided: text-to-speech provider for Arabic.

## Evidence on Hand
No user research, testimonials, accuracy figures, or partners yet. Do not fabricate any.

## Product Principles
- The signer stays in control: they hold the device and decide when they are speaking.
- Privacy by construction: video stays on the device.
- Readable from arm's length and by the person across the table.
- Honest about uncertainty: show what was recognized before speaking it, never pretend confidence.

## Accessibility & Inclusion
Primary users are deaf: no information may depend on sound alone; every audio event has a visible equivalent. Large touch targets, high contrast, works one-handed to start and stop.
