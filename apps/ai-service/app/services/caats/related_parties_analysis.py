"""Partes Relacionadas y Conflicto de Interés.
Cruza transacciones (proveedores/clientes) contra un registro de partes
relacionadas (accionistas, directores, familiares, filiales, empleados —
la nómina propia se aporta como filas con relationship='Empleado' en el
mismo registro) para detectar transacciones con una parte vinculada NO
revelada, o compras dirigidas a un proveedor donde un empleado tiene una
participación oculta. Único motor CAATs que cruza DOS fuentes de datos en
vez de una — el registro de partes relacionadas suele ser una lista corta
(decenas de filas), muy distinta en tamaño al universo de transacciones.
"""
import unicodedata
from dataclasses import dataclass, field
from typing import Any

import pandas as pd
from rapidfuzz import fuzz

from app.services.caats.parsing import DataQuality


@dataclass
class RelatedPartyFinding:
    test_name: str
    risk_level: str
    record_count: int
    description: str
    sample_records: list[dict] = field(default_factory=list)


@dataclass
class RelatedPartyReport:
    total_transactions: int
    total_related_parties: int
    matched_transaction_count: int
    matched_amount: float
    findings: list[RelatedPartyFinding]
    risk_score: float
    exposure_by_party: list[dict]
    summary: dict
    data_warnings: list[str] = field(default_factory=list)


def _norm(text: Any) -> str:
    if pd.isna(text) or text is None:
        return ""
    normalized = unicodedata.normalize("NFD", str(text).strip().lower())
    return "".join(c for c in normalized if unicodedata.category(c) != "Mn")


def _tax_key(value: Any) -> str:
    """
    NIT/DUI/NCR comparable: sin guiones ni espacios, sin el «.0» que deja una lectura numérica y sin ceros a la izquierda
    (la hoja de cálculo se los come).
    """
    if value is None or pd.isna(value):
        return ""
    text = str(value).strip()
    if text.endswith(".0") and text[:-2].isdigit():
        text = text[:-2]
    return "".join(c for c in text.upper() if c.isalnum()).lstrip("0")


# Formas societarias y conectores: «Comercial Pérez, S.A. de C.V.» y «Comercial Pérez SA de CV» son la misma
_LEGAL_WORDS = {"sa", "de", "cv", "sas", "srl", "ltda", "limitada", "sociedad", "anonima", "capital", "variable", "inc", "llc", "y", "the"}
_FUZZY_THRESHOLD = 90


def _name_words(name: str) -> tuple[str, ...]:
    """Palabras significativas de un nombre ya normalizado, sin puntuación ni forma societaria."""
    plain = name.replace(".", "")   # «S.A.» → «sa», «C.V.» → «cv»
    words = "".join(c if c.isalnum() else " " for c in plain).split()
    return tuple(w for w in words if w not in _LEGAL_WORDS)


def _name_match(a: str, b: str) -> bool:
    """Coincidencia solo por nombre: palabras completas en cualquier orden, o un parecido muy alto (errores de digitación).
    Con una sola palabra se exige que sea el nombre entero: «Ana» no es «Ferretería Santa Ana»."""
    wa, wb = _name_words(a), _name_words(b)
    if not wa or not wb:
        return False
    sa, sb = set(wa), set(wb)
    if sa == sb:
        return True
    if min(len(sa), len(sb)) < 2:
        return False
    if sa <= sb or sb <= sa:
        return True
    return fuzz.token_sort_ratio(" ".join(wa), " ".join(wb)) >= _FUZZY_THRESHOLD


