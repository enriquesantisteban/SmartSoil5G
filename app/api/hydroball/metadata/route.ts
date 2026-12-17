import { NextResponse } from 'next/server'
import { authorizeProbe } from '@/lib/authz'
import { fetchDenodlSoilMetadata } from '@/lib/denodl'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  const probeId = new URL(request.url).searchParams.get('probeId')?.trim()
  if (!probeId || !/^\d+$/.test(probeId)) {
    return NextResponse.json({ error: 'La sonda solicitada no está configurada.' }, { status: 400 })
  }
  const access = await authorizeProbe(probeId)
  if (access.denied) return access.denied
  const metadata = await fetchDenodlSoilMetadata(probeId, access.probe!.altId ?? undefined)
  return NextResponse.json(metadata, { headers: { 'Cache-Control': 'no-store' } })
}
