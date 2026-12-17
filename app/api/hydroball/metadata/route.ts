import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/authz'
import { fetchDenodlProbeCatalog, fetchDenodlSoilMetadata } from '@/lib/denodl'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  const denied = await requireAdmin()
  if (denied) return denied

  const probeId = new URL(request.url).searchParams.get('probeId')?.trim()
  const probes = await fetchDenodlProbeCatalog().catch(() => [])
  const probe = probes.find((item) => item.id === probeId)
  if (!probeId || !/^\d+$/.test(probeId) || !probe) {
    return NextResponse.json({ error: 'La sonda solicitada no está configurada.' }, { status: 400 })
  }

  const metadata = await fetchDenodlSoilMetadata(probeId, probe?.altId ?? undefined)
  return NextResponse.json(metadata, { headers: { 'Cache-Control': 'no-store' } })
}
