import {
  ZipArchive,
  type Archiver,
  type ArchiverError,
  type EntryData,
  type ZipEntryData,
} from 'archiver'
import fs from 'node:fs'
import { PassThrough, Readable, Transform, Writable } from 'node:stream'
import yauzl, { type Entry as YauzlEntry, type ZipFile as YauzlZipFile } from 'yauzl'
import type { GanttDataJson } from '../../types/shared.js'
import {
  MAX_IMAGE_BYTES,
  extractSafeProjectImageTargets,
  resolveSafeImageMimeType,
} from './imageHelpers.js'
import {
  MAX_ZIP_COMPRESSED_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_SINGLE_ENTRY_BYTES,
  MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
  isSafeZipEntryName,
  type ZipSecurityLimits,
} from './zipHelpers.js'

/**
 * プロジェクト名等から ZIP エントリ／ダウンロードファイル用の安全なベース名を生成する
 */
export const sanitizeArchiveBaseName = (name: string | undefined, fallback = 'project'): string => {
  const sanitized = (name || fallback)
    .replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
  return sanitized || fallback
}

/**
 * archiver にストリームを1エントリずつ直列で追加し、書き込み完了を待ってから次に進む。
 * 同時オープンストリーム数を常に1に抑えることでメモリ・ソケット消費をフラットに保つ。
 */
const appendStreamSequentially = (
  archive: Archiver,
  stream: Readable,
  entryData: ZipEntryData,
): Promise<void> => {
  return new Promise((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      archive.off('entry', onEntry)
      archive.off('error', onError)
      stream.off('error', onError)
    }

    const onEntry = (entry: EntryData) => {
      if (entry.name === entryData.name && !settled) {
        settled = true
        cleanup()
        resolve()
      }
    }

    const onError = (err: Error) => {
      if (!settled) {
        settled = true
        cleanup()
        stream.destroy()
        reject(err)
      }
    }

    archive.on('entry', onEntry)
    archive.on('error', onError)
    stream.on('error', onError)
    archive.append(stream, entryData)
  })
}

export interface PopulateProjectZipParams {
  bucket: any
  ganttData: GanttDataJson
  includeImages?: boolean
  includeSnapshots?: boolean
  jsonFileName?: string
}

/**
 * プロジェクトデータ（軽量JSON・画像ファイル群・スナップショット群）を
 * archiver インスタンスへストリーミング追加する共通コア処理
 */
