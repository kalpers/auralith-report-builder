import type { Cell } from "@/modules/query/run";
import { isPivot, matrixFields, showsTotals } from "@/modules/reports/build";
import type { QuerySpec, Visual } from "@/modules/reports/definition";

/** The values of a row's or column's fields, from the outside in. */
export type Path = Cell[];

export const pathKey = (path: Path) => JSON.stringify(path);

export type Questions<Spec> = {
  /** Also gives the order of the columns, because the first rows may not have a value in each. */
  columnTotals?: Spec;
  rowTotals?: Spec;
  grandTotal?: Spec;
  /** For each level of groups, from the outside in. */
  groups: { cells: Spec; totals?: Spec }[];
};

/** What a matrix asks besides its cells. Totals come from the database, because averages and ratios can't be added up here. */
export function matrixQuestions<Spec extends QuerySpec>(visual: Visual, spec: Spec): Questions<Spec> {
  const { rows, columns } = matrixFields(visual);
  const totals = showsTotals(visual);
  const by = (dimensions: QuerySpec["dimensions"]): Spec => ({ ...spec, dimensions });
  const split = columns.length > 0;
  return {
    columnTotals: split ? by(columns) : undefined,
    rowTotals: split && rows.length && (totals || sortsByValue(visual)) ? by(rows) : undefined,
    grandTotal: totals ? by([]) : undefined,
    groups: totals && !isPivot(visual)
      ? rows.slice(1).map((_, i) => ({ cells: by([...rows.slice(0, i + 1), ...columns]), totals: split ? by(rows.slice(0, i + 1)) : undefined }))
      : [],
  };
}

export const sortsByValue = (visual: Visual) => isPivot(visual) && (visual.sort === "value_desc" || visual.sort === "value_asc");

/** Finds the values of an answer by the fields before them. */
export const byPath = (rows: Cell[][], size: number) => new Map(rows.map((row) => [pathKey(row.slice(0, size)), row.slice(size)]));

const unique = (paths: Path[]) => [...new Map(paths.map((path) => [pathKey(path), path])).values()];

/**
 * The rows and columns of a matrix, from cells that are in order of their fields. `cut` says that cells are
 * missing at the end. The last row may then be incomplete, so it is left out.
 */
export function matrixPaths(cells: Cell[][], rowCount: number, columnCount: number, cut: boolean, columnOrder?: Path[]) {
  const rows = unique(cells.map((row) => row.slice(0, rowCount)));
  if (cut && rows.length > 1) rows.pop();
  const columns = columnOrder ?? unique(cells.map((row) => row.slice(rowCount, rowCount + columnCount)));
  return { rows, columns: columnCount ? columns : [[]] };
}

/** Puts rows in order of their first value. Rows without one go last, and equal ones stay in order of their fields. */
export function sortByValue(rows: Path[], totals: Map<string, Cell[]>, direction: "value_desc" | "value_asc"): Path[] {
  const amount = (path: Path) => totals.get(pathKey(path))?.[0] ?? null;
  return [...rows].sort((a, b) => {
    const [first, second] = [amount(a), amount(b)];
    if (first === null || second === null) return Number(first === null) - Number(second === null);
    return direction === "value_desc" ? Number(second) - Number(first) : Number(first) - Number(second);
  });
}

export type Line = { path: Path; group: boolean };

/** The lines of a nested matrix: a line for each group, then what is in it unless it is closed. */
export function nestedLines(rows: Path[], closed: ReadonlySet<string>): Line[] {
  const lines: Line[] = [];
  const seen = new Set<string>();
  for (const path of rows) {
    let open = true;
    for (let depth = 1; depth < path.length && open; depth++) {
      const group = path.slice(0, depth);
      const key = pathKey(group);
      if (!seen.has(key)) lines.push({ path: group, group: true });
      seen.add(key);
      open = !closed.has(key);
    }
    if (open) lines.push({ path, group: false });
  }
  return lines;
}

/** For each level of column fields, its headings and how many columns each one covers. */
export function columnHeadings(columns: Path[]): { path: Path; count: number }[][] {
  return (columns[0] ?? []).map((_, level) => {
    const headings: { path: Path; count: number }[] = [];
    for (const column of columns) {
      const path = column.slice(0, level + 1);
      const last = headings.at(-1);
      if (last && pathKey(last.path) === pathKey(path)) last.count++;
      else headings.push({ path, count: 1 });
    }
    return headings;
  });
}
