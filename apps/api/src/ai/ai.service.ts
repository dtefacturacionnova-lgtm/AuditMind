import { Injectable, HttpException, BadRequestException, HttpStatus, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { getAgentSystemPrompt } from './agent-prompts';
import { generateText, isLlmConfigured } from '../common/llm/llm-client';
import { normsNote, type NormsNote } from '../working-papers/norms-lookup';
import { Metered, mediaWeight } from '../billing/metered.decorator';
import { UsageService } from '../billing/usage.service';

import { readInternalServiceKey } from '../common/utils/internal-service-key.util';
// Investigador Forense — SHERLOCK (Fase 2b)
interface InvestigacionHallazgo {
  titulo: string;
  descripcion: string;
  cita_textual: string;
  entidad_ids: string[];
  nivel_riesgo: 'bajo' | 'medio' | 'alto';
  justificacion: string;
}

/**
 * Valores que pueden formar parte de la ruta hacia el servicio de IA. Llegan de la URL del cliente y la petición lleva la clave interna:
 * sin esta lista, un valor como `..\rag\ingest\url` se normaliza a otra ruta del servicio.
 */
export const CAATS_TYPES: ReadonlySet<string> = new Set([
  'gl', 'ap', 'payroll', 'benford', 'anomaly', 'sod', 'vendor_master', 'related_parties', 'expenses', 'revenue_cutoff', 'bid_rigging',
  'ar_aging', 'fixed_assets', 'structuring', 'missing_trader', 'tax_haven', 'dte_validation', 'dte_mh', 'sanctions_screening',
]);
/** Motores que aceptan el archivo completo (`FILE_ENGINES` en analytics.py): los que leen tablas, menos sanciones, que pasaría del tiempo máximo. */
export const CAATS_FILE_TYPES: ReadonlySet<string> = new Set(
  [...CAATS_TYPES].filter((type) => !['dte_validation', 'dte_mh', 'sanctions_screening'].includes(type)),
);
export const SAMPLING_METHODS: ReadonlySet<string> = new Set(['mus', 'attribute']);

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly aiServiceUrl: string;
  private readonly internalKey: string;

  constructor(
    private config: ConfigService,
    private prisma: PrismaService,
    // Opcional: sin él (pruebas que construyen el servicio a mano) las acciones de IA corren sin medirse. Lo lee @Metered.
    @Optional() private readonly usage?: UsageService,
  ) {
    this.aiServiceUrl = this.config.get<string>('AI_SERVICE_URL', 'http://localhost:3003');
    this.internalKey  = readInternalServiceKey(this.config, this.logger, 'AiService');
  }

  // ─── Chat con agente ─────────────────────────────────────────────────────────
  @Metered({ agent: (a) => String(a[0] ?? 'ASISTENTE').toUpperCase(), weight: 1 })
  async chat(
    agentType: string,
    message: string,
    history: { role: string; content: string }[],
    context: Record<string, unknown> = {},
    authorization: string,
  ): Promise<{ response: string; model: string; norms: NormsNote }> {
    // Build messages array for the AI service
    const messages = [
      ...history,
      { role: 'user', content: message },
    ];

    const body = {
      agent_type: agentType.toUpperCase(),
      messages,
      context: Object.keys(context).length > 0 ? context : undefined,
    };

    try {
      const res = await fetch(`${this.aiServiceUrl}/agents/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-key': this.internalKey,
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errorText = await res.text();
        this.logger.error(`AI service error ${res.status}: ${errorText}`);
        // El microservicio respondió con error → intentamos el fallback Gemini
        return this.chatDirectFallback(agentType, message, history, context);
      }

      const data = await res.json() as {
        content: string;
        model: string;
        input_tokens: number;
        output_tokens: number;
        agent_type: string;
        norms_status?: NormsNote['status'];
        norms_sources?: string[];
      };

      return {
        response: data.content,
        model: data.model,
        norms: normsNote(data.norms_status ?? 'NONE', (data.norms_sources ?? []).map((docTitle) => ({ content: '', sectionTitle: null, docTitle }))),
      };
    } catch (err: unknown) {
      if (err instanceof HttpException) throw err;
      // El microservicio no está disponible (no desplegado / caído) →
      // respondemos el chat llamando a Gemini directamente desde NestJS.
      this.logger.warn(`AI service unreachable, using Gemini fallback: ${String(err)}`);
      return this.chatDirectFallback(agentType, message, history, context);
    }
  }

  /**
   * Fallback nativo de NestJS para el chat de agentes cuando el microservicio
   * Python (ai-service) no está disponible o falló. Arma el system prompt del
   * agente + contexto y llama al cliente de IA compartido (OpenRouter → Gemini),
   * igual que el resto de asistentes IA del backend. Mantiene la conversación multiturno.
   */
  private async chatDirectFallback(
    agentType: string,
    message: string,
    history: { role: string; content: string }[],
    context: Record<string, unknown>,
  ): Promise<{ response: string; model: string; norms: NormsNote }> {
    if (!isLlmConfigured(this.config)) {
      throw new HttpException(
        'El asistente de IA no está configurado (falta OPENROUTER_API_KEY o GEMINI_API_KEY).',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const systemPrompt = getAgentSystemPrompt(agentType, context ?? {});
    const messages = [
      ...history.map(m => ({ role: m.role === 'assistant' ? 'assistant' as const : 'user' as const, content: m.content })),
      { role: 'user' as const, content: message },
    ];

    try {
      const text = await generateText(this.config, { system: systemPrompt, messages, temperature: 0.6, maxTokens: 1400, timeoutMs: 45_000 });
      return { response: text, model: 'respaldo del API (OpenRouter/Gemini)', norms: normsNote('FAILED') };
    } catch (err) {
      this.logger.error('Fallback de chat falló', err as Error);
      throw new HttpException(
        'El asistente de IA no está disponible en este momento. Intenta de nuevo en unos minutos.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  // ─── Lista de agentes ─────────────────────────────────────────────────────────
  async listAgents(): Promise<{ agents: unknown[]; total: number }> {
    try {
      const res = await fetch(`${this.aiServiceUrl}/agents/list`, { headers: { 'x-internal-key': this.internalKey } });
      if (!res.ok) throw new Error(`Status ${res.status}`);
      return res.json();
    } catch {
      // Return static list if AI service is down
      return {
        agents: [
          { id: 'MINERVA',      name: 'Minerva',      specialty: 'Planificación y Riesgos' },
          { id: 'SCRIPTORIUM',  name: 'Scriptorium',  specialty: 'Documentación' },
          { id: 'ARGUS',        name: 'Argus',         specialty: 'Controles Internos' },
          { id: 'HERMES',       name: 'Hermes',        specialty: 'Análisis Forense' },
          { id: 'CICERO',       name: 'Cicero',        specialty: 'Reportería' },
          { id: 'SOCRATES',     name: 'Sócrates',      specialty: 'Entrevistas' },
          { id: 'CASSANDRA',    name: 'Cassandra',     specialty: 'Predicción de Riesgos' },
          { id: 'VULCANO',      name: 'Vulcano',       specialty: 'Auditoría de TI' },
          { id: 'SENADO',       name: 'Senado',        specialty: 'Compliance' },
          { id: 'ATLAS',        name: 'Atlas',         specialty: 'ESG' },
          { id: 'FENIX',        name: 'Fénix',         specialty: 'BCP/DRP' },
          { id: 'FISCUS',       name: 'Fiscus',        specialty: 'Auditoría Fiscal (NACOT)' },
          { id: 'THEMIS',       name: 'Themis',        specialty: 'Prevención de Lavado de Dinero (PLD/FT)' },
          { id: 'SHERLOCK',     name: 'Sherlock',      specialty: 'Investigación Forense' },
          { id: 'MINERVA_QAIP', name: 'Minerva-QAIP',  specialty: 'QAIP y Calidad' },
        ],
        total: 15,
      };
    }
  }

  // ─── Scriptorium — Mejorar hallazgo ──────────────────────────────────────────
  @Metered({ agent: 'SCRIPTORIUM', weight: 1 })
  async improveFinding(finding: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/improve-finding`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify({ finding }),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Scriptorium error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Scriptorium — Generar hallazgo desde descripción ────────────────────────
  @Metered({ agent: 'SCRIPTORIUM', weight: 1 })
  async generateFinding(
    description: string,
    auditTitle?: string,
    auditType?: string,
    severity?: string,
  ): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/generate-finding`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify({ description, auditTitle, auditType, severity }),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Scriptorium error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Scriptorium — Generar programa de auditoría ──────────────────────────────
  @Metered({ agent: 'SCRIPTORIUM', weight: 5 })
  async generateAuditProgram(payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/audit-program`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Scriptorium error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Procedimientos — mejorar redacción + generar desarrollo ──────────────────
  @Metered({ agent: 'SCRIPTORIUM', weight: 1 })
  async improveProcedureText(payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/improve-procedure-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Improve text error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  @Metered({ agent: 'SCRIPTORIUM', weight: 5 })
  async draftProcedure(payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/draft-procedure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Draft procedure error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── PI.7c — COSO 2013 Auto-assessment ───────────────────────────────────────
  @Metered({ agent: 'ARGUS', weight: 5 })
  async cosoAssess(payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/coso-assess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`COSO assess error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Scriptorium — Generar borrador de papel de trabajo ──────────────────────
  @Metered({ agent: 'SCRIPTORIUM', weight: 5 })
  async generateWorkingPaper(payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/scriptorium/working-paper`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Scriptorium error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── RAG — Búsqueda semántica en la base de conocimiento normativo ──────────
  // Usado por los flujos de asistencia IA de papeles de trabajo (PI.3, consolidación)
  // para inyectar normativa real recuperada (no memorizada por el modelo) antes de
  // generar contenido. Nunca lanza: sin resultados devuelve []; si la búsqueda falla,
  // null. Quien llama usa `lookupNorms`, que se lo dice al auditor.
  async searchRag(
    query: string,
    ragBases: string[],
    limit = 6,
  ): Promise<Array<{ content: string; sectionTitle: string | null; docTitle: string | null; similarity: number }> | null> {
    try {
      const res = await fetch(`${this.aiServiceUrl}/rag/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
        body: JSON.stringify({ query, rag_bases: ragBases, limit, threshold: 0.65 }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        this.logger.warn(`[RAG search] HTTP ${res.status} — continuando sin contexto normativo`);
        return null;
      }
      const rows = await res.json() as Array<{ content: string; section_title: string | null; doc_title?: string | null; similarity: number }>;
      return rows.map(r => ({ content: r.content, sectionTitle: r.section_title, docTitle: r.doc_title ?? null, similarity: r.similarity }));
    } catch (err) {
      this.logger.warn('[RAG search] Falló, continuando sin contexto normativo', String(err));
      return null;
    }
  }

  // ─── RAG — Subir PDF normativo ──────────────────────────────────────────────
  async ingestPdf(
    fileBuffer: Buffer,
    filename: string,
    docTitle: string,
    ragBase: string,
    orgId?: string,
    subcategory?: string,
  ): Promise<unknown> {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(fileBuffer)], { type: 'application/pdf' });
    formData.append('file', blob, filename);
    formData.append('doc_title', docTitle);
    formData.append('rag_base', ragBase);
    if (orgId) formData.append('org_id', orgId);
    if (subcategory) formData.append('subcategory', subcategory);

    const res = await fetch(`${this.aiServiceUrl}/rag/ingest/pdf`, {
      method: 'POST',
      headers: { 'x-internal-key': this.internalKey },
      body: formData,
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`RAG ingest error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Evidencia de campo — transcripción de audio (EVD-03/04) ────────────────
  @Metered({ agent: 'EVIDENCIA', weight: (a) => mediaWeight((a[0] as Buffer).length, String(a[2] ?? ''), 'audio') })
  async transcribeAudio(
    fileBuffer: Buffer,
    filename: string,
    mimeType: string,
    language?: string,
    diarizar?: boolean, // EVD-12, Fase 2 — solo para INTERVIEW_AUDIO
  ): Promise<{
    texto: string;
    segmentos: { inicio: number; fin: number; texto: string; hablante?: string | null; no_speech_prob?: number; avg_logprob?: number }[];
    idioma: string;
    duracion_seg: number;
    modelo: string;
    processing_ms: number;
  }> {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(fileBuffer)], { type: mimeType || 'application/octet-stream' });
    formData.append('file', blob, filename);
    if (language) formData.append('language', language);
    if (diarizar) formData.append('diarizar', 'true');

    // 45 min de audio en CPU puede tardar varios minutos — no debe colgar para siempre.
    const res = await fetch(`${this.aiServiceUrl}/evidence/transcribe`, {
      method: 'POST',
      headers: { 'x-internal-key': this.internalKey },
      body: formData,
      signal: AbortSignal.timeout(600_000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Transcripción error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Evidencia de campo — procesamiento de video corto (EVD-15, Fase 4) ─────
  // UNA llamada a ai-service que decodifica el contenedor una sola vez: duración
  // real, si tiene pista de audio, transcripción (si aplica) y frames muestreados.
  // Shape de respuesta se deja en snake_case tal cual lo devuelve ai-service —
  // mismo criterio ya usado en transcribeAudio (§6.0.8 del diseño: la conversión
  // de convención vive donde cada dato se consume, no en este método puente).
  @Metered({ agent: 'EVIDENCIA', weight: (a) => mediaWeight((a[0] as Buffer).length, String(a[2] ?? ''), 'video') })
  async processVideo(
    fileBuffer: Buffer,
    filename: string,
    mimeType: string,
    language?: string,
  ): Promise<{
    duracion_seg: number;
    tiene_audio: boolean;
    transcript: {
      texto: string;
      segmentos: { inicio: number; fin: number; texto: string; hablante?: string | null; no_speech_prob?: number; avg_logprob?: number }[];
      idioma: string;
      duracion_seg: number;
      modelo: string;
      processing_ms: number;
    } | null;
    frames: { ts_seg: number; base64: string; mime_type: string }[];
    processing_ms: number;
  }> {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(fileBuffer)], { type: mimeType || 'video/mp4' });
    formData.append('file', blob, filename);
    if (language) formData.append('language', language);

    // Hasta 180s de video + transcripción en CPU puede tardar varios minutos —
    // mismo timeout generoso que transcribeAudio, no debe colgar para siempre.
    const res = await fetch(`${this.aiServiceUrl}/evidence/process-video`, {
      method: 'POST',
      headers: { 'x-internal-key': this.internalKey },
      body: formData,
      signal: AbortSignal.timeout(600_000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Procesamiento de video error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Evidencia de campo — PDF con OCR automático (Fase 2a Investigador Forense) ─
  // Mismo patrón que processVideo: una llamada a ai-service que aplica la
  // cascada de OCR ya construida (pdfplumber → Stirling → Gemini vision).
  @Metered({ agent: 'EVIDENCIA', weight: 1 })
  async processPdf(fileBuffer: Buffer, filename: string): Promise<{
    texto: string;
    paginas: number;
    ocr_aplicado: boolean;
    proveedor_ocr: string | null;
    calidad_baja: boolean;
    motivo_calidad_baja: string | null;
    processing_ms: number;
  }> {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(fileBuffer)], { type: 'application/pdf' });
    formData.append('file', blob, filename);

    // El OCR de respaldo (Stirling/Gemini vision) puede tardar — mismo criterio
    // de timeout generoso que transcribeAudio/processVideo.
    const res = await fetch(`${this.aiServiceUrl}/evidence/process-pdf`, {
      method: 'POST',
      headers: { 'x-internal-key': this.internalKey },
      body: formData,
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Procesamiento de PDF error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Evidencia de campo — extracción estructurada de hallazgos (EVD-05) ─────
  @Metered({ agent: 'EVIDENCIA', weight: 5 })
  async extractFieldEvidence(payload: {
    fuente_tipo: 'texto' | 'transcripcion_audio' | 'foto_anotada' | 'video_corto' | 'pdf_documento';
    contenido: string;
    segmentos?: { inicio: number; fin: number; texto: string; hablante?: string | null }[];
    contexto_expediente?: {
      audit_title?: string;
      audit_type?: string;
      papeles?: { code: string; title: string; sections: { key: string; label: string }[] }[];
      extractos?: { code: string; section_key?: string; resumen: string }[];
    };
    instrucciones_extra?: string;
    // foto_anotada (EVD-14): una imagen (la foto completa). video_corto (EVD-15):
    // hasta 15 frames muestreados con ts_seg — lista generalizada, antes era una
    // sola imagen (imagen_base64/imagen_mime_type).
    imagenes?: { base64: string; mime_type: string; ts_seg?: number }[];
    anotaciones?: {
      tipo: 'circulo' | 'flecha' | 'texto';
      x: number; y: number; x2?: number; y2?: number; radio?: number; nota?: string;
    }[];
  }): Promise<{
    resumen_ejecutivo: string;
    temas: string[];
    entidades_mencionadas: { nombre: string; tipo: string }[];
    entidades_estructuradas: { nombre: string; tipo: string; cita_textual: string }[];
    relaciones: {
      entidad_origen: string;
      entidad_destino: string;
      tipo: string;
      cita_textual: string;
      confianza: number;
    }[];
    hallazgos: {
      tipo: string;
      descripcion: string;
      cita_textual: string;
      fuente_ref: string | null;
      nivel_riesgo: string;
      justificacion: string | null;
      referencias_expediente: { code: string; section_key?: string; motivo: string }[];
    }[];
    modelo: string;
    input_tokens: number;
    output_tokens: number;
  }> {
    const res = await fetch(`${this.aiServiceUrl}/evidence/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Extracción error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Investigador Forense — SHERLOCK (Fase 2b, núcleo mínimo) ──────────────
  @Metered({ agent: 'SHERLOCK', weight: 10 })
  async runInvestigationAnalysis(payload: {
    audit_title: string;
    objetivo: string;
    nodes: {
      id: string; tipo: string; nombre: string; mention_count: number;
      mentions: { cita_textual: string; validada_cita: boolean; evidence_kind: string; confirmado_por_auditor: boolean }[];
    }[];
    edges: {
      id: string; source_id: string; target_id: string; tipo: string;
      cita_textual: string; validada_cita: boolean; confianza: number; confirmado_por_auditor: boolean;
    }[];
    contexto_auditor_texto?: string;
    grafo_truncado: boolean;
    total_entidades_totales: number;
    caats_results?: {
      engine: string; source: 'manual' | 'auto'; ran_at?: string | null;
      risk_score?: number | null; top_findings: string[];
    }[];
    paper_search_hits?: { paper_code?: string | null; paper_title: string; section_label: string; extracto: string }[];
  }): Promise<{
    conclusion_general: string;
    hallazgos_objetivo: { tema: string; resumen: string; hallazgos: InvestigacionHallazgo[] }[];
    otras_banderas: { tema: string; resumen: string; hallazgos: InvestigacionHallazgo[] }[];
    verificacion_contexto: {
      claim_texto: string;
      veredicto: 'confirmada' | 'contradicha' | 'sin_evidencia_suficiente';
      justificacion: string;
      citas_relevantes: string[];
      entidad_ids: string[];
    }[];
    claims_extraidos: string[];
    modelo: string;
    input_tokens: number;
    output_tokens: number;
  }> {
    // Dos llamadas LLM encadenadas cuando hay contexto del auditor (extracción
    // ciega de afirmaciones + análisis) — timeout más holgado que extract (120s).
    const res = await fetch(`${this.aiServiceUrl}/investigation/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Investigación forense error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // Fase 2c — clasifica una hoja de cálculo subida en el Investigador en 1 de
  // los 15 motores CAATs auto-ejecutables (o "ninguno"). Llamada corta, un
  // solo round-trip LLM — no confundir con runInvestigationAnalysis.
  @Metered({ agent: 'HERMES', weight: 1 })
  async classifySpreadsheet(payload: {
    descripcion: string;
    columns: { name: string; sample_values: string[] }[];
    row_count: number;
  }): Promise<{ engine: string; confianza: number; justificacion: string }> {
    const res = await fetch(`${this.aiServiceUrl}/investigation/classify-spreadsheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`Clasificación de hoja de cálculo error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── RAG — Bases disponibles ─────────────────────────────────────────────────
  async listRagBases(): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/rag/bases`, { headers: { 'x-internal-key': this.internalKey } });
    if (!res.ok) throw new HttpException('RAG bases error', HttpStatus.BAD_GATEWAY);
    return res.json();
  }

  // ─── RAG — Listar documentos ─────────────────────────────────────────────────
  async listRagDocuments(orgId?: string, ragBase?: string): Promise<unknown> {
    const params = new URLSearchParams();
    if (orgId) params.set('org_id', orgId);
    if (ragBase) params.set('rag_base', ragBase);
    const qs = params.toString();
    const res = await fetch(`${this.aiServiceUrl}/rag/documents${qs ? `?${qs}` : ''}`, { headers: { 'x-internal-key': this.internalKey } });
    if (!res.ok) throw new HttpException('RAG list error', HttpStatus.BAD_GATEWAY);
    return res.json();
  }

  // ─── RAG — Un documento (polling de estado tras ingesta en segundo plano) ───
  async getRagDocument(docId: string): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/rag/documents/${encodeURIComponent(docId)}`, { headers: { 'x-internal-key': this.internalKey } });
    if (!res.ok) {
      if (res.status === 404) throw new HttpException('Documento no encontrado', HttpStatus.NOT_FOUND);
      throw new HttpException('RAG get error', HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── RAG — Activar/desactivar documento sin borrarlo ─────────────────────────
  async toggleRagDocument(docId: string): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/rag/documents/${encodeURIComponent(docId)}/toggle`, {
      method: 'PATCH',
      headers: { 'x-internal-key': this.internalKey },
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`RAG toggle error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── RAG — Ingerir desde una URL (alternativa liviana a subir archivo) ──────
  async ingestRagUrl(
    url: string,
    docTitle: string,
    ragBase: string,
    orgId?: string,
    subcategory?: string,
  ): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/rag/ingest/url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': this.internalKey },
      body: JSON.stringify({ url, doc_title: docTitle, rag_base: ragBase, org_id: orgId, subcategory }),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`RAG ingest URL error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── RAG — Qué Especialistas IA usan la base de conocimiento ────────────────
  async listAgentsWithRag(): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/rag/agents-with-rag`, { headers: { 'x-internal-key': this.internalKey } });
    if (!res.ok) throw new HttpException('RAG agents error', HttpStatus.BAD_GATEWAY);
    return res.json();
  }

  // ─── RAG — Eliminar documento ────────────────────────────────────────────────
  async deleteRagDocument(docId: string): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/rag/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
      headers: { 'x-internal-key': this.internalKey },
    });
    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`RAG delete error: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json();
  }

  // ─── Análisis CAATs ───────────────────────────────────────────────────────────
  async runCaats(
    analysisType:
      | 'gl' | 'ap' | 'payroll' | 'benford' | 'anomaly' | 'sod' | 'vendor_master' | 'related_parties' | 'expenses'
      | 'revenue_cutoff' | 'bid_rigging' | 'ar_aging' | 'fixed_assets' | 'structuring' | 'missing_trader' | 'tax_haven'
      | 'dte_validation' | 'dte_mh' | 'sanctions_screening',
    payload: unknown,
  ): Promise<unknown> {
    if (!CAATS_TYPES.has(analysisType)) throw new BadRequestException('Tipo de análisis no válido');
    return this.postAnalytics(
      analysisType,
      { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
      'Intente de nuevo en unos minutos o con un archivo más pequeño.',
    );
  }

  /** El mismo análisis con el archivo completo: el navegador solo recibe las primeras filas de un archivo grande. No se guarda el archivo. */
  async runCaatsFile(
    analysisType: string,
    file: Express.Multer.File,
    referenceFile: Express.Multer.File | undefined,
    params: string,
  ): Promise<unknown> {
    if (!CAATS_FILE_TYPES.has(analysisType)) throw new BadRequestException('Este análisis no admite el archivo completo');
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(file.buffer)]), file.originalname);
    if (referenceFile) body.append('reference_file', new Blob([new Uint8Array(referenceFile.buffer)]), referenceFile.originalname);
    body.append('params', params);
    return this.postAnalytics(
      `${analysisType}/archivo`,
      { body },
      'Guarde el archivo como CSV, que se lee mucho más rápido que Excel, o divídalo por período.',
    );
  }

  private async postAnalytics(path: string, init: { headers?: Record<string, string>; body: string | FormData }, onTimeout: string): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.aiServiceUrl}/analytics/${path}`, {
        method: 'POST',
        headers: { ...init.headers, 'x-internal-key': this.internalKey },
        body: init.body,
        signal: AbortSignal.timeout(110_000), // antes de que nginx corte a los 120 s
      });
    } catch (err) {
      if ((err as Error).name !== 'TimeoutError') throw err;
      throw new HttpException(`El análisis tardó demasiado y se canceló la espera. ${onTimeout}`, HttpStatus.GATEWAY_TIMEOUT);
    }

    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(
        `CAATs analysis failed: ${err}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
    return res.json() as Promise<unknown>;
  }

  /** Lee un CSV/Excel subido — devuelve columnas + filas SIN normalizar, para
   *  que el usuario mapee sus propias columnas a lo que cada análisis CAATs
   *  espera (ver runCaats/field_mapping) en vez de exigir una plantilla fija. */
  async parseFile(fileBuffer: Buffer, filename: string, headerRow?: number): Promise<unknown> {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(fileBuffer)]);
    formData.append('file', blob, filename);
    if (headerRow !== undefined && !Number.isNaN(headerRow)) {
      formData.append('header_row', String(headerRow));
    }

    const res = await fetch(`${this.aiServiceUrl}/connectors/parse`, {
      method: 'POST',
      headers: { 'x-internal-key': this.internalKey },
      body: formData,
    });

    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(`No se pudo leer el archivo: ${err}`, HttpStatus.BAD_GATEWAY);
    }
    return res.json() as Promise<unknown>;
  }

  // ─── PI.7a — Muestreo estadístico NIA 530 ────────────────────────────────────
  async calculateSampling(
    method: 'mus' | 'attribute',
    payload: unknown,
  ): Promise<unknown> {
    if (!SAMPLING_METHODS.has(method)) throw new BadRequestException('Método de muestreo no válido');

    const res = await fetch(`${this.aiServiceUrl}/sampling/calculate/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(
        `Sampling calculation failed: ${err}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
    return res.json() as Promise<unknown>;
  }

  async selectSample(payload: unknown): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/sampling/select`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new HttpException(
        `Sample selection failed: ${err}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
    return res.json() as Promise<unknown>;
  }

  // ─── ATLAS — Análisis Multi-Año ───────────────────────────────────────────────
  @Metered({ agent: 'ATLAS', weight: 5 })
  async multiYearAnalysis(payload: {
    audits: Array<{
      id: string;
      title: string;
      type: string;
      subtype?: string;
      startDate?: string;
      endDate?: string;
      status: string;
      riskLevel?: string;
      entityName?: string;
      scope?: string;
      findings: Array<{
        id: string;
        title: string;
        severity: string;
        status: string;
        condition?: string;
        criteria?: string;
        cause?: string;
        effect?: string;
        risk?: string;
        recommendation?: string;
      }>;
    }>;
    organizationName?: string;
    auditEntityName?: string;
  }): Promise<unknown> {
    const res = await fetch(`${this.aiServiceUrl}/agents/multi-year-analysis`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-key': this.internalKey,
      },
      body: JSON.stringify({
        audits: payload.audits,
        organization_name: payload.organizationName,
        audit_entity_name: payload.auditEntityName,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      this.logger.error(`ATLAS multi-year error ${res.status}: ${err}`);
      throw new HttpException(
        `Error en análisis multi-año: ${res.status}`,
        HttpStatus.BAD_GATEWAY,
      );
    }
    return res.json() as Promise<unknown>;
  }
}
