'use client'

import { useState } from 'react'
import { signIn } from 'next-auth/react'

export function PasswordSignInForm() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  return <form className="password-login-form" onSubmit={async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    try {
      const result = await signIn('credentials', { email: String(form.get('email')), password: String(form.get('password')), redirect: false })
      if (result?.error) {
        setError('Correo o contraseña incorrectos, o cuenta sin autorización.')
        setBusy(false)
        return
      }
      window.location.assign('/')
    } catch {
      setError('No se pudo validar el acceso. Inténtalo de nuevo más tarde.')
      setBusy(false)
    }
  }}>
    <label>Correo electrónico<input name="email" type="email" autoComplete="username" required disabled={busy} /></label>
    <label>Contraseña<input name="password" type="password" autoComplete="current-password" required disabled={busy} /></label>
    <button className="auth-secondary-button" type="submit" disabled={busy} aria-busy={busy}>{busy ? 'Comprobando…' : 'Iniciar sesión'}</button>
    {error && <small className="auth-error" role="alert">{error}</small>}
  </form>
}
