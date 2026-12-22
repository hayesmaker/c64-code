import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface WorksheetLayoutProps {
  /** Centred sheet title, e.g. "My Projects". */
  title: string
  /** Left of the header: usually a Breadcrumbs element. */
  breadcrumbs?: ReactNode
  /** Right of the header: page actions (Export, Run…). */
  actions?: ReactNode
  /** Edge tabs shown down the right side of the sheet. */
  tabs?: ReactNode
  /** Fill exactly one screen (editors); the body must handle its own overflow. */
  fitScreen?: boolean
  className?: string
  children: ReactNode
}

/**
 * A page drawn as a paper worksheet on a desk: bordered sheet, header with the
 * title between double rules, optional edge tabs on the right.
 */
export function WorksheetLayout({
  title,
  breadcrumbs,
  actions,
  tabs,
  fitScreen = false,
  className,
  children,
}: WorksheetLayoutProps) {
  return (
    <div
      className={cn(
        'flex bg-desk pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
        fitScreen ? 'h-dvh overflow-clip' : 'min-h-dvh',
      )}
    >
      <div
        className={cn(
          'my-3 ml-3 flex min-w-0 flex-1 compact:my-1.5 compact:ml-1.5 min-h-0 flex-col overflow-clip rounded-[10px] border border-rule bg-paper',
          !tabs && 'mr-3 compact:mr-1.5',
        )}
      >
        <header className="grid h-14 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-4 border-b border-rule-soft px-5 compact:h-11 compact:grid-cols-[minmax(0,1fr)_max-content] compact:gap-2 compact:px-2.5">
          <div className="flex min-w-0 items-center gap-4">
            <div className="min-w-0 shrink">{breadcrumbs}</div>
            <DoubleRule />
          </div>
          {/* Small screens: the breadcrumbs and edge tabs already say where you are. */}
          <h1 className="text-2xl font-light tracking-[0.01em] whitespace-nowrap compact:sr-only">
            {title}
          </h1>
          <div className="flex min-w-0 items-center gap-4">
            <DoubleRule />
            <div className="flex shrink-0 items-center gap-2 compact:gap-1">
              {actions}
            </div>
          </div>
        </header>
        <div className={cn('min-h-0 flex-1', className)}>{children}</div>
      </div>
      {tabs}
    </div>
  )
}

function DoubleRule() {
  return (
    <div
      aria-hidden="true"
      className="h-[3px] min-w-6 flex-1 border-y border-rule compact:hidden"
    />
  )
}
