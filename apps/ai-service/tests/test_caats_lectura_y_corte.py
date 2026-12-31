"""Lectura de montos y fechas (formato de El Salvador), fecha de cierre de los motores que dependen del corte y Benford con muestras pequeñas.

Todos los datos son inventados. Correr desde apps/ai-service:  python -m unittest tests.test_caats_lectura_y_corte -v
"""
import asyncio
import io
import json
import math
import os
import random
import unittest
from datetime import datetime
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql://x:x@127.0.0.1:1/x")
os.environ.setdefault("SUPABASE_URL", "https://x.invalid")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "x")
os.environ.setdefault("GEMINI_API_KEY", "x")

from fastapi import UploadFile
from fastapi.testclient import TestClient

import main as main_module
from app.config import settings
from app.routers.connectors import parse_file
from app.services.caats.anomaly_detection import detect_anomalies
from app.services.caats.ap_analysis import analyze_ap
from app.services.caats.ar_aging_analysis import analyze_ar_aging
from app.services.caats.benford import analyze_benford
from app.services.caats.bid_rigging_analysis import analyze_bid_rigging
from app.services.caats.fixed_assets_analysis import analyze_fixed_assets
from app.services.caats.gl_analysis import analyze_gl
from app.services.caats.parsing import UNREADABLE, adapt_amounts, parse_amount, parse_date
from app.services.caats.payroll_analysis import analyze_payroll
from app.services.caats.revenue_cutoff_analysis import analyze_revenue_cutoff

CLAVE = "clave-de-prueba-caats"


def _ruta(motor, payload):
    with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
        r = TestClient(main_module.app, raise_server_exceptions=False).post(
            f"/analytics/{motor}", json=payload, headers={"x-internal-key": CLAVE})
    return r.status_code, r.json()


def _subir(nombre, contenido):
    return asyncio.run(parse_file(file=UploadFile(filename=nombre, file=io.BytesIO(contenido)), header_row=None))


def _nombres(informe):
    return {f.test_name for f in informe.findings}


def _avisos(informe):
    return " ".join(informe.data_warnings)


class LecturaDeMontos(unittest.TestCase):
    def test_formatos_que_si_se_entienden(self):
        casos = {
            "1,234.56": 1234.56, "12,000.00": 12000.0, "1,234,567": 1234567.0, "$1,234.56": 1234.56, "US$ 1,234.56": 1234.56,
            "USD 500": 500.0, "(1,234.56)": -1234.56, "($ 25.00)": -25.0, "-$1,234.56": -1234.56, "$-10": -10.0, "1,234.56-": -1234.56,
            " 500.00 ": 500.0, "0.50": 0.5, ".75": 0.75, 1250.75: 1250.75, 7: 7.0,
        }
        for entrada, esperado in casos.items():
            self.assertEqual(parse_amount(entrada), esperado, repr(entrada))

    def test_vacio_no_es_lo_mismo_que_ilegible(self):
        for vacio in (None, "", "  ", "-", "$ -", float("nan")):
            self.assertIsNone(parse_amount(vacio), repr(vacio))
        for malo in ("1.234,56", "12,50", "0,500", "N/D", "diez", "1$234", "12 000", "05/03/2026", True):
            self.assertIs(parse_amount(malo), UNREADABLE, repr(malo))


class LecturaDeFechas(unittest.TestCase):
    def test_dia_mes_anio_por_defecto_y_fechas_iso_o_reales_intactas(self):
        casos = {
            "05/03/2026": datetime(2026, 3, 5), "5-3-26": datetime(2026, 3, 5), "25.03.2026": datetime(2026, 3, 25),
            "2026-03-05": datetime(2026, 3, 5), "2026-03-05T14:30:00": datetime(2026, 3, 5, 14, 30),
            "2026-03-05T00:00:00.000Z": datetime(2026, 3, 5), "05/03/2026 2:30:00 p. m.": datetime(2026, 3, 5, 14, 30),
            "05-mar-2026": datetime(2026, 3, 5), "5 de marzo de 2026": datetime(2026, 3, 5), "Mar 5, 2026": datetime(2026, 3, 5),
            "20260305": datetime(2026, 3, 5), 20260305: datetime(2026, 3, 5), datetime(2026, 3, 5): datetime(2026, 3, 5),
        }
        for entrada, esperado in casos.items():
            self.assertEqual(parse_date(entrada), esperado, repr(entrada))

    def test_lo_dudoso_no_se_adivina(self):
        for malo in ("31/02/2026", "pendiente", "03/25/2026", "marzo", 45000, "2026-13-01"):
            self.assertIs(parse_date(malo), UNREADABLE, repr(malo))


