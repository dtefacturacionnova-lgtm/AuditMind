"""Casos de referencia de los motores CAATs: archivos pequeños con el resultado CALCULADO A MANO (punto 3.1 de la revisión de 2027-01).

Cada caso sale de un defecto ya reproducido; si alguno falla, el motor volvió a decir algo distinto de lo que un auditor obtendría con lápiz.
"""
import os
import unittest

os.environ.setdefault("DATABASE_URL", "postgresql://x:x@127.0.0.1:1/x")
os.environ.setdefault("SUPABASE_URL", "https://x.invalid")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "x")
os.environ.setdefault("GEMINI_API_KEY", "x")

from app.services.caats.ap_analysis import analyze_ap
from app.services.caats.ar_aging_analysis import analyze_ar_aging
from app.services.caats.benford import _first_digit
from app.services.caats.dte_validation_analysis import analyze_dte_validation
from app.services.caats.fixed_assets_analysis import analyze_fixed_assets
from app.services.caats.gl_analysis import analyze_gl
from app.services.caats.missing_trader_analysis import analyze_missing_trader
from app.services.caats.parsing import identity_key, parse_hour
from app.services.caats.payroll_analysis import analyze_payroll
from app.services.caats.related_parties_analysis import analyze_related_parties
from app.services.caats.revenue_cutoff_analysis import analyze_revenue_cutoff
from app.routers.sampling import MUSRequest, calculate_mus
from app.services.caats.sanctions_screening import _name_of
from app.services.caats.sod_analysis import analyze_sod
from app.services.caats.tax_haven_analysis import analyze_tax_haven_concentration
from app.services.caats.structuring_analysis import analyze_structuring
from app.services.caats.vendor_master_analysis import analyze_vendor_master


def _hallazgos(reporte):
    return {f.test_name: f for f in reporte.findings}


class Rellenos(unittest.TestCase):
    def test_un_texto_de_relleno_no_identifica_a_nadie(self):
        for relleno in ("EFECTIVO", "No tiene", "PENDIENTE", "S/N", "N/A", "0000", "XXXX", "-", "", None):
            self.assertEqual(identity_key(relleno), "", repr(relleno))
        self.assertEqual(identity_key("123-456"), identity_key("123456"))
        self.assertEqual(identity_key(123456.0), "123456")

    def test_nomina_en_efectivo_no_es_cuenta_compartida(self):
        filas = [{"employee_id": f"E{i:02}", "employee_name": f"Persona {i}", "gross_pay": 500, "bank_account": "EFECTIVO"} for i in range(15)]
        hallazgos = _hallazgos(analyze_payroll(filas))
        self.assertNotIn("SHARED_BANK_ACCOUNTS", hallazgos)
        self.assertEqual((hallazgos["NO_BANK_ACCOUNT"].risk_level, hallazgos["NO_BANK_ACCOUNT"].record_count), ("LOW", 15))

    def test_nomina_la_misma_cuenta_escrita_distinto(self):
        filas = [{"employee_id": "E1", "employee_name": "Ana", "gross_pay": 500, "bank_account": "123-456"},
                 {"employee_id": "E2", "employee_name": "Beto", "gross_pay": 500, "bank_account": "123456"}]
        self.assertEqual(_hallazgos(analyze_payroll(filas))["SHARED_BANK_ACCOUNTS"].record_count, 2)

    def test_maestro_rellenos_son_identidad_incompleta_y_no_duplicados(self):
        filas = [{"vendor_id": f"V{i}", "vendor_name": f"Comercial {chr(65 + i)}", "tax_id": "NO TIENE", "bank_account": "PENDIENTE",
                  "address": "S/N"} for i in range(15)]
        hallazgos = _hallazgos(analyze_vendor_master(filas))
        self.assertEqual(set(hallazgos), {"WEAK_IDENTITY"})
        self.assertEqual(hallazgos["WEAK_IDENTITY"].record_count, 15)

    def test_maestro_actividad_reciente_se_mide_contra_el_cierre(self):
        def fila(i, fecha):
            return {"vendor_id": f"V{i}", "vendor_name": f"Comercial {i}", "status": "Inactivo", "last_activity_date": fecha}
        antiguo = analyze_vendor_master([fila(1, "15/03/2020")], closing_date="2026-12-31")
        self.assertNotIn("INACTIVE_WITH_RECENT_ACTIVITY", _hallazgos(antiguo))
        # 90 días contando el del cierre: del 03/10/2026 al 31/12/2026
        borde = analyze_vendor_master([fila(1, "03/10/2026"), fila(2, "02/10/2026")], closing_date="2026-12-31")
        self.assertEqual(_hallazgos(borde)["INACTIVE_WITH_RECENT_ACTIVITY"].record_count, 1)
        sin_cierre = analyze_vendor_master([fila(1, "15/12/2026")])
        self.assertNotIn("INACTIVE_WITH_RECENT_ACTIVITY", _hallazgos(sin_cierre))
        self.assertTrue(any("falta la fecha de cierre" in aviso for aviso in sin_cierre.data_warnings))


