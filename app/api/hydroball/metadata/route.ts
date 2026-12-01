import { NextResponse } from 'next/server'
import { fetchDenodlSoilMetadata } from '@/lib/denodl'
import { hydroBallProbes } from '@/lib/smartsoil-data'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  const probeId = new URL(request.url).searchParams.get('probeId')?.trim()
  const configuredProbeId = process.env.DENODL_DEVICE_ID?.trim()
  const allowedProbeIds = new Set([
    ...hydroBallProbes.map((probe) => probe.id),
    ...(configuredProbeId ? [configuredProbeId] : []),
  ])
  if (!probeId || !/^\d+$/.test(probeId) || !allowedProbeIds.has(probeId)) {
    return NextResponse.json({ error: 'La sonda solicitada no está configurada.' }, { status: 400 })
  }

  const probe = hydroBallProbes.find((item) => item.id === probeId)
  const metadata = await fetchDenodlSoilMetadata(probeId, probe?.altId ?? undefined)
  return NextResponse.json(metadata, { headers: { 'Cache-Control': 'no-store' } })
}
