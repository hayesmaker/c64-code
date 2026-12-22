import type { Incoming } from '@/project/archive'

/** Files from a picker, with their place in the folder if one was picked. */
export function readFiles(files: Array<File>): Promise<Array<Incoming>> {
  return Promise.all(
    files.map(async (f) => ({
      path: f.webkitRelativePath || f.name,
      bytes: new Uint8Array(await f.arrayBuffer()),
    })),
  )
}
