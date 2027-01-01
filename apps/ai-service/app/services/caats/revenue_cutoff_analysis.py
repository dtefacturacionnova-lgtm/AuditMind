"""Corte de Ingresos (Revenue Cutoff).
Analiza facturas de venta emitidas cerca del cierre de período contra su
fecha de guía de despacho/entrega, para detectar reconocimiento anticipado
(facturado sin evidencia de entrega) o patrones de "channel stuffing"
(concentración anómala de ventas justo antes del cierre). Área de riesgo
de fraude presunta por defecto bajo NIA 240.
"""
from dataclasses import dataclass, field
from typing import Any

import pandas as pd

from app.services.caats.parsing import DataQuality, format_date, parse_closing_date
from .ordering import largest


@dataclass
class RevenueCutoffFinding:
    test_name: str
    risk_level: str
    record_count: int
    description: str
    sample_records: list[dict] = field(default_factory=list)


@dataclass
class RevenueCutoffReport:
    total_invoices: int
    total_amount: float
    closing_date: str | None          # dd/mm/aaaa; None = no se indicó y el corte no se evaluó
    findings: list[RevenueCutoffFinding]
    risk_score: float | None          # None = el corte no se evaluó
    daily_amounts: list[dict]
    summary: dict
    data_warnings: list[str] = field(default_factory=list)