def _asiento(partida, cuenta, monto, fecha, hora="10:00", usuario="jperez"):
    return {"journal_entry_id": partida, "account_code": cuenta, "amount": monto, "date": fecha, "time": hora, "posted_by": usuario}


class DiarioMayor(unittest.TestCase):
    def test_cargo_y_abono_y_depreciacion_mensual_no_son_doble_registro(self):
        ventas = [_asiento(f"P{i}", cuenta, 100 + i, f"{i + 1:02}/06/2026") for i in range(11) for cuenta in ("1101", "4101")]
        depreciacion = [_asiento(f"D{m}", "5201", 250, f"15/{m:02}/2026") for m in range(1, 13)]
        self.assertNotIn("DUPLICATE_AMOUNT_USER", _hallazgos(analyze_gl(ventas + depreciacion)))

    def test_la_misma_operacion_en_dos_partidas_si_se_marca(self):
        filas = [_asiento("P1", "6101", 480.25, "03/06/2026"), _asiento("P2", "6101", 480.25, "03/06/2026")]
        self.assertEqual(_hallazgos(analyze_gl(filas))["DUPLICATE_AMOUNT_USER"].record_count, 2)

    def test_dos_lineas_iguales_de_una_partida_no_se_marcan(self):
        filas = [_asiento("P1", "6101", 480.25, "03/06/2026"), _asiento("P1", "6101", 480.25, "03/06/2026")]
        self.assertNotIn("DUPLICATE_AMOUNT_USER", _hallazgos(analyze_gl(filas)))

    def test_una_columna_de_fechas_no_es_una_hora(self):
        for valor in ("31/05/2026", "2026-05-31 00:00", 46173):
            reporte = analyze_gl([_asiento("P1", "1101", 10, "01/06/2026", hora=valor)])
            self.assertNotIn("OFF_HOURS_ENTRIES", _hallazgos(reporte), repr(valor))
            self.assertIn("no trae horas", reporte.summary["off_hours_note"])

    def test_formas_de_escribir_la_hora(self):
        for escrito, hora in (("22:30", 22), ("09:32 p. m.", 21), ("12:05 a.m.", 0), (45000.9375, 22), ("31/05/2026 06:15", 6), ("14h05", 14)):
            self.assertEqual(parse_hour(escrito), hora, repr(escrito))

    def test_tres_dias_antes_del_cierre_son_tres(self):
        filas = [_asiento(f"P{d}", "1101", 10 + d, f"{d}/12/2026") for d in (28, 29, 30, 31)]
        hallazgo = _hallazgos(analyze_gl(filas, closing_date="2026-12-31"))["END_OF_PERIOD"]
        self.assertEqual(hallazgo.record_count, 3)


class CarteraYProveedores(unittest.TestCase):
    def test_la_nota_de_credito_baja_el_saldo(self):
        filas = [
            {"customer_name": "Alfa", "amount": 100000, "due_date": "30/11/2026", "date": "31/10/2026", "is_credit_note": "No"},
            {"customer_name": "Alfa", "amount": -10000, "due_date": "15/12/2026", "date": "15/12/2026", "is_credit_note": "Sí"},
            {"customer_name": "Alfa", "amount": 700, "due_date": "15/01/2027", "date": "15/01/2027", "is_credit_note": "Sí"},   # después del cierre
        ]
        reporte = analyze_ar_aging(filas, closing_date="2026-12-31")
        self.assertEqual(reporte.summary["gross_outstanding"], 100000)
        self.assertEqual(reporte.summary["credit_notes_total"], 10000)
        self.assertEqual(reporte.total_outstanding, 90000)
        self.assertEqual(sum(b["monto"] for b in reporte.aging_buckets), 90000)

    def test_una_nota_repetida_no_anula_el_pago_doble(self):
        def fila(numero, monto):
            return {"invoice_number": numero, "vendor_id": "V1", "vendor_name": "Comercial Uno", "amount": monto, "invoice_date": "10/06/2026"}
        reporte = analyze_ap([fila("F1", 5000), fila("F1", 5000), fila("N1", -5000), fila("N1", -5000)])
        texto = _hallazgos(reporte)["DUPLICATE_INVOICES"].description
        self.assertIn("copias de más): $5,000", texto)
        self.assertIn("$5,000 en notas de crédito repetidas", texto)
        self.assertNotIn("VENDOR_CONCENTRATION", _hallazgos(reporte))


