import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { loginPath } from '@/lib/after-login';
import { redirectTo } from '@/lib/relative-redirect';
import { safeAfterLoginPath } from '@/lib/safe-redirect';


// Páginas públicas para externos (firma por enlace, verificación, portal PBC y precios): no usan la sesión de Nova-AudiTech.
// Se salta Supabase por completo (ni consulta de usuario ni cookies de sesión en una página que abre un tercero).
const PUBLIC_SIGNATURE_PATHS = ['/firmar', '/verificar', '/portal', '/precios'];

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (PUBLIC_SIGNATURE_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options as any),
          );
        },
      },
    },
  );

  const { data: { user } } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;

  // Ruta de login: si ya tiene sesión, va a donde iba o al tablero (ahí está «Me toca a mí» para todos)
  if (pathname === '/login') {
    if (user) {
      // El auditado no entra al panel: mandarlo ahí daría vueltas sin fin
      if (user.app_metadata?.role === 'AUDITEE') return redirectTo(request, '/portal-redirect');
      return redirectTo(request, safeAfterLoginPath(request.nextUrl.searchParams.get('next')));
    }
    return response;
  }

  // Rutas protegidas /dashboard/*
  if (pathname.startsWith('/dashboard')) {
    if (!user) {
      return redirectTo(request, loginPath(pathname + request.nextUrl.search));
    }

    // AUDITEE no tiene acceso al dashboard principal
    const role = (user.app_metadata?.role as string) ?? '';
    if (role === 'AUDITEE') {
      return redirectTo(request, '/login');
    }
  }

  return response;
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/login',
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
