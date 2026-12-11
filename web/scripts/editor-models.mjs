// Gathers what the photo editor's Subject, Sky, People and Object masks
// download into one folder, ready to upload to the CDN beside nothing else
// (Phase 4b, masking Phase 4):
//
//   <dir>/subject-birefnet-lite-v1.onnx                 the models, checked
//   <dir>/sky-u2net-v1.onnx                             against
//   <dir>/people-mediapipe-multiclass-v1.onnx           detect-models.ts
//   <dir>/object-sam2.1-tiny-encoder-v1.onnx
//   <dir>/object-sam2.1-tiny-decoder-v1.onnx
//   <dir>/ort-<version>/...                             onnxruntime-web, copied from node_modules
//
// Run from web/:  node --experimental-strip-types --no-warnings scripts/editor-models.mjs [dir]
// The default dir is public/editor-models, which git ignores and `next dev`
// serves, so NEXT_PUBLIC_EDITOR_MODELS_URL=http://localhost:<port>/editor-models
// tries the whole thing locally. The models themselves are not fetched here:
// put them in the folder first (their sources are named in detect-models.ts).
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RUNTIME, RUNTIME_DIR, modelFiles } from '../src/lib/photo-edit/detect-models.ts';

const dir = resolve(process.argv[2] ?? 'public/editor-models');
mkdirSync(join(dir, RUNTIME_DIR), { recursive: true });

const dist = resolve('node_modules/onnxruntime-web/dist');
const installed = JSON.parse(readFileSync(resolve('node_modules/onnxruntime-web/package.json'), 'utf8')).version;
if (installed !== RUNTIME.version) {
  console.error(`onnxruntime-web ${installed} is installed, but detect-models.ts names ${RUNTIME.version}. Run npm ci, or change RUNTIME.`);
  process.exit(1);
}
for (const file of [RUNTIME.script, RUNTIME.wasm]) {
  copyFileSync(join(dist, file), join(dir, RUNTIME_DIR, file));
  console.log(`runtime  ${RUNTIME_DIR}/${file}`);
}

const sha256 = (path) =>
  new Promise((done, fail) => {
    const hash = createHash('sha256');
    createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', () => done(hash.digest('hex'))).on('error', fail);
  });

let missing = 0;
for (const spec of modelFiles()) {
  const path = join(dir, spec.file);
  if (!existsSync(path)) {
    console.log(`MISSING  ${spec.file} (${spec.model})`);
    missing++;
    continue;
  }
  const size = statSync(path).size;
  const sum = await sha256(path);
  const ok = size === spec.bytes && sum === spec.sha256;
  console.log(`${ok ? 'ok      ' : 'WRONG   '} ${spec.file} ${size} bytes ${sum}`);
  if (!ok) missing++;
}
process.exit(missing ? 1 : 0);
