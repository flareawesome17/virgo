"""A plain NumPy run of the TFLite graph, written from TFLite's own definitions, to check the ONNX file against."""
import sys, numpy as np, tflite, onnxruntime as ort
sys.path.insert(0, sys.argv[3]); from people_tflite_to_onnx import load, const, opts, OPS

def same_pad(n, k, s, d=1):
    out = -(-n // s); total = max((out - 1) * s + (k - 1) * d + 1 - n, 0)
    return out, total // 2, total - total // 2

def conv(x, w, b, s, d, pad, depthwise=False):
    N, H, W, C = x.shape; kh, kw = w.shape[1:3]
    if pad: oh, pt, pb = same_pad(H, kh, s[0], d[0]); ow, pl, pr = same_pad(W, kw, s[1], d[1])
    else: oh = (H - (kh - 1) * d[0] - 1) // s[0] + 1; ow = (W - (kw - 1) * d[1] - 1) // s[1] + 1; pt = pb = pl = pr = 0
    xp = np.pad(x, ((0, 0), (pt, pb), (pl, pr), (0, 0)))
    out = np.zeros((N, oh, ow, w.shape[3] if depthwise else w.shape[0]), np.float64)
    for i in range(kh):
        for j in range(kw):
            patch = xp[:, i * d[0]: i * d[0] + (oh - 1) * s[0] + 1: s[0], j * d[1]: j * d[1] + (ow - 1) * s[1] + 1: s[1], :]
            if depthwise: out += patch * w[0, i, j, :]
            else: out += np.einsum('nhwc,oc->nhwo', patch, w[:, i, j, :])
    return out + (b if b is not None else 0)

def act(x, k): return x if k == 0 else np.maximum(x, 0) if k == 1 else np.clip(x, 0, 6)

def bilinear_half(x, oh, ow):
    N, H, W, C = x.shape
    def axis(o, n):
        f = np.maximum((np.arange(o) + 0.5) * n / o - 0.5, 0); l = np.floor(f).astype(int); h = np.minimum(l + 1, n - 1); return l, h, f - l
    yl, yh, yt = axis(oh, H); xl, xh, xt = axis(ow, W)
    top = x[:, yl][:, :, xl] * (1 - xt)[None, None, :, None] + x[:, yl][:, :, xh] * xt[None, None, :, None]
    bot = x[:, yh][:, :, xl] * (1 - xt)[None, None, :, None] + x[:, yh][:, :, xh] * xt[None, None, :, None]
    return top * (1 - yt)[None, :, None, None] + bot * yt[None, :, None, None]

def nearest_half(x, oh, ow):
    N, H, W, C = x.shape
    yi = np.minimum(np.floor((np.arange(oh) + 0.5) * H / oh).astype(int), H - 1)
    xi = np.minimum(np.floor((np.arange(ow) + 0.5) * W / ow).astype(int), W - 1)
    return x[:, yi][:, :, xi]

def run(path, image):
    m, g = load(path); v = {g.Inputs(0): image.astype(np.float64)}
    get = lambda i: v[i] if i in v else const(m, g, i).astype(np.float64)
    for k in range(g.OperatorsLength()):
        op = g.Operators(k); oc = m.OperatorCodes(op.OpcodeIndex()); kind = OPS[max(oc.BuiltinCode(), oc.DeprecatedBuiltinCode())]
        ins = [op.Inputs(j) for j in range(op.InputsLength())]
        if kind in ('CONV_2D', 'DEPTHWISE_CONV_2D'):
            o = opts(op, tflite.Conv2DOptions if kind == 'CONV_2D' else tflite.DepthwiseConv2DOptions)
            b = get(ins[2]) if len(ins) > 2 and ins[2] >= 0 else None
            y = act(conv(get(ins[0]), get(ins[1]), b, (o.StrideH(), o.StrideW()), (o.DilationHFactor(), o.DilationWFactor()), o.Padding() == 0, kind != 'CONV_2D'), o.FusedActivationFunction())
        elif kind == 'TRANSPOSE_CONV':
            o = opts(op, tflite.TransposeConvOptions); shape = const(m, g, ins[0]); w = get(ins[1]); x = get(ins[2]); s = o.StrideH()
            assert w.shape[1] == s and o.StrideW() == s  # kernel equals stride: every input pixel paints its own block
            y = np.zeros((1, shape[1], shape[2], w.shape[0]))
            for i in range(s):
                for j in range(s): y[:, i::s, j::s, :] = np.einsum('nhwc,oc->nhwo', x, w[:, i, j, :])
            if len(ins) > 3 and ins[3] >= 0: y += get(ins[3])
        elif kind in ('ADD', 'MUL'):
            o = opts(op, tflite.AddOptions if kind == 'ADD' else tflite.MulOptions)
            a, b = get(ins[0]), get(ins[1]); y = act(a + b if kind == 'ADD' else a * b, o.FusedActivationFunction())
        elif kind == 'RESHAPE': y = get(ins[0]).reshape(const(m, g, ins[1]))
        elif kind == 'TRANSPOSE': y = get(ins[0]).transpose(const(m, g, ins[1]))
        elif kind == 'SOFTMAX': x = get(ins[0]); e = np.exp(x - x.max(-1, keepdims=True)); y = e / e.sum(-1, keepdims=True)
        elif kind == 'SUM': y = get(ins[0]).sum(axis=tuple(const(m, g, ins[1]).reshape(-1)), keepdims=bool(opts(op, tflite.ReducerOptions).KeepDims()))
        elif kind == 'RESIZE_BILINEAR': hw = const(m, g, ins[1]); y = bilinear_half(get(ins[0]), *hw)
        elif kind == 'RESIZE_NEAREST_NEIGHBOR': hw = const(m, g, ins[1]); y = nearest_half(get(ins[0]), *hw)
        v[op.Outputs(0)] = y
    return v[g.Outputs(0)]

rng = np.random.default_rng(7)
img = rng.uniform(-1, 1, (1, 256, 256, 3)).astype(np.float32)
# smooth noise reads more like a photo than white noise
from numpy.fft import fft2, ifft2
img = np.real(ifft2(fft2(img, axes=(1, 2)) * (1 / (1 + (np.fft.fftfreq(256)[:, None] ** 2 + np.fft.fftfreq(256)[None, :] ** 2) * 400))[None, :, :, None], axes=(1, 2))).astype(np.float32)
img = (img / np.abs(img).max()).astype(np.float32)
ref = run(sys.argv[1], img)
got = ort.InferenceSession(sys.argv[2], providers=['CPUExecutionProvider']).run(None, {'image': img})[0]
print('logit range', ref.min(), ref.max())
print('max abs diff', np.abs(ref - got).max(), 'argmax agree', (ref.argmax(-1) == got.argmax(-1)).mean())
