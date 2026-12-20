import type { Session } from '@/lib/opencode/model'
import { normalizePath } from '@/lib/pathNormalization'
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore'
import { getAllSyncSessions, getSyncSessionDirectory } from './sync-refs'

export const resolveDirectoryKey = (session: Session & { project?: { worktree?: string | null } | null }): string | null =>
  normalizePath(session.directory ?? null) ?? normalizePath(session.project?.worktree ?? null)

export const getAuthoritativeSessionDirectory = (sessionId: string): string | null => {
  const target = getAllSyncSessions().find((session) => session.id === sessionId)
  const recordDirectory = target ? resolveDirectoryKey(target) : null
  if (recordDirectory) return normalizePath(recordDirectory)
  const globalSession = useGlobalSessionsStore.getState().entityById.get(sessionId)
  const globalDirectory = normalizePath(globalSession?.directory)
  if (globalDirectory) return globalDirectory
  const owningDirectory = getSyncSessionDirectory(sessionId)
  return owningDirectory ? normalizePath(owningDirectory) : null
}