class CsvDeElSalvador(unittest.TestCase):
    CSV = (b'cliente,factura,vence,monto\n'
           b'A,F1,05/03/2026,"1,234.56"\n'
           b'B,F2,25/03/2026,"12,000.00"\n'
           b'C,F3,10/04/2026,500.00\n')

    def test_el_csv_con_coma_de_miles_y_dia_mes_se_lee_completo(self):
        filas = _subir("cartera.csv", self.CSV)["rows"]
        r = analyze_ar_aging(filas, customer_name_field="cliente", invoice_number_field="factura", amount_field="monto",
                             due_date_field="vence", closing_date="2026-04-30")
        self.assertEqual((r.total_invoices, r.total_outstanding), (3, 13734.56))
        rangos = {b["rango"]: (b["facturas"], b["monto"]) for b in r.aging_buckets}
        self.assertEqual(rangos["1-30 días"], (1, 500.0))              # 10 de abril, no 4 de octubre
        self.assertEqual(rangos["31-60 días"], (2, 13234.56))          # 5 y 25 de marzo

    def test_cuentas_por_pagar_con_miles_no_dan_cero(self):
        r = analyze_ap([{"vendor_id": v, "amount": "12,500.00"} for v in ("V1", "V2", "V3")])
        self.assertEqual(r.total_amount, 37500.0)
        self.assertEqual(r.data_warnings, [])

    def test_excel_con_numeros_y_fechas_reales_no_cambia(self):
        from openpyxl import Workbook

        wb = Workbook()
        wb.active.append(["cliente", "vence", "monto"])
        wb.active.append(["A", datetime(2026, 3, 5), 1234.56])
        wb.active.append(["B", datetime(2026, 4, 25), 500])
        buf = io.BytesIO()
        wb.save(buf)
        filas = json.loads(json.dumps(_subir("cartera.xlsx", buf.getvalue())["rows"], default=lambda d: d.isoformat()))
        r = analyze_ar_aging(filas, customer_name_field="cliente", amount_field="monto", due_date_field="vence", closing_date="2026-04-30")
        self.assertEqual(r.total_outstanding, 1734.56)
        self.assertEqual({b["rango"]: b["facturas"] for b in r.aging_buckets}["31-60 días"], 1)
        self.assertEqual(r.data_warnings, ["Fecha de corte usada: 30/04/2026."])


