"""Analytics router — CAATs (Computer-Assisted Audit Techniques).
Tareas 2.1–2.16:
  POST /analytics/gl               → Diario Mayor
  POST /analytics/ap               → Cuentas por Pagar
  POST /analytics/payroll          → Nómina
  POST /analytics/benford          → Ley de Benford
  POST /analytics/anomaly          → ML Anomaly Detection
  POST /analytics/sod              → Segregación de Funciones
  POST /analytics/vendor_master    → Integridad de Maestro de Proveedores
  POST /analytics/related_parties  → Partes Relacionadas y Conflicto de Interés (único motor de 2 datasets)
  POST /analytics/expenses         → Gastos de Representación / Viáticos (T&E)
  POST /analytics/revenue_cutoff   → Corte de Ingresos
  POST /analytics/bid_rigging      → Licitación Colusoria
  POST /analytics/ar_aging         → Antigüedad de Cuentas por Cobrar
  POST /analytics/fixed_assets     → Activo Fijo — Existencia y Depreciación
  POST /analytics/structuring      → Pitufeo / Smurfing
  POST /analytics/missing_trader   → Missing Trader / Carrusel de IVA
  POST /analytics/tax_haven        → Concentración en Jurisdicciones de Baja Tributación
  POST /analytics/dte_validation   → Suite de Validación DTE (esquema, sello, firma; con `mh_consultas`, también contra Hacienda)
  POST /analytics/dte_mh           → Consulta pública de Hacienda para un lote (máx. 25) de DTE
  POST /analytics/sanctions_screening → Screening de Sanciones (OFAC SDN + Lista Consolidada ONU)
  POST /analytics/{motor}/archivo  → El mismo análisis leyendo el archivo completo (motores tabulares, hasta 100,000 filas)
"""
import dataclasses
import functools
import json
import math
import threading
import pandas as pd
from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field, ValidationError
from typing import Any, Optional, get_type_hints

from app.config import settings
from app.routers.connectors import MAX_ANALYSIS_ROWS, as_browser_sends, read_table
from app.services.auth import verify_internal_key
from app.services.caats.ordering import all_exceptions
from app.services.caats.parsing import PARTIAL_PREFIX, DataQuality, adapt_amounts
from app.services.caats.gl_analysis import analyze_gl
from app.services.caats.ap_analysis import analyze_ap
from app.services.caats.payroll_analysis import analyze_payroll
from app.services.caats.benford import analyze_benford
from app.services.caats.anomaly_detection import detect_anomalies
from app.services.caats.sod_analysis import analyze_sod
from app.services.caats.vendor_master_analysis import analyze_vendor_master
from app.services.caats.related_parties_analysis import analyze_related_parties
from app.services.caats.expenses_analysis import analyze_expenses
from app.services.caats.revenue_cutoff_analysis import analyze_revenue_cutoff
from app.services.caats.bid_rigging_analysis import analyze_bid_rigging
from app.services.caats.ar_aging_analysis import analyze_ar_aging
from app.services.caats.fixed_assets_analysis import analyze_fixed_assets
from app.services.caats.structuring_analysis import analyze_structuring
from app.services.caats.missing_trader_analysis import analyze_missing_trader
from app.services.caats.tax_haven_analysis import analyze_tax_haven_concentration
from app.services.caats.dte_validation_analysis import analyze_dte_validation
from app.services.caats.dte_mh import MAX_LOTE_MH, consultar_lote
from app.services.caats.sanctions_screening import analyze_sanctions_screening

router = APIRouter()

# Los análisis corren en el grupo de hilos: sin tope, varios archivos grandes a la vez agotan la memoria del servidor.
_TURNOS = threading.BoundedSemaphore(2)
# Menor que el límite de nginx (120 s): quien no alcanza turno recibe aviso en vez de quedar en cola sin que nadie lo espere.
_ESPERA_SEGUNDOS = 45