def analyze_revenue_cutoff(
    records: list[dict[str, Any]],
    invoice_number_field: str = "invoice_number",
    customer_name_field: str = "customer_name",
    amount_field: str = "amount",
    invoice_date_field: str = "date",
    delivery_date_field: str = "delivery_date",
    cutoff_window_days: int = 5,
    delivery_grace_days: int = 2,
    closing_date: str | None = None,
) -> RevenueCutoffReport:
    """Analiza el corte de ingresos alrededor del cierre de período."""
    if not records:
        raise ValueError("No hay facturas para analizar")

    df = pd.DataFrame(records)
    if customer_name_field not in df.columns:
        raise ValueError("Se requiere la columna de nombre de cliente")

    findings: list[RevenueCutoffFinding] = []

    if invoice_date_field not in df.columns:
        raise ValueError("Se requiere la columna de fecha de factura")

    # El cierre lo indica el auditor: con la fecha más reciente del archivo, las facturas posteriores al cierre corrían la prueba de fecha
    closing_ts = parse_closing_date(closing_date)
    quality = DataQuality()
    if closing_ts is not None:
        quality.add(f"Fecha de corte usada: {format_date(closing_ts)}.")
    else:
        quality.add("No se evaluó el corte de ingresos: falta la fecha de cierre del período. Indíquela para completar el análisis.")

    df["_amount"] = quality.amounts(df, amount_field, required=True)
    df["_date"] = quality.dates(df, invoice_date_field, required=True).dt.normalize()
    if df["_date"].isna().all():
        raise ValueError("No se pudo interpretar ninguna fecha de factura")

    window_start = None
    in_window = df.iloc[0:0]
    unrecorded = df.iloc[0:0]
    if closing_ts is not None:
        later = df["_date"] > closing_ts
        # Prueba en el otro sentido: entregado antes del cierre y facturado después es un posible ingreso sin registrar
        if delivery_date_field in df.columns and later.any():
            after = df[later]
            delivered = quality.dates(after, delivery_date_field).dt.normalize()
            unrecorded = after[delivered.notna() & (delivered <= closing_ts)]
        if later.any():
            quality.add(f"{int(later.sum())} factura(s) con fecha posterior al cierre no entran en los totales ni en la prueba.")
            df = df[~later].copy()
        window_start = closing_ts - pd.Timedelta(days=cutoff_window_days - 1)   # N días contando el del cierre
        in_window = df[df["_date"] >= window_start]
        if len(in_window) == 0:
            quality.add(f"El archivo no tiene facturas en los {cutoff_window_days} días anteriores al cierre: verifique la fecha y que "
                        f"cubra el período.")
    total_amount = float(df["_amount"].sum())

    display_cols = [c for c in [invoice_number_field, customer_name_field, amount_field, invoice_date_field, delivery_date_field] if c in df.columns]

    # ─────────────────────────────────────────────────────────────────────
    # TEST 1 — Facturas cerca del cierre sin evidencia de entrega, o con
    # entrega registrada varios días después de la factura
    # ─────────────────────────────────────────────────────────────────────
    if delivery_date_field in df.columns:
        df["_delivery"] = quality.dates(df, delivery_date_field).dt.normalize()
        window_idx = in_window.index
        missing_delivery = df.loc[window_idx][df.loc[window_idx, "_delivery"].isna()]
        late_delivery = df.loc[window_idx][
            df.loc[window_idx, "_delivery"].notna() &
            (((df.loc[window_idx, "_delivery"] - df.loc[window_idx, "_date"]).dt.days > delivery_grace_days)
             | (df.loc[window_idx, "_delivery"] > closing_ts))   # entregada ya en el período siguiente
        ] if closing_ts is not None else df.iloc[0:0]
        mismatch = pd.concat([missing_delivery, late_delivery]).drop_duplicates()
        if len(mismatch) > 0:
            findings.append(RevenueCutoffFinding(
                test_name="CUTOFF_DELIVERY_MISMATCH",
                risk_level="HIGH",
                record_count=len(mismatch),
                description=f"{len(mismatch)} factura(s) emitida(s) en los {cutoff_window_days} días anteriores al cierre "
                            f"sin fecha de entrega registrada, o entregadas después del cierre o más de {delivery_grace_days} día(s) "
                            f"después de la factura — revisar si el ingreso se reconoció antes de la entrega (NIIF 15).",
                sample_records=largest(mismatch)[display_cols].to_dict("records"),
            ))
    else:
        if len(in_window) > 0:
            findings.append(RevenueCutoffFinding(
                test_name="CUTOFF_NO_DELIVERY_DATA",
                risk_level="MEDIUM",
                record_count=len(in_window),
                description=f"{len(in_window)} factura(s) en los últimos {cutoff_window_days} días del período — no se "
                            f"cargó fecha de guía de despacho, así que no se puede confirmar si la entrega fue anterior "
                            f"o posterior al cierre. Cargar fecha de entrega para una prueba de corte completa.",
                sample_records=largest(in_window)[display_cols].to_dict("records"),
            ))

    if len(unrecorded) > 0:
        findings.append(RevenueCutoffFinding(
            test_name="CUTOFF_UNRECORDED_REVENUE",
            risk_level="HIGH",
            record_count=len(unrecorded),
            description=f"{len(unrecorded)} factura(s) posteriores al cierre con entrega en el período "
                        f"(${float(unrecorded['_amount'].sum()):,.0f}) — posible ingreso del período sin registrar (NIIF 15). "
                        f"Verifique si se provisionó.",
            sample_records=largest(unrecorded)[display_cols].to_dict("records"),
        ))

    # ─────────────────────────────────────────────────────────────────────
    # TEST 2 — Concentración anómala de facturación en los últimos días del
    # período vs. el promedio diario del resto del período
    # ─────────────────────────────────────────────────────────────────────
    daily = df.groupby(df["_date"].dt.date)["_amount"].sum()
    daily_amounts = [{"fecha": str(d), "monto": round(float(a), 2)} for d, a in daily.items()]
    rest_of_period = daily[daily.index < window_start.date()] if window_start is not None else daily.iloc[0:0]
    window_days_present = daily[daily.index >= window_start.date()] if window_start is not None else daily.iloc[0:0]
    if len(rest_of_period) > 0 and len(window_days_present) > 0:
        avg_rest = float(rest_of_period.mean())
        avg_window = float(window_days_present.mean())
        if avg_rest > 0 and avg_window > avg_rest * 2:
            findings.append(RevenueCutoffFinding(
                test_name="CUTOFF_CONCENTRATION",
                risk_level="MEDIUM",
                record_count=len(window_days_present),
                description=f"El promedio diario de facturación en los últimos {cutoff_window_days} días del período "
                            f"(${avg_window:,.0f}) es más del doble del promedio diario del resto del período "
                            f"(${avg_rest:,.0f}) — patrón típico de \"channel stuffing\" (empujar ventas antes del cierre).",
                sample_records=[],
            ))

    # ── Risk score ─────────────────────────────────────────────────────────
    risk_weights = {"CRITICAL": 35, "HIGH": 20, "MEDIUM": 10, "LOW": 3}
    risk_score = min(100.0, sum(risk_weights.get(f.risk_level, 0) for f in findings)) if closing_ts is not None else None

    summary = {
        "total_invoices":  len(df),
        "total_amount":    round(total_amount, 2),
        "period_end":      closing_ts.date().isoformat() if closing_ts is not None else None,
        "closing_date":    closing_ts.date().isoformat() if closing_ts is not None else None,
        "findings_count":  len(findings),
        "critical_count":  sum(1 for f in findings if f.risk_level == "CRITICAL"),
        "risk_score":      risk_score,
    }

    return RevenueCutoffReport(
        total_invoices=len(df),
        total_amount=round(total_amount, 2),
        closing_date=format_date(closing_ts) if closing_ts is not None else None,
        findings=findings,
        risk_score=risk_score,
        daily_amounts=daily_amounts,
        summary=summary,
        data_warnings=quality.warnings,
    )
