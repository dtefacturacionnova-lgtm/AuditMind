import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { Providers } from '@/components/providers';
import { isDarkModeEnabled, themeInitScript } from '@/lib/theme';
import './globals.css';

// Las fuentes viven EN EL REPOSITORIO (src/app/fonts, subconjunto «latin» de Google Fonts, licencia OFL; ver src/app/fonts/LEEME.md) y se sirven con
// next/font/local. Antes se descargaban de Google Fonts en cada `next build` y, de forma intermitente, Google devolvía una URL de fuente sin extensión:
// el build fallaba (lección #50) y dejaba la web caída. Todas son fuentes variables: un solo archivo cubre todos los pesos.
const inter = localFont({ src: './fonts/Inter-latin-variable.woff2', weight: '100 900', style: 'normal', display: 'swap' });

// Fuentes de la identidad Nova Criterio (fase 0 del rediseño): solo se exponen como variables CSS; el cuerpo sigue en Inter como hasta hoy.
// Space Grotesk la usa el logo en cada pantalla desde la fase 1 y JetBrains Mono las cifras del dashboard desde la fase 2b (se precargan). Playfair solo
// sale en el eslogan del acceso: sin precarga (no se descarga hasta que una regla CSS la pida).
const spaceGrotesk = localFont({ src: './fonts/SpaceGrotesk-latin-variable.woff2', weight: '300 700', style: 'normal', variable: '--font-space-grotesk', display: 'swap' });
const jetbrainsMono = localFont({ src: './fonts/JetBrainsMono-latin-variable.woff2', weight: '100 800', style: 'normal', variable: '--font-jetbrains-mono', display: 'swap' });
const playfair = localFont({ src: './fonts/PlayfairDisplay-Italic-latin-variable.woff2', weight: '400 900', style: 'italic', variable: '--font-playfair', display: 'swap', preload: false });

/** Dirección pública de la aplicación: base de las direcciones absolutas de Open Graph. */
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://auditoria.ianovatechsystems.com';
const SITE_TITLE = 'Nova Criterio — Intelligence Platform';
const SITE_DESCRIPTION = 'Plataforma de auditoría inteligente';

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  // Íconos oficiales de la marca (manual 1.0, p. 14): el vectorial primero y los PNG de respaldo para los navegadores que no usan SVG.
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon-180.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    type: 'website',
    siteName: 'Nova Criterio',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: 'es_SV',
    images: [{ url: '/og/nova-criterio-1200x630.png', width: 1200, height: 630, alt: 'Nova Criterio. Inteligencia con criterio. Auditoría con confianza.' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/og/nova-criterio-1200x630.png'],
  },
};

// Tema (plan docs/modo-oscuro-plan.md, fase 4). Con NEXT_PUBLIC_DARK_MODE apagado, `<html>` queda fijo en data-theme="light" como hasta ahora y no hay selector.
// Encendido, el servidor no pone data-theme: un script al inicio de <head> lo fija con la elección guardada en el navegador ANTES del primer pintado (sin
// parpadeo) y `suppressHydrationWarning` evita el aviso de React por ese atributo. Ver lib/theme.ts.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  const darkMode = isDarkModeEnabled();
  return (
    <html
      lang="es"
      {...(darkMode ? { suppressHydrationWarning: true } : { 'data-theme': 'light' })}
      className={`${spaceGrotesk.variable} ${jetbrainsMono.variable} ${playfair.variable}`}
    >
      {darkMode && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
        </head>
      )}
      <body className={inter.className}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
