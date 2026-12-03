// Las pruebas de fechas (p. ej. lib/billing/org-plans.spec.ts) esperan la hora de El Salvador, que es la del equipo que desarrolla. En el CI la
// máquina está en UTC y la misma fecha cae un día después. Fijar la zona aquí hace el resultado igual en cualquier máquina.
// Se hace en globalSetup (proceso principal, antes de crear los trabajadores) para que todos la hereden.
module.exports = async () => {
  process.env.TZ = 'America/El_Salvador';
};
