/**
 * Smoke check for the describe-image plugin's pure logic, runnable in a single
 * process (the sandbox blocks vitest's worker-pool IPC). Mirrors the vitest
 * assertions in tests/dashscope.spec.ts without a test runner. Plain JS: this
 * file is executed by Node directly.
 */
import assert from 'node:assert/strict'
import { describeImage, detectMediaType } from '../src/dashscope.ts'

// detectMediaType: magic bytes for each supported format
assert.equal(detectMediaType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])), 'image/png')
assert.equal(detectMediaType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
assert.equal(detectMediaType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp')
assert.equal(detectMediaType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'image/gif')
assert.equal(detectMediaType(new Uint8Array([0x00, 0x01, 0x02])), undefined)
assert.equal(detectMediaType(new Uint8Array([0x89, 0x50, 0x4e])), undefined)
console.log('detectMediaType: OK')

// describeImage: happy path builds the right request and parses the response
const calls = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (url, init) => {
  calls.push([String(url), init])
  return {
    ok: true,
    status: 200,
    text: async () => '',
    json: async () => ({ output: { choices: [{ message: { content: [{ text: '一只戴帽子的猫' }] } }] } }),
  }
})

const settings = {
  apiKey: 'sk-test',
  model: 'qwen-vl-plus',
  baseUrl: 'https://dashscope.aliyuncs.com',
  prompt: '请描述这张图片',
  timeoutMs: 5000,
}

const result = await describeImage(
  { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]), mediaType: 'image/jpeg' },
  settings,
  new AbortController().signal,
)
assert.deepEqual(result, { description: '一只戴帽子的猫', model: 'qwen-vl-plus' })
const [url, init] = calls[0]
assert.ok(url.includes('/api/v1/services/aigc/multimodal-generation/generation'))
assert.equal(init.headers.Authorization, 'Bearer sk-test')
const body = JSON.parse(init.body)
assert.equal(body.model, 'qwen-vl-plus')
assert.match(body.input.messages[0].content[0].image, /^data:image\/jpeg;base64,/)
console.log('describeImage happy path: OK')

// question is appended
calls.length = 0
await describeImage(
  { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg', question: '图中有几行文字？' },
  settings,
  new AbortController().signal,
)
const body2 = JSON.parse(calls[0][1].body)
assert.ok(body2.input.messages[0].content[1].text.includes('用户问题：图中有几行文字？'))
console.log('describeImage question: OK')

// non-2xx throws
calls.length = 0
globalThis.fetch = (async () => ({ ok: false, status: 401, text: async () => 'invalid api key' }))
await assert.rejects(
  describeImage({ bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' }, settings, new AbortController().signal),
  /DashScope request failed: HTTP 401/,
)
console.log('describeImage non-2xx: OK')

// empty payload throws
globalThis.fetch = (async () => ({ ok: true, json: async () => ({ output: { choices: [] } }) }))
await assert.rejects(
  describeImage({ bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' }, settings, new AbortController().signal),
  /DashScope response carried no text content/,
)
console.log('describeImage empty payload: OK')

globalThis.fetch = realFetch
console.log('ALL SMOKE CHECKS PASSED')
