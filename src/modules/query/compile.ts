import type { RowRule } from "@/modules/model/row-rules";
import { findBase, findColumn, findTable, reachableFrom, type Model, type ModelColumn, type Relationship } from "@/modules/model/types";
import type { Dimension, Filter, Grain, QuerySpec, Value } from "@/modules/reports/definition";

import {
  aggregates, baseTable, isAdditive, ReportError, resolveFormula,
  type Aggregate, type Expression, type RowExpression,
} from "./formula";

export type CompiledQuery = {
  text: string;
  params: string[];
  /** For each value, whether its parts add up to the whole. */
  additive: boolean[];
  /** Filters that can't apply to some of the values, because their tables aren't linked. */
  skippedFilters: string[];
  /** To run first, in the same snapshot. A row that comes back means totals would count twice, for the reason in `problem`. */
  checks: { text: string; problem: string }[];
};

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

const GRAIN_SQL: Record<Grain, (column: string) => string> = {
  year: (c) => `to_char(date_trunc('year', ${c}), 'YYYY-MM-DD')`,
  quarter: (c) => `to_char(date_trunc('quarter', ${c}), 'YYYY-MM-DD')`,
  month: (c) => `to_char(date_trunc('month', ${c}), 'YYYY-MM-DD')`,
  week: (c) => `to_char(date_trunc('week', ${c}), 'YYYY-MM-DD')`,
  day: (c) => `to_char(${c}, 'YYYY-MM-DD')`,
  weekday: (c) => `extract(isodow from ${c})::int::text`,
  month_name: (c) => `extract(month from ${c})::int::text`,
};

function columnOf(model: Model, field: Dimension): ModelColumn {
  const column = findColumn(model, field.table, field.column);
  if (!column) throw new ReportError(`The field ${field.table}.${field.column} is no longer in the database.`);
  return column;
}

function fieldName(model: Model, field: Dimension) {
  return `${findTable(model, field.table)?.label ?? field.table}: ${columnOf(model, field).label}`;
}

function tableSql(model: Model, key: string) {
  const table = findTable(model, key);
  if (!table) throw new ReportError(`The table ${key} is no longer in the database.`);
  return `${quote(table.schema)}.${quote(table.name)}`;
}

const joinedOn = (edge: Relationship, from: string, to: string) =>
  edge.columns.map(([ours, theirs]) => `${to}.${quote(theirs)} = ${from}.${quote(ours)}`).join(" and ");

/** Finds a value that occurs more than once on the "one" side of a link. Blanks never match, so they may repeat. */
export function repeatedSql(model: Model, { to, columns }: Relationship) {
  const names = columns.map(([, name]) => quote(name));
  const filled = names.map((name) => `${name} is not null`).join(" and ");
  return `select 1 from ${tableSql(model, to)} where ${filled} group by ${names.join(", ")} having count(*) > 1 limit 1`;
}

/** Counts the rows on the "many" side of a link, and those that find their match. */
export const matchesSql = (model: Model, edge: Relationship) =>
  `select count(*)::float8 as total, count(t1.${quote(edge.columns[0]![1])})::float8 as matched
from ${tableSql(model, edge.from)} t0 left join ${tableSql(model, edge.to)} t1 on ${joinedOn(edge, "t0", "t1")}`;

function repeatedProblem(model: Model, { from, to, columns }: Relationship) {
  const label = (table: string) => findTable(model, table)?.label ?? table;
  const names = columns.map(([, name]) => findColumn(model, to, name)?.label ?? name).join(" and ");
  return `${label(from)} can't be combined with ${label(to)} right now: several rows of ${label(to)} have the same ${names}, so totals would count twice. An administrator can correct the data or the link between these tables.`;
}

/** Doesn't name the rule's field, because viewers see this too. */
const closedProblem = (model: Model, table: string) =>
  `Your account may only see part of this data, and ${findTable(model, table)?.label ?? table} can't be limited to that part. An administrator can open it to you.`;

/** Every dimension is sent as text, so the browser can send the same text back as an exact filter. */
function dimensionSql(model: Model, field: Dimension, alias: string) {
  const source = `${alias}.${quote(field.column)}`;
  return columnOf(model, field).type === "date" ? GRAIN_SQL[field.grain ?? "day"](source) : `${source}::text`;
}

export function valueExpression(model: Model, spec: Pick<QuerySpec, "measures">, value: Value): Expression {
  if (value.type === "measure") {
    const measure = spec.measures.find((item) => item.id === value.id);
    if (!measure) throw new ReportError("A measure this visual uses was deleted.");
    return resolveFormula(model, spec.measures, `[${measure.name}]`);
  }
  const counts = value.agg === "count" || value.agg === "count_distinct";
  if (value.column === "*") {
    if (value.agg !== "count" || !findTable(model, value.table)) throw new ReportError("Rows can only be counted.");
  } else if (columnOf(model, value).type !== "number" && !counts) {
    throw new ReportError(`${fieldName(model, value)} isn't a number, so it can only be counted.`);
  }
  return { kind: "aggregate", fn: value.agg, argument: { kind: "column", table: value.table, column: value.column } };
}

