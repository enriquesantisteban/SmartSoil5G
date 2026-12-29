import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import './globals.css'
import './design-v8.css'
import './design-v18.css'
import './design-v19.css'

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
  themeColor: '#f4f6f4',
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
