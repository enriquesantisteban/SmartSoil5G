import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { GoogleSignInButton } from '@/components/google-sign-in-button'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const session = await auth()
  if (session) redirect(session.user.role === 'admin' ? '/' : '/sin-permisos')

  return (
    <main className="auth-screen">
      <section className="auth-card">
        <img src="/logo_pdf.png" alt="SmartSoil 5G" className="auth-logo" />
        <p className="auth-kicker">ACCESO SEGURO</p>
        <h1>Inicia sesión</h1>
        <p className="auth-description">Accede al panel SmartSoil 5G con tu cuenta de Google autorizada.</p>
        <GoogleSignInButton />
        <small className="auth-footnote">Solo las cuentas autorizadas pueden acceder como administrador.</small>
      </section>
    </main>
  )
}
