import { Link } from 'react-router'
import { Empty } from '../components/ui.tsx'

export function NotFound() {
  return (
    <Empty title="Nothing here">
      <Link to="/" className="text-accent hover:underline">
        Back to projects
      </Link>
    </Empty>
  )
}
