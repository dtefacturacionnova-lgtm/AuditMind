"""Antigüedad de Cuentas por Cobrar y Notas de Crédito.
Calcula antigüedad de saldos por cliente (por vencer/1-30/31-60/61-90/90+
días vencidos, contra la fecha de cierre que indica el auditor) y detecta
notas de crédito de monto alto emitidas cerca del cierre de período —
posible reversión de ventas de cierre ("channel stuffing" visto desde el
lado de las notas de crédito).
"""
from dataclasses import dataclass, field
from typing import Any

import pandas as pd

from app.services.caats.parsing import DataQuality, format_date, parse_closing_date
from .ordering import as_records, largest, shown


@dataclass
class ARAgingFinding:
    test_name: str
    risk_level: str
    record_count: int
    description: str
    sample_records: list[dict] = field(default_factory=list)


@dataclass
class ARAgingReport:
    total_invoices: int
    total_outstanding: float
    customer_count: int
    findings: list[ARAgingFinding]
    risk_score: float
    aging_buckets: list[dict]
    summary: dict
    closing_date: str | None = None   # dd/mm/aaaa; None = no se indicó y no se evaluó la antigüedad
    data_warnings: list[str] = field(default_factory=list)


def _norm_bool(val: Any) -> bool:
    if isinstance(val, bool):
        return val
    if pd.isna(val):
        return False
    return str(val).strip().lower() in {"si", "sí", "s", "yes", "y", "true", "1", "nota de credito", "nota de crédito"}


