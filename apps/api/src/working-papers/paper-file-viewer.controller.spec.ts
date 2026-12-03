import 'reflect-metadata';
import { readFileSync } from 'fs';
import path from 'path';
import { PaperFileViewerController } from './paper-file-viewer.controller';

const proto = PaperFileViewerController.prototype as any;
const meta = (key: string, fn: unknown) => Reflect.getMetadata(key, fn as object);

describe('PaperFileViewerController: rutas y registro', () => {
  it('las tres rutas llevan DOS segmentos (no las tapa GET working-papers/:id) y exigen al menos el rol AUDITOR', () => {
    const routes: Array<[string, string, number]> = [['options', ':id/file-viewer', 0], ['officeViewerUrl', ':id/office-viewer-url', 1], ['previewPdf', ':id/preview-pdf', 0]];
    for (const [fn, p, method] of routes) {
      expect(meta('path', proto[fn])).toBe(p);
      expect(meta('method', proto[fn])).toBe(method); // 0 = GET, 1 = POST
      expect(meta('roles', proto[fn])).toEqual(['AUDITOR']);
    }
    expect(meta('path', PaperFileViewerController)).toBe('working-papers');
  });

  it('el controlador y el servicio están registrados en el módulo de papeles', () => {
    const mod = readFileSync(path.join(__dirname, 'working-papers.module.ts'), 'utf-8');
    expect(mod).toMatch(/controllers:\s*\[[^\]]*PaperFileViewerController/);
    expect(mod).toMatch(/providers:\s*\[[\s\S]*PaperFileViewerService/);
  });

  it('el PDF convertido se entrega sin caché y sin guardarse (no escribe en disco ni en el almacenamiento)', () => {
    const src = readFileSync(path.join(__dirname, 'paper-file-viewer.controller.ts'), 'utf-8');
    expect(src).toMatch(/Cache-Control['"], ?['"]no-store/);
    expect(src).not.toMatch(/writeFile|createWriteStream|\.upload\(/);
    const svc = readFileSync(path.join(__dirname, 'paper-file-viewer.service.ts'), 'utf-8');
    expect(svc).not.toMatch(/writeFile|createWriteStream|\.upload\(|createWriteStream/);
  });

  it('decisión 2026-12-03: el visor de Microsoft queda APAGADO en producción y la variable NO está en ecosystem.config.cjs', () => {
    const eco = readFileSync(path.join(__dirname, '..', '..', '..', '..', 'ecosystem.config.cjs'), 'utf-8');
    expect(eco).not.toContain('OFFICE_ONLINE_VIEWER_ENABLED'); // encenderlo exige agregarla aquí, a propósito, con una decisión explícita
    const example = readFileSync(path.join(__dirname, '..', '..', '..', '..', '.env.example'), 'utf-8');
    expect(example).toMatch(/^OFFICE_ONLINE_VIEWER_ENABLED=false$/m); // sí está documentada, apagada
  });
});
