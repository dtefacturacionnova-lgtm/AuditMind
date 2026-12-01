import { EmailService } from './email.service';

const MAL = '<img src=x onerror=alert(1)>"\'';
const TOKEN = 'T'.repeat(43);

function service() {
  const svc = new EmailService({ get: (k: string, d?: string) => (k === 'APP_URL' ? 'https://auditoria.ianovatechsystems.com' : d) } as never);
  const sent: Array<{ to: string; subject: string; replyTo?: string; html: string }> = [];
  jest.spyOn(svc, 'send').mockImplementation(async (input) => {
    sent.push({ to: String(input.to), subject: input.subject, replyTo: input.replyTo, html: svc.renderEmailLayout(input.body ?? {}) });
    return { sent: true, emailId: 'x' };
  });
  return { svc, sent };
}

describe('correos de avisos del portal PBC (fase F1)', () => {
  it('el aviso al equipo lleva al panel y no incluye contenido', async () => {
    const { svc, sent } = service();
    await svc.sendPbcTeamNotice('eq@firma.com', { title: 'Estados de cuenta', who: 'María', action: 'entregó', panelPath: '/dashboard/pbc/p1' });
    expect(sent[0].html).toContain('https://auditoria.ianovatechsystems.com/dashboard/pbc/p1');
    expect(sent[0].subject).toContain('Estados de cuenta');
  });

  it('los avisos al auditado llevan el enlace del portal con el token en el fragmento y avisan del código', async () => {
    const { svc, sent } = service();
    const portalUrl = svc.portalUrl(TOKEN);
    await svc.sendPbcClientNotice('c@x.com', { orgName: 'Firma', title: 'Estados', kind: 'RESPONSE', portalUrl, replyTo: 'aud@firma.com' });
    await svc.sendPbcClientNotice('c@x.com', { orgName: 'Firma', title: 'Estados', kind: 'REJECTED', portalUrl });
    await svc.sendPbcReminder('c@x.com', { orgName: 'Firma', title: 'Estados', when: 'vence en 3 días', overdue: false, portalUrl });
    await svc.sendPbcReminder('c@x.com', { orgName: 'Firma', title: 'Estados', when: 'venció hace 3 días', overdue: true, portalUrl });
    expect(sent).toHaveLength(4);
    for (const m of sent) {
      expect(m.html).toContain(`https://auditoria.ianovatechsystems.com/portal#${TOKEN}`);
      expect(m.html).not.toMatch(/portal\?/);
      expect(m.html).toMatch(/código de verificación/);
    }
    expect(sent[0].replyTo).toBe('aud@firma.com');
    expect(sent[0].subject).toMatch(/^Tienes una respuesta/);
    // F2: el rechazo es de uno o varios requerimientos de un paquete, así que el texto ya no habla de «tu entrega» en singular.
    expect(sent[1].subject).toMatch(/^Algunos requerimientos necesitan ajustes/);
    expect(sent[2].subject).toMatch(/^Recordatorio/);
    expect(sent[3].subject).toMatch(/^Solicitud vencida/);
    expect(sent[2].html).toContain('vence en 3 días');
    expect(sent[3].html).toContain('venció hace 3 días');
  });

  it('escapa lo que escriben los usuarios en las tres plantillas', async () => {
    const { svc, sent } = service();
    await svc.sendPbcTeamNotice('a@b.co', { title: MAL, who: MAL, action: MAL, panelPath: '/dashboard' });
    await svc.sendPbcClientNotice('a@b.co', { orgName: MAL, title: MAL, kind: 'RESPONSE', portalUrl: svc.portalUrl(TOKEN) });
    await svc.sendPbcReminder('a@b.co', { orgName: MAL, title: MAL, when: MAL, overdue: false, portalUrl: svc.portalUrl(TOKEN) });
    for (const m of sent) {
      expect(m.html).not.toContain('<img src=x');
      expect(m.html).not.toContain('onerror=alert(1)>');
    }
  });

  it('el aviso de «Terminé» lleva al panel, usa su propia plantilla y solo trae números (nunca la nota del auditado)', async () => {
    const { svc, sent } = service();
    await svc.sendPbcTeamDone('eq@firma.com', { title: 'Estados de cuenta', who: 'María', panelPath: '/dashboard/pbc/p1', counts: { received: 8, total: 12, pending: 4 } });
    expect(sent[0].subject).toContain('Estados de cuenta');
    expect(sent[0].html).toContain('https://auditoria.ianovatechsystems.com/dashboard/pbc/p1');
    expect(sent[0].html).toContain('Entregados <strong>8 de 12</strong>');
    expect(sent[0].html).toContain('<strong>4</strong> requerimientos pendientes');
    await svc.sendPbcTeamDone('eq@firma.com', { title: 'X', who: 'María', panelPath: '/dashboard/pbc/p1', counts: { received: 1, total: 1, pending: 1 } });
    expect(sent[1].html).toContain('requerimiento pendiente');
    await svc.sendPbcTeamDone('eq@firma.com', { title: 'X', who: 'María', panelPath: '/dashboard/pbc/p1' });
    expect(sent[2].html).not.toContain('Entregados');
  });

  it('el aviso de entrega agrega «Entregados 3 de 12» solo si recibe los conteos', async () => {
    const { svc, sent } = service();
    await svc.sendPbcTeamNotice('eq@firma.com', { title: 'T', who: 'María', action: 'entregó requerimientos en', panelPath: '/dashboard/pbc/p1', counts: { received: 3, total: 12, pending: 9 } });
    await svc.sendPbcTeamNotice('eq@firma.com', { title: 'T', who: 'María', action: 'entregó requerimientos en', panelPath: '/dashboard/pbc/p1' });
    expect(sent[0].html).toContain('Entregados <strong>3 de 12</strong>');
    expect(sent[0].html).toContain('entregó requerimientos en la solicitud');
    expect(sent[1].html).not.toContain('Entregados');
  });

  it('los conteos se normalizan: un número raro del servidor no rompe el HTML', async () => {
    const { svc, sent } = service();
    await svc.sendPbcTeamNotice('eq@firma.com', { title: 'T', who: 'M', action: 'a', panelPath: '/p', counts: { received: NaN, total: -4, pending: 0 } });
    expect(sent[0].html).toContain('Entregados <strong>0 de 0</strong>');
  });

  it('el rechazo dice cuántos requerimientos necesitan ajustes (o «algunos» sin el dato) y sigue sin llevar contenido', async () => {
    const { svc, sent } = service();
    const portalUrl = svc.portalUrl(TOKEN);
    await svc.sendPbcClientNotice('c@x.com', { orgName: 'Firma', title: 'Estados', kind: 'REJECTED', portalUrl, rejectedCount: 15 });
    await svc.sendPbcClientNotice('c@x.com', { orgName: 'Firma', title: 'Estados', kind: 'REJECTED', portalUrl, rejectedCount: 1 });
    await svc.sendPbcClientNotice('c@x.com', { orgName: 'Firma', title: 'Estados', kind: 'REJECTED', portalUrl });
    expect(sent[0].html).toContain('15 requerimientos necesitan ajustes');
    expect(sent[1].html).toContain('Un requerimiento necesita ajustes');
    expect(sent[2].html).toContain('Algunos requerimientos necesitan ajustes');
    for (const m of sent) expect(m.subject).toMatch(/^Algunos requerimientos necesitan ajustes/);
  });

  it('el recordatorio de un paquete dice cuántos requerimientos esperan; con uno solo (o sin dato) conserva el texto de siempre', async () => {
    const { svc, sent } = service();
    const portalUrl = svc.portalUrl(TOKEN);
    await svc.sendPbcReminder('c@x.com', { orgName: 'Firma', title: 'Estados', when: 'vence en 3 días', overdue: false, portalUrl, pendingCount: 12 });
    await svc.sendPbcReminder('c@x.com', { orgName: 'Firma', title: 'Estados', when: 'venció ayer', overdue: true, portalUrl, pendingCount: 2 });
    await svc.sendPbcReminder('c@x.com', { orgName: 'Firma', title: 'Estados', when: 'vence hoy', overdue: false, portalUrl, pendingCount: 1 });
    expect(sent[0].subject).toBe('Recordatorio: Estados (12 pendientes)');
    expect(sent[0].html).toContain('12 requerimientos pendientes');
    expect(sent[0].html).toContain('el más próximo <strong>vence en 3 días</strong>');
    expect(sent[1].subject).toBe('Solicitud vencida: Estados (2 pendientes)');
    expect(sent[1].html).toContain('venció ayer');
    expect(sent[2].subject).toBe('Recordatorio: Estados');
    expect(sent[2].html).toContain('espera tu respuesta a «Estados», que <strong>vence hoy</strong>');
  });

  it('escapa también el aviso de «Terminé» y el texto con conteo del recordatorio', async () => {
    const { svc, sent } = service();
    await svc.sendPbcTeamDone('a@b.co', { title: MAL, who: MAL, panelPath: '/dashboard', counts: { received: 1, total: 2, pending: 1 } });
    await svc.sendPbcReminder('a@b.co', { orgName: MAL, title: MAL, when: MAL, overdue: false, portalUrl: svc.portalUrl(TOKEN), pendingCount: 3 });
    for (const m of sent) {
      expect(m.html).not.toContain('<img src=x');
      expect(m.html).not.toContain('onerror=alert(1)>');
    }
  });

  it('la invitación dice cuántos requerimientos esperan; con 0 no promete una cantidad', async () => {
    const { svc, sent } = service();
    const portalUrl = svc.portalUrl(TOKEN);
    await svc.sendPbcInvite('c@x.com', { auditeeName: 'María', auditTitle: 'Auditoría 2026', requestCount: 12, portalUrl });
    await svc.sendPbcInvite('c@x.com', { auditeeName: 'María', auditTitle: 'Auditoría 2026', requestCount: 1, portalUrl });
    await svc.sendPbcInvite('c@x.com', { auditeeName: 'María', auditTitle: 'Auditoría 2026', requestCount: 0, portalUrl });
    expect(sent[0].subject).toContain('12 requerimientos de información');
    expect(sent[0].html).toContain('12 requerimientos de información pendientes');
    expect(sent[1].subject).toContain('1 requerimiento de información');
    expect(sent[2].subject).not.toMatch(/\d requerimiento/);
    expect(sent[2].html).not.toContain('0 requerimientos');
    for (const m of sent) expect(m.html).toMatch(/código de verificación/);
  });

  it('la invitación avisa del código de verificación y su asunto no escapa el título dos veces', async () => {
    const { svc, sent } = service();
    await svc.sendPbcInvite('c@x.com', { auditeeName: 'María', auditTitle: 'Auditoría Pérez & Cía', requestCount: 1, portalUrl: svc.portalUrl(TOKEN) });
    expect(sent[0].subject).toContain('Auditoría Pérez & Cía');
    expect(sent[0].subject).not.toContain('&amp;');
    expect(sent[0].html).toMatch(/código de verificación/);
  });
});
