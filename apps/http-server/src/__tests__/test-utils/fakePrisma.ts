export type Row = Record<string, unknown>;
export type Where = Record<string, unknown>;

type OrderBy = Record<string, 'asc' | 'desc'>;
type SelectMap = Record<string, unknown>;

export interface FindArgs {
  where?: Where;
  orderBy?: OrderBy | OrderBy[];
  skip?: number;
  take?: number;
  select?: SelectMap;
  include?: SelectMap;
}

export interface CountArgs {
  where?: Where;
}

export interface CreateArgs {
  data: Row;
  select?: SelectMap;
}

export interface UpdateArgs {
  where: Where;
  data: Row;
  select?: SelectMap;
}

export interface UpdateManyArgs {
  where?: Where;
  data: Row;
}

export interface UpdateManyAndReturnArgs extends UpdateManyArgs {
  select?: SelectMap;
}

export interface DeleteArgs {
  where: Where;
}

export interface DeleteManyArgs {
  where?: Where;
}

export interface FakeModel {
  findFirst(args?: FindArgs): Promise<Row | null>;
  findUnique(args?: FindArgs): Promise<Row | null>;
  findMany(args?: FindArgs): Promise<Row[]>;
  count(args?: CountArgs): Promise<number>;
  create(args: CreateArgs): Promise<Row>;
  update(args: UpdateArgs): Promise<Row>;
  updateMany(args: UpdateManyArgs): Promise<{ count: number }>;
  updateManyAndReturn(args: UpdateManyAndReturnArgs): Promise<Row[]>;
  delete(args: DeleteArgs): Promise<Row>;
  deleteMany(args?: DeleteManyArgs): Promise<{ count: number }>;
}

export type FakeModelName =
  | 'file'
  | 'folder'
  | 'sharedFile'
  | 'user'
  | 'emailVerificationToken'
  | 'passwordResetToken'
  | 'canvasRoom'
  | 'canvasRoomMember'
  | 'shareLink'
  | 'image';

export interface FakeDb {
  db: Record<FakeModelName, FakeModel> & {
    $transaction: (ops: Array<Promise<unknown>>) => Promise<unknown[]>;
    $queryRaw: () => Promise<Array<Record<string, unknown>>>;
  };
  reset(): void;
  rows(table: string): Row[];
  seed(table: string, row: Row): Row;
  tokenVersionOf(userId: string): number | null;
}

const EPOCH = '2026-01-01T00:00:00.000Z';

const COLUMN_DEFAULTS: Record<string, Row> = {
  user: { emailVerified: false, tokenVersion: 0, password: null },
  canvasRoomMember: { role: 'EDITOR' },
  shareLink: { permission: 'VIEW' },
  file: { content: '[]', sharePermission: 'view', shareToken: null },
  canvasRoom: { content: '[]', isPublic: false },
};

function unsupported(detail: string): never {
  throw new Error(`fakePrisma: unsupported query shape — ${detail}`);
}

function normalise(value: unknown): unknown {
  return value === undefined ? null : value;
}

function equals(left: unknown, right: unknown): boolean {
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
  return normalise(left) === normalise(right);
}

