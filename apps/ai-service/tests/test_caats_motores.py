"""Pruebas de lógica de los motores CAATs (POST /analytics/*), con los datos de muestra de la pantalla de analítica.

`tests/fixtures/caats_samples.json` es una copia de `SAMPLE_DATA` de `apps/web/src/app/dashboard/analytics/page.tsx` (la opción «Datos de muestra»).
Cada muestra trae hallazgos PLANTADOS a propósito (ver los comentarios de esa pantalla); estas pruebas fijan que cada motor los encuentra, que no marca
de más, y los números exactos que ve el usuario. Si cambias una muestra en la pantalla, regenera el archivo: desde la raíz del repositorio, con Node, se extrae `SAMPLE_DATA` de esa página (el objeto literal que
empieza en `const SAMPLE_DATA` y termina en la primera línea `};`) y se guardan las 17 claves de arriba; después corre estas pruebas y revisa a mano lo que cambie.

Antes (2026-12-04) solo `ap`, `vendor_master` y `dte_*` tenían alguna prueba; los otros 14 motores no tenían ninguna.
"""
import dataclasses
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql://x:x@127.0.0.1:1/x")
os.environ.setdefault("SUPABASE_URL", "https://x.invalid")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "x")
os.environ.setdefault("GEMINI_API_KEY", "x")

from fastapi.testclient import TestClient

import main as main_module
from app.config import settings
from app.services.caats.ap_analysis import analyze_ap
from app.services.caats.benford import analyze_benford
from app.services.caats.dte_validation_analysis import analyze_dte_validation
from app.services.caats.gl_analysis import analyze_gl

MUESTRAS = json.loads((Path(__file__).parent / "fixtures" / "caats_samples.json").read_text(encoding="utf-8"))
CLAVE = "clave-de-prueba-caats"
MOTORES = list(MUESTRAS.keys())


# La pantalla de muestra no manda fecha de cierre: los motores que miden contra el corte la reciben aquí
CIERRE = {"vendor_master": "2025-08-31", "ar_aging": "2025-06-30", "fixed_assets": "2025-06-30", "revenue_cutoff": "2025-06-30"}


def _correr(motor, payload=None):
    """Llama a la ruta real (con la clave interna) y devuelve (código HTTP, cuerpo)."""
    with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
        r = TestClient(main_module.app, raise_server_exceptions=False).post(
            f"/analytics/{motor}",
            json=({**MUESTRAS[motor], **({"closing_date": CIERRE[motor]} if motor in CIERRE else {})} if payload is None else payload),
            headers={"x-internal-key": CLAVE})
    return r.status_code, r.json()


def _hallazgos(cuerpo):
    return {f["test_name"]: (f["risk_level"], f["record_count"]) for f in cuerpo.get("findings", [])}


def _muestra(cuerpo, test_name):
    return next(f for f in cuerpo["findings"] if f["test_name"] == test_name)["sample_records"]


