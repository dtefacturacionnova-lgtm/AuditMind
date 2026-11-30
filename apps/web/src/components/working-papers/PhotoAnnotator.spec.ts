import { readFileSync } from 'fs';
import { join } from 'path';

const src = readFileSync(join(__dirname, 'PhotoAnnotator.tsx'), 'utf-8');

/**
 * El anotador de fotos de la evidencia de campo se usa sobre todo desde el celular (la pantalla abre la cámara con `capture="environment"`). Con eventos de RATÓN el
 * arrastre con el dedo no se registraba: círculo y flecha no se podían dibujar. Ahora usa eventos de PUNTERO (ratón, dedo y lápiz). Se verificó en el navegador
 * disparando punteros táctiles reales sobre el componente (círculo, flecha, nota de punto, cancelación, segundo dedo, botón derecho); esto fija el cableado.
 */
describe('anotador de fotos: eventos de puntero', () => {
  it('dibuja con punteros (ratón, dedo y lápiz) y ya no depende de eventos de ratón', () => {
    for (const h of ['onPointerDown={handlePointerDown}', 'onPointerMove={handlePointerMove}', 'onPointerUp={handlePointerUp}']) expect(src).toContain(h);
    expect(src).not.toMatch(/onMouse(Down|Move|Up|Leave)/);
    expect(src).not.toContain('React.MouseEvent');
  });

  it('el arrastre no desplaza la página (touch-action: none en el contenedor y en el SVG) y el trazo sigue aunque el dedo salga de la foto (captura del puntero, sin romper si no se puede)', () => {
    expect(src.match(/touchAction: 'none'/g)?.length).toBe(2);
    expect(src).toMatch(/try \{ e\.currentTarget\.setPointerCapture\(e\.pointerId\); \} catch/);
    expect(src).toMatch(/try \{ e\.currentTarget\.releasePointerCapture\(e\.pointerId\); \} catch/);
  });

  it('solo dibuja el puntero principal con el botón izquierdo (un segundo dedo o el botón derecho no) y descarta el trazo si el sistema cancela el gesto', () => {
    expect(src).toContain("if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;");
    expect(src).toContain('if (!dibujando || !e.isPrimary) return;');
    expect(src).toContain('onPointerCancel={() => setDibujando(null)}');
  });

  it('conserva las herramientas y la lógica de dibujo (círculo, flecha con descarte de toques casi nulos, nota de punto al tocar)', () => {
    expect(src).toContain("if (herramienta === 'texto')");
    expect(src).toContain('Math.hypot(x2 - x, y2 - y) < 0.01');
    expect(src).toContain('const radio = Math.max(0.02, Math.hypot(x2 - x, y2 - y));');
  });
});