function compare(left: unknown, right: unknown): number {
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
  if (typeof left === 'string' && typeof right === 'string') {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return unsupported(`cannot order-compare ${typeof left} against ${typeof right}`);
}

function contains(actual: unknown, needle: unknown, caseInsensitive: boolean): boolean {
  const raw = normalise(actual);
  const fold = (value: string): string => (caseInsensitive ? value.toLowerCase() : value);
  const haystack = raw === null ? '' : fold(String(raw));
  return haystack.includes(fold(String(needle)));
}

function matchesOperators(actual: unknown, operators: Record<string, unknown>): boolean {
  const caseInsensitive = operators.mode === 'insensitive';
  const clauses = Object.entries(operators).filter(([operator]) => operator !== 'mode');
  return clauses.every(([operator, operand]) => {
    switch (operator) {
      case 'in':
        if (!Array.isArray(operand)) unsupported(`'in' needs an array, got ${typeof operand}`);
        return operand.some(candidate => equals(actual, candidate));
      case 'notIn':
        if (!Array.isArray(operand)) unsupported(`'notIn' needs an array, got ${typeof operand}`);
        return !operand.some(candidate => equals(actual, candidate));
      case 'lt':
        return compare(actual, operand) < 0;
      case 'lte':
        return compare(actual, operand) <= 0;
      case 'gt':
        return compare(actual, operand) > 0;
      case 'gte':
        return compare(actual, operand) >= 0;
      case 'contains':
        return contains(actual, operand, caseInsensitive);
      default:
        return unsupported(`operator '${operator}' is not implemented`);
    }
  });
}

const OPERATORS = new Set(['in', 'notIn', 'lt', 'lte', 'gt', 'gte', 'contains', 'mode']);

function isCompoundWhere(field: string, condition: unknown): boolean {
  return (
    field.includes('_') &&
    condition !== null &&
    typeof condition === 'object' &&
    !Array.isArray(condition)
  );
}

const RELATION_TABLE: Record<string, string> = {
  room: 'canvasRoom',
  canvasRooms: 'canvasRoom',
  members: 'canvasRoomMember',
  owner: 'user',
  user: 'user',
  team: 'team',
  folder: 'folder',
  file: 'file',
};

const HAS_MANY_RELATIONS: Record<string, { table: string; foreignKey: string }> = {
  members: { table: 'canvasRoomMember', foreignKey: 'roomId' },
  shareLinks: { table: 'shareLink', foreignKey: 'roomId' },
};

function manyTableOf(field: string): string {
  const relation = HAS_MANY_RELATIONS[field];
  if (!relation) unsupported(`'${field}' is not a has-many relation`);
  return relation.table;
}

function matchesCondition(actual: unknown, condition: unknown): boolean {
  if (condition === undefined) return true;
  if (condition === null) return normalise(actual) === null;
  if (condition instanceof Date || typeof condition !== 'object') return equals(actual, condition);
  if (Array.isArray(condition)) unsupported('array shorthand filters are not implemented');
  const entries = Object.entries(condition as Record<string, unknown>);
  if (entries.length > 0 && !entries.some(([key]) => OPERATORS.has(key))) {
    return unsupported(`field filter with unknown keys: ${entries.map(([key]) => key).join(', ')}`);
  }
  return matchesOperators(actual, condition as Record<string, unknown>);
}

export interface MatchContext {
  rowsOf(field: string, row: Row): Row[] | null;
  rowOf(field: string, row: Row): Row | null | undefined;
}

const RELATION_QUANTIFIERS = new Set(['some', 'none', 'every']);

function matchesRelationFilter(
  list: Row[],
  quantifiers: Record<string, unknown>,
  ctx: MatchContext
): boolean {
  return Object.entries(quantifiers).every(([quantifier, filter]) => {
    const where = (filter ?? {}) as Where;
    switch (quantifier) {
      case 'some':
        return list.some(related => matches(related, where, ctx));
      case 'none':
        return !list.some(related => matches(related, where, ctx));
      case 'every':
        return list.every(related => matches(related, where, ctx));
      default:
        return unsupported(`relation quantifier '${quantifier}' is not implemented`);
    }
  });
}

function matches(row: Row, where: Where | undefined, ctx: MatchContext): boolean {
  if (!where) return true;
  return Object.entries(where).every(([field, condition]) => {
    if (field === 'AND') {
      const branches = condition as Where[];
      return branches.every(branch => matches(row, branch, ctx));
    }
    if (field === 'OR') {
      const branches = condition as Where[];
      return branches.some(branch => matches(row, branch, ctx));
    }
    if (isCompoundWhere(field, condition)) {
      return matches(row, condition as Where, ctx);
    }
    const related =
      condition !== null && typeof condition === 'object' && !Array.isArray(condition)
        ? ctx.rowsOf(field, row)
        : null;
    if (related) {
      const quantifiers = condition as Record<string, unknown>;
      const keys = Object.keys(quantifiers);
      if (keys.length > 0 && !keys.some(key => RELATION_QUANTIFIERS.has(key))) {
        return unsupported(
          `filter on has-many relation '${field}' uses unknown keys: ${keys.join(', ')}`
        );
      }
      return matchesRelationFilter(related, quantifiers, ctx);
    }
    if (condition !== null && typeof condition === 'object' && !Array.isArray(condition)) {
      const single = ctx.rowOf(field, row);
      if (single !== undefined) return single !== null && matches(single, condition as Where, ctx);
    }
    return matchesCondition(row[field], condition);
  });
}

function sortRows(rows: Row[], orderBy: OrderBy | OrderBy[] | undefined): Row[] {
  if (!orderBy) return rows;
  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...rows].sort((left, right) => {
    for (const clause of clauses) {
      for (const [column, direction] of Object.entries(clause)) {
        const delta = compare(left[column], right[column]);
        if (delta !== 0) return direction === 'desc' ? -delta : delta;
      }
    }
    return 0;
  });
}