/**
 * Turns a visual's fields into one SQL query.
 *
 * Each aggregation runs over its own table and only joins towards the "one" side of a link, so
 * no row is counted twice. Values from different tables are totalled apart, then lined up by dimension.
 *
 * `rules` limit the person who asks. Unlike a filter, a rule is never skipped: a table it can't limit is
 * refused, unless an administrator opened it.
 */
export function compile(model: Model, spec: QuerySpec, rules: RowRule[]): CompiledQuery {
  if (!spec.dimensions.length && !spec.values.length) throw new ReportError("Add a field to see data.");
  const params: string[] = [];
  const bind = (value: string, type: string) => `$${params.push(value)}::${type}`;
  const skipped = new Set<string>();
  const checks = new Map<string, CompiledQuery["checks"][number]>();

  const expressions = spec.values.map((value) => valueExpression(model, spec, value));

  // Equal aggregations are worked out once. Each has a column v0, v1, ... and a base table.
  const leaves = new Map<string, { name: string; base: string; aggregate: Aggregate }>();
  for (const aggregate of expressions.flatMap(aggregates)) {
    const key = JSON.stringify(aggregate);
    if (!leaves.has(key)) leaves.set(key, { name: `v${leaves.size}`, base: baseTable(model, aggregate), aggregate });
  }
  const all = [...leaves.values()];
  const bases = all.length ? [...new Set(all.map((leaf) => leaf.base))] : [listBase(model, spec.dimensions)];

  const parts = bases.map((base) => {
    const reach = reachableFrom(model, base);
    const aliases = new Map([[base, "t0"]]);
    const joins: string[] = [];
    const aliasOf = (table: string): string => {
      for (const edge of reach.get(table)!) {
        if (aliases.has(edge.to)) continue;
        const alias = `t${aliases.size}`;
        joins.push(`left join ${tableSql(model, edge.to)} ${alias} on ${joinedOn(edge, aliases.get(edge.from)!, alias)}`);
        aliases.set(edge.to, alias);
        if (edge.link && !edge.link.unique) checks.set(edge.link.id, { text: repeatedSql(model, edge), problem: repeatedProblem(model, edge) });
      }
      return aliases.get(table)!;
    };
    const rowSql = (node: RowExpression): string => {
      switch (node.kind) {
        case "number":
          return node.value;
        case "column":
          return `${aliasOf(node.table)}.${quote(node.column)}`;
        case "negate":
          return `(- ${rowSql(node.value)})`;
        case "binary":
          return binarySql(node.op, rowSql(node.left), rowSql(node.right));
      }
    };

    const select = spec.dimensions.map((field, i) => {
      if (!reach.has(field.table)) {
        const what = findTable(model, base)?.label ?? base;
        throw new ReportError(
          `${what} can't be split by ${fieldName(model, field)}, because no link leads from one to the other.`,
        );
      }
      return `${dimensionSql(model, field, aliasOf(field.table))} as d${i}`;
    });
    for (const leaf of all) {
      const sql = leaf.base === base ? aggregateSql(leaf.aggregate, rowSql) : "null::numeric";
      select.push(`${sql} as ${leaf.name}`);
    }
    const where: string[] = [];
    for (const { table, column, values, openTables } of rules) {
      if (reach.has(table)) where.push(filterSql(model, { field: { table, column }, test: { op: "in", values } }, aliasOf(table), bind));
      else if (!openTables.includes(base)) throw new ReportError(closedProblem(model, base));
    }
    for (const filter of spec.filters) {
      if (reach.has(filter.field.table)) where.push(filterSql(model, filter, aliasOf(filter.field.table), bind));
      else skipped.add(fieldName(model, filter.field));
    }
    return [
      `select ${select.join(",\n       ")}`,
      `from ${tableSql(model, base)} t0`,
      ...joins,
      ...(where.length ? [`where ${where.join("\n  and ")}`] : []),
      ...(spec.dimensions.length ? [`group by ${spec.dimensions.map((_, i) => i + 1).join(", ")}`] : []),
    ].join("\n");
  });

  const dimensions = spec.dimensions.map((_, i) => `d${i}`);
  const several = parts.length > 1;
  const leafName = (aggregate: Aggregate) => {
    const { name } = leaves.get(JSON.stringify(aggregate))!;
    return several ? `max(${name})` : name;
  };
  const measures = expressions.map((expression, i) => `(${expressionSql(expression, leafName)})::float8 as m${i}`);

  const order: string[] = [];
  if (spec.sort !== "category" && measures.length) {
    order.push(`m0 ${spec.sort === "value_desc" ? "desc" : "asc"} nulls last`);
  }
  spec.dimensions.forEach((field, i) => {
    const { type } = columnOf(model, field);
    const numbered = type === "date" && (field.grain === "weekday" || field.grain === "month_name");
    order.push(`${type === "number" || numbered ? `d${i}::numeric` : `d${i}`} nulls last`);
  });

  const text = [
    `with parts as (\n${parts.join("\nunion all\n")}\n)`,
    `select ${[...dimensions, ...measures].join(", ")}`,
    "from parts",
    ...(several && dimensions.length ? [`group by ${dimensions.join(", ")}`] : []),
    ...(order.length ? [`order by ${order.join(", ")}`] : []),
    `limit ${Math.trunc(spec.limit) + 1}`,
  ].join("\n");
  return { text, params, additive: expressions.map(isAdditive), skippedFilters: [...skipped], checks: [...checks.values()] };
}

