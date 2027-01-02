/**
 * Identificadores estables de las plantillas de sistema que el código referencia (`AuditTemplate.code`, único por organización).
 * Revisión de Cartera (2026-10-25): el código existía en el esquema pero ninguna siembra lo escribía, así que en una organización
 * sin ese dato puesto a mano «Aprobar encargo» fallaba con 404.
 */
export const EXTERNAL_FINANCIAL_TEMPLATE_CODE = 'AUDIT_EXTERNAL_FINANCIAL_V1';
export const EXTERNAL_FINANCIAL_TEMPLATE_NAME = 'Auditoría Financiera Externa v1.0';

/**
 * Plantilla de Auditoría AML/PLD. Se llamaba «Auditoría AML/Prevención LD (LCDA/NRP-36)»: la LCDA (1998) fue derogada por la Ley Especial PLD/FT/FP
 * (Decreto Legislativo 426/2025), así que el nombre visible se cambió (2026-12-02). Como `reseedSystemTemplates` emparejaba por nombre exacto,
 * renombrar a secas habría creado una plantilla duplicada en cada organización y dejado la vieja huérfana: por eso ahora la plantilla lleva un `code`
 * estable y el reseed la reconoce también por el nombre anterior (alias). Los alias NO se borran mientras haya una organización que aún los tenga.
 */
export const AML_PLD_TEMPLATE_CODE = 'AUDIT_AML_PLD_V1';
export const AML_PLD_TEMPLATE_NAME = 'Auditoría AML/Prevención de LD/FT/FP';
export const AML_PLD_LEGACY_TEMPLATE_NAMES: readonly string[] = ['Auditoría AML/Prevención LD (LCDA/NRP-36)'];

export const BCP_CONTINUITY_TEMPLATE_CODE = 'AUDIT_BCP_CONTINUITY_V1';
export const IT_SYSTEMS_TEMPLATE_CODE = 'AUDIT_IT_SYSTEMS_V1';

/** Plantillas de sistema que ya no se ofrecen para encargos nuevos. Su fila se conserva: los encargos que la usan siguen igual. */
export const RETIRED_TEMPLATE_NAMES: readonly string[] = ['Auditoría Externa (NIA/ISA)'];
