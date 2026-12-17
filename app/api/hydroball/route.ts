import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/authz'
import { fetchDenodlProbeCatalog, fetchDenodlSnapshot } from '@/lib/denodl'

export const dynamic = 'force-dynamic'
export const revalidate = 0

function parseDate(value: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export async function GET(request: Request) {
  const denied = await requireAdmin()
  if (denied) return denied

  const parameters = new URL(request.url).searchParams
  const requestedFrom = parameters.get('datetimeFrom')
  const requestedTo = parameters.get('datetimeTo')
  const requestedProbeId = parameters.get('probeId')?.trim()
  const configuredProbeId = process.env.DENODL_DEVICE_ID?.trim()
  const probes = await fetchDenodlProbeCatalog().catch(() => [])
  const probeId = requestedProbeId || configuredProbeId || probes[0]?.id
  const allowedProbeIds = new Set([
    ...probes.map((probe) => probe.id),
  ])
  const now = new Date()
  const datetimeTo = requestedTo ? parseDate(requestedTo) : now.toISOString()
  const datetimeFrom = requestedFrom ? parseDate(requestedFrom) : new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()

  if (!datetimeFrom || !datetimeTo || new Date(datetimeFrom) >= new Date(datetimeTo)) {
    return NextResponse.json({ error: 'datetimeFrom y datetimeTo deben ser fechas válidas y datetimeFrom debe ser anterior a datetimeTo.' }, { status: 400 })
  }
  if (!probeId || !/^\d+$/.test(probeId) || !allowedProbeIds.has(probeId)) {
    return NextResponse.json({ error: 'La sonda solicitada no está configurada.' }, { status: 400 })
  }

  try {
    const snapshot = await fetchDenodlSnapshot(datetimeFrom, datetimeTo, probeId)
    if (snapshot.source !== 'denodl') return NextResponse.json({ error: 'DENODL no devolvió datos reales para esta sonda.' }, { status: 502 })
    return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'No se pudieron cargar las lecturas desde DENODL.' }, { status: 502 })
  }
}
