import type { RowRule } from "@/modules/model/row-rules";
import { findBase, findColumn, findTable, reachableFrom, type Model, type ModelColumn, type Relationship } from "@/modules/model/types";
import { isGroup } from "@/modules/reports/build";
import type { Dimension, Filter, QuerySpec, Value } from "@/modules/reports/definition";

import type { Dialect } from "./dialect";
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
  /** The order of the rows, by the names of the query's own columns. */
  order: string[];
};

function columnOf(model: Model, field: Dimension): ModelColumn {
  const column = findColumn(model, field.table, field.column);
  if (!column) throw new ReportError(`The field ${field.table}.${field.column} is no longer in the database.`);
  return column;
}

function fieldName(model: Model, field: Dimension) {
  return `${findTable(model, field.table)?.label ?? field.table}: ${columnOf(model, field).label}`;
}

function tableSql({ quote }: Dialect, model: Model, key: string) {
  const table = findTable(model, key);
  if (!table) throw new ReportError(`The table ${key} is no longer in the database.`);
  return `${quote(table.schema)}.${quote(table.name)}`;
}

/**
 * What rows on the "one" side need before they can match, for a link that ignores empty text. Spaces alone count as
 * empty. The join and the check for repeated values must both use it: a row that only one of them leaves out could count twice.
 */
function notEmpty(dialect: Dialect, model: Model, { to, columns, link }: Relationship, prefix = ""): string[] {
  if (!link?.ignoreEmpty) return [];
  return columns.flatMap(([, name]) => {
    const column = findColumn(model, to, name);
    return column?.type === "text" ? [`rtrim(${dialect.text(`${prefix}${dialect.quote(name)}`, column)}) <> ''`] : [];
  });
}

const joinedOn = (dialect: Dialect, model: Model, edge: Relationship, from: string, to: string) =>
  [...edge.columns.map(([ours, theirs]) => `${to}.${dialect.quote(theirs)} = ${from}.${dialect.quote(ours)}`), ...notEmpty(dialect, model, edge, `${to}.`)].join(" and ");

/** Finds a value that occurs more than once on the "one" side of a link. Blanks never match, so they may repeat. */
export function repeatedSql(dialect: Dialect, model: Model, edge: Relationship) {
  const { to, columns } = edge;
  const names = columns.map(([, name]) => dialect.quote(name));
  const filled = [...names.map((name) => `${name} is not null`), ...notEmpty(dialect, model, edge)].join(" and ");
  return dialect.first(1, "1", `from ${tableSql(dialect, model, to)}\nwhere ${filled}\ngroup by ${names.join(", ")}\nhaving count(*) > 1`);
}

/** Counts the rows on the "many" side of a link, and then those that find their match. */
export const matchesSql = (dialect: Dialect, model: Model, edge: Relationship) =>
  `select ${dialect.float("count(*)")} as total, ${dialect.float(`count(t1.${dialect.quote(edge.columns[0]![1])})`)} as matched
from ${tableSql(dialect, model, edge.from)} t0 left join ${tableSql(dialect, model, edge.to)} t1 on ${joinedOn(dialect, model, edge, "t0", "t1")}`;

function repeatedProblem(model: Model, { from, to, columns }: Relationship) {
  const label = (table: string) => findTable(model, table)?.label ?? table;
  const names = columns.map(([, name]) => findColumn(model, to, name)?.label ?? name).join(" and ");
  return `${label(from)} can't be combined with ${label(to)} right now: several rows of ${label(to)} have the same ${names}, so totals would count twice. An administrator can correct the data or the link between these tables.`;
}

/** Doesn't name the rule's field, because viewers see this too. */
const closedProblem = (model: Model, table: string) =>
  `Your account may only see part of this data, and ${findTable(model, table)?.label ?? table} can't be limited to that part. An administrator can open it to you.`;

