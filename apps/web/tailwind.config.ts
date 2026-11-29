import type { Config } from 'tailwindcss';
import { bridgeColors, bridgeMono, bridgeRadius, bridgeShadows } from './src/lib/brand/palette-bridge';

/** La paleta `primary` (azul marino) de siempre; el puente de la marca decide a qué color pasa cada tono dentro del marco del dashboard. */
const PRIMARY = {
  DEFAULT: '#0F2D4A',
  light: '#1a4a7a',
  50: '#e8f0f9',
  100: '#c5d8ef',
  200: '#9ebce3',
  300: '#77a0d7',
  400: '#5a8cce',
  500: '#3d78c5',
  600: '#3570be',
  700: '#2b64b5',
  800: '#215aab',
  900: '#0F2D4A',
};

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    // las clases de las etiquetas de estado/riesgo viven en lib/brand/status-visual.ts
    './src/lib/brand/status-visual.ts',
  ],
  theme: {
    extend: {
      colors: {
        nc: {
          bg: 'rgb(var(--nc-bg-rgb) / <alpha-value>)',
          panel: 'rgb(var(--nc-panel-rgb) / <alpha-value>)',
          line: 'rgb(var(--nc-line-rgb) / <alpha-value>)',
          'line-strong': 'rgb(var(--nc-line-strong-rgb) / <alpha-value>)',
          text: 'rgb(var(--nc-text-rgb) / <alpha-value>)',
          muted: 'rgb(var(--nc-muted-rgb) / <alpha-value>)',
          accent: 'rgb(var(--nc-accent-rgb) / <alpha-value>)',
          'accent-hover': 'rgb(var(--nc-accent-hover-rgb) / <alpha-value>)',
          success: 'rgb(var(--nc-success-rgb) / <alpha-value>)',
          warning: 'rgb(var(--nc-warning-rgb) / <alpha-value>)',
          danger: 'rgb(var(--nc-danger-rgb) / <alpha-value>)',
          hover: 'rgb(var(--nc-hover-rgb) / <alpha-value>)',
          pressed: 'rgb(var(--nc-pressed-rgb) / <alpha-value>)',
          'on-accent': 'rgb(var(--nc-on-accent-rgb) / <alpha-value>)',
        },
        // Los colores de Tailwind que usan las pantallas (gray, blue, red…, white y primary) pasan por el puente de paleta de la marca:
        // fuera del marco del dashboard valen lo de siempre; dentro, los de Nova Criterio (src/app/nc-bridge.css, generado).
        ...bridgeColors(PRIMARY),
      },
      // Identidad Nova Criterio (fase 0): claves nuevas con prefijo nc; font-sans no se redefine y font-mono pasa por el puente (valor de siempre fuera del marco).
      // Los colores nc-* salen de los canales --nc-*-rgb (src/app/nc-bridge.css), que cambian con el tema (claro/oscuro) y admiten opacidad: bg-nc-accent/10.
      fontFamily: {
        sans: ['var(--font-inter)', 'Inter', 'system-ui', 'sans-serif'],
        // font-mono: fuera del marco, la lista de siempre; dentro, JetBrains Mono (cifras y referencias del diseño).
        mono: bridgeMono(),
        'nc-display': ['var(--font-space-grotesk)', "'Space Grotesk'", 'system-ui', 'sans-serif'],
        'nc-mono': ['var(--font-jetbrains-mono)', "'JetBrains Mono'", 'ui-monospace', 'monospace'],
        'nc-tagline': ['var(--font-playfair)', "'Playfair Display'", 'Georgia', 'serif'],
      },
      borderRadius: {
        ...bridgeRadius(),
        nc: '2px',
      },
      boxShadow: {
        ...bridgeShadows(),
        card: '0 1px 3px 0 rgb(0 0 0 / 0.05), 0 1px 2px -1px rgb(0 0 0 / 0.05)',
        'card-hover': '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
