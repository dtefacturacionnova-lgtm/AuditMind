import type { MetadataRoute } from 'next';

/** Manifiesto de la aplicación instalable (PWA). Iconos generados por `scripts/generate-brand-icons.mjs` con la paleta clara de la marca. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Nova Criterio',
    short_name: 'Nova Criterio',
    description: 'Plataforma de auditoría inteligente',
    lang: 'es',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#F6F3EC',
    theme_color: '#F6F3EC',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
