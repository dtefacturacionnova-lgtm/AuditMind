'use client';

import { useDebounce } from '@/hooks/useDebounce';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Upload, Search, ChevronRight, Clock, CheckCircle2,
  AlertTriangle, Plus, Send, Copy, Check,
} from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { Modal, BTN_PRIMARY } from '@/components/billing/ui';
import { PackageStatusBadge, ProgressMini } from '@/components/pbc/PbcBadges';
import {
  usePbcRequestsForOrg, usePbcRequestsForAudit, useCreatePbcRequest, usePbcNoticesStatus, usePortalLink,
  type PbcStatus, type CreatePbcData,
} from '@/hooks/usePbc';
import { usePbcTemplates } from '@/hooks/usePbcTemplates';
import { useAudit, useAudits } from '@/hooks/useAudits';
import { MATCH_LABEL, type TemplateMatch } from '@/lib/pbc/templates';
import { MAX_ITEMS_PER_PACKAGE, parseItemLines } from '@/lib/pbc/items';
import { formatDateUTC } from '@/lib/utils';

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '',          label: 'Todos los estados' },
  { value: 'PENDING',   label: 'Pendiente' },
  { value: 'SUBMITTED', label: 'Enviada' },
  { value: 'ACCEPTED',  label: 'Aceptada' },
  { value: 'REJECTED',  label: 'Rechazada' },
  { value: 'OVERDUE',   label: 'Vencida' },
];

/** Qué lleva el paquete al crearlo (§7.2 del diseño de la fase F2). */
type ContentMode = 'single' | 'template' | 'lines' | 'excel' | 'empty';

const CONTENT_OPTIONS: { value: ContentMode; label: string; hint: string }[] = [
  { value: 'single', label: 'Un solo pedido', hint: 'Un requerimiento con el título, el detalle y la fecha de arriba.' },
  { value: 'template', label: 'Desde una plantilla de mi despacho', hint: 'Copia la lista estándar; podrás ajustarla después.' },
  { value: 'lines', label: 'Escribir una lista', hint: 'Un requerimiento por línea. Los ajustas después con calma.' },
  { value: 'excel', label: 'Importar mi lista desde Excel', hint: 'Se crea el requerimiento y se abre la importación con vista previa.' },
  { value: 'empty', label: 'Vacío', hint: 'Agregas los ítems después, a mano, con plantilla o con Excel.' },
];