class LoIlegibleSeAvisa(unittest.TestCase):
    def _facturas(self, malos):
        return [{"vendor_id": f"V{i}", "amount": "100.00"} for i in range(10)] + [{"vendor_id": "X", "amount": m} for m in malos]

    def test_un_monto_ilegible_queda_fuera_y_se_dice_cual(self):
        r = analyze_ap(self._facturas(["1.234,56"]))
        self.assertEqual(r.total_amount, 1000.0)
        self.assertIn("«amount»: 1 valor(es) no se pudieron leer", _avisos(r))
        self.assertIn("«1.234,56» en el registro 11", _avisos(r))

    def test_dos_ilegibles_no_se_toman_como_pago_doble(self):
        r = analyze_ap([{"vendor_id": f"V{i}", "amount": str(100 + i)} for i in range(10)]
                       + [{"vendor_id": "X", "amount": "N/D"}, {"vendor_id": "X", "amount": "N/D"}])
        self.assertNotIn("DUPLICATE_INVOICES", _nombres(r))

    def test_demasiados_ilegibles_no_se_ejecuta(self):
        with self.assertRaisesRegex(ValueError, "No se ejecutó el análisis: 3 de 13"):
            analyze_ap(self._facturas(["a", "b", "c"]))
        codigo, cuerpo = _ruta("ap", {"records": self._facturas(["a", "b", "c"])})
        self.assertEqual(codigo, 422)
        self.assertIn("coma para los miles", cuerpo["detail"])

    def test_una_columna_con_coma_decimal_no_deja_pasar_los_dudosos(self):
        with self.assertRaisesRegex(ValueError, "2 de 2"):
            analyze_ap([{"vendor_id": "A", "amount": "1.234,56"}, {"vendor_id": "B", "amount": "1.234"}])

    def test_sin_la_columna_de_monto_no_se_inventan_ceros(self):
        with self.assertRaisesRegex(ValueError, "Falta la columna de monto"):
            analyze_ap([{"vendor_id": "A", "total": "10"}])

    def test_el_monto_vacio_se_avisa(self):
        r = analyze_ap([{"vendor_id": f"V{i}", "amount": "10"} for i in range(9)] + [{"vendor_id": "B", "amount": None}])
        self.assertIn("1 registro(s) sin monto; se tomaron como 0", _avisos(r))
        self.assertTrue(r.data_warnings[0].startswith("RESULTADO PARCIAL"))

    def test_la_ruta_pone_los_avisos_donde_la_pantalla_los_muestra(self):
        codigo, cuerpo = _ruta("ap", {"records": self._facturas(["N/D"])})
        self.assertEqual(codigo, 200)
        self.assertIs(cuerpo["partial"], True)
        self.assertEqual(len(cuerpo["data_warnings"]), 2)
        self.assertTrue(cuerpo["interpretation"].startswith("RESULTADO PARCIAL"))
        self.assertEqual(cuerpo["interpretation"], " ".join(cuerpo["data_warnings"]))

    def test_una_columna_mes_dia_se_detecta_y_se_avisa(self):
        r = analyze_gl([{"amount": 10, "date": "03/25/2026"}, {"amount": 20, "date": "04/05/2026"}])
        self.assertEqual((r.period_start[:10], r.period_end[:10]), ("2026-03-25", "2026-04-05"))
        self.assertIn("mes/día/año", _avisos(r))

    def test_una_fecha_suelta_al_reves_no_voltea_una_columna_dia_mes(self):
        r = analyze_gl([{"amount": 10, "date": "25/03/2026"}, {"amount": 20, "date": "05/04/2026"}, {"amount": 5, "date": "03/28/2026"}])
        self.assertEqual((r.period_start[:10], r.period_end[:10]), ("2026-03-25", "2026-04-05"))
        self.assertIn("mezcla día/mes y mes/día", _avisos(r))
        self.assertIn("«03/28/2026» en el registro 3", _avisos(r))

    def test_nomina_con_un_salario_ilegible_sigue_viendo_el_atipico(self):
        filas = [{"gross_pay": "500.00"} for _ in range(20)] + [{"gross_pay": "50,000.00"}, {"gross_pay": "N/D"}]
        r = analyze_payroll(filas)
        self.assertIn("PAY_OUTLIERS", _nombres(r))
        self.assertEqual(r.total_payroll, 60000.0)

    def test_licitaciones_leen_los_montos_con_miles(self):
        ofertas = [{"tender_id": "T", "bidder_name": n, "amount": m, "is_winner": g}
                   for n, m, g in (("A", "10,000.00", "Sí"), ("B", "10,100.00", "No"), ("C", "10,200.00", "No"))]
        self.assertEqual(analyze_bid_rigging(ofertas).total_bids, 3)

    def test_anomalias_no_meten_lo_ilegible_como_cero(self):
        filas = [{"monto": "N/D"}] + [{"monto": f"{1000 + i}.00"} for i in range(30)] + [{"monto": "900,000.00"}]
        r = detect_anomalies(filas, ["monto"])
        self.assertEqual(r.total_records, 32)
        self.assertEqual(r.top_anomalies[0].index, 31)
        self.assertEqual(r.top_anomalies[0].record["monto"], "900,000.00")
        self.assertNotIn(0, [a.index for a in r.top_anomalies])
        self.assertIn("«monto»: 1 valor(es)", " ".join(r.data_warnings))


