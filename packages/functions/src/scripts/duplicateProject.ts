import crypto from 'node:crypto'
import type { DuplicateProject, Milestone, TimeRange } from '../types/shared'
import {
  checkProjectPermission,
  getStorageBucket,
  prisma,
  syncProjectAclToFirestore,
} from './common/commonFunctions'
import {
  IMAGE_MIME_TO_EXT,
  buildStorageDownloadUrl,
  collectReferencedProjectImagePaths,
  replaceImageUrlsByStoragePath,
  resolveSafeImageMimeType,
} from './common/imageHelpers'
import { _upsertProject } from './upsertProject'

const IMAGE_COPY_CONCURRENCY = 5

/**
 * 元プロジェクトで参照されている画像を複製先プロジェクト配下の新しい Storage パスへコピーし、
 * 「元 storagePath → 新ダウンロードURL」のマッピングを返す
 */
const copyProjectImagesForDuplicate = async (
  newProjectId: string,
  referencedPaths: Set<string>,
  copiedPaths: string[],
): Promise<Map<string, string>> => {
  const urlMap = new Map<string, string>()
  if (referencedPaths.size === 0) {
    return urlMap
  }

  const bucket = getStorageBucket()
  const paths = Array.from(referencedPaths)

  for (let i = 0; i < paths.length; i += IMAGE_COPY_CONCURRENCY) {
    const batch = paths.slice(i, i + IMAGE_COPY_CONCURRENCY)
    await Promise.all(
      batch.map(async (srcStoragePath) => {
        try {
          const srcFile = bucket.file(srcStoragePath)
          const [exists] = await srcFile.exists()
          if (!exists) return

          let declaredContentType: string | undefined
          try {
            const [meta] = await srcFile.getMetadata()
            declaredContentType = meta?.contentType
          } catch {
            // メタデータ取得失敗時は拡張子から解決
          }

          const contentType = resolveSafeImageMimeType(declaredContentType, srcStoragePath)
          if (!contentType) return

          const ext = IMAGE_MIME_TO_EXT[contentType]
          if (!ext) return

          const destStoragePath = `images/${newProjectId}/${crypto.randomUUID()}.${ext}`
          const destFile = bucket.file(destStoragePath)
          const downloadToken = crypto.randomUUID()

          let copied = false
          try {
            await srcFile.copy(destFile)
            copied = true
            await destFile.setMetadata({
              contentType,
              metadata: {
                firebaseStorageDownloadTokens: downloadToken,
              },
            })
            copiedPaths.push(destStoragePath)
            urlMap.set(srcStoragePath, buildStorageDownloadUrl(bucket.name, destStoragePath, downloadToken))
          } catch (copyErr) {
            if (copied) {
              try {
                await destFile.delete({ ignoreNotFound: true })
              } catch {
                // ignore
              }
            }
            throw copyErr
          }
        } catch (err) {
          console.warn(`[duplicateProject] Failed to copy image ${srcStoragePath}:`, err)
        }
      }),
    )
  }

  return urlMap
}

/**
 * Date または文字列を UTC の Date としてパースする
 */
const toUtcDate = (dateStr: string | Date): Date => {
  if (dateStr instanceof Date) return dateStr
  if (/[Z+\-]\d{2}:?\d{2}$/.test(dateStr) || dateStr.endsWith('Z')) {
    return new Date(dateStr)
  }
  // TZなし文字列をUTCとして解釈
  if (dateStr.length === 10) return new Date(`${dateStr}T00:00:00Z`)
  if (dateStr.length === 7) return new Date(`${dateStr}-01T00:00:00Z`)
  return new Date(`${dateStr}Z`)
}

/**
 * 2つの日付の差分（ミリ秒）を返す (to - from)
 */
const diffMs = (from: string | Date, to: string | Date): number => {
  return toUtcDate(to).getTime() - toUtcDate(from).getTime()
}

/**
 * 日付(Date or 文字列)に指定したミリ秒を加算した Date オブジェクトを返す
 */
const addMs = (date: Date | string, ms: number): Date => {
  return new Date(toUtcDate(date).getTime() + ms)
}

/**
 * マイルストーン日付文字列に指定したミリ秒を加算する。
 * 元の文字列の形式（YYYY-MM-DD や YYYY-MM-DDTHH:mm 等）を保持する。
 */
const addMsStrKeepFormat = (dateStr: string, ms: number): string => {
  if (!dateStr) return dateStr
  const newD = addMs(dateStr, ms)
  const iso = newD.toISOString()
  if (dateStr.length === 7) return iso.slice(0, 7) // YYYY-MM
  if (dateStr.length === 10) return iso.slice(0, 10) // YYYY-MM-DD
  if (dateStr.length === 16) return iso.slice(0, 16) // YYYY-MM-DDTHH:mm
  if (dateStr.length === 19) return iso.slice(0, 19) // YYYY-MM-DDTHH:mm:ss
  return iso
}