# Lo que cada motor debe devolver con SU muestra: riesgo, hallazgos (nivel, cantidad) y totales visibles. Valores revisados a mano contra lo plantado.
ESPERADO = {
    "gl": (70, {"ROUND_AMOUNTS": ("HIGH", 5), "END_OF_PERIOD": ("MEDIUM", 1), "DUPLICATE_AMOUNT_USER": ("MEDIUM", 2), "WEEKEND_ENTRIES": ("MEDIUM", 1), "OFF_HOURS_ENTRIES": ("HIGH", 2)},
           {"total_entries": 5, "total_amount": 1665000.0}),
    "ap": (35, {"DUPLICATE_INVOICES": ("CRITICAL", 4)}, {"total_invoices": 5, "total_amount": 2245000.0, "vendor_count": 3}),
    "payroll": (55, {"GHOST_EMPLOYEES": ("CRITICAL", 1), "PAY_OUTLIERS": ("HIGH", 1)}, {"total_employees": 15, "total_payroll": 44730000.0}),
    "sod": (100.0, {"SOD_Crear proveedor + Aprobar pago": ("CRITICAL", 2), "SOD_Crear cliente + Aplicar nota de crédito": ("HIGH", 1),
                    "SOD_Registrar asientos + Conciliar banco": ("CRITICAL", 1), "SOD_Procesar nómina + Aprobar nómina": ("CRITICAL", 1), "ACCESS_CONCENTRATION": ("HIGH", 1)},
            {"total_users": 7, "total_assignments": 14, "conflict_count": 5}),
    "vendor_master": (100.0, {"DUPLICATE_TAX_ID": ("CRITICAL", 1), "DUPLICATE_BANK_ACCOUNT": ("CRITICAL", 1), "DUPLICATE_ADDRESS": ("MEDIUM", 1),
                              "INACTIVE_WITH_RECENT_ACTIVITY": ("HIGH", 1), "WEAK_IDENTITY": ("HIGH", 1)}, {"total_vendors": 10, "active_count": 9}),
    "related_parties": (90, {"RELATED_PARTY_MATCH_TAX_ID": ("CRITICAL", 2), "RELATED_PARTY_MATCH_NAME": ("HIGH", 1), "EMPLOYEE_AS_COUNTERPARTY": ("CRITICAL", 1)},
                        {"total_transactions": 5, "total_related_parties": 4, "matched_transaction_count": 3, "matched_amount": 109000.0}),
    "expenses": (70, {"NEAR_APPROVAL_THRESHOLD": ("MEDIUM", 1), "SPLIT_EXPENSES": ("HIGH", 3), "WEEKEND_EXPENSES": ("MEDIUM", 6), "DUPLICATE_EXPENSES": ("HIGH", 2),
                      "EMPLOYEE_CONCENTRATION": ("MEDIUM", 3)}, {"total_expenses": 12, "total_amount": 7297.0, "employee_count": 6}),
    "revenue_cutoff": (30, {"CUTOFF_DELIVERY_MISMATCH": ("HIGH", 3), "CUTOFF_CONCENTRATION": ("MEDIUM", 4)}, {"total_invoices": 9, "total_amount": 70800.0}),
    "bid_rigging": (65, {"BID_UNIFORMITY": ("CRITICAL", 1), "CLOSE_LOSING_BIDS": ("HIGH", 3), "DISPROPORTIONATE_WIN_RATE": ("MEDIUM", 1)},
                    {"total_bids": 11, "total_tenders": 3, "bidder_count": 9}),
    "ar_aging": (40, {"SEVERELY_OVERDUE": ("HIGH", 3), "CUSTOMER_CONCENTRATION": ("MEDIUM", 3), "POST_PERIOD_CREDIT_NOTES": ("MEDIUM", 1)},
                 {"total_invoices": 8, "total_outstanding": 47500.0, "customer_count": 6}),
    "fixed_assets": (40, {"DEPRECIATION_MISMATCH": ("HIGH", 1), "FULLY_DEPRECIATED_STILL_ACTIVE": ("MEDIUM", 1), "STALE_PHYSICAL_CHECK": ("MEDIUM", 2)},
                     {"total_assets": 5, "total_cost": 101000.0, "total_accumulated_depreciation": 35600.0}),
    "structuring": (55, {"NEAR_REPORTING_THRESHOLD": ("HIGH", 1), "STRUCTURING_PATTERN": ("CRITICAL", 3)}, {"total_transactions": 6, "total_amount": 23500.0, "account_count": 4}),
    "missing_trader": (55, {"BURST_ACTIVITY": ("CRITICAL", 2), "WEAK_IDENTITY_HIGH_VALUE": ("HIGH", 1)}, {"total_transactions": 12, "total_amount": 265000.0, "vendor_count": 5}),
    "tax_haven": (55, {"LOW_TAX_JURISDICTION_TRANSACTIONS": ("HIGH", 3), "HIGH_HAVEN_CONCENTRATION": ("CRITICAL", 3)},
                  {"total_transactions": 6, "total_amount": 185000.0, "flagged_amount": 140000.0, "flagged_pct": 75.68}),
    "dte_validation": (100.0, {"MISSING_SELLO": ("CRITICAL", 2), "REJECTED_OR_OBSERVED": ("HIGH", 1), "SIGNATURE_INTEGRITY": ("CRITICAL", 2),
                               "DUPLICATE_CODIGO_GENERACION": ("CRITICAL", 1), "CORRELATIVO_GAP": ("HIGH", 1), "AMBIENTE_PRUEBAS": ("HIGH", 1)},
                       {"total_dtes": 5, "valid_structure_count": 5}),
}