const populateProjectZipArchive = async (
  archive: Archiver,
  params: PopulateProjectZipParams,
): Promise<void> => {
  const {
    bucket,
    ganttData,
    includeImages = true,
    includeSnapshots = true,
    jsonFileName,
  } = params

  const projectId: string | undefined = ganttData?.project?.id
  const projectName: string = ganttData?.project?.name || 'project'
  const safeProjectName = sanitizeArchiveBaseName(projectName)
  const mainJsonName = jsonFileName || `${safeProjectName}.json`

  // 1. 軽量 JSON（Base64 画像埋め込みなし）を追加
  const jsonString = JSON.stringify(ganttData)
  archive.append(Buffer.from(jsonString, 'utf8'), { name: mainJsonName })

  // 2. プロジェクトで参照されている画像を images/ フォルダへ無圧縮ストリーミング格納
  if (includeImages && projectId) {
    const imageTargets = extractSafeProjectImageTargets(ganttData)
    const imageMetadataList: Array<{
      fileName: string
      contentType: string
      createdAt?: string
    }> = []

    for (const target of imageTargets) {
      try {
        const file = bucket.file(target.storagePath)
        const [exists] = await file.exists()
        if (!exists) {
          continue
        }

        let declaredContentType: string | undefined = file.metadata?.contentType
        let declaredSize: number | undefined =
          file.metadata?.size != null ? Number(file.metadata.size) : undefined
        let timeCreated: string | undefined = file.metadata?.timeCreated

        if ((declaredSize == null || !declaredContentType) && typeof file.getMetadata === 'function') {
          try {
            const [meta] = await file.getMetadata()
            if (meta?.contentType) declaredContentType = meta.contentType
            if (meta?.size != null) declaredSize = Number(meta.size)
            if (meta?.timeCreated) timeCreated = meta.timeCreated
          } catch (metaErr) {
            console.warn(`[streamingZip] Failed to fetch metadata for ${target.storagePath}:`, metaErr)
          }
        }

        if (declaredSize != null && (!Number.isFinite(declaredSize) || declaredSize <= 0 || declaredSize > MAX_IMAGE_BYTES)) {
          console.warn(`[streamingZip] Skipping image due to size limit (${declaredSize} bytes): ${target.storagePath}`)
          continue
        }

        const contentType = resolveSafeImageMimeType(declaredContentType, target.fileName)
        if (!contentType) {
          console.warn(`[streamingZip] Skipping image with unsupported MIME type: ${target.storagePath}`)
          continue
        }

        // 画像は既に圧縮済みのため store: true（無圧縮）で高速・省メモリ格納
        const readStream: Readable = file.createReadStream()
        await appendStreamSequentially(archive, readStream, {
          name: `images/${target.fileName}`,
          store: true,
        })

        imageMetadataList.push({
          fileName: target.fileName,
          contentType,
          createdAt: timeCreated || undefined,
        })
      } catch (imgErr) {
        console.warn(`[streamingZip] Failed to include image ${target.storagePath}:`, imgErr)
      }
    }

    if (imageMetadataList.length > 0) {
      archive.append(Buffer.from(JSON.stringify(imageMetadataList, null, 2), 'utf8'), {
        name: 'images/metadata.json',
      })
    }
  }

  // 3. スナップショットを snapshots/ フォルダへ無圧縮ストリーミング格納
  if (includeSnapshots && projectId) {
    try {
      const prefix = `snapshots/${projectId}/`
      const [files] = await bucket.getFiles({ prefix })
      const snapshotFiles = files.filter((file: any) => typeof file.name === 'string' && file.name.endsWith('.json.zip'))

      if (snapshotFiles.length > 0) {
        const metadataList: Array<{
          fileName: string
          displayName?: string
          createdAt?: string
        }> = []

        for (const snapshotFile of snapshotFiles) {
          const snapshotFileName = snapshotFile.name.slice(prefix.length)
          if (!snapshotFileName || snapshotFileName.includes('/') || snapshotFileName.includes('..')) {
            continue
          }

          const metadata = snapshotFile.metadata || {}
          const customMetadata = metadata.metadata as Record<string, string> | undefined

          // スナップショットは既に .json.zip 圧縮済みのため store: true で無圧縮格納
          const readStream: Readable = snapshotFile.createReadStream()
          await appendStreamSequentially(archive, readStream, {
            name: `snapshots/${snapshotFileName}`,
            store: true,
          })

          metadataList.push({
            fileName: snapshotFileName,
            displayName: customMetadata?.displayName || undefined,
            createdAt: metadata.timeCreated || '',
          })
        }

        if (metadataList.length > 0) {
          archive.append(Buffer.from(JSON.stringify(metadataList, null, 2), 'utf8'), {
            name: 'snapshots/metadata.json',
          })
        }
      }
    } catch (snapshotErr) {
      // スナップショット取得失敗時もプロジェクト本体と画像のエクスポートは継続
      console.warn('[streamingZip] Failed to include snapshots in zip:', snapshotErr)
    }
  }
}

/**
 * 出力先 Writable ストリームへプロジェクト ZIP をストリーミング書き出しし、総バイト数を返す
 */
export const pipeProjectZipToWritable = async (
  output: Writable,
  params: PopulateProjectZipParams,
): Promise<number> => {
  const archive = new ZipArchive({ zlib: { level: 6 } })

  const completionPromise = new Promise<number>((resolve, reject) => {
    let settled = false
    const fail = (err: Error) => {
      if (!settled) {
        settled = true
        archive.abort()
        output.destroy()
        reject(err)
      }
    }

    output.once('finish', () => {
      if (!settled) {
        settled = true
        resolve(archive.pointer())
      }
    })
    output.once('error', fail)
    archive.once('error', fail)
    archive.on('warning', (warn: ArchiverError) => {
      if (warn.code === 'ENOENT') {
        console.warn('[streamingZip] Archiver warning:', warn)
      } else {
        fail(warn)
      }
    })
  })

  archive.pipe(output)

  try {
    await populateProjectZipArchive(archive, params)
    await archive.finalize()
    return await completionPromise
  } catch (err) {
    archive.abort()
    output.destroy()
    // completionPromise の未処理 rejection を防止
    completionPromise.catch(() => {})
    throw err
  }
}

