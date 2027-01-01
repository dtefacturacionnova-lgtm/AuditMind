"""Clave interna API ↔ servicio de IA: sin valor por defecto, en TODAS las rutas y fallando CERRADO.

Revisión de privacidad (2026-12-02): producción usaba el valor escrito en el repositorio (ya rotado y sin valor por defecto en el código).
Revisión de seguridad (2026-12-03): además, 15 rutas (RAG, conectores, muestreo…) no exigían la clave, el servicio publicaba /docs y escuchaba en
0.0.0.0 por defecto en Docker/Procfile. Estas pruebas fijan que:
  1. no hay valor por defecto; el servicio no arranca sin clave;
  2. TODA ruta (menos /health) exige la clave: sin ella, o con una equivocada, responde 401 sin ejecutar nada;
  3. la clave anterior (rotación sin corte) se acepta solo mientras está definida;
  4. /docs y /openapi.json no se publican; Docker y Procfile escuchan en 127.0.0.1 por defecto.
"""
import asyncio
import os
import re
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

import main as main_module
from app.config import Settings, settings
from app.services import auth
from app.services.auth import require_internal_key, verify_internal_key

ROOT = Path(__file__).resolve().parents[1]  # apps/ai-service
REQUERIDAS = {"DATABASE_URL": "postgresql://x:x@localhost:1/x", "SUPABASE_URL": "https://x.invalid", "SUPABASE_SERVICE_ROLE_KEY": "x", "GEMINI_API_KEY": "x"}
CLAVE = "clave-de-prueba-0123456789"
ANTERIOR = "clave-anterior-de-prueba-9876543210"


def _deps(dependant, acc=None):
    acc = [] if acc is None else acc
    for sub in dependant.dependencies:
        acc.append(sub.call)
        _deps(sub, acc)
    return acc


def _rutas():
    """Todas las rutas reales de la aplicación (con `.path`, `.methods` y `.dependant`).

    En FastAPI antiguo `app.routes` lista las `APIRoute`. Desde ~0.141 (la versión de producción) `include_router` se registra de forma diferida:
    `app.routes` trae objetos `_IncludedRouter` y las rutas reales salen de `effective_route_contexts()`, con las dependencias del `include_router`
    ya aplicadas. Esta prueba sirve para las dos formas; si una versión futura cambia otra vez la estructura, falla con este mensaje en vez de
    pasar sin revisar ninguna ruta."""
    rutas = []
    for r in main_module.app.routes:
        if isinstance(r, APIRoute):
            rutas.append(r)
        elif hasattr(r, "effective_route_contexts"):
            rutas.extend(r.effective_route_contexts())
    assert len(rutas) > 30, f"No se pudieron enumerar las rutas de la aplicación ({len(rutas)}): la estructura de FastAPI cambió; ajusta _rutas()"
    return rutas


class SinValorPorDefecto(unittest.TestCase):
    def test_la_configuracion_nace_sin_clave_y_sin_interruptores_abiertos(self):
        entorno = {k: v for k, v in os.environ.items() if k not in ("INTERNAL_API_KEY", "INTERNAL_API_KEY_PREVIOUS", "ALLOW_NO_INTERNAL_KEY", "ENABLE_API_DOCS")}
        entorno.update(REQUERIDAS)
        with patch.dict(os.environ, entorno, clear=True):
            s = Settings(_env_file=None)
        self.assertEqual(s.INTERNAL_API_KEY, "")
        self.assertEqual(s.INTERNAL_API_KEY_PREVIOUS, "")
        self.assertFalse(s.ALLOW_NO_INTERNAL_KEY)
        self.assertFalse(s.ENABLE_API_DOCS)

    def test_el_codigo_no_trae_ninguna_clave_escrita(self):
        texto = (ROOT / "app" / "config.py").read_text(encoding="utf-8")
        for nombre in ("INTERNAL_API_KEY", "INTERNAL_API_KEY_PREVIOUS"):
            m = re.search(nombre + r'\s*:\s*str\s*=\s*"([^"]*)"', texto)
            self.assertIsNotNone(m, nombre)
            self.assertEqual(m.group(1), "", f"{nombre} no debe tener valor por defecto")

    def test_no_queda_ninguna_comparacion_directa_de_la_clave(self):
        """Toda comparación pasa por auth.verify_internal_key (tiempo constante y falla cerrado)."""
        for ruta in (ROOT / "app").rglob("*.py"):
            if ruta.name == "config.py":
                continue
            texto = ruta.read_text(encoding="utf-8")
            self.assertNotIn("!= settings.INTERNAL_API_KEY", texto, f"{ruta.name}: comparación directa de la clave")
            self.assertNotIn("== settings.INTERNAL_API_KEY", texto, f"{ruta.name}: comparación directa de la clave")
        self.assertIn("hmac.compare_digest", (ROOT / "app" / "services" / "auth.py").read_text(encoding="utf-8"))


