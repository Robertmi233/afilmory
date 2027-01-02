import type { Buffer } from 'node:buffer'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'

import { StorageManager } from '../../storage/index.js'
import type { S3CompatibleConfig, StorageConfig } from '../../storage/interfaces.js'
import type { BuilderPlugin } from '../types.js'
import type { WatermarkPluginData } from './shared.js'
import { DEFAULT_WATERMARK_CONTENT_TYPE, DEFAULT_WATERMARK_DIRECTORY, WATERMARK_PLUGIN_DATA_KEY } from './shared.js'

const PLUGIN_NAME = 'afilmory:watermark-storage'
const RUN_STATE_KEY = 'state'

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_LIGHT_LOGO_PATH = path.resolve(CURRENT_DIR, '../../../assets/rcn-watermark-light.png')
const DEFAULT_DARK_LOGO_PATH = path.resolve(CURRENT_DIR, '../../../assets/rcn-watermark-dark.png')

type UploadableStorageConfig = Exclude<StorageConfig, { provider: 'eagle' }>

export interface WatermarkStoragePluginOptions {
  directory?: string
  storageConfig?: UploadableStorageConfig
  maxDimension?: number
  quality?: number
  opacity?: number
  lightLogoPath?: string
  darkLogoPath?: string
}

interface ResolvedPluginConfig {
  directory: string
  remotePrefix: string
  maxDimension: number
  quality: number
  opacity: number
  lightLogoPath: string
  darkLogoPath: string
  useDefaultStorage: boolean
  storageConfig: UploadableStorageConfig | null
  enabled: boolean
}

interface PluginRunState {
  uploaded: Set<string>
  urlCache: Map<string, string>
  lightLogoBuffer?: Buffer
  darkLogoBuffer?: Buffer
}

function normalizeDirectory(directory: string | undefined): string {
  const value = directory?.trim() || DEFAULT_WATERMARK_DIRECTORY
  const normalized = value.replaceAll('\\', '/').replaceAll(/^\/+|\/+$/g, '')
  return normalized || DEFAULT_WATERMARK_DIRECTORY
}

function trimSlashes(value: string | undefined | null): string | null {
  if (!value) {
    return null
  }
  const normalized = value.replaceAll('\\', '/').replaceAll(/^\/+|\/+$/g, '')
  return normalized.length > 0 ? normalized : null
}

function joinSegments(...segments: Array<string | null | undefined>): string {
  return segments
    .map(segment => (segment ?? '').replaceAll('\\', '/').replaceAll(/^\/+|\/+$/g, ''))
    .filter(segment => segment.length > 0)
    .join('/')
}

function resolveRemotePrefix(config: UploadableStorageConfig, directory: string): string {
  switch (config.provider) {
    case 's3':
    case 'oss':
    case 'cos': {
      const base = trimSlashes((config as S3CompatibleConfig).prefix)
      return joinSegments(base, directory)
    }
    default: {
      return joinSegments(directory)
    }
  }
}

function getOrCreateRunState(container: Map<string, unknown>): PluginRunState {
  let state = container.get(RUN_STATE_KEY) as PluginRunState | undefined
  if (!state) {
    state = {
      uploaded: new Set<string>(),
      urlCache: new Map<string, string>(),
    }
    container.set(RUN_STATE_KEY, state)
  }
  return state
}

