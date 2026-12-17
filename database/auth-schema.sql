-- Ejecutar en SQL Editor de Supabase antes de habilitar los inicios de sesión.
create extension if not exists pgcrypto;
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  role text not null default 'user' check (role in ('user','admin')),
  password_hash text,
  created_at timestamptz not null default now()
);
create table if not exists public.user_farm_permissions (
  user_id uuid not null references public.users(id) on delete cascade,
  farm_name text not null,
  permission text not null check (permission in ('read','write','read_write')),
  primary key(user_id,farm_name)
);
alter table public.users enable row level security;
alter table public.user_farm_permissions enable row level security;
-- La API usa SUPABASE_SERVICE_ROLE_KEY exclusivamente en servidor. No crear políticas
-- anon/authenticated que permitan consultar esta información desde el navegador.
