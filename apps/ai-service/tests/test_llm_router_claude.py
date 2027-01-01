"""Claude directo (último respaldo): parámetros de los modelos actuales y lectura de la respuesta."""
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.services import llm_router as lr


def _respuesta(*bloques, stop_reason="end_turn"):
    return SimpleNamespace(content=list(bloques), stop_reason=stop_reason,
                           usage=SimpleNamespace(input_tokens=1, output_tokens=2))


PENSANDO = SimpleNamespace(type="thinking", thinking="")
TEXTO = SimpleNamespace(type="text", text="Hola")


class ClaudeDirectoTests(unittest.IsolatedAsyncioTestCase):
    async def test_salta_el_razonamiento_y_no_envia_temperature(self):
        create = AsyncMock(return_value=_respuesta(PENSANDO, TEXTO))
        with patch.object(lr._anthropic.messages, "create", create):
            r = await lr._chat_claude("claude-sonnet-5-6", "s", [{"role": "user", "content": "q"}], 100)
        self.assertEqual(r["content"], "Hola")
        enviado = create.call_args.kwargs
        self.assertNotIn("temperature", enviado)
        self.assertEqual(enviado["extra_body"], {"output_config": {"effort": "low"}, "fallbacks": "default"})

    async def test_haiku_no_pide_respaldo(self):
        create = AsyncMock(return_value=_respuesta(TEXTO))
        with patch.object(lr._anthropic.messages, "create", create):
            await lr._chat_claude("claude-haiku-5-5", "s", [{"role": "user", "content": "q"}], 100)
        self.assertEqual(create.call_args.kwargs["extra_body"], {"output_config": {"effort": "low"}})
        self.assertNotIn("extra_headers", create.call_args.kwargs)

    async def test_sin_texto_es_fallo_y_no_respuesta_vacia(self):
        create = AsyncMock(return_value=_respuesta(PENSANDO, stop_reason="max_tokens"))
        with patch.object(lr._anthropic.messages, "create", create):
            with self.assertRaises(RuntimeError):
                await lr._chat_claude("claude-sonnet-5-6", "s", [{"role": "user", "content": "q"}], 100)
