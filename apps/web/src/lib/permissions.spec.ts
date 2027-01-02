import { readFileSync } from 'fs';
import { join } from 'path';
import { NAV_ITEMS, type NavItem } from '@/components/layout/nav-config';
import { missingRoleFor, missingRoleForPath, roleForPath, whoCan } from './permissions';
import { ROLE_RANK, atLeast } from './roles';

const api = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'api', 'src', ...p), 'utf-8').replace(/\r\n/g, '\n');
/** Rol del `@Roles` que sigue a `@Get('ruta')` en un controlador de la API. */
const apiRole = (file: string, verb: string, route: string) => {
  const text = api(...file.split('/'));
  const at = text.indexOf(`@${verb}(${route ? `'${route}'` : ''})`);
  expect({ file, route, found: at >= 0 }).toEqual({ file, route, found: true });
  return /@Roles\(UserRole\.(\w+)/.exec(text.slice(at))?.[1];
};

describe('permisos de pantallas y botones', () => {
  it('la jerarquía es la del servidor', () => {
    const guard = api('common', 'guards', 'roles.guard.ts');
    for (const [role, rank] of Object.entries(ROLE_RANK)) expect(guard).toContain(`${role}: ${rank}`);
  });
  it('cada pantalla pide el mismo puesto que su consulta en la API', () => {
    expect(roleForPath('/dashboard/committee')).toBe(apiRole('committee/committee.controller.ts', 'Get', 'dashboard'));
    expect(roleForPath('/dashboard/firm-hours')).toBe(apiRole('capacity/capacity.controller.ts', 'Get', 'firm-dashboard'));
    expect(roleForPath('/dashboard/admin/cost-profiles')).toBe(apiRole('capacity/capacity.controller.ts', 'Get', 'cost-profiles'));
    expect(roleForPath('/dashboard/portfolio/capacity')).toBe(apiRole('capacity/capacity.controller.ts', 'Get', 'availability-profiles'));
    expect(roleForPath('/dashboard/admin/users')).toBe(apiRole('users/users.controller.ts', 'Get', ''));
    expect(roleForPath('/dashboard/admin/watchlists')).toBe(apiRole('watchlists/watchlists.controller.ts', 'Get', 'sync-status'));
    expect(roleForPath('/dashboard/audits/new')).toBe(apiRole('audits/audits.controller.ts', 'Post', ''));
  });
  it('un Auditor ve con candado lo que es de gerencia, y abre lo suyo', () => {
    expect(missingRoleForPath('AUDITOR', '/dashboard/committee')).toBe('AUDIT_MANAGER');
    expect(missingRoleForPath('AUDIT_MANAGER', '/dashboard/portfolio/profitability')).toBe('CAE');
    expect(missingRoleForPath('AUDIT_MANAGER', '/dashboard/portfolio/clients/1')).toBeNull();
    for (const p of ['/dashboard', '/dashboard/audits', '/dashboard/audits/newsletter', '/dashboard/audits/1', '/dashboard/findings', '/dashboard/timesheet']) expect(missingRoleForPath('AUDITOR', p)).toBeNull();
  });
  it('sin saber todavía quién es, no pone candados', () => {
    expect(missingRoleForPath(undefined, '/dashboard/committee')).toBeNull();
    expect(missingRoleFor(undefined, 'createAudit')).toBeNull();
  });
  it('los botones: aprobar hallazgos es del gerente; respaldar, del director', () => {
    expect(missingRoleFor('SENIOR_AUDITOR', 'decideFinding')).toBe('AUDIT_MANAGER');
    expect(missingRoleFor('AUDIT_MANAGER', 'decideFinding')).toBeNull();
    expect(missingRoleFor('AUDIT_MANAGER', 'downloadBackup')).toBe('CAE');
    expect(missingRoleFor('CAE', 'replaceOrDeleteAudit')).toBe('ADMIN');
    expect(whoCan('AUDIT_MANAGER')).toBe('Gerente de Auditoría o un puesto superior');
  });
  it('lo que el menú ya reserva con `minRole` pide al menos ese puesto al abrirlo por la dirección', () => {
    const all = (list: NavItem[]): NavItem[] => list.flatMap((i) => [i, ...all(i.children ?? [])]);
    for (const item of all(NAV_ITEMS).filter((i) => i.minRole && i.href && i.href !== '/dashboard/billing')) {
      expect({ href: item.href, ok: atLeast(roleForPath(item.href) ?? 'READ_ONLY', item.minRole!) }).toEqual({ href: item.href, ok: true });
    }
  });
});