const duplicateProject: DuplicateProject = async (
  { originalProjectId, newProjectData, newStartDate, clearProgress },
  email?,
) => {
  if (!email) {
    throw new Error('Permission denied')
  }
  if (!originalProjectId || !newProjectData) {
    throw new Error('Invalid parameters: originalProjectId and newProjectData are required')
  }

  // 権限チェック（元プロジェクトの閲覧権限が必要）
  await checkProjectPermission(originalProjectId, email, 'viewer')

  // プロジェクト情報の取得
  const project = await prisma.project.findUnique({
    where: { id: originalProjectId },
  })

  if (!project) {
    throw new Error('Project not found')
  }

  // 元のプロジェクトの情報を取得
  const originalRows = await prisma.ganttRow.findMany({
    where: { projectId: originalProjectId },
    include: {
      tasks: {
        include: {
          comments: true,
        },
      },
    },
    orderBy: { order: 'asc' },
  })

  // 開始日スライドの差分ミリ秒を計算
  const msDiff = newStartDate ? diffMs(project.start, newStartDate) : 0

  // 複製先データは id や authority を引き継がず、新規プロジェクト用のフィールドのみ抽出
  let sanitizedAttribute =
    newProjectData.attribute && typeof newProjectData.attribute === 'object' && !Array.isArray(newProjectData.attribute)
      ? { ...newProjectData.attribute }
      : {}

  // マイルストーンの日付をスライド（JSON内の文字列なので addMsStrKeepFormat を使用）
  if (msDiff !== 0 && Array.isArray(sanitizedAttribute.milestones)) {
    sanitizedAttribute = {
      ...sanitizedAttribute,
      milestones: sanitizedAttribute.milestones.map((m: Milestone) => ({
        ...m,
        datetime: m.datetime ? addMsStrKeepFormat(m.datetime, msDiff) : m.datetime,
      })),
    }
  }

  // タイムライン期間ハイライト（Time Ranges）の日付をスライド
  if (msDiff !== 0 && Array.isArray(sanitizedAttribute.timeRanges)) {
    sanitizedAttribute = {
      ...sanitizedAttribute,
      timeRanges: sanitizedAttribute.timeRanges.map((tr: TimeRange) => ({
        ...tr,
        start: tr.start ? addMsStrKeepFormat(tr.start, msDiff) : tr.start,
        end: tr.end ? addMsStrKeepFormat(tr.end, msDiff) : tr.end,
      })),
    }
  }

  const newProjectId = crypto.randomUUID()

  // 元プロジェクト配下の参照画像を複製先プロジェクト配下へコピー（プロジェクト跨ぎの共有・リンク切れを防止）
  const allOriginalTasks = originalRows.flatMap((r) => r.tasks)
  const referencedImagePaths = collectReferencedProjectImagePaths(originalProjectId, {
    rows: originalRows,
    tasks: allOriginalTasks,
    projectAttribute: sanitizedAttribute,
  })
  const copiedImagePaths: string[] = []
  let imageUrlMap = new Map<string, string>()
  if (referencedImagePaths.size > 0) {
    try {
      imageUrlMap = await copyProjectImagesForDuplicate(
        newProjectId,
        referencedImagePaths,
        copiedImagePaths,
      )
    } catch (imgErr) {
      console.warn('[duplicateProject] Failed to copy project images:', imgErr)
    }
  }

  // テンプレート内の画像URLも新プロジェクトURLへ置換
  if (imageUrlMap.size > 0 && Array.isArray(sanitizedAttribute.newTaskTemplates)) {
    sanitizedAttribute = {
      ...sanitizedAttribute,
      newTaskTemplates: sanitizedAttribute.newTaskTemplates.map((tpl: any) => {
        if (!tpl?.attribute?.imageUrls) return tpl
        return {
          ...tpl,
          attribute: {
            ...tpl.attribute,
            imageUrls: replaceImageUrlsByStoragePath(tpl.attribute.imageUrls, imageUrlMap),
          },
        }
      }),
    }
  }

  const createPayload = {
    id: '',
    name: newProjectData.name,
    start: newProjectData.start,
    end: newProjectData.end,
    public: false,
    attribute: sanitizedAttribute,
    authority: {
      owners: [email],
      editors: [],
      viewers: [],
    },
    role: 'owner' as const,
  }

  let duplicatedProjectId: string
  try {
    duplicatedProjectId = await prisma.$transaction(
      async (tx) => {
        // 常に新しいIDでプロジェクトを新規作成（既存プロジェクトの上書きを防止）
        const newProject = await _upsertProject(tx, createPayload, email, {
          forceCreate: true,
          newId: newProjectId,
        })

        // 旧タスクID → 新タスクIDのマッピング（依存関係の更新に使用）
        // dependenciesはstring[]として保存されているため、キーも文字列で扱う
        const taskIdMap = new Map<string, string>()
        // 依存関係を持つ新タスクの情報（後でIDを書き換えるために保持）
        const createdTasksWithDependencies: { newId: number; attribute: any }[] = []
        // 旧行ID → 新行IDのマッピング（親行IDの更新に使用）
        const rowIdMap = new Map<number, number>()
        const rowsWithParentId: { newId: number; oldParentId: number; attribute: any }[] = []

        // 元のGanttRowとGanttTaskを新しいプロジェクトにコピー
        // 各行は順序を保つために逐次処理するが、各行内のタスクは並列で作成する
        for (const row of originalRows) {
          const rowAttr = { ...((row.attribute as any) ?? {}) }
          if (imageUrlMap.size > 0 && Array.isArray(rowAttr.imageUrls)) {
            rowAttr.imageUrls = replaceImageUrlsByStoragePath(rowAttr.imageUrls, imageUrlMap)
          }

          const newRow = await tx.ganttRow.create({
            data: {
              name: row.name,
              order: row.order,
              visible: row.visible,
              attribute: rowAttr,
              project: {
                connect: { id: newProject.id },
              },
              createdBy: email,
              updatedBy: email,
            },
          })

          rowIdMap.set(row.id, newRow.id)
          const oldParentId = rowAttr?.parentId
          if (oldParentId != null) {
            rowsWithParentId.push({
              newId: newRow.id,
              oldParentId: Number(oldParentId),
              attribute: rowAttr,
            })
          }

          // タスクを並列で作成してタイムアウトを回避
          const taskResults = await Promise.all(
            row.tasks.map(async (task) => {
              // タスク属性をコピーし、必要に応じて進捗率をクリア
              const taskAttr = { ...((task.attribute as any) ?? {}) }
              if (clearProgress) {
                delete taskAttr.progress
              }
              if (imageUrlMap.size > 0 && Array.isArray(taskAttr.imageUrls)) {
                taskAttr.imageUrls = replaceImageUrlsByStoragePath(taskAttr.imageUrls, imageUrlMap)
              }

              const newTask = await tx.ganttTask.create({
                data: {
                  name: task.name,
                  start: msDiff !== 0 ? addMs(task.start, msDiff) : task.start,
                  end: msDiff !== 0 ? addMs(task.end, msDiff) : task.end,
                  attribute: taskAttr,
                  rowId: newRow.id,
                  comments: {
                    create: task.comments.map((comment) => ({
                      content: comment.content,
                      createdBy: comment.createdBy,
                      updatedBy: comment.updatedBy,
                      createdAt: comment.createdAt,
                      updatedAt: comment.updatedAt,
                    })),
                  },
                  createdBy: email,
                  updatedBy: email,
                },
              })

              return { oldId: String(task.id), newTask, taskAttr }
            }),
          )

          for (const { oldId, newTask, taskAttr } of taskResults) {
            // 旧ID → 新IDのマッピングを記録（文字列として保存する）
            taskIdMap.set(oldId, String(newTask.id))

            // 依存関係を持つタスクは後で更新するために記録
            if (taskAttr.dependencies && Array.isArray(taskAttr.dependencies) && taskAttr.dependencies.length > 0) {
              createdTasksWithDependencies.push({ newId: newTask.id, attribute: taskAttr })
            }
          }
        }

        // 依存関係のIDを新しいタスクIDに書き換える（並列実行）
        await Promise.all(
          createdTasksWithDependencies.map(async ({ newId, attribute }) => {
            // dependenciesはstringまたはTaskDependencyLinkオブジェクトの配列として保存されるため両方に対応する
            const newDependencies = (attribute.dependencies as any[])
              .map((dep) => {
                if (typeof dep === 'string' || typeof dep === 'number') {
                  return taskIdMap.get(String(dep))
                }
                if (dep && typeof dep === 'object' && dep.taskId != null) {
                  const newTaskId = taskIdMap.get(String(dep.taskId))
                  if (!newTaskId) return undefined
                  return {
                    ...dep,
                    taskId: newTaskId,
                  }
                }
                return undefined
              })
              .filter((newDep): newDep is NonNullable<typeof newDep> => newDep !== undefined)

            if (newDependencies.length > 0) {
              await tx.ganttTask.update({
                where: { id: newId },
                data: {
                  attribute: {
                    ...attribute,
                    dependencies: newDependencies,
                  },
                  updatedBy: email,
                },
              })
            }
          }),
        )

        // 行の親子関係（parentId）のIDを新しい行IDに書き換える
        for (const { newId, oldParentId, attribute } of rowsWithParentId) {
          const newParentId = rowIdMap.get(oldParentId)
          if (newParentId != null) {
            await tx.ganttRow.update({
              where: { id: newId },
              data: {
                attribute: {
                  ...attribute,
                  parentId: newParentId,
                },
                updatedBy: email,
              },
            })
          }
        }

        return newProject.id
      },
      {
        // 大規模プロジェクトの複製でタイムアウトしないよう30秒に延長
        timeout: 30000,
      },
    )
  } catch (err) {
    // DBトランザクション失敗時はコピー済みのStorage画像をロールバック削除
    if (copiedImagePaths.length > 0) {
      try {
        const bucket = getStorageBucket()
        await Promise.allSettled(
          copiedImagePaths.map((p) => bucket.file(p).delete({ ignoreNotFound: true })),
        )
      } catch (rollbackErr) {
        console.warn('[duplicateProject] Failed to rollback copied images:', rollbackErr)
      }
    }
    throw err
  }

  await syncProjectAclToFirestore(duplicatedProjectId)
  return duplicatedProjectId
}

export default duplicateProject
