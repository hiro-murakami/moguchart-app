import { functions } from '@/firebase'
import type {
  DeleteGanttRow,
  DeleteGanttTask,
  DeleteProject,
  FunctionName,
  FunctionParam,
  FunctionResult,
  GanttRow,
  Project,
  SelectGanttChart,
  SelectGanttRows,
  SelectProjects,
  SelectUser,
  SelectProjectUsers,
  SelectCollaborators,
  UpdateGanttRowOrder,
  UpsertGanttRow,
  UpsertGanttTasks,
  UpsertProject,
  UpsertUser,
  DuplicateProject,
  User,
  GetGanttDataJson,
  DownloadProjectZip,
  ExportProjectZip,
  ExportSnapshotZip,
  DeleteTempExport,
  ExportZipResult,
  RestoreProject,
  CreateSnapshot,
  LoadSnapshot,
  GanttDataJson,
  Comment,
  SelectTaskComments,
  UpsertTaskComment,
  DeleteTaskComment,
  SelectComments,
  UpsertComment,
  DeleteComment,
  ListSnapshots,
  SnapshotInfo,
  GetSnapshotDownloadUrl,
  DeleteSnapshot,
  UpdateSnapshot,
  DeleteProjectImages,
} from '@functions/types/shared'
import { VERSION } from '@functions/types/shared'
import { httpsCallable } from 'firebase/functions'

const HEAVY_FUNCTION_TIMEOUT_MS = 300_000

const invokeCallable = async <T>(
  callableName: string,
  name: FunctionName,
  param = {},
  timeout?: number,
) => {
  const callable = httpsCallable<FunctionParam, FunctionResult>(
    functions,
    callableName,
    timeout ? { timeout } : undefined,
  )

  try {
    const result = await callable({ name, param })

    if (result.data.version && result.data.version !== VERSION) {
      window.alert('バージョンが一致しません。画面をリロードしてください')
      // バージョン不一致の場合は後続の処理を行わずにエラーを投げる
      throw new Error('バージョンが一致しません。画面をリロードしてください。')
    }

    if (result.data.status === 'failed') {
      throw new Error(result.data.message)
    }

    return result.data.data as T
  } catch (error: any) {
    console.error(`[FirebaseFunctions] Error calling ${name}:`, {
      code: error.code,
      message: error.message,
      details: error.details,
    })
    throw error
  }
}

const callFunction = <T>(name: FunctionName, param = {}) => {
  return invokeCallable<T>('gantt-functions', name, param)
}

const callHeavyFunction = <T>(name: FunctionName, param = {}) => {
  return invokeCallable<T>('gantt-heavy', name, param, HEAVY_FUNCTION_TIMEOUT_MS)
}

export const selectProjects: SelectProjects = () => {
  return callFunction<Project[]>('selectProjects')
}

export const selectGanttChart: SelectGanttChart = (projectId) => {
  return callFunction<GanttRow[]>('selectGanttChart', projectId)
}

export const selectGanttRows: SelectGanttRows = (params) => {
  return callFunction<GanttRow[]>('selectGanttRows', params)
}

export const upsertGanttTasks: UpsertGanttTasks = (param) => {
  return callFunction<number[]>('upsertGanttTasks', param)
}

export const upsertGanttRow: UpsertGanttRow = (param) => {
  return callFunction<number | number[]>('upsertGanttRow', param)
}

export const deleteProject: DeleteProject = (id) => {
  return callFunction<void>('deleteProject', id)
}

export const deleteGanttRow: DeleteGanttRow = (ids) => {
  return callFunction<void>('deleteGanttRow', ids)
}

export const deleteGanttTask: DeleteGanttTask = (ids) => {
  return callFunction<void>('deleteGanttTask', ids)
}

export const updateGanttRowOrder: UpdateGanttRowOrder = (param) => {
  return callFunction<void>('updateGanttRowOrder', param)
}

export const upsertProject: UpsertProject = (param) => {
  return callFunction<string>('upsertProject', param)
}

export const duplicateProject: DuplicateProject = (param) => {
  return callFunction<string>('duplicateProject', param)
}

export const selectUser: SelectUser = (email) => {
  return callFunction<User | null>('selectUser', email)
}

export const selectProjectUsers: SelectProjectUsers = (projectId) => {
  return callFunction<User[]>('selectProjectUsers', projectId)
}

export const selectCollaborators: SelectCollaborators = () => {
  return callFunction<User[]>('selectCollaborators')
}

export const upsertUser: UpsertUser = (user) => {
  return callFunction<void>('upsertUser', user)
}

export const getGanttDataJson: GetGanttDataJson = (projectId) => {
  return callFunction<GanttDataJson>('getGanttDataJson', projectId)
}

export const downloadProjectZip: DownloadProjectZip = (projectId) => {
  return callHeavyFunction<string>('downloadProjectZip', projectId)
}

export const exportProjectZip: ExportProjectZip = (projectId) => {
  return callHeavyFunction<ExportZipResult>('exportProjectZip', projectId)
}

export const exportSnapshotZip: ExportSnapshotZip = (params) => {
  return callHeavyFunction<ExportZipResult>('exportSnapshotZip', params)
}

export const deleteTempExport: DeleteTempExport = (storagePath) => {
  return callHeavyFunction<void>('deleteTempExport', storagePath)
}

export const restoreProject: RestoreProject = (data) => {
  return callHeavyFunction<string>('restoreProject', data)
}

export const createSnapshot: CreateSnapshot = (params) => {
  return callHeavyFunction<string>('createSnapshot', params)
}

export const loadSnapshot: LoadSnapshot = (params) => {
  return callHeavyFunction<GanttDataJson>('loadSnapshot', params)
}

export const selectTaskComments: SelectTaskComments = (taskId) => {
  return callFunction<Comment[]>('selectTaskComments', taskId)
}

export const upsertTaskComment: UpsertTaskComment = (comment) => {
  return callFunction<number>('upsertTaskComment', comment)
}

export const deleteTaskComment: DeleteTaskComment = (id) => {
  return callFunction<void>('deleteTaskComment', id)
}

export const selectComments: SelectComments = (params) => {
  return callFunction<Comment[]>('selectComments', params)
}

export const upsertComment: UpsertComment = (comment) => {
  return callFunction<number>('upsertComment', comment)
}

export const deleteComment: DeleteComment = (id) => {
  return callFunction<void>('deleteComment', id)
}

export const listSnapshots: ListSnapshots = (projectId) => {
  return callFunction<SnapshotInfo[]>('listSnapshots', projectId)
}

export const getSnapshotDownloadUrl: GetSnapshotDownloadUrl = (params) => {
  return callHeavyFunction<string>('getSnapshotDownloadUrl', params)
}

export const deleteSnapshot: DeleteSnapshot = (params) => {
  return callFunction<void>('deleteSnapshot', params)
}

export const updateSnapshot: UpdateSnapshot = (params) => {
  return callFunction<SnapshotInfo>('updateSnapshot', params)
}

export const deleteProjectImages: DeleteProjectImages = (urls) => {
  return callFunction<void>('deleteProjectImages', urls)
}
