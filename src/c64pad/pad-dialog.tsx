import { useMemo, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { isEmpty } from './drawn'
import { applyImport, planImport } from './import-pad'
import type { Project } from '@/project/project'
import type { PlannedAsset } from './import-pad'
import type { PadAsset, PadProject } from './pad-file'

const KINDS = [
  { kind: 'sprites', title: 'Sprites' },
  { kind: 'charset', title: 'Charsets' },
  { kind: 'map', title: 'Maps' },
] as const

const MODES = {
  hires: 'hires',
  multicolor: 'multicolour',
  ecm: 'extended colour',
  bitmap: 'bitmap tiles',
}

/** What's here already comes first, so an update isn't lost in a long list. */
const ORDER = { changed: 0, same: 1, new: 2 }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function about(asset: PadAsset): string {
  if (asset.kind === 'map')
    return `${asset.width} × ${asset.height}, uses ${asset.charset.name}`
  if (asset.kind === 'charset')
    return `${asset.colours.length} chars, ${MODES[asset.mode]}`
  return [
    plural(asset.sprites.length, 'sprite'),
    ...(asset.animations.length
      ? [plural(asset.animations.length, 'animation')]
      : []),
  ].join(', ')
}

/** The first time everything with something in it, after that what has changed. */
function suggested(assets: Array<PlannedAsset>): Set<string> {
  const allEmpty = assets.every((a) => isEmpty(a.asset))
  const first = assets.every((a) => a.state === 'new')
  return new Set(
    assets
      .filter((a) =>
        first
          ? allEmpty || !isEmpty(a.asset)
          : a.state === 'changed' && !a.edited,
      )
      .map((a) => a.asset.id),
  )
}

/** Choose what to bring in from a C64-Pad project, or bring up to date. */
export function PadDialog({
  pad,
  project,
  starting = false,
  onApply,
  onClose,
}: {
  pad: PadProject
  project: Project
  /** The project is a new one, for this. */
  starting?: boolean
  /** `open`: a file to show, if anything new came in. */
  onApply: (
    change: (p: Project) => Project,
    done: string,
    open: string | undefined,
    /** For a new project: the map to show, if one was picked. */
    show?: string,
  ) => void
  onClose: () => void
}) {
  const plan = useMemo(() => planImport(project, pad), [project, pad])
  const [chosen, setChosen] = useState(() => suggested(plan.assets))
  const first = plan.assets.every((a) => a.state === 'new')
  const picked = plan.assets.filter((a) => chosen.has(a.asset.id))
  const maps = picked.filter((a) => a.asset.kind === 'map')
  const [show, setShow] = useState<string>()
  const shown =
    maps.find((a) => a.asset.id === show) ?? maps.find((a) => !isEmpty(a.asset))
  const added = picked.filter((a) => a.state === 'new')
  const updated = picked.length - added.length

  const set = (assets: Array<PadAsset>, on: boolean) =>
    setChosen((before) => {
      const next = new Set(before)
      for (const a of assets) {
        if (on) next.add(a.id)
        else next.delete(a.id)
        // A map is no use without its chars, unless they're here already.
        if (!on || a.kind !== 'map') continue
        const { charset } = a
        const planned = plan.assets.find((x) => x.asset.id === charset.id)
        if (planned?.state === 'new') next.add(charset.id)
      }
      return next
    })

  const summary = [
    ...(added.length ? [`Add ${added.length}`] : []),
    ...(updated ? [`${added.length ? 'update' : 'Update'} ${updated}`] : []),
  ].join(', ')

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {starting ? 'New project from' : first ? 'Add from' : 'Update from'}{' '}
            “{pad.name}”
          </DialogTitle>
          <DialogDescription>
            {starting
              ? 'Choose what to use. Each one becomes a source file with labels for its data, and main.asm shows some of them. To update them after changing them in C64-Pad, open the project and add this C64-Pad file to it.'
              : first
                ? 'Each one becomes a source file to import, with labels for its data, sizes and colours. Add this C64-Pad file again after changing it to update them.'
                : plan.assets.some((a) => a.state === 'changed')
                  ? 'Your code and the labels it uses stay as they are.'
                  : 'What you have from it is up to date. You can add more.'}{' '}
            They go in <span className="font-mono">{plan.folder}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-2 min-h-0 flex-1 overflow-auto px-2">
          {KINDS.map(({ kind, title }) => {
            const group = plan.assets
              .filter((a) => a.asset.kind === kind)
              .sort((a, b) => ORDER[a.state] - ORDER[b.state])
            if (!group.length) return null
            const all = group.every((a) => chosen.has(a.asset.id))
            return (
              <div key={kind} role="group" aria-label={title} className="mb-4">
                <div className="flex items-center justify-between border-b border-rule-soft pb-1">
                  <h3 className="text-sm font-medium">{title}</h3>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={`${all ? 'Clear' : 'Choose all'}: ${title}`}
                    onClick={() =>
                      set(
                        group.map((a) => a.asset),
                        !all,
                      )
                    }
                  >
                    {all ? 'Clear' : 'Choose all'}
                  </Button>
                </div>
                {group.map(({ asset, label, state, edited }) => (
                  <label
                    key={asset.id}
                    className="flex items-center gap-3 rounded px-1 py-1.5 text-sm hover:bg-muted"
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={chosen.has(asset.id)}
                      onChange={(e) => set([asset], e.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{asset.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {about(asset)}
                        {isEmpty(asset) && ' · empty'}
                      </span>
                    </span>
                    <span className="max-w-[45%] shrink-0 text-right text-xs">
                      <span className="block truncate font-mono">{label}</span>
                      {state !== 'new' && (
                        <span className="block text-muted-foreground">
                          {edited
                            ? 'Edited here: updating undoes that'
                            : state === 'same'
                              ? 'Up to date'
                              : 'Changed'}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            )
          })}
          {plan.gone.length > 0 && (
            <p className="text-sm text-muted-foreground">
              No longer in C64-Pad, but kept here:{' '}
              <span className="font-mono">{plan.gone.join(', ')}</span>
            </p>
          )}
        </div>
        {starting && maps.length > 1 && (
          <label className="flex items-center gap-3 text-sm">
            Map to show when you press Run
            <select
              className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-paper px-2"
              value={shown?.asset.id ?? maps[0].asset.id}
              onChange={(e) => setShow(e.target.value)}
            >
              {maps.map(({ asset }) => (
                <option key={asset.id} value={asset.id}>
                  {asset.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!picked.length}
            onClick={() =>
              onApply(
                (p) => applyImport(p, planImport(p, pad), chosen),
                [
                  ...(added.length ? [`Added ${added.length}`] : []),
                  ...(updated
                    ? [`${added.length ? 'updated' : 'Updated'} ${updated}`]
                    : []),
                ].join(', ') + ` from ${pad.name}`,
                added.at(0)?.files[0].path,
                shown?.asset.id,
              )
            }
          >
            {starting
              ? 'Create project'
              : summary || (first ? 'Add' : 'Update')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
