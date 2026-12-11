"""
Folds each half of SAM 2.1 Hiera Tiny (the onnx-community export keeps its
weights in a separate .onnx_data file) into one .onnx file, so the editor
downloads, checks and caches it as one file like the other finders.

  python -I sam_fold.py <folder with the four downloaded files> <out folder>
"""
import sys, onnx

src, out = sys.argv[1], sys.argv[2]
for name, kept in [('vision_encoder', 'object-sam2.1-tiny-encoder-v1'), ('prompt_encoder_mask_decoder', 'object-sam2.1-tiny-decoder-v1')]:
    model = onnx.load(f'{src}/{name}.onnx', load_external_data=True)
    onnx.save_model(model, f'{out}/{kept}.onnx', save_as_external_data=False)
    print(kept)
