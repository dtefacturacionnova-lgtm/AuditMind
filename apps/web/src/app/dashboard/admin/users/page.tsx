'use client';

import { useState, useRef, Suspense } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  Search, UserPlus, Users, UserCheck, ShieldCheck,
  Trash2, ChevronLeft, ChevronRight, Loader2, AlertCircle, X, Mail,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { apiClient } from '@/lib/api-client';
import { useUser } from '@/hooks/useUser';
import { formatDate } from '@/lib/utils';
import { useJobPositions, useCostCenters, useUpdateUserAssignment } from '@/hooks/useCatalogs';

// ─── Types ────────────────────────────────────────────────────────────────────

interface OrgUser {
  id: string;
  name: string;
  email: string;
  role: string;
  /** La API devuelve `active` (campo de la tabla users); esta pantalla leía `isActive`, que no existe, y mostraba a todos como inactivos. */
  active: boolean;
  createdAt: string;
  avatarUrl?: string;
  /** Nunca confirmó su correo ni entró: la invitación sigue pendiente (se puede reenviar). */
  invitePending?: boolean;
  /** Solo para el Super Admin, que ve usuarios de todas las organizaciones. */
  organizationName?: string;
  _count?: { audits: number };
  /** Cargo y centro de costo vigentes (etiquetas de costeo y de reportes; no cambian permisos). */
  jobPositionId?: string | null;
  costCenterId?: string | null;
  jobPosition?: { id: string; name: string } | null;
  costCenter?: { id: string; code: string; name: string } | null;
}

interface UsersResponse {
  data: OrgUser[];
  meta: {
    total: number;
    page: number;
    totalPages: number;
  };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN:    'Super Admin',
  ADMIN:          'Administrador',
  CAE:            'CAE / Director',
  AUDIT_MANAGER:  'Gerente de Auditoría',
  SENIOR_AUDITOR: 'Auditor Senior',
  AUDITOR:        'Auditor',
  AUDITEE:        'Auditado (Portal)',
  READ_ONLY:      'Solo Lectura',
};

const ROLE_COLORS: Record<string, string> = {
  SUPER_ADMIN:    'bg-gray-900 text-white',
  ADMIN:          'bg-red-100 text-red-700',
  CAE:            'bg-gray-100 text-gray-700',
  AUDIT_MANAGER:  'bg-gray-100 text-gray-700',
  SENIOR_AUDITOR: 'bg-blue-100 text-blue-700',
  AUDITOR:        'bg-gray-100 text-gray-700',
  AUDITEE:        'bg-gray-100 text-gray-600',
  READ_ONLY:      'bg-gray-100 text-gray-600',
};

const ROLE_HIERARCHY: Record<string, number> = {
  SUPER_ADMIN:    100,
  ADMIN:          90,
  CAE:            80,
  AUDIT_MANAGER:  70,
  SENIOR_AUDITOR: 60,
  AUDITOR:        50,
  AUDITEE:        20,
  READ_ONLY:      10,
};

// Roles that can be assigned (excludes SUPER_ADMIN from the dropdown)
const ASSIGNABLE_ROLES = [
  'ADMIN',
  'CAE',
  'AUDIT_MANAGER',
  'SENIOR_AUDITOR',
  'AUDITOR',
  'AUDITEE',
  'READ_ONLY',
] as const;

// ─── Hooks ────────────────────────────────────────────────────────────────────

function useUsers(search?: string, page = 1, inactive = false) {
  const params = new URLSearchParams({ page: String(page), limit: '20' });
  if (search) params.set('search', search);
  if (inactive) params.set('inactive', 'true');

  return useQuery<UsersResponse>({
    queryKey: ['users', search, page, inactive],
    queryFn: () => apiClient.get<UsersResponse>(`/users?${params.toString()}`),
    staleTime: 30_000,
  });
}

function useUpdateUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, role }: { id: string; role: string }) =>
      apiClient.patch(`/users/${id}/role`, { role }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

function useDeactivateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/users/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

function useReactivateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.post(`/users/${id}/reactivate`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

function useInviteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: { email: string; name: string; role: string }) =>
      apiClient.post<OrgUser>('/auth/invite', dto),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

function useResendInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<{ resent: boolean; email: string }>(`/users/${id}/resend-invite`, {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function AvatarInitial({ name, avatarUrl }: { name: string; avatarUrl?: string }) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className="h-8 w-8 rounded-full object-cover flex-shrink-0"
      />
    );
  }
  const initial = name?.charAt(0).toUpperCase() ?? '?';
  // Deterministic color from name
  const colors = [
    'bg-blue-500', 'bg-nc-accent', 'bg-nc-accent', 'bg-emerald-500',
    'bg-nc-accent', 'bg-amber-500', 'bg-rose-500', 'bg-nc-accent',
  ];
  const idx = name.charCodeAt(0) % colors.length;
  return (
    <div className={`h-8 w-8 rounded-full ${colors[idx]} text-white text-xs font-bold flex items-center justify-center flex-shrink-0`}>
      {initial}
    </div>
  );
}

function RoleBadge({ role }: { role: string }) {
  const color = ROLE_COLORS[role] ?? 'bg-gray-100 text-gray-600';
  const label = ROLE_LABELS[role] ?? role;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-[3px] text-xs font-medium ${color}`}>
      {label}
    </span>
  );
}

function StatusBadge({ isActive }: { isActive: boolean }) {
  return isActive ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-xs font-medium bg-emerald-50 text-emerald-700">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      Activo
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-xs font-medium bg-gray-100 text-gray-500">
      <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
      Inactivo
    </span>
  );
}

function SkeletonRows() {
  return (
    <>
      {Array.from({ length: 5 }).map((_, i) => (
        <tr key={i} className="border-b border-gray-100">
          <td className="px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="h-8 w-8 rounded-full bg-gray-200 animate-pulse" />
              <div className="space-y-1.5">
                <div className="h-3 w-32 rounded bg-gray-200 animate-pulse" />
                <div className="h-2.5 w-44 rounded bg-gray-100 animate-pulse" />
              </div>
            </div>
          </td>
          <td className="px-4 py-3"><div className="h-5 w-28 rounded-full bg-gray-200 animate-pulse" /></td>
          <td className="px-4 py-3"><div className="h-7 w-40 rounded-lg bg-gray-100 animate-pulse" /></td>
          <td className="px-4 py-3"><div className="h-5 w-16 rounded-full bg-gray-100 animate-pulse" /></td>
          <td className="px-4 py-3"><div className="h-3 w-20 rounded bg-gray-100 animate-pulse" /></td>
          <td className="px-4 py-3"><div className="h-7 w-36 rounded-lg bg-gray-100 animate-pulse" /></td>
          <td className="px-4 py-3"><div className="h-7 w-7 rounded-lg bg-gray-100 animate-pulse" /></td>
        </tr>
      ))}
    </>
  );
}

function InviteUserModal({
  assignableRoles, onClose, onSuccess,
}: {
  assignableRoles: readonly string[];
  onClose: () => void;
  onSuccess: (email: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(assignableRoles.includes('AUDITOR') ? 'AUDITOR' : (assignableRoles[0] ?? ''));
  const invite = useInviteUser();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await invite.mutateAsync({ name: name.trim(), email: email.trim(), role });
      onSuccess(email.trim());
    } catch {
      // el mensaje de error ya queda expuesto vía invite.error más abajo
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-base font-bold text-gray-900">Invitar usuario</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-xs text-gray-500 mb-4">
          Le enviamos un correo de invitación — la persona define su propia contraseña, nadie más la ve.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Nombre completo</label>
            <input
              type="text"
              required
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Saúl Nerio"
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Correo electrónico</label>
            <input
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="nombre@empresa.com"
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">Rol</label>
            <select
              value={role}
              onChange={e => setRole(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text"
            >
              {assignableRoles.map(r => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </select>
          </div>

          {invite.isError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {(invite.error as Error).message || 'Error al enviar la invitación.'}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={invite.isPending || !name.trim() || !email.trim() || !role}
              className="flex items-center gap-1.5 bg-nc-accent text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-nc-accent-hover disabled:opacity-50 transition-colors"
            >
              {invite.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
              {invite.isPending ? 'Enviando…' : 'Enviar invitación'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Inner page (uses useSearchParams — must be inside Suspense) ───────────────

function UsersPageInner() {
  const { user: currentUser } = useUser();
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [search, setSearch] = useState(searchParams.get('q') ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [page, setPage] = useState(1);
  const [toastMsg, setToastMsg] = useState('');
  const [showInvite, setShowInvite] = useState(false);

  // Simple debounce via timeout ref
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleSearchChange(val: string) {
    setSearch(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedSearch(val);
      setPage(1);
    }, 350);
  }

  const [showInactive, setShowInactive] = useState(false);
  const { data, isLoading, isError } = useUsers(debouncedSearch || undefined, page, showInactive);
  const reactivate = useReactivateUser();
  const updateRole   = useUpdateUserRole();
  const deactivate   = useDeactivateUser();
  const resend       = useResendInvite();
  const assign       = useUpdateUserAssignment();
  const { data: jobPositions = [] } = useJobPositions();
  const { data: costCenters = [] } = useCostCenters();

  const users       = data?.data ?? [];
  const meta        = data?.meta;
  const total       = meta?.total ?? 0;
  const totalPages  = meta?.totalPages ?? 1;

  // Stats derived from current page data (best-effort; full stats need separate endpoint)
  const activeCount  = users.filter(u => u.active).length;
  const auditorCount = users.filter(u => u.role === 'AUDITOR' || u.role === 'SENIOR_AUDITOR').length;
  const managerCount = users.filter(u => u.role === 'AUDIT_MANAGER' || u.role === 'CAE').length;

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  }

  function canManageUser(targetRole: string): boolean {
    if (!currentUser) return false;
    const myLevel = ROLE_HIERARCHY[currentUser.role] ?? 0;
    const targetLevel = ROLE_HIERARCHY[targetRole] ?? 0;
    return myLevel > targetLevel;
  }

  function canAssignRole(role: string): boolean {
    if (!currentUser) return false;
    const myLevel = ROLE_HIERARCHY[currentUser.role] ?? 0;
    return (ROLE_HIERARCHY[role] ?? 0) < myLevel;
  }

  async function handleRoleChange(userId: string, newRole: string) {
    try {
      await updateRole.mutateAsync({ id: userId, role: newRole });
      showToast('Rol actualizado correctamente');
    } catch {
      showToast('Error al actualizar el rol');
    }
  }

  // Cargo y centro de costo: solo el Administrador (igual que el servidor). El Super Admin ve usuarios de otras organizaciones, cuyos
  // catálogos no son los suyos: ahí no se edita.
  const canAssign = !!currentUser && currentUser.role === 'ADMIN';

  async function handleAssign(userId: string, patch: { jobPositionId?: string | null; costCenterId?: string | null }) {
    try {
      await assign.mutateAsync({ id: userId, ...patch });
      showToast('Cargo y centro de costo actualizados');
    } catch (e) {
      showToast((e as Error).message || 'No se pudo actualizar el cargo o el centro de costo');
    }
  }

  // Reenviar la invitación: CAE o superior (igual que invitar).
  const canResend = !!currentUser && (ROLE_HIERARCHY[currentUser.role] ?? 0) >= ROLE_HIERARCHY.CAE;

  async function handleResend(userId: string, email: string) {
    try {
      await resend.mutateAsync(userId);
      showToast(`Invitación reenviada a ${email}`);
    } catch (e) {
      showToast((e as Error).message || 'No se pudo reenviar la invitación');
    }
  }

  async function handleDeactivate(userId: string, userName: string) {
    // Lo que queda sin responsable se muestra antes de confirmar; si no se puede consultar, se confirma igual.
    const work = await apiClient
      .get<{ audits: number; findings: number; actions: number; tasks: number }>(`/users/${userId}/assigned-work`)
      .catch(() => null);
    const pending = work
      ? ([[work.audits, 'auditorías que lidera'], [work.findings, 'hallazgos a su cargo'], [work.actions, 'acciones de hallazgos'], [work.tasks, 'tareas']] as const)
        .filter(([n]) => n > 0).map(([n, label]) => `• ${n} ${label}`).join('\n')
      : '';
    const warning = pending ? `\n\nTiene trabajo abierto que conviene reasignar primero:\n${pending}` : '';
    if (!window.confirm(`¿Desactivar a "${userName}"? El usuario perderá acceso al sistema. Podrá reactivarlo desde «Ver desactivados».${warning}`)) return;
    try {
      await deactivate.mutateAsync(userId);
      showToast('Usuario desactivado correctamente');
    } catch {
      showToast('Error al desactivar el usuario');
    }
  }

  async function handleReactivate(userId: string, userName: string) {
    try {
      await reactivate.mutateAsync(userId);
      showToast(`${userName} vuelve a tener acceso`);
    } catch (e) {
      showToast((e as Error).message || 'No se pudo reactivar el usuario');
    }
  }

  return (
    <div className="flex flex-col h-full">
      <Header title="Usuarios" />

      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-5 max-w-7xl mx-auto w-full">

        {/* Page heading + actions */}
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Gestión de Usuarios</h1>
            <p className="text-sm text-gray-500 mt-0.5">
              Administra roles y acceso de los miembros de la organización
            </p>
          </div>
          <div className="flex items-center gap-3">
            {/* Search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={e => handleSearchChange(e.target.value)}
                placeholder="Buscar por nombre o email…"
                className="pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text w-64 bg-white"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs text-gray-600 whitespace-nowrap">
              <input type="checkbox" checked={showInactive} onChange={e => { setShowInactive(e.target.checked); setPage(1); }} />
              Ver desactivados
            </label>
            {/* Invite button */}
            <button
              onClick={() => setShowInvite(true)}
              className="flex items-center gap-2 bg-nc-accent text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-nc-accent-hover transition-colors"
            >
              <UserPlus className="h-4 w-4" />
              Invitar usuario
            </button>
          </div>
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-50 rounded-lg">
                <Users className="h-4 w-4 text-nc-text" />
              </div>
              <div>
                <p className="text-xs text-gray-500">Total usuarios</p>
                <p className="text-xl font-bold text-gray-900">{isLoading ? '—' : total}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-50 rounded-lg">
                <UserCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <div>
                <p className="text-xs text-gray-500">Activos (página)</p>
                <p className="text-xl font-bold text-gray-900">{isLoading ? '—' : activeCount}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-gray-50 rounded-lg">
                <ShieldCheck className="h-4 w-4 text-gray-600" />
              </div>
              <div>
                <p className="text-xs text-gray-500">Auditores</p>
                <p className="text-xl font-bold text-gray-900">{isLoading ? '—' : auditorCount}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-gray-50 rounded-lg">
                <ShieldCheck className="h-4 w-4 text-gray-600" />
              </div>
              <div>
                <p className="text-xs text-gray-500">Gerentes / CAE</p>
                <p className="text-xl font-bold text-gray-900">{isLoading ? '—' : managerCount}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Table card */}
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          {isError ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
              <AlertCircle className="h-10 w-10 text-red-400" />
              <p className="text-sm font-medium text-gray-700">Error al cargar los usuarios</p>
              <button
                onClick={() => qc.invalidateQueries({ queryKey: ['users'] })}
                className="text-sm text-nc-text hover:underline"
              >
                Reintentar
              </button>
            </div>
          ) : (
            <>
              {/* Table header */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px]">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                        Usuario
                      </th>
                      <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                        Rol
                      </th>
                      <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                        Cargo / Centro de costo
                      </th>
                      <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                        Estado
                      </th>
                      <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                        Registrado
                      </th>
                      <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                        Cambiar rol
                      </th>
                      <th className="px-4 py-2.5 w-12" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {isLoading ? (
                      <SkeletonRows />
                    ) : users.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-16 text-center">
                          <Users className="h-10 w-10 text-gray-300 mx-auto mb-3" />
                          <p className="text-sm text-gray-500 font-medium">
                            {debouncedSearch
                              ? `Sin resultados para "${debouncedSearch}"`
                              : 'No hay usuarios en esta organización'}
                          </p>
                        </td>
                      </tr>
                    ) : (
                      users.map(u => {
                        const isSelf     = u.id === currentUser?.id;
                        const canManage  = canManageUser(u.role) && !isSelf;
                        const isPending  = updateRole.isPending || deactivate.isPending;

                        return (
                          <tr
                            key={u.id}
                            className={`group transition-colors hover:bg-gray-50/60 ${!u.active ? 'opacity-60' : ''}`}
                          >
                            {/* Name + email */}
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-3">
                                <AvatarInitial name={u.name} avatarUrl={u.avatarUrl} />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-gray-900 truncate leading-tight">
                                    {u.name}
                                    {isSelf && (
                                      <span className="ml-1.5 text-xs font-normal text-gray-400">(tú)</span>
                                    )}
                                  </p>
                                  <p className="text-xs text-gray-400 truncate leading-tight mt-0.5">
                                    {u.email}
                                  </p>
                                  {u.organizationName && (
                                    <p className="text-[11px] text-gray-500 truncate leading-tight mt-0.5">{u.organizationName}</p>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Role badge */}
                            <td className="px-4 py-3">
                              <RoleBadge role={u.role} />
                              {u._count && u._count.audits > 0 && (
                                <p className="text-[11px] text-gray-400 mt-0.5">
                                  {u._count.audits} auditoría{u._count.audits !== 1 ? 's' : ''}
                                </p>
                              )}
                            </td>

                            {/* Cargo y centro de costo */}
                            <td className="px-4 py-3">
                              {canAssign && u.active && !u.organizationName ? (
                                <div className="space-y-1">
                                  <select
                                    aria-label={`Cargo de ${u.name}`}
                                    value={u.jobPositionId ?? ''}
                                    disabled={assign.isPending}
                                    onChange={e => handleAssign(u.id, { jobPositionId: e.target.value || null })}
                                    className="block w-full max-w-[200px] text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text disabled:opacity-50"
                                  >
                                    <option value="">Sin cargo</option>
                                    {u.jobPosition && !jobPositions.some(j => j.id === u.jobPosition!.id) && <option value={u.jobPosition.id}>{u.jobPosition.name} (desactivado)</option>}
                                    {jobPositions.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
                                  </select>
                                  <select
                                    aria-label={`Centro de costo de ${u.name}`}
                                    value={u.costCenterId ?? ''}
                                    disabled={assign.isPending}
                                    onChange={e => handleAssign(u.id, { costCenterId: e.target.value || null })}
                                    className="block w-full max-w-[200px] text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text disabled:opacity-50"
                                  >
                                    <option value="">Sin centro de costo</option>
                                    {u.costCenter && !costCenters.some(c => c.id === u.costCenter!.id) && <option value={u.costCenter.id}>{u.costCenter.code} · {u.costCenter.name} (desactivado)</option>}
                                    {costCenters.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                                  </select>
                                </div>
                              ) : (
                                <div className="text-xs leading-tight">
                                  <p className={u.jobPosition ? 'text-gray-700' : 'text-gray-300 italic'}>{u.jobPosition?.name ?? 'Sin cargo'}</p>
                                  <p className={`mt-0.5 ${u.costCenter ? 'text-gray-500' : 'text-gray-300 italic'}`}>{u.costCenter ? `${u.costCenter.code} · ${u.costCenter.name}` : 'Sin centro de costo'}</p>
                                </div>
                              )}
                            </td>

                            {/* Status */}
                            <td className="px-4 py-3">
                              <StatusBadge isActive={u.active} />
                              {u.invitePending && u.active && (
                                <p className="mt-1 inline-flex items-center gap-1 rounded-[3px] bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700" title="Todavía no aceptó la invitación ni entró al sistema">
                                  <Mail className="h-3 w-3" /> Invitación pendiente
                                </p>
                              )}
                            </td>

                            {/* Created date */}
                            <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">
                              {formatDate(u.createdAt)}
                            </td>

                            {/* Role change select */}
                            <td className="px-4 py-3">
                              {canManage ? (
                                <select
                                  defaultValue={u.role}
                                  disabled={isPending || !u.active}
                                  onChange={e => handleRoleChange(u.id, e.target.value)}
                                  className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-nc-text/20 focus:border-nc-text disabled:opacity-50 disabled:cursor-not-allowed max-w-[180px]"
                                >
                                  {ASSIGNABLE_ROLES.filter(r => canAssignRole(r)).map(r => (
                                    <option key={r} value={r}>
                                      {ROLE_LABELS[r]}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-xs text-gray-300 italic">Sin permiso</span>
                              )}
                            </td>

                            {/* Reenviar invitación + desactivar */}
                            <td className="px-4 py-3">
                              {canResend && canManage && u.active && u.invitePending && (
                                <button
                                  onClick={() => handleResend(u.id, u.email)}
                                  disabled={resend.isPending}
                                  title="Reenviar la invitación por correo"
                                  className="mb-1 inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-200 px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                                >
                                  {resend.isPending && resend.variables === u.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mail className="h-3 w-3" />}
                                  Reenviar invitación
                                </button>
                              )}
                              {canManage && !u.active ? (
                                <button
                                  onClick={() => handleReactivate(u.id, u.name)}
                                  disabled={reactivate.isPending}
                                  className="whitespace-nowrap rounded-lg border border-gray-200 px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                                >
                                  Reactivar
                                </button>
                              ) : canManage && u.active ? (
                                <button
                                  onClick={() => handleDeactivate(u.id, u.name)}
                                  disabled={isPending}
                                  title="Desactivar usuario"
                                  className="p-1.5 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-all disabled:opacity-50"
                                >
                                  {deactivate.isPending ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                </button>
                              ) : (
                                <div className="h-7 w-7" />
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100">
                  <p className="text-xs text-gray-500">
                    Página {page} de {totalPages} · {total} usuarios en total
                  </p>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      disabled={page <= 1}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Anterior
                    </button>

                    {/* Page numbers (show at most 5 around current) */}
                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter(n => Math.abs(n - page) <= 2)
                      .map(n => (
                        <button
                          key={n}
                          onClick={() => setPage(n)}
                          className={`px-3 py-1.5 text-xs rounded-lg border transition-colors ${
                            n === page
                              ? 'bg-nc-accent text-white border-nc-text'
                              : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                          }`}
                        >
                          {n}
                        </button>
                      ))}

                    <button
                      onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                      disabled={page >= totalPages}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Siguiente
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Invite modal */}
      {showInvite && (
        <InviteUserModal
          assignableRoles={ASSIGNABLE_ROLES.filter(r => canAssignRole(r))}
          onClose={() => setShowInvite(false)}
          onSuccess={(email) => {
            setShowInvite(false);
            showToast(`Invitación enviada a ${email} — recibirá un correo para crear su contraseña.`);
          }}
        />
      )}

      {/* Toast */}
      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 bg-gray-900 text-white text-sm rounded-xl shadow-lg animate-fade-in">
          {toastMsg}
        </div>
      )}
    </div>
  );
}

// ─── Page export (wraps inner in Suspense for useSearchParams) ────────────────

export default function UsersPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col h-full">
          <Header title="Usuarios" />
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        </div>
      }
    >
      <UsersPageInner />
    </Suspense>
  );
}