function stripUndefined(data: Row): Row {
  const result: Row = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

const UPDATE_OPERATORS = {
  increment: (current: number, operand: number): number => current + operand,
  decrement: (current: number, operand: number): number => current - operand,
  multiply: (current: number, operand: number): number => current * operand,
  divide: (current: number, operand: number): number =>
    operand === 0 ? current : current / operand,
} as const;

type UpdateOperator = keyof typeof UPDATE_OPERATORS;

function isUpdateOperatorSpec(value: unknown): value is Record<UpdateOperator, number> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value as Row).length > 0 &&
    Object.keys(value as Row).every(key => key in UPDATE_OPERATORS)
  );
}

function applyOperators(data: Row, target: Row): Row {
  const resolved: Row = {};
  for (const [key, value] of Object.entries(data)) {
    if (!isUpdateOperatorSpec(value)) {
      resolved[key] = value;
      continue;
    }
    const [operator, operand] = Object.entries(value)[0] as [UpdateOperator, number];
    const current = normalise(target[key]) as number | null;
    if (typeof current !== 'number') {
      throw new Error(
        `fakePrisma: cannot apply { ${operator}: ${operand} } to ${key}, which holds ${typeof current}`
      );
    }
    resolved[key] = UPDATE_OPERATORS[operator](current, operand);
  }
  return resolved;
}