class MuestraDeLaPantalla(unittest.TestCase):
    """Cada prueba de la pantalla, con su muestra, por la ruta real: corre, devuelve lo plantado y los totales exactos."""

    def test_cada_motor_corre_sin_error_con_su_muestra(self):
        for motor in MOTORES:
            with self.subTest(motor=motor):
                codigo, cuerpo = _correr(motor)
                self.assertEqual(codigo, 200, f"{motor}: {str(cuerpo)[:200]}")

    def test_hallazgos_riesgo_y_totales_de_cada_motor_con_hallazgos(self):
        for motor, (riesgo, hallazgos, totales) in ESPERADO.items():
            with self.subTest(motor=motor):
                _, cuerpo = _correr(motor)
                self.assertEqual(_hallazgos(cuerpo), hallazgos)
                self.assertEqual(cuerpo["risk_score"], riesgo)
                for clave, valor in totales.items():
                    self.assertEqual(cuerpo[clave], valor, f"{motor}.{clave}")

    def test_sin_clave_interna_ningun_motor_responde(self):
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
            cliente = TestClient(main_module.app, raise_server_exceptions=False)
            for motor in MOTORES:
                with self.subTest(motor=motor):
                    self.assertEqual(cliente.post(f"/analytics/{motor}", json=MUESTRAS[motor]).status_code, 401)

    def test_sin_registros_se_rechaza_con_422_y_no_con_500(self):
        for motor in ("gl", "ap", "payroll", "sod", "vendor_master", "expenses", "revenue_cutoff", "bid_rigging", "ar_aging", "fixed_assets", "structuring", "missing_trader", "tax_haven"):
            with self.subTest(motor=motor):
                codigo, _ = _correr(motor, {"records": []})
                self.assertEqual(codigo, 422)


class DiarioMayor(unittest.TestCase):
    """Hallazgo «asientos de fin de período»: el cierre es un dato real (closing_date), no la fecha más reciente del propio archivo."""

    def test_con_cierre_marca_solo_el_ajuste_de_los_ultimos_dias_antes_del_cierre(self):
        _, c = _correr("gl")
        hallazgo = _muestra(c, "END_OF_PERIOD")
        self.assertEqual(len(hallazgo), 1)
        self.assertEqual((hallazgo[0]["amount"], hallazgo[0]["posted_by"], hallazgo[0]["date"]), (1000000, "admin", "2026-01-30"))
        self.assertEqual(c["summary"]["closing_date"], "2026-01-31")
        self.assertIsNone(c["summary"]["end_of_period_note"])

    def test_sin_fecha_de_cierre_la_prueba_no_salta_y_el_resumen_lo_dice(self):
        # Antes el cierre salía del máximo de las fechas del archivo y el último asiento SIEMPRE caía en «los últimos días del período».
        payload = {"records": MUESTRAS["gl"]["records"]}
        _, c = _correr("gl", payload)
        self.assertNotIn("END_OF_PERIOD", _hallazgos(c))
        self.assertIsNone(c["summary"]["closing_date"])
        self.assertIn("falta la fecha de cierre", c["summary"]["end_of_period_note"])

    def test_el_ultimo_asiento_del_archivo_no_es_por_si_mismo_fin_de_periodo(self):
        asientos = [{"date": f"2026-03-{d:02d}", "account_code": "5010", "description": f"Gasto {d}", "amount": 1234 + d, "posted_by": "u1", "time": "10:00"} for d in (2, 3, 4, 5, 9)]
        r = analyze_gl(asientos)  # sin cierre
        self.assertNotIn("END_OF_PERIOD", [f.test_name for f in r.findings])
        r = analyze_gl(asientos, closing_date="2026-03-31")  # el cierre real está lejos de todos los asientos
        self.assertNotIn("END_OF_PERIOD", [f.test_name for f in r.findings])
        r = analyze_gl(asientos, closing_date="2026-03-10")  # el cierre real está pegado al último
        self.assertEqual([f.record_count for f in r.findings if f.test_name == "END_OF_PERIOD"], [1])

    def test_el_dia_del_cierre_cuenta_completo_y_lo_posterior_no(self):
        asientos = [{"date": "2026-03-31", "amount": 5001, "posted_by": "u1", "time": "23:00"}, {"date": "2026-04-02", "amount": 5002, "posted_by": "u2", "time": "10:00"}]
        r = analyze_gl(asientos, closing_date="2026-03-31")
        self.assertEqual([f.record_count for f in r.findings if f.test_name == "END_OF_PERIOD"], [1])  # el del 31, no el del 2 de abril (posterior al cierre)

    def test_fecha_de_cierre_invalida_se_rechaza(self):
        codigo, c = _correr("gl", {"records": MUESTRAS["gl"]["records"], "closing_date": "no-es-fecha"})
        self.assertEqual(codigo, 422)
        self.assertIn("no es una fecha válida", c["detail"])


