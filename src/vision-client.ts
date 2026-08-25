/**
 * Universal OpenAI-compatible vision client powering `describe_image`.
 * Works with any provider exposing an OpenAI-compatible chat-completions
 * endpoint that accepts image_url content parts (DashScope compatible-mode,
 * Zhipu GLM-4V, OpenRouter, self-hosted proxies, ...). Provider choice is
 * entirely user configuration: baseUrl + apiKey + model.
 * @module dsh-tool-describe-image/src/vision-client
 */

/** Media types this bridge can hand to a vision model. */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** Output format requested from the vision model. */
export type VisionOutputFormat = 'text' | 'html'

/** Settings resolved from plugin Config, credentials, and settings store. */
export interface VisionSettings {
  /** Provider API key (Bearer token). */
  apiKey: string
  /** Model id, e.g. `qwen-vl-plus`, `glm-4v`, or any provider model name. */
  model: string
  /** OpenAI-compatible base URL, e.g. `https://dashscope.aliyuncs.com/compatible-mode/v1`. */
  baseUrl: string
  /** Instruction sent alongside the image. */
  prompt: string
  /** Output format: plain text description or structured HTML. */
  outputFormat: VisionOutputFormat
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
 * Detect the image media type from its leading bytes. A vision provider
 * accepts a base64 data URL, so the bridge must know the declared media type
 * to build one. Returns `undefined` when the bytes do not match a supported
 * format.
 * @param bytes - the image bytes read through `ctx.fs` or the paste payload.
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

/** Build the model-facing instruction for one describe call. */
function buildInstruction(prompt: string, outputFormat: VisionOutputFormat, question?: string): string {
  const base = question ? `${prompt}\n用户问题：${question}` : prompt
  if (outputFormat === 'text') return base
  return `${base}\n请将图片内容生成一个完整的、自包含的 HTML 页面（包含 <style>，用 div 精确还原元素位置、颜色、文字和层级）。只输出 HTML 代码，不要 markdown 代码块围栏，不要任何解释。`
}

/** Strip markdown code fences around an HTML response, if the model added them. */
function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  const fence = /^```(?:html)?\s*([\s\S]*?)\s*```$/.exec(trimmed)
  return fence !== null ? fence[1]!.trim() : trimmed
}

/**
 * Call an OpenAI-compatible vision endpoint with the image bytes and return
 * the model's response. Non-2xx responses and malformed payloads throw; the
 * caller (tool executor / RPC handler) converts a throw into an `isError`
 * result. Provider errors surface verbatim so a user can diagnose their
 * baseUrl / key / model configuration.
 * @param input - image bytes, detected media type, and optional question.
 * @param settings - resolved provider settings.
 * @param signal - abort signal; also drives the cooperative timeout.
 * @returns the model response and the model id that produced it.
 */
export async function describeImage(input: DescribeImageInput, settings: VisionSettings, signal: AbortSignal): Promise<DescribeImageResult> {
  const { bytes, mediaType, question } = input
  const dataUrl = `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`
  const text = buildInstruction(settings.prompt, settings.outputFormat, question)
  const endpoint = `${settings.baseUrl.replace(/\/$/, '')}/chat/completions`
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
    },
    body: JSON.stringify({
      model: settings.model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Vision request failed: HTTP ${response.status}${body ? `: ${body.slice(0, 500)}` : ''}`)
  }
  const payload = await response.json() as VisionResponse
  const choice = payload?.choices?.[0]
  const content = choice?.message?.content
  let description: string | undefined
  if (typeof content === 'string') {
    description = content
  } else if (Array.isArray(content)) {
    description = content.map(part => (typeof part === 'string' ? part : part?.text ?? '')).join('').trim()
  }
  if (!description) {
    throw new Error('Vision response carried no text content')
  }
  if (settings.outputFormat === 'html') {
    description = stripCodeFence(description)
  }
  return { description, model: settings.model }
}

/** Minimal OpenAI-compatible chat-completions response shape. */
interface VisionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<string | { text?: string }>
    }
  }>
}
