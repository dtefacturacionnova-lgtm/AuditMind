import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Playfair_Display, Space_Grotesk } from 'next/font/google';
import { Providers } from '@/components/providers';
import './globals.css';

const inter = Inter({ subsets: ['latin'] });

// Fuentes de la identidad Nova Criterio (fase 0 del rediseño): solo se exponen como variables CSS; el cuerpo sigue en Inter como hasta hoy.
// Space Grotesk la usa el logo en cada pantalla desde la fase 1 (se precarga). JetBrains Mono y Playfair siguen sin precarga mientras ninguna
// pantalla las use (no se descargan hasta que una regla CSS las pida): activar `preload` cuando se estrenen.
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], weight: ['500', '600'], variable: '--font-space-grotesk', display: 'swap' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500', '700'], variable: '--font-jetbrains-mono', display: 'swap', preload: false });
const playfair = Playfair_Display({ subsets: ['latin'], style: ['italic'], weight: ['400', '700'], variable: '--font-playfair', display: 'swap', preload: false });

export const metadata: Metadata = {
  title: 'Nova Criterio — Intelligence Platform',
  description: 'Plataforma de auditoría inteligente',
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