def _en_turno(funcion):
    @functools.wraps(funcion)
    def envuelta(*args, **kwargs):
        if not _TURNOS.acquire(timeout=_ESPERA_SEGUNDOS):
            raise HTTPException(status_code=503, detail="Hay otros análisis en curso. Intente de nuevo en un momento.")
        try:
            with all_exceptions(getattr(kwargs.get("request"), "full_exceptions", False)):
                return funcion(*args, **kwargs)
        finally:
            _TURNOS.release()
    return envuelta


def _serialize(obj: Any) -> Any:
    """Recursively convert dataclasses/dataframes to JSON-safe types.

    NaN/Inf surgen cuando un campo esperado (ej. gross_pay) no existe en los
    datos recibidos — pandas produce columnas vacías y sus estadísticas (mean,
    std, etc.) son NaN. `json.dumps` no puede serializar NaN/Infinity (no son
    JSON válido) y esto tumbaba el servicio entero con un 500 en vez de
    devolver un resultado parcial. Se convierten a `null` aquí, en el borde de
    salida, para que CUALQUIER análisis con datos incompletos degrade con
    gracia en vez de crashear — no solo para los datos de muestra del demo.
    """
    if dataclasses.is_dataclass(obj) and not isinstance(obj, type):
        return {k: _serialize(v) for k, v in dataclasses.asdict(obj).items()}
    if isinstance(obj, list):
        return [_serialize(i) for i in obj]
    if isinstance(obj, dict):
        return {k: _serialize(v) for k, v in obj.items()}
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        return None
    return obj


def _respond(report: Any) -> dict:
    """Serializa el informe y antepone a `interpretation` los avisos de datos (`data_warnings`): así los muestran la pantalla y el PDF.
    Si el primer aviso es el de resultado parcial, además se marca `partial`."""
    data = _serialize(report)
    warnings = data.get("data_warnings")
    if warnings:
        if warnings[0].startswith(PARTIAL_PREFIX):
            data["partial"] = True
        data["interpretation"] = " ".join([*warnings, data.get("interpretation") or ""]).strip()
    return data


# ─── Shared request models ─────────────────────────────────────────────────────
class DetailRequest(BaseModel):
    full_exceptions: bool = Field(False, description="Devolver todas las excepciones de cada prueba (Excel de seguimiento), no solo la muestra de la pantalla")


class RecordsRequest(DetailRequest):
    records: list[dict[str, Any]] = Field(..., description="Lista de registros a analizar")
    field_mapping: Optional[dict[str, str]] = Field(
        None,
        description="Mapeo opcional de nombres de campo: {'amount': 'monto', ...}",
    )


class CutoffRequest(RecordsRequest):
    """Motores que dependen del corte: Diario Mayor, antigüedad de cartera, activo fijo y corte de ingresos."""
    closing_date: Optional[str] = Field(
        None,
        description="Fecha de cierre del período (AAAA-MM-DD), p. ej. el fin del período examinado de la auditoría. Sin ella no se evalúa lo que depende del corte y el resultado lo dice",
    )


class DteValidationRequest(RecordsRequest):
    mh_consultas: Optional[list[dict[str, Any]]] = Field(
        None,
        description="Respuestas de /analytics/dte_mh para estos documentos: si se mandan, el informe también confirma cada documento con Hacienda",
    )


class AmountsRequest(BaseModel):
    amounts: list[Any] = Field(..., description="Montos tal como vienen en el archivo (número o texto)")
    records: Optional[list[dict[str, Any]]] = Field(None, description="Registros originales (opcional, para muestreo)")


class AnomalyRequest(DetailRequest):
    records: list[dict[str, Any]] = Field(..., description="Lista de registros")
    numeric_fields: list[str] = Field(..., description="Campos numéricos a usar como features")
    contamination: float = Field(0.05, ge=0.01, le=0.5, description="Fracción esperada de anomalías")


class DualRecordsRequest(DetailRequest):
    """Único motor CAATs que necesita DOS datasets — transacciones a analizar
    más un registro de referencia (partes relacionadas) contra el cual cruzarlas."""
    records: list[dict[str, Any]] = Field(..., description="Transacciones a analizar")
    field_mapping: Optional[dict[str, str]] = Field(None, description="Mapeo de campos de las transacciones")
    reference_records: list[dict[str, Any]] = Field(..., description="Registro de partes relacionadas/nómina")
    reference_field_mapping: Optional[dict[str, str]] = Field(None, description="Mapeo de campos del registro de referencia")


