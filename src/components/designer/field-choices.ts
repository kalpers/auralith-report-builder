import { offeredTables, type ColumnType, type Model } from "@/modules/model/types";
import type { FieldItem } from "@/modules/reports/build";
import type { Measure } from "@/modules/reports/definition";

export type FieldChoice = { item: FieldItem; label: string; about?: string; type: ColumnType | "measure" | "rows" | "id" };
export type FieldGroup = { name: string; choices: FieldChoice[] };

/** Long lists are slow to draw, and nobody reads them to the end. */
export const MOST_CHOICES = 200;

/**
 * The fields someone can choose, by table, that have every word of `search` in their own name or their table's.
 * ID fields only come up in a search, because few people want them. `measures` is left out where only fields fit.
 */
export function fieldChoices(model: Model, measures: Measure[] | undefined, search: string): { groups: FieldGroup[]; more: boolean } {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...names: (string | undefined)[]) => {
    const text = names.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const found: FieldGroup[] = [
    {
      name: "Measures",
      choices: (measures ?? []).filter((measure) => matches(measure.name, "measures")).map((measure) => ({ item: { kind: "measure", id: measure.id }, label: measure.name, type: "measure" })),
    },
    ...offeredTables(model).map((table): FieldGroup => ({
      name: table.label,
      choices: [
        ...table.columns
          .filter((column) => (words.length > 0 || !column.isKey) && matches(column.label, column.name, column.description, table.label))
          .map((column): FieldChoice => ({ item: { kind: "column", table: table.key, column: column.name }, label: column.label, about: column.description, type: column.isKey ? "id" : column.type })),
        ...(measures && matches("Number of rows", table.label) ? [{ item: { kind: "rows", table: table.key }, label: "Number of rows", type: "rows" } as const] : []),
      ],
    })),
  ];
  let room = MOST_CHOICES;
  const groups = found.flatMap(({ name, choices }) => {
    const shown = choices.slice(0, room);
    room -= shown.length;
    return shown.length ? [{ name, choices: shown }] : [];
  });
  return { groups, more: found.reduce((sum, group) => sum + group.choices.length, 0) > MOST_CHOICES };
}

/** The choice to start on, so Enter adds what someone most likely means: the exact name, or else the first that isn't an ID. */
export function likeliest(choices: FieldChoice[], search: string): number {
  const name = search.trim().toLowerCase();
  const exact = choices.findIndex((choice) => choice.label.toLowerCase() === name);
  return exact >= 0 ? exact : Math.max(0, choices.findIndex((choice) => choice.type !== "id"));
}