export interface PipeProjectZipToStorageParams extends PopulateProjectZipParams {
  destFile: any
  customMetadata?: Record<string, string>
  customTime?: string
}

/**
 * Cloud Storage のオブジェクトへプロジェクト ZIP を直接ストリーミング書き出しする
 */
export const pipeProjectZipToStorage = async (
  params: PipeProjectZipToStorageParams,
): Promise<number> => {
  const { destFile, customMetadata, customTime, ...populateParams } = params

  const writeStream: Writable = destFile.createWriteStream({
    resumable: true,
    metadata: {
      contentType: 'application/zip',
      ...(customTime ? { customTime } : {}),
      ...(customMetadata ? { metadata: customMetadata } : {}),
    },
  })

  try {
    return await pipeProjectZipToWritable(writeStream, populateParams)
  } catch (err) {
    // 書き込み途中の壊れたオブジェクトが残らないようベストエフォート削除
    try {
      await destFile.delete({ ignoreNotFound: true })
    } catch {
      // ignore
    }
    throw err
  }
}

/**
 * メモリ上の Buffer としてプロジェクト ZIP を生成する（REST API の Base64 返却互換用）
 */
export const buildProjectZipBuffer = async (params: PopulateProjectZipParams): Promise<Buffer> => {
  const chunks: Buffer[] = []
  const passThrough = new PassThrough()
  const bufferPromise = new Promise<Buffer>((resolve, reject) => {
    passThrough.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })
    passThrough.once('end', () => resolve(Buffer.concat(chunks)))
    passThrough.once('error', reject)
  })
  try {
    await pipeProjectZipToWritable(passThrough, params)
    return await bufferPromise
  } catch (err) {
    bufferPromise.catch(() => {})
    throw err
  }
}

export interface ValidatedZipFileHandle {
  entries: YauzlEntry[]
  openEntryReadStream: (entry: YauzlEntry, maxEntryBytes?: number) => Promise<Readable>
  readEntryBuffer: (entry: YauzlEntry, maxEntryBytes?: number) => Promise<Buffer>
  close: () => void
}

/**
 * ファイルパス上の ZIP アーカイブを yauzl で安全検証しつつ開き、
 * エントリ単位のストリーミング展開ハンドルを返す（ZIP Bomb / Zip Slip 対策）
 */