class ElServicioNoArrancaSinClave(unittest.TestCase):
    def _arranque(self):
        async def correr():
            async with main_module.lifespan(main_module.app):
                pass
        asyncio.run(correr())

    def test_sin_clave_el_servicio_no_arranca(self):
        with patch.object(settings, "INTERNAL_API_KEY", ""), patch.object(settings, "ALLOW_NO_INTERNAL_KEY", False):
            with self.assertRaises(RuntimeError) as ctx:
                self._arranque()
        self.assertIn("INTERNAL_API_KEY", str(ctx.exception))
        self.assertNotIn(CLAVE, str(ctx.exception))

    def test_el_texto_undefined_tampoco_cuenta_como_clave(self):
        for texto in ("undefined", "null", "None", "  UNDEFINED "):
            with patch.object(settings, "INTERNAL_API_KEY", texto), patch.object(settings, "ALLOW_NO_INTERNAL_KEY", False):
                with self.assertRaises(RuntimeError):
                    self._arranque()
                self.assertEqual(auth.configured_keys(), [])

    def test_con_clave_arranca(self):
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE), patch("main.asyncpg.connect", side_effect=OSError("sin base en las pruebas")):
            self._arranque()  # no lanza

    def test_el_interruptor_de_desarrollo_permite_arrancar_sin_clave_pero_todo_responde_401(self):
        with patch.object(settings, "INTERNAL_API_KEY", ""), patch.object(settings, "ALLOW_NO_INTERNAL_KEY", True), \
                patch("main.asyncpg.connect", side_effect=OSError("sin base")):
            self._arranque()
            with self.assertRaises(HTTPException) as ctx:
                verify_internal_key("lo-que-sea")
            self.assertEqual(ctx.exception.status_code, 401)


class TodasLasRutasExigenLaClave(unittest.TestCase):
    def test_solo_health_queda_sin_la_dependencia_de_clave(self):
        sin = sorted(r.path for r in _rutas() if require_internal_key not in _deps(r.dependant))
        self.assertEqual(sin, ["/health"])

    def test_las_dos_rutas_sin_llamador_ya_no_existen(self):
        rutas = {r.path for r in _rutas()}
        self.assertNotIn("/connectors/upload/csv", rutas)
        self.assertNotIn("/rag/ingest/text", rutas)

    def test_sin_clave_o_con_clave_equivocada_toda_ruta_responde_401_sin_ejecutar_nada(self):
        cliente = TestClient(main_module.app, raise_server_exceptions=False)
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE), patch.object(settings, "INTERNAL_API_KEY_PREVIOUS", ""):
            n = 0
            for r in _rutas():
                if r.path == "/health":
                    continue
                for metodo in sorted(m for m in r.methods if m not in ("HEAD", "OPTIONS")):
                    ruta = re.sub(r"\{[^}]+\}", "x", r.path)
                    for cabeceras in ({}, {"x-internal-key": ""}, {"x-internal-key": "equivocada"}, {"x-internal-key": CLAVE + "x"}):
                        resp = cliente.request(metodo, ruta, headers=cabeceras)
                        self.assertEqual(resp.status_code, 401, f"{metodo} {r.path} con {cabeceras!r} → {resp.status_code}")
                        n += 1
            self.assertGreater(n, 150)  # ~54 rutas × 4 formas de equivocarse

    def test_sin_ninguna_clave_configurada_toda_ruta_responde_401_incluso_con_cabecera(self):
        cliente = TestClient(main_module.app, raise_server_exceptions=False)
        with patch.object(settings, "INTERNAL_API_KEY", ""), patch.object(settings, "INTERNAL_API_KEY_PREVIOUS", ""):
            for r in _rutas():
                if r.path == "/health":
                    continue
                for metodo in sorted(m for m in r.methods if m not in ("HEAD", "OPTIONS")):
                    resp = cliente.request(metodo, re.sub(r"\{[^}]+\}", "x", r.path), headers={"x-internal-key": ""})
                    self.assertEqual(resp.status_code, 401, f"{metodo} {r.path}")

    def test_health_sigue_abierto(self):
        cliente = TestClient(main_module.app, raise_server_exceptions=False)
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
            self.assertEqual(cliente.get("/health").status_code, 200)

    def test_con_la_clave_correcta_la_peticion_pasa_la_autenticacion(self):
        cliente = TestClient(main_module.app, raise_server_exceptions=False)
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
            # Ruta sin efectos: con cuerpo mínimo responde 422 de validación (la autenticación ya pasó).
            r = cliente.post("/agents/multi-year-analysis", json={"audits": []}, headers={"x-internal-key": CLAVE})
            self.assertNotEqual(r.status_code, 401)

    def test_los_verificadores_de_cada_router_son_el_compartido(self):
        from app.routers import agents, analytics, scriptorium
        for modulo in (agents, analytics, scriptorium):
            self.assertIs(modulo.verify_internal_key, verify_internal_key)


