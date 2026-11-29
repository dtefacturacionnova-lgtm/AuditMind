import { HEAT_IMPACT_LABELS, HEAT_PROBABILITY_LABELS, RISK_LEVELS, RISK_LEVEL_ORDER, SEM_FILL_CLASS, heatScore, riskLevelFromScore } from '@/lib/brand/semaforo';

/**
 * Mapa de calor 5 × 5 de probabilidad por impacto (manual de marca 1.0, p. 11). Puntaje = probabilidad × impacto; Bajo 1–4, Medio 5–9, Alto 10–16,
 * Crítico 20–25: los mismos cortes y colores que las etiquetas de riesgo. Cada celda lleva su puntaje, así que el nivel se lee sin el color.
 * `counts` = cuántos riesgos hay en cada celda, con la clave «probabilidad-impacto» (por ejemplo «4-3»).
 */
export function RiskHeatmap({ counts = {}, className = '' }: { counts?: Record<string, number>; className?: string }) {
  const probs = [5, 4, 3, 2, 1];
  const imps = [1, 2, 3, 4, 5];
  return (
    <div className={className}>
      <div className="flex gap-2">
        <div className="flex w-14 flex-col justify-around text-right">
          {probs.map((p) => (
            <span key={p} className="text-[10px] leading-none text-nc-muted">{HEAT_PROBABILITY_LABELS[p - 1]}</span>
          ))}
        </div>
        <div className="flex-1">
          <div className="grid gap-1" role="table" aria-label="Mapa de calor de riesgos: probabilidad por impacto">
            {probs.map((p) => (
              <div key={p} className="grid grid-cols-5 gap-1" role="row">
                {imps.map((i) => {
                  const score = heatScore(p, i);
                  const level = riskLevelFromScore(score);
                  const count = counts[`${p}-${i}`] ?? 0;
                  return (
                    <div
                      key={i}
                      role="cell"
                      title={`Probabilidad ${HEAT_PROBABILITY_LABELS[p - 1]} (${p}) × impacto ${HEAT_IMPACT_LABELS[i - 1]} (${i}) = ${score} · ${RISK_LEVELS[level].label}${count ? ` · ${count} riesgo${count === 1 ? '' : 's'}` : ''}`}
                      className={`relative flex aspect-square items-center justify-center rounded-[3px] font-mono ${SEM_FILL_CLASS[RISK_LEVELS[level].color]} ${count > 0 ? 'outline outline-2 outline-offset-1 outline-nc-text' : ''}`}
                    >
                      <span className="absolute left-1 top-0.5 text-[9px] leading-none opacity-80">{score}</span>
                      {count > 0 && <span className="text-sm font-semibold">{count}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-5 gap-1">
            {imps.map((i) => (
              <span key={i} className="text-center text-[10px] leading-tight text-nc-muted">{HEAT_IMPACT_LABELS[i - 1]}</span>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-2 text-[10px] text-nc-muted">Probabilidad hacia arriba · Impacto hacia la derecha</p>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1" aria-label="Niveles del mapa de calor">
        {[...RISK_LEVEL_ORDER].reverse().map((l) => (
          <li key={l} className="flex items-center gap-1.5 text-[10px] text-nc-muted">
            <span className={`h-3 w-3 rounded-[2px] ${SEM_FILL_CLASS[RISK_LEVELS[l].color]}`} aria-hidden="true" />
            {RISK_LEVELS[l].label} {LEVEL_RANGE[l]}
          </li>
        ))}
      </ul>
    </div>
  );
}

const LEVEL_RANGE = { critico: '20–25', alto: '10–16', medio: '5–9', bajo: '1–4', 'sin-evaluar': '' } as const;
