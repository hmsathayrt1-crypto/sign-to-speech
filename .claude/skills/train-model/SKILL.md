---
name: train-model
description: Extract landmarks from sign-language videos, train the sign classifier, evaluate it signer-independently, and export it to the browser. Use when adding signs or data, retraining, changing the frame features, or checking model accuracy.
---

# Training the sign model

Everything lives in `training/`. The browser model is `web/public/model/sign.onnx`
with its vocabulary in `web/public/model/labels.json`.

## The one rule: features must match

The browser and Python must turn a frame into the same 378 numbers.

- Frame layout: `training/features.py` and `web/src/features.js`. Change both
  together, never one.
- Resampling to 32 frames: `resample()` in `train.py` and in
  `web/src/recognizer.js` (nearest frame, halves round to even).
- Landmarks come from the same MediaPipe model file in both places:
  `holistic_landmarker/float16/1`, downloaded by `web/scripts/fetch-assets.mjs`.
  `extract.py` reads it from `web/public/mediapipe/`, so run `npm run assets`
  in `web/` first.
- KArSL videos are mirrored (Kinect), so MediaPipe's "left" hand is the
  signer's right. The browser mirrors the camera frame before MediaPipe
  (`mirroredFrame()` in main.js) to match. Both feature files store hands by
  the signer's side. Test end to end with an `hflip`-ed KArSL video as the
  fake camera; an unflipped one no longer matches a real phone.
- The dictionary animations come from `python make_guide.py`; rerun it after
  retraining (it picks each sign's clearest clip with the current model).
- Normalization (shoulder centring, hand-local coordinates) is inside the
  model (`Normalize` in `train.py`), so it is exported with it.

## Steps

```bash
pip install mediapipe opencv-python-headless torch onnx onnxscript openpyxl
cd web && npm run assets && cd ../training

python extract.py            # downloads KArSL-100 per signer, ~3-4 h on 4 CPUs
python train.py eval         # leave-one-signer-out accuracy (3 folds)
python train.py final        # trains on all signers, exports the ONNX model
```

`extract.py` needs `libegl1` and `libgles2` on Linux (`apt-get install`) and
`7z` (`p7zip-full`). It keeps peak disk use near one archive by deleting raw
videos after each one; the outputs are `training/data/*.npz` (gitignored).

## Reporting accuracy

Report the leave-one-signer-out numbers, not a random split: KArSL has only
three signers, and a random split puts the same person in train and test,
which hides how the model does on a new user. Record results in
`docs/PLAN.md` with the date.

## After exporting

1. Check the export: `python -c` load `sign.onnx` with onnxruntime and
   compare with the PyTorch output on a few clips (difference < 1e-5).
2. If the vocabulary changed, regenerate `labels.json` from the label sheet
   and keep the `word` field (the clean display word the server also checks).
3. Build and run the browser check in the `deploy` skill.
