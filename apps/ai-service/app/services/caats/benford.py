"""Tarea 2.4 — Ley de Benford.
Compara la distribución del primer dígito contra la esperada según Benford. Solo señala desviaciones que
merecen revisión: no demuestra fraude, manipulación ni error.
"""
import math
from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats


# ─── Distribución de Benford (probabilidades esperadas 1-9) ──────────────────
BENFORD_PROBS = {d: math.log10(1 + 1 / d) for d in range(1, 10)}

# Los umbrales MAD de Nigrini son para muestras grandes: con 50 a 300 montos marcaban como «no conforme» la mayoría de los datos limpios
MIN_RECORDS_FOR_MAD = 500
SMALL_SAMPLE_SCORE_CAP = 50.0
NOT_FLAGGED_SCORE_CAP = 25.0


@dataclass
class BenfordResult:
    digit: int
    observed_pct: float
    expected_pct: float
    deviation_pct: float
    is_anomalous: bool


@dataclass
class BenfordReport:
    total_records: int
    valid_records: int
    chi2_statistic: float
    chi2_pvalue: float
    mad: float                  # Mean Absolute Deviation
    conformity: str             # CLOSE | ACCEPTABLE | SUSPECT | NON_CONFORMING | INSUFFICIENT_SAMPLE
    risk_score: float           # 0-100
    digits: list[BenfordResult]
    top_anomalous_amounts: list[dict]
    interpretation: str
    # sample_size_sufficient, min_recommended_records, statistically_significant, requires_review
    assessment: dict


def _first_digit(x: float) -> int | None:
    """Extract significant first digit (1-9) ignoring sign and leading zeros."""
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return None
    x = abs(float(x))
    if x == 0:
        return None
    # Notación científica con 15 cifras: dividir entre potencias de 10 leía 0.30 como 2.999… (dígito 2)
    d = int(f"{x:.14e}"[0])
    return d if 1 <= d <= 9 else None


