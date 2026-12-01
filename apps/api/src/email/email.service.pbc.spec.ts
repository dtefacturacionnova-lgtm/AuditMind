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
    expect(sent[1].subject).toMatch(/^Tu entrega necesita ajustes/);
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

  it('la invitación avisa del código de verificación y su asunto no escapa el título dos veces', async () => {
    const { svc, sent } = service();
    await svc.sendPbcInvite('c@x.com', { auditeeName: 'María', auditTitle: 'Auditoría Pérez & Cía', requestCount: 1, portalUrl: svc.portalUrl(TOKEN) });
    expect(sent[0].subject).toContain('Auditoría Pérez & Cía');
    expect(sent[0].subject).not.toContain('&amp;');
    expect(sent[0].html).toMatch(/código de verificación/);
  });
});
