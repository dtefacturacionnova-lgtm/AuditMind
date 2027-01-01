"""La credencial de una fuente REST no puede salir hacia otro servidor (tanda 2, 08/02:M2)."""
import asyncio
import unittest
from unittest.mock import patch

import httpx

from app.services import url_guard
from app.services.url_guard import UnsafeUrlError, join_endpoint, same_origin


class JoinEndpointTests(unittest.TestCase):
    def test_ruta_normal(self):
        self.assertEqual(join_endpoint("https://api.empresa.com/v2/", "/ledger?a=1"), "https://api.empresa.com/v2/ledger?a=1")
        self.assertEqual(join_endpoint("https://api.empresa.com", ""), "https://api.empresa.com")

    def test_no_cambia_de_servidor(self):
        for endpoint in (".otro.com/x", "@otro.com/x", "//otro.com/x", "https://otro.com/x", ":8080/x", "ledger"):
            with self.assertRaises(UnsafeUrlError, msg=endpoint):
                join_endpoint("https://api.empresa.com", endpoint)

    def test_mismo_origen(self):
        self.assertTrue(same_origin("https://a.com/x", "https://A.com:443/y"))
        self.assertFalse(same_origin("https://a.com", "http://a.com"))


class RedirectTests(unittest.TestCase):
    def _run(self, location: str) -> list:
        seen = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append((str(request.url), request.headers.get("x-api-key")))
            if len(seen) == 1:
                return httpx.Response(302, headers={"location": location})
            return httpx.Response(200)

        real_client = httpx.AsyncClient

        def client(**kwargs):
            return real_client(transport=httpx.MockTransport(handler), **kwargs)

        async def allow(_url):
            return None

        with patch.object(url_guard.httpx, "AsyncClient", client), patch.object(url_guard, "assert_public_url", allow):
            asyncio.run(url_guard.safe_get("https://api.empresa.com/x", headers={"X-API-Key": "clave"}))
        return seen

    def test_otro_servidor_no_recibe_la_clave(self):
        self.assertIsNone(self._run("https://otro.com/x")[1][1])

    def test_mismo_servidor_si(self):
        self.assertEqual(self._run("/y")[1][1], "clave")


if __name__ == "__main__":
    unittest.main()
