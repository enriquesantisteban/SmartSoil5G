import { NextResponse } from 'next/server'
import { auth } from '@/auth'

export default auth((request) => {
  const path = request.nextUrl.pathname
  const session = request.auth

  if (path === '/login') {
    if (!session) return NextResponse.next()
    return NextResponse.redirect(new URL(session.user.role === 'unauthorized' ? '/sin-permisos' : '/', request.url))
  }

  if (path === '/sin-permisos') {
    if (!session) return NextResponse.redirect(new URL('/login', request.url))
    if (session.user.role !== 'unauthorized') return NextResponse.redirect(new URL('/', request.url))
    return NextResponse.next()
  }

  if (!session) return NextResponse.redirect(new URL('/login', request.url))
  if (session.user.role === 'unauthorized') return NextResponse.redirect(new URL('/sin-permisos', request.url))
  return NextResponse.next()
})

export const config = {
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico|icon.png|logo.png|logo_pdf.png|manifest.webmanifest).*)'],
}