const TEMPLATE_ORDER: TemplateMatch[] = ['exact', 'type', 'generic', 'other'];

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
  const router = useRouter();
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
  const [mode, setMode] = useState<ContentMode>('single');
  const [templateId, setTemplateId] = useState('');
  const [lines, setLines] = useState('');
  // Si el equipo pidió enviar la invitación, el resultado se muestra antes de cerrar: «no salió» no puede pasar desapercibido.
  // `goTo` es a dónde llevar al equipo al cerrar ese aviso (el tablero del requerimiento recién creado, si lleva ítems).
  const [inviteFailed, setInviteFailed] = useState<{ goTo: string | null } | null>(null);
  const create = useCreatePbcRequest();
  const noticesStatus = usePbcNoticesStatus(open);
  const fixedAudit = useAudit(fixedAuditId ?? '');
  const audits = useAudits({ limit: 100 });
  const auditId = fixedAuditId || form.auditId;
  const audit = fixedAuditId ? fixedAudit.data : audits.data?.data.find(a => a.id === form.auditId);
  const templates = usePbcTemplates({ auditType: audit?.type, subtype: audit?.subtype }, open && mode === 'template');

  if (!open) return null;

  const parsed = parseItemLines(lines);
  const linesProblem =
    mode !== 'lines' ? null
    : parsed.items.length === 0 ? 'Escribe al menos un requerimiento (uno por línea).'
    : parsed.overLimit ? `Un paquete admite hasta ${MAX_ITEMS_PER_PACKAGE} requerimientos: escribiste ${parsed.items.length}.`
    : parsed.tooLong.length > 0 ? `Los requerimientos no pueden pasar de 300 caracteres (revisa la línea ${parsed.tooLong[0]}).`
    : null;
  const contentProblem = mode === 'template' && !templateId ? 'Elige una plantilla.' : linesProblem;
  const itemsText = mode !== 'single';

  const reset = () => {
    setForm({ auditId: '', title: '', description: '', assignedToEmail: '', assignedToName: '', dueDate: '', sendInvite: false, clientNoticesEnabled: true });
    setMode('single');
    setTemplateId('');
    setLines('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (contentProblem) return;
    const payload: CreatePbcData = {
      ...form, auditId,
      ...(mode === 'template' ? { templateId } : {}),
      ...(mode === 'lines' ? { items: parsed.items } : {}),
      ...(mode === 'excel' || mode === 'empty' ? { items: [] } : {}),
    };
    try {
      const created = await create.mutateAsync(payload);
      const goTo = mode === 'single' ? null : `/dashboard/pbc/${created.id}${mode === 'excel' ? '?importar=1' : ''}`;
      reset();
      if (form.sendInvite && !created.inviteSent) { setInviteFailed({ goTo }); return; }
      onClose();
      if (goTo) router.push(goTo);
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
      <Modal title="La solicitud se creó, pero el correo no salió" onClose={() => undefined}>
        <p className="mt-2 mb-4 text-sm text-gray-600" role="alert">
          No se pudo enviar la invitación al auditado. La solicitud existe: copia el enlace desde el listado y envíaselo tú, o vuelve a intentarlo más tarde.
        </p>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => { const goTo = inviteFailed.goTo; setInviteFailed(null); onClose(); if (goTo) router.push(goTo); }}
            className={BTN_PRIMARY}
          >
            Entendido
          </button>
        </div>
      </Modal>
    );
  }

  const groupedTemplates = TEMPLATE_ORDER
    .map(m => ({ match: m, list: (templates.data ?? []).filter(t => t.matches === m) }))
    .filter(g => g.list.length > 0);
  const chosenTemplate = (templates.data ?? []).find(t => t.id === templateId);

  return (
    <Modal title="Nueva solicitud PBC" size="lg" onClose={create.isPending ? () => undefined : onClose}>
      <form onSubmit={handleSubmit} className="mt-3 space-y-4">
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
              maxLength={300}
              value={form.title}
              onChange={e => setForm(p => ({ ...p, title: e.target.value }))}
              placeholder="ej. Estados financieros 2025"
              className={inputCls}
            />
          )}

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-gray-600">¿Qué le pides al auditado?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {CONTENT_OPTIONS.map(o => (
                <label
                  key={o.value}
                  className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${mode === o.value ? 'border-blue-300 bg-blue-50/60' : 'border-gray-200 bg-white hover:bg-gray-50'}`}
                >
                  <input type="radio" name="pbc-content" value={o.value} checked={mode === o.value} onChange={() => setMode(o.value)} className="mt-1" />
                  <span><span className="block font-medium text-gray-800">{o.label}</span><span className="block text-xs text-gray-500">{o.hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>

          {mode === 'template' && (
            <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-3">
              {field('Plantilla *',
                <select
                  value={templateId}
                  onChange={e => setTemplateId(e.target.value)}
                  disabled={templates.isLoading}
                  className={inputCls + ' bg-white'}
                >
                  <option value="">{templates.isLoading ? 'Cargando plantillas…' : 'Elige la plantilla'}</option>
                  {groupedTemplates.map(g => (
                    <optgroup key={g.match} label={MATCH_LABEL[g.match]}>
                      {g.list.map(t => <option key={t.id} value={t.id}>{t.name} ({t.itemCount})</option>)}
                    </optgroup>
                  ))}
                </select>
              )}
              {!auditId && <p className="text-xs text-gray-500">Elige primero la auditoría y las plantillas de su tipo saldrán primero.</p>}
              {templates.isError && <p role="alert" className="text-xs text-red-600">No se pudieron cargar las plantillas.</p>}
              {templates.data && templates.data.length === 0 && (
                <p className="text-xs text-amber-800">
                  Tu despacho todavía no tiene plantillas activas.{' '}
                  <Link href="/dashboard/admin/pbc-templates" className="font-semibold underline">Cárgalas aquí</Link>, o elige otra opción.
                </p>
              )}
              {chosenTemplate && (
                <p className="text-xs text-gray-600">
                  Se copian {chosenTemplate.itemCount} {chosenTemplate.itemCount === 1 ? 'requerimiento' : 'requerimientos'}. Sus fechas salen de la fecha límite de abajo más el plazo de cada uno.
                </p>
              )}
            </div>
          )}

          {mode === 'lines' && (
            <div className="space-y-1">
              {field('Lista de requerimientos * (uno por línea)',
                <textarea
                  rows={6}
                  value={lines}
                  onChange={e => setLines(e.target.value)}
                  placeholder={'Balance general al cierre\nConciliaciones bancarias\nContratos de arrendamiento'}
                  className={inputCls + ' resize-y font-mono'}
                />
              )}
              <p className={`text-xs ${linesProblem ? 'text-red-600' : 'text-gray-500'}`} role={linesProblem ? 'alert' : undefined}>
                {linesProblem ?? `${parsed.items.length} ${parsed.items.length === 1 ? 'requerimiento' : 'requerimientos'}. Todos llevan la fecha límite de abajo y prioridad media.`}
              </p>
            </div>
          )}

          {field(itemsText ? 'Instrucciones generales' : 'Descripción',
            <textarea
              rows={2}
              value={form.description}
              onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
              placeholder={itemsText ? 'Indicaciones para todo el paquete (formato, período, a quién enviar)...' : 'Detalle qué documentación se requiere...'}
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
                placeholder="contacto@empresa.com.sv"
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
          {field(mode === 'single' ? 'Fecha límite *' : 'Fecha límite general *',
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
            <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">
              {(create.error as Error)?.message ?? 'Error al crear solicitud'}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} disabled={create.isPending} className="px-4 py-2 text-sm rounded-lg border border-gray-200 hover:bg-gray-50">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={create.isPending || !auditId || !!contentProblem}
              title={contentProblem ?? undefined}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60 flex items-center gap-2"
            >
              <Send className="w-3.5 h-3.5" />
              {create.isPending ? 'Creando...' : 'Crear solicitud'}
            </button>
          </div>
      </form>
    </Modal>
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
  const [statusFilter, setStatusFilter] = useState(() => STATUS_OPTIONS.find(o => o.value === params.get('status'))?.value ?? '');
  const [search, setSearch]             = useState('');
  const [page, setPage]                 = useState(1);
  const [showCreate, setShowCreate]     = useState(params.get('nueva') === '1'); // «Nueva solicitud» de la pestaña de la auditoría

  const debouncedSearch = useDebounce(search.trim(), 300);

  // Con `?auditId=` (botón «Ver en módulo PBC» de la auditoría) se ven solo las solicitudes de esa auditoría.
  const orgQuery   = usePbcRequestsForOrg({
    status: statusFilter as PbcStatus || undefined,
    page,
    limit: 20,
    search: debouncedSearch || undefined,
  });
  const auditQuery = usePbcRequestsForAudit(auditId);
  const audit      = useAudit(auditId);
  const isLoading  = auditId ? auditQuery.isLoading : orgQuery.isLoading;
  const isError    = auditId ? auditQuery.isError : orgQuery.isError;
  const loadError  = (auditId ? auditQuery.error : orgQuery.error) as Error | null;

  const requests = auditId
    ? (auditQuery.data ?? []).filter(r => !statusFilter || r.status === statusFilter)
    : orgQuery.data?.data ?? [];
  const meta     = auditId ? undefined : orgQuery.data?.meta;

  // En la vista de toda la organización busca el servidor; con una sola auditoría están todas cargadas.
  const filtered = auditId && search
    ? requests.filter(r =>
        r.title.toLowerCase().includes(search.toLowerCase()) ||
        r.requestedToEmail.toLowerCase().includes(search.toLowerCase()) ||
        r.audit?.title?.toLowerCase().includes(search.toLowerCase()),
      )
    : requests;

  // Las tarjetas cuentan todas las solicitudes, no solo la página que se ve.
  const countOf   = (status: string) => auditId
    ? (auditQuery.data ?? []).filter(r => r.status === status).length
    : orgQuery.data?.meta.counts?.[status] ?? 0;
  const pending   = countOf('PENDING');
  const submitted = countOf('SUBMITTED');
  const overdue   = countOf('OVERDUE');
  const accepted  = countOf('ACCEPTED');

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
              aria-label="Filtrar por estado"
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
            <div className="divide-y divide-gray-100" role="status" aria-label="Cargando solicitudes">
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
          ) : isError ? (
            <div className="py-16 text-center" role="alert">
              <AlertTriangle className="w-10 h-10 text-red-400 mx-auto mb-3" />
              <p className="text-gray-700 font-medium">No se pudieron cargar las solicitudes</p>
              <p className="text-gray-500 text-sm mt-1">{loadError?.message}</p>
              <button
                type="button"
                onClick={() => void (auditId ? auditQuery.refetch() : orgQuery.refetch())}
                className="mt-3 px-3 py-1.5 text-sm border border-gray-200 rounded-lg hover:bg-gray-50"
              >
                Reintentar
              </button>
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
                <div className="col-span-2">Estado y avance</div>
                <div className="col-span-2">Vence</div>
                <div className="col-span-1" />
              </div>

              <div className="divide-y divide-gray-100">
                {filtered.map(req => {
                  // F2: «vencida» ya no se calcula aquí con la hora UTC: el servidor cuenta lo que espera al auditado y pasó su día límite (hora de El Salvador).
                  const lateItems = req.progress?.overdue ?? 0;
                  const nextDue = req.nextDue && req.nextDue.slice(0, 10) !== req.dueDate.slice(0, 10) ? req.nextDue : null;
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

                      {/* Status + progress */}
                      <div className="col-span-2">
                        <PackageStatusBadge status={req.status} />
                        <ProgressMini progress={req.progress} />
                      </div>

                      {/* Due date */}
                      <div className="col-span-2">
                        <span className={`text-xs ${lateItems > 0 ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>
                          {formatDateUTC(req.dueDate)}
                          {lateItems > 0 && <span className="ml-1 text-red-500" aria-hidden="true">⚠</span>}
                        </span>
                        {nextDue && <p className="text-[11px] text-gray-400">Próximo: {formatDateUTC(nextDue)}</p>}
                      </div>

                      {/* Actions */}
                      <div className="col-span-1 flex items-center justify-end gap-1">
                        <CopyLinkButton id={req.id} />
                        <Link href={`/dashboard/pbc/${req.id}`} aria-label={`Abrir ${req.title}`} className="p-1.5 rounded-lg text-gray-300 hover:text-gray-500 hover:bg-gray-100 transition-colors">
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
