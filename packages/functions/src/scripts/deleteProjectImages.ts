import type { DeleteProjectImages } from '../types/shared.js'
import { checkProjectPermission, getStorageBucket, prisma } from './common/commonFunctions.js'
import { collectReferencedProjectImagePaths, extractSafeImageTarget } from './common/imageHelpers.js'

const deleteProjectImages: DeleteProjectImages = async (urls, email) => {
  if (!email) {
    throw new Error('Permission denied')
  }
  if (!Array.isArray(urls) || urls.length === 0) {
    return
  }

  const pathsByProject = new Map<string, Set<string>>()
  for (const url of urls) {
    const target = extractSafeImageTarget(url)
    if (!target) continue
    let set = pathsByProject.get(target.projectId)
    if (!set) {
      set = new Set<string>()
      pathsByProject.set(target.projectId, set)
    }
    set.add(target.storagePath)
  }

  if (pathsByProject.size === 0) return

  // 対象となる全プロジェクトについて editor 以上の権限を検証してから参照確認・削除を実行
  for (const projectId of pathsByProject.keys()) {
    await checkProjectPermission(projectId, email, 'editor')
  }

  // 各プロジェクトの現行 DB データでまだ参照されている画像を除外し、参照数 0 の画像のみ削除対象とする
  const pathsToDeleteByProject = await Promise.all(
    Array.from(pathsByProject.entries()).map(async ([projectId, candidatePaths]) => {
      const [project, rows, tasks] = await Promise.all([
        prisma.project.findUnique({
          where: { id: projectId },
          select: { attribute: true },
        }),
        prisma.ganttRow.findMany({
          where: { projectId },
          select: { attribute: true },
        }),
        prisma.ganttTask.findMany({
          where: { row: { projectId } },
          select: { attribute: true },
        }),
      ])

      const referencedPaths = collectReferencedProjectImagePaths(projectId, {
        rows,
        tasks,
        projectAttribute: project?.attribute,
      })

      const unreferenced: string[] = []
      for (const storagePath of candidatePaths) {
        if (!referencedPaths.has(storagePath)) {
          unreferenced.push(storagePath)
        }
      }
      return unreferenced
    }),
  )

  const unreferencedPaths = pathsToDeleteByProject.flat()
  if (unreferencedPaths.length === 0) return

  const bucket = getStorageBucket()
  await Promise.all(
    unreferencedPaths.map((storagePath) => bucket.file(storagePath).delete({ ignoreNotFound: true })),
  )
}

export default deleteProjectImages
