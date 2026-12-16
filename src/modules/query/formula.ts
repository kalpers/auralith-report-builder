import { findTable, reachableFrom, type Model, type ModelTable } from "@/modules/model/types";
import { AGGREGATIONS, type Aggregation, type Measure } from "@/modules/reports/definition";

/** A problem the person building the report can fix. The message is shown to them. */
export class ReportError extends Error {}

type Operator = "+" | "-" | "*" | "/";

type Node =
  | { kind: "number"; value: string }
  | { kind: "binary"; op: Operator; left: Node; right: Node }
  | { kind: "negate"; value: Node }
  | { kind: "measure"; name: string }
  | { kind: "call"; name: string; argument: Node }
  | { kind: "name"; parts: string[] };

/** Worked out for each row, inside an aggregation. The column "*" stands for the row itself. */
export type RowExpression =
  | { kind: "number"; value: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "binary"; op: Operator; left: RowExpression; right: RowExpression }
  | { kind: "negate"; value: RowExpression };

/** Worked out from aggregated totals. */
export type Expression =
  | { kind: "number"; value: string }
  | { kind: "aggregate"; fn: Aggregation; argument: RowExpression }
  | { kind: "binary"; op: Operator; left: Expression; right: Expression }
  | { kind: "negate"; value: Expression };

export type Aggregate = Extract<Expression, { kind: "aggregate" }>;

type Token = { type: "number" | "measure" | "name" | "symbol"; text: string; quoted?: boolean };

function tokenize(formula: string): Token[] {
  const pattern = /\s*(?:(\d+(?:\.\d+)?)|\[([^\]]+)\]|"((?:[^"]|"")+)"|([A-Za-z_][\w$]*)|([-+*/().]))/y;
  const tokens: Token[] = [];
  const text = formula.trimEnd();
  let at = 0;
  while (at < text.length) {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (!match) throw new ReportError(`Can't read the formula from "${text.slice(at).trim().slice(0, 20)}".`);
    if (match[1]) tokens.push({ type: "number", text: match[1] });
    else if (match[2]) tokens.push({ type: "measure", text: match[2].trim() });
    else if (match[3]) tokens.push({ type: "name", text: match[3].replaceAll('""', '"'), quoted: true });
    else if (match[4]) tokens.push({ type: "name", text: match[4] });
    else tokens.push({ type: "symbol", text: match[5]! });
    at = pattern.lastIndex;
  }
  return tokens;
}

function parse(formula: string): Node {
  const tokens = tokenize(formula);
  if (!tokens.length) throw new ReportError("Write a formula, such as SUM(orders.total).");
  let at = 0;
  const isSymbol = (text: string) => tokens[at]?.type === "symbol" && tokens[at]!.text === text;
  const take = (text: string) => {
    if (!isSymbol(text)) return false;
    at++;
    return true;
  };
  const expect = (text: string) => {
    if (!take(text)) throw new ReportError(`Expected "${text}" ${tokens[at] ? `before "${tokens[at]!.text}"` : "at the end"}.`);
  };

  const chain = (next: () => Node, operators: Operator[]): Node => {
    let left = next();
    for (;;) {
      const op = operators.find(isSymbol);
      if (!op) return left;
      at++;
      left = { kind: "binary", op, left, right: next() };
    }
  };
  const sum = (): Node => chain(product, ["+", "-"]);
  const product = (): Node => chain(unary, ["*", "/"]);
  const unary = (): Node => (take("-") ? { kind: "negate", value: unary() } : primary());
  const primary = (): Node => {
    if (take("(")) {
      const inner = sum();
      expect(")");
      return inner;
    }
    const token = tokens[at++];
    if (!token) throw new ReportError("The formula stops too early.");
    if (token.type === "number") return { kind: "number", value: token.text };
    if (token.type === "measure") return { kind: "measure", name: token.text };
    if (token.type === "symbol") throw new ReportError(`Didn't expect "${token.text}" there.`);
    if (!token.quoted && take("(")) {
      const argument = sum();
      expect(")");
      return { kind: "call", name: token.text, argument };
    }
    const parts = [token.text];
    while (take(".")) {
      const part = tokens[at++];
      if (part?.type !== "name") throw new ReportError(`Expected a column name after "${parts.join(".")}."`);
      parts.push(part.text);
    }
    return { kind: "name", parts };
  };

  const result = sum();
  if (at < tokens.length) throw new ReportError(`Didn't expect "${tokens[at]!.text}" there.`);
  return result;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function resolveTable(model: Model, parts: string[]): ModelTable {
  const written = parts.join(".");
  const matches = model.tables.filter((table) => same(parts.length > 1 ? table.key : table.name, written));
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new ReportError(`More than one table is called "${written}". Write the schema first, such as ${matches[0]!.key}.`);
  }
  throw new ReportError(`There is no table called "${written}".`);
}

