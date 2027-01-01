"""Activo Fijo — Existencia y Depreciación.
Recalcula la depreciación esperada (línea recta) de cada activo y la
compara contra la registrada, detecta activos totalmente depreciados que
siguen marcados como en uso, y activos sin verificación física reciente
(riesgo de existencia, NIA 500).
"""
from dataclasses import dataclass, field
from typing import Any

import pandas as pd

from app.services.caats.parsing import DataQuality, format_date, parse_closing_date, parse_date
from .ordering import as_records, shown


@dataclass
class FixedAssetFinding:
    test_name: str
    risk_level: str
    record_count: int
    description: str
    sample_records: list[dict] = field(default_factory=list)


@dataclass
class FixedAssetReport:
    total_assets: int
    total_cost: float
    total_accumulated_depreciation: float
    findings: list[FixedAssetFinding]
    risk_score: float
    summary: dict
    closing_date: str | None = None   # dd/mm/aaaa; None = no se indicó y no se evaluó lo que depende del corte
    data_warnings: list[str] = field(default_factory=list)


ACTIVE_STATUS_KEYWORDS = {"activo", "en uso", "active", "in use"}


def analyze_fixed_assets(
    records: list[dict[str, Any]],
    asset_id_field: str = "asset_id",
    asset_name_field: str = "asset_name",
    acquisition_date_field: str = "acquisition_date",
    cost_field: str = "cost",
    useful_life_field: str = "useful_life_years",
    accumulated_depreciation_field: str = "accumulated_depreciation",
    status_field: str = "status",
    last_check_field: str = "last_physical_check_date",
    depreciation_mismatch_threshold_pct: float = 10.0,
    stale_check_years: int = 2,
    closing_date: str | None = None,
    residual_value_field: str = "residual_value",
) -> FixedAssetReport:
    """Analiza el registro de activos fijos para existencia y depreciación."""
    if not records:
        raise ValueError("No hay activos para analizar")

    df = pd.DataFrame(records)
    required = [asset_name_field, cost_field, acquisition_date_field, useful_life_field]
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(f"Faltan columnas requeridas: {', '.join(missing)}")

    # La depreciación esperada se calcula al cierre que indica el auditor, nunca a una fecha sacada del propio archivo
    closing_ts = parse_closing_date(closing_date)
    quality = DataQuality()
    if closing_ts is not None:
        quality.add(f"Fecha de corte usada: {format_date(closing_ts)}.")
    else:
        quality.add("No se evaluaron la depreciación esperada ni la antigüedad de las verificaciones físicas: falta la fecha de cierre "
                    "del período. Indíquela para completar el análisis.")

    df["_cost"] = quality.amounts(df, cost_field, required=True)
    # Terrenos y obras en proceso no tienen vida útil: sus vacíos no bloquean
    df["_useful_life"] = quality.amounts(df, useful_life_field, required=True, blank=float("nan"), kind="número de años", blanks_count=False)
    df["_acq_date"] = quality.dates(df, acquisition_date_field, required=True).dt.normalize()
    if accumulated_depreciation_field in df.columns:
        df["_accum_dep"] = quality.amounts(df, accumulated_depreciation_field)
        # Muchos sistemas exportan la acumulada con saldo acreedor (negativa): sin voltear el signo, todo el auxiliar salía mal
        nonzero = df["_accum_dep"][df["_accum_dep"].notna() & (df["_accum_dep"] != 0)]
        if len(nonzero) and (nonzero < 0).mean() > 0.5:
            df["_accum_dep"] = -df["_accum_dep"]
            quality.add(f"«{accumulated_depreciation_field}» viene en negativo (saldo acreedor): se leyó con el signo invertido.")
    else:
        df["_accum_dep"] = float("nan")
        quality.add("No se indicó la columna de depreciación acumulada: no se evaluaron la depreciación ni los activos totalmente depreciados.")
    if (df["_useful_life"].isna() & (df["_accum_dep"] > 0)).any():
        quality.mark_partial()   # se deprecian, pero sin vida útil no se pudo comprobar

    if closing_ts is not None:
        later = df["_acq_date"] > closing_ts
        if later.any():
            quality.add(f"{int(later.sum())} activo(s) adquiridos después del cierre quedaron fuera del análisis.")
            df = df[~later].copy()
        if df.empty:
            raise ValueError("Todos los activos son posteriores a la fecha de cierre indicada: revise la fecha")

    findings: list[FixedAssetFinding] = []
    id_cols = [c for c in [asset_id_field, asset_name_field] if c in df.columns]

    # ─────────────────────────────────────────────────────────────────────
    # TEST 1 — Depreciación registrada vs. esperada (línea recta)
    # ─────────────────────────────────────────────────────────────────────
    valid = df[df["_acq_date"].notna() & (df["_useful_life"] > 0) & (df["_cost"] > 0)].copy()
    if closing_ts is not None and len(valid) > 0:
        years_elapsed = (closing_ts - valid["_acq_date"]).dt.days / 365.25
        if residual_value_field in valid.columns:
            residual = quality.amounts(valid, residual_value_field).fillna(0).clip(lower=0, upper=valid["_cost"])
        else:
            residual = pd.Series(0.0, index=valid.index)
            quality.add("No se indicó el valor residual: la depreciación esperada se calculó sobre todo el costo.")
        depreciable = valid["_cost"] - residual
        monthly = depreciable / valid["_useful_life"] / 12
        expected_dep = (years_elapsed / valid["_useful_life"] * depreciable).clip(lower=0, upper=depreciable)
        valid["_expected_dep"] = expected_dep
        difference = (valid["_accum_dep"] - valid["_expected_dep"]).abs()
        valid["_dep_diff"] = difference
        valid["_dep_diff_pct"] = (difference / valid["_expected_dep"].clip(lower=1) * 100).round(2)
        # Se compara contra lo esperado (no contra el costo, que dejaba pasar años omitidos), con un mes de tolerancia por la
        # fecha en que cada entidad empieza a depreciar
        mismatched = valid[(difference > valid["_expected_dep"] * depreciation_mismatch_threshold_pct / 100)
                           & (difference > monthly.clip(lower=1))]
        if len(mismatched) > 0:
            sample = mismatched[id_cols].copy()
            sample["depreciacion_registrada"] = mismatched["_accum_dep"].round(2)
            sample["depreciacion_esperada"] = mismatched["_expected_dep"].round(2)
            sample["diferencia"] = mismatched["_dep_diff"].round(2)
            sample["diferencia_pct"] = mismatched["_dep_diff_pct"]
            net_effect = float((mismatched["_expected_dep"] - mismatched["_accum_dep"]).sum())
            findings.append(FixedAssetFinding(
                test_name="DEPRECIATION_MISMATCH",
                risk_level="HIGH",
                record_count=len(mismatched),
                description=f"{len(mismatched)} activo(s) con depreciación registrada que difiere de la esperada "
                            f"(línea recta) en más del {depreciation_mismatch_threshold_pct:.0f}% de lo esperado — verificar "
                            f"método/vida útil aplicada o error de cálculo. Efecto neto: ${abs(net_effect):,.2f} "
                            f"{'de menos' if net_effect > 0 else 'de más'} registrado; compárelo con la materialidad.",
                sample_records=as_records(sample.sort_values("diferencia", ascending=False).head(shown())),
            ))

    # ─────────────────────────────────────────────────────────────────────
    # TEST 2 — Totalmente depreciados pero marcados como en uso
    # ─────────────────────────────────────────────────────────────────────
    if status_field in df.columns:
        status_norm = df[status_field].astype(str).str.strip().str.lower()
        is_active = status_norm.isin(ACTIVE_STATUS_KEYWORDS)
        fully_dep = df["_accum_dep"] >= df["_cost"] * 0.98
        stuck = df[is_active & fully_dep & (df["_cost"] > 0)]
        if len(stuck) > 0:
            findings.append(FixedAssetFinding(
                test_name="FULLY_DEPRECIATED_STILL_ACTIVE",
                risk_level="MEDIUM",
                record_count=len(stuck),
                description=f"{len(stuck)} activo(s) totalmente depreciado(s) (98%+ del costo) pero marcado(s) como "
                            f"en uso — evaluar si corresponde dar de baja, revaluar, o extender vida útil formalmente.",
                sample_records=as_records(stuck[id_cols + [status_field]].head(shown())),
            ))

    # ─────────────────────────────────────────────────────────────────────
    # TEST 3 — Sin verificación física reciente (riesgo de existencia)
    # ─────────────────────────────────────────────────────────────────────
    if last_check_field in df.columns:
        df["_last_check"] = quality.dates(df, last_check_field)
        checked = df[df["_last_check"].notna()]
        stale = checked[(closing_ts - checked["_last_check"]).dt.days > stale_check_years * 365] if closing_ts is not None else checked.iloc[0:0]
        never_checked = df[df[last_check_field].apply(lambda v: parse_date(v) is None)]   # vacía; una ilegible se avisa aparte
        no_check = pd.concat([stale, never_checked]).drop_duplicates()
        if len(no_check) > 0:
            findings.append(FixedAssetFinding(
                test_name="STALE_PHYSICAL_CHECK",
                risk_level="MEDIUM",
                record_count=len(no_check),
                description=(
                    f"{len(no_check)} activo(s) sin verificación física en los {stale_check_years} años anteriores al cierre "
                    f"(o nunca verificado) — riesgo de existencia, incluir en el próximo conteo físico."
                    if closing_ts is not None else
                    f"{len(no_check)} activo(s) sin ninguna verificación física registrada — riesgo de existencia, incluir en el "
                    f"próximo conteo físico."
                ),
                sample_records=as_records(no_check[id_cols].head(shown())),
            ))

    # ── Risk score ─────────────────────────────────────────────────────────
    risk_weights = {"CRITICAL": 35, "HIGH": 20, "MEDIUM": 10, "LOW": 3}
    risk_score = min(100.0, sum(risk_weights.get(f.risk_level, 0) for f in findings))

    summary = {
        "total_assets":                    len(df),
        "total_cost":                      round(float(df["_cost"].sum()), 2),
        "total_accumulated_depreciation":  round(float(df["_accum_dep"].sum()), 2),
        "findings_count":                  len(findings),
        "critical_count":                  sum(1 for f in findings if f.risk_level == "CRITICAL"),
        "risk_score":                      risk_score,
        "closing_date":                    closing_ts.date().isoformat() if closing_ts is not None else None,
    }

    return FixedAssetReport(
        total_assets=len(df),
        total_cost=round(float(df["_cost"].sum()), 2),
        total_accumulated_depreciation=round(float(df["_accum_dep"].sum()), 2),
        findings=findings,
        risk_score=risk_score,
        summary=summary,
        closing_date=format_date(closing_ts) if closing_ts is not None else None,
        data_warnings=quality.warnings,
    )
