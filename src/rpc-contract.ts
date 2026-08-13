/**
 * Shared RPC contract between the host and browser halves. This module has no
 * runtime dependencies beyond the platform, so the browser bundle can inline it
 * without dragging in host-side services (dsh-tools, dsh-fs, …).
 * @module dsh-tool-describe-image/rpc-contract
 */

/** Absolute RPC channel for the browser half's paste-to-description calls. */
export const RPC_CHANNEL = '/dsh-describe-image'

/** RPC endpoint on {@link RPC_CHANNEL}: describe one base64 image. */
export const RPC_ENDPOINT_DESCRIBE = 'describe'

/** RPC payload for {@link RPC_ENDPOINT_DESCRIBE}. */
export interface DescribeImageRpcPayload {
  /** Base64-encoded image bytes (no data: URL prefix). */
  data: string
  /** Declared media type: image/png, image/jpeg, image/webp, or image/gif. */
  mediaType: string
  /** Optional user question to focus the description. */
  question?: string
}

/** RPC success value for {@link RPC_ENDPOINT_DESCRIBE}. */
export interface DescribeImageRpcValue {
  /** The vision model's text description of the image. */
  description: string
  /** The vision model id that produced the description. */
  model: string
}
