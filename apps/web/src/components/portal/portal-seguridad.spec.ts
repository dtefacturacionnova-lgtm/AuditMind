import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..', '..');
const dir = join(root, 'components', 'portal');
const sources = [
  ...readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => ({ name: `components/portal/${f}`, src: readFileSync(join(dir, f), 'utf-8') })),
  { name: 'app/portal/page.tsx', src: readFileSync(join(root, 'app', 'portal', 'page.tsx'), 'utf-8') },
  { name: 'hooks/usePortalUploadQueue.ts', src: readFileSync(join(root, 'hooks', 'usePortalUploadQueue.ts'), 'utf-8') },
  { name: 'hooks/usePortalPackage.ts', src: readFileSync(join(root, 'hooks', 'usePortalPackage.ts'), 'utf-8') },
];
const OLD = /(?<![A-Za-z0-9:_-])(?:[a-z-]+:)*(?:bg|text|border|ring|outline|accent|marker|placeholder|divide)-(?:gray|slate|blue|emerald|red|amber|green|orange)(?:-\d+)?/;

/**
 * Lo que escribe el auditado o viene del equipo (mensajes, notas, motivos, nombres de archivo, títulos) se pinta SIEMPRE como texto.
 * Estas pruebas leen el código fuente: si alguien agrega HTML crudo, un enlace o un `confirm` del navegador, fallan.
 */
describe('portal del auditado: texto siempre como texto y sin atajos del navegador', () => {
  it('hay archivos que revisar (la prueba no pasa en vacío)', () => {
    expect(sources.length).toBeGreaterThan(10);
    expect(sources.some((s) => s.name.endsWith('PortalItemCard.tsx'))).toBe(true);
  });

  it('nunca HTML crudo', () => {
    for (const { name, src } of sources) {
      expect({ name, html: /dangerouslySetInnerHTML|\.innerHTML|insertAdjacentHTML|document\.write/.test(src) }).toEqual({ name, html: false });
    }
  });

  it('ningún enlace clicable ni apertura de ventanas: los adjuntos son solo archivos subidos, no direcciones', () => {
    for (const { name, src } of sources) {
      expect({ name, link: /<a[\s>]|href=|window\.open|location\.(href|assign)|target="_blank"/.test(src) }).toEqual({ name, link: false });
    }
  });

  it('las confirmaciones van dentro de la página (diálogo propio), nunca con confirm/alert/prompt del navegador', () => {
    for (const { name, src } of sources) {
      expect({ name, nativo: /\b(window\.)?(confirm|alert|prompt)\s*\(/.test(src) }).toEqual({ name, nativo: false });
    }
    expect(readFileSync(join(dir, 'PortalDialog.tsx'), 'utf-8')).toContain('role="dialog"');
    expect(readFileSync(join(dir, 'PortalItemCard.tsx'), 'utf-8')).toContain('<PortalDialog');
    expect(readFileSync(join(dir, 'PortalDoneButton.tsx'), 'utf-8')).toContain('<PortalDialog');
  });

  it('ni el token ni la sesión ni lo escrito se guardan en el navegador', () => {
    for (const { name, src } of sources) {
      expect({ name, almacen: /localStorage|sessionStorage|indexedDB|document\.cookie/.test(src) }).toEqual({ name, almacen: false });
    }
  });

  it('colores solo de la marca (sin la paleta de antes)', () => {
    for (const { name, src } of sources) expect({ name, vieja: OLD.test(src) }).toEqual({ name, vieja: false });
  });

  it('los textos del auditado se pintan con PlainText (conserva saltos de línea y no interpreta nada) o como hijos de React, nunca como atributos de HTML', () => {
    const card = readFileSync(join(dir, 'PortalItemCard.tsx'), 'utf-8');
    for (const campo of ['item.description', 'item.rejectionReason', 'item.notApplicableReason']) expect(card).toMatch(new RegExp(`<PlainText[^>]*>\{${campo.replace('.', '\.')}\}</PlainText>`));
    const thread = readFileSync(join(dir, 'PortalThread.tsx'), 'utf-8');
    expect(thread).toContain('<PlainText className="text-sm text-nc-text leading-relaxed">{msg.content}</PlainText>');
    expect(thread).toContain('<PlainText className="text-sm leading-relaxed">{msg.content}</PlainText>');
    expect(readFileSync(join(dir, 'shared.tsx'), 'utf-8')).toContain('whitespace-pre-wrap break-words');
  });
});
