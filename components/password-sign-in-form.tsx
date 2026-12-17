'use client'
import { useState } from 'react'
import { signIn } from 'next-auth/react'

export function PasswordSignInForm() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <form className="password-login-form" onSubmit={async (event) => {
    event.preventDefault(); setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    const result = await signIn('credentials', { email: String(form.get('email')), password: String(form.get('password')), redirect: false })
    if (result?.error) { setError('Correo o contraseña incorrectos, o cuenta sin autorización.'); setBusy(false); return }
    window.location.assign('/')
  }}>
    <label>Correo electrónico<input name="email" type="email" autoComplete="username" required /></label>
    <label>Contraseña<input name="password" type="password" autoComplete="current-password" required /></label>
    <button className="auth-secondary-button" type="submit" disabled={busy}>{busy ? 'Comprobando…' : 'Iniciar sesión'}</button>
    {error && <small className="auth-error" role="alert">{error}</small>}
  </form>
}
