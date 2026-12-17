import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/authz'
import { listUsers, saveUser } from '@/lib/users'

export const dynamic = 'force-dynamic'
export async function GET() {
  const denied = await requireAdmin(); if (denied) return denied
  try { return NextResponse.json(await listUsers(), { headers: { 'Cache-Control': 'no-store' } }) }
  catch { return NextResponse.json({ error: 'No se pudo consultar la base de usuarios.' }, { status: 503 }) }
}
export async function POST(request: Request) {
  const denied = await requireAdmin(); if (denied) return denied
  try {
    const body = await request.json()
    if (!Array.isArray(body.farms) || body.farms.some((farm: {farm?:unknown;permission?:unknown}) => typeof farm.farm !== 'string')) return NextResponse.json({ error: 'Lista de fincas no válida.' }, { status: 400 })
    await saveUser({ id: typeof body.id === 'string' ? body.id : undefined, email: String(body.email ?? ''), name: String(body.name ?? ''), password: typeof body.password === 'string' ? body.password : undefined, farms: body.farms })
    return NextResponse.json({ ok: true })
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'No se pudo guardar.' }, { status: 400 }) }
}
