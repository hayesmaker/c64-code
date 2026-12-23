import { openDB } from 'idb'
import { checkProject } from '@/project/project'
import type { DBSchema, IDBPDatabase } from 'idb'
import type { Project } from '@/project/project'

/** What the My Projects page needs. */
export interface ProjectSummary {
  id: string
  name: string
  main: string
  updatedAt: string
  fileCount: number
}

export interface ProjectRepository {
  list: () => Promise<Array<ProjectSummary>>
  get: (id: string) => Promise<Project | undefined>
  save: (project: Project) => Promise<void>
  delete: (id: string) => Promise<void>
}

interface C64CodeDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { updatedAt: string } }
}

export const DB_NAME = 'c64-code'
const DB_VERSION = 1

export function summarize(p: Project): ProjectSummary {
  return {
    id: p.id,
    name: p.name,
    main: p.main,
    updatedAt: p.updatedAt,
    fileCount: p.files.length,
  }
}

/** Projects stored in IndexedDB (structured clone keeps Uint8Arrays as-is). */
export function createIndexedDbRepository(name = DB_NAME): ProjectRepository {
  let db: Promise<IDBPDatabase<C64CodeDB>> | undefined
  const open = () =>
    (db ??= openDB<C64CodeDB>(name, DB_VERSION, {
      upgrade(database) {
        const store = database.createObjectStore('projects', { keyPath: 'id' })
        store.createIndex('updatedAt', 'updatedAt')
      },
    }))

  return {
    async list() {
      const all = await (await open()).getAll('projects')
      return all
        .map((p) => summarize(p))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async get(id) {
      const raw = await (await open()).get('projects', id)
      return raw && checkProject(raw)
    },
    async save(project) {
      await (await open()).put('projects', project)
    },
    async delete(id) {
      await (await open()).delete('projects', id)
    },
  }
}

/** The app-wide repository. */
export const projectRepository: ProjectRepository = createIndexedDbRepository()
