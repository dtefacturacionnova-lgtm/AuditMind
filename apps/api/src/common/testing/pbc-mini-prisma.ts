/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Prisma mínimo EN MEMORIA para probar los conteos de PBC de los módulos de fuera del portal (panel, informes, encargos) sin base real.
 * Solo imita lo que esos servicios piden: `count`, `findMany` (where, orderBy, take, distinct, select), `findFirst` y `groupBy({ by: ['status'] })`
 * sobre `pbcRequest` (paquetes), `pbcItem` (ítems), `audit` y `auditTeam`, con los filtros que usan: igualdad, in/notIn/not, lt/lte/gt/gte, OR/AND,
 * relaciones a-uno (`package`, `audit`), a-muchos (`items: { some | none }`, `team: { some }`) y `_count` filtrado de `items`.
 */
type Row = Record<string, any>;

const toNum = (v: any) => (v instanceof Date ? v.getTime() : v);
const same = (a: any, b: any) => toNum(a ?? null) === toNum(b ?? null);

const TO_ONE: Record<string, Record<string, [table: string, fk: string]>> = {
  pbcItem: { package: ['pbcRequest', 'packageId'] },
  pbcRequest: { audit: ['audit', 'auditId'] },
};
const TO_MANY: Record<string, Record<string, [table: string, fk: string]>> = {
  pbcRequest: { items: ['pbcItem', 'packageId'] },
};

export class PbcMiniDb {
  tables: Record<string, Row[]> = { pbcRequest: [], pbcItem: [], audit: [], pbcPaperLink: [] };

  private match(table: string, row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, cond]) => {
      if (cond === undefined) return true;
      if (key === 'OR') return (cond as Row[]).some((w) => this.match(table, row, w));
      if (key === 'AND') return ([] as Row[]).concat(cond as any).every((w) => this.match(table, row, w));
      const one = TO_ONE[table]?.[key];
      if (one) {
        const target = this.tables[one[0]].find((r) => r.id === row[one[1]]);
        return !!target && this.match(one[0], target, cond as Row);
      }
      const many = TO_MANY[table]?.[key];
      if (many) {
        const children = this.tables[many[0]].filter((r) => r[many[1]] === row.id);
        const c = cond as Row;
        if ('none' in c) return !children.some((r) => this.match(many[0], r, c.none));
        if ('some' in c) return children.some((r) => this.match(many[0], r, c.some));
        throw new Error(`filtro a-muchos no soportado: ${table}.${key}`);
      }
      // Relación a-muchos guardada como arreglo en la fila (audit.team = [{ userId }]).
      if (Array.isArray(row[key]) && cond && typeof cond === 'object' && 'some' in (cond as Row)) {
        return row[key].some((it: Row) => Object.entries((cond as Row).some).every(([k, c]) => same(it[k], c)));
      }
      const v = row[key];
      if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
        const c = cond as Row;
        if ('in' in c && !c.in.some((x: any) => same(x, v))) return false;
        if ('notIn' in c && c.notIn.some((x: any) => same(x, v))) return false;
        if ('not' in c && same(v, c.not)) return false;
        if ('lt' in c && !(v != null && toNum(v) < toNum(c.lt))) return false;
        if ('lte' in c && !(v != null && toNum(v) <= toNum(c.lte))) return false;
        if ('gt' in c && !(v != null && toNum(v) > toNum(c.gt))) return false;
        if ('gte' in c && !(v != null && toNum(v) >= toNum(c.gte))) return false;
        return true;
      }
      return same(v, cond);
    });
  }

  private shape(table: string, row: Row, select?: Row): Row {
    if (!select) return { ...row };
    const out: Row = {};
    for (const [k, v] of Object.entries(select)) {
      if (!v) continue;
      if (k === '_count') {
        out._count = {};
        for (const [rel, spec] of Object.entries((v as Row).select as Row)) {
          const [childTable, fk] = TO_MANY[table][rel];
          const w = spec === true ? {} : (spec as Row).where;
          out._count[rel] = this.tables[childTable].filter((r) => r[fk] === row.id && this.match(childTable, r, w)).length;
        }
        continue;
      }
      const one = TO_ONE[table]?.[k];
      if (one && v !== true) {
        const target = this.tables[one[0]].find((r) => r.id === row[one[1]]);
        out[k] = target ? this.shape(one[0], target, (v as Row).select) : null;
        continue;
      }
      out[k] = row[k];
    }
    return out;
  }

  private order(rows: Row[], orderBy: any): Row[] {
    const specs: Row[] = ([] as Row[]).concat(orderBy ?? []);
    return [...rows].sort((a, b) => {
      for (const s of specs) {
        const [[field, dir]] = Object.entries(s);
        const d = toNum(a[field]) - toNum(b[field]);
        if (d !== 0) return dir === 'desc' ? -d : d;
      }
      return 0;
    });
  }

  private model(table: string) {
    return {
      count: async ({ where }: Row = {}) => this.tables[table].filter((r) => this.match(table, r, where)).length,
      findMany: async ({ where, orderBy, take, distinct, select }: Row = {}) => {
        let rows = this.order(this.tables[table].filter((r) => this.match(table, r, where)), orderBy);
        if (distinct) {
          const seen = new Set<string>();
          rows = rows.filter((r) => {
            const key = (distinct as string[]).map((f) => r[f]).join('|');
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        }
        if (take !== undefined) rows = rows.slice(0, take);
        return rows.map((r) => this.shape(table, r, select));
      },
      findFirst: async ({ where, select }: Row = {}) => {
        const r = this.tables[table].find((x) => this.match(table, x, where));
        return r ? this.shape(table, r, select) : null;
      },
      groupBy: async ({ by, where }: Row) => {
        const groups = new Map<string, number>();
        for (const r of this.tables[table].filter((x) => this.match(table, x, where))) {
          const key = (by as string[]).map((f) => r[f]).join('|');
          groups.set(key, (groups.get(key) ?? 0) + 1);
        }
        return [...groups.entries()].map(([key, id]) => ({ [(by as string[])[0]]: key, _count: { id } }));
      },
    };
  }

  get prisma(): any {
    return {
      pbcRequest: this.model('pbcRequest'),
      pbcItem: this.model('pbcItem'),
      audit: this.model('audit'),
    };
  }
}

// ─── Semillas ───────────────────────────────────────────────────────────────────
let seq = 0;
export const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export function seedAudit(db: PbcMiniDb, over: Row = {}): Row {
  const row = { id: `aud${++seq}`, organizationId: 'org1', title: 'Auditoría', isInvestigationMode: false, team: [], ...over };
  db.tables.audit.push(row);
  return row;
}

/** Paquete. `formatVersion: 1` por defecto (creado por F2); pasar 0 para uno anterior a F2. */
export function seedPackage(db: PbcMiniDb, auditId: string, over: Row = {}): Row {
  const row = {
    id: `pkg${++seq}`, auditId, organizationId: 'org1', title: 'Solicitud', description: 'd', requestedToName: 'Cliente',
    requestedToEmail: 'c@t.test', status: 'PENDING', dueDate: day('2030-01-01'), submittedAt: null, formatVersion: 1, ...over,
  };
  db.tables.pbcRequest.push(row);
  return row;
}

export function seedItem(db: PbcMiniDb, packageId: string, over: Row = {}): Row {
  const row = { id: `itm${++seq}`, packageId, position: 0, title: 'Ítem', status: 'PENDING', dueDate: day('2030-01-01'), ...over };
  db.tables.pbcItem.push(row);
  return row;
}