def analyze_ar_aging(
    records: list[dict[str, Any]],
    customer_name_field: str = "customer_name",
    invoice_number_field: str = "invoice_number",
    amount_field: str = "amount",
    due_date_field: str = "due_date",
    is_credit_note_field: str = "is_credit_note",
    invoice_date_field: str = "date",
    closing_date: str | None = None,
) -> ARAgingReport:
    """Calcula antigüedad de CxC y detecta notas de crédito post-cierre."""
    if not records:
        raise ValueError("No hay facturas para analizar")

    df = pd.DataFrame(records)
    if customer_name_field not in df.columns or due_date_field not in df.columns:
        raise ValueError("Se requieren las columnas de cliente y fecha de vencimiento")

    # La antigüedad se mide contra el cierre que indica el auditor, nunca contra una fecha sacada del propio archivo
    closing_ts = parse_closing_date(closing_date)
    quality = DataQuality()
    if closing_ts is not None:
        quality.add(f"Fecha de corte usada: {format_date(closing_ts)}.")
    else:
        quality.add("No se evaluaron la antigüedad de saldos, los vencidos a más de 90 días ni las notas de crédito cercanas al cierre: "
                    "falta la fecha de cierre del período. Indíquela para completar el análisis.")

    df["_amount"] = quality.amounts(df, amount_field, required=True)
    df["_due"] = quality.dates(df, due_date_field, required=True).dt.normalize()
    if df["_due"].isna().all():
        raise ValueError("No se pudo interpretar ninguna fecha de vencimiento")
    df["_doc_date"] = quality.dates(df, invoice_date_field).dt.normalize()

    is_credit_note = df[is_credit_note_field].apply(_norm_bool) if is_credit_note_field in df.columns else pd.Series(False, index=df.index)
    outstanding = df[~is_credit_note]
    if closing_ts is not None:
        later = outstanding["_doc_date"] > closing_ts
        if later.any():
            quality.add(f"{int(later.sum())} factura(s) con fecha posterior al cierre (${float(outstanding[later]['_amount'].sum()):,.2f}) "
                        f"no forman parte del saldo al corte.")
            outstanding = outstanding[~later]
    outstanding = outstanding.copy()
    # Las notas de crédito bajan el saldo (vengan con signo o sin él). Las posteriores al cierre no: son hechos del período siguiente.
    notes = df[is_credit_note]
    if closing_ts is not None:
        notes = notes[~(notes["_doc_date"] > closing_ts)]
    gross = float(outstanding["_amount"].sum())
    notes_total = float(notes["_amount"].abs().sum())
    net_by_customer = pd.concat([
        outstanding.groupby(customer_name_field)["_amount"].sum(),
        -notes.groupby(customer_name_field)["_amount"].apply(lambda s: s.abs().sum()),
    ]).groupby(level=0).sum()
    if notes_total:
        quality.add(f"Saldo neto: facturas ${gross:,.2f} menos notas de crédito ${notes_total:,.2f} = ${gross - notes_total:,.2f}. "
                    f"Confirme que cuadra con la cuenta del mayor.")
    outstanding["_days_overdue"] = (closing_ts - outstanding["_due"]).dt.days if closing_ts is not None else float("nan")

    findings: list[ARAgingFinding] = []
    display_cols = [c for c in [customer_name_field, invoice_number_field, amount_field, due_date_field] if c in df.columns]

    # ─────────────────────────────────────────────────────────────────────
    # Buckets de antigüedad (resumen, no un "hallazgo" en sí)
    # ─────────────────────────────────────────────────────────────────────
    inf = float("inf")
    bucket_defs = [("Por vencer", -inf, 0), ("1-30 días", 1, 30), ("31-60 días", 31, 60), ("61-90 días", 61, 90), ("90+ días", 91, inf)]
    aging_buckets = []
    if closing_ts is not None:
        buckets = [(label, outstanding[outstanding["_days_overdue"].between(lo, hi)]) for label, lo, hi in bucket_defs]
        no_due = outstanding[outstanding["_due"].isna()]
        if len(no_due) > 0:
            buckets.append(("Sin fecha de vencimiento", no_due))
        aging_buckets = [
            {"rango": label, "facturas": len(rows), "monto": round(float(rows["_amount"].sum()), 2)} for label, rows in buckets
        ]
        if notes_total:
            aging_buckets.append({"rango": "Notas de crédito (restan)", "facturas": len(notes), "monto": round(-notes_total, 2)})

    # ─────────────────────────────────────────────────────────────────────
    # TEST 1 — Saldos severamente vencidos (90+ días)
    # ─────────────────────────────────────────────────────────────────────
    severe = outstanding[outstanding["_days_overdue"] > 90]
    if len(severe) > 0:
        findings.append(ARAgingFinding(
            test_name="SEVERELY_OVERDUE",
            risk_level="HIGH",
            record_count=len(severe),
            description=f"{len(severe)} factura(s) con más de 90 días de vencidas, por un total de "
                        f"${float(severe['_amount'].sum()):,.0f} — evaluar deterioro/estimación de incobrables (NIA 540).",
            sample_records=as_records(severe.sort_values("_days_overdue", ascending=False)[display_cols].head(shown())),
        ))

    # ─────────────────────────────────────────────────────────────────────
    # TEST 2 — Concentración de vencidos en un solo cliente
    # ─────────────────────────────────────────────────────────────────────
    if len(outstanding) > 0:
        by_customer = net_by_customer.sort_values(ascending=False)
        total = by_customer.sum()
        top3_pct = float(by_customer.head(3).sum() / total * 100) if total else 0
        if top3_pct > 50 and len(by_customer) > 3:
            findings.append(ARAgingFinding(
                test_name="CUSTOMER_CONCENTRATION",
                risk_level="MEDIUM",
                record_count=3,
                description=f"Los 3 clientes con mayor saldo concentran el {top3_pct:.1f}% de las cuentas por cobrar "
                            f"totales — revisar riesgo de concentración de crédito.",
                sample_records=[{"cliente": c, "saldo": round(float(a), 2)} for c, a in by_customer.head(3).items()],
            ))

    # ─────────────────────────────────────────────────────────────────────
    # TEST 3 — Notas de crédito de monto alto cerca del cierre de período
    # ─────────────────────────────────────────────────────────────────────
    if closing_ts is not None and is_credit_note.any():
        credit_notes = df[is_credit_note].copy()
        credit_notes["_cn_date"] = credit_notes["_doc_date"] if invoice_date_field in df.columns else credit_notes["_due"]
        window_start = closing_ts - pd.Timedelta(days=15)
        near_close = credit_notes[credit_notes["_cn_date"].notna() & (credit_notes["_cn_date"] >= window_start)]
        if len(near_close) > 0:
            cn_cols = [c for c in [customer_name_field, invoice_number_field, amount_field] if c in df.columns]
            findings.append(ARAgingFinding(
                test_name="POST_PERIOD_CREDIT_NOTES",
                risk_level="MEDIUM",
                record_count=len(near_close),
                description=f"{len(near_close)} nota(s) de crédito emitida(s) desde 15 días antes del cierre "
                            f"({format_date(closing_ts)}) en adelante — revisar si reversan ventas registradas justo antes del cierre.",
                sample_records=as_records(largest(near_close)[cn_cols]),
            ))

    # ── Risk score ─────────────────────────────────────────────────────────
    risk_weights = {"CRITICAL": 35, "HIGH": 20, "MEDIUM": 10, "LOW": 3}
    risk_score = min(100.0, sum(risk_weights.get(f.risk_level, 0) for f in findings))

    summary = {
        "total_invoices":    len(df),
        "total_outstanding": round(gross - notes_total, 2),
        "gross_outstanding": round(gross, 2),
        "credit_notes_total": round(notes_total, 2),
        "customer_count":    int(df[customer_name_field].nunique()),
        "findings_count":    len(findings),
        "critical_count":    sum(1 for f in findings if f.risk_level == "CRITICAL"),
        "risk_score":        risk_score,
        "closing_date":      closing_ts.date().isoformat() if closing_ts is not None else None,
    }

    return ARAgingReport(
        total_invoices=len(df),
        total_outstanding=round(gross - notes_total, 2),
        customer_count=int(df[customer_name_field].nunique()),
        findings=findings,
        risk_score=risk_score,
        aging_buckets=aging_buckets,
        summary=summary,
        closing_date=format_date(closing_ts) if closing_ts is not None else None,
        data_warnings=quality.warnings,
    )