/** The table to read when there are only dimensions: one that can reach them all. */
function listBase(model: Model, dimensions: Dimension[]): string {
  for (const field of dimensions) columnOf(model, field);
  const wanted = [...new Set(dimensions.map((field) => field.table))];
  const base = findBase(model, [...wanted, ...model.tables.map((table) => table.key)], wanted);
  if (!base) throw new ReportError("These fields come from tables that aren't linked.");
  return base;
}

const binarySql = (op: string, left: string, right: string) =>
  op === "/" ? `(${left} / nullif(${right}, 0)::numeric)` : `(${left} ${op} ${right})`;

function aggregateSql({ fn, argument }: Aggregate, rowSql: (node: RowExpression) => string) {
  if (argument.kind === "column" && argument.column === "*") return "count(*)::numeric";
  const inner = rowSql(argument);
  return fn === "count_distinct" ? `count(distinct ${inner})::numeric` : `${fn}(${inner})::numeric`;
}

function expressionSql(expression: Expression, leafName: (aggregate: Aggregate) => string): string {
  const inner = (node: Expression): string => {
    switch (node.kind) {
      case "number":
        return `${node.value}::numeric`;
      case "aggregate": {
        // In a calculation, no matching rows count as 0. On its own, the value stays blank.
        const zero = node.fn === "sum" || node.fn === "count" || node.fn === "count_distinct";
        return zero ? `coalesce(${leafName(node)}, 0)` : leafName(node);
      }
      case "negate":
        return `(- ${inner(node.value)})`;
      case "binary":
        return binarySql(node.op, inner(node.left), inner(node.right));
    }
  };
  return expression.kind === "aggregate" ? leafName(expression) : inner(expression);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

function filterSql(
  model: Model,
  { field, test }: Filter,
  alias: string,
  bind: (value: string, type: string) => string,
) {
  const source = `${alias}.${quote(field.column)}`;
  const { type } = columnOf(model, field);
  switch (test.op) {
    case "in":
    case "not_in": {
      const values = test.values.filter((value) => value !== null);
      const tests: string[] = [];
      if (values.length) {
        tests.push(`${dimensionSql(model, field, alias)} in (${values.map((value) => bind(value, "text")).join(", ")})`);
      }
      if (test.values.includes(null)) tests.push(`${source} is null`);
      const matches = tests.length ? `(${tests.join(" or ")})` : "false";
      // A blank makes SQL's IN unknown, so "is not true" keeps blanks unless they are left out by name.
      return test.op === "in" ? matches : `${matches} is not true`;
    }
    case "range": {
      if (type !== "date" && type !== "number") {
        throw new ReportError(`${fieldName(model, field)} can't be filtered by a range.`);
      }
      for (const limit of [test.min, test.max]) {
        if (limit !== undefined && !(type === "date" ? DATE : NUMBER).test(limit)) {
          throw new ReportError(`"${limit}" isn't a valid ${type}.`);
        }
      }
      const tests: string[] = [];
      if (type === "date") {
        if (test.min !== undefined) tests.push(`${source} >= ${bind(test.min, "date")}`);
        // The last day counts in full, also for columns with a time.
        if (test.max !== undefined) tests.push(`${source} < ${bind(test.max, "date")} + 1`);
      } else {
        if (test.min !== undefined) tests.push(`${source} >= ${bind(test.min, "numeric")}`);
        if (test.max !== undefined) tests.push(`${source} <= ${bind(test.max, "numeric")}`);
      }
      return tests.length ? `(${tests.join(" and ")})` : "true";
    }
    case "contains":
      return `${source}::text ilike ${bind(`%${test.text.replace(/[\\%_]/g, "\\$&")}%`, "text")}`;
  }
}