def analyze_related_parties(
    transactions: list[dict[str, Any]],
    related_parties: list[dict[str, Any]],
    vendor_id_field: str = "vendor_id",
    vendor_name_field: str = "vendor_name",
    tax_id_field: str = "tax_id",
    amount_field: str = "amount",
    date_field: str = "date",
    party_name_field: str = "party_name",
    party_tax_id_field: str = "tax_id",
    relationship_field: str = "relationship",
) -> RelatedPartyReport:
    """Cruza transacciones contra el registro de partes relacionadas."""
    if not transactions:
        raise ValueError("No hay transacciones para analizar")
    if not related_parties:
        raise ValueError("No hay registro de partes relacionadas para cruzar")

    tx = pd.DataFrame(transactions)
    rp = pd.DataFrame(related_parties)

    if vendor_name_field not in tx.columns:
        raise ValueError("Se requiere la columna de nombre de contraparte en las transacciones")
    if party_name_field not in rp.columns or relationship_field not in rp.columns:
        raise ValueError("Se requieren las columnas de nombre y relación en el registro de partes relacionadas")

    quality = DataQuality()
    tx["_amount"] = quality.amounts(tx, amount_field, required=True)
    tx["_vendor_name_norm"] = tx[vendor_name_field].apply(_norm)
    tx["_tax_norm"] = tx[tax_id_field].apply(_tax_key) if tax_id_field in tx.columns else ""

    rp["_party_name_norm"] = rp[party_name_field].apply(_norm)
    rp["_party_tax_norm"] = rp[party_tax_id_field].apply(_tax_key) if party_tax_id_field in rp.columns else ""
    rp = rp[rp["_party_name_norm"] != ""].copy()
    # Una persona con dos cargos (accionista y director) es UNA parte: se juntan los cargos para no sumar dos veces sus operaciones
    roles = rp[relationship_field].map(lambda v: str(v).strip() if pd.notna(v) and str(v).strip() else "Sin especificar")
    same = rp["_party_name_norm"].map(lambda n: " ".join(sorted(_name_words(n)))) + "|" + rp["_party_tax_norm"].astype(str)
    joined = roles.groupby(same, sort=False).agg(lambda s: ", ".join(dict.fromkeys(s)))
    rp[relationship_field] = same.map(joined)
    rp = rp[~same.duplicated()]

    findings: list[RelatedPartyFinding] = []
    matched_by_tax: list[dict] = []
    matched_by_name: list[dict] = []
    exposure: dict[str, dict] = {}
    matched_rows: set = set()

    for _, party in rp.iterrows():
        party_name = str(party[party_name_field]).strip()
        relationship = str(party[relationship_field]).strip() if pd.notna(party[relationship_field]) else "Sin especificar"
        party_tax = party["_party_tax_norm"]

        # Match fuerte: mismo NIT/RUC normalizado (evita falsos positivos de nombre)
        tax_matches = tx[(tx["_tax_norm"] != "") & (party_tax != "") & (tx["_tax_norm"] == party_tax)] if party_tax else tx.iloc[0:0]
        # Match débil: nombre por substring, EXCLUYENDO transacciones ya capturadas por NIT
        name_matches = tx[tx["_vendor_name_norm"].apply(lambda v: _name_match(v, party["_party_name_norm"]))]
        if len(tax_matches) > 0:
            name_matches = name_matches[~name_matches.index.isin(tax_matches.index)]
        matched_rows.update(tax_matches.index)
        matched_rows.update(name_matches.index)

        if len(tax_matches) > 0:
            total = float(tax_matches["_amount"].sum())
            matched_by_tax.append({
                "parte_relacionada": party_name, "relacion": relationship,
                "transacciones": len(tax_matches), "monto_total": round(total, 2),
            })
            exposure.setdefault(party_name, {"parte_relacionada": party_name, "relacion": relationship, "transacciones": 0, "monto_total": 0.0})
            exposure[party_name]["transacciones"] += len(tax_matches)
            exposure[party_name]["monto_total"] += total

        if len(name_matches) > 0:
            total = float(name_matches["_amount"].sum())
            matched_by_name.append({
                "parte_relacionada": party_name, "relacion": relationship,
                "transacciones": len(name_matches), "monto_total": round(total, 2),
            })
            exposure.setdefault(party_name, {"parte_relacionada": party_name, "relacion": relationship, "transacciones": 0, "monto_total": 0.0})
            exposure[party_name]["transacciones"] += len(name_matches)
            exposure[party_name]["monto_total"] += total

    if matched_by_tax:
        findings.append(RelatedPartyFinding(
            test_name="RELATED_PARTY_MATCH_TAX_ID",
            risk_level="CRITICAL",
            record_count=sum(m["transacciones"] for m in matched_by_tax),
            description=f"{len(matched_by_tax)} parte(s) relacionada(s) con transacciones confirmadas por NIT/RUC — "
                        f"coincidencia exacta de identidad tributaria, no solo de nombre. Verificar si estas transacciones "
                        f"fueron reveladas como partes relacionadas en los estados financieros.",
            sample_records=sorted(matched_by_tax, key=lambda m: -m["monto_total"])[:10],
        ))

    if matched_by_name:
        findings.append(RelatedPartyFinding(
            test_name="RELATED_PARTY_MATCH_NAME",
            risk_level="HIGH",
            record_count=sum(m["transacciones"] for m in matched_by_name),
            description=f"{len(matched_by_name)} parte(s) relacionada(s) con transacciones coincidentes solo por nombre "
                        f"(sin NIT que lo confirme) — señal más débil, puede incluir falsos positivos por nombres similares "
                        f"entre entidades distintas. Requiere confirmación manual antes de concluir.",
            sample_records=sorted(matched_by_name, key=lambda m: -m["monto_total"])[:10],
        ))

    employee_matches = [m for m in (matched_by_tax + matched_by_name) if _norm("Empleado") in _norm(m["relacion"]).split(", ")]
    if employee_matches:
        findings.append(RelatedPartyFinding(
            test_name="EMPLOYEE_AS_COUNTERPARTY",
            risk_level="CRITICAL",
            record_count=len(employee_matches),
            description=f"{len(employee_matches)} empleado(s) de la nómina propia aparece(n) como contraparte de una "
                        f"transacción — posible participación oculta de un empleado en un proveedor/cliente sin revelar.",
            sample_records=employee_matches[:10],
        ))

    exposure_by_party = sorted(exposure.values(), key=lambda e: -e["monto_total"])
    for e in exposure_by_party:
        e["monto_total"] = round(e["monto_total"], 2)

    # Cada operación cuenta una vez aunque coincida con varias partes: el total nunca puede pasar del archivo
    matched_amount = float(tx.loc[tx.index.isin(matched_rows), "_amount"].sum())
    matched_transaction_count = len(matched_rows)

    risk_weights = {"CRITICAL": 35, "HIGH": 20, "MEDIUM": 10, "LOW": 3}
    risk_score = min(100.0, sum(risk_weights.get(f.risk_level, 0) for f in findings))

    summary = {
        "total_transactions":        len(tx),
        "total_related_parties":     len(rp),
        "matched_transaction_count": matched_transaction_count,
        "matched_amount":            round(matched_amount, 2),
        "findings_count":            len(findings),
        "critical_count":            sum(1 for f in findings if f.risk_level == "CRITICAL"),
        "risk_score":                risk_score,
    }

    return RelatedPartyReport(
        total_transactions=len(tx),
        total_related_parties=len(rp),
        matched_transaction_count=matched_transaction_count,
        matched_amount=round(matched_amount, 2),
        findings=findings,
        risk_score=risk_score,
        exposure_by_party=exposure_by_party,
        summary=summary,
        data_warnings=quality.warnings,
    )
