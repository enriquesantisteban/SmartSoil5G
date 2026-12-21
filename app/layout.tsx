import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import './globals.css'
import './dark-premium.css'
import './redesign-v2.css'

export const metadata: Metadata = {
  title: 'SmartSoil 5G | Agricultura de precisión',
  description: 'Monitoriza humedad, tensión hídrica y condiciones del suelo con SmartSoil 5G. Datos HydroBall y recomendaciones inteligentes para tu finca.',
  generator: 'v0.app',
  icons: {
    icon: '/icon.png',
    shortcut: '/icon.png',
    apple: '/icon.png',
  },
  manifest: '/manifest.webmanifest',
}

export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#0d3b26',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="es">
      <body className="antialiased">
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
