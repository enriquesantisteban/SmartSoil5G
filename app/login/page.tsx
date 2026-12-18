import { redirect } from 'next/navigation'
import type { Session } from 'next-auth'
import { auth } from '@/auth'
import { GoogleSignInButton } from '@/components/google-sign-in-button'
import { PasswordSignInForm } from '@/components/password-sign-in-form'

export const dynamic = 'force-dynamic'

function configurationMessage(isVercel: boolean) {
  return isVercel
    ? 'Revisa las variables de entorno del proyecto y del entorno de este despliegue en Vercel.'
    : 'Añade las variables necesarias a .env.local y reinicia el servidor.'
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const { error } = await searchParams
  const hasSecret = Boolean(process.env.AUTH_SECRET?.trim())
  const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim())
  const databaseEnabled = Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  const credentialsEnabled = databaseEnabled
  const canSignIn = hasSecret && (googleEnabled || credentialsEnabled)
  let sessionCheckUnavailable = false

  if (hasSecret) {
    let session: Session | null = null
    try {
      session = await auth()
    } catch {
      sessionCheckUnavailable = true
    }
    if (session) redirect(session.user.role === 'unauthorized' ? '/sin-permisos' : '/')
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="login-title">
        <div className="auth-logo-panel"><img src="/logo_pdf.png" alt="SmartSoil 5G" className="auth-logo" /></div>
        <p className="auth-kicker">ACCESO SEGURO</p>
        <h1 id="login-title">Inicia sesión</h1>
        <p className="auth-description">Entra a tu espacio de trabajo con la cuenta autorizada para tu finca.</p>

        {error && <p className="auth-notice auth-notice-error" role="alert">No se pudo completar el inicio de sesión. Comprueba la cuenta autorizada y vuelve a intentarlo.</p>}
        {!hasSecret && <p className="auth-notice" role="status">El acceso no está configurado porque falta AUTH_SECRET. {configurationMessage(Boolean(process.env.VERCEL))}</p>}
        {sessionCheckUnavailable && <p className="auth-notice auth-notice-error" role="alert">No se pudo comprobar la sesión. Revisa la conexión con Supabase y la configuración de autenticación.</p>}

        {canSignIn && <div className="auth-methods">
          {googleEnabled && <GoogleSignInButton />}
          {googleEnabled && credentialsEnabled && <div className="auth-divider"><span>o con correo y contraseña</span></div>}
          {credentialsEnabled && <PasswordSignInForm />}
          {!googleEnabled && credentialsEnabled && <small className="auth-footnote">El acceso con Google no está configurado en este entorno.</small>}
          {googleEnabled && !databaseEnabled && <small className="auth-footnote">Las cuentas fuera de ADMIN_EMAILS necesitan Supabase para comprobar su rol y permisos.</small>}
        </div>}

        {hasSecret && !googleEnabled && !credentialsEnabled && <p className="auth-notice" role="status">No hay métodos de acceso configurados. Para habilitar correo y contraseña, configura SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY. {configurationMessage(Boolean(process.env.VERCEL))}</p>}
        <small className="auth-footnote">Solo las cuentas incluidas en la lista de administradores o autorizadas en SmartSoil 5G pueden acceder.</small>
      </section>
    </main>
  )
}
