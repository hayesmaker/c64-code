import { CassetteTape, Cpu, FileCode2, HardDrive, Save } from 'lucide-react'
import { cn } from '@/lib/utils'
import { TARGETS, isCartridgeTarget, targetOf } from './targets'
import type { LucideIcon } from 'lucide-react'
import type { TargetId } from './sources'

const CARTRIDGES = TARGETS.filter((t) => isCartridgeTarget(t.id))
const CHOICES: Array<{ id: TargetId; name: string; icon: LucideIcon }> = [
  { id: 'prg', name: 'Program', icon: FileCode2 },
  { id: CARTRIDGES[0].id, name: 'Cartridge', icon: Cpu },
  { id: 'd64', name: 'Disk', icon: Save },
  { id: 'd81', name: 'Big disk', icon: HardDrive },
  { id: 'tap', name: 'Tape', icon: CassetteTape },
]

/** What to make: five kinds, and which cartridge if it's one. */
export function TargetPicker({
  value,
  onChange,
}: {
  value: TargetId | undefined
  onChange: (id: TargetId) => void
}) {
  const cartridge = value !== undefined && isCartridgeTarget(value)
  const target = value && targetOf(value)
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-[3px] text-xs text-muted-foreground">
        Build target
      </legend>
      <div className="grid grid-cols-5 gap-2 max-sm:grid-cols-3">
        {CHOICES.map(({ id, name, icon: Icon }) => {
          const chosen = id === value || (cartridge && id === CARTRIDGES[0].id)
          return (
            <label
              key={id}
              className={cn(
                'flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-rule bg-paper px-1 py-2.5 text-center hover:border-primary has-focus-visible:ring-2 has-focus-visible:ring-ring',
                chosen && 'border-primary bg-accent text-accent-foreground',
              )}
            >
              <input
                type="radio"
                name="target"
                className="sr-only"
                checked={chosen}
                onChange={() => onChange(id)}
              />
              <Icon aria-hidden="true" className="size-5" />
              <span className="font-medium">{name}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {targetOf(id).extension}
              </span>
            </label>
          )
        })}
      </div>
      {cartridge && (
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Kind of cartridge</span>
          <select
            className="h-8 flex-1 rounded-lg border border-input bg-paper px-2"
            value={value}
            onChange={(e) => onChange(e.target.value as TargetId)}
          >
            {CARTRIDGES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="min-h-10 text-sm text-muted-foreground">
        {target?.about ?? 'Choose one to have it set up for you.'}
      </p>
    </fieldset>
  )
}