class CuentasPorPagar(unittest.TestCase):
    def test_el_impacto_de_facturas_duplicadas_suma_solo_las_copias_de_mas(self):
        _, c = _correr("ap")
        f = next(x for x in c["findings"] if x["test_name"] == "DUPLICATE_INVOICES")
        self.assertEqual(f["record_count"], 4)                       # 4 facturas involucradas (2 pares)
        self.assertIn("$1,100,000", f["description"])                # 120,000 + 980,000: lo que se pagaría de más. Antes decía $2,200,000
        self.assertNotIn("$2,200,000", f["description"])
        self.assertIn("2 copia(s) de más", f["description"])

    def test_un_par_de_facturas_iguales_expone_una_sola_vez_el_monto(self):
        r = analyze_ap([{"invoice_number": "A", "vendor_id": "V1", "amount": 120000}, {"invoice_number": "B", "vendor_id": "V1", "amount": 120000}])
        f = next(x for x in r.findings if x.test_name == "DUPLICATE_INVOICES")
        self.assertIn("$120,000", f.description)
        self.assertNotIn("$240,000", f.description)

    def test_tres_copias_son_dos_pagos_de_mas(self):
        r = analyze_ap([{"invoice_number": str(i), "vendor_id": "V1", "amount": 1000} for i in range(3)])
        f = next(x for x in r.findings if x.test_name == "DUPLICATE_INVOICES")
        self.assertIn("$2,000", f.description)
        self.assertEqual(f.record_count, 3)


    def test_doce_alquileres_mensuales_no_son_un_pago_doble(self):
        r = analyze_ap([{"invoice_number": f"A{m:02d}", "vendor_id": "V1", "amount": 2500, "invoice_date": f"2026-{m:02d}-05"}
                        for m in range(1, 13)])
        nombres = {x.test_name: x for x in r.findings}
        self.assertNotIn("DUPLICATE_INVOICES", nombres)
        self.assertEqual((nombres["RECURRING_AMOUNTS"].risk_level, nombres["RECURRING_AMOUNTS"].record_count), ("LOW", 12))

    def test_el_mismo_numero_de_factura_es_critico_aunque_las_fechas_esten_lejos(self):
        r = analyze_ap([{"invoice_number": "F-1", "vendor_id": "V1", "amount": 900, "invoice_date": d} for d in ("2026-01-05", "2026-06-05")])
        f = next(x for x in r.findings if x.test_name == "DUPLICATE_INVOICES")
        self.assertEqual((f.risk_level, f.record_count), ("CRITICAL", 2))


class Nomina(unittest.TestCase):
    def test_el_fantasma_y_el_pago_atipico_son_los_plantados(self):
        _, c = _correr("payroll")
        self.assertEqual([r["employee_id"] for r in _muestra(c, "GHOST_EMPLOYEES")], ["E999"])
        self.assertEqual([r["employee_id"] for r in _muestra(c, "PAY_OUTLIERS")], ["E003"])


class Benford(unittest.TestCase):
    def test_la_muestra_con_montos_pegados_bajo_el_umbral_no_cumple_benford(self):
        _, c = _correr("benford")
        # 60 montos son una muestra pequeña: se pide revisión, pero nunca se concluye «no conforme»
        self.assertEqual((c["conformity"], c["total_records"], c["valid_records"]), ("SUSPECT", 60, 60))
        self.assertFalse(c["assessment"]["sample_size_sufficient"])
        self.assertTrue(c["assessment"]["requires_review"])
        self.assertEqual(c["chi2_pvalue"], 0.0)
        self.assertAlmostEqual(c["mad"], 0.0528, places=3)
        self.assertEqual(c["risk_score"], 50.0)

    def test_datos_que_siguen_benford_no_se_marcan_como_manipulados(self):
        import math
        montos = []
        for d in range(1, 10):
            n = round(600 * math.log10(1 + 1 / d))
            montos += [d * 1000 + (i * 37) % 900 for i in range(n)]
        r = analyze_benford(montos)
        self.assertNotEqual(r.conformity, "NON_CONFORMING")
        self.assertLess(r.risk_score, 50)