/** Every dimension is sent as text, so the browser can send the same text back as an exact filter. */
function dimensionSql(dialect: Dialect, model: Model, field: Dimension, alias: string) {
  const source = `${alias}.${dialect.quote(field.column)}`;
  const column = columnOf(model, field);
  return column.type === "date" ? dialect.datePart(field.grain ?? "day", source, column) : dialect.text(source, column);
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
export function compile(dialect: Dialect, model: Model, spec: QuerySpec, rules: RowRule[]): CompiledQuery {
  if (!spec.dimensions.length && !spec.values.length) throw new ReportError("Add a field to see data.");
  const params: string[] = [];
  const bind: Bind = (value, type) => dialect.parameter(params.push(value), type, value);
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
        joins.push(`left join ${tableSql(dialect, model, edge.to)} ${alias} on ${joinedOn(dialect, model, edge, aliases.get(edge.from)!, alias)}`);
        aliases.set(edge.to, alias);
        if (edge.mayRepeat || edge.link?.unique === false) checks.set(JSON.stringify([edge.to, edge.columns, edge.link?.ignoreEmpty]), { text: repeatedSql(dialect, model, edge), problem: repeatedProblem(model, edge) });
      }
      return aliases.get(table)!;
    };
    const aggregateSql = ({ fn, argument }: Aggregate) => {
      if (argument.kind === "column" && argument.column === "*") return dialect.countRows;
      const math = dialect.aggregation(fn, argument, (table, column) => findColumn(model, table, column));
      const rowSql = (node: RowExpression): string => {
        switch (node.kind) {
          case "number":
            return math.number(node.value);
          case "column":
            return math.column(`${aliasOf(node.table)}.${dialect.quote(node.column)}`, columnOf(model, node));
          case "negate":
            return `(- ${rowSql(node.value)})`;
          case "binary":
            return math.binary(node.op, rowSql(node.left), rowSql(node.right));
        }
      };
      return math.total(rowSql(argument));
    };

    const split = spec.dimensions.map((field) => {
      if (!reach.has(field.table)) {
        const what = findTable(model, base)?.label ?? base;
        throw new ReportError(
          `${what} can't be split by ${fieldName(model, field)}, because no link leads from one to the other.`,
        );
      }
      return dimensionSql(dialect, model, field, aliasOf(field.table));
    });
    const select = split.map((sql, i) => `${sql} as d${i}`);
    for (const leaf of all) {
      const sql = leaf.base === base ? aggregateSql(leaf.aggregate) : dialect.noTotal;
      select.push(`${sql} as ${leaf.name}`);
    }
    const where: string[] = [];
    for (const { table, column, values, openTables } of rules) {
      if (reach.has(table)) where.push(filterSql(dialect, model, { field: { table, column }, test: { op: "in", values } }, aliasOf(table), bind));
      else if (!openTables.includes(base)) throw new ReportError(closedProblem(model, base));
    }
    for (const condition of spec.filters) {
      const either = isGroup(condition) ? condition.any : [condition];
      // A group with a field out of reach is skipped whole. The rest of it would leave out rows that may match.
      if (either.every(({ field }) => reach.has(field.table))) {
        const tests = either.map((filter) => filterSql(dialect, model, filter, aliasOf(filter.field.table), bind));
        where.push(tests.length === 1 ? tests[0]! : tests.length ? `(${tests.join("\n    or ")})` : dialect.never);
      } else skipped.add([...new Set(either.map(({ field }) => fieldName(model, field)))].join(" or "));
    }
    return [
      `select ${select.join(",\n       ")}`,
      `from ${tableSql(dialect, model, base)} t0`,
      ...joins,
      ...(where.length ? [`where ${where.join("\n  and ")}`] : []),
      ...(split.length ? [`group by ${dialect.groupBy(split)}`] : []),
    ].join("\n");
  });

  const dimensions = spec.dimensions.map((_, i) => `d${i}`);
  const several = parts.length > 1;
  const leafName = (aggregate: Aggregate) => {
    const { name } = leaves.get(JSON.stringify(aggregate))!;
    return several ? `max(${name})` : name;
  };
  const measures = expressions.map((expression, i) => `${dialect.float(`(${expressionSql(dialect, expression, leafName)})`)} as m${i}`);

  const order: string[] = [];
  if (spec.sort !== "category" && measures.length) {
    order.push(dialect.order("m0", spec.sort === "value_desc" ? "desc" : "asc"));
  }
  spec.dimensions.forEach((field, i) => {
    const { type } = columnOf(model, field);
    const numbered = type === "date" && (field.grain === "weekday" || field.grain === "month_name");
    order.push(dialect.order(type === "number" || numbered ? dialect.sortable(`d${i}`) : `d${i}`));
  });

  const rest = [
    "from parts",
    ...(several && dimensions.length ? [`group by ${dimensions.join(", ")}`] : []),
  ].join("\n");
  // With one dimension, each text has one row already.
  const labels = dimensions.map((name, i) => (dimensions.length > 1 && columnOf(model, spec.dimensions[i]!).type === "text" ? dialect.label(name) : name));
  const text = `with parts as (\n${parts.join("\nunion all\n")}\n)\n${dialect.first(Math.trunc(spec.limit) + 1, [...labels, ...measures].join(", "), rest, order)}`;
  if (params.length > dialect.mostValues) throw new ReportError(`This question uses ${params.length.toLocaleString("en")} values, and this database takes at most ${dialect.mostValues.toLocaleString("en")} at once. Choose fewer values in the filters.`);
  return { text, params, additive: expressions.map(isAdditive), skippedFilters: [...skipped], checks: [...checks.values()], order };
}

