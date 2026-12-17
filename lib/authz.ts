import { NextResponse } from 'next/server'
import { auth } from '@/auth'

export async function requireAdmin() {
  const session = await auth()
  if (!session) {
    return NextResponse.json({ error: 'Necesitas iniciar sesión.' }, { status: 401 })
  }
  if (session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Sin permisos de administrador.' }, { status: 403 })
  }
  return null
}
