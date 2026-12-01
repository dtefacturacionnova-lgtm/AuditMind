'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { portalApi, type PortalPackage } from '@/lib/portal-api';

/**
 * Portal del auditado con paquetes e ítems (docs/requerimientos-f2-diseno.md §6.4). Todas las operaciones llevan el token del enlace y la sesión en cabeceras
 * (lib/portal-api.ts); la clave de la caché NO lleva ninguno de los dos. Cada operación que cambia algo vuelve a pedir el paquete y ESPERA a tenerlo:
 * la pantalla nunca muestra a medias lo que acaba de pasar.
 */
export const PORTAL_KEY = ['portal'] as const;

export function usePortalPackage(token: string | null, session: string | null) {
  return useQuery<PortalPackage>({
    queryKey: PORTAL_KEY,
    queryFn: () => portalApi.request<PortalPackage>(token as string, session as string),
    enabled: !!token && !!session,
    staleTime: 15_000,
    retry: false,
  });
}

function useRefreshing<TVars, TRes = unknown>(fn: (vars: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: PORTAL_KEY }),
  });
}

/** Mensaje en la conversación general. `fileIds` = adjuntos generales ya subidos y aún pendientes. */
export function usePortalMessage(token: string, session: string) {
  return useRefreshing(({ content, fileIds }: { content: string; fileIds?: string[] }) => portalApi.post(token, session, '/message', { content, fileIds }));
}

/** Mensaje en la conversación de un requerimiento (solo texto). */
export function usePortalItemMessage(token: string, session: string) {
  return useRefreshing(({ itemId, content }: { itemId: string; content: string }) => portalApi.itemMessage(token, session, itemId, content));
}

/** Entrega un requerimiento. Los archivos pendientes de ESE requerimiento viajan solos; la nota es opcional salvo que no haya archivos nuevos. */
export function usePortalDeliver(token: string, session: string) {
  return useRefreshing(({ itemId, note }: { itemId: string; note?: string }) => portalApi.deliverItem(token, session, itemId, note));
}

/** «Terminé este paquete»: la nota es obligatoria si quedan requerimientos que esperan al auditado. */
export function usePortalDone(token: string, session: string) {
  return useRefreshing(({ note }: { note?: string }) => portalApi.post(token, session, '/done', { note }));
}

/** Quita un archivo que todavía no se entregó. */
export function usePortalRemoveFile(token: string, session: string) {
  return useRefreshing((id: string) => portalApi.removeFile<{ removed: boolean }>(token, session, id));
}