class Anomalias(unittest.TestCase):
    PLANTADAS = [960000, 1200000]

    def _montos_marcados(self, cuerpo):
        return sorted(t["record"]["amount"] for t in cuerpo["top_anomalies"])

    def test_con_la_proporcion_que_manda_la_pantalla_marca_las_dos_plantadas(self):
        self.assertEqual(MUESTRAS["anomaly"]["contamination"], 0.15)
        _, c = _correr("anomaly")
        self.assertEqual(c["anomaly_count"], 2)
        self.assertEqual(self._montos_marcados(c), self.PLANTADAS)

    def test_con_el_valor_por_defecto_del_motor_se_pierde_una_de_las_plantadas(self):
        # Documenta por qué la pantalla manda la proporción: con el 5 % por defecto, 13 registros dan 1 sola anomalía y se pierde una de las dos plantadas.
        _, c = _correr("anomaly", {"records": MUESTRAS["anomaly"]["records"], "numeric_fields": MUESTRAS["anomaly"]["numeric_fields"]})
        self.assertEqual(c["anomaly_count"], 1)
        self.assertEqual(self._montos_marcados(c), [1200000])

    def test_la_proporcion_fuera_de_rango_se_rechaza(self):
        for valor in (0, 0.9):
            codigo, _ = _correr("anomaly", {**MUESTRAS["anomaly"], "contamination": valor})
            self.assertEqual(codigo, 422)

    def test_menos_de_10_registros_se_rechaza(self):
        codigo, _ = _correr("anomaly", {"records": MUESTRAS["anomaly"]["records"][:5], "numeric_fields": ["amount"]})
        self.assertEqual(codigo, 422)


class SegregacionDeFunciones(unittest.TestCase):
    def test_marca_a_los_usuarios_plantados_y_deja_limpios_a_los_demas(self):
        _, c = _correr("sod")
        marcados = {u["usuario"] for u in c["top_conflicted_users"]}
        self.assertEqual(marcados, {"Carlos Ramírez", "Ana Torres", "María Gómez", "admin", "Sofía Reyes"})
        self.assertNotIn("Luis Pérez", marcados)   # U003: solo crea órdenes de compra
        self.assertNotIn("Jorge Díaz", marcados)   # U006: solo aprueba órdenes de compra


class MaestroDeProveedores(unittest.TestCase):
    def test_identifica_a_los_proveedores_correctos(self):
        _, c = _correr("vendor_master")
        self.assertIn("V003", _muestra(c, "DUPLICATE_TAX_ID")[0]["proveedores"])
        self.assertIn("V004", _muestra(c, "DUPLICATE_TAX_ID")[0]["proveedores"])
        self.assertEqual([r["vendor_id"] for r in _muestra(c, "WEAK_IDENTITY")], ["V007"])
        self.assertEqual([r["vendor_id"] for r in _muestra(c, "INACTIVE_WITH_RECENT_ACTIVITY")], ["V008"])


class PartesRelacionadas(unittest.TestCase):
    def test_exposicion_por_parte_y_empleado_como_contraparte(self):
        _, c = _correr("related_parties")
        partes = {p["parte_relacionada"]: p["monto_total"] for p in c["exposure_by_party"]}
        self.assertEqual(partes, {"Comercial Familiar SA": 85000.0, "Carlos Ramírez": 9000.0, "Juan Pérez": 15000.0})
        self.assertNotIn("Distribuidora Zeta", json_texto(c))      # sin relación: no se marca
        self.assertNotIn("Proveedor Externo SA", json_texto(c))


