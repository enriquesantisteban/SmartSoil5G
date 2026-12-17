import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { UserManagement } from '@/components/user-management'
export const dynamic = 'force-dynamic'
export default async function UsersPage() {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user.role !== 'admin') redirect('/')
  return <main className="user-admin"><a href="/">← Volver al panel</a><h1>Usuarios y permisos</h1><p>Asigna fincas y el permiso correspondiente a cada cuenta.</p><UserManagement /></main>
}