class ClaveAnteriorParaRotarSinCorte(unittest.TestCase):
    def test_con_la_anterior_definida_se_aceptan_las_dos_y_nada_mas(self):
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE), patch.object(settings, "INTERNAL_API_KEY_PREVIOUS", ANTERIOR):
            self.assertIsNone(verify_internal_key(CLAVE))
            self.assertIsNone(verify_internal_key(ANTERIOR))
            for mala in (None, "", "otra", CLAVE + "x", ANTERIOR[:-1]):
                with self.assertRaises(HTTPException):
                    verify_internal_key(mala)

    def test_al_quitar_la_anterior_deja_de_aceptarse(self):
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE), patch.object(settings, "INTERNAL_API_KEY_PREVIOUS", ""):
            self.assertIsNone(verify_internal_key(CLAVE))
            with self.assertRaises(HTTPException) as ctx:
                verify_internal_key(ANTERIOR)
            self.assertEqual(ctx.exception.status_code, 401)

    def test_una_anterior_sola_sin_la_principal_no_basta_para_arrancar(self):
        with patch.object(settings, "INTERNAL_API_KEY", ""), patch.object(settings, "INTERNAL_API_KEY_PREVIOUS", ANTERIOR):
            self.assertFalse(auth.has_primary_key())

    def test_compara_en_tiempo_constante_y_acepta_caracteres_no_ascii_sin_romperse(self):
        with patch.object(settings, "INTERNAL_API_KEY", CLAVE):
            with self.assertRaises(HTTPException) as ctx:
                verify_internal_key("clave-ñandú-€")
            self.assertEqual(ctx.exception.status_code, 401)


class DocumentacionDeLaApiYDireccionDeEscucha(unittest.TestCase):
    def test_docs_y_openapi_no_se_publican_por_defecto(self):
        self.assertIsNone(main_module.app.docs_url)
        self.assertIsNone(main_module.app.redoc_url)
        self.assertIsNone(main_module.app.openapi_url)
        cliente = TestClient(main_module.app, raise_server_exceptions=False)
        for ruta in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(cliente.get(ruta).status_code, 404, ruta)

    def test_docker_procfile_y_nixpacks_escuchan_en_127_0_0_1_por_defecto(self):
        for nombre in ("Dockerfile", "Procfile", "nixpacks.toml"):
            comandos = [l for l in (ROOT / nombre).read_text(encoding="utf-8").splitlines() if "uvicorn" in l and not l.lstrip().startswith("#")]
            self.assertTrue(comandos, nombre)
            for c in comandos:
                self.assertNotIn("0.0.0.0", c, f"{nombre}: escucha en todas las interfaces por defecto")
                self.assertIn("${HOST:-127.0.0.1}", c, nombre)

    def test_pm2_levanta_el_servicio_solo_en_loopback(self):
        eco = (ROOT.parents[1] / "ecosystem.config.cjs").read_text(encoding="utf-8")
        # El puerto sale de PUERTOS: 8003 en producción y 8013 en la prueba previa de una versión, siempre solo en loopback.
        self.assertRegex(eco, r"main:app --host 127\.0\.0\.1 --port \$\{PUERTOS\.ai\}")
        self.assertRegex(eco, r"ai: 8003 \}")
        self.assertNotIn("0.0.0.0", eco)


if __name__ == "__main__":
    unittest.main()
