import type { Buffer } from 'node:buffer'

export const WATERMARK_PLUGIN_DATA_KEY = 'watermarkStorage'
export const DEFAULT_WATERMARK_DIRECTORY = 'watermarked'
export const DEFAULT_WATERMARK_CONTENT_TYPE = 'image/jpeg'

export interface WatermarkPluginData {
  photoId: string
  fileName: string
  buffer: Buffer
}