# ─── Archivo completo ─────────────────────────────────────────────────────────
# DTE recibe JSON y sanciones tarda cerca de 0.3 s por nombre (con miles de nombres pasaría del tiempo máximo): no van por aquí.
FILE_ENGINES = frozenset({
    "gl", "ap", "payroll", "benford", "anomaly", "sod", "vendor_master", "related_parties", "expenses", "revenue_cutoff", "bid_rigging",
    "ar_aging", "fixed_assets", "structuring", "missing_trader", "tax_haven",
})


def _partial_coverage(tables: list[dict]) -> dict | None:
    """Mismo aviso que arma la pantalla (`withCoverage`) cuando ni siquiera el servidor leyó todas las filas."""
    partial = [t for t in tables if t["truncated"]]
    if not partial:
        return None
    analyzed, total = sum(t["rowCount"] for t in partial), sum(t["totalRows"] for t in partial)
    return {
        "analyzed_rows": analyzed,
        "total_rows": total,
        "notice": f"{PARTIAL_PREFIX}: se analizaron {analyzed:,} de {total:,} filas ({analyzed / total * 100:.1f} %). "
                  f"No concluya sobre la población completa.",
    }


@router.post("/{engine}/archivo")
@_en_turno
def analyze_whole_file(
    engine: str,
    file: UploadFile = File(...),
    params: str = Form(...),
    reference_file: UploadFile | None = File(None),
    x_internal_key: str | None = Header(default=None),
):
    """El mismo análisis de `/analytics/{engine}` leyendo todas las filas del archivo. El navegador solo recibe las primeras 5,000, así que
    para un archivo mayor manda el archivo y, en `params`, el cuerpo de siempre sin las filas. No se guarda nada."""
    verify_internal_key(x_internal_key)
    if engine not in FILE_ENGINES:
        raise HTTPException(status_code=404, detail="Este análisis no admite el archivo completo")
    try:
        body = json.loads(params)
    except ValueError:
        body = None
    if not isinstance(body, dict):
        raise HTTPException(status_code=422, detail="Parámetros del análisis no válidos")

    def rows_of(upload: UploadFile, header_key: str) -> list[dict]:
        header = body.pop(header_key, None)
        table = read_table(upload.filename or "", upload.file.read(), header if isinstance(header, int) else None, MAX_ANALYSIS_ROWS, row_numbers=True)
        tables.append(table)
        return [{k: as_browser_sends(v) for k, v in row.items()} for row in table.pop("rows")]

    tables: list[dict] = []
    rows = rows_of(file, "header_row")
    if engine == "benford":
        column = body.pop("amount_column", None)
        body["amounts"] = [v for v in (row.get(column) for row in rows) if v is not None and str(v).strip() != ""]
    else:
        body["records"] = rows
    if reference_file is not None:
        body["reference_records"] = rows_of(reference_file, "reference_header_row")

    run = next(r.endpoint for r in router.routes if r.path == f"/{engine}")
    try:
        request = get_type_hints(run)["request"](**body)
    except ValidationError as e:
        raise HTTPException(status_code=422, detail=f"Parámetros del análisis no válidos: {e.errors()[0]['msg']}")
    with all_exceptions(getattr(request, "full_exceptions", False), tables[0]["rowNumbers"]):
        result = run.__wrapped__(request, x_internal_key)   # sin volver a pedir turno: este ya lo tiene
    coverage = _partial_coverage(tables)
    return {**result, "coverage": coverage} if coverage else result


# ─── GL ───────────────────────────────────────────────────────────────────────
# Las rutas que solo calculan van como `def`: FastAPI las ejecuta en otro hilo y un análisis grande no congela el resto del servicio.