function createFakeDb(): FakeDb {
  const tables: Record<string, Row[]> = {};
  const counters: Record<string, number> = {};
  const now = (): Date => new Date(EPOCH);

  const rows = (table: string): Row[] => {
    const existing = tables[table];
    if (existing) return existing;
    const created: Row[] = [];
    tables[table] = created;
    return created;
  };

  const nextId = (table: string): string => {
    counters[table] = (counters[table] ?? 0) + 1;
    return `${table}-${counters[table]}`;
  };

  const relatedRowsFor = (field: string, row: Row): Row[] | null => {
    const many = HAS_MANY_RELATIONS[field];
    if (!many) return null;
    return rows(many.table).filter(candidate => candidate[many.foreignKey] === row.id);
  };

  const relatedRowFor = (field: string, row: Row): Row | null | undefined => {
    const table = RELATION_TABLE[field];
    if (!table || !Object.hasOwn(row, `${field}Id`)) return undefined;
    return rows(table).find(candidate => candidate.id === row[`${field}Id`]) ?? null;
  };

  function resolveRelation(sourceTable: string, row: Row, field: string, spec: SelectMap): unknown {
    if (field === '_count') {
      const wanted = Object.keys((spec.select as SelectMap | undefined) ?? {});
      const counts: Record<string, number> = {};
      for (const relation of wanted) {
        if (relation !== 'files') unsupported(`_count.${relation} on ${sourceTable}`);
        counts[relation] = rows('file').filter(file => file.folderId === row.id).length;
      }
      return counts;
    }
    const related = relatedRowsFor(field, row);
    if (related) {
      const selector = (spec as SelectMap).select;
      if (selector === undefined || typeof selector !== 'object') {
        unsupported(`has-many relation '${field}' needs an explicit select`);
      }
      return related.map(candidate =>
        project(manyTableOf(field), candidate, selector as SelectMap)
      );
    }
    const relatedTable = RELATION_TABLE[field];
    if (!relatedTable) {
      unsupported(`relation '${field}' on ${sourceTable} is not modelled by this fake`);
    }
    const foreignValue = row[`${field}Id`];
    if (foreignValue === null || foreignValue === undefined) return null;
    const single = rows(relatedTable).find(candidate => candidate.id === foreignValue);
    if (!single) return null;
    return project(relatedTable, single, spec.select as SelectMap | undefined);
  }

  function project(table: string, row: Row, select?: SelectMap, include?: SelectMap): Row {
    const readField = (field: string, spec: unknown, into: Row): void => {
      if (spec === false || spec === undefined) return;
      if (spec === true || typeof spec !== 'object') {
        into[field] = row[field];
        return;
      }
      into[field] = resolveRelation(table, row, field, spec as SelectMap);
    };

    if (select) {
      const picked: Row = {};
      for (const [field, spec] of Object.entries(select)) readField(field, spec, picked);
      return picked;
    }

    const projected: Row = { ...row };
    if (include) {
      for (const [field, spec] of Object.entries(include)) readField(field, spec, projected);
    }
    return projected;
  }

  const ctx: MatchContext = { rowsOf: relatedRowsFor, rowOf: relatedRowFor };

  function buildModel(table: string): FakeModel {
    return {
      async findFirst(args: FindArgs = {}) {
        const found = rows(table).find(row => matches(row, args.where, ctx));
        return found ? project(table, found, args.select, args.include) : null;
      },

      async findUnique(args: FindArgs = {}) {
        const found = rows(table).filter(row => matches(row, args.where, ctx));
        if (found.length > 1) unsupported(`findUnique matched ${found.length} rows in ${table}`);
        const only = found[0];
        return only ? project(table, only, args.select, args.include) : null;
      },

      async findMany(args: FindArgs = {}) {
        const matched = sortRows(
          rows(table).filter(row => matches(row, args.where, ctx)),
          args.orderBy
        );
        const start = args.skip ?? 0;
        const page =
          args.take === undefined ? matched.slice(start) : matched.slice(start, start + args.take);
        return page.map(row => project(table, row, args.select, args.include));
      },

      async count(args: CountArgs = {}) {
        return rows(table).filter(row => matches(row, args.where, ctx)).length;
      },

      async create(args: CreateArgs) {
        const created: Row = {
          id: nextId(table),
          createdAt: now(),
          updatedAt: now(),
          ...(COLUMN_DEFAULTS[table] ?? {}),
          ...args.data,
        };
        rows(table).push(created);
        return project(table, created, args.select);
      },

      async update(args: UpdateArgs) {
        const target = rows(table).find(row => matches(row, args.where, ctx));
        if (!target) throw new Error(`fakePrisma: update matched no row in ${table} (P2025 shape)`);
        Object.assign(target, applyOperators(stripUndefined(args.data), target), {
          updatedAt: now(),
        });
        return project(table, target, args.select);
      },

      async updateMany(args: UpdateManyArgs) {
        const patch = stripUndefined(args.data);
        let count = 0;
        for (const row of rows(table)) {
          if (!matches(row, args.where, ctx)) continue;
          Object.assign(row, patch);
          count += 1;
        }
        return { count };
      },

      async updateManyAndReturn(args: UpdateManyAndReturnArgs) {
        const patch = stripUndefined(args.data);
        const updated: Row[] = [];
        for (const row of rows(table)) {
          if (!matches(row, args.where, ctx)) continue;
          Object.assign(row, patch);
          updated.push(project(table, row, args.select));
        }
        return updated;
      },

      async delete(args: DeleteArgs) {
        const tableRows = rows(table);
        const index = tableRows.findIndex(row => matches(row, args.where, ctx));
        if (index === -1) {
          throw new Error(`fakePrisma: delete matched no row in ${table} (P2025 shape)`);
        }
        const removed = tableRows.splice(index, 1);
        return removed[0] as Row;
      },

      async deleteMany(args: DeleteManyArgs = {}) {
        const tableRows = rows(table);
        const kept = tableRows.filter(row => !matches(row, args.where, ctx));
        const count = tableRows.length - kept.length;
        tables[table] = kept;
        return { count };
      },
    };
  }

  const db = {
    file: buildModel('file'),
    folder: buildModel('folder'),
    sharedFile: buildModel('sharedFile'),
    user: buildModel('user'),
    emailVerificationToken: buildModel('emailVerificationToken'),
    passwordResetToken: buildModel('passwordResetToken'),
    canvasRoom: buildModel('canvasRoom'),
    canvasRoomMember: buildModel('canvasRoomMember'),
    shareLink: buildModel('shareLink'),
    image: buildModel('image'),
    $transaction: async (ops: Array<Promise<unknown>>): Promise<unknown[]> => Promise.all(ops),
    $queryRaw: async (): Promise<Array<Record<string, unknown>>> => [{ ok: 1 }],
  };

  const seed = (table: string, row: Row): Row => {
    const tableRows = rows(table);
    const index = tableRows.findIndex(candidate => candidate.id === row.id);
    const merged = { createdAt: now(), updatedAt: now(), ...row };
    if (index >= 0) tableRows[index] = { ...tableRows[index], ...merged };
    else tableRows.push(merged);
    return merged;
  };

  const reset = (): void => {
    for (const key of Object.keys(tables)) delete tables[key];
    for (const key of Object.keys(counters)) delete counters[key];
  };

  const tokenVersionOf = (userId: string): number | null => {
    const row = rows('user').find(candidate => candidate.id === userId);
    if (!row) return null;
    return typeof row.tokenVersion === 'number' ? row.tokenVersion : null;
  };

  return { db, reset, rows, seed, tokenVersionOf };
}

let singleton: FakeDb | null = null;

export function fakeDb(): FakeDb {
  singleton ??= createFakeDb();
  return singleton;
}

export function resetFakeDb(): void {
  fakeDb().reset();
}