class VaciosYResultadoParcial(unittest.TestCase):
    def test_nueve_de_diez_montos_vacios_no_se_ejecuta(self):
        filas = [{"vendor_id": f"V{i}", "amount": "100" if i == 0 else None} for i in range(10)]
        with self.assertRaisesRegex(ValueError, "No se ejecutó el análisis: 9 de 10 .* vienen vacíos"):
            analyze_ap(filas)
        codigo, _ = _ruta("ap", {"records": filas})
        self.assertEqual(codigo, 422)

    def test_completo_no_se_marca_como_parcial(self):
        codigo, cuerpo = _ruta("ap", {"records": [{"vendor_id": "A", "amount": "10"}, {"vendor_id": "B", "amount": "20"}]})
        self.assertEqual(codigo, 200)
        self.assertNotIn("partial", cuerpo)

    def test_las_filas_sin_nada_escrito_no_son_montos_que_falten(self):
        filas = [{"vendor_id": "A", "amount": "10"}] + [{"vendor_id": None, "amount": None}] * 5
        r = analyze_ap(filas)
        self.assertNotIn("PARCIAL", _avisos(r))

    def test_debito_y_credito_separados_no_bloquean_pero_se_dice_que_solo_cubre_un_lado(self):
        filas = [{"Debe": "100.00", "Haber": None, "posted_by": "u"} if i % 2 else {"Debe": None, "Haber": "100.00", "posted_by": "u"}
                 for i in range(10)]
        r = analyze_gl(filas, amount_field="Debe")
        self.assertEqual(r.total_amount, 500.0)
        self.assertIn("solo cubre «Debe»", _avisos(r))
        self.assertTrue(r.data_warnings[0].startswith("RESULTADO PARCIAL"))

    def test_debe_y_haber_vacios_a_la_vez_si_cuentan(self):
        filas = [{"monto_debe": "100", "monto_haber": None}] + [{"monto_debe": None, "monto_haber": None, "cuenta": "1101"}] * 9
        with self.assertRaisesRegex(ValueError, "9 de 10"):
            analyze_gl(filas, amount_field="monto_debe")

    def test_un_terreno_sin_vida_util_no_bloquea_ni_marca_parcial(self):
        terreno = {"asset_name": "Terreno", "cost": "5,000.00", "acquisition_date": "01/01/2020", "useful_life_years": None,
                   "accumulated_depreciation": None}
        r = analyze_fixed_assets([terreno] * 3 + [CorteDeActivoFijo.FILAS[0]], closing_date="2025-12-31")
        self.assertNotIn("PARCIAL", _avisos(r))
        sin_vida = {**CorteDeActivoFijo.FILAS[0], "useful_life_years": None}
        r = analyze_fixed_assets([sin_vida, CorteDeActivoFijo.FILAS[0]], closing_date="2025-12-31")
        self.assertIn("PARCIAL", _avisos(r))

    def test_anomalias_con_varias_variables_tolera_la_que_no_aplica_a_todas(self):
        filas = [{"monto": str(100 + i), "descuento": "5" if i == 0 else None} for i in range(20)]
        self.assertNotIn("PARCIAL", " ".join(detect_anomalies(filas, ["monto", "descuento"]).data_warnings))
        vacias = [{"monto": str(100 + i), "cuenta": "x"} for i in range(10)] + [{"monto": None, "cuenta": "x"}] * 20
        for columnas in (["monto"], ["monto", "descuento"]):
            with self.assertRaisesRegex(ValueError, "No se ejecutó el análisis: 20 de 30"):
                detect_anomalies([{"descuento": None, **f} for f in vacias], columnas)

    def test_una_transaccion_sin_fecha_saca_su_monto_y_el_resultado_es_parcial(self):
        filas = [{"vendor_name": f"P{i}", "amount": "100", "date": "05/03/2026"} for i in range(9)]
        codigo, cuerpo = _ruta("missing_trader", {"records": filas + [{"vendor_name": "X", "amount": "900", "date": "pendiente"}]})
        self.assertEqual((codigo, cuerpo["partial"]), (200, True))


