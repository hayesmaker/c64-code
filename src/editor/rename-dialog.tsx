import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/worksheet/field'
import { badName } from './rename'
import type { Renaming } from './rename'

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`

/** Asks for a name's new name, and stays open until it works. */
export function RenameDialog({
  renaming,
  onRename,
  onClose,
}: {
  renaming: Renaming
  /** Try it; says what's wrong if it can't be done. */
  onRename: (to: string, unbuilt: boolean) => Promise<string | undefined>
  onClose: () => void
}) {
  const { name, places, unbuilt, onlyOne, elsewhere } = renaming
  const [value, setValue] = useState(name)
  const [also, setAlso] = useState(onlyOne)
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  /** The code, to go back to. */
  const [from] = useState(() => document.activeElement)

  const submit = async () => {
    const to = value.trim()
    if (to === name) return onClose()
    const bad = badName(to)
    setProblem(bad)
    if (bad) return
    setBusy(true)
    const wrong = await onRename(to, also && unbuilt.length > 0)
    setBusy(false)
    if (wrong) setProblem(wrong)
    else onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (from instanceof HTMLElement) from.focus()
        }}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename {name}</DialogTitle>
            <DialogDescription>
              {count(places.length, 'place')} in{' '}
              {count(new Set(places.map((p) => p.file)).size, 'file')}
            </DialogDescription>
          </DialogHeader>
          <Field label="New name">
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onFocus={(e) => e.target.select()}
              spellCheck={false}
              autoCapitalize="off"
              autoFocus
            />
          </Field>
          {unbuilt.length > 0 && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={also}
                onChange={(e) => setAlso(e.target.checked)}
              />
              <span>
                Also {count(unbuilt.length, 'place')} in code that isn’t being
                assembled, such as an #if
                <span className="block font-mono text-xs text-muted-foreground">
                  {unbuilt
                    .slice(0, 3)
                    .map((p) => `${p.file}:${p.line}`)
                    .join(', ')}
                  {unbuilt.length > 3 && '…'}
                </span>
              </span>
            </label>
          )}
          {elsewhere.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Not changed, as this program doesn’t use them:{' '}
              {elsewhere.slice(0, 3).join(', ')}
              {elsewhere.length > 3 && ` and ${elsewhere.length - 3} more`}
            </p>
          )}
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !value.trim()}>
              {busy ? 'Checking…' : 'Rename'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
