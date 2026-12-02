import { PBC_BOARD_HELP, PBC_LIST_HELP, PBC_TEMPLATES_HELP, resolveHelp } from '../contextualHelpContent';

describe('ayuda contextual de los requerimientos de información (paquetes e ítems)', () => {
  it('el tablero de un requerimiento, la lista y las plantillas tienen su propia ayuda por ruta', () => {
    expect(resolveHelp('/dashboard/pbc/abc123')).toBe(PBC_BOARD_HELP);
    expect(resolveHelp('/dashboard/pbc')).toBe(PBC_LIST_HELP);
    expect(resolveHelp('/dashboard/admin/pbc-templates')).toBe(PBC_TEMPLATES_HELP);
    expect(resolveHelp('/dashboard/admin/pbc-templates/xyz')).toBe(PBC_TEMPLATES_HELP);
  });

  it('el resto de las rutas no cambió', () => {
    expect(resolveHelp('/dashboard/admin/content-library').title).toBe('Biblioteca de Contenido');
    expect(resolveHelp('/dashboard/universe').title).toBe('Universo de Auditoría');
    expect(resolveHelp('/dashboard/pbc-otra-cosa').title).toBe('Nova-AudiTech'); // no es un prefijo de /dashboard/pbc
  });

  it('el tablero explica estados, avance, revisión masiva, archivos por entrega, Excel y texto seguro', () => {
    const t = PBC_BOARD_HELP.body.join('\n');
    for (const estado of ['Pendiente', 'Entregado', 'Aceptado', 'Necesita ajustes', 'Vencido', 'No aplica']) expect(t).toContain(estado);
    expect(t).toMatch(/solo lo aceptado/);
    expect(t).toMatch(/Recibido/);
    expect(t).toMatch(/todo o nada/);
    expect(t).toMatch(/Entrega 2/);
    expect(t).toMatch(/2 MB/);
    expect(t).toMatch(/Avisar al cliente/);
    expect(t).toMatch(/como texto/);
  });

  it('las plantillas explican que cada despacho carga las suyas, el plazo y que aplicar es copiar', () => {
    const t = PBC_TEMPLATES_HELP.body.join('\n');
    expect(t).toMatch(/cada despacho carga las suyas/);
    expect(t).toMatch(/Guardar como plantilla/);
    expect(t).toMatch(/plazo \(días\)/);
    expect(t).toMatch(/COPIA/);
    expect(t).toMatch(/Gerente de Auditoría/);
  });

  it('ningún texto queda vacío ni demasiado largo para el recuadro de ayuda', () => {
    for (const topic of [PBC_BOARD_HELP, PBC_TEMPLATES_HELP, PBC_LIST_HELP]) {
      expect(topic.title.trim()).not.toBe('');
      for (const line of topic.body) {
        expect(line.trim()).not.toBe('');
        expect(line.length).toBeLessThan(520);
      }
    }
  });
});
