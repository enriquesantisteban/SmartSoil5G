import { SmartSoilDashboard } from '@/components/smartsoil-dashboard'
import { fetchDenodlProbeCatalog } from '@/lib/denodl'
import type { HydroBallProbe } from '@/lib/smartsoil-data'
import { auth } from '@/auth'
import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user.role !== 'admin') redirect('/sin-permisos')

  let probes: HydroBallProbe[] = []
  try {
    probes = await fetchDenodlProbeCatalog()
  } catch {
    return <main className="empty-state">No se pudo cargar la lista de sondas desde DENODL. Comprueba la conexión y las credenciales de la API.</main>
  }
  if (!probes.length) return <main className="empty-state">DENODL no devuelve sondas para esta cuenta.</main>

  const configuredProbeId = process.env.DENODL_DEVICE_ID?.trim()
  const initialProbeId = probes.some((probe) => probe.id === configuredProbeId) ? configuredProbeId! : probes[0]!.id

  return <SmartSoilDashboard initialProbeId={initialProbeId} probes={probes} account={session.user} />
}
