import type { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface User {
    role?: 'admin' | 'user' | 'unauthorized'
    googleEmailVerified?: boolean
  }

  interface Session {
    user: {
      role: 'admin' | 'user' | 'unauthorized'
      userId: string
      farms: string[]
      permissions: Record<string, 'read' | 'write' | 'read_write'>
    } & DefaultSession['user']
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    role?: 'admin' | 'user' | 'unauthorized'
    userId?: string
    farms?: string[]
    permissions?: Record<string, 'read' | 'write' | 'read_write'>
    googleEmailVerified?: boolean
  }
}
