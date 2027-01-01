/* eslint-disable @typescript-eslint/no-explicit-any */
import { AuditTemplatesService } from './audit-templates.service';

describe('plantillas de sistema: papel que cierra el encargo', () => {
  it('cada plantilla tiene exactamente un papel de informe marcado como disparador', () => {
    const seeds = (new AuditTemplatesService({} as any, {} as any) as any).getSystemTemplates() as Array<{ name: string; papers: Array<{ title: string; isCompletionTrigger?: boolean }> }>;
    expect(seeds.length).toBeGreaterThanOrEqual(8);
    for (const seed of seeds) {
      const triggers = seed.papers.filter((p) => p.isCompletionTrigger);
      expect({ plantilla: seed.name, disparadores: triggers.length }).toEqual({ plantilla: seed.name, disparadores: 1 });
      expect(triggers[0].title).toMatch(/Informe|Dictamen/);
    }
  });
});
