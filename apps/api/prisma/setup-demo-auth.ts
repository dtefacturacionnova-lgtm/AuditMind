/**
 * Crea o sincroniza en Supabase Auth los usuarios demo que dejó el seed. SOLO contra una base y un Supabase locales.
 * La contraseña se toma de DEMO_PASSWORD: no se escribe en el repositorio.
 *
 *   PowerShell:  $env:DEMO_PASSWORD="una-clave-larga"; npx ts-node prisma/setup-demo-auth.ts
 */
import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertLocal } = require('../scripts/assert-local-db');

const EMAILS = ['cae@demo.cl', 'gerente@demo.cl', 'senior@demo.cl', 'auditor@demo.cl', 'auditor2@demo.cl'];

async function main() {
  assertLocal(['DATABASE_URL', 'DIRECT_URL', 'SUPABASE_URL']);
  const password = process.env.DEMO_PASSWORD ?? '';
  if (password.length < 12) throw new Error('Defina DEMO_PASSWORD con al menos 12 caracteres.');

  const prisma = new PrismaClient();
  const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  try {
    const { data } = await supabase.auth.admin.listUsers();
    for (const email of EMAILS) {
      const user = await prisma.user.findUnique({ where: { email }, select: { id: true, organizationId: true, role: true } });
      if (!user) { console.log(`${email}: no está en la base (corra el seed primero)`); continue; }

      const app_metadata = { organization_id: user.organizationId, role: user.role };
      let authId = data?.users.find((u) => u.email === email)?.id;
      if (authId) {
        await supabase.auth.admin.updateUserById(authId, { password, app_metadata });
      } else {
        const { data: created, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true, app_metadata });
        if (error || !created?.user) { console.log(`${email}: ${error?.message}`); continue; }
        authId = created.user.id;
      }
      await prisma.user.update({ where: { id: user.id }, data: { supabaseUserId: authId } });
      console.log(`${email}: sincronizado`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error.message); process.exit(1); });
