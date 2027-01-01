"""`POST /analytics/{motor}/archivo`: el archivo completo da lo mismo que las filas que pasan por el navegador, y llega hasta el final."""
import io
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("SUPABASE_URL", "https://x.invalid")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "x")
os.environ.setdefault("GEMINI_API_KEY", "x")

import pandas as pd
from fastapi.testclient import TestClient

import main as main_module
from app.config import settings
from app.routers import analytics, connectors

MUESTRAS = json.loads((Path(__file__).parent / "fixtures" / "caats_samples.json").read_text(encoding="utf-8"))
CLAVE = "clave-de-prueba-caats"
CIERRE = {"gl": "2025-06-30", "vendor_master": "2025-08-31", "ar_aging": "2025-06-30", "fixed_assets": "2025-06-30", "revenue_cutoff": "2025-06-30"}


def _post(ruta, **kwargs):
    with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
        r = TestClient(main_module.app, raise_server_exceptions=False).post(ruta, headers={"x-internal-key": CLAVE}, **kwargs)
    return r.status_code, r.json()


def _excel(filas):
    """Como lo guarda Excel: las fechas son fechas, no texto."""
    df = pd.DataFrame(filas)
    for col in df.columns:
        texto = df[col].dropna().astype(str)
        if len(texto) and texto.str.fullmatch(r"\d{4}-\d{2}-\d{2}").all():
            df[col] = pd.to_datetime(df[col])
    salida = io.BytesIO()
    df.to_excel(salida, index=False)
    return salida.getvalue()


def _csv(filas):
    return pd.DataFrame(filas).to_csv(index=False).encode()


def _javascript(valor):
    """JSON.parse y JSON.stringify no distinguen 1101.0 de 1101."""
    if isinstance(valor, dict):
        return {k: _javascript(v) for k, v in valor.items()}
    if isinstance(valor, list):
        return [_javascript(v) for v in valor]
    return int(valor) if isinstance(valor, float) and valor.is_integer() else valor


def _por_navegador(nombre, contenido):
    codigo, cuerpo = _post("/connectors/parse", files={"file": (nombre, contenido)})
    assert codigo == 200, cuerpo
    return _javascript(cuerpo)["rows"]


