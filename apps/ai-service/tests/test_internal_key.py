"""Clave interna API ↔ servicio de IA: sin valor por defecto y fallando CERRADO.

Revisión de privacidad (2026-12-02): producción usaba exactamente el valor que estaba escrito en el código/repositorio. Se rotó y se quitó el valor
por defecto. Estas pruebas fijan que (1) no vuelve a existir un valor por defecto y (2) si la variable falta, TODA ruta interna responde 401.
"""
import os
import re
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from app.config import Settings, settings
from app.routers import agents, analytics, scriptorium
from app.services import auth

ROOT = Path(__file__).resolve().parents[1]  # apps/ai-service
REQUERIDAS = {"DATABASE_URL": "postgresql://x:x@localhost:1/x", "SUPABASE_URL": "https://x.invalid", "SUPABASE_SERVICE_ROLE_KEY": "x", "GEMINI_API_KEY": "x"}


class SinValorPorDefecto(unittest.TestCase):
    def test_la_configuracion_nace_con_la_clave_vacia(self):
        entorno = {k: v for k, v in os.environ.items() if k != "INTERNAL_API_KEY"}
        entorno.update(REQUERIDAS)
        with patch.dict(os.environ, entorno, clear=True):
            self.assertEqual(Settings(_env_file=None).INTERNAL_API_KEY, "")

    def test_el_codigo_no_trae_ninguna_clave_escrita(self):
        for ruta in (ROOT / "app" / "config.py",):
            texto = ruta.read_text(encoding="utf-8")
            m = re.search(r'INTERNAL_API_KEY\s*:\s*str\s*=\s*"([^"]*)"', texto)
            self.assertIsNotNone(m, "no se encontró la declaración de INTERNAL_API_KEY")
            self.assertEqual(m.group(1), "", "INTERNAL_API_KEY no debe tener valor por defecto")

    def test_toda_comparacion_con_la_clave_interna_rechaza_primero_la_ausente(self):
        """Si alguien cambia el patrón (p. ej. `if settings.INTERNAL_API_KEY and ...`) una clave vacía dejaría PASAR a todos: se exige el patrón seguro."""
        total = 0
        for ruta in (ROOT / "app").rglob("*.py"):
            for linea in ruta.read_text(encoding="utf-8").splitlines():
                if "!= settings.INTERNAL_API_KEY" in linea:
                    total += 1
                    self.assertIn("not x_internal_key or", linea, f"{ruta.name}: comparación sin rechazar la clave ausente")
        self.assertGreaterEqual(total, 8)  # agents, analytics, scriptorium, auth y 4 en rag


class FallaCerrado(unittest.TestCase):
    """Con la clave sin configurar, ninguna forma de presentarla abre la puerta."""

    VERIFICADORES = [agents.verify_internal_key, analytics.verify_internal_key, scriptorium.verify_internal_key, auth.verify_internal_key]

    def test_sin_clave_configurada_toda_peticion_es_401(self):
        with patch.object(settings, "INTERNAL_API_KEY", ""):
            for verificar in self.VERIFICADORES:
                for cabecera in (None, "", " ", "cualquier-cosa", "x" * 64):
                    with self.assertRaises(HTTPException) as ctx:
                        verificar(cabecera)
                    self.assertEqual(ctx.exception.status_code, 401, f"{verificar.__module__}: {cabecera!r}")

    def test_con_clave_configurada_solo_pasa_la_exacta(self):
        with patch.object(settings, "INTERNAL_API_KEY", "clave-de-prueba"):
            for verificar in self.VERIFICADORES:
                self.assertIsNone(verificar("clave-de-prueba"))
                for mala in (None, "", "clave-de-prueba ", "Clave-de-prueba", "otra"):
                    with self.assertRaises(HTTPException):
                        verificar(mala)


if __name__ == "__main__":
    unittest.main()