class Gastos(unittest.TestCase):
    def test_hay_seis_gastos_en_fin_de_semana_no_uno(self):
        _, c = _correr("expenses")
        fechas = sorted((g["employee_name"], g["date"]) for g in _muestra(c, "WEEKEND_EXPENSES"))
        self.assertEqual(fechas, [("Carlos Ruiz", "2025-04-12"), ("Diego Paz", "2025-05-10"), ("Diego Paz", "2025-05-10"),
                                  ("Luis Vega", "2025-02-15"), ("Marta Cruz", "2025-06-01"), ("Sofía Lima", "2025-06-14")])

    def test_el_gasto_justo_bajo_el_umbral_y_el_duplicado(self):
        _, c = _correr("expenses")
        self.assertEqual([(g["employee_name"], g["amount"]) for g in _muestra(c, "NEAR_APPROVAL_THRESHOLD")], [("Ana Gómez", 92)])
        self.assertEqual({g["employee_name"] for g in _muestra(c, "DUPLICATE_EXPENSES")}, {"Diego Paz"})


class CorteDeIngresos(unittest.TestCase):
    def test_marca_las_facturas_sin_entrega_o_con_entrega_tardia_y_no_la_limpia(self):
        _, c = _correr("revenue_cutoff")
        self.assertEqual(sorted(r["invoice_number"] for r in _muestra(c, "CUTOFF_DELIVERY_MISMATCH")), ["F-006", "F-007", "F-009"])
        self.assertNotIn("F-008", json_texto(_hallazgos_detalle(c, "CUTOFF_DELIVERY_MISMATCH")))   # entrega el mismo día


class Licitaciones(unittest.TestCase):
    def test_uniformidad_en_t001_y_el_proveedor_que_gana_de_mas(self):
        _, c = _correr("bid_rigging")
        self.assertIn("T-001", json_texto(_muestra(c, "BID_UNIFORMITY")))
        gana = _muestra(c, "DISPROPORTIONATE_WIN_RATE")
        self.assertEqual([(g["proveedor"], g["adjudicaciones"], g["participaciones"]) for g in gana], [("Proveedor D", 2, 3)])


class CuentasPorCobrar(unittest.TestCase):
    def test_antiguedad_por_rangos(self):
        _, c = _correr("ar_aging")
        rangos = {b["rango"]: (b["facturas"], b["monto"]) for b in c["aging_buckets"]}
        self.assertEqual(rangos, {"Por vencer": (1, 2000.0), "1-30 días": (1, 3000.0), "31-60 días": (1, 4000.0), "61-90 días": (1, 5000.0), "90+ días": (3, 35000.0),
                                  "Notas de crédito (restan)": (1, -1500.0)})
        self.assertIn("$35,000", next(f for f in c["findings"] if f["test_name"] == "SEVERELY_OVERDUE")["description"])


class ActivoFijo(unittest.TestCase):
    def test_marca_los_activos_plantados(self):
        _, c = _correr("fixed_assets")
        self.assertEqual(sorted(r["asset_id"] for r in _muestra(c, "STALE_PHYSICAL_CHECK")), ["AF-001", "AF-003"])
        self.assertIn("AF-002", json_texto(_muestra(c, "DEPRECIATION_MISMATCH")))
        self.assertIn("AF-001", json_texto(_muestra(c, "FULLY_DEPRECIATED_STILL_ACTIVE")))
        self.assertNotIn("AF-005", json_texto(c["findings"]))   # dado de baja y correcto


class Pitufeo(unittest.TestCase):
    def test_el_patron_es_de_juan_perez_y_el_deposito_cercano_al_umbral_de_maria(self):
        _, c = _correr("structuring")
        patron = _muestra(c, "STRUCTURING_PATTERN")
        self.assertEqual([(p["account_holder"], p["suma"], p["cantidad"]) for p in patron], [("Juan Pérez", 10500.0, 3)])
        self.assertIn("María Gómez", json_texto(_muestra(c, "NEAR_REPORTING_THRESHOLD")))


class MissingTrader(unittest.TestCase):
    def test_las_dos_empresas_de_actividad_breve_y_la_de_identidad_debil(self):
        _, c = _correr("missing_trader")
        self.assertEqual({p["proveedor"] for p in _muestra(c, "BURST_ACTIVITY")}, {"Suministros Rápidos SA", "Import Fugaz SA"})
        self.assertIn("Import Fugaz SA", json_texto(_muestra(c, "WEAK_IDENTITY_HIGH_VALUE")))