function resolveRow(model: Model, node: Node, numeric: boolean): RowExpression {
  switch (node.kind) {
    case "number":
      return node;
    case "negate":
      return { kind: "negate", value: resolveRow(model, node.value, true) };
    case "binary":
      return { ...node, left: resolveRow(model, node.left, true), right: resolveRow(model, node.right, true) };
    case "name": {
      if (node.parts.length < 2 || node.parts.length > 3) {
        throw new ReportError(`Write "${node.parts.join(".")}" as table.column.`);
      }
      const table = resolveTable(model, node.parts.slice(0, -1));
      const written = node.parts.at(-1)!;
      const column =
        table.columns.find((item) => item.name === written) ?? table.columns.find((item) => same(item.name, written));
      if (!column) throw new ReportError(`${table.label} has no column called "${written}".`);
      if (numeric && column.type !== "number") throw new ReportError(`${table.label}: ${column.label} isn't a number.`);
      return { kind: "column", table: table.key, column: column.name };
    }
    case "measure":
      throw new ReportError(`[${node.name}] is already a total, so it can't go inside another function.`);
    case "call":
      throw new ReportError(`${node.name.toUpperCase()} can't go inside another function.`);
  }
}

const MAX_PARTS = 400;

/** Reads a formula, checks its names against the model and puts in the formulas of the measures it uses. */
export function resolveFormula(model: Model, measures: Measure[], formula: string): Expression {
  let parts = 0;
  const resolve = (node: Node, inside: string[]): Expression => {
    if (++parts > MAX_PARTS) throw new ReportError("This formula is too long once the measures it uses are added in.");
    switch (node.kind) {
      case "number":
        return node;
      case "negate":
        return { kind: "negate", value: resolve(node.value, inside) };
      case "binary":
        return { ...node, left: resolve(node.left, inside), right: resolve(node.right, inside) };
      case "name":
        throw new ReportError(`Put ${node.parts.join(".")} inside a function, such as SUM(${node.parts.join(".")}).`);
      case "measure": {
        const measure = measures.find((item) => same(item.name.trim(), node.name));
        if (!measure) throw new ReportError(`There is no measure called [${node.name}].`);
        if (inside.includes(measure.id)) throw new ReportError(`[${measure.name}] refers back to itself.`);
        return resolve(parse(measure.formula), [...inside, measure.id]);
      }
      case "call": {
        const fn = AGGREGATIONS.find((item) => same(item, node.name));
        if (!fn) {
          throw new ReportError(`${node.name} isn't a function here. Use ${AGGREGATIONS.join(", ").toUpperCase()}.`);
        }
        if (fn === "count" && node.argument.kind === "name" && node.argument.parts.length === 1) {
          const table = resolveTable(model, node.argument.parts);
          return { kind: "aggregate", fn, argument: { kind: "column", table: table.key, column: "*" } };
        }
        const argument = resolveRow(model, node.argument, fn !== "count" && fn !== "count_distinct");
        if (!rowTables(argument).length) throw new ReportError(`${fn.toUpperCase()} needs a column.`);
        return { kind: "aggregate", fn, argument };
      }
    }
  };
  const expression = resolve(parse(formula), []);
  if (!aggregates(expression).length) {
    throw new ReportError("A measure needs at least one function, such as SUM(orders.total).");
  }
  return expression;
}

/** Checks a measure as it is typed. Returns what is wrong, or undefined. */
export function checkMeasure(model: Model, measures: Measure[], measure: Measure): string | undefined {
  const others = measures.filter((item) => item.id !== measure.id);
  const name = measure.name.trim();
  if (!name) return "Give the measure a name.";
  if (/[[\]]/.test(name)) return "Names can't contain square brackets.";
  if (others.some((item) => same(item.name.trim(), name))) return "Another measure has this name.";
  try {
    const expression = resolveFormula(model, [...others, measure], `[${name}]`);
    for (const item of aggregates(expression)) baseTable(model, item);
  } catch (error) {
    if (error instanceof ReportError) return error.message;
    throw error;
  }
}

/** The tables a row expression reads. */
export function rowTables(expression: RowExpression): string[] {
  if (expression.kind === "column") return [expression.table];
  if (expression.kind === "negate") return rowTables(expression.value);
  if (expression.kind === "binary") {
    return [...new Set([...rowTables(expression.left), ...rowTables(expression.right)])];
  }
  return [];
}

export function aggregates(expression: Expression): Aggregate[] {
  if (expression.kind === "aggregate") return [expression];
  if (expression.kind === "negate") return aggregates(expression.value);
  if (expression.kind === "binary") return [...aggregates(expression.left), ...aggregates(expression.right)];
  return [];
}

/** Whether the parts add up to the whole, as sums and counts do and averages and ratios do not. */
export function isAdditive(expression: Expression): boolean {
  switch (expression.kind) {
    case "number":
      return false;
    case "aggregate":
      return expression.fn === "sum" || expression.fn === "count";
    case "negate":
      return isAdditive(expression.value);
    case "binary": {
      const { op, left, right } = expression;
      if (op === "+" || op === "-") return isAdditive(left) && isAdditive(right);
      const constant = (side: Expression) => aggregates(side).length === 0;
      return (isAdditive(left) && constant(right)) || (op === "*" && constant(left) && isAdditive(right));
    }
  }
}

/** The table whose rows an aggregation adds up: the one that can reach every other table it uses. */
export function baseTable(model: Model, aggregate: Aggregate): string {
  const used = rowTables(aggregate.argument);
  const base = used.find((table) => {
    const reach = reachableFrom(model, table);
    return used.every((other) => reach.has(other));
  });
  if (base) return base;
  const names = used.map((key) => findTable(model, key)?.label ?? key).join(" and ");
  throw new ReportError(`${names} can't be used in one function, because no foreign key leads from one to the other.`);
}
