import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { Providers } from '@/components/providers';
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

export const metadata: Metadata = {
  title: 'Nova Criterio — Intelligence Platform',
  description: 'Plataforma de auditoría inteligente',
  // Al declarar `icons` aquí Next deja de agregar solos los archivos `icon.svg` y `apple-icon.png`, así que se listan también: primero el vectorial
  // (se adapta a claro/oscuro), después los PNG de respaldo para los navegadores que no usan SVG.
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/icons/icon-48.png', sizes: '48x48', type: 'image/png' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

// data-theme="light": en la fase 1 solo el marco y el acceso usan la identidad nueva y el contenido de las pantallas sigue en la paleta clara
// anterior, así que el tema queda fijo en claro. El selector claro/oscuro/sistema llega al terminar la fase 2.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" data-theme="light" className={`${spaceGrotesk.variable} ${jetbrainsMono.variable} ${playfair.variable}`}>
      <body className={inter.className}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
