import {
  AlertTriangle,
  BadgeCheck,
  BadgeDollarSign,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  DollarSign,
  FileText,
  FolderOpen,
  Gauge,
  Globe,
  Handshake,
  Landmark,
  LayoutDashboard,
  Leaf,
  Library,
  LineChart,
  ListChecks,
  ListTree,
  Plug,
  ServerCrash,
  Settings,
  ShieldAlert,
  ShieldBan,
  Stamp,
  Target,
  TrendingUp,
  Upload,
  Users2,
  Wallet,
} from 'lucide-react';
import type { ElementType } from 'react';
import type { AuditModality } from '@/contexts/OrganizationContext';

/**
 * Menú de navegación de la aplicación: el árbol de opciones y el filtro que decide qué ve cada persona (modalidad Interna/Externa, rol,
 * SUPER_ADMIN y plan). Lo comparten la barra superior (`TopNav`) y la barra lateral anterior (`Sidebar`), de modo que las opciones no
 * pueden diferir entre una y otra. `nav-config.spec.ts` lo compara contra `__fixtures__/nav-golden.json`, el registro congelado de las
 * 48 opciones que existían al rediseñar la navegación: una opción quitada, renombrada, movida o con otro permiso rompe la prueba.
 */

export interface NavItem {
  label: string;
  href?: string;
  icon: ElementType;
  phase?: string;
  children?: NavItem[];
  badge?: string;
  disabled?: boolean;
  /** Restringe la visibilidad del grupo a una modalidad de auditoría específica.
   *  Sin este campo, el item siempre es visible (comportamiento actual). */
  module?: 'INTERNAL' | 'EXTERNAL';
  /** Solo visible para el rol SUPER_ADMIN (administración de la plataforma, no de una organización). */
  superAdminOnly?: boolean;
  /** Solo se muestra cuando el plan aplica a la sesión (cumplimiento en OBSERVE/ENFORCE y suscripción no exenta): con el interruptor apagado el menú queda como siempre. */
  planOnly?: boolean;
  /** Visible desde este rol hacia arriba (misma jerarquía que el RolesGuard del API). */
  minRole?: 'AUDIT_MANAGER' | 'CAE' | 'ADMIN';
  /** Explicación de una línea — se muestra como tooltip al pasar el mouse. */
  hint?: string;
}

export const ROLE_RANK: Record<string, number> = {
  SUPER_ADMIN: 100, ADMIN: 90, CAE: 80, AUDIT_MANAGER: 70, SENIOR_AUDITOR: 60, AUDITOR: 50, AUDITEE: 20, READ_ONLY: 10,
};

