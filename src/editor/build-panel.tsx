import { CircleX, TriangleAlert } from 'lucide-react'
import { isCartridge } from '@/asm/build'
import { imageKind } from '@/targets/images'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { BuildResult } from '@/asm/build'
import type { Diagnostic } from '@/asm/types'
import type { Place } from './code-index'

export type BuildTab = 'problems' | 'output' | 'memory' | 'uses'

/** Where a name is used, to list. */
export interface Uses {
  name: string
  places: Array<Place & { text: string }>
}

const hex = (n: number) => `$${n.toString(16).padStart(4, '0')}`

/** Under the code: what the last build had to say. */
export function BuildPanel({
  result,
  error,
  uses,
  tab,
  onTab,
  onJump,
  foldersFor,
  onAddFolder,
}: {
  result: BuildResult | null
  error: string | null
  uses: Uses | null
  tab: BuildTab
  onTab: (tab: BuildTab) => void
  onJump: (to: Place) => void
  /** Where in the project a file that can't be found is. */
  foldersFor: (problem: Diagnostic) => Array<string>
  /** Look in this folder too. */
  onAddFolder: (folder: string) => void
}) {
  const problems = result?.diagnostics ?? []
  const count = problems.length + (error ? 1 : 0)
  const tabs: Array<{ id: BuildTab; label: string }> = [
    { id: 'problems', label: count ? `Problems (${count})` : 'Problems' },
    { id: 'output', label: 'Output' },
    { id: 'memory', label: 'Memory' },
    ...(uses ? [{ id: 'uses' as const, label: `Uses of ${uses.name}` }] : []),
  ]
  return (
    <section
      aria-label="Build"
      className="flex h-full min-h-0 flex-col border-t border-rule"
    >
      <div
        role="tablist"
        className="flex h-9 shrink-0 items-stretch gap-1 border-b border-rule-soft px-2"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={cn(
              'border-b-2 border-transparent px-2 text-sm text-muted-foreground hover:text-foreground',
              tab === t.id && 'border-primary text-foreground',
            )}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
        <span
          role="status"
          className="ml-auto self-center text-xs text-muted-foreground"
        >
          {summary(result, error)}
        </span>
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-auto text-sm">
        {tab === 'problems' && (
          <ul className="py-1">
            {error && (
              <li className="flex gap-2 px-3 py-1 text-destructive">
                <CircleX aria-hidden="true" className="mt-0.5 size-4" />
                {error}
              </li>
            )}
            {problems.map((d, i) => {
              const Icon = d.severity === 'error' ? CircleX : TriangleAlert
              return (
                <li key={i}>
                  {d.program && !problems[i - 1]?.program && (
                    <h3 className="px-3 pt-2 pb-1 text-xs text-muted-foreground">
                      In other programs of this project (the main one runs
                      without them)
                    </h3>
                  )}
                  <button
                    type="button"
                    className="flex w-full gap-2 px-3 py-1 text-left hover:bg-muted"
                    onClick={() => onJump(d)}
                  >
                    <Icon
                      aria-label={d.severity}
                      className={cn(
                        'mt-0.5 size-4 shrink-0',
                        d.severity === 'error'
                          ? 'text-destructive'
                          : 'text-warn-foreground',
                      )}
                    />
                    <span className="flex-1">{d.message}</span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">
                      {d.program && d.program !== d.file && `${d.program}, in `}
                      {d.file}:{d.line}
                    </span>
                  </button>
                  {d.missing && (
                    <FoundIn folders={foldersFor(d)} onAdd={onAddFolder} />
                  )}
                </li>
              )
            })}
            {!count && (
              <li className="px-3 py-1 text-muted-foreground">No problems.</li>
            )}
          </ul>
        )}
        {tab === 'output' && (
          <pre className="px-3 py-2 font-mono text-xs whitespace-pre-wrap">
            {result?.output.length
              ? result.output.join('\n')
              : 'Nothing printed. Use .print to write here.'}
          </pre>
        )}
        {tab === 'uses' && uses && (
          <ul className="py-1">
            {uses.places.map((p, i) => (
              <li key={i}>
                <button
                  type="button"
                  className="flex w-full gap-4 px-3 py-1 text-left font-mono text-xs hover:bg-muted"
                  onClick={() => onJump(p)}
                >
                  <span className="flex-1 truncate">{p.text.trim()}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {i === 0 && 'defined at '}
                    {p.file}:{p.line}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {tab === 'memory' && (
          <table className="w-full font-mono text-xs">
            <tbody>
              {[...(result?.blocks ?? [])]
                .sort((a, b) => a.start - b.start)
                .map((b, i) => (
                  <tr key={i} className="border-b border-rule-soft">
                    <td className="py-1 pl-3 whitespace-nowrap">
                      {hex(b.start)}–{hex(b.start + b.bytes.length - 1)}
                    </td>
                    <td className="px-4 text-right whitespace-nowrap">
                      {b.bytes.length} bytes
                    </td>
                    <td className="w-full pr-3">
                      {b.name}
                      <span className="text-muted-foreground">
                        {b.segment !== 'Default' && ` · ${b.segment}`}
                        {b.virtual && ' · virtual, not saved'}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}

/** Offers the folders that have a missing file. */
function FoundIn({
  folders,
  onAdd,
}: {
  folders: Array<string>
  onAdd: (folder: string) => void
}) {
  if (!folders.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2 pr-3 pb-1.5 pl-9 text-xs text-muted-foreground">
      It’s elsewhere in the project:
      {folders.slice(0, 3).map((folder) => (
        <Button
          key={folder}
          variant="outline"
          size="xs"
          title={`Add -libdir ${folder} to the build options`}
          onClick={() => onAdd(folder)}
        >
          Look in {folder}
        </Button>
      ))}
    </div>
  )
}

function summary(result: BuildResult | null, error: string | null): string {
  if (error) return 'Not assembled'
  if (!result) return 'Assembling…'
  if (!result.ok) return 'Not assembled'
  const { program, others } = result
  const count = others?.programs.length ?? 0
  const also = count
    ? `, and checked ${count} other program${count === 1 ? '' : 's'}`
    : ''
  if (program && (isCartridge(program.bytes) || imageKind(program.bytes)))
    return `Assembled ${program.name}, ${Math.round(program.bytes.length / 1024)}K, in ${Math.max(1, Math.round(result.ms))} ms${also}`
  const size = program ? program.bytes.length - 2 : 0
  return `Assembled ${size.toLocaleString()} bytes in ${Math.max(1, Math.round(result.ms))} ms${also}`
}
