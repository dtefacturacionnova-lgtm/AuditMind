/** Aviso cuando la evaluación del muestreo se calculó con una materialidad distinta de la vigente en el encargo. */
type Values = { mg: number | null; me: number | null; uae: number | null };

const LABELS: Array<[keyof Values, string]> = [
  ['mg', 'materialidad global'],
  ['me', 'materialidad de ejecución'],
  ['uae', 'umbral de errores triviales'],
];

const usd = (n: number | null) => n == null ? 'sin definir' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function materialityDrift(used: Values, current: Values | undefined): string | null {
  if (!current) return null;
  const changes = LABELS
    .filter(([key]) => used[key] != null && (current[key] == null || Math.abs((current[key] as number) - (used[key] as number)) >= 0.01))
    .map(([key, label]) => `${label} ${usd(used[key])} (vigente: ${usd(current[key])})`);
  return changes.length ? `Se calculó con ${changes.join(' y ')}.` : null;
}