class MilesEscritosConPunto(unittest.TestCase):
    def test_tres_decimales_en_texto_se_avisan(self):
        r = analyze_ap([{"vendor_id": "A", "amount": "1.100"}, {"vendor_id": "B", "amount": "1.101"}])
        self.assertIn("2 valor(es) escritos con punto y exactamente 3 decimales; «1.100» se leyó como 1.10", _avisos(r))

    def test_no_se_avisa_de_lo_que_no_puede_ser_miles(self):
        r = analyze_ap([{"vendor_id": v, "amount": m} for v, m in (("A", "0.500"), ("B", "1,100.000"), ("C", "1234.567"), ("D", 1.101))])
        self.assertNotIn("3 decimales", _avisos(r))

    def test_el_archivo_subido_conserva_el_texto_para_poder_avisar(self):
        filas = _subir("mayor.csv", b"cuenta,monto\nA,1.100\nB,1.101\nC,25\n")["rows"]
        self.assertEqual([f["monto"] for f in filas], ["1.100", "1.101", "25"])

        from openpyxl import Workbook

        wb = Workbook()
        for fila in (["cuenta", "texto", "numero"], ["A", "1.100", 1.101], ["B", "2.500", 2.5]):
            wb.active.append(fila)
        buf = io.BytesIO()
        wb.save(buf)
        filas = _subir("mayor.xlsx", buf.getvalue())["rows"]
        self.assertEqual([(f["texto"], f["numero"]) for f in filas], [("1.100", 1.101), ("2.500", 2.5)])


class DuplicadosPorMontoLeido(unittest.TestCase):
    def test_pago_doble_aunque_el_texto_del_monto_difiera(self):
        r = analyze_ap([{"vendor_id": "A", "invoice_number": "F1", "amount": "1,234.56"},
                        {"vendor_id": "A", "invoice_number": "F1", "amount": "1234.56"},
                        {"vendor_id": "B", "invoice_number": "F2", "amount": "10"}])
        self.assertEqual(next(f for f in r.findings if f.test_name == "DUPLICATE_INVOICES").record_count, 2)

    def test_mayor_y_gastos_tambien_comparan_el_monto(self):
        r = analyze_gl([{"amount": "1,234.56", "posted_by": "u"}, {"amount": 1234.56, "posted_by": "u"}, {"amount": "7", "posted_by": "u"}])
        self.assertEqual(next(f for f in r.findings if f.test_name == "DUPLICATE_AMOUNT_USER").record_count, 2)
        codigo, cuerpo = _ruta("expenses", {"records": [{"employee_name": "E", "date": "05/03/2026", "amount": m} for m in ("1,200.00", "1200")]})
        self.assertIn("DUPLICATE_EXPENSES", {f["test_name"] for f in cuerpo["findings"]})


