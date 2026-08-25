/**
 * Compatibility re-export of the universal vision client. Kept as a stable
 * module identity for existing tests and scripts; new code should import from
 * `./vision-client.ts` directly.
 * @module dsh-tool-describe-image/src/dashscope
 */

export {
  describeImage,
  detectMediaType,
  type DescribeImageInput,
  type DescribeImageResult,
  type ImageMediaType,
  type VisionOutputFormat,
  type VisionSettings,
} from './vision-client.ts'
