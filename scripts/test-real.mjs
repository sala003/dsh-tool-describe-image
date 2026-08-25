/**
 * Real-API smoke for the describe-image plugin: reads a real image file and
 * calls the configured OpenAI-compatible vision endpoint through the same
 * `describeImage` path the tool uses.
 *
 * Usage:
 *   node --experimental-strip-types scripts/test-real.mjs <image-path> [question]
 *
 * Environment:
 *   DASHSCOPE_API_KEY   - API key (required)
 *   DESCRIBE_IMAGE_MODEL - model id (default qwen-vl-plus)
 *   DESCRIBE_IMAGE_BASE  - OpenAI-compatible base URL (default DashScope compatible-mode)
 *   DESCRIBE_IMAGE_FORMAT - output format: text | html (default text)
 * Plain JS: executed by Node directly.
 */
import { readFile } from 'node:fs/promises'
import { describeImage, detectMediaType } from '../src/vision-client.ts'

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
const baseUrl = process.env.DESCRIBE_IMAGE_BASE ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const outputFormat = process.env.DESCRIBE_IMAGE_FORMAT === 'html' ? 'html' : 'text'
console.log(`calling vision endpoint ${baseUrl}/chat/completions (${outputFormat}) ...`)

const result = await describeImage(
  { bytes: new Uint8Array(bytes), mediaType, ...(question ? { question } : {}) },
  {
    apiKey,
    model: process.env.DESCRIBE_IMAGE_MODEL ?? 'qwen-vl-plus',
    baseUrl,
    prompt: '请详细描述这张图片的内容，包括主体、场景、文字和布局。',
    outputFormat,
    timeoutMs: 60_000,
  },
  AbortSignal.timeout(70_000),
)

console.log(`\nmodel: ${result.model}\n`)
console.log(result.description)
