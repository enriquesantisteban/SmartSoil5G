import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { GoogleSignInButton } from '@/components/google-sign-in-button'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const missingConfiguration = [
    ['AUTH_SECRET', process.env.AUTH_SECRET],
    ['GOOGLE_CLIENT_ID', process.env.GOOGLE_CLIENT_ID],
    ['GOOGLE_CLIENT_SECRET', process.env.GOOGLE_CLIENT_SECRET],
    ['ADMIN_EMAILS', process.env.ADMIN_EMAILS],
  ].filter(([, value]) => !value?.trim()).map(([name]) => name)
  const configurationHint = process.env.VERCEL
    ? 'Comprueba que estén asignadas al entorno de este despliegue en Vercel y vuelve a desplegar.'
    : 'Las variables de Vercel no se cargan en local. Añádelas a .env.local o ejecuta vercel env pull .env.local y reinicia el servidor.'

  if (missingConfiguration.length) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <div className="auth-logo-panel"><img src="/logo_pdf.png" alt="Logo SmartSoil 5G" className="auth-logo" /></div>
          <p className="auth-kicker">CONFIGURACIÓN PENDIENTE</p>
          <h1>Acceso con Google no disponible</h1>
          <p className="auth-description">Faltan estas variables de entorno: {missingConfiguration.join(', ')}.</p>
          <small className="auth-footnote">{configurationHint} No compartas los secretos OAuth.</small>
        </section>
      </main>
    )
  }

  const session = await auth()
  if (session) redirect(session.user.role === 'admin' ? '/' : '/sin-permisos')

  return (
    <main className="auth-screen">
      <section className="auth-card">
        <div className="auth-logo-panel"><img src="/logo_pdf.png" alt="Logo SmartSoil 5G" className="auth-logo" /></div>
        <p className="auth-kicker">ACCESO SEGURO</p>
        <h1>Inicia sesión</h1>
        <p className="auth-description">Accede con tu cuenta de Google autorizada.</p>
        <GoogleSignInButton />
        <small className="auth-footnote">Solo las cuentas autorizadas pueden acceder como administrador.</small>
      </section>
    </main>
  )
}