export const NAV_ITEMS: NavItem[] = [
  {
    label: 'Dashboard',
    href: '/dashboard',
    icon: LayoutDashboard,
  },
  // ── Cartera (CRM de Auditoría Externa) — solo el pipeline comercial puro.
  // Capacidad y Rentabilidad se movieron a "Horas y Rentabilidad": esos datos
  // (TimeEntry, UserAvailabilityProfile) aplican igual a Auditoría Interna, no
  // tenía sentido encerrarlos solo para Externa.
  {
    label: 'Cartera',
    icon: Handshake,
    module: 'EXTERNAL',
    children: [
      { label: 'Cartera de Clientes', href: '/dashboard/portfolio', icon: Handshake, minRole: 'AUDIT_MANAGER', hint: 'Prospectos, aceptación, propuestas, cartas de compromiso y encargos' },
      { label: 'Cobranza', href: '/dashboard/collections', icon: Wallet, minRole: 'AUDIT_MANAGER', hint: 'Facturas por cobrar, cobros recibidos y retenciones' },
    ],
  },
  // ── Planificación Anual ───────────────────────────────────────────────────
  {
    label: 'Planificación Anual',
    icon: CalendarDays,
    module: 'INTERNAL',
    children: [
      { label: 'Plan Estratégico',          href: '/dashboard/strategic',   icon: Target },
      { label: 'Universo de Auditoría',     href: '/dashboard/universe',    icon: Globe },
      { label: 'Banco de Proyectos',        href: '/dashboard/projects',    icon: ClipboardList },
      { label: 'Plan Anual',                href: '/dashboard/plans',       icon: CalendarDays },
    ],
  },
  // ── Ejecución del Plan Anual ──────────────────────────────────────────────
  // "Ejecución" como grupo global confundía con la fase de ejecución de una
  // auditoría específica. Ahora refleja la ejecución del PLAN ANUAL completo.
  // Los Papeles de Trabajo se gestionan DENTRO de cada Proyecto de Auditoría.
  {
    label: 'Ejecución del Plan Anual',
    icon: Briefcase,
    children: [
      { label: 'Proyectos de Auditoría', href: '/dashboard/audits',         icon: FolderOpen },
      { label: 'Vista Global de Papeles', href: '/dashboard/working-papers', icon: FileText },
    ],
  },
  // ── Seguimiento ───────────────────────────────────────────────────────────
  {
    label: 'Seguimiento',
    icon: TrendingUp,
    children: [
      { label: 'Hallazgos',              href: '/dashboard/findings',      icon: AlertTriangle },
      { label: 'Portal Auditado (PBC)',   href: '/dashboard/pbc',           icon: Upload },
      { label: 'Confirmaciones Ext.',    href: '/dashboard/confirmations', icon: BadgeCheck },
    ],
  },
  // ── Horas y Rentabilidad ──────────────────────────────────────────────────
  // Grupo unificado: antes estas pantallas vivían repartidas entre "Captura de
  // Horas", "Cartera" (solo Externa) y "Administración" — se consolidan aquí
  // porque todas comparten la misma base de datos (TimeEntry, AuditTeam,
  // UserAvailabilityProfile/UserCostProfile) y aplican por igual a Interna y
  // Externa. Sin `module`: siempre visible.
  {
    label: 'Horas y Rentabilidad',
    icon: Wallet,
    children: [
      { label: 'Captura de Horas',       href: '/dashboard/timesheet',              icon: Clock },
      { label: 'Cierre de Horas',        href: '/dashboard/timesheet/close',        icon: ClipboardCheck, minRole: 'AUDIT_MANAGER', hint: 'El gerente revisa y cierra el mes de cada persona' },
      { label: 'Reporte Consolidado',    href: '/dashboard/timesheet/report',       icon: BarChart3 },
      { label: 'Asistencia',             href: '/dashboard/timesheet/attendance',   icon: CalendarCheck },
      { label: 'Mi Utilización',         href: '/dashboard/my-utilization',         icon: Gauge },
      { label: 'Dashboard de la Firma',  href: '/dashboard/firm-hours',             icon: Wallet },
      { label: 'Rentabilidad',           href: '/dashboard/portfolio/profitability', icon: LineChart },
      { label: 'Capacidad del Equipo',   href: '/dashboard/portfolio/capacity',      icon: CalendarClock },
      { label: 'Programa de Encargos',   href: '/dashboard/portfolio/program',       icon: ClipboardCheck, minRole: 'AUDIT_MANAGER', hint: 'Horas comprometidas por encargo y por persona contra la capacidad del año' },
      { label: 'Calendario y Capacidad', href: '/dashboard/admin/firm-calendar',     icon: CalendarClock },
      { label: 'Costeo y Tarifas',       href: '/dashboard/admin/cost-profiles',     icon: DollarSign },
      { label: 'Tareas Administrativas', href: '/dashboard/admin-tasks',             icon: CheckSquare },
    ],
  },
  {
    label: 'Riesgos y Controles',
    icon: ShieldAlert,
    children: [
      { label: 'Evaluación de Riesgos', href: '/dashboard/risks', icon: ShieldAlert },
    ],
  },
  {
    label: 'Reportería e IA',
    icon: Bot,
    children: [
      { label: 'Motor IA — Agentes', href: '/dashboard/ai', icon: Bot },
      { label: 'Notario PDF', href: '/dashboard/pdf-tools', icon: Stamp },
      { label: 'Reportes', href: '/dashboard/reports', icon: FileText },
      { label: 'Notificaciones', href: '/dashboard/notifications', icon: Bell },
      { label: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Gobierno',
    icon: Users2,
    children: [
      { label: 'Comité de Auditoría', href: '/dashboard/committee', icon: Users2 },
      { label: 'QAIP y Calidad', href: '/dashboard/qaip', icon: BadgeCheck },
      { label: 'ESG / Sostenibilidad', href: '/dashboard/esg', icon: Leaf, phase: 'Fase 6' },
      { label: 'BCP / DRP', href: '/dashboard/bcp', icon: ServerCrash, phase: 'Fase 5' },
    ],
  },
  {
    label: 'Administración',
    icon: Settings,
    children: [
      { label: 'Mi organización', href: '/dashboard/admin/organization', icon: Building2, hint: 'Perfil de TU organización: nombre, color, logo y módulos (Interna / Externa).' },
      { label: 'Organizaciones', href: '/dashboard/admin/organizations', icon: Landmark, superAdminOnly: true, hint: 'Todas las organizaciones de la plataforma (despachos o empresas). No es una por cliente.' },
      { label: 'Mi plan', href: '/dashboard/billing', icon: CreditCard, minRole: 'ADMIN', planOnly: true, hint: 'Tu plan, su vigencia, tus usuarios, límites y módulos incluidos.' },
      { label: 'Planes y suscripciones', href: '/dashboard/admin/billing', icon: BadgeDollarSign, superAdminOnly: true, hint: 'Planes y precios, suscripciones de cada organización y el interruptor de cumplimiento (solo plataforma).' },
      { label: 'Usuarios', href: '/dashboard/admin/users', icon: Users2, hint: 'Las personas de tu organización: invitar, cambiar rol, desactivar.' },
      { label: 'Catálogos Generales', href: '/dashboard/admin/catalogs', icon: ListTree, hint: 'Tipos de entidad y categorías de proceso propios de tu organización.' },
      { label: 'Plantillas de Índice', href: '/dashboard/admin/index-templates', icon: FolderOpen, hint: 'Estructura de fases y carpetas del expediente de cada auditoría.' },
      { label: 'Plantillas de Auditoría', href: '/dashboard/admin/audit-templates', icon: ClipboardList, hint: 'Qué papeles de trabajo se crean solos al iniciar un encargo, según su tipo.' },
      { label: 'Biblioteca de Contenido', href: '/dashboard/admin/content-library', icon: Library, hint: 'Procedimientos y preguntas COSO reutilizables que alimentan los papeles.' },
      { label: 'Plantillas de Requerimientos', href: '/dashboard/admin/pbc-templates', icon: ListChecks, hint: 'Las listas estándar de requerimientos de información que tu despacho pide a sus clientes.' },
      { label: 'Biblioteca por Papel', href: '/dashboard/admin/paper-library', icon: Library, hint: 'Procedimientos con desarrollo modelo que cada papel sugiere sin gastar IA: los del sistema y los de tu organización.' },
      { label: 'Conectores de Datos', href: '/dashboard/admin/data-sources', icon: Plug, hint: 'Conexión con SAP, APIs REST y carga de archivos para los análisis CAATs.' },
      { label: 'Listas de Sanciones', href: '/dashboard/admin/watchlists', icon: ShieldBan, hint: 'OFAC, ONU y UK para el screening de PLD — la misma para todas las organizaciones.' },
      { label: 'Base de Conocimiento', href: '/dashboard/admin/knowledge', icon: BookOpen, hint: 'Leyes, normas y guías que consultan los especialistas de IA.' },
      { label: 'Configuración', href: '/dashboard/admin/settings', icon: Settings, hint: 'Tu perfil, preferencias de IA y notificaciones (solo te afecta a ti).' },
    ],
  },
];

/**
 * Filtra los grupos de navegación según la modalidad de auditoría de la organización.
 * - `undefined` (aún cargando) o `'BOTH'` → no filtra nada (evita parpadeo mientras carga).
 * - `'INTERNAL'` → excluye los items etiquetados `module: 'EXTERNAL'`.
 * - `'EXTERNAL'` → excluye los items etiquetados `module: 'INTERNAL'`.
 */
export function getVisibleNavItems(
  items: NavItem[],
  modality: AuditModality | undefined,
  role: string | undefined,
): NavItem[] {
  const excluded: AuditModality | null =
    modality === 'INTERNAL' ? 'EXTERNAL' : modality === 'EXTERNAL' ? 'INTERNAL' : null;

  const filter = (list: NavItem[]): NavItem[] =>
    list
      .filter((item) => !(excluded && item.module === excluded))
      .filter((item) => !item.superAdminOnly || role === 'SUPER_ADMIN')
      .filter((item) => !item.minRole || (ROLE_RANK[role ?? ''] ?? 0) >= ROLE_RANK[item.minRole])
      .map((item) => (item.children ? { ...item, children: filter(item.children) } : item));

  return filter(items);
}
