import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/authz'
import { fetchDenodlProbeCatalog } from '@/lib/denodl'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  const access = await requireUser()
  if (access.denied) return access.denied

  try {
    const probes = await fetchDenodlProbeCatalog()
    const visible = access.session!.user.role === 'admin' ? probes : probes.filter((probe) => access.session!.user.permissions[probe.farm])
    return NextResponse.json(visible, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'No se pudo cargar la lista de sondas desde DENODL.' }, { status: 502 })
  }
}
