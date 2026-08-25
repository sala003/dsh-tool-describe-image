/**
 * Smoke check for the describe-image plugin's pure logic, runnable in a single
 * process (the sandbox blocks vitest's worker-pool IPC). Mirrors the vitest
 * assertions in tests/dashscope.spec.ts without a test runner. Plain JS: this
 * file is executed by Node directly.
 */
import assert from 'node:assert/strict'
import { describeImage, detectMediaType } from '../src/vision-client.ts'
import { checkDeepSeekBalance, parseBalanceResponse } from '../src/deepseek.ts'

// detectMediaType: magic bytes for each supported format
assert.equal(detectMediaType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])), 'image/png')
assert.equal(detectMediaType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
assert.equal(detectMediaType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp')
assert.equal(detectMediaType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'image/gif')
assert.equal(detectMediaType(new Uint8Array([0x00, 0x01, 0x02])), undefined)
assert.equal(detectMediaType(new Uint8Array([0x89, 0x50, 0x4e])), undefined)
console.log('detectMediaType: OK')

// describeImage: happy path builds the right OpenAI-compatible request
const calls = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (url, init) => {
  calls.push([String(url), init])
  return {
    ok: true,
    status: 200,
    text: async () => '',
    json: async () => ({ choices: [{ message: { content: '一只戴帽子的猫' } }] }),
  }
})

const settings = {
  apiKey: 'sk-test',
  model: 'qwen-vl-plus',
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  prompt: '请描述这张图片',
  outputFormat: 'text',
  timeoutMs: 5000,
}

const result = await describeImage(
  { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]), mediaType: 'image/jpeg' },
  settings,
  new AbortController().signal,
)
assert.deepEqual(result, { description: '一只戴帽子的猫', model: 'qwen-vl-plus' })
const [url, init] = calls[0]
assert.equal(url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
assert.equal(init.headers.Authorization, 'Bearer sk-test')
const body = JSON.parse(init.body)
assert.equal(body.model, 'qwen-vl-plus')
assert.equal(body.messages[0].content[0].type, 'text')
assert.equal(body.messages[0].content[1].type, 'image_url')
assert.match(body.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/)
console.log('describeImage happy path: OK')

// question is appended
calls.length = 0
await describeImage(
  { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg', question: '图中有几行文字？' },
  settings,
  new AbortController().signal,
)
const body2 = JSON.parse(calls[0][1].body)
assert.ok(body2.messages[0].content[0].text.includes('用户问题：图中有几行文字？'))
console.log('describeImage question: OK')

// html mode strips code fences
calls.length = 0
globalThis.fetch = (async (url, init) => {
  calls.push([String(url), init])
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content: '```html\n<div>hi</div>\n```' } }] }),
  }
})
const htmlResult = await describeImage(
  { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' },
  { ...settings, outputFormat: 'html' },
  new AbortController().signal,
)
assert.equal(htmlResult.description, '<div>hi</div>')
const body3 = JSON.parse(calls[0][1].body)
assert.ok(body3.messages[0].content[0].text.includes('自包含的 HTML 页面'))
console.log('describeImage html mode: OK')

// non-2xx throws
calls.length = 0
globalThis.fetch = (async () => ({ ok: false, status: 401, text: async () => 'invalid api key' }))
await assert.rejects(
  describeImage({ bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' }, settings, new AbortController().signal),
  /Vision request failed: HTTP 401/,
)
console.log('describeImage non-2xx: OK')

// empty payload throws
globalThis.fetch = (async () => ({ ok: true, json: async () => ({ choices: [] }) }))
await assert.rejects(
  describeImage({ bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' }, settings, new AbortController().signal),
  /Vision response carried no text content/,
)
console.log('describeImage empty payload: OK')

// parseBalanceResponse: happy path with granted/topped-up buckets
const parsed = parseBalanceResponse({
  is_available: true,
  balance_infos: [
    { currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' },
  ],
})
assert.deepEqual(parsed, {
  isAvailable: true,
  balances: [{ currency: 'CNY', totalBalance: '110.00', grantedBalance: '10.00', toppedUpBalance: '100.00' }],
})
assert.throws(() => parseBalanceResponse(null), /not a JSON object/)
assert.throws(() => parseBalanceResponse({ is_available: true }), /missing balance_infos/)
console.log('parseBalanceResponse: OK')

// checkDeepSeekBalance: happy path builds GET {base}/user/balance with Bearer auth
calls.length = 0
globalThis.fetch = (async (url, init) => {
  calls.push([String(url), init])
  return { ok: true, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '5.00' }] }) }
})
const bal = await checkDeepSeekBalance('sk-test', { baseUrl: 'https://api.deepseek.com' })
assert.equal(bal.balances[0].totalBalance, '5.00')
assert.equal(calls[0][0], 'https://api.deepseek.com/user/balance')
assert.equal(calls[0][1].method, 'GET')
assert.equal(calls[0][1].headers.Authorization, 'Bearer sk-test')
console.log('checkDeepSeekBalance happy path: OK')

// checkDeepSeekBalance: non-2xx throws with status
globalThis.fetch = (async () => ({ ok: false, status: 402, text: async () => 'insufficient balance' }))
await assert.rejects(
  checkDeepSeekBalance('sk-test', { baseUrl: 'https://api.deepseek.com' }),
  /DeepSeek balance check failed: HTTP 402/,
)
console.log('checkDeepSeekBalance non-2xx: OK')

globalThis.fetch = realFetch
console.log('ALL SMOKE CHECKS PASSED')
