import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/authz'
import { fetchDenodlProbeCatalog } from '@/lib/denodl'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied

  try {
    const probes = await fetchDenodlProbeCatalog()
    return NextResponse.json(probes, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'No se pudo cargar la lista de sondas desde DENODL.' }, { status: 502 })
  }
}
