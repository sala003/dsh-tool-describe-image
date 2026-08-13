/**
 * Real-API smoke for the describe-image plugin: reads a real image file and
 * calls DashScope qwen-vl through the same `describeImage` path the tool uses.
 *
 * Usage:
 *   node --experimental-strip-types scripts/test-real.mjs <image-path> [question]
 *
 * Requires DASHSCOPE_API_KEY in the environment (or set --api-key below).
 * Plain JS: executed by Node directly.
 */
import { readFile } from 'node:fs/promises'
import { describeImage, detectMediaType } from '../src/dashscope.ts'

const imagePath = process.argv[2]
if (!imagePath) {
  console.error('usage: node --experimental-strip-types scripts/test-real.mjs <image-path> [question]')
  process.exit(2)
}
const question = process.argv[3]

const apiKey = process.env.DASHSCOPE_API_KEY
if (!apiKey) {
  console.error('DASHSCOPE_API_KEY is not set — export it first (e.g. $env:DASHSCOPE_API_KEY="sk-...")')
  process.exit(2)
}

const bytes = await readFile(imagePath)
const mediaType = detectMediaType(new Uint8Array(bytes))
if (!mediaType) {
  console.error(`unsupported image bytes in ${imagePath}; expected PNG/JPEG/WebP/GIF`)
  process.exit(2)
}
console.log(`reading ${imagePath} (${bytes.length} bytes, ${mediaType})`)
console.log('calling DashScope qwen-vl ...')

const result = await describeImage(
  { bytes: new Uint8Array(bytes), mediaType, ...(question ? { question } : {}) },
  {
    apiKey,
    model: process.env.DESCRIBE_IMAGE_MODEL ?? 'qwen-vl-plus',
    baseUrl: 'https://dashscope.aliyuncs.com',
    prompt: '请详细描述这张图片的内容，包括主体、场景、文字和布局。',
    timeoutMs: 60_000,
  },
  AbortSignal.timeout(70_000),
)

console.log(`\nmodel: ${result.model}\n`)
console.log(result.description)
