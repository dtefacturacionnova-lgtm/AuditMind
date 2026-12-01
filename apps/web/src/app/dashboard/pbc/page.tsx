'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Upload, Search, ChevronRight, Clock, CheckCircle2,
  XCircle, AlertTriangle, Plus, Send, Copy, Check,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import {
  usePbcRequestsForOrg, usePbcRequestsForAudit, useCreatePbcRequest, usePbcNoticesStatus, usePortalLink, PBC_STATUS_CONFIG,
  type PbcStatus, type CreatePbcData,
} from '@/hooks/usePbc';
import { useAudit, useAudits } from '@/hooks/useAudits';
import { formatDate } from '@/lib/utils';

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '',          label: 'Todos los estados' },
  { value: 'PENDING',   label: 'Pendiente' },
  { value: 'SUBMITTED', label: 'Enviada' },
  { value: 'ACCEPTED',  label: 'Aceptada' },
  { value: 'REJECTED',  label: 'Rechazada' },
  { value: 'OVERDUE',   label: 'Vencida' },
];

// ─── Modal: Crear solicitud PBC ───────────────────────────────────────────────
function CreatePbcModal({
  open,
  onClose,
  fixedAuditId,
}: {
  open: boolean;
  onClose: () => void;
  /** Auditoría de la dirección (`?auditId=`): si viene, no se pregunta y se muestra su nombre. */
  fixedAuditId?: string;
}) {
  const [form, setForm] = useState<CreatePbcData>({
    auditId:          '',
    title:            '',
    description:      '',
    assignedToEmail:  '',
    assignedToName:   '',
    dueDate:          '',
    sendInvite:       false,
    clientNoticesEnabled: true,
  });
  // Si el equipo pidió enviar la invitación, el resultado se muestra antes de cerrar: «no salió» no puede pasar desapercibido.
  const [inviteFailed, setInviteFailed] = useState(false);
  const create = useCreatePbcRequest();
  const noticesStatus = usePbcNoticesStatus(open);
  const fixedAudit = useAudit(fixedAuditId ?? '');
  const audits = useAudits({ limit: 100 });
  const auditId = fixedAuditId || form.auditId;

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await create.mutateAsync({ ...form, auditId });
      setForm({ auditId: '', title: '', description: '', assignedToEmail: '', assignedToName: '', dueDate: '', sendInvite: false, clientNoticesEnabled: true });
      if (form.sendInvite && !created.inviteSent) { setInviteFailed(true); return; }
      onClose();
    } catch (err) {
      // error shown inline
    }
  };

  const field = (label: string, node: React.ReactNode) => (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-gray-600">{label}</label>
      {node}
    </div>
  );

  const inputCls = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

  if (inviteFailed) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
        <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl p-6 mx-4" role="alert">
          <h2 className="text-base font-semibold text-gray-800 mb-2">La solicitud se creó, pero el correo no salió</h2>
          <p className="text-sm text-gray-600 mb-4">
            No se pudo enviar la invitación al auditado. La solicitud existe: copia el enlace desde el listado y envíaselo tú, o vuelve a intentarlo más tarde.
          </p>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => { setInviteFailed(false); onClose(); }}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              Entendido
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl p-6 mx-4">
        <h2 className="text-base font-semibold text-gray-800 mb-4">Nueva solicitud PBC</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          {fixedAuditId
            ? field('Auditoría',
                <p className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
                  {fixedAudit.data?.title ?? (fixedAudit.isError ? 'No se pudo cargar la auditoría' : 'Cargando…')}
                </p>
              )
            : field('Auditoría *',
                <select
                  required
                  value={form.auditId}
                  onChange={e => setForm(p => ({ ...p, auditId: e.target.value }))}
                  className={inputCls + ' bg-white'}
                >
                  <option value="">{audits.isLoading ? 'Cargando auditorías…' : 'Elige la auditoría'}</option>
                  {(audits.data?.data ?? []).map(a => (
                    <option key={a.id} value={a.id}>{a.title}</option>
                  ))}
                </select>
              )}
          {field('Título de la solicitud *',
            <input
              required
              value={form.title}
              onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
              placeholder="ej. Estados financieros 2025"
              className={inputCls}
            />
          )}
          {field('Descripción',
            <textarea
              rows={2}
              value={form.description}
              onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
              placeholder="Detalle qué documentación se requiere..."
              className={inputCls + ' resize-none'}
            />
          )}
          <div className="grid grid-cols-2 gap-3">
            {field('Email del auditado *',
              <input
                required
                type="email"
                value={form.assignedToEmail}
                onChange={e => setForm(p => ({ ...p, assignedToEmail: e.target.value }))}
                placeholder="contacto@empresa.cl"
                className={inputCls}
              />
            )}
            {field('Nombre',
              <input
                value={form.assignedToName}
                onChange={e => setForm(p => ({ ...p, assignedToName: e.target.value }))}
                placeholder="María González"
                className={inputCls}
              />
            )}
          </div>
          {field('Fecha límite *',
            <input
              required
              type="date"
              value={form.dueDate}
              onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))}
              className={inputCls}
            />
          )}

          <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-3">
            <label className="flex items-start gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={!!form.sendInvite}
                onChange={e => setForm(p => ({ ...p, sendInvite: e.target.checked }))}
                className="mt-0.5"
              />
              <span>Enviar ahora al auditado el correo con el enlace del portal<span className="block text-xs text-gray-500">Si no, copia el enlace desde el listado y envíalo tú.</span></span>
            </label>
            <label className="flex items-start gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={form.clientNoticesEnabled !== false}
                onChange={e => setForm(p => ({ ...p, clientNoticesEnabled: e.target.checked }))}
                className="mt-0.5"
              />
              <span>Avisar al auditado por correo de respuestas y vencimientos<span className="block text-xs text-gray-500">Recordatorios 7, 3 y 0 días antes de la fecha límite y 3 días después, y aviso cuando el equipo responde o rechaza. Los correos no llevan el contenido: solo invitan a entrar al portal.</span></span>
            </label>
            {noticesStatus.data?.clientNoticesEnabled === false && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                Estos avisos automáticos están apagados en el servidor: hoy no se envían. Esta casilla solo queda registrada para cuando se enciendan.
              </p>
            )}
          </div>

          {create.isError && (
            <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">
              {(create.error as Error)?.message ?? 'Error al crear solicitud'}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-gray-200 hover:bg-gray-50">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={create.isPending || !auditId}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60 flex items-center gap-2"
            >
              <Send className="w-3.5 h-3.5" />
              {create.isPending ? 'Creando...' : 'Crear solicitud'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Copy link button ─────────────────────────────────────────────────────────
// El listado ya no trae el token (en la base solo existe su huella): al pulsar, la API descifra el enlace vigente.
function CopyLinkButton({ id }: { id: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'no-link' | 'no-clipboard'>('idle');
  const link = usePortalLink();

  const copy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    let url: string | null = null;
    try {
      ({ url } = await link.mutateAsync(id));
    } catch {
      setState('no-link');
    }
    if (url) {
      try {
        await navigator.clipboard.writeText(url);
        setState('copied');
      } catch {
        setState('no-clipboard');
      }
    }
    setTimeout(() => setState('idle'), 2500);
  };

  return (
    <button
      onClick={copy}
      disabled={link.isPending}
      title={
        state === 'no-link' ? 'No hay un enlace guardado para esta solicitud: ábrela y usa «Regenerar enlace»'
        : state === 'no-clipboard' ? 'El navegador no dejó copiar: ábrela y copia el enlace desde ahí'
        : 'Copiar enlace del portal'
      }
      aria-label="Copiar enlace del portal"
      className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors disabled:opacity-50"
    >
      {state === 'copied' ? <Check className="w-3.5 h-3.5 text-emerald-500" />
        : state !== 'idle' ? <AlertTriangle className="w-3.5 h-3.5 text-red-500" />
        : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
function PbcContent() {
  const params  = useSearchParams();
  const auditId = params.get('auditId') ?? '';
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch]             = useState('');
  const [page, setPage]                 = useState(1);
  const [showCreate, setShowCreate]     = useState(params.get('nueva') === '1'); // «Nueva solicitud» de la pestaña de la auditoría

  // Con `?auditId=` (botón «Ver en módulo PBC» de la auditoría) se ven solo las solicitudes de esa auditoría.
  const orgQuery   = usePbcRequestsForOrg({
    status: statusFilter as PbcStatus || undefined,
    page,
    limit: 20,
  });
  const auditQuery = usePbcRequestsForAudit(auditId);
  const audit      = useAudit(auditId);
  const isLoading  = auditId ? auditQuery.isLoading : orgQuery.isLoading;

  const requests = auditId
    ? (auditQuery.data ?? []).filter(r => !statusFilter || r.status === statusFilter)
    : orgQuery.data?.data ?? [];
  const meta     = auditId ? undefined : orgQuery.data?.meta;

  const filtered = search
    ? requests.filter(r =>
        r.title.toLowerCase().includes(search.toLowerCase()) ||
        r.requestedToEmail.toLowerCase().includes(search.toLowerCase()) ||
        r.audit?.title?.toLowerCase().includes(search.toLowerCase()),
      )
    : requests;

  // KPIs from current page (approximation — in real app use /org/stats)
  const pending   = requests.filter(r => r.status === 'PENDING').length;
  const submitted = requests.filter(r => r.status === 'SUBMITTED').length;
  const overdue   = requests.filter(r => r.status === 'OVERDUE').length;
  const accepted  = requests.filter(r => r.status === 'ACCEPTED').length;

  return (
    <div className="flex flex-col h-full">
      <Header title="Portal del Auditado (PBC)" />

      <div className="flex-1 overflow-auto p-6 space-y-6">

        {auditId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3">
            <p className="text-sm text-gray-600">
              Solicitudes de la auditoría <span className="font-semibold text-gray-800">{audit.data?.title ?? '…'}</span>
            </p>
            <div className="flex items-center gap-4 text-sm">
              <Link href={`/dashboard/audits/${auditId}`} className="text-blue-600 hover:underline">Volver a la auditoría</Link>
              <Link href="/dashboard/pbc" className="text-gray-500 hover:underline">Ver todas</Link>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Pendientes',  value: pending,   icon: Clock,         color: 'text-amber-500',   bg: 'bg-amber-50' },
            { label: 'Enviadas',    value: submitted, icon: Upload,        color: 'text-blue-500',    bg: 'bg-blue-50' },
            { label: 'Vencidas',    value: overdue,   icon: AlertTriangle, color: 'text-red-500',     bg: 'bg-red-50' },
            { label: 'Aceptadas',   value: accepted,  icon: CheckCircle2,  color: 'text-emerald-500', bg: 'bg-emerald-50' },
          ].map(({ label, value, icon: Icon, color, bg }) => (
            <div key={label} className="bg-white rounded-xl border border-gray-200 p-4">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-lg ${bg} flex items-center justify-center`}>
                  <Icon className={`w-5 h-5 ${color}`} />
                </div>
                <div>
                  <p className="text-xs text-gray-500">{label}</p>
                  <p className="text-2xl font-bold text-gray-800">{value}</p>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Filters + Create */}
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Buscar por título, email o auditoría..."
                value={search}
                onChange={e => { setSearch(e.target.value); setPage(1); }}
                className="w-full pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
              className="px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
            >
              {STATUS_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <button
              onClick={() => setShowCreate(true)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Nueva solicitud
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          {isLoading ? (
            <div className="divide-y divide-gray-100">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="p-4 animate-pulse flex gap-4">
                  <div className="w-20 h-5 bg-gray-100 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-gray-100 rounded w-2/3" />
                    <div className="h-3 bg-gray-100 rounded w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center">
              <Upload className="w-10 h-10 text-gray-300 mx-auto mb-3" />
              <p className="text-gray-500 font-medium">No hay solicitudes PBC</p>
              <p className="text-gray-400 text-sm mt-1">
                {statusFilter || search
                  ? 'Prueba con otros filtros'
                  : 'Crea tu primera solicitud con el botón "Nueva solicitud"'}
              </p>
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200 grid grid-cols-12 gap-4 text-xs font-medium text-gray-500 uppercase tracking-wide">
                <div className="col-span-3">Solicitud</div>
                <div className="col-span-2">Auditado</div>
                <div className="col-span-2">Auditoría</div>
                <div className="col-span-2">Estado</div>
                <div className="col-span-2">Vence</div>
                <div className="col-span-1" />
              </div>

              <div className="divide-y divide-gray-100">
                {filtered.map(req => {
                  const st = PBC_STATUS_CONFIG[req.status];
                  const isOverdue = req.status !== 'ACCEPTED' && req.status !== 'REJECTED' && new Date(req.dueDate) < new Date();
                  return (
                    <div key={req.id} className="grid grid-cols-12 gap-4 px-4 py-3.5 items-center hover:bg-gray-50 transition-colors group">

                      {/* Title */}
                      <div className="col-span-3">
                        <Link href={`/dashboard/pbc/${req.id}`} className="block">
                          <p className="text-sm font-medium text-gray-800 line-clamp-1 group-hover:text-blue-600 transition-colors">
                            {req.title}
                          </p>
                          <p className="text-xs text-gray-400 line-clamp-1 mt-0.5">
                            {req.description?.slice(0, 60)}
                          </p>
                        </Link>
                      </div>

                      {/* Auditado */}
                      <div className="col-span-2">
                        <p className="text-xs text-gray-700">{req.requestedToName ?? '—'}</p>
                        <p className="text-xs text-gray-400 truncate">{req.requestedToEmail}</p>
                      </div>

                      {/* Audit */}
                      <div className="col-span-2">
                        <p className="text-xs text-gray-500 line-clamp-2">{req.audit?.title ?? '—'}</p>
                      </div>

                      {/* Status */}
                      <div className="col-span-2">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[3px] text-xs font-semibold border ${st.bg} ${st.color}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                          {st.label}
                        </span>
                      </div>

                      {/* Due date */}
                      <div className="col-span-2">
                        <span className={`text-xs ${isOverdue ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>
                          {formatDate(req.dueDate)}
                          {isOverdue && <span className="ml-1 text-red-500">⚠</span>}
                        </span>
                      </div>

                      {/* Actions */}
                      <div className="col-span-1 flex items-center justify-end gap-1">
                        <CopyLinkButton id={req.id} />
                        <Link href={`/dashboard/pbc/${req.id}`} className="p-1.5 rounded-lg text-gray-300 hover:text-gray-500 hover:bg-gray-100 transition-colors">
                          <ChevronRight className="w-4 h-4" />
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination */}
              {meta && meta.totalPages > 1 && (
                <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between">
                  <p className="text-xs text-gray-500">{meta.total} solicitudes en total</p>
                  <div className="flex gap-1">
                    <button
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      disabled={page === 1}
                      className="px-3 py-1 text-xs border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50"
                    >
                      Anterior
                    </button>
                    <span className="px-3 py-1 text-xs text-gray-500">{page} / {meta.totalPages}</span>
                    <button
                      onClick={() => setPage(p => Math.min(meta.totalPages, p + 1))}
                      disabled={page >= meta.totalPages}
                      className="px-3 py-1 text-xs border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50"
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

      </div>

      <CreatePbcModal open={showCreate} onClose={() => setShowCreate(false)} fixedAuditId={auditId || undefined} />
    </div>
  );
}

export default function PbcPage() {
  return (
    <Suspense fallback={null}>
      <PbcContent />
    </Suspense>
  );
}