async function renderWatermarkWithOpacity(
  logoBuffer: Buffer,
  targetWidth: number,
  opacity: number,
): Promise<{ buffer: Buffer, width: number, height: number }> {
  const { data, info } = await sharp(logoBuffer)
    .resize({ width: targetWidth, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  for (let i = 3; i < data.length; i += 4) {
    data[i] = Math.round(data[i] * opacity)
  }

  const buffer = await sharp(data, {
    raw: {
      width: info.width,
      height: info.height,
      channels: 4,
    },
  })
    .png()
    .toBuffer()

  return { buffer, width: info.width, height: info.height }
}

async function createWatermarkedImage(
  sourceBuffer: Buffer,
  lightLogoBuffer: Buffer,
  darkLogoBuffer: Buffer,
  options: { maxDimension: number, quality: number, opacity: number },
): Promise<Buffer> {
  const resized = await sharp(sourceBuffer)
    .resize({
      width: options.maxDimension,
      height: options.maxDimension,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toBuffer({ resolveWithObject: true })

  const imgWidth = resized.info.width
  const imgHeight = resized.info.height
  const shortEdge = Math.min(imgWidth, imgHeight)

  const targetLogoWidth = Math.max(56, Math.min(180, Math.round(shortEdge * 0.08)))
  const margin = Math.max(16, Math.round(shortEdge * 0.028))

  const logoMeta = await sharp(lightLogoBuffer).metadata()
  const logoAspectRatio = logoMeta.width && logoMeta.height ? logoMeta.height / logoMeta.width : 267 / 800
  const logoWidth = Math.min(targetLogoWidth, Math.max(1, imgWidth - margin * 2))
  const logoHeight = Math.min(Math.max(1, Math.round(logoWidth * logoAspectRatio)), Math.max(1, imgHeight - margin * 2))

  const left = Math.max(0, imgWidth - logoWidth - margin)
  const top = Math.max(0, imgHeight - logoHeight - margin)

  let useDarkLogo = false
  if (logoWidth > 0 && logoHeight > 0 && left + logoWidth <= imgWidth && top + logoHeight <= imgHeight) {
    const cornerStats = await sharp(resized.data).extract({ left, top, width: logoWidth, height: logoHeight }).stats()
    const r = cornerStats.channels[0]?.mean ?? 0
    const g = cornerStats.channels[1]?.mean ?? r
    const b = cornerStats.channels[2]?.mean ?? r
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b
    useDarkLogo = luminance > 190
  }

  const chosenLogo = useDarkLogo ? darkLogoBuffer : lightLogoBuffer
  const {
    buffer: watermarkPng,
    width: wmW,
    height: wmH,
  } = await renderWatermarkWithOpacity(chosenLogo, logoWidth, options.opacity)

  const finalLeft = Math.max(0, imgWidth - wmW - margin)
  const finalTop = Math.max(0, imgHeight - wmH - margin)

  return await sharp(resized.data)
    .composite([
      {
        input: watermarkPng,
        left: finalLeft,
        top: finalTop,
        blend: 'over',
      },
    ])
    .jpeg({
      quality: options.quality,
      mozjpeg: true,
    })
    .toBuffer()
}

export default function watermarkStoragePlugin(options: WatermarkStoragePluginOptions = {}): BuilderPlugin {
  let resolved: ResolvedPluginConfig | null = null
  let externalStorageManager: StorageManager | null = null

  return {
    name: PLUGIN_NAME,
    hooks: {
      onInit: ({ builder, config, logger }) => {
        const fallbackStorage = config.user?.storage ?? builder.getStorageConfig()
        const storageConfig = (options.storageConfig ?? fallbackStorage) as StorageConfig
        const directory = normalizeDirectory(options.directory)
        const maxDimension = options.maxDimension ?? 2560
        const quality = options.quality ?? 85
        const opacity = options.opacity ?? 0.22
        const lightLogoPath = options.lightLogoPath ?? DEFAULT_LIGHT_LOGO_PATH
        const darkLogoPath = options.darkLogoPath ?? DEFAULT_DARK_LOGO_PATH

        if (storageConfig.provider === 'eagle') {
          logger.image.warn('水印上传插件不支持 Eagle 存储提供商，已自动禁用。')
          externalStorageManager = null
          resolved = {
            directory,
            remotePrefix: '',
            maxDimension,
            quality,
            opacity,
            lightLogoPath,
            darkLogoPath,
            useDefaultStorage: !options.storageConfig,
            storageConfig: null,
            enabled: false,
          }
          return
        }

        const uploadableConfig = storageConfig as UploadableStorageConfig
        const remotePrefix = resolveRemotePrefix(uploadableConfig, directory)

        resolved = {
          directory,
          remotePrefix,
          maxDimension,
          quality,
          opacity,
          lightLogoPath,
          darkLogoPath,
          useDefaultStorage: !options.storageConfig,
          storageConfig: uploadableConfig,
          enabled: true,
        }

        if (!options.storageConfig) {
          builder.getStorageManager().addExcludePrefix(remotePrefix)
        }
        else {
          externalStorageManager = new StorageManager(uploadableConfig)
        }
      },
      afterPhotoProcess: async ({ builder, payload, runShared, logger }) => {
        if (!resolved || !resolved.enabled) {
          return
        }

        const data = payload.context.pluginData[WATERMARK_PLUGIN_DATA_KEY] as WatermarkPluginData | undefined
        if (!data || !data.buffer || !payload.result.item) {
          return
        }

        const storageManager = resolved.useDefaultStorage ? builder.getStorageManager() : externalStorageManager
        if (!storageManager) {
          logger.main.warn('Watermark storage plugin could not resolve storage manager. Skipping upload.')
          return
        }

        const state = getOrCreateRunState(runShared)
        if (!state.lightLogoBuffer || !state.darkLogoBuffer) {
          try {
            const [lightBuf, darkBuf] = await Promise.all([
              fs.readFile(resolved.lightLogoPath),
              fs.readFile(resolved.darkLogoPath),
            ])
            state.lightLogoBuffer = lightBuf
            state.darkLogoBuffer = darkBuf
          }
          catch (error) {
            logger.image.error('读取 RCN 水印 Logo 文件失败，跳过大图水印合成：', error)
            return
          }
        }

        const remoteKey = joinSegments(resolved.remotePrefix, data.fileName)

        if (!state.uploaded.has(remoteKey)) {
          try {
            const watermarkedBuffer = await createWatermarkedImage(
              data.buffer,
              state.lightLogoBuffer,
              state.darkLogoBuffer,
              {
                maxDimension: resolved.maxDimension,
                quality: resolved.quality,
                opacity: resolved.opacity,
              },
            )

            await storageManager.uploadFile(remoteKey, watermarkedBuffer, {
              contentType: DEFAULT_WATERMARK_CONTENT_TYPE,
            })
            state.uploaded.add(remoteKey)
          }
          catch (error) {
            logger.image.error(`合成或上传水印大图失败：${remoteKey}`, error)
            return
          }
        }

        let remoteUrl = state.urlCache.get(remoteKey)
        if (!remoteUrl) {
          try {
            remoteUrl = await storageManager.generatePublicUrl(remoteKey)
            state.urlCache.set(remoteKey, remoteUrl)
          }
          catch (error) {
            logger.image.error(`生成水印大图 URL 失败：${remoteKey}`, error)
            return
          }
        }

        payload.result.item.originalUrl = remoteUrl
      },
    },
  }
}