/** The table to read when there are only dimensions: one that can reach them all. */
function listBase(model: Model, dimensions: Dimension[]): string {
  for (const field of dimensions) columnOf(model, field);
  const wanted = [...new Set(dimensions.map((field) => field.table))];
  const base = findBase(model, [...wanted, ...model.tables.map((table) => table.key)], wanted);
  if (!base) throw new ReportError("These fields come from tables that aren't linked.");
  return base;
}

function expressionSql(dialect: Dialect, expression: Expression, leafName: (aggregate: Aggregate) => string): string {
  const inner = (node: Expression): string => {
    switch (node.kind) {
      case "number":
        return dialect.number(node.value);
      case "aggregate": {
        // In a calculation, no matching rows count as 0. On its own, the value stays blank.
        const zero = node.fn === "sum" || node.fn === "count" || node.fn === "count_distinct";
        return zero ? `coalesce(${leafName(node)}, 0)` : leafName(node);
      }
      case "negate":
        return `(- ${inner(node.value)})`;
      case "binary":
        return dialect.binary(node.op, inner(node.left), inner(node.right));
    }
  };
  return expression.kind === "aggregate" ? leafName(expression) : inner(expression);
}

type Bind = (value: string, type: "text" | "number" | "date") => string;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

function filterSql(
  dialect: Dialect,
  model: Model,
  { field, test }: Filter,
  alias: string,
  bind: Bind,
) {
  const source = `${alias}.${dialect.quote(field.column)}`;
  const column = columnOf(model, field);
  const { type } = column;
  switch (test.op) {
    case "in":
    case "not_in": {
      const values = test.values.filter((value) => value !== null);
      const tests: string[] = [];
      if (values.length) {
        tests.push(`${dimensionSql(dialect, model, field, alias)} in (${values.map((value) => bind(value, "text")).join(", ")})`);
      }
      if (test.values.includes(null)) tests.push(`${source} is null`);
      const matches = tests.length ? `(${tests.join(" or ")})` : dialect.never;
      // A blank makes SQL's IN unknown, so "is not true" keeps blanks unless they are left out by name.
      return test.op === "in" ? matches : dialect.isNotTrue(matches);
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
        if (test.max !== undefined) tests.push(`${source} < ${dialect.dayAfter(bind(test.max, "date"))}`);
      } else {
        if (test.min !== undefined) tests.push(`${source} >= ${bind(test.min, "number")}`);
        if (test.max !== undefined) tests.push(`${source} <= ${bind(test.max, "number")}`);
      }
      return tests.length ? `(${tests.join(" and ")})` : dialect.always;
    }
    case "contains":
      return dialect.contains(source, column, test.text, (pattern) => bind(pattern, "text"));
  }
}
