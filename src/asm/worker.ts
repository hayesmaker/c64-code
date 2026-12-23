import { buildProject } from './build'
import type { BuildRequest, BuildResult } from './build'

export interface WorkerReply {
  id: number
  result?: BuildResult
  error?: string
}

self.onmessage = (e: MessageEvent<{ id: number; request: BuildRequest }>) => {
  const { id, request } = e.data
  let reply: WorkerReply
  try {
    reply = { id, result: buildProject(request) }
  } catch (error) {
    reply = {
      id,
      error: error instanceof Error ? error.message : String(error),
    }
  }
  self.postMessage(reply)
}
