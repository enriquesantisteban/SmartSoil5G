import NextAuth from 'next-auth'
import Google from 'next-auth/providers/google'
import Credentials from 'next-auth/providers/credentials'
import { getUserByEmail, isAdminEmail, verifyPassword } from '@/lib/users'

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      profile(profile) {
        return { id: profile.sub, name: profile.name, email: profile.email, image: profile.picture, googleEmailVerified: profile.email_verified === true }
      },
    }),
    Credentials({
      name: 'Correo y contraseña',
      credentials: { email: { label: 'Correo', type: 'email' }, password: { label: 'Contraseña', type: 'password' } },
      async authorize(credentials) {
        const email = String(credentials.email ?? '').trim().toLowerCase()
        const password = String(credentials.password ?? '')
        const user = await getUserByEmail(email)
        if (!user || !user.password_hash || !await verifyPassword(password, user.password_hash)) return null
        return { id: user.id, name: user.name, email: user.email }
      },
    }),
  ],
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider === 'google') {
        const verified = (profile as { email_verified?: boolean } | undefined)?.email_verified === true
        if (!verified || !user.email) return false
        return isAdminEmail(user.email) || Boolean(await getUserByEmail(user.email))
      }
      if (account?.provider === 'credentials') return Boolean(user.email)
      return false
    },
    async jwt({ token, user }) {
      if (user?.email) token.email = user.email
      const email = token.email?.toLowerCase()
      if (!email) return token
      if (isAdminEmail(email)) {
        token.role = 'admin'; token.farms = []; token.permissions = {}; token.userId = 'admin'
      } else {
        const record = await getUserByEmail(email)
        token.role = record?.role === 'admin' ? 'admin' : record ? 'user' : 'unauthorized'
        token.userId = record?.id ?? ''
        token.farms = record?.farms ?? []
        token.permissions = record?.permissions ?? {}
      }
      return token
    },
    async session({ session, token }) {
      if (session.user) {
        const claims = token as typeof token & { role?: 'admin' | 'user' | 'unauthorized'; userId?: string; farms?: string[]; permissions?: Record<string, 'read' | 'write' | 'read_write'> }
        session.user.role = claims.role ?? 'unauthorized'
        session.user.userId = claims.userId ?? ''
        session.user.farms = claims.farms ?? []
        session.user.permissions = claims.permissions ?? {}
      }
      return session
    },
  },
})
