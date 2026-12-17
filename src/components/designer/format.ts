import { findColumn, type Model } from "@/modules/model/types";
import type { Cell } from "@/modules/query/run";
import type { Dimension, Filter, Format, Grain, Measure, Value } from "@/modules/reports/definition";

export const BLANK = "(Blank)";
const CURRENCY: Partial<Record<Format, string>> = { usd: "USD", eur: "EUR", gbp: "GBP" };

export const valueFormat = (measures: Measure[], value: Value | undefined): Format =>
  value?.type === "measure" ? (measures.find((item) => item.id === value.id)?.format ?? "number") : "number";

/** `compact` shortens large numbers, such as 1.2M, for headlines and axes. */
export function formatValue(value: Cell | undefined, format: Format, compact = false): string {
  if (value === null || value === undefined) return compact ? "–" : "";
  const number = Number(value);
  if (format === "percent") return number.toLocaleString(undefined, { style: "percent", maximumFractionDigits: 1 });
  const currency = CURRENCY[format];
  const short = compact && Math.abs(number) >= 10_000;
  const digits = short ? 1 : currency ? (Math.abs(number) >= 1000 || (compact && Number.isInteger(number)) ? 0 : 2) : 2;
  return number.toLocaleString(undefined, {
    ...(currency && { style: "currency", currency }),
    ...(short && { notation: "compact" }),
    minimumFractionDigits: currency && !short ? digits : 0,
    maximumFractionDigits: digits,
  });
}

const utc = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });

export function formatDate(value: string, grain: Grain): string {
  switch (grain) {
    case "year":
      return value.slice(0, 4);
    case "quarter":
      return `Q${Math.ceil(Number(value.slice(5, 7)) / 3)} ${value.slice(0, 4)}`;
    case "month":
      return utc(value, { month: "short", year: "numeric" });
    case "week":
      return `Week of ${utc(value, { day: "numeric", month: "short", year: "numeric" })}`;
    case "day":
      return utc(value, { day: "numeric", month: "short", year: "numeric" });
    case "weekday": // 2024-01-01 was a Monday.
      return utc(`2024-01-0${value}`, { weekday: "long" });
    case "month_name":
      return utc(`2024-${value.padStart(2, "0")}-01`, { month: "long" });
  }
}

export function formatDimension(model: Model, field: Dimension, value: Cell): string {
  if (value === null) return BLANK;
  const type = findColumn(model, field.table, field.column)?.type;
  if (type === "date") return formatDate(String(value), field.grain ?? "day");
  if (type === "boolean") return value === "true" ? "Yes" : "No";
  // SQL Server writes a float as 1.5000000000000000e+000.
  if (type === "number" && /e[+-]\d+$/.test(String(value))) return String(Number(value));
  return String(value);
}

export const GRAIN_LABELS: Record<Grain, string> = {
  year: "Year", quarter: "Quarter", month: "Month", week: "Week", day: "Day", weekday: "Day of the week", month_name: "Month of the year",
};

/** A filter in a few words, for chips and breadcrumbs. */
export function describeFilter(model: Model, { field, test }: Filter): string {
  switch (test.op) {
    case "in":
    case "not_in": {
      if (!test.values.length) return "Everything";
      const names = test.values.slice(0, 2).map((value) => formatDimension(model, field, value)).join(", ");
      return `${test.op === "not_in" ? "Not " : ""}${names}${test.values.length > 2 ? ` and ${test.values.length - 2} more` : ""}`;
    }
    case "range": {
      const show = (value: string) => formatDimension(model, { ...field, ...(field.grain && { grain: "day" }) }, value);
      if (test.min && test.max) return `${show(test.min)} to ${show(test.max)}`;
      if (test.min) return `From ${show(test.min)}`;
      return test.max ? `Up to ${show(test.max)}` : "Everything";
    }
    case "contains":
      return test.text ? `Contains "${test.text}"` : "Everything";
  }
}

/** Every period from the first to the last, so a chart shows a gap where a period has no data. */
export function fillPeriods(values: string[], grain: Grain): string[] {
  if (values.length < 2 || grain === "weekday" || grain === "month_name") return values;
  const sorted = [...values].sort();
  const date = new Date(`${sorted[0]}T00:00:00Z`);
  const last = sorted.at(-1)!;
  const filled: string[] = [];
  for (let text = sorted[0]!; text <= last; text = date.toISOString().slice(0, 10)) {
    if (filled.push(text) > 5000) return values;
    if (grain === "year") date.setUTCFullYear(date.getUTCFullYear() + 1);
    else if (grain === "quarter") date.setUTCMonth(date.getUTCMonth() + 3);
    else if (grain === "month") date.setUTCMonth(date.getUTCMonth() + 1);
    else date.setUTCDate(date.getUTCDate() + (grain === "week" ? 7 : 1));
  }
  return filled;
}

/** A value in a file: written like the screen, but never shortened or rounded to whole money. */
function fileValue(value: Cell, format: Format): string {
  if (value === null) return "";
  const number = Number(value);
  if (format === "percent") return number.toLocaleString(undefined, { style: "percent", maximumFractionDigits: 2 });
  const currency = CURRENCY[format];
  return number.toLocaleString(undefined, currency ? { style: "currency", currency } : { maximumFractionDigits: 4 });
}

const quoted = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
/** Text from the data that a spreadsheet would run as a formula gets an apostrophe in front. */
const harmless = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

type Columns = { header: string[]; dimensions: Dimension[]; formats: Format[] };

/** The rows of a visual as CSV. Each row holds the dimensions, then one value for each format. */
export function toCsv(model: Model, { header, dimensions, formats }: Columns, rows: Cell[][]): string {
  const line = (row: Cell[]) =>
    row.map((cell, i) => {
      const field = dimensions[i];
      // Formatted numbers are ours, so a minus sign stays a minus sign.
      return quoted(field ? harmless(formatDimension(model, field, cell)) : fileValue(cell, formats[i - dimensions.length]!));
    });
  return [header.map((text) => quoted(harmless(text))), ...rows.map(line)].map((cells) => cells.join(",")).join("\r\n");
}

export function downloadCsv(name: string, text: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv" }));
  link.download = `${name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "data"}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