class CorteDeCartera(unittest.TestCase):
    FILAS = [
        {"customer_name": "A", "amount": "90,000.00", "due_date": "15/01/2026", "date": "15/12/2025"},
        {"customer_name": "B", "amount": "60,000.00", "due_date": "31/01/2026", "date": "31/12/2025"},
        {"customer_name": "C", "amount": "1,000.00", "due_date": "30/05/2026", "date": "30/11/2025"},
    ]

    def test_al_cierre_nada_esta_vencido(self):
        r = analyze_ar_aging(self.FILAS, closing_date="2025-12-31")
        rangos = {b["rango"]: b["monto"] for b in r.aging_buckets}
        self.assertEqual(rangos["Por vencer"], 151000.0)
        self.assertEqual(rangos["90+ días"], 0.0)
        self.assertNotIn("SEVERELY_OVERDUE", _nombres(r))
        self.assertEqual((r.closing_date, r.summary["closing_date"]), ("31/12/2025", "2025-12-31"))

    def test_sin_fecha_de_cierre_no_se_calcula_antiguedad_y_se_dice(self):
        r = analyze_ar_aging(self.FILAS)
        self.assertEqual(r.aging_buckets, [])
        self.assertNotIn("SEVERELY_OVERDUE", _nombres(r))
        self.assertIsNone(r.closing_date)
        self.assertIn("falta la fecha de cierre", _avisos(r))
        self.assertEqual(r.total_outstanding, 151000.0)

    def test_factura_posterior_al_cierre_no_es_saldo_y_la_nota_posterior_si_se_revisa(self):
        filas = self.FILAS + [
            {"customer_name": "D", "amount": "500.00", "due_date": "15/02/2026", "date": "15/01/2026"},
            {"customer_name": "A", "amount": "200.00", "due_date": "05/01/2026", "date": "05/01/2026", "is_credit_note": "Sí"},
        ]
        r = analyze_ar_aging(filas, closing_date="2025-12-31")
        self.assertEqual(r.total_outstanding, 151000.0)
        self.assertIn("1 factura(s) con fecha posterior al cierre", _avisos(r))
        self.assertIn("POST_PERIOD_CREDIT_NOTES", _nombres(r))

    def test_sin_vencimiento_va_en_su_propio_rango(self):
        r = analyze_ar_aging(self.FILAS + [{"customer_name": "E", "amount": "10", "due_date": "", "date": ""}], closing_date="2025-12-31")
        self.assertEqual({b["rango"]: b["facturas"] for b in r.aging_buckets}["Sin fecha de vencimiento"], 1)

    def test_fecha_de_cierre_invalida_es_422(self):
        for motor in ("ar_aging", "fixed_assets", "revenue_cutoff"):
            codigo, cuerpo = _ruta(motor, {"records": [{"customer_name": "A"}], "closing_date": "ayer"})
            self.assertEqual(codigo, 422, motor)


class CorteDeActivoFijo(unittest.TestCase):
    FILAS = [
        {"asset_name": "Camión", "cost": "60,000.00", "acquisition_date": "01/01/2020", "useful_life_years": 10,
         "accumulated_depreciation": "36,000.00", "status": "Activo", "last_physical_check_date": "15/12/2025"},
        {"asset_name": "Escritorio", "cost": "500.00", "acquisition_date": "02/03/2021", "useful_life_years": 10,
         "accumulated_depreciation": "241.00", "status": "Activo", "last_physical_check_date": ""},
    ]

    def test_la_depreciacion_se_mide_al_cierre_indicado(self):
        r = analyze_fixed_assets(self.FILAS, closing_date="2025-12-31")
        self.assertNotIn("DEPRECIATION_MISMATCH", _nombres(r))
        self.assertEqual(r.total_cost, 60500.0)

    def test_sin_fecha_de_cierre_no_se_recalcula_la_depreciacion(self):
        r = analyze_fixed_assets(self.FILAS)
        self.assertEqual(_nombres(r), {"STALE_PHYSICAL_CHECK"})          # solo el nunca verificado, que no depende del corte
        self.assertEqual(r.findings[0].record_count, 1)
        self.assertIn("falta la fecha de cierre", _avisos(r))

    def test_lo_comprado_despues_del_cierre_queda_fuera(self):
        nuevo = {**self.FILAS[0], "asset_name": "Nuevo", "acquisition_date": "10/02/2026", "accumulated_depreciation": "0"}
        r = analyze_fixed_assets(self.FILAS + [nuevo], closing_date="2025-12-31")
        self.assertEqual(r.total_assets, 2)
        self.assertIn("1 activo(s) adquiridos después del cierre", _avisos(r))


