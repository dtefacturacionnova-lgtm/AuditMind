// Nova-AudiTech — PM2 ecosystem (Hostinger VPS)
// Web (Next.js):  puerto 3008
// API (NestJS):   puerto 4003
// ai-service:     puerto 8003 (interno — solo 127.0.0.1)
//
// REQUISITO: /home/deploy/auditmind/.env debe existir con todas las variables.
const dotenv = require('dotenv').config({ path: '/home/deploy/auditmind/.env' });

const e = process.env;

// El pooler de Supabase (modo sesión, puerto 5432) tiene pool_size=15 COMPARTIDO
// por todos los clientes de la base. Prisma abre por defecto (nº de CPUs*2 + 1)
// conexiones — en este VPS eso son 15: auditmind-api se quedaba con TODO el
// pool y nadie más (ai-service/RAG, scripts, desarrollo local) podía conectarse
// (EMAXCONNSESSION → la búsqueda RAG devolvía 500 en producción). Se limita SOLO
// para la API: no se toca el DATABASE_URL compartido porque asyncpg (ai-service)
// rechaza parámetros de URL desconocidos como connection_limit.
function withPoolLimit(url, limit) {
  if (!url || /[?&]connection_limit=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + `connection_limit=${limit}`;
}

// La web atiende a internet y no necesita ninguna clave. PM2 le pasa además el entorno del shell que recarga (deploy.sh carga todo el
// .env), así que no basta con no listarlas: todo lo del .env que no sea público se le entrega vacío.
const ocultoParaLaWeb = Object.fromEntries(
  Object.keys(dotenv.parsed || {}).filter((k) => !k.startsWith('NEXT_PUBLIC_') && k !== 'NODE_ENV').map((k) => [k, '']),
);

// Variables del API (la web solo toma NODE_ENV)
const envBase = {
  NODE_ENV:                  'production',
  DATABASE_URL:              e.DATABASE_URL,
  DIRECT_URL:                e.DIRECT_URL,
  SUPABASE_URL:              e.SUPABASE_URL,
  SUPABASE_ANON_KEY:         e.SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: e.SUPABASE_SERVICE_ROLE_KEY,
  JWT_SECRET:                e.JWT_SECRET,
  ENCRYPTION_KEY:            e.ENCRYPTION_KEY,
  PORTAL_TOKEN_SECRET:       e.PORTAL_TOKEN_SECRET,
  GEMINI_API_KEY:            e.GEMINI_API_KEY,
  ANTHROPIC_API_KEY:         e.ANTHROPIC_API_KEY,
  RESEND_API_KEY:            e.RESEND_API_KEY,
  EMAIL_FROM:                e.EMAIL_FROM,
  EMAIL_FROM_NAME:           e.EMAIL_FROM_NAME,
};

module.exports = {
  apps: [
    // ── Next.js frontend ──────────────────────────────────────────────────
    {
      name: 'auditmind-web',
      cwd: '/home/deploy/auditmind/apps/web',
      script: '../../node_modules/.bin/next',
      // Solo 127.0.0.1: el único camino de entrada es nginx (además del cortafuegos; revisión F5b, 2026-10-19).
      args: 'start -H 127.0.0.1 -p 3008',
      env: {
        ...ocultoParaLaWeb,
        NODE_ENV: envBase.NODE_ENV,
        // La web NO usa la clave interna. Vacía a propósito: PM2 conserva en el entorno de un proceso lo que el demonio heredó antes (comprobado el 2026-12-03:
        // web e IA seguían con la clave VIEJA en esta variable tras rotar), y así se borra en el próximo `pm2 reload --update-env`.
        AI_SERVICE_INTERNAL_KEY: '',
        PORT: 3008,
        // NEXT_PUBLIC_* se hornean en el bundle durante next build.
        // Estos valores aquí solo afectan SSR; el build los toma del .env
        // que se sourcea en deploy.sh antes de ejecutar next build.
        NEXT_PUBLIC_SUPABASE_URL:      e.SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: e.SUPABASE_ANON_KEY,
        NEXT_PUBLIC_API_URL:           'https://auditoria.ianovatechsystems.com/api/v1',
        NEXT_PUBLIC_APP_ENV:           'production',
        NEXT_PUBLIC_PORTAL_URL:        'https://auditoria.ianovatechsystems.com/portal',
      },
      max_memory_restart: '1G',
      autorestart: true,
      watch: false,
    },

    // ── NestJS API ────────────────────────────────────────────────────────
    {
      name: 'auditmind-api',
      cwd: '/home/deploy/auditmind/apps/api',
      script: 'dist/main.js',
      env: {
        ...envBase,
        DATABASE_URL: withPoolLimit(e.DATABASE_URL, 8),
        PORT: 4003,
        // Solo 127.0.0.1: el único camino de entrada es nginx (además del cortafuegos; revisión F5b, 2026-10-19).
        API_HOST: '127.0.0.1',
        // Swagger está apagado en producción; SWAGGER_ENABLED=true en el .env lo vuelve a montar.
        SWAGGER_ENABLED: e.SWAGGER_ENABLED,
        // CORS: permite el frontend VPS
        APP_URL: 'https://auditoria.ianovatechsystems.com',
        // ai-service corre internamente en el mismo VPS
        AI_SERVICE_URL:          'http://127.0.0.1:8003',
        // `|| ''`: si falta en el .env llega VACÍA y el servicio de IA no arranca; sin esto PM2 pasaría la cadena literal «undefined», que ambos lados tomarían por una clave real.
        AI_SERVICE_INTERNAL_KEY: e.AI_SERVICE_INTERNAL_KEY || '',
        // IA directa del API (papeles, calidad, propuestas, respaldo del chat): OpenRouter → Gemini
        // (apps/api/src/common/llm/llm-client.ts). `|| ''` evita que una variable ausente llegue como «undefined».
        OPENROUTER_API_KEY:        e.OPENROUTER_API_KEY || '',
        OPENROUTER_MODEL_STANDARD: e.OPENROUTER_MODEL_STANDARD || '',
        OPENROUTER_REASONING_EFFORT: e.OPENROUTER_REASONING_EFFORT || '',
        OPENROUTER_DATA_COLLECTION: e.OPENROUTER_DATA_COLLECTION || '',
        // Stirling-PDF (OCR self-hosted) — contenedor Docker separado, mismo VPS
        STIRLING_PDF_URL:        'http://127.0.0.1:8090',
        // Firma electrónica simple por enlace (docs/firma-externa-por-enlace.md §17).
        // APAGADA por defecto: se enciende poniendo SIGNATURES_PUBLIC_ENABLED=true en /home/deploy/auditmind/.env
        // y recargando (pm2 reload ... --update-env). Es el interruptor para abrir/cerrar la superficie pública.
        SIGNATURES_PUBLIC_ENABLED: e.SIGNATURES_PUBLIC_ENABLED,
        SIGNATURE_TSA_URLS:        e.SIGNATURE_TSA_URLS, // opcional; por defecto DigiCert y Sectigo
        // Avisos automáticos al AUDITADO del portal PBC (respuestas del equipo, rechazos y recordatorios de vencimiento; docs/requerimientos-informacion-cliente-propuesta.md, fase F1).
        // APAGADOS por defecto: son correos a un tercero externo. Se encienden poniendo PBC_CLIENT_NOTICES_ENABLED=true en /home/deploy/auditmind/.env
        // y recargando el API (pm2 reload auditmind-api --update-env). La campana y el correo al EQUIPO, y el paso automático a «vencida», no dependen de esto.
        PBC_CLIENT_NOTICES_ENABLED: e.PBC_CLIENT_NOTICES_ENABLED || '',
        // Página pública de precios (/precios): APAGADA por defecto (responde 404). Se publica poniendo PUBLIC_PRICING_ENABLED=true en
        // /home/deploy/auditmind/.env y recargando el API (pm2 reload auditmind-api --update-env). Los precios salen de los planes (editor del
        // superadmin) y los botones de contacto de la página usan SALES_CONTACT_EMAIL y/o SALES_CONTACT_WHATSAPP (con país, solo dígitos);
        // sin ninguno de los dos, la página no muestra botones de contacto.
        PUBLIC_PRICING_ENABLED: e.PUBLIC_PRICING_ENABLED || '',
        SALES_CONTACT_EMAIL:    e.SALES_CONTACT_EMAIL || '',
        SALES_CONTACT_WHATSAPP: e.SALES_CONTACT_WHATSAPP || '',
        // Tareas programadas de planes (avisos de vencimiento y de uso, pagos vencidos): corren solas en producción y solo escriben a los
        // clientes con el cumplimiento en ENFORCE. BILLING_REMINDERS_ENABLED=false las apaga del todo (con =true corren también fuera de producción).
        BILLING_REMINDERS_ENABLED: e.BILLING_REMINDERS_ENABLED || '',
        // Medición de descargas (pantalla Consumo): anota qué archivos recibieron enlace de descarga. Corre sola en producción;
        // EGRESS_METER_ENABLED=false la apaga (con =true corre también fuera de producción). Si la tabla storage_egress_daily no existe, no pasa nada: Consumo dice «No medido».
        EGRESS_METER_ENABLED: e.EGRESS_METER_ENABLED || '',
        // Opcionales: solo si están en el .env (una cadena vacía contaría como valor definido y anularía el predeterminado).
        ...Object.fromEntries(
          ['AUDIT_BACKUP_SECRET', 'EXCEL_MANIFEST_SECRET', 'FINDINGS_OVERDUE_ENABLED', 'CLAMAV_TIMEOUT_MS', 'PUPPETEER_EXECUTABLE_PATH', 'WEB_URL']
            .filter((k) => e[k]).map((k) => [k, e[k]]),
        ),
        // ClamAV (antivirus de adjuntos de terceros) — contenedor Docker separado, solo 127.0.0.1
        CLAMAV_HOST: '127.0.0.1',
        CLAMAV_PORT: '3310',
      },
      max_memory_restart: '1G',
      autorestart: true,
      watch: false,
    },

    // ── FastAPI ai-service (Python) ────────────────────────────────────────
    // PM2 gestiona uvicorn directamente con interpreter: 'none'.
    // El venv se crea/actualiza en deploy.sh paso [4/7].
    {
      name: 'auditmind-ai',
      cwd: '/home/deploy/auditmind/apps/ai-service',
      script: 'venv/bin/uvicorn',
      args: 'main:app --host 127.0.0.1 --port 8003 --workers 2',
      interpreter: 'none',
      env: {
        // LLM primario (2026-11-21): OpenRouter → Gemini → Claude. Con `|| ''` una variable
        // ausente del .env llega vacía (la config ignora los vacíos y usa su valor por defecto)
        // en vez de la cadena literal «undefined», que se habría tomado por una clave real.
        OPENROUTER_API_KEY:        e.OPENROUTER_API_KEY || '',
        OPENROUTER_MODEL_SIMPLE:   e.OPENROUTER_MODEL_SIMPLE || '',
        OPENROUTER_MODEL_STANDARD: e.OPENROUTER_MODEL_STANDARD || '',
        OPENROUTER_MODEL_COMPLEX:  e.OPENROUTER_MODEL_COMPLEX || '',
        OPENROUTER_REASONING_EFFORT: e.OPENROUTER_REASONING_EFFORT || '',
        OPENROUTER_DATA_COLLECTION: e.OPENROUTER_DATA_COLLECTION || '',
        GEMINI_API_KEY:            e.GEMINI_API_KEY,
        ANTHROPIC_API_KEY:         e.ANTHROPIC_API_KEY,
        DATABASE_URL:              e.DATABASE_URL,
        SUPABASE_URL:              e.SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: e.SUPABASE_SERVICE_ROLE_KEY,
        INTERNAL_API_KEY:          e.AI_SERVICE_INTERNAL_KEY || '',
        // El servicio de IA lee INTERNAL_API_KEY, no esta: se vacía por la misma razón que en la web (que no quede la clave vieja heredada del demonio de PM2).
        AI_SERVICE_INTERNAL_KEY:   '',
        // Clave ANTERIOR, solo durante una rotación sin corte (docs/rotacion-clave-interna.md): vacía = no se acepta ninguna otra. Se quita después de rotar.
        INTERNAL_API_KEY_PREVIOUS: e.AI_SERVICE_INTERNAL_KEY_PREVIOUS || '',
        API_URL:                   'https://auditoria.ianovatechsystems.com/api',
        WEB_URL:                   'https://auditoria.ianovatechsystems.com',
        // Evidencia de campo (EVD-03/EVD-12) — este bloque enumera vars explícitas,
        // no hereda el .env, así que hay que propagarlas a mano (§6.7/§6.12 del diseño).
        WHISPER_MODEL_SIZE:        e.WHISPER_MODEL_SIZE || 'base',
        WHISPER_COMPUTE_TYPE:      e.WHISPER_COMPUTE_TYPE || 'int8',
        WHISPER_DEVICE:            e.WHISPER_DEVICE || 'cpu',
        HUGGINGFACE_TOKEN:         e.HUGGINGFACE_TOKEN,
        // Cascada de embeddings (Gemini→Voyage→Jina→Cohere) — opcionales,
        // si faltan la cascada simplemente se salta ese proveedor.
        VOYAGE_API_KEY:            e.VOYAGE_API_KEY,
        JINA_API_KEY:              e.JINA_API_KEY,
        COHERE_API_KEY:            e.COHERE_API_KEY,
        // Stirling-PDF (OCR self-hosted) — primer intento de la cascada de OCR
        // en rag_pipeline.py, antes del fallback de Gemini vision.
        STIRLING_PDF_URL:          'http://127.0.0.1:8090',
      },
      // Subido de 800M — pyannote-audio (diarización, EVD-12) trae torch/torchaudio y
      // usa 1-2GB de RAM en inferencia; el VPS tiene sobra (26GB libres verificado
      // 2026-08-17). Las entrevistas formales son un flujo poco frecuente, no constante.
      max_memory_restart: '2500M',
      autorestart: true,
      watch: false,
    },
  ],
};
