import { redirect } from 'next/navigation'
import { auth, signOut } from '@/auth'

export const dynamic = 'force-dynamic'

export default async function NoAdminAccessPage() {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user.role === 'admin') redirect('/')

  return (
    <main className="auth-screen">
      <section className="auth-card">
        <p className="auth-kicker">SMARTSOIL 5G</p>
        <h1>Sin permisos de administrador</h1>
        <p className="auth-description">La cuenta {session.user.email ?? 'de Google'} ha iniciado sesión, pero no está autorizada para acceder al panel.</p>
        <form action={async () => { 'use server'; await signOut({ redirectTo: '/login' }) }}>
          <button className="auth-secondary-button" type="submit">Cerrar sesión</button>
        </form>
      </section>
    </main>
  )
}