export const openValidatedZipFile = async (
  filePath: string,
  limits?: ZipSecurityLimits,
): Promise<ValidatedZipFileHandle> => {
  const maxCompressedBytes = limits?.maxCompressedBytes ?? MAX_ZIP_COMPRESSED_BYTES
  const maxEntries = limits?.maxEntries ?? MAX_ZIP_ENTRIES
  const maxSingleEntryBytes = limits?.maxSingleEntryBytes ?? MAX_ZIP_SINGLE_ENTRY_BYTES
  const maxTotalUncompressedBytes =
    limits?.maxTotalUncompressedBytes ?? MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES

  const stat = await fs.promises.stat(filePath)
  if (!stat.isFile() || stat.size === 0) {
    throw new Error('Invalid zip archive')
  }
  if (stat.size > maxCompressedBytes) {
    throw new Error('Zip archive exceeds maximum allowed size')
  }

  const zipfile = await new Promise<YauzlZipFile>((resolve, reject) => {
    yauzl.open(
      filePath,
      { lazyEntries: true, autoClose: false, decodeStrings: true, validateEntrySizes: true },
      (err, zf) => {
        if (err || !zf) {
          reject(err || new Error('Failed to open zip archive'))
          return
        }
        resolve(zf)
      },
    )
  })

  let closed = false
  const close = () => {
    if (!closed) {
      closed = true
      try {
        zipfile.close()
      } catch {
        // ignore
      }
    }
  }

  try {
    const entries = await new Promise<YauzlEntry[]>((resolve, reject) => {
      const collected: YauzlEntry[] = []
      let declaredTotalBytes = 0
      let finished = false

      const fail = (err: Error) => {
        if (!finished) {
          finished = true
          reject(err)
        }
      }

      zipfile.on('entry', (entry: YauzlEntry) => {
        if (finished) return

        if (collected.length >= maxEntries) {
          fail(new Error('Zip archive contains too many entries'))
          return
        }

        if (!isSafeZipEntryName(entry.fileName)) {
          fail(new Error('Unsafe entry path in zip archive'))
          return
        }

        const isDirectory = entry.fileName.endsWith('/')
        const uncompressedSize = Number(entry.uncompressedSize ?? 0)
        const compressedSize = Number(entry.compressedSize ?? 0)

        if (!Number.isFinite(uncompressedSize) || uncompressedSize < 0 || uncompressedSize > maxSingleEntryBytes) {
          fail(new Error('Zip entry exceeds maximum allowed size'))
          return
        }
        if (!isDirectory && compressedSize > 0 && uncompressedSize === 0) {
          fail(new Error('Malformed zip entry header'))
          return
        }

        declaredTotalBytes += uncompressedSize
        if (declaredTotalBytes > maxTotalUncompressedBytes) {
          fail(new Error('Zip archive total uncompressed size exceeds limit'))
          return
        }

        collected.push(entry)
        zipfile.readEntry()
      })

      zipfile.once('end', () => {
        if (!finished) {
          finished = true
          resolve(collected)
        }
      })

      zipfile.once('error', (err: Error) => {
        fail(err)
      })

      zipfile.readEntry()
    })

    let actualExtractedBytes = 0

    const openEntryReadStream = async (
      entry: YauzlEntry,
      maxEntryBytes = maxSingleEntryBytes,
    ): Promise<Readable> => {
      const declaredSize = Number(entry.uncompressedSize ?? 0)
      if (declaredSize > maxEntryBytes) {
        throw new Error('Zip entry exceeds maximum allowed size')
      }
      if (actualExtractedBytes + declaredSize > maxTotalUncompressedBytes) {
        throw new Error('Zip archive total uncompressed size exceeds limit')
      }

      const rawStream = await new Promise<Readable>((resolve, reject) => {
        zipfile.openReadStream(entry, (err, readStream) => {
          if (err || !readStream) {
            reject(err || new Error('Failed to open zip entry stream'))
            return
          }
          resolve(readStream)
        })
      })

      let entryExtractedBytes = 0
      const limiter = new Transform({
        transform(chunk, _encoding, callback) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          entryExtractedBytes += buf.byteLength
          actualExtractedBytes += buf.byteLength
          if (entryExtractedBytes > maxEntryBytes) {
            rawStream.destroy()
            callback(new Error('Zip entry exceeds maximum allowed size'))
            return
          }
          if (actualExtractedBytes > maxTotalUncompressedBytes) {
            rawStream.destroy()
            callback(new Error('Zip archive total uncompressed size exceeds limit'))
            return
          }
          callback(null, buf)
        },
      })

      rawStream.on('error', (err) => {
        limiter.destroy(err)
      })

      return rawStream.pipe(limiter)
    }

    const readEntryBuffer = async (
      entry: YauzlEntry,
      maxEntryBytes = maxSingleEntryBytes,
    ): Promise<Buffer> => {
      const stream = await openEntryReadStream(entry, maxEntryBytes)
      const chunks: Buffer[] = []
      return new Promise<Buffer>((resolve, reject) => {
        stream.on('data', (chunk: Buffer) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        stream.once('end', () => resolve(Buffer.concat(chunks)))
        stream.once('error', reject)
      })
    }

    return {
      entries,
      openEntryReadStream,
      readEntryBuffer,
      close,
    }
  } catch (err) {
    close()
    throw err
  }
}