class CorteDeIngresosAlCierre(unittest.TestCase):
    FILAS = [
        {"customer_name": "A", "amount": "1,000.00", "date": "10/11/2025", "delivery_date": "11/11/2025", "invoice_number": "F1"},
        {"customer_name": "B", "amount": "90,000.00", "date": "30/12/2025", "delivery_date": "15/01/2026", "invoice_number": "F2"},
        {"customer_name": "C", "amount": "800.00", "date": "31/12/2025", "delivery_date": "02/01/2026", "invoice_number": "F3"},
        {"customer_name": "D", "amount": "700.00", "date": "20/02/2026", "delivery_date": "20/02/2026", "invoice_number": "F4"},
    ]

    def test_marca_lo_entregado_despues_del_cierre_aunque_el_archivo_llegue_mas_alla(self):
        r = analyze_revenue_cutoff(self.FILAS, closing_date="2025-12-31")
        muestra = next(f for f in r.findings if f.test_name == "CUTOFF_DELIVERY_MISMATCH").sample_records
        self.assertEqual(sorted(m["invoice_number"] for m in muestra), ["F2", "F3"])
        self.assertEqual((r.closing_date, r.total_invoices, r.total_amount), ("31/12/2025", 3, 91800.0))

    def test_sin_fecha_de_cierre_no_se_evalua_ni_se_da_puntaje(self):
        codigo, cuerpo = _ruta("revenue_cutoff", {"records": self.FILAS})
        self.assertEqual(codigo, 200)
        self.assertEqual((cuerpo["findings"], cuerpo["risk_score"], cuerpo["closing_date"]), ([], None, None))
        self.assertIn("No se evaluó el corte de ingresos", cuerpo["interpretation"])

    def test_si_no_hay_facturas_cerca_del_cierre_lo_dice(self):
        r = analyze_revenue_cutoff(self.FILAS[:1], closing_date="2025-12-31")
        self.assertIn("no tiene facturas en los 5 días", _avisos(r))


def _montos_benford(n, semilla):
    azar = random.Random(semilla)
    return [10 ** azar.uniform(1, 5) for _ in range(n)]   # reparto log-uniforme: cumple Benford por construcción


class BenfordConMuestraPequena(unittest.TestCase):
    def test_datos_limpios_pequenos_casi_nunca_se_marcan_y_nunca_como_no_conformes(self):
        for n in (50, 100, 300):
            resultados = [analyze_benford(_montos_benford(n, s)) for s in range(200)]
            self.assertNotIn("NON_CONFORMING", {r.conformity for r in resultados}, n)
            marcados = sum(1 for r in resultados if r.assessment["requires_review"])
            self.assertLess(marcados / len(resultados), 0.10, n)
            for r in resultados:
                self.assertFalse(r.assessment["sample_size_sufficient"])
                self.assertIn("Muestra pequeña", r.interpretation)
                self.assertEqual(r.conformity, "SUSPECT" if r.assessment["statistically_significant"] else "INSUFFICIENT_SAMPLE")
            self.assertIn("INSUFFICIENT_SAMPLE", {r.conformity for r in resultados}, n)

    def test_datos_limpios_grandes_casi_nunca_se_marcan(self):
        resultados = [analyze_benford(_montos_benford(600, s)) for s in range(200)]
        self.assertLess(sum(1 for r in resultados if r.assessment["requires_review"]) / 200, 0.10)

    def test_una_desviacion_fuerte_en_muestra_grande_si_pide_revision_sin_acusar(self):
        r = analyze_benford([9000 + i for i in range(600)])
        self.assertEqual(r.conformity, "NON_CONFORMING")
        self.assertTrue(r.assessment["sample_size_sufficient"] and r.assessment["requires_review"])
        self.assertIn("no demuestra manipulación", r.interpretation)
        self.assertNotIn("Alta probabilidad", r.interpretation)

    def test_sin_desviacion_no_resalta_digitos_ni_lista_montos(self):
        montos = [d + 0.5 for d in range(1, 10) for _ in range(round(60 * math.log10(1 + 1 / d)))]
        r = analyze_benford(montos, raw_records=[{"monto": m} for m in montos])
        self.assertFalse(r.assessment["requires_review"])
        self.assertEqual(r.top_anomalous_amounts, [])
        self.assertFalse(any(d.is_anomalous for d in r.digits))

    def test_los_ceros_no_corren_las_filas_atipicas(self):
        montos = [0] * 5 + [900 + i % 50 for i in range(80)]
        r = analyze_benford(montos, raw_records=[{"fila": i, "monto": m} for i, m in enumerate(montos)])
        self.assertTrue(r.top_anomalous_amounts)
        self.assertTrue(all(x["monto"] >= 900 for x in r.top_anomalous_amounts))


