"""Tarea 2.1 — Análisis de Diario Mayor (GL — General Ledger).
Detecta patrones de riesgo en asientos contables: montos redondos,
asientos de fin de período, autorizaciones inusuales, duplicados.
"""
from dataclasses import dataclass, field
from datetime import datetime, date
from typing import Any

import numpy as np
import pandas as pd

from app.services.caats.parsing import UNREADABLE, DataQuality, parse_closing_date, parse_hour
from .ordering import largest


@dataclass
class GLFinding:
    test_name: str
    risk_level: str          # LOW | MEDIUM | HIGH | CRITICAL
    record_count: int
    description: str
    sample_records: list[dict] = field(default_factory=list)


@dataclass
class GLReport:
    total_entries: int
    total_amount: float
    period_start: str | None
    period_end: str | None
    findings: list[GLFinding]
    risk_score: float
    summary: dict
    data_warnings: list[str] = field(default_factory=list)


def analyze_gl(
    entries: list[dict[str, Any]],
    amount_field: str = "amount",
    date_field: str = "date",
    user_field: str = "posted_by",
    account_field: str = "account_code",
    description_field: str = "description",
    time_field: str = "time",
    round_threshold: float = 1000.0,
    end_of_period_days: int = 3,
    closing_date: str | None = None,
    business_hours_start: int = 7,
    business_hours_end: int = 19,
    journal_entry_field: str = "journal_entry_id",
) -> GLReport:
    """
    Analyze general ledger entries for audit risks.

    Common fields: amount, date, posted_by, account_code, description,
                   journal_entry_id, reference
    """
    if not entries:
        raise ValueError("No hay asientos contables para analizar")

    df = pd.DataFrame(entries)
    findings: list[GLFinding] = []

    # ── Normalize numeric amounts ─────────────────────────────────────────────
    quality = DataQuality()
    df["_amount"] = quality.amounts(df, amount_field, required=True)
    total_amount = float(df["_amount"].abs().sum())

    # ── Normalize dates ───────────────────────────────────────────────────────
    if date_field in df.columns:
        df["_date"] = quality.dates(df, date_field)
        period_start = df["_date"].min().isoformat() if not df["_date"].isna().all() else None
        period_end   = df["_date"].max().isoformat() if not df["_date"].isna().all() else None
    else:
        df["_date"] = pd.NaT
        period_start = period_end = None

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 1 — Round-number entries (montos redondos)
    # ─────────────────────────────────────────────────────────────────────────
    round_mask = (df["_amount"].abs() >= round_threshold) & (df["_amount"] % round_threshold == 0)
    round_entries = df[round_mask]
    if len(round_entries) > 0:
        pct = len(round_entries) / len(df) * 100
        risk = "HIGH" if pct > 15 else ("MEDIUM" if pct > 5 else "LOW")
        findings.append(GLFinding(
            test_name="ROUND_AMOUNTS",
            risk_level=risk,
            record_count=len(round_entries),
            description=f"{len(round_entries)} asientos con montos redondos (≥${round_threshold:,.0f}), "
                        f"representan el {pct:.1f}% del total. Posible fragmentación o estimación manual.",
            sample_records=largest(round_entries).drop(columns=["_amount", "_date"], errors="ignore").to_dict("records"),
        ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 2 — End-of-period entries (últimos días del período)
    # El cierre del período es un DATO REAL (la fecha de fin del período examinado de la auditoría, o la que el auditor indique), no la fecha
    # más reciente del propio archivo: con esa, el último asiento SIEMPRE caía «en los últimos días del período» y el hallazgo saltaba
    # en cualquier archivo. Sin fecha de cierre la prueba no se evalúa y el resumen lo dice.
    # ─────────────────────────────────────────────────────────────────────────
    closing_ts = None
    closing_note = None
    if closing_date:
        closing_ts = parse_closing_date(closing_date)
    if closing_ts is None:
        closing_note = "No evaluado: falta la fecha de cierre del período (indíquela para revisar los asientos de los últimos días)."
    elif not df["_date"].isna().all():
        eop_mask = (df["_date"] >= (closing_ts - pd.Timedelta(days=end_of_period_days - 1))) & (df["_date"] <= closing_ts + pd.Timedelta(days=1) - pd.Timedelta(seconds=1))
        eop_entries = df[eop_mask]
        if len(eop_entries) > 0:
            eop_amount = float(eop_entries["_amount"].abs().sum())
            eop_pct_count = len(eop_entries) / len(df) * 100
            risk = "HIGH" if eop_pct_count > 20 else ("MEDIUM" if eop_pct_count > 10 else "LOW")
            findings.append(GLFinding(
                test_name="END_OF_PERIOD",
                risk_level=risk,
                record_count=len(eop_entries),
                description=f"{len(eop_entries)} asientos en los últimos {end_of_period_days} días antes del cierre del período "
                            f"({closing_ts.date().isoformat()}): {eop_pct_count:.1f}% del total, ${eop_amount:,.0f}. "
                            f"Revisar si corresponden a ajustes de cierre válidos.",
                sample_records=largest(eop_entries).drop(columns=["_amount", "_date"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 3 — Posible doble registro: mismo usuario, monto (con su signo), cuenta y día, en partidas distintas.
    # Comparar solo usuario y monto marcaba el cargo y el abono de cualquier partida y la depreciación igual de cada mes.
    # ─────────────────────────────────────────────────────────────────────────
    if user_field in df.columns:
        if amount_field in df.columns:
            # Se compara el monto ya leído («1,234.56» = «1234.56»); lo ilegible, vacío o en 0 no cuenta como repetido
            posted = df[df["_amount"].notna() & (df["_amount"] != 0)]
            keys = pd.DataFrame({"user": posted[user_field], "cents": posted["_amount"].round(2)})
            compared = ["monto", "usuario"]
            if account_field in df.columns:
                keys["account"] = posted[account_field].astype(str).str.strip()
                compared.append("cuenta")
            if date_field in df.columns:
                keys["day"] = posted["_date"].dt.normalize()
                compared.append("fecha")
            repeated = keys.duplicated(keep=False)
            if journal_entry_field in df.columns and repeated.any():
                # Dos líneas iguales de la MISMA partida no son un doble registro; las partidas sin número cuentan cada una por separado
                entry = posted[journal_entry_field].map(lambda v: "" if pd.isna(v) else str(v).strip())
                entry = entry.where(entry != "", "línea " + pd.Series(posted.index.astype(str), index=posted.index))
                entries_per_group = entry[repeated].groupby([keys.loc[repeated, c] for c in keys.columns], dropna=False).transform("nunique")
                repeated &= entries_per_group.reindex(posted.index, fill_value=0) > 1
            dups = posted[repeated]
            if len(dups) > 0:
                risk = "HIGH" if len(dups) > 20 else "MEDIUM"
                findings.append(GLFinding(
                    test_name="DUPLICATE_AMOUNT_USER",
                    risk_level=risk,
                    record_count=len(dups),
                    description=f"{len(dups)} asientos repiten {', '.join(compared[:-1])} y {compared[-1]}. "
                                f"Posible doble registro: confirme con el comprobante de cada uno.",
                    sample_records=largest(dups).drop(columns=["_amount", "_date"], errors="ignore").to_dict("records"),
                ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 4 — Weekend / holiday entries
    # ─────────────────────────────────────────────────────────────────────────
    if not df["_date"].isna().all():
        weekend_mask = df["_date"].dt.dayofweek >= 5
        weekend_entries = df[weekend_mask.fillna(False)]
        if len(weekend_entries) > 0:
            risk = "HIGH" if len(weekend_entries) > 10 else "MEDIUM"
            findings.append(GLFinding(
                test_name="WEEKEND_ENTRIES",
                risk_level=risk,
                record_count=len(weekend_entries),
                description=f"{len(weekend_entries)} asientos registrados en fines de semana. "
                            f"Requieren justificación de negocio.",
                sample_records=largest(weekend_entries).drop(columns=["_amount", "_date"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 5 — Off-hours entries (fuera del horario laboral, cualquier día) —
    # independiente de TEST 4: un asiento sabatino a media mañana y uno entre
    # semana a las 2am son riesgos distintos, así que se evalúan por separado
    # en vez de fusionar día y hora en una sola prueba.
    # ─────────────────────────────────────────────────────────────────────────
    hours_note = None
    if time_field in df.columns:
        parsed_time = [parse_hour(v) for v in df[time_field].tolist()]
        readable = [h for h in parsed_time if h is not None and h is not UNREADABLE]
        unreadable = sum(1 for h in parsed_time if h is UNREADABLE)
        # Si todas son las 00:00 la columna es una fecha exportada con hora vacía, no una hora de registro
        if not readable or all(h == 0 for h in readable):
            hours_note = f"No evaluado: la columna «{time_field}» no trae horas de registro."
            quality.add(f"«{time_field}»: no trae horas de registro; no se evaluó la prueba de asientos fuera de horario.")
            parsed_time = [None] * len(parsed_time)
        elif unreadable:
            quality.add(f"«{time_field}»: {unreadable} valor(es) sin una hora legible no entran en la prueba de fuera de horario.")
        df["_hour"] = pd.Series([None if h is None or h is UNREADABLE else h for h in parsed_time], index=df.index, dtype=float)
        off_hours_mask = df["_hour"].notna() & (
            (df["_hour"] < business_hours_start) | (df["_hour"] >= business_hours_end)
        )
        off_hours_entries = df[off_hours_mask]
        if len(off_hours_entries) > 0:
            pct = len(off_hours_entries) / len(df) * 100
            risk = "HIGH" if pct > 10 else "MEDIUM"
            findings.append(GLFinding(
                test_name="OFF_HOURS_ENTRIES",
                risk_level=risk,
                record_count=len(off_hours_entries),
                description=f"{len(off_hours_entries)} asientos registrados fuera del horario laboral habitual "
                            f"({business_hours_start:02d}:00–{business_hours_end:02d}:00), {pct:.1f}% del total. "
                            f"Requieren justificación de negocio — indicio típico de registro manual evitando supervisión.",
                sample_records=largest(off_hours_entries).drop(columns=["_amount", "_date", "_hour"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 6 — Unusual users (top poster outlier)
    # ─────────────────────────────────────────────────────────────────────────
    if user_field in df.columns:
        user_counts = df[user_field].value_counts()
        if len(user_counts) > 1:
            mean_posts = user_counts.mean()
            std_posts  = user_counts.std()
            outlier_users = user_counts[user_counts > mean_posts + 3 * std_posts]
            if len(outlier_users) > 0:
                findings.append(GLFinding(
                    test_name="HIGH_VOLUME_USER",
                    risk_level="MEDIUM",
                    record_count=int(outlier_users.sum()),
                    description=f"Usuarios con volumen de asientos >3σ sobre la media: "
                                f"{', '.join(outlier_users.index.tolist())}. Revisar segregación de funciones.",
                    sample_records=[{"user": u, "entry_count": int(c)} for u, c in outlier_users.items()],
                ))

    # ── Risk score ─────────────────────────────────────────────────────────────
    risk_weights = {"CRITICAL": 30, "HIGH": 20, "MEDIUM": 10, "LOW": 3}
    risk_score = min(100.0, sum(risk_weights.get(f.risk_level, 0) for f in findings))

    summary = {
        "total_entries":   len(df),
        "total_amount":    round(total_amount, 2),
        "period_start":    period_start,
        "period_end":      period_end,
        "closing_date":    closing_ts.date().isoformat() if closing_ts is not None else None,
        "end_of_period_note": closing_note,
        "off_hours_note":  hours_note,
        "findings_count":  len(findings),
        "high_risk_count": sum(1 for f in findings if f.risk_level in ("HIGH", "CRITICAL")),
        "risk_score":      risk_score,
    }

    return GLReport(
        total_entries=len(df),
        total_amount=round(total_amount, 2),
        period_start=period_start,
        period_end=period_end,
        findings=findings,
        risk_score=risk_score,
        summary=summary,
        data_warnings=quality.warnings,
    )