class CorteDeIngresos(unittest.TestCase):
    def test_entregado_antes_y_facturado_despues(self):
        filas = [{"customer_name": "Alfa", "amount": 80000, "date": "04/01/2027", "delivery_date": "30/12/2026"},
                 {"customer_name": "Beta", "amount": 500, "date": "05/01/2027", "delivery_date": "05/01/2027"},
                 {"customer_name": "Gama", "amount": 900, "date": "10/12/2026", "delivery_date": "10/12/2026"}]
        reporte = analyze_revenue_cutoff(filas, closing_date="2026-12-31")
        hallazgo = _hallazgos(reporte)["CUTOFF_UNRECORDED_REVENUE"]
        self.assertEqual(hallazgo.record_count, 1)
        self.assertIn("$80,000", hallazgo.description)
        self.assertEqual(reporte.total_amount, 900)

    def test_cinco_dias_antes_del_cierre_son_cinco(self):
        filas = [{"customer_name": "Alfa", "amount": 10, "date": f"{d}/12/2026", "delivery_date": ""} for d in (26, 27, 31)]
        hallazgo = _hallazgos(analyze_revenue_cutoff(filas, closing_date="2026-12-31"))["CUTOFF_DELIVERY_MISMATCH"]
        self.assertEqual(hallazgo.record_count, 2)


class PitufeoYBenford(unittest.TestCase):
    def test_tres_dias_son_tres(self):
        def filas(segundo):
            return [{"account_holder": "Alfa", "amount": 6000, "date": "01/06/2026"},
                    {"account_holder": "Alfa", "amount": 6000, "date": segundo}]
        self.assertIn("STRUCTURING_PATTERN", _hallazgos(analyze_structuring(filas("03/06/2026"))))
        self.assertNotIn("STRUCTURING_PATTERN", _hallazgos(analyze_structuring(filas("04/06/2026"))))

    def test_primer_digito_de_los_centavos(self):
        for monto, digito in ((0.30, 3), (0.60, 6), (0.70, 7), (1234, 1), (-0.05, 5), (9999.99, 9)):
            self.assertEqual(_first_digit(monto), digito, monto)

    def test_sanciones_una_celda_vacia_no_es_un_nombre(self):
        for fila in ({"vendor_name": None}, {"vendor_name": float("nan")}, {}):
            self.assertEqual(_name_of(fila, "vendor_name"), "")



class ActivoFijo(unittest.TestCase):
    """Cierre 31/12/2026."""

    def _correr(self, costo, vida, desde, registrada, residual=None):
        fila = {"asset_name": "Equipo", "cost": costo, "useful_life_years": vida, "acquisition_date": desde, "accumulated_depreciation": registrada}
        if residual is not None:
            fila["residual_value"] = residual
        return analyze_fixed_assets([fila], closing_date="2026-12-31")

    def test_depreciacion_omitida(self):
        for costo, vida, desde in ((2000000, 40, "01/01/2023"), (1000000, 10, "01/01/2026")):
            self.assertIn("DEPRECIATION_MISMATCH", _hallazgos(self._correr(costo, vida, desde, 0)), costo)

    def test_saldo_acreedor_y_valor_residual_calculados_bien(self):
        # 60,000 / 10 años × 6 años = 36,000; con residual del 20 %: 48,000 / 10 × 6 = 28,800
        self.assertNotIn("DEPRECIATION_MISMATCH", _hallazgos(self._correr(60000, 10, "31/12/2020", "(36000.00)")))
        self.assertNotIn("DEPRECIATION_MISMATCH", _hallazgos(self._correr(60000, 10, "31/12/2020", 28800, residual=12000)))


class PartesRelacionadas(unittest.TestCase):
    def _correr(self, proveedor, partes, monto=50000):
        return analyze_related_parties([{"vendor_name": proveedor, "amount": monto}], [{"party_name": n, "relationship": r} for n, r in partes])

    def test_la_puntuacion_no_oculta_la_coincidencia(self):
        reporte = self._correr("Comercial Pérez, S.A. de C.V.", [("Comercial Pérez SA de CV", "Filial")])
        self.assertEqual((reporte.matched_transaction_count, reporte.matched_amount), (1, 50000))

    def test_un_nombre_de_pila_no_coincide_con_media_empresa(self):
        reporte = self._correr("Ferretería Santa Ana", [("Ana", "Empleado")])
        self.assertEqual((reporte.matched_transaction_count, reporte.risk_score), (0, 0))

    def test_dos_cargos_no_duplican_el_monto(self):
        reporte = self._correr("Juan Pérez", [("Juan Pérez", "Accionista"), ("Juan Pérez", "Director")])
        self.assertEqual((reporte.matched_transaction_count, reporte.matched_amount), (1, 50000))
        self.assertEqual(reporte.exposure_by_party[0]["relacion"], "Accionista, Director")


