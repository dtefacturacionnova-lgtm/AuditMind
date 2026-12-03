import {
  OFFICE_CONSENT_KEY, PREVIEW_ERROR_TITLE, canRetryPreview, forgetOfficeConsent, hasOfficeConsent, isMicrosoftViewerUrl, previewErrorKind,
  rememberOfficeConsent,
} from './office-viewer';

function fakeStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}

describe('isMicrosoftViewerUrl: el único destino que se admite en el iframe de Microsoft', () => {
  it('acepta la dirección del visor por HTTPS', () => {
    expect(isMicrosoftViewerUrl('https://view.officeapps.live.com/op/view.aspx?src=https%3A%2F%2Fx.supabase.co%2Fa%3Ftoken%3Dt')).toBe(true);
  });
  it.each([
    ['http://view.officeapps.live.com/op/view.aspx?src=x'],
    ['https://view.officeapps.live.com.evil.com/op/view.aspx'],
    ['https://evil.com/?u=https://view.officeapps.live.com/'],
    ['https://user@view.officeapps.live.com@evil.com/'],
    ['javascript:alert(1)'],
    ['//view.officeapps.live.com/op/view.aspx'],
    [''],
  ])('rechaza %p', (u) => expect(isMicrosoftViewerUrl(u)).toBe(false));
  it('rechaza lo que no es texto', () => {
    for (const v of [null, undefined, 42, {}, ['https://view.officeapps.live.com/']]) expect(isMicrosoftViewerUrl(v)).toBe(false);
  });
});

describe('confirmación recordada solo por pestaña', () => {
  it('empieza sin recordar, se recuerda y se olvida', () => {
    const s = fakeStore();
    expect(hasOfficeConsent(s)).toBe(false);
    rememberOfficeConsent(s);
    expect(s.m.get(OFFICE_CONSENT_KEY)).toBe('yes');
    expect(hasOfficeConsent(s)).toBe(true);
    forgetOfficeConsent(s);
    expect(hasOfficeConsent(s)).toBe(false);
  });
  it('si el almacenamiento falla o no existe (modo privado, bloqueado), vuelve a preguntar y no lanza errores', () => {
    const roto = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('bloqueado'); }, removeItem: () => { throw new Error('bloqueado'); } };
    expect(hasOfficeConsent(roto)).toBe(false);
    expect(() => rememberOfficeConsent(roto)).not.toThrow();
    expect(() => forgetOfficeConsent(roto)).not.toThrow();
    expect(hasOfficeConsent()).toBe(false); // sin ventana (Node): no recordado
  });
  it('solo un «yes» exacto cuenta', () => {
    const s = fakeStore();
    s.setItem(OFFICE_CONSENT_KEY, 'true');
    expect(hasOfficeConsent(s)).toBe(false);
  });
});

describe('errores de la vista previa convertida: cada causa se distingue', () => {
  it('429 = ocupado, 504 = tiempo agotado, 413 = demasiado grande, 502/503 = no disponible, lo demás = otro', () => {
    expect(previewErrorKind(429)).toBe('busy');
    expect(previewErrorKind(504)).toBe('timeout');
    expect(previewErrorKind(413)).toBe('too-large');
    expect(previewErrorKind(502)).toBe('unavailable');
    expect(previewErrorKind(503)).toBe('unavailable');
    for (const s of [undefined, 0, 400, 403, 404, 500]) expect(previewErrorKind(s)).toBe('other');
  });
  it('ocupado y tiempo agotado tienen títulos DISTINTOS (no se confunden)', () => {
    expect(PREVIEW_ERROR_TITLE[previewErrorKind(429)]).not.toBe(PREVIEW_ERROR_TITLE[previewErrorKind(504)]);
    expect(new Set(Object.values(PREVIEW_ERROR_TITLE)).size).toBe(Object.keys(PREVIEW_ERROR_TITLE).length);
  });
  it('solo «ocupado» se puede reintentar: un tiempo agotado volvería a pasarse y dejaría otro cupo ocupado', () => {
    expect(canRetryPreview('busy')).toBe(true);
    for (const k of ['timeout', 'too-large', 'unavailable', 'other'] as const) expect(canRetryPreview(k)).toBe(false);
  });
});
