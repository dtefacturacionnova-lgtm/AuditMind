"""La respuesta dice si se consultó normativa, y los documentos del cliente llegan al modelo como datos."""
import unittest
from unittest.mock import AsyncMock, patch

from app.routers import agents
from app.services import llm_router, rag_pipeline

RESULT = {"content": "ok", "model": "m", "input_tokens": 1, "output_tokens": 1}


class Normativa(unittest.IsolatedAsyncioTestCase):
    async def _chat(self, audit_type, search):
        llm = AsyncMock(return_value=RESULT)
        request = agents.ChatRequest(
            agent_type="MINERVA", organization_id="o", messages=[{"role": "user", "content": "¿Qué exige la norma?"}],
            context={"auditType": audit_type} if audit_type else {},
        )
        with patch.object(agents, "chat_with_agent", llm), patch.object(agents, "search_knowledge", search), \
             patch.object(agents, "verify_internal_key", lambda *_: None):
            response = await agents.chat(request, x_internal_key="x")
        return response, llm.call_args.kwargs.get("system_prompt") or llm.call_args.args[1]

    async def test_la_externa_consulta_las_guias_del_cvpcpa(self):
        search = AsyncMock(return_value=[{"content": "c", "section_title": "s", "rag_base": "CVPCPA_SV", "similarity": 0.9, "doc_title": "Guía"}])
        response, _ = await self._chat("EXTERNAL", search)
        self.assertEqual(search.call_args.kwargs["rag_base"], "CVPCPA_SV")
        self.assertEqual((response.norms_status, response.norms_sources), ("USED", ["Guía"]))

    async def test_un_tipo_sin_base_no_busca_en_las_de_otros_marcos(self):
        search = AsyncMock(return_value=[])
        response, prompt = await self._chat("IT_SECURITY", search)
        search.assert_not_called()
        self.assertEqual(response.norms_status, "NONE")
        self.assertIn("no se consultó ninguna base normativa", prompt)

    async def test_si_la_busqueda_falla_lo_dice(self):
        response, _ = await self._chat("FISCAL", AsyncMock(side_effect=rag_pipeline.KnowledgeSearchError("x")))
        self.assertEqual(response.norms_status, "FAILED")

    async def test_sin_conexion_no_se_confunde_con_sin_resultados(self):
        with patch.object(rag_pipeline.asyncpg, "connect", AsyncMock(side_effect=OSError("sin red"))):
            with self.assertRaises(rag_pipeline.KnowledgeSearchError):
                await rag_pipeline.search_knowledge(query="iva", organization_id="o")


class DocumentosComoDatos(unittest.IsolatedAsyncioTestCase):
    async def test_toda_conversacion_lleva_la_regla(self):
        call = AsyncMock(return_value=RESULT)
        with patch.object(llm_router, "_chat_openrouter", call), patch.object(llm_router, "provider_chain", lambda *_: [llm_router.LLMProvider.OPENROUTER]):
            await llm_router.chat_with_agent("MINERVA", "Eres MINERVA.", [{"role": "user", "content": "hola"}])
        self.assertIn(llm_router.DOCUMENTS_ARE_DATA, call.call_args.args[1])


if __name__ == "__main__":
    unittest.main()
