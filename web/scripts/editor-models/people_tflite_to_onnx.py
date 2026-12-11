"""
Converts Google's MediaPipe multiclass selfie model (TFLite) to ONNX, for
exactly the 11 operators it uses. Tensors stay NHWC as in TFLite; only the
operators ONNX defines as NCHW (convolutions, resizes) are wrapped in
transposes, which onnxruntime folds away.
"""
import sys, numpy as np, onnx, tflite
from onnx import helper, numpy_helper, TensorProto

OPS = {v: k for k, v in tflite.BuiltinOperator.__dict__.items() if not k.startswith('_')}
DT = {tflite.TensorType.FLOAT32: np.float32, tflite.TensorType.INT32: np.int32, tflite.TensorType.INT64: np.int64}

def load(path):
    buf = open(path, 'rb').read()
    m = tflite.Model.GetRootAsModel(buf, 0)
    return m, m.Subgraphs(0)

def const(m, g, i):
    t = g.Tensors(i)
    b = m.Buffers(t.Buffer())
    if b.DataLength() == 0: return None
    a = np.frombuffer(b.DataAsNumpy().tobytes(), DT[t.Type()])
    return a.reshape(t.ShapeAsNumpy()) if t.ShapeLength() else a

def opts(op, cls):
    o = cls(); t = op.BuiltinOptions(); o.Init(t.Bytes, t.Pos); return o

