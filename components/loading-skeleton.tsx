export function LoadingSkeleton({ label = 'Cargando datos', cards = 4, chart = false }: { label?: string; cards?: number; chart?: boolean }) {
  return <div className="loading-skeleton" role="status" aria-label={label} aria-busy="true">
    <span className="sr-only">{label}…</span>
    <div className="skeleton-heading" aria-hidden="true"><i/><i/></div>
    <div className="skeleton-grid" aria-hidden="true">
      {Array.from({ length: cards }, (_, index) => <div className="skeleton-card" key={index}><i/><i/><i/></div>)}
    </div>
    {chart && <div className="skeleton-chart" aria-hidden="true"><i/><i/><i/><i/><i/></div>}
  </div>
}
