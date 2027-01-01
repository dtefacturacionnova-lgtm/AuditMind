"""Contenido firmado contra documento recibido (apps/ai-service/app/services/caats/dte_signature.py)."""
import base64
import copy
import json
import unittest

from app.services.caats.dte_signature import signed_content_differences
from app.services.caats.dte_validation_analysis import analyze_dte_validation

DTE = {
    "identificacion": {"version": 2, "tipoDte": "01", "codigoGeneracion": "A1B2", "numeroControl": "DTE-01-M001P001-000000000000001",
                       "ambiente": "01", "fecEmi": "2026-12-05"},
    "emisor": {"nit": "06140101011015", "nombre": "Comercial Única, S.A. de C.V."},
    "receptor": {"nombre": "Cliente", "correo": None},
    "cuerpoDocumento": [{"numItem": 1, "descripcion": "Servicio", "precioUni": 100.0}, {"numItem": 2, "descripcion": "IVA", "precioUni": 13.0}],
    "resumen": {"totalPagar": 113.0, "tributos": None},
    "apendice": [{"campo": "nota", "valor": "x"}],
}


def _jws(content):
    part = lambda value: base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
    return f"{part({'alg': 'RS512'})}.{part(content)}.firma"


def _changed(edit):
    received = copy.deepcopy(DTE)
    edit(received)
    return received


class ContenidoFirmado(unittest.TestCase):
    def test_monto_cambiado_despues_de_firmar(self):
        received = _changed(lambda d: d["resumen"].update(totalPagar=1130.0))
        self.assertEqual(signed_content_differences(DTE, received), ["resumen.totalPagar: 113.00 (firmado) contra 1,130.00 (recibido)"])

    def test_alteraciones_que_se_detectan(self):
        casos = {
            "receptor.nombre": lambda d: d["receptor"].update(nombre="Otro cliente"),
            "emisor.nit": lambda d: d["emisor"].update(nit="6140101011015"),
            "cuerpoDocumento[2].precioUni": lambda d: d["cuerpoDocumento"][1].update(precioUni=13.01),
            "cuerpoDocumento": lambda d: d["cuerpoDocumento"].pop(),
            "receptor.correo": lambda d: d["receptor"].update(correo="nuevo@ejemplo.test"),
            "resumen": lambda d: d.pop("resumen"),
            "ventaTercero": lambda d: d.update(ventaTercero={"nit": "1"}),
        }
        for campo, edit in casos.items():
            diferencias = signed_content_differences(DTE, _changed(edit))
            self.assertEqual([x.split(":")[0] for x in diferencias], [campo])

    def test_diferencias_de_formato_no_son_alteracion(self):
        def edit(d):
            d["resumen"] = {"totalPagar": "113.00"}                          # número como texto y nulo omitido
            d["cuerpoDocumento"][0]["precioUni"] = 100.004                   # redondeo a centavos
            d["emisor"]["nombre"] = "  COMERCIAL U\u0301NICA,  S.A. de C.V."  # mayúsculas, espacios y tilde descompuesta
            d["identificacion"]["codigoGeneracion"] = "a1b2"
            del d["apendice"]
            d["selloRecibido"] = "S"                                         # el sobre se agrega después de firmar
            d["estadoPortal"] = "descargado"                                 # dato ajeno al documento
        self.assertEqual(signed_content_differences(DTE, _changed(edit)), [])

    def test_contenido_que_no_es_un_documento(self):
        for payload in ("hola", [1], {"otro": 1}, {"identificacion": "x"}):
            self.assertIsNone(signed_content_differences(payload, DTE))
        self.assertEqual(signed_content_differences(json.dumps(DTE), DTE), [])

    def test_el_motor_lo_reporta(self):
        def problemas(doc):
            report = analyze_dte_validation([{**doc, "firmaElectronica": _jws(DTE)}])
            return [r["problema"] for f in report.findings if f.test_name == "SIGNATURE_INTEGRITY" for r in f.sample_records]
        self.assertEqual(problemas(DTE), [])
        self.assertIn("resumen.totalPagar: 113.00 (firmado) contra 1,130.00", problemas(_changed(lambda d: d["resumen"].update(totalPagar=1130.0)))[0])


if __name__ == "__main__":
    unittest.main()
