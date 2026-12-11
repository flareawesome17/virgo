# The People and Object finders

The editor's People and Object masks (masking Phase 4) run two models in
the page, listed with their sizes and SHA-256 in
`src/lib/photo-edit/detect-models.ts`. Neither comes ready to use, so this
folder says how each was made. `scripts/editor-models.mjs` then checks the
finished files and gathers them for the CDN's `editor-models/` folder.

Run the Python with `-I`, from a virtualenv with `onnx`, `onnxruntime`,
`numpy` and `tflite` installed, and keep the downloads in a folder of their own.

## People: MediaPipe multiclass selfie segmenter (Apache 2.0)

Download (16,371,837 bytes, SHA-256 `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0`):

    https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite

Google publishes it only as TFLite, and the usual converters stop on its
`SUM` and its resizes, so `people_tflite_to_onnx.py` converts exactly the 11
operators it uses:

    python -I people_tflite_to_onnx.py selfie_multiclass_256x256.tflite people-mediapipe-multiclass-v1.onnx

and `people_check.py` runs the TFLite graph in plain NumPy, written from
TFLite's own definitions, and compares (the 2026-12-11 file: max difference
about 1.2e-5, every pixel's class the same):

    python -I people_check.py selfie_multiclass_256x256.tflite people-mediapipe-multiclass-v1.onnx .

Input `image` [1, 256, 256, 3]: RGB, (v − 127.5) / 127.5. Output `logits`
[1, 256, 256, 6] for background, hair, body skin, face skin, clothes and
others (accessories). The editor takes a softmax.

## Object: SAM 2.1 Hiera Tiny (Apache 2.0)

From https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX, folder
`onnx/`, the full-precision files:

| file | bytes | SHA-256 |
| --- | --- | --- |
| vision_encoder.onnx | 354,238 | `4f30aacd3aaefbca81a0b7fe4c1fc96345570ea0a6f80ced599493d1b3be2e8c` |
| vision_encoder.onnx_data | 134,084,864 | `e83df9866a5afe68ea7f0f721f18f65137fc3acbf0da1c74e946d363e09c69cc` |
| prompt_encoder_mask_decoder.onnx | 213,114 | `874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf` |
| prompt_encoder_mask_decoder.onnx_data | 20,958,208 | `e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47` |

    python -I sam_fold.py <downloads> <out>

The encoder studies the photo once (`pixel_values` [1, 3, 1024, 1024],
ImageNet-normalised); the decoder takes a box in that 1024 square with no
points, and answers three masks with a score each and whether anything is
there (`object_score_logits` below 0: nothing).
