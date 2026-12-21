'use client'
import { useEffect, useState } from 'react'
type Entry = {farm:string;permission:'read'|'write'|'read_write'}
type User = {id:string;email:string;name:string;farms:string[];permissions:Record<string,Entry['permission']>}
export function UserManagement() {
  const [users,setUsers]=useState<User[]>([]), [error,setError]=useState(''), [message,setMessage]=useState(''), [editing,setEditing]=useState<User|null>(null)
  const refresh=async()=>{const r=await fetch('/api/admin/users');const data=await r.json();if(!r.ok)throw new Error(data.error||'No se pudo consultar la base de usuarios.');setUsers(data);setError('')}
  const retry=async()=>{setError('');try{await refresh()}catch(e){setError(e instanceof Error?e.message:'No se pudo consultar la base de usuarios.')}}
  useEffect(()=>{refresh().catch((e)=>setError(e.message))},[])
  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();setError('');setMessage('')
    const form=new FormData(event.currentTarget), farmEntries=String(form.get('farms')).split(',').map((x)=>x.trim()).filter(Boolean)
    const body={id:editing?.id,email:form.get('email'),name:form.get('name'),password:form.get('password'),farms:farmEntries.map((entry)=>{const [farm,permission]=entry.split(':').map((x)=>x.trim());return {farm,permission:permission||String(form.get('permission'))}})}
    const response=await fetch('/api/admin/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}), data=await response.json()
    if(!response.ok){setError(data.error);return}setMessage('Usuario guardado.');event.currentTarget.reset();setEditing(null);await refresh()
  }
  return <><form key={editing?.id ?? 'new'} id="user-form" className="user-create-form" onSubmit={submit}><label>Nombre<input name="name" defaultValue={editing?.name} required /></label><label>Correo<input name="email" type="email" defaultValue={editing?.email} required /></label><label>Contraseña (opcional, mínimo 12 caracteres)<input name="password" type="password" minLength={12} /></label><label>Fincas separadas por coma, con permiso opcional por finca<input name="farms" defaultValue={editing?.farms.map(f=>`${f}:${editing.permissions[f]}`).join(', ')} placeholder="Finca Norte:read, Finca Sur:read_write" required /></label><label>Permiso predeterminado<select name="permission"><option value="read">Solo lectura</option><option value="write">Escritura</option><option value="read_write">Lectura y escritura</option></select></label><button className="auth-secondary-button">{editing?'Actualizar usuario':'Guardar usuario'}</button>{editing&&<button type="button" className="auth-secondary-button" onClick={()=>{setEditing(null);(document.getElementById('user-form') as HTMLFormElement)?.reset()}}>Cancelar edición</button>}{error&&<p role="alert">{error} <button type="button" className="auth-secondary-button user-retry-button" onClick={retry}>Reintentar</button></p>}{message&&<p>{message}</p>}</form><h2>Cuentas configuradas</h2><ul>{users.map((user)=><li key={user.id}><strong>{user.name}</strong> · {user.email} · {user.farms.map(f=>`${f} (${user.permissions[f]})`).join(', ')} <button type="button" onClick={()=>{setEditing(user);setMessage('');document.getElementById('user-form')?.scrollIntoView({behavior:'smooth'})}}>Editar</button></li>)}</ul></>
}
