// The amber warning triangle (the same mark the tour screens use) for a trip with something missing. Hovering it, or reading it with a
// screen reader, spells out exactly what. Renders nothing when nothing is missing.
import { IconAlertTriangle, IconAlertTriangleFilled } from '@tabler/icons-react'

export default function MissingWarning({ labels }) {
  if (!labels.length) return null
  return (
    <span data-missing-warning="" role="img" aria-label={labels.join(', ')} title={labels.join('\n')} style={{ position: 'relative', display: 'inline-flex', width: 16, height: 16, flexShrink: 0 }}>
      <IconAlertTriangleFilled size={16} color="#FFD60A" aria-hidden="true" />
      <IconAlertTriangle size={16} color="#111111" aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0 }} />
    </span>
  )
}
