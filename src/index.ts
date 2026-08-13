/**
 * Model-facing `describe_image` tool plus a loopback RPC channel for the
 * browser half: reads an image (through `ctx.fs` for the tool, through the
 * paste payload for the RPC), sends it to a DashScope qwen-vl vision model,
 * and returns the model's text description so a text-only route (e.g.
 * DeepSeek) can understand image content.
 * @module dsh-tool-describe-image
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-client-connection'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { describeImage, detectMediaType } from './dashscope.ts'
import {
  RPC_CHANNEL,
  RPC_ENDPOINT_DESCRIBE,
  type DescribeImageRpcPayload,
  type DescribeImageRpcValue,
} from './rpc-contract.ts'

export { RPC_CHANNEL, RPC_ENDPOINT_DESCRIBE } from './rpc-contract.ts'
export type { DescribeImageRpcPayload, DescribeImageRpcValue } from './rpc-contract.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'describe-image'

/** Services required by the tool (the RPC channel opts into connection lazily). */
export const inject = ['tools', 'fs']

/** Default cap on one image read (bytes). qwen-vl accepts large base64 images; 8 MiB is generous. */
export const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024

/** Default cooperative HTTP timeout budget (ms). */
export const DEFAULT_TIMEOUT_MS = 60_000

/** Default instruction sent alongside the image. */
export const DEFAULT_PROMPT = '请详细描述这张图片的内容，包括主体、场景、文字和布局。'

/** Plugin config. */
export interface Config {
  /** DashScope API key. Defaults to the `DASHSCOPE_API_KEY` environment variable when omitted. */
  apiKey?: string
  /** qwen-vl model id. Defaults to `qwen-vl-plus`. */
  model?: string
  /** DashScope endpoint origin. Defaults to `https://dashscope.aliyuncs.com`. */
  baseUrl?: string
  /** Instruction sent alongside the image. Defaults to a detailed-description prompt. */
  prompt?: string
  /** Cap on one image read (bytes). Defaults to 8 MiB. */
  maxImageBytes?: number
  /** Cooperative HTTP timeout budget (ms). Defaults to 60000. */
  timeoutMs?: number
}

export const Config: z<Config> = z.object({
  apiKey: z.string(),
  model: z.string().default('qwen-vl-plus'),
  baseUrl: z.string().default('https://dashscope.aliyuncs.com'),
  prompt: z.string().default(DEFAULT_PROMPT),
  maxImageBytes: z.number().default(DEFAULT_MAX_IMAGE_BYTES),
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS),
})

/** Complete config after schemastery applies every field default. */
type ResolvedConfig = Required<Config>

/** Resolved DashScope settings shared by the tool and the RPC handler. */
interface ResolvedSettings {
  apiKey: string
  model: string
  baseUrl: string
  prompt: string
  timeoutMs: number
}

/**
 * Describe one base64 image payload through DashScope, returning the RPC
 * result shape. Throws are converted to `{ ok: false }` errors by the caller.
 * @param payload - the decoded RPC payload.
 * @param settings - resolved DashScope settings.
 * @param signal - abort signal for the HTTP call.
 * @returns the RPC success value.
 */
export async function describeImageRpc(
  payload: DescribeImageRpcPayload,
  settings: ResolvedSettings,
  signal: AbortSignal,
): Promise<DescribeImageRpcValue> {
  if (typeof payload.data !== 'string' || payload.data === '') {
    throw new Error('describe-image: RPC payload.data must be a non-empty base64 string')
  }
  const bytes = Buffer.from(payload.data, 'base64')
  const mediaType = detectMediaType(bytes)
  if (!mediaType) {
    throw new Error('describe-image: unsupported image bytes; describe_image accepts PNG/JPEG/WebP/GIF')
  }
  const result = await describeImage(
    { bytes, mediaType, ...(payload.question !== undefined ? { question: payload.question } : {}) },
    settings,
    signal,
  )
  return { description: result.description, model: result.model }
}

/** Register the `describe_image` tool and the loopback RPC channel. */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  if (resolved.maxImageBytes < 1 || !Number.isInteger(resolved.maxImageBytes)) {
    throw new Error('describe-image: maxImageBytes must be a positive integer')
  }
  if (resolved.timeoutMs < 1 || !Number.isInteger(resolved.timeoutMs)) {
    throw new Error('describe-image: timeoutMs must be a positive integer')
  }
  const apiKey = resolved.apiKey || process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('describe-image: DashScope API key missing; set config.apiKey or the DASHSCOPE_API_KEY environment variable')
  }
  const settings: ResolvedSettings = {
    apiKey,
    model: resolved.model,
    baseUrl: resolved.baseUrl,
    prompt: resolved.prompt,
    timeoutMs: resolved.timeoutMs,
  }

  // Browser half calls this channel with pasted image bytes and receives the
  // vision model's text description, which it inserts into the composer draft.
  // Delayed injection: the channel registers when the web host's connection
  // service is live; headless surfaces (no connection) skip it while the
  // model-facing tool above stays available.
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => connectionCtx.connection.rpc.handle(
      RPC_CHANNEL,
      async (endpoint, payload, signal) => {
        if (endpoint !== RPC_ENDPOINT_DESCRIBE) {
          return { ok: false as const, error: { code: 'bad-request', message: `describe-image: unknown endpoint "${endpoint}"`, details: { issues: [] } } }
        }
        try {
          const value = await describeImageRpc(payload as DescribeImageRpcPayload, settings, signal)
          return { ok: true as const, value }
        } catch (error: unknown) {
          return { ok: false as const, error: { code: 'internal', message: error instanceof Error ? error.message : String(error), details: {} } }
        }
      },
      { authority: 'loopback' },
    ), 'describe-image: rpc channel')
  })

  ctx.tools.register(defineTool({
    name: 'describe_image',
    description: 'Describe an image file as text using an external vision model (DashScope qwen-vl). Use this when the active model cannot read images directly: it converts the image at file_path into a detailed text description the current model can reason about. Returns the vision model\'s description; the image itself never enters the conversation.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the image file (PNG/JPEG/WebP/GIF).' },
      question: { type: 'string', description: 'Optional specific question about the image, e.g. "What text does the diagram contain?".' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', required: true, description: 'The resolved image path that was described.' },
          description: { type: 'string', required: true, description: 'The vision model\'s text description of the image.' },
          model: { type: 'string', required: true, description: 'The vision model id that produced the description.' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.description }],
    },
    async execute(args, exec) {
      const filePath = args.file_path.trim()
      if (!filePath) {
        throw new Error('file_path must be a non-empty string')
      }
      const target = await ctx.fs.resolve(filePath, { signal: exec.signal })
      const info = await ctx.fs.stat(target, exec.signal)
      if (!info || info.type !== 'file') {
        throw new Error(`cannot describe "${filePath}": not a regular file`)
      }
      const bytes = await ctx.fs.readBytes(target, exec.signal, resolved.maxImageBytes)
      const mediaType = detectMediaType(bytes)
      if (!mediaType) {
        throw new Error(`cannot describe "${filePath}": unsupported image bytes; describe_image accepts PNG/JPEG/WebP/GIF`)
      }
      const result = await describeImage(
        { bytes, mediaType, ...(args.question !== undefined ? { question: args.question } : {}) },
        settings,
        exec.signal,
      )
      return { path: filePath, description: result.description, model: result.model }
    },
  }))
}