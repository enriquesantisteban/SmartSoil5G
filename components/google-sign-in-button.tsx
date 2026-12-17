'use client'

import { useState } from 'react'
import { signIn } from 'next-auth/react'

export function GoogleSignInButton() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  return (
    <>
      <button className="google-sign-in-button" type="button" disabled={busy} onClick={async () => {
      setBusy(true)
      setError('')
      try {
        await signIn('google', { redirectTo: '/' })
      } catch {
        setError('No se pudo iniciar sesión. Revisa la configuración OAuth e inténtalo de nuevo.')
        setBusy(false)
      }
    }}>
      <svg aria-hidden="true" viewBox="0 0 48 48" width="19" height="19">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" transform="translate(0 4)"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.74 7.18l7.66 5.94c4.47-4.13 7.12-10.2 7.12-17.59Z"/>
        <path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.2a23.9 23.9 0 0 0 0 21.58l7.98-6.2Z" transform="translate(0 0)"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.86l-7.66-5.94c-2.13 1.43-4.85 2.27-8.24 2.27-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.2C6.51 42.62 14.62 48 24 48Z"/>
      </svg>
        {busy ? 'Conectando…' : 'Continuar con Google'}
      </button>
      {error && <small className="auth-error" role="alert">{error}</small>}
    </>
  )
}
