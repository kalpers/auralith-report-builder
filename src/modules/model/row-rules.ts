import { reachableFrom, type Model, type ModelTable } from "./types";

/** Limits a person to the rows that lead to one of `values`. Everything that doesn't lead there is refused, except `openTables`. */
export type RowRule = {
  id: string;
  table: string;
  column: string;
  /** Written as the database writes them as text. Empty: rows where the field is blank. */
  values: (string | null)[];
  /** Tables the rule can't limit, that an administrator chose to show in full. */
  openTables: string[];
};

/** The tables a rule on `table` limits, and those it can't, because no link leads from them to it. */
export function ruleReach(model: Model, table: string): { limited: ModelTable[]; outside: ModelTable[] } {
  const limited: ModelTable[] = [];
  const outside: ModelTable[] = [];
  for (const item of model.tables) (reachableFrom(model, item.key).has(table) ? limited : outside).push(item);
  return { limited, outside };
}