def convert(src, dst):
    m, g = load(src)
    nodes, inits = [], []
    name = lambda i: 't%d' % i
    counter = [0]
    def fresh(p):
        counter[0] += 1; return '%s_%d' % (p, counter[0])
    def init(arr, p):
        n = fresh(p); inits.append(numpy_helper.from_array(np.ascontiguousarray(arr), n)); return n
    def tensor_in(i):
        c = const(m, g, i)
        return init(c.astype(np.float32) if c.dtype == np.float32 else c, 'c') if c is not None else name(i)
    def act(x, kind, out):
        if kind == 0: nodes.append(helper.make_node('Identity', [x], [out]))
        elif kind == 1: nodes.append(helper.make_node('Relu', [x], [out]))
        elif kind == 3: nodes.append(helper.make_node('Clip', [x, init(np.float32(0), 'lo'), init(np.float32(6), 'hi')], [out]))
        else: raise SystemExit('activation %d' % kind)
    def nchw(x):
        y = fresh('nchw'); nodes.append(helper.make_node('Transpose', [x], [y], perm=[0, 3, 1, 2])); return y
    def nhwc(x, out):
        nodes.append(helper.make_node('Transpose', [x], [out], perm=[0, 2, 3, 1]))
    for k in range(g.OperatorsLength()):
        op = g.Operators(k)
        oc = m.OperatorCodes(op.OpcodeIndex())
        kind = OPS[max(oc.BuiltinCode(), oc.DeprecatedBuiltinCode())]
        ins = [op.Inputs(j) for j in range(op.InputsLength())]
        out = name(op.Outputs(0))
        if kind in ('CONV_2D', 'DEPTHWISE_CONV_2D'):
            o = opts(op, tflite.Conv2DOptions if kind == 'CONV_2D' else tflite.DepthwiseConv2DOptions)
            w = const(m, g, ins[1]).astype(np.float32)
            if kind == 'CONV_2D':
                W = w.transpose(0, 3, 1, 2); group = 1
            else:
                W = w.transpose(3, 0, 1, 2); group = W.shape[0] // o.DepthMultiplier()
            args = [nchw(name(ins[0])), init(W, 'w')]
            if len(ins) > 2 and ins[2] >= 0: args.append(init(const(m, g, ins[2]).astype(np.float32), 'b'))
            y = fresh('conv')
            nodes.append(helper.make_node('Conv', args, [y], group=group, kernel_shape=list(W.shape[2:]),
                strides=[o.StrideH(), o.StrideW()], dilations=[o.DilationHFactor(), o.DilationWFactor()],
                auto_pad='SAME_UPPER' if o.Padding() == tflite.Padding.SAME else 'VALID'))
            z = fresh('act'); act(y, o.FusedActivationFunction(), z); nhwc(z, out)
        elif kind == 'TRANSPOSE_CONV':
            o = opts(op, tflite.TransposeConvOptions)
            shape = const(m, g, ins[0]); w = const(m, g, ins[1]).astype(np.float32)
            args = [nchw(name(ins[2])), init(w.transpose(3, 0, 1, 2), 'w')]
            if len(ins) > 3 and ins[3] >= 0: args.append(init(const(m, g, ins[3]).astype(np.float32), 'b'))
            y = fresh('deconv')
            nodes.append(helper.make_node('ConvTranspose', args, [y], kernel_shape=list(w.shape[1:3]),
                strides=[o.StrideH(), o.StrideW()], output_shape=[int(shape[1]), int(shape[2])],
                auto_pad='SAME_UPPER' if o.Padding() == tflite.Padding.SAME else 'VALID'))
            fa = o.FusedActivationFunction() if hasattr(o, 'FusedActivationFunction') else 0
            z = fresh('act'); act(y, fa, z); nhwc(z, out)
        elif kind in ('ADD', 'MUL'):
            o = opts(op, tflite.AddOptions if kind == 'ADD' else tflite.MulOptions)
            y = fresh(kind.lower())
            nodes.append(helper.make_node('Add' if kind == 'ADD' else 'Mul', [tensor_in(ins[0]), tensor_in(ins[1])], [y]))
            act(y, o.FusedActivationFunction(), out)
        elif kind == 'RESHAPE':
            shape = const(m, g, ins[1]).astype(np.int64)
            nodes.append(helper.make_node('Reshape', [name(ins[0]), init(shape, 'shape')], [out]))
        elif kind == 'TRANSPOSE':
            nodes.append(helper.make_node('Transpose', [name(ins[0])], [out], perm=const(m, g, ins[1]).tolist()))
        elif kind == 'SOFTMAX':
            o = opts(op, tflite.SoftmaxOptions)
            assert o.Beta() == 1.0
            nodes.append(helper.make_node('Softmax', [name(ins[0])], [out], axis=-1))
        elif kind == 'SUM':
            o = opts(op, tflite.ReducerOptions)
            axes = const(m, g, ins[1]).reshape(-1).astype(np.int64)
            nodes.append(helper.make_node('ReduceSum', [name(ins[0]), init(axes, 'axes')], [out], keepdims=1 if o.KeepDims() else 0))
        elif kind in ('RESIZE_BILINEAR', 'RESIZE_NEAREST_NEIGHBOR'):
            o = opts(op, tflite.ResizeBilinearOptions if kind == 'RESIZE_BILINEAR' else tflite.ResizeNearestNeighborOptions)
            hw = const(m, g, ins[1]).astype(np.int64)
            c = int(g.Tensors(ins[0]).ShapeAsNumpy()[3])
            sizes = init(np.array([1, c, hw[0], hw[1]], np.int64), 'sizes')
            if o.AlignCorners(): mode = 'align_corners'
            elif o.HalfPixelCenters(): mode = 'half_pixel' if kind == 'RESIZE_BILINEAR' else 'asymmetric'  # exact for whole-number upscaling, which is all this model does
            else: mode = 'asymmetric'
            y = fresh('resize')
            extra = {'mode': 'linear'} if kind == 'RESIZE_BILINEAR' else {'mode': 'nearest', 'nearest_mode': 'round_prefer_ceil' if o.AlignCorners() else 'floor'}
            nodes.append(helper.make_node('Resize', [nchw(name(ins[0])), '', '', sizes], [y], coordinate_transformation_mode=mode, **extra))
            nhwc(y, out)
            print('resize', kind, 'align', o.AlignCorners(), 'half', o.HalfPixelCenters(), '->', mode)
        else:
            raise SystemExit('unknown operator ' + kind)
    i0, o0 = g.Inputs(0), g.Outputs(0)
    shape = lambda i: [int(v) for v in g.Tensors(i).ShapeAsNumpy()]
    graph = helper.make_graph(nodes, 'people', [helper.make_tensor_value_info('image', TensorProto.FLOAT, shape(i0))],
        [helper.make_tensor_value_info('logits', TensorProto.FLOAT, shape(o0))], inits)
    # The graph's own names for its input and output.
    for n in graph.node:
        n.input[:] = ['image' if x == name(i0) else x for x in n.input]
        n.output[:] = ['logits' if x == name(o0) else x for x in n.output]
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 13)], producer_name='virgo tfl2onnx')
    # The onnx package stamps its own newest IR; onnxruntime-web reads up to 13, and opset 13 needs only 7.
    model.ir_version = 8
    model.doc_string = 'MediaPipe selfie_multiclass_256x256 (Google, Apache 2.0), converted for Virgo. Input NHWC RGB in -1..1; output logits for background, hair, body-skin, face-skin, clothes, others.'
    onnx.checker.check_model(model)
    onnx.save(model, dst)

if __name__ == '__main__':
    convert(sys.argv[1], sys.argv[2])
