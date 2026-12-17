import 'server-only'
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)
export type Permission = 'read' | 'write' | 'read_write'
export type ManagedUser = { id: string; email: string; name: string; role: string; password_hash: string | null; farms: string[]; permissions: Record<string, Permission> }

function config() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Falta configurar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.')
  return { url: `${url}/rest/v1`, key }
}
async function db<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = config()
  const response = await fetch(`${url}/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers }, cache: 'no-store' })
  if (!response.ok) throw new Error(`Error de base de datos (${response.status}).`)
  const body = await response.text()
  return (body ? JSON.parse(body) : null) as T
}
export function isAdminEmail(email: string) {
  return (process.env.ADMIN_EMAILS ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean).includes(email.trim().toLowerCase())
}
export async function getUserByEmail(email: string): Promise<ManagedUser | null> {
  if (!email) return null
  const rows = await db<ManagedUser[]>(`users?select=id,email,name,role,password_hash,user_farm_permissions(farm_name,permission)&email=eq.${encodeURIComponent(email.toLowerCase())}&limit=1`)
  const row = rows[0]
  if (!row) return null
  const assignments = (row as ManagedUser & { user_farm_permissions?: Array<{farm_name:string;permission:Permission}> }).user_farm_permissions ?? []
  return { ...row, farms: assignments.map((a) => a.farm_name), permissions: Object.fromEntries(assignments.map((a) => [a.farm_name, a.permission])) }
}
export async function verifyPassword(password: string, encoded: string) {
  const [salt, hash] = encoded.split(':')
  if (!salt || !hash) return false
  const derived = await scrypt(password, salt, 64) as Buffer
  const expected = Buffer.from(hash, 'hex')
  return expected.length === derived.length && timingSafeEqual(expected, derived)
}
export async function hashPassword(password: string) {
  if (password.length < 12) throw new Error('La contraseña debe tener al menos 12 caracteres.')
  const salt = randomBytes(16).toString('hex')
  const hash = await scrypt(password, salt, 64) as Buffer
  return `${salt}:${hash.toString('hex')}`
}
export async function listUsers() {
  const rows = await db<Array<ManagedUser & {user_farm_permissions:Array<{farm_name:string;permission:Permission}>}>>('users?select=id,email,name,role,user_farm_permissions(farm_name,permission)&order=email')
  return rows.map(({ user_farm_permissions, ...user }) => ({ ...user, farms: user_farm_permissions.map((a) => a.farm_name), permissions: Object.fromEntries(user_farm_permissions.map((a) => [a.farm_name,a.permission])) }))
}
export async function saveUser(input: { id?: string; email: string; name: string; password?: string; farms: Array<{farm:string;permission:Permission}> }) {
  const email = input.email.trim().toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(email) || !input.name.trim()) throw new Error('Indica un nombre y un correo válido.')
  if (!input.farms.length) throw new Error('Asigna al menos una finca.')
  if (input.farms.some((a) => !a.farm.trim() || !['read','write','read_write'].includes(a.permission))) throw new Error('Finca o permiso no válido.')
  const password_hash = input.password ? await hashPassword(input.password) : undefined
  const existing = await db<Array<{id:string}>>(`users?select=id&email=eq.${encodeURIComponent(email)}&limit=1`)
  const id = input.id || existing[0]?.id
  const userRows = await db<Array<{id:string}>>(`users${id ? `?id=eq.${encodeURIComponent(id)}` : ''}`, { method: id ? 'PATCH' : 'POST', body: JSON.stringify({ ...(id ? {} : { email }), email, name: input.name.trim(), role: 'user', ...(password_hash ? { password_hash } : {}) }) })
  const userId = userRows[0]?.id ?? id
  if (!userId) throw new Error('No se pudo guardar el usuario.')
  await db<unknown>(`user_farm_permissions?user_id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE' })
  await db<unknown>('user_farm_permissions', { method: 'POST', body: JSON.stringify(input.farms.map((a) => ({ user_id: userId, farm_name: a.farm.trim(), permission: a.permission }))) })
}