class JurisdiccionesDeBajaTributacion(unittest.TestCase):
    def test_monto_y_porcentaje_hacia_las_tres_jurisdicciones(self):
        _, c = _correr("tax_haven")
        self.assertEqual((c["flagged_amount"], c["flagged_pct"]), (140000.0, 75.68))
        jurisdicciones = {j["jurisdiccion"] for j in c["exposure_by_jurisdiction"] if j.get("jurisdiccion")}
        self.assertTrue({"Panamá", "Islas Caimán", "Islas Vírgenes Británicas"} <= jurisdicciones)


class ValidacionDteConHacienda(unittest.TestCase):
    """El cruce con las respuestas de Hacienda cuando el lote repite un código de generación (la muestra lo hace a propósito: documentos 1 y 4)."""

    def setUp(self):
        self.docs = MUESTRAS["dte_validation"]["records"]
        self.cod = [d["identificacion"]["codigoGeneracion"] for d in self.docs]
        self.assertEqual(self.cod[0], self.cod[3])   # el código del documento 1 se repite en el 4

    def _consulta(self, i, estado, **extra):
        return {"codigo_generacion": self.cod[i], "estado": estado, "inconsistencia": False, "observaciones": [], **extra}

    def _analizar(self, consultas):
        return dataclasses.asdict(analyze_dte_validation(self.docs, consultas))

    def test_cada_documento_con_codigo_repetido_recibe_su_propia_respuesta(self):
        consultas = [self._consulta(0, "PROCESADO", monto_mh=2260.0, sello_mh=self.docs[0]["selloRecibido"]), self._consulta(1, "PROCESADO"),
                     self._consulta(2, "PROCESADO"), self._consulta(3, "Error de consulta"), self._consulta(4, "PROCESADO")]
        r = self._analizar(consultas)
        mh = {f["test_name"]: f["sample_records"] for f in r["findings"] if f["test_name"].startswith("MH_")}
        # Solo el documento 4 (la copia, ...005) queda «sin consulta»: antes la última respuesta pisaba a la primera y el documento 1 heredaba el error.
        self.assertEqual(list(mh), ["MH_SIN_CONSULTA"])
        self.assertEqual([x["documento"] for x in mh["MH_SIN_CONSULTA"]], ["Factura — DTE-01-M001P001-000000000000005"])
        self.assertEqual((r["summary"]["mh_consultados"], r["summary"]["mh_confirmados"]), (4, 4))

    def test_una_sola_respuesta_para_el_codigo_repetido_sirve_a_todos_los_documentos_con_ese_codigo(self):
        # La web consulta una vez por código distinto: esa única respuesta se aplica a cada documento con el código.
        consultas = [self._consulta(0, "PROCESADO", sello_mh=self.docs[0]["selloRecibido"]), self._consulta(1, "PROCESADO"), self._consulta(2, "PROCESADO"), self._consulta(4, "PROCESADO")]
        r = self._analizar(consultas)
        self.assertEqual(r["summary"]["mh_consultados"], 5)
        self.assertNotIn("MH_SIN_CONSULTA", [f["test_name"] for f in r["findings"]])

    def test_si_hay_mas_documentos_que_respuestas_para_un_codigo_el_sobrante_no_se_da_por_confirmado(self):
        consultas = [self._consulta(0, "PROCESADO", sello_mh=self.docs[0]["selloRecibido"]), self._consulta(0, "PROCESADO", sello_mh=self.docs[0]["selloRecibido"]),
                     self._consulta(1, "PROCESADO"), self._consulta(2, "PROCESADO"), self._consulta(4, "PROCESADO")]
        r = self._analizar(consultas)    # 2 respuestas para el código repetido y 2 documentos con él: cada uno la suya
        self.assertEqual(r["summary"]["mh_consultados"], 5)


class AutomaticasDeLaMuestra(unittest.TestCase):
    def test_el_archivo_de_muestras_tiene_los_17_motores_con_registros(self):
        self.assertEqual(len(MUESTRAS), 17)
        for motor, payload in MUESTRAS.items():
            self.assertTrue(payload.get("records") or payload.get("amounts"), motor)


def json_texto(obj):
    return json.dumps(obj, ensure_ascii=False)


def _hallazgos_detalle(cuerpo, nombre):
    return next(f for f in cuerpo["findings"] if f["test_name"] == nombre)["sample_records"]


if __name__ == "__main__":
    unittest.main()
