import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/worksheet/field'
import { TargetPicker } from './target-picker'
import { currentTarget, programsFor } from './targets'
import type { Project } from '@/project/project'
import type { TargetId } from './sources'

/** Change what a project makes. */
export function TargetDialog({
  project,
  onApply,
  onClose,
}: {
  project: Project
  onApply: (id: TargetId, program: string) => void
  onClose: () => void
}) {
  const now = useMemo(() => currentTarget(project), [project])
  const programs = useMemo(() => programsFor(project), [project])
  const [id, setId] = useState(now.id)
  const [program, setProgram] = useState(programs.at(0))
  const same = id === now.id && program === now.program
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!id || program === undefined) return
            onClose()
            if (!same) onApply(id, program)
          }}
        >
          <DialogHeader>
            <DialogTitle>What should this project make?</DialogTitle>
            <DialogDescription>
              {now.id
                ? 'Your program stays as it is. For all but the first, two files are added to put it there, and you can change them.'
                : `This project has a build list of its own, ${project.main}. Choosing something here makes a new one: yours stays in the project, and is used again once it’s made the main file.`}
            </DialogDescription>
          </DialogHeader>
          <TargetPicker value={id} onChange={setId} />
          {programs.length > 1 && (
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Program to start</span>
              <select
                className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-paper px-2 font-mono"
                value={program}
                onChange={(e) => setProgram(e.target.value)}
              >
                {programs.map((path) => (
                  <option key={path}>{path}</option>
                ))}
              </select>
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!id || program === undefined}>
              Use this
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Name a new project, and choose what it makes. */
export function NewProjectDialog({
  onCreate,
  onClose,
}: {
  onCreate: (name: string, id: TargetId) => void
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [id, setId] = useState<TargetId>('prg')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            onClose()
            onCreate(name.trim(), id)
          }}
        >
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
          </DialogHeader>
          <Field label="Project name">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </Field>
          <TargetPicker value={id} onChange={setId} />
          <DialogFooter>
            <DialogDescription className="flex-1 self-center text-xs">
              You can change the target later.
            </DialogDescription>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
