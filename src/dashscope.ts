/**
 * DashScope (百炼) qwen-vl multimodal client powering `describe_image`.
 * This module is Cordis-free and independently testable: it turns image bytes
 * into a text description through the DashScope multimodal-generation endpoint.
 * @module dsh-tool-describe-image/src/dashscope
 */

/** Media types this bridge can hand to qwen-vl. */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** Settings resolved from plugin Config plus the environment. */
export interface DashScopeSettings {
  /** DashScope API key (`sk-...`). */
  apiKey: string
  /** qwen-vl model id, e.g. `qwen-vl-plus`. */
  model: string
  /** DashScope endpoint origin, e.g. `https://dashscope.aliyuncs.com`. */
  baseUrl: string
  /** Instruction sent alongside the image. */
  prompt: string
  /** Cooperative timeout budget (ms) for the HTTP call. */
  timeoutMs: number
}

/** A complete describe request. */
export interface DescribeImageInput {
  bytes: Uint8Array
  mediaType: ImageMediaType
  /** Optional user question to focus the description. */
  question?: string
}

/** The text result of a describe call. */
export interface DescribeImageResult {
  description: string
  model: string
}

const PNG: ImageMediaType = 'image/png'
const JPEG: ImageMediaType = 'image/jpeg'
const WEBP: ImageMediaType = 'image/webp'
const GIF: ImageMediaType = 'image/gif'

/**
 * Detect the image media type from its leading bytes. qwen-vl accepts a base64
 * data URL, so the bridge must know the declared media type to build one.
 * Returns `undefined` when the bytes do not match a supported format.
 * @param bytes - the image bytes read through `ctx.fs`.
 * @returns the declared media type, or `undefined` for unsupported bytes.
 */
export function detectMediaType(bytes: Uint8Array): ImageMediaType | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return PNG
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return JPEG
  }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return WEBP
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return GIF
  }
  return undefined
}

/**
 * Call DashScope qwen-vl with the image bytes and return the model's text
 * description. Non-2xx responses and malformed payloads throw; the caller
 * (tool executor) converts a throw into an `isError` result.
 * @param input - image bytes, detected media type, and optional question.
 * @param settings - resolved API settings.
 * @param signal - abort signal; also drives the cooperative timeout.
 * @returns the model description and the model id that produced it.
 */
export async function describeImage(input: DescribeImageInput, settings: DashScopeSettings, signal: AbortSignal): Promise<DescribeImageResult> {
  const { bytes, mediaType, question } = input
  const dataUrl = `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`
  const text = question ? `${settings.prompt}\n用户问题：${question}` : settings.prompt
  const endpoint = `${settings.baseUrl.replace(/\/$/, '')}/api/v1/services/aigc/multimodal-generation/generation`
  const timeoutSignal = AbortSignal.timeout(settings.timeoutMs)
  const combined = AbortSignal.any([signal, timeoutSignal])
  const response = await fetch(endpoint, {
    method: 'POST',
    // Reject redirects: the request carries a Bearer credential and must never
    // be forwarded to another origin.
    redirect: 'error',
    signal: combined,
    headers: {
      Authorization: `Bearer ${settings.apiKey}`,
      'Content-Type': 'application/json',
      'X-DashScope-SSE': 'disable',
    },
    body: JSON.stringify({
      model: settings.model,
      input: {
        messages: [
          {
            role: 'user',
            content: [
              { image: dataUrl },
              { text },
            ],
          },
        ],
      },
    }),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`DashScope request failed: HTTP ${response.status}${body ? `: ${body.slice(0, 500)}` : ''}`)
  }
  const payload = await response.json() as DashScopeResponse
  const choice = payload?.output?.choices?.[0]
  const content = choice?.message?.content
  let description: string | undefined
  if (typeof content === 'string') {
    description = content
  } else if (Array.isArray(content)) {
    description = content.map(part => (typeof part === 'string' ? part : part?.text ?? '')).join('').trim()
  }
  if (!description) {
    throw new Error('DashScope response carried no text content')
  }
  return { description, model: settings.model }
}

/** Minimal DashScope multimodal-generation response shape. */
interface DashScopeResponse {
  output?: {
    choices?: Array<{
      message?: {
        content?: string | Array<string | { text?: string }>
      }
    }>
  }
}
