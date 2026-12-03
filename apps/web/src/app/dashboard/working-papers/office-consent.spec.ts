import { readFileSync } from 'fs';
import path from 'path';

/**
 * Vista previa de Office de los papeles (revisión de privacidad, 2026-12-02). Jest corre en Node, así que la pantalla se prueba leyendo su código:
 *  - con el visor de Microsoft apagado la pantalla no contiene ninguna dirección de Microsoft ni hace ninguna petición hacia allá;
 *  - nada se entrega a Microsoft sin que la persona lo confirme (o lo haya confirmado ya en esta pestaña);
 *  - los PDF y las imágenes siguen igual.
 */
const PAGE = readFileSync(path.join(__dirname, '[id]', 'page.tsx'), 'utf-8');
const COMP = readFileSync(path.join(__dirname, '..', '..', '..', 'components', 'working-papers', 'OfficeFilePreview.tsx'), 'utf-8');
const LIB = readFileSync(path.join(__dirname, '..', '..', '..', 'lib', 'office-viewer.ts'), 'utf-8');
const NO_COMMENTS = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('la pantalla del papel ya no sabe armar la dirección de Microsoft', () => {
  it('ni la página ni el componente construyen una URL de view.officeapps.live.com (la arma el servidor)', () => {
    expect(NO_COMMENTS(PAGE)).not.toMatch(/officeapps/);
    expect(NO_COMMENTS(COMP)).not.toMatch(/officeapps/);
    expect(NO_COMMENTS(PAGE)).not.toMatch(/encodeURIComponent\(fileUrl\)/);
  });

  it('el componente solo se monta para archivos de Office con archivo; PDF e imágenes conservan su vista de siempre', () => {
    expect(PAGE).toMatch(/\{isOffice && fileUrl && <OfficeFilePreview /);
    expect(PAGE.match(/<OfficeFilePreview/g)).toHaveLength(1);
    expect(PAGE).toMatch(/\{isImage && fileUrl && \(/);
    expect(PAGE).toMatch(/\{isPdf && fileUrl && \(/);
    expect(PAGE).toContain('src={`${fileUrl}#toolbar=1`}'); // el PDF sigue directo, sin conversión ni Microsoft
  });
});

describe('visor de Microsoft: apagado por el servidor y con confirmación', () => {
  it('el botón «Ver con Microsoft» y el diálogo solo existen con el interruptor del servidor encendido', () => {
    expect(COMP).toMatch(/const msEnabled = opts\?\.officeViewerEnabled === true;/); // solo un true explícito del servidor
    const from = COMP.indexOf('{msEnabled && (');
    const btn = COMP.slice(from, COMP.indexOf('Ver con Microsoft', from));
    expect(btn).toContain('msEnabled &&');
    expect(COMP).toContain("{msEnabled && ms.phase === 'asking' && (");
    expect(COMP).toContain("{msEnabled && ms.phase === 'ready' && isMicrosoftViewerUrl(ms.url) && (");
  });

  it('la única petición para Microsoft (pedir el enlace) está dentro de openMicrosoft, que solo se llama tras confirmar o con la confirmación recordada', () => {
    expect(COMP.match(/office-viewer-url/g)).toHaveLength(1);
    expect(COMP.match(/openMicrosoft\(\)/g)).toHaveLength(2);
    const ask = COMP.slice(COMP.indexOf('const askMicrosoft'), COMP.indexOf('const confirmMicrosoft'));
    expect(ask).toContain('if (hasOfficeConsent()) { void openMicrosoft(); return; }');
    const confirm = COMP.slice(COMP.indexOf('const confirmMicrosoft'), COMP.indexOf('const msEnabled'));
    expect(confirm).toContain('void openMicrosoft()');
  });

  it('el iframe de Microsoft solo existe dentro del bloque «ready» y la dirección se comprueba antes de usarla', () => {
    const at = COMP.indexOf('src={ms.url}');
    expect(at).toBeGreaterThan(0);
    expect(COMP.slice(Math.max(0, at - 900), at)).toContain("ms.phase === 'ready' && isMicrosoftViewerUrl(ms.url)");
    expect(COMP.match(/<iframe/g)).toHaveLength(2); // el PDF convertido y el de Microsoft
    expect(COMP).toContain('if (!isMicrosoftViewerUrl(r.viewerUrl)) throw');
  });

  it('el cuadro dice qué pasa, con los botones pedidos, y no promete privacidad', () => {
    const dlg = COMP.slice(COMP.indexOf('role="alertdialog"'), COMP.indexOf("{ms.phase === 'error'"));
    expect(dlg).toContain('Para mostrar este archivo se enviará una copia temporal a Microsoft');
    expect(dlg).toContain('enlace de descarga que vale {ttl} minutos');
    expect(dlg).toContain('descarga el documento completo');
    expect(dlg).toContain('Si el documento contiene información confidencial del cliente, descárgalo y ábrelo en tu equipo');
    expect(dlg).toContain('Abrir con Microsoft');
    expect(dlg).toContain('Descargar');
    expect(dlg).toContain('Cancelar');
    // Corrección 2026-12-02: «Abrir documento» no es «sin terceros»: el archivo sale del almacenamiento (Supabase) hacia el equipo.
    expect(dlg).not.toMatch(/ningún tercero|sin riesgo|garantiz|totalmente|100 ?%|privacidad|seguro\b|protegid/i);
    expect(dlg).toContain('almacenamiento de Nova-AudiTech');
    expect(COMP).not.toMatch(/window\.confirm|\bconfirm\(/);
  });

  it('recordar la elección es opcional (casilla) y solo por pestaña: nunca localStorage', () => {
    expect(COMP).toContain('No volver a preguntar mientras esta pestaña esté abierta');
    expect(COMP).toContain('if (remember) rememberOfficeConsent()');
    expect(NO_COMMENTS(LIB)).not.toMatch(/localStorage/);
    expect(NO_COMMENTS(COMP)).not.toMatch(/localStorage/);
    expect(LIB).toContain('window.sessionStorage');
  });
});

describe('vista previa convertida en el servidor', () => {
  it('pide el PDF a la API con la sesión, lo muestra desde un blob y lo libera al cerrar o salir', () => {
    expect(COMP).toContain('apiClient.getBlob(`/working-papers/${paperId}/preview-pdf`)');
    expect(COMP).toContain('URL.revokeObjectURL');
    expect(COMP).toContain('useEffect(() => () => { if (localUrl.current) URL.revokeObjectURL');
  });
  it('dice que se genera en el servidor, que no se guarda y que puede verse distinta; si pesa de más manda a descargar', () => {
    expect(COMP).toContain('se genera en el servidor de Nova-AudiTech y no se guarda');
    expect(COMP).toContain('Puede verse distinta del original');
    expect(COMP).toContain('Descárgalo para verlo en tu equipo');
  });
});

describe('cuando la vista previa falla: se distingue la causa y siempre se ofrece «Descargar»', () => {
  const ALERT = COMP.slice(COMP.indexOf('function PreviewAlert'));

  it('la vista convertida y el visor de Microsoft muestran el mismo aviso, con el estado HTTP del error', () => {
    expect(COMP.match(/<PreviewAlert/g)).toHaveLength(2);
    expect(COMP).toContain('status: (e as { status?: number }).status');
    expect(COMP.match(/kind=\{previewErrorKind\(/g)).toHaveLength(2);
  });

  it('el aviso lleva un enlace «Descargar» al archivo en TODOS los casos (429, 504, 413, 502…): no depende del tipo de error', () => {
    expect(ALERT).toContain('<a href={downloadUrl}');
    expect(ALERT).toContain('Descargar');
    const dl = ALERT.slice(ALERT.indexOf('<a href={downloadUrl}'));
    expect(ALERT.slice(0, ALERT.indexOf('<a href={downloadUrl}'))).not.toMatch(/kind === ['"](busy|timeout)['"] &&\s*\(\s*<a/); // el enlace no está condicionado al tipo
    expect(dl).toContain('Descargar');
  });

  it('«Reintentar» solo aparece cuando el servidor estaba ocupado (429); el título depende del tipo de error', () => {
    expect(ALERT).toContain('onRetry && canRetryPreview(kind)');
    expect(ALERT).toContain('{PREVIEW_ERROR_TITLE[kind]}');
    expect(COMP).toContain('onRetry={() => void openLocal()}'); // solo la vista convertida ofrece reintento
  });
});
