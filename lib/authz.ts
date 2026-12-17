import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { fetchDenodlProbeCatalog } from '@/lib/denodl'

export async function requireUser() {
  const session = await auth()
  if (!session) return { denied: NextResponse.json({ error: 'Necesitas iniciar sesión.' }, { status: 401 }), session: null }
  if (session.user.role === 'unauthorized' || (!session.user.farms.length && session.user.role !== 'admin')) return { denied: NextResponse.json({ error: 'No tienes permisos asignados. Contacta con el administrador de SmartSoil 5G.' }, { status: 403 }), session }
  return { denied: null, session }
}
export async function requireAdmin() {
  const result = await requireUser()
  if (result.denied) return result.denied
  if (result.session?.user.role !== 'admin') return NextResponse.json({ error: 'Sin permisos de administrador.' }, { status: 403 })
  return null
}
export async function authorizeProbe(probeId: string, write = false) {
  const result = await requireUser()
  if (result.denied) return { denied: result.denied, probe: null }
  const probes = await fetchDenodlProbeCatalog().catch(() => [])
  const probe = probes.find((item) => item.id === probeId)
  if (!probe) return { denied: NextResponse.json({ error: 'La sonda solicitada no está configurada.' }, { status: 404 }), probe: null }
  const user = result.session!.user
  if (user.role !== 'admin') {
    const permission = user.permissions[probe.farm]
    if (!permission) return { denied: NextResponse.json({ error: 'No tienes acceso a esta finca.' }, { status: 403 }), probe: null }
    if (write && permission === 'read') return { denied: NextResponse.json({ error: 'Tu permiso es solo de lectura.' }, { status: 403 }), probe: null }
  }
  return { denied: null, probe }
}
