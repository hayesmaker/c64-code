import {
  ClientOnly,
  Link,
  createFileRoute,
  notFound,
} from '@tanstack/react-router'
import { ProjectNotFoundError, openSession } from '@/storage/sessions'
import { WorksheetLayout } from '@/components/worksheet/worksheet-layout'
import { Breadcrumbs } from '@/components/worksheet/breadcrumbs'
import { Workbench } from '@/editor/workbench'

export const Route = createFileRoute('/projects/$projectId')({
  loader: async ({ params }) => {
    try {
      // Opens (or reuses) the session; the page reads it via useCurrentProject.
      await openSession(params.projectId)
    } catch (e) {
      if (e instanceof ProjectNotFoundError) throw notFound()
      throw e
    }
  },
  component: ProjectPage,
  notFoundComponent: ProjectMissing,
})

function ProjectPage() {
  const { projectId } = Route.useParams()
  return (
    <ClientOnly>
      <Workbench key={projectId} />
    </ClientOnly>
  )
}

function ProjectMissing() {
  return (
    <WorksheetLayout
      title="Not found"
      breadcrumbs={<Breadcrumbs items={[]} />}
      className="p-6"
    >
      <p>This project doesn’t exist on this device.</p>
      <Link to="/" className="mt-4 inline-block text-primary underline">
        Back to My Projects
      </Link>
    </WorksheetLayout>
  )
}
