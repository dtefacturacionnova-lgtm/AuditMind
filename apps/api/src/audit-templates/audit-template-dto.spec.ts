/* eslint-disable @typescript-eslint/no-explicit-any */
import { ValidationPipe } from '@nestjs/common';
import { AuditTemplatesService } from './audit-templates.service';
import { UpdateAuditTemplateDto } from './dto/audit-template.dto';

// Mismas opciones que main.ts: la web reenvía los papeles de la plantilla tal como los recibió.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });

describe('guardar una plantilla del sistema sin cambios en sus papeles', () => {
  const seeds = (new AuditTemplatesService({} as any, {} as any) as any).getSystemTemplates() as Array<{ name: string; papers: unknown[]; sections: unknown[]; links?: unknown[] }>;

  it.each(seeds.map((s) => [s.name, s] as const))('%s pasa la validación y conserva la marca de informe', async (_name, seed) => {
    const out: any = await pipe.transform(
      JSON.parse(JSON.stringify({ name: 'Copia', papers: seed.papers, sections: seed.sections, ...(seed.links && { links: seed.links }) })),
      { type: 'body', metatype: UpdateAuditTemplateDto },
    );
    expect(out.papers.filter((p: any) => p.isCompletionTrigger === true)).toHaveLength(1);
  });
});
