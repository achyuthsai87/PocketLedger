// Download public model assets during development/build, never receipt images.
import { mkdir, readdir, copyFile, writeFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const destination = resolve('public/paddle-ocr');
await mkdir(destination, { recursive: true });
const origin = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';
for (const model of ['PP-OCRv6_small_det', 'PP-OCRv6_small_rec']) {
  const path = resolve(destination, model + '.tar');
  if (await stat(path).then(s => s.size > 0).catch(() => false)) continue;
  const response = await fetch(origin + model + '_onnx_infer.tar', { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw new Error('OCR model download failed: ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 1024) throw new Error('OCR model archive is incomplete.');
  await writeFile(path, bytes);
}
const ortDir = resolve(require.resolve('onnxruntime-web'), '..');
for (const name of await readdir(ortDir)) {
  if (/^ort-wasm.*\.(wasm|mjs)$/.test(name)) await copyFile(resolve(ortDir, name), resolve(destination, name));
}
