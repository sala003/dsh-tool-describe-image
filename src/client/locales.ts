/**
 * `describe-image.paste` namespace dictionaries: the in-flight "describing…"
 * row and the failure toast.
 */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'describing': '正在识别图片…',
  'describeFailed': '图片识别失败，请重试',
} satisfies Record<string, string>

/** The describe-image.paste namespace key union. */
export type PasteKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'describing': 'Describing image…',
  'describeFailed': 'Image description failed; please retry',
} satisfies Record<PasteKey, string>