class PitufeoPorSentido(unittest.TestCase):
    def test_un_retiro_no_anula_dos_depositos(self):
        filas = [{"account_holder": "Alfa", "amount": m, "date": f"0{d}/06/2026"} for d, m in ((1, 6000), (2, -6000), (3, 6000))]
        grupo = _hallazgos(analyze_structuring(filas))["STRUCTURING_PATTERN"].sample_records
        self.assertEqual([(g["sentido"], g["suma"]) for g in grupo], [("entradas", 12000)])

    def test_el_mismo_titular_escrito_distinto(self):
        filas = [{"account_holder": "Juan Perez", "amount": 6000, "date": "01/06/2026"},
                 {"account_holder": "JUAN  PÉREZ", "amount": 6000, "date": "02/06/2026"}]
        self.assertIn("STRUCTURING_PATTERN", _hallazgos(analyze_structuring(filas)))


class NominaAtipicosYPagoDoble(unittest.TestCase):
    def test_dos_salarios_extremos_no_se_esconden(self):
        filas = [{"employee_id": f"E{i}", "employee_name": f"P{i}", "gross_pay": 500 if i < 10 else 50000} for i in range(12)]
        self.assertEqual(_hallazgos(analyze_payroll(filas))["PAY_OUTLIERS"].record_count, 2)

    def test_pago_doble_en_el_periodo(self):
        def fila(periodo):
            return {"employee_id": "3", "employee_name": "Ana", "gross_pay": 503.50, "pay_period": periodo}
        self.assertEqual(_hallazgos(analyze_payroll([fila("2026-06"), fila("2026-06")]))["DUPLICATE_PAYMENT"].record_count, 2)
        self.assertNotIn("DUPLICATE_PAYMENT", _hallazgos(analyze_payroll([fila("2026-05"), fila("2026-06")])))


class NumeroDeControl(unittest.TestCase):
    def test_dos_documentos_distintos_con_el_mismo_numero(self):
        def dte(codigo, numero="DTE-01-M001P001-000000000000150"):
            return {"identificacion": {"tipoDte": "01", "codigoGeneracion": codigo, "numeroControl": numero, "ambiente": "01"},
                    "emisor": {"nit": "0614-010101-001-1"}}
        self.assertIn("DUPLICATE_NUMERO_CONTROL", _hallazgos(analyze_dte_validation([dte("A"), dte("B")])))
        self.assertNotIn("DUPLICATE_NUMERO_CONTROL", _hallazgos(analyze_dte_validation([dte("A"), dte("A")])))


class PruebaNoRealizada(unittest.TestCase):
    def test_codigos_de_sap_no_son_riesgo_cero(self):
        reporte = analyze_sod([{"user": "ana", "permission": p} for p in ("FK01", "FB60", "F110")])
        self.assertIsNone(reporte.risk_score)
        self.assertTrue(reporte.data_warnings[0].startswith("PRUEBA NO REALIZADA"))

    def test_jurisdicciones_escritas_de_otra_forma(self):
        filas = [{"vendor_name": "A", "amount": 50000, "jurisdiction": j} for j in ("Panamá, Rep. de", "Delaware, USA", "PA")]
        self.assertEqual(analyze_tax_haven_concentration(filas).flagged_amount, 150000)
        otras = analyze_tax_haven_concentration([{"vendor_name": "A", "amount": 10, "jurisdiction": j} for j in ("New Jersey", "Panamericana", "")])
        self.assertEqual(otras.flagged_amount, 0)
        self.assertTrue(any("no están en el catálogo" in aviso for aviso in otras.data_warnings))

    def test_factor_de_expansion_segun_la_confianza(self):
        # 1,000,000 × 4.61 / (50,000 − 10,000 × 1.9) = 148.7 → 149
        respuesta = calculate_mus(MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, expected_misstatement=10_000, confidence_level=99))
        self.assertEqual((respuesta.sample_size, respuesta.expansion_factor), (149, 1.9))


class ProveedorFugaz(unittest.TestCase):
    def _compras(self, meses):
        return [{"vendor_name": f"Proveedor {chr(65 + i)}", "amount": 1000 * (i + 1), "date": f"{d:02}/{m:02}/2026"}
                for i in range(8) for m in meses for d in (3, 17)]

    def test_un_libro_de_un_mes_no_permite_evaluar(self):
        reporte = analyze_missing_trader(self._compras([6]))
        self.assertNotIn("BURST_ACTIVITY", _hallazgos(reporte))
        self.assertTrue(any("cubre 14 día" in aviso for aviso in reporte.data_warnings))

    def test_una_sola_compra_grande_no_es_un_patron(self):
        filas = self._compras([1, 6]) + [{"vendor_name": "Única", "amount": 900000, "date": "15/03/2026"}]
        self.assertNotIn("BURST_ACTIVITY", _hallazgos(analyze_missing_trader(filas)))


if __name__ == "__main__":
    unittest.main()