class ArchivoCompleto(unittest.TestCase):
    def test_mismo_resultado_que_por_el_navegador_en_todos_los_motores(self):
        for motor in sorted(analytics.FILE_ENGINES):
            muestra = MUESTRAS[motor]
            filas = muestra.get("records") or [{"monto": m} for m in muestra["amounts"]]
            extra = {k: v for k, v in muestra.items() if k not in ("records", "amounts", "reference_records")}
            if motor in CIERRE:
                extra["closing_date"] = CIERRE[motor]
            for nombre, guardar in (("datos.xlsx", _excel), ("datos.csv", _csv)):
                with self.subTest(motor=motor, archivo=nombre):
                    files = {"file": (nombre, guardar(filas))}
                    directo = _por_navegador(nombre, files["file"][1])
                    if motor == "benford":
                        cuerpo, params = {**extra, "amounts": [f["monto"] for f in directo]}, {**extra, "amount_column": "monto"}
                    else:
                        cuerpo, params = {**extra, "records": directo}, dict(extra)
                    if "reference_records" in muestra:
                        files["reference_file"] = (nombre, guardar(muestra["reference_records"]))
                        cuerpo["reference_records"] = _por_navegador(nombre, files["reference_file"][1])
                    esperado = _post(f"/analytics/{motor}", json=cuerpo)
                    obtenido = _post(f"/analytics/{motor}/archivo", files=files, data={"params": json.dumps(params)})
                    self.assertEqual(esperado[0], 200, esperado[1])
                    self.assertEqual(obtenido, esperado)

    def test_llega_a_las_filas_que_el_navegador_no_recibe(self):
        filas = [{"fecha": "2026-03-10", "monto": 100 + i / 100, "usuario": "ana", "cuenta": 1101.0} for i in range(6_000)]
        filas[5_800]["monto"] = filas[5_900]["monto"] = 77_123.45
        params = {"field_mapping": {"amount": "monto", "date": "fecha", "user": "usuario", "account": "cuenta"}, "header_row": 0}
        codigo, r = _post("/analytics/gl/archivo", files={"file": ("mayor.csv", _csv(filas))}, data={"params": json.dumps(params)})
        self.assertEqual(codigo, 200, r)
        self.assertEqual(r["total_entries"], 6_000)
        self.assertNotIn("coverage", r)
        duplicados = next(f for f in r["findings"] if f["test_name"] == "DUPLICATE_AMOUNT_USER")
        self.assertEqual(duplicados["record_count"], 2)

    def test_mas_filas_que_el_maximo_avisa_resultado_parcial(self):
        filas = [{"monto": 100 + i} for i in range(80)]
        with patch.object(analytics, "MAX_ANALYSIS_ROWS", 60):
            _, r = _post("/analytics/benford/archivo", files={"file": ("m.csv", _csv(filas))}, data={"params": '{"amount_column": "monto"}'})
        self.assertEqual((r["coverage"]["analyzed_rows"], r["coverage"]["total_rows"]), (60, 80))
        self.assertIn("RESULTADO PARCIAL: se analizaron 60 de 80 filas (75.0 %)", r["coverage"]["notice"])

    def test_todas_las_excepciones_con_su_fila_del_archivo(self):
        filas = [{"fecha": "2026-03-10", "monto": 1_000 * (i + 1), "usuario": "ana", "cuenta": "1101"} for i in range(40)]
        lineas = _csv(filas).decode().splitlines()
        contenido = "\n".join(["Empresa de prueba", "Diario de marzo", *lineas[:6], "", *lineas[6:]]).encode()   # título y una línea en blanco
        params = {"field_mapping": {"amount": "monto", "date": "fecha", "user": "usuario", "account": "cuenta"}}

        def redondos(**extra):
            codigo, r = _post("/analytics/gl/archivo", files={"file": ("m.csv", contenido)}, data={"params": json.dumps({**params, **extra})})
            self.assertEqual(codigo, 200, r)
            return next(f for f in r["findings"] if f["test_name"] == "ROUND_AMOUNTS")

        self.assertEqual(len(redondos()["sample_records"]), 10)
        self.assertNotIn("Fila del archivo", redondos()["sample_records"][0])
        todas = redondos(full_exceptions=True)
        self.assertEqual(len(todas["sample_records"]), todas["record_count"])
        fisicas = contenido.decode().splitlines()
        for r in todas["sample_records"]:
            self.assertIn(f",{r['monto']},", fisicas[r["Fila del archivo"] - 1])

    def test_el_detalle_completo_no_cambia_el_resultado_y_cada_fila_es_la_suya(self):
        for motor in sorted(analytics.FILE_ENGINES - {"benford"}):
            muestra = MUESTRAS[motor]
            params = {k: v for k, v in muestra.items() if k not in ("records", "reference_records")}
            if motor in CIERRE:
                params["closing_date"] = CIERRE[motor]
            files = {"file": ("d.csv", _csv(muestra["records"]))}
            if "reference_records" in muestra:
                files["reference_file"] = ("r.csv", _csv(muestra["reference_records"]))
            with self.subTest(motor=motor):
                _, corto = _post(f"/analytics/{motor}/archivo", files=files, data={"params": json.dumps(params)})
                _, largo = _post(f"/analytics/{motor}/archivo", files=files, data={"params": json.dumps({**params, "full_exceptions": True})})
                resumen = lambda r: [(f["test_name"], f["risk_level"], f["record_count"], f["description"]) for f in r.get("findings", [])]
                self.assertEqual(resumen(largo), resumen(corto))
                self.assertEqual(largo["risk_score"], corto["risk_score"])
                casos = [c for f in largo.get("findings", []) for c in f["sample_records"]] + [a["record"] for a in largo.get("top_anomalies", [])]
                for caso in casos:
                    if "Fila del archivo" not in caso:
                        continue   # casos agrupados: no son una fila
                    original = muestra["records"][caso["Fila del archivo"] - 2]
                    for campo in original.keys() & caso.keys():
                        if isinstance(original[campo], (int, float)) and not isinstance(original[campo], bool):
                            self.assertAlmostEqual(float(caso[campo]), original[campo])
                        elif isinstance(original[campo], str) and isinstance(caso[campo], str):
                            self.assertEqual(caso[campo][:10], original[campo][:10])

    def test_peticiones_no_validas(self):
        archivo = {"file": ("m.csv", b"a,b\n1,2\n")}
        for motor, params, codigo in (("sanctions_screening", "{}", 404), ("dte_validation", "{}", 404), ("no_existe", "{}", 404),
                                      ("gl", "no es json", 422), ("gl", "[1]", 422), ("anomaly", "{}", 422)):
            self.assertEqual(_post(f"/analytics/{motor}/archivo", files=archivo, data={"params": params})[0], codigo, (motor, params))
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
            r = TestClient(main_module.app).post("/analytics/gl/archivo", files=archivo, data={"params": "{}"})
        self.assertIn(r.status_code, (401, 403))

    def test_el_excel_se_lee_una_sola_vez(self):
        from pandas.io.excel._openpyxl import OpenpyxlReader
        original, veces = OpenpyxlReader.get_sheet_data, []
        def contar(self_, *a, **k):
            veces.append(1)
            return original(self_, *a, **k)
        with patch.object(OpenpyxlReader, "get_sheet_data", contar):
            connectors.read_table("a.xlsx", _excel([{"cuenta": "1.100", "monto": 5}, {"cuenta": "2.200", "monto": 6}]), None, 10)
        self.assertEqual(len(veces), 1)


if __name__ == "__main__":
    unittest.main()
