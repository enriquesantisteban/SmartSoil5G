'use client'

import { LogOut } from 'lucide-react'
import { signOut } from 'next-auth/react'

export function AdminSessionControls({ name, email }: { name?: string | null; email?: string | null }) {
  const label = name?.trim() || email || 'Administrador'
  const initials = label.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'A'

  return (
    <div className="profile-row session-profile" title={email ?? undefined}>
      <div className="avatar">{initials}</div>
      <div><strong>{label}</strong><small>Sesión activa · Administrador</small></div>
      <button className="session-sign-out" type="button" title="Cerrar sesión" aria-label="Cerrar sesión" onClick={() => signOut({ redirectTo: '/login' })}>
        <LogOut size={17} />
      </button>
    </div>
  )
}
