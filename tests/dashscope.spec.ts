import { describe, expect, it, vi } from 'vitest'
import { describeImage, detectMediaType, type DashScopeSettings } from '../src/dashscope.ts'

const settings: DashScopeSettings = {
  apiKey: 'sk-test',
  model: 'qwen-vl-plus',
  baseUrl: 'https://dashscope.aliyuncs.com',
  prompt: '请描述这张图片',
  timeoutMs: 5000,
}

describe('detectMediaType', () => {
  it('detects PNG by magic bytes', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
    expect(detectMediaType(png)).toBe('image/png')
  })

  it('detects JPEG by magic bytes', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    expect(detectMediaType(jpeg)).toBe('image/jpeg')
  })

  it('detects WebP by RIFF/WEBP header', () => {
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
    expect(detectMediaType(webp)).toBe('image/webp')
  })

  it('detects GIF by GIF8 header', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
    expect(detectMediaType(gif)).toBe('image/gif')
  })

  it('returns undefined for unsupported bytes', () => {
    expect(detectMediaType(new Uint8Array([0x00, 0x01, 0x02]))).toBeUndefined()
    // A truncated PNG header (fewer than 8 bytes) is not accepted.
    expect(detectMediaType(new Uint8Array([0x89, 0x50, 0x4e]))).toBeUndefined()
  })
})

describe('describeImage', () => {
  it('sends a base64 data URL and returns the model text', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        output: {
          choices: [
            {
              message: {
                content: [{ text: '一只戴帽子的猫' }],
              },
            },
          ],
        },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await describeImage(
      { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]), mediaType: 'image/jpeg' },
      settings,
      new AbortController().signal,
    )

    expect(result).toEqual({ description: '一只戴帽子的猫', model: 'qwen-vl-plus' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/v1/services/aigc/multimodal-generation/generation')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    const body = JSON.parse(init.body as string)
    expect(body.model).toBe('qwen-vl-plus')
    expect(body.input.messages[0].content[0].image).toMatch(/^data:image\/jpeg;base64,/)
    vi.unstubAllGlobals()
  })

  it('appends the user question to the instruction', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        output: {
          choices: [{ message: { content: [{ text: '答' }] } }],
        },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await describeImage(
      { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg', question: '图中有几行文字？' },
      settings,
      new AbortController().signal,
    )

    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(body.input.messages[0].content[1].text).toContain('用户问题：图中有几行文字？')
    vi.unstubAllGlobals()
  })

  it('throws on a non-2xx response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'invalid api key',
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(describeImage(
      { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' },
      settings,
      new AbortController().signal,
    )).rejects.toThrow('DashScope request failed: HTTP 401')
    vi.unstubAllGlobals()
  })

  it('throws when the payload carries no text', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ output: { choices: [] } }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(describeImage(
      { bytes: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: 'image/jpeg' },
      settings,
      new AbortController().signal,
    )).rejects.toThrow('DashScope response carried no text content')
    vi.unstubAllGlobals()
  })
})