if __name__ == "__main__":
    unittest.main()


class BenfordLeeLosMontos(unittest.TestCase):
    """La pantalla manda los montos como vienen en el archivo: el servicio los lee y avisa lo ilegible."""

    def test_montos_salvadorenos_como_texto(self):
        status, body = _ruta("benford", {"amounts": ["1,234.56", "$2,000.00", "(350.00)", 4500, 120.5] * 12})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["total_records"], 60)

    def test_demasiados_ilegibles_no_se_analiza(self):
        status, body = _ruta("benford", {"amounts": ["1,234.56"] * 60 + ["sin dato"] * 40})
        self.assertEqual(status, 422)
        self.assertIn("No se ejecutó", body["detail"])

    def test_pocos_ilegibles_marcan_el_resultado_como_parcial(self):
        status, body = _ruta("benford", {"amounts": ["1,234.56"] * 95 + ["sin dato"] * 5})
        self.assertEqual(status, 200, body)
        self.assertTrue(body["partial"])


class ColumnasComplementariasYTitulos(unittest.TestCase):
    @staticmethod
    def _dos_columnas(a, b):
        return [{a: "100.00", b: None, "user": "u", "fecha": "05/03/2026"} if i % 3 == 0
                else {a: None, b: "50.00", "user": "u", "fecha": "05/03/2026"} for i in range(30)]

    def test_depositos_retiros_y_otros_pares_no_bloquean(self):
        for a, b in (("Depósitos", "Retiros"), ("Ingresos", "Egresos"), ("DR", "CR"), ("MontoDebe", "MontoHaber")):
            r = analyze_gl(self._dos_columnas(a, b), amount_field=a, user_field="user", date_field="fecha")
            self.assertEqual(r.total_amount, 1000.0, a)
            self.assertIn(f"solo cubre «{a}»", _avisos(r))

    def test_una_columna_de_cantidad_no_sirve_de_contraparte(self):
        filas = [{"amount": "10.00", "cantidad": None}] + [{"amount": None, "cantidad": "3"}] * 9
        with self.assertRaisesRegex(ValueError, "9 de 10"):
            analyze_gl(filas)

    def test_las_filas_de_titulo_del_mayor_no_bloquean(self):
        dato = {"fecha": "05/03/2026", "partida": "1", "cuenta": "1101", "concepto": "venta", "amount": "10.00"}
        titulo = {"fecha": None, "partida": None, "cuenta": "1101 CAJA GENERAL", "concepto": None, "amount": None}
        r = analyze_gl([dato] * 30 + [titulo] * 12)
        self.assertEqual(r.total_amount, 300.0)
        self.assertIn("títulos o subtotales", _avisos(r))
        self.assertNotIn("PARCIAL", _avisos(r))


class BenfordFormatosDeLaRegion(unittest.TestCase):
    def test_coma_decimal_y_monedas(self):
        for montos in (["1.234,56", "2.000,00", "45,10"], ["1234,56", "20,5", "9,99"], ["Q1,234.56", "Q 200.00", "Q45.10"],
                       ["C$ 1,234.56", "(C$ 200.00)", "C$45.10"], ["1.234,56 €", "200,00 €", "45,10 €"]):
            status, body = _ruta("benford", {"amounts": montos * 20})
            self.assertEqual(status, 200, f"{montos}: {body}")
            self.assertEqual(body["total_records"], 60, montos)

    def test_formato_salvadoreno_no_se_toma_como_coma_decimal(self):
        valores, aviso = adapt_amounts(["1,234", "2,000.50", "45.10"])
        self.assertIsNone(aviso)
        self.assertEqual(valores, ["1,234", "2,000.50", "45.10"])
