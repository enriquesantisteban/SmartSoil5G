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
  if (path.startsWith('/admin') && session.user.role !== 'admin') {
    return NextResponse.redirect(new URL('/', request.url))
  }
  return NextResponse.next()
})

export const config = {
  matcher: ['/((?!login$|api/|_next/static|_next/image|favicon.ico|icon.png|logo.png|logo_pdf.png|logo-dark.png|logo-light.png|logo-mark.png|manifest.webmanifest).*)'],
}
