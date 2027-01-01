"""Tarea 2.3 — Análisis de Nómina (Payroll).
Detecta empleados fantasma, pagos fuera de banda, ausencias sin descuento,
acumulaciones inusuales y concentración de pagos por aprobador.
"""
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from app.services.caats.parsing import DataQuality
from scipy import stats
from .ordering import largest


@dataclass
class PayrollFinding:
    test_name: str
    risk_level: str
    record_count: int
    description: str
    sample_records: list[dict] = field(default_factory=list)


@dataclass
class PayrollReport:
    total_employees: int
    total_payroll: float
    period: str | None
    findings: list[PayrollFinding]
    risk_score: float
    pay_distribution: dict
    summary: dict
    data_warnings: list[str] = field(default_factory=list)


def analyze_payroll(
    records: list[dict[str, Any]],
    employee_id_field: str = "employee_id",
    employee_name_field: str = "employee_name",
    gross_pay_field: str = "gross_pay",
    net_pay_field: str = "net_pay",
    department_field: str = "department",
    position_field: str = "position",
    start_date_field: str = "hire_date",
    period_field: str = "pay_period",
    approver_field: str = "approved_by",
    bank_account_field: str = "bank_account",
    z_score_threshold: float = 3.5,
    min_outlier_difference: float = 1.0,
) -> PayrollReport:
    """Analyze payroll data for ghost employees and compensation anomalies."""
    if not records:
        raise ValueError("No hay registros de nómina para analizar")

    df = pd.DataFrame(records)
    findings: list[PayrollFinding] = []

    quality = DataQuality()
    df["_gross"] = quality.amounts(df, gross_pay_field, required=True)
    df["_net"]   = quality.amounts(df, net_pay_field)
    total_payroll = float(df["_gross"].sum())
    employee_count = int(df[employee_id_field].nunique()) if employee_id_field in df.columns else len(df)

    period = str(df[period_field].iloc[0]) if period_field in df.columns and len(df) > 0 else None

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 1 — Ghost employees (no name, no department, no position)
    # ─────────────────────────────────────────────────────────────────────────
    ghost_cols = [c for c in [employee_name_field, department_field, position_field] if c in df.columns]
    if ghost_cols:
        ghost_mask = df[ghost_cols].isnull().any(axis=1) | (df[ghost_cols] == "").any(axis=1)
        ghosts = df[ghost_mask]
        if len(ghosts) > 0:
            findings.append(PayrollFinding(
                test_name="GHOST_EMPLOYEES",
                risk_level="CRITICAL",
                record_count=len(ghosts),
                description=f"{len(ghosts)} empleados con datos incompletos (sin nombre, depto o cargo). "
                            f"Total pagado: ${ghosts['_gross'].sum():,.0f}. Posibles empleados fantasma.",
                sample_records=largest(ghosts, "_gross").drop(columns=["_gross", "_net"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 2 — Pagos atípicos. Puntaje robusto de Iglewicz-Hoaglin (mediana y desviación absoluta mediana), por cargo cuando hay
    # suficientes personas. Con la media y la desviación estándar, dos salarios enormes inflaban la escala y no se marcaba ninguno.
    # ─────────────────────────────────────────────────────────────────────────
    if len(df) >= 5:
        outlier_index: list = []
        groups = [df]
        if position_field in df.columns:
            sizes = df[position_field].map(df[position_field].value_counts())
            large = df[sizes >= 5]
            rest = df[~(sizes >= 5)]
            groups = [g for _, g in large.groupby(position_field)] + ([rest] if len(rest) else [])
        for group in groups:
            values = group["_gross"].dropna()
            if len(group) < 2 or values.empty:
                continue
            median = float(values.median())
            above = values - median
            deviation = above.abs()
            mad = float(deviation.median())
            if mad > 0:
                score = 0.6745 * deviation / mad
            elif deviation.mean() > 0:   # más de la mitad gana lo mismo: se usa la desviación absoluta media
                score = deviation / (1.253314 * float(deviation.mean()))
            else:
                continue
            # Solo por arriba (un pago bajo suele ser un mes incompleto), y la diferencia debe ser relevante: en una planilla muy
            # pareja unos pocos dólares ya puntúan alto
            flagged = (score > z_score_threshold) & (above > min_outlier_difference * abs(median))
            outlier_index.extend(values[flagged].index)
        outliers = df.loc[outlier_index]
        if len(outliers) > 0:
            findings.append(PayrollFinding(
                test_name="PAY_OUTLIERS",
                risk_level="HIGH",
                record_count=len(outliers),
                description=f"{len(outliers)} pago(s) que superan {1 + min_outlier_difference:g} veces el salario típico "
                            f"(mediana ${df['_gross'].median():,.0f}) y quedan fuera de lo habitual para el grupo. "
                            f"Posibles errores o pagos no autorizados.",
                sample_records=largest(outliers, "_gross").drop(columns=["_gross", "_net"], errors="ignore").to_dict("records"),
            ))

    # Pago doble: la misma persona, el mismo período y el mismo monto más de una vez
    if employee_id_field in df.columns and period_field in df.columns:
        paid = df[df["_gross"].notna() & (df["_gross"] != 0) & df[employee_id_field].notna() & df[period_field].notna()]
        keys = pd.DataFrame({"who": paid[employee_id_field].astype(str).str.strip(), "when": paid[period_field].astype(str).str.strip(),
                             "cents": paid["_gross"].round(2)})
        repeated = paid[keys.duplicated(keep=False) & (keys["who"] != "") & (keys["when"] != "")]
        if len(repeated) > 0:
            extra = float(repeated.loc[keys.loc[repeated.index].duplicated(), "_gross"].sum())
            findings.append(PayrollFinding(
                test_name="DUPLICATE_PAYMENT",
                risk_level="HIGH",
                record_count=len(repeated),
                description=f"{len(repeated)} registros repiten empleado, período y monto — posible pago doble "
                            f"(pagado de más: ${extra:,.2f}). Confirme contra el comprobante del banco.",
                sample_records=largest(repeated, "_gross").drop(columns=["_gross", "_net"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 3 — Gross > Net (neto mayor que bruto → posible error de retenciones)
    # ─────────────────────────────────────────────────────────────────────────
    if net_pay_field in df.columns:
        net_gt_gross = df[df["_net"] > df["_gross"]]
        if len(net_gt_gross) > 0:
            findings.append(PayrollFinding(
                test_name="NET_EXCEEDS_GROSS",
                risk_level="HIGH",
                record_count=len(net_gt_gross),
                description=f"{len(net_gt_gross)} registros donde el pago neto supera el bruto. "
                            f"Error en cálculo de retenciones o manipulación.",
                sample_records=largest(net_gt_gross, "_gross").drop(columns=["_gross", "_net"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 4 — Duplicate bank accounts (mismo cuenta en diferentes empleados)
    # ─────────────────────────────────────────────────────────────────────────
    if bank_account_field in df.columns and employee_id_field in df.columns:
        accounts = quality.identity_keys(df, bank_account_field)
        unbanked = df[accounts == ""]
        if len(unbanked) > 0:
            people = int(unbanked[employee_id_field].nunique())
            findings.append(PayrollFinding(
                test_name="NO_BANK_ACCOUNT",
                risk_level="LOW",
                record_count=people,
                description=f"{people} empleado(s) sin cuenta bancaria registrada (vacía, «EFECTIVO» u otro texto de relleno). "
                            f"Verifique los recibos firmados y la identidad de quien cobra.",
                sample_records=largest(unbanked, "_gross").drop(columns=["_gross", "_net"], errors="ignore").to_dict("records"),
            ))
        acct_counts = df[accounts != ""].groupby(accounts[accounts != ""])[employee_id_field].nunique()
        shared_accts = acct_counts[acct_counts > 1]
        if len(shared_accts) > 0:
            shared_records = df[accounts.isin(shared_accts.index)]
            findings.append(PayrollFinding(
                test_name="SHARED_BANK_ACCOUNTS",
                risk_level="CRITICAL",
                record_count=len(shared_records),
                description=f"{len(shared_accts)} cuentas bancarias usadas por más de un empleado. "
                            f"Alta probabilidad de empleados fantasma o fraude.",
                sample_records=shared_records.head(10).drop(columns=["_gross", "_net"], errors="ignore").to_dict("records"),
            ))

    # ─────────────────────────────────────────────────────────────────────────
    # TEST 5 — Approver concentration
    # ─────────────────────────────────────────────────────────────────────────
    if approver_field in df.columns:
        approver_totals = df.groupby(approver_field)["_gross"].agg(["sum", "count"])
        top_approver = approver_totals.sort_values("sum", ascending=False).head(1)
        if len(top_approver) > 0:
            pct = float(top_approver["sum"].iloc[0] / total_payroll * 100) if total_payroll else 0
            if pct > 40:
                findings.append(PayrollFinding(
                    test_name="APPROVER_CONCENTRATION",
                    risk_level="MEDIUM",
                    record_count=int(top_approver["count"].iloc[0]),
                    description=f"Un solo aprobador autorizó el {pct:.1f}% de la nómina total. "
                                f"Revisar segregación de funciones.",
                    sample_records=[{"approver": top_approver.index[0], "total": float(top_approver["sum"].iloc[0]), "pct": pct}],
                ))

    # ── Pay distribution ───────────────────────────────────────────────────────
    pay_dist = {
        "mean":   round(float(df["_gross"].mean()), 2),
        "median": round(float(df["_gross"].median()), 2),
        "std":    round(float(df["_gross"].std()), 2),
        "min":    round(float(df["_gross"].min()), 2),
        "max":    round(float(df["_gross"].max()), 2),
        "p25":    round(float(df["_gross"].quantile(0.25)), 2),
        "p75":    round(float(df["_gross"].quantile(0.75)), 2),
        "p95":    round(float(df["_gross"].quantile(0.95)), 2),
    }
    if department_field in df.columns:
        pay_dist["by_department"] = (
            df.groupby(department_field)["_gross"]
              .agg(["mean", "count", "sum"])
              .round(2)
              .to_dict("index")
        )

    # ── Risk score ────────────────────────────────────────────────────────────
    risk_weights = {"CRITICAL": 35, "HIGH": 20, "MEDIUM": 10, "LOW": 3}
    risk_score = min(100.0, sum(risk_weights.get(f.risk_level, 0) for f in findings))

    summary = {
        "total_employees":  employee_count,
        "total_payroll":    round(total_payroll, 2),
        "period":           period,
        "findings_count":   len(findings),
        "critical_count":   sum(1 for f in findings if f.risk_level == "CRITICAL"),
        "risk_score":       risk_score,
    }

    return PayrollReport(
        total_employees=employee_count,
        total_payroll=round(total_payroll, 2),
        period=period,
        findings=findings,
        risk_score=risk_score,
        pay_distribution=pay_dist,
        summary=summary,
        data_warnings=quality.warnings,
    )