@router.post("/gl")
@_en_turno
def gl_analysis(
    request: CutoffRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.1 — Análisis de Diario Mayor."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_gl(
            entries=request.records,
            amount_field=fm.get("amount", "amount"),
            date_field=fm.get("date", "date"),
            user_field=fm.get("user", "posted_by"),
            account_field=fm.get("account", "account_code"),
            description_field=fm.get("description", "description"),
            time_field=fm.get("time", "time"),
            closing_date=request.closing_date,
            journal_entry_field=fm.get("journal_entry", "journal_entry_id"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── AP ───────────────────────────────────────────────────────────────────────
@router.post("/ap")
@_en_turno
def ap_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.2 — Análisis de Cuentas por Pagar."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_ap(
            invoices=request.records,
            amount_field=fm.get("amount", "amount"),
            vendor_field=fm.get("vendor_id", "vendor_id"),
            vendor_name_field=fm.get("vendor_name", "vendor_name"),
            invoice_no_field=fm.get("invoice_number", "invoice_number"),
            date_field=fm.get("date", "invoice_date"),
            payment_date_field=fm.get("payment_date", "payment_date"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Payroll ──────────────────────────────────────────────────────────────────
@router.post("/payroll")
@_en_turno
def payroll_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.3 — Análisis de Nómina."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_payroll(
            records=request.records,
            employee_id_field=fm.get("employee_id", "employee_id"),
            employee_name_field=fm.get("employee_name", "employee_name"),
            gross_pay_field=fm.get("gross_pay", "gross_pay"),
            net_pay_field=fm.get("net_pay", "net_pay"),
            department_field=fm.get("department", "department"),
            position_field=fm.get("position", "position"),
            approver_field=fm.get("approved_by", "approved_by"),
            bank_account_field=fm.get("bank_account", "bank_account"),
            period_field=fm.get("pay_period", "pay_period"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Benford ──────────────────────────────────────────────────────────────────
@router.post("/benford")
@_en_turno
def benford_analysis(
    request: AmountsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.4 — Análisis de Ley de Benford."""
    verify_internal_key(x_internal_key)
    try:
        # Los montos se leen aquí, con las mismas reglas que el resto de análisis: lo ilegible se avisa, no se adivina
        quality = DataQuality()
        amounts, note = adapt_amounts(request.amounts)
        if note:
            quality.add(note)
        column = pd.DataFrame({"monto": pd.Series(amounts, dtype=object)})
        values = quality.amounts(column, "monto", required=True)
        result = analyze_benford(
            amounts=values.fillna(0).tolist(),
            raw_records=request.records,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    data = _serialize(result)
    data["data_warnings"] = quality.warnings
    return _respond(data)


# ─── Anomaly Detection ────────────────────────────────────────────────────────
@router.post("/anomaly")
@_en_turno
def anomaly_detection(
    request: AnomalyRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.5 — Detección de anomalías ML (Isolation Forest)."""
    verify_internal_key(x_internal_key)
    try:
        result = detect_anomalies(
            records=request.records,
            numeric_fields=request.numeric_fields,
            contamination=request.contamination,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Segregación de Funciones (SoD) ───────────────────────────────────────────
@router.post("/sod")
@_en_turno
def sod_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.6 — Segregación de Funciones sobre matriz usuario-permiso."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_sod(
            records=request.records,
            user_field=fm.get("user", "user"),
            permission_field=fm.get("permission", "permission"),
            user_name_field=fm.get("user_name", "user_name"),
            department_field=fm.get("department", "department"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Integridad de Maestro de Proveedores ─────────────────────────────────────
@router.post("/vendor_master")
@_en_turno
def vendor_master_analysis(
    request: CutoffRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.7 — Integridad de Maestro de Proveedores."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_vendor_master(
            vendors=request.records,
            vendor_id_field=fm.get("vendor_id", "vendor_id"),
            vendor_name_field=fm.get("vendor_name", "vendor_name"),
            tax_id_field=fm.get("tax_id", "tax_id"),
            bank_account_field=fm.get("bank_account", "bank_account"),
            address_field=fm.get("address", "address"),
            status_field=fm.get("status", "status"),
            last_activity_field=fm.get("last_activity_date", "last_activity_date"),
            closing_date=request.closing_date,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Partes Relacionadas y Conflicto de Interés ───────────────────────────────
@router.post("/related_parties")
@_en_turno
def related_parties_analysis(
    request: DualRecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.8 — Cruce de transacciones contra el registro de partes relacionadas."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    rfm = request.reference_field_mapping or {}
    try:
        result = analyze_related_parties(
            transactions=request.records,
            related_parties=request.reference_records,
            vendor_id_field=fm.get("vendor_id", "vendor_id"),
            vendor_name_field=fm.get("vendor_name", "vendor_name"),
            tax_id_field=fm.get("tax_id", "tax_id"),
            amount_field=fm.get("amount", "amount"),
            date_field=fm.get("date", "date"),
            party_name_field=rfm.get("party_name", "party_name"),
            party_tax_id_field=rfm.get("tax_id", "tax_id"),
            relationship_field=rfm.get("relationship", "relationship"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Gastos de Representación / Viáticos (T&E) ────────────────────────────────
@router.post("/expenses")
@_en_turno
def expenses_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.9 — Análisis de Gastos de Representación / Viáticos."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_expenses(
            records=request.records,
            amount_field=fm.get("amount", "amount"),
            employee_id_field=fm.get("employee_id", "employee_id"),
            employee_name_field=fm.get("employee_name", "employee_name"),
            date_field=fm.get("date", "date"),
            category_field=fm.get("category", "category"),
            approver_field=fm.get("approved_by", "approved_by"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Corte de Ingresos ─────────────────────────────────────────────────────────
@router.post("/revenue_cutoff")
@_en_turno
def revenue_cutoff_analysis(
    request: CutoffRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.10 — Corte de Ingresos (Revenue Cutoff)."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_revenue_cutoff(
            records=request.records,
            invoice_number_field=fm.get("invoice_number", "invoice_number"),
            customer_name_field=fm.get("vendor_name", "customer_name"),
            amount_field=fm.get("amount", "amount"),
            invoice_date_field=fm.get("date", "date"),
            delivery_date_field=fm.get("delivery_date", "delivery_date"),
            closing_date=request.closing_date,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Licitación Colusoria ──────────────────────────────────────────────────────
@router.post("/bid_rigging")
@_en_turno
def bid_rigging_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.11 — Licitación Colusoria (Bid Rigging)."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_bid_rigging(
            records=request.records,
            tender_id_field=fm.get("tender_id", "tender_id"),
            bidder_name_field=fm.get("vendor_name", "bidder_name"),
            amount_field=fm.get("amount", "amount"),
            is_winner_field=fm.get("is_winner", "is_winner"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Antigüedad de Cuentas por Cobrar ──────────────────────────────────────────
@router.post("/ar_aging")
@_en_turno
def ar_aging_analysis(
    request: CutoffRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.12 — Antigüedad de Cuentas por Cobrar y Notas de Crédito."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_ar_aging(
            records=request.records,
            customer_name_field=fm.get("vendor_name", "customer_name"),
            invoice_number_field=fm.get("invoice_number", "invoice_number"),
            amount_field=fm.get("amount", "amount"),
            due_date_field=fm.get("due_date", "due_date"),
            is_credit_note_field=fm.get("is_credit_note", "is_credit_note"),
            invoice_date_field=fm.get("date", "date"),
            closing_date=request.closing_date,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Activo Fijo — Existencia y Depreciación ───────────────────────────────────
@router.post("/fixed_assets")
@_en_turno
def fixed_assets_analysis(
    request: CutoffRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.13 — Activo Fijo — Existencia y Depreciación."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_fixed_assets(
            records=request.records,
            asset_id_field=fm.get("asset_id", "asset_id"),
            asset_name_field=fm.get("asset_name", "asset_name"),
            acquisition_date_field=fm.get("acquisition_date", "acquisition_date"),
            cost_field=fm.get("cost", "cost"),
            useful_life_field=fm.get("useful_life_years", "useful_life_years"),
            accumulated_depreciation_field=fm.get("accumulated_depreciation", "accumulated_depreciation"),
            status_field=fm.get("status", "status"),
            last_check_field=fm.get("last_physical_check_date", "last_physical_check_date"),
            closing_date=request.closing_date,
            residual_value_field=fm.get("residual_value", "residual_value"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Pitufeo / Smurfing ─────────────────────────────────────────────────────────
@router.post("/structuring")
@_en_turno
def structuring_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.14 — Pitufeo / Smurfing (Structuring)."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_structuring(
            records=request.records,
            account_holder_field=fm.get("account_holder", "account_holder"),
            amount_field=fm.get("amount", "amount"),
            date_field=fm.get("date", "date"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Missing Trader / Carrusel de IVA ──────────────────────────────────────────
@router.post("/missing_trader")
@_en_turno
def missing_trader_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.15 — Missing Trader / Carrusel de IVA."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_missing_trader(
            records=request.records,
            vendor_name_field=fm.get("vendor_name", "vendor_name"),
            amount_field=fm.get("amount", "amount"),
            date_field=fm.get("date", "date"),
            tax_id_field=fm.get("tax_id", "tax_id"),
            address_field=fm.get("address", "address"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Concentración en Jurisdicciones de Baja Tributación ───────────────────────
@router.post("/tax_haven")
@_en_turno
def tax_haven_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.16 — Concentración en Jurisdicciones de Baja Tributación."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        result = analyze_tax_haven_concentration(
            records=request.records,
            counterparty_name_field=fm.get("vendor_name", "vendor_name"),
            amount_field=fm.get("amount", "amount"),
            jurisdiction_field=fm.get("jurisdiction", "jurisdiction"),
            date_field=fm.get("date", "date"),
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _respond(result)


# ─── Suite de Validación DTE ───────────────────────────────────────────────────
@router.post("/dte_validation")
@_en_turno
def dte_validation_analysis(
    request: DteValidationRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.17 — Valida un lote de DTEs (JSON completo, no tabular) contra el
    esquema técnico oficial de Hacienda, el Sello de Recepción, y la integridad
    de la firma electrónica. No usa field_mapping — la estructura del DTE la
    define Hacienda, no un mapeo de columnas del auditor."""
    verify_internal_key(x_internal_key)
    try:
        result = analyze_dte_validation(dtes=request.records, mh_consultas=request.mh_consultas)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _serialize(result)


@router.post("/dte_mh")
async def dte_mh_consulta(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Consulta pública de Hacienda para un lote de DTE (de cada registro solo se lee el bloque `identificacion`). Máximo
    `MAX_LOTE_MH` por llamada: se consulta uno a la vez con una pausa, así que el navegador reparte los lotes y luego manda las
    respuestas a /dte_validation como `mh_consultas`."""
    verify_internal_key(x_internal_key)
    try:
        consultas = await consultar_lote(request.records)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"consultas": consultas, "max_lote": MAX_LOTE_MH}


# ─── Screening de Sanciones (OFAC + ONU) ───────────────────────────────────────
@router.post("/sanctions_screening")
async def sanctions_screening_analysis(
    request: RecordsRequest,
    x_internal_key: str | None = Header(default=None),
):
    """Tarea 2.18 — Screening de proveedores/clientes contra OFAC SDN + Lista
    Consolidada ONU (watchlist_entries, sincronizada por
    apps/api/src/watchlists). Único motor con datos externos — lee la lista
    directamente de la base en vez de recibirla por parámetro, ver
    app/services/watchlists/matcher.py."""
    verify_internal_key(x_internal_key)
    fm = request.field_mapping or {}
    try:
        with all_exceptions(request.full_exceptions):
            result = await analyze_sanctions_screening(
                vendors=request.records,
                vendor_name_field=fm.get("vendor_name", "vendor_name"),
                tax_id_field=fm.get("tax_id", "tax_id"),
                jurisdiction_field=fm.get("jurisdiction", "jurisdiction"),
            )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return _serialize(result)