def analyze_benford(
    amounts: list[float],
    raw_records: list[dict] | None = None,
    alpha: float = 0.05,
    mad_threshold_close: float = 0.006,
    mad_threshold_acceptable: float = 0.012,
    mad_threshold_suspect: float = 0.015,
) -> BenfordReport:
    """
    Run Benford analysis on a list of monetary amounts.

    Parameters
    ----------
    amounts          : raw monetary values (negatives OK, zeros excluded)
    raw_records      : optional parallel list of dicts — used to surface top anomalous rows
    alpha            : chi-square significance level (default 0.05)
    mad_threshold_*  : MAD cutoffs (Nigrini scale)
    """
    # ── Extract first digits ─────────────────────────────────────────────────
    digits_series: list[int] = []
    source_indices: list[int] = []   # posición de cada dígito en `amounts`: los ceros se saltan y no deben correr las filas
    anomalous_indices: list[int] = []

    for i, amt in enumerate(amounts):
        d = _first_digit(amt)
        if d is not None:
            digits_series.append(d)
            source_indices.append(i)

    n = len(digits_series)
    if n < 50:
        raise ValueError(f"Benford requiere mínimo 50 registros válidos, se recibieron {n}")

    # ── Observed vs expected ─────────────────────────────────────────────────
    counts = pd.Series(digits_series).value_counts().reindex(range(1, 10), fill_value=0)
    observed_probs = counts / n
    expected_probs = pd.Series(BENFORD_PROBS)

    # ── Chi-square test ──────────────────────────────────────────────────────
    observed_counts = counts.values
    expected_counts = expected_probs.values * n
    chi2_stat, chi2_p = stats.chisquare(f_obs=observed_counts, f_exp=expected_counts)

    # ── MAD (Mean Absolute Deviation) ────────────────────────────────────────
    mad = float(np.mean(np.abs(observed_probs.values - expected_probs.values)))

    # ── Conformity classification ────────────────────────────────────────────
    # Solo se marca lo que el chi-cuadrado distingue del azar. Con muestra pequeña no se usa la escala MAD y nunca se dice «no conforme»
    # ni «aceptable»: sin desviación significativa queda como muestra insuficiente (no hallar nada no es conformidad).
    large_sample = n >= MIN_RECORDS_FOR_MAD
    significant = bool(chi2_p < alpha)
    if not large_sample:
        conformity = "SUSPECT" if significant else "INSUFFICIENT_SAMPLE"
    elif mad < mad_threshold_close:
        conformity = "CLOSE"
    elif mad < mad_threshold_acceptable or not significant:
        conformity = "ACCEPTABLE"
    elif mad < mad_threshold_suspect:
        conformity = "SUSPECT"
    else:
        conformity = "NON_CONFORMING"
    requires_review = conformity in ("SUSPECT", "NON_CONFORMING")

    # ── Risk score 0-100 ────────────────────────────────────────────────────
    risk_score = min(100.0, round((mad / mad_threshold_suspect) * 60 + (1 - chi2_p) * 40, 1))
    if not requires_review:
        risk_score = min(risk_score, NOT_FLAGGED_SCORE_CAP)
    elif not large_sample:
        risk_score = min(risk_score, SMALL_SAMPLE_SCORE_CAP)

    # ── Per-digit results ────────────────────────────────────────────────────
    digit_results: list[BenfordResult] = []
    for d in range(1, 10):
        obs = float(observed_probs.get(d, 0))
        exp = float(expected_probs[d])
        dev = round((obs - exp) / exp * 100, 1)
        # Se resalta un dígito solo si la prueba marca el conjunto y ese dígito se aparta más de 20 % y más de lo que da el azar (z de Nigrini)
        z = max(0.0, abs(obs - exp) - 1 / (2 * n)) / math.sqrt(exp * (1 - exp) / n)
        anomalous = requires_review and abs(dev) > 20 and z > 1.96
        if anomalous and obs > exp:
            anomalous_indices.extend(
                [i for i, digit in zip(source_indices, digits_series) if digit == d]
            )
        digit_results.append(BenfordResult(
            digit=d,
            observed_pct=round(obs * 100, 2),
            expected_pct=round(exp * 100, 2),
            deviation_pct=dev,
            is_anomalous=anomalous,
        ))

    # ── Top anomalous records ────────────────────────────────────────────────
    top_anomalous: list[dict] = []
    if raw_records and anomalous_indices:
        seen = set()
        # Los de mayor monto primero: antes eran los primeros del archivo
        anomalous_indices.sort(key=lambda i: -abs(float(amounts[i])))
        for idx in anomalous_indices[:100]:
            if idx < len(raw_records) and idx not in seen:
                seen.add(idx)
                top_anomalous.append(raw_records[idx])
        top_anomalous = top_anomalous[:20]

    # ── Human interpretation ─────────────────────────────────────────────────
    caveat = ("La prueba no demuestra manipulación ni error: puede haber causas legítimas (precios fijos, topes, tarifas). "
              "Confírmelo con procedimientos de auditoría.")
    interp_map = {
        "CLOSE":           "La distribución del primer dígito se ajusta estrechamente a Benford. Esto no descarta errores ni irregularidades.",
        "ACCEPTABLE":      "No se observan desviaciones relevantes respecto a Benford. Esto no descarta errores ni irregularidades.",
        "SUSPECT":         f"Hay desviaciones respecto a Benford que merecen revisión de las partidas con los dígitos señalados. {caveat}",
        "NON_CONFORMING":  f"Hay desviaciones marcadas respecto a Benford que merecen revisión de las partidas con los dígitos señalados. {caveat}",
        "INSUFFICIENT_SAMPLE": "",   # el texto se arma abajo, con el tamaño de la muestra
    }
    interpretation = interp_map[conformity]
    if not large_sample:
        interpretation = (f"Muestra pequeña ({n} montos; se recomiendan al menos {MIN_RECORDS_FOR_MAD}): resultado solo orientativo, "
                          f"no permite concluir. " + (
                              f"La prueba chi-cuadrado encuentra una desviación que conviene revisar. {caveat}" if significant
                              else "La prueba chi-cuadrado no encuentra una desviación que se distinga del azar."))

    return BenfordReport(
        total_records=len(amounts),
        valid_records=n,
        chi2_statistic=round(float(chi2_stat), 4),
        chi2_pvalue=round(float(chi2_p), 6),
        mad=round(mad, 6),
        conformity=conformity,
        risk_score=risk_score,
        digits=digit_results,
        top_anomalous_amounts=top_anomalous,
        interpretation=interpretation,
        assessment={
            "sample_size_sufficient":  large_sample,
            "min_recommended_records": MIN_RECORDS_FOR_MAD,
            "statistically_significant": significant,
            "requires_review":         requires_review,
        },
    )
