import NextAuth from 'next-auth'
import Google from 'next-auth/providers/google'

// Google Cloud Console: register http://localhost:3000/api/auth/callback/google
// and https://<production-domain>/api/auth/callback/google as authorized redirect URIs.
// Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_SECRET and ADMIN_EMAILS
// in .env.local for development and in Vercel Project Settings for deployment.

type Role = 'admin' | 'viewer'

function isAdminEmail(email: string | null | undefined) {
  if (!email) return false
  const allowedEmails = new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )
  return allowedEmails.has(email.trim().toLowerCase())
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      profile(profile) {
        const googleEmailVerified = profile.email_verified === true
        const role: Role = googleEmailVerified && isAdminEmail(profile.email) ? 'admin' : 'viewer'
        return {
          id: profile.sub,
          name: profile.name,
          email: profile.email,
          image: profile.picture,
          role,
          googleEmailVerified,
        }
      },
    }),
  ],
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  callbacks: {
    jwt({ token, user }) {
      if (user) token.googleEmailVerified = user.googleEmailVerified === true
      token.role = token.googleEmailVerified === true && isAdminEmail(token.email) ? 'admin' : 'viewer'
      return token
    },
    session({ session, token }) {
      if (session.user) session.user.role = token.role === 'admin' ? 'admin' : 'viewer'
      return session
    },
  },
})
