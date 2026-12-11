// Puts the Whisper model ModCap transcribes with into public/models/, once. It is about
// 80 MB, so it is not in git: `npm run dev`, `build` and `zip` run this first. ModCap
// ships it, so transcribing never downloads anything or contacts anyone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MODEL = 'onnx-community/whisper-base.en'
const FILES = [
  'config.json',
  'generation_config.json',
  'preprocessor_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
]
const root = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'public',
  'models',
  MODEL,
)

let fetched = 0
for (const file of FILES) {
  const dest = path.join(root, file)
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const url = `https://huggingface.co/${MODEL}/resolve/main/${file}`
  process.stdout.write(`ModCap: fetching ${MODEL}/${file}… `)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`)
  const tmp = `${dest}.part`
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()))
  fs.renameSync(tmp, dest)
  console.log(`${(fs.statSync(dest).size / 1e6).toFixed(1)} MB`)
  fetched++
}
if (fetched) console.log(`ModCap: speech model ready in public/models/${MODEL}`)
