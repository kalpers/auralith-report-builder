"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { isAdmin } from "@/modules/accounts/roles";
import { ruleReach } from "@/modules/model/row-rules";
import { findColumn, findTable, offeredTables, type Model, type ModelTable } from "@/modules/model/types";
import type { ListedRule } from "@/modules/sources/row-rules";
import type { RowRuleChange, RowRuleInput } from "@/modules/sources/rules";

import { Problem, useRequest } from "./account-forms";
import { post } from "./designer/data";
import { FilterChoice } from "./designer/filter-choice";
import { formatDimension } from "./designer/format";

type Field = { table: string; column: string };
type Person = { id: string; name: string; email: string };

const fieldLabel = (model: Model | undefined, { table, column }: Field) =>
  model ? `${findTable(model, table)?.label ?? table}: ${findColumn(model, table, column)?.label ?? column}` : `${table}.${column}`;
const named = (tables: ModelTable[]) => tables.map((item) => item.label).join(", ");

const MOST_NAMED = 10;
const valuesText = (model: Model | undefined, { table, column, values }: Field & { values: (string | null)[] }) => {
  const shown = values.slice(0, MOST_NAMED).map((value) => (model ? formatDimension(model, { table, column }, value) : (value ?? "(blank)")));
  return `${shown.join(", ")}${values.length > MOST_NAMED ? ` and ${values.length - MOST_NAMED} more` : ""}`;
};

type FormProps = { dataSourceId: string | null; model: Model; people: Person[]; rule?: ListedRule; onDone: (note: string) => void; onCancel: () => void };

/** Adds a rule, or changes which values and tables an existing one shows. */
function RuleForm({ dataSourceId, model, people, rule, onDone, onCancel }: FormProps) {
  const { busy, error, run } = useRequest();
  const [userId, setUserId] = useState("");
  const [field, setField] = useState<Field | undefined>(rule && { table: rule.table, column: rule.column });
  const [values, setValues] = useState(rule?.values ?? []);
  const [openTables, setOpenTables] = useState(rule?.openTables ?? []);
  const reach = field && ruleReach(model, field.table);
  const name = rule?.person.name ?? people.find((item) => item.id === userId)?.name ?? "this person";

  return (
    <form
      aria-label={rule ? `Change the rule for ${name}` : "Add a rule"} className="space-y-4 rounded-lg border border-line bg-sidebar p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const change: RowRuleChange = { values, openTables };
          if (rule) await post(`/api/row-rules/${rule.id}`, change, "PUT");
          else await post("/api/row-rules", { dataSourceId, userId, ...field!, ...change } satisfies RowRuleInput);
          onDone(`Saved the rule for ${name}. It counts from their next question to the database.`);
        });
      }}
    >
      {rule ? <p className="font-medium">{name}, {fieldLabel(model, rule)}</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm">
            Person
            <select required autoFocus className="input mt-1" value={userId} onChange={(event) => setUserId(event.target.value)}>
              <option value="">Choose</option>
              {people.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.email})</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm">
            Only sees rows by
            <select
              required className="input mt-1" value={field ? JSON.stringify([field.table, field.column]) : ""}
              onChange={(event) => {
                const [table, column] = event.target.value ? (JSON.parse(event.target.value) as [string, string]) : [];
                setField(table && column ? { table, column } : undefined);
                setValues([]);
                setOpenTables([]);
              }}
            >
              <option value="">Choose a field</option>
              {offeredTables(model).map((table) => (
                <optgroup key={table.key} label={table.label}>
                  {table.columns.filter((column) => column.type !== "date").map((column) => (
                    <option key={column.name} value={JSON.stringify([table.key, column.name])}>{column.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
      )}
      {field && reach && (
        <>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Values they may see</legend>
            <div className="flex h-52 flex-col rounded-md border border-line bg-canvas p-2">
              <FilterChoice
                key={JSON.stringify(field)} model={model} source={{ dataSourceId }} filter={{ field, test: { op: "in", values } }}
                onChange={({ test }) => { if (test.op === "in") setValues(test.values); }}
              />
            </div>
            <p className="text-sm text-muted">{values.length ? `Chosen: ${valuesText(model, { ...field, values })}` : "Nothing chosen yet."}</p>
          </fieldset>
          <p className="text-sm"><span className="font-medium">Limited to those values:</span> {named(reach.limited)}</p>
          {reach.outside.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">Can&apos;t be limited, because no link leads to this field</legend>
              <p className="text-sm text-muted">Visuals that count or list these on their own show a message, unless you tick them. Ticked tables are shown in full.</p>
              <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1">
                {reach.outside.map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 text-sm" title={key}>
                    <input
                      type="checkbox" className="h-4 w-4 accent-accent" checked={openTables.includes(key)}
                      onChange={(event) => setOpenTables(event.target.checked ? [...openTables, key] : openTables.filter((item) => item !== key))}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </>
      )}
      <Problem>{error}</Problem>
      <div className="flex justify-end gap-2">
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button className="button-primary" disabled={busy || !field || !values.length}>{busy ? "Saving" : "Save"}</button>
      </div>
    </form>
  );
}

/** What a rule means for the tables it can't limit. */
function Reach({ rule, model }: { rule: ListedRule; model: Model }) {
  if (!findColumn(model, rule.table, rule.column)) {
    return <p className="text-sm text-warning">This field is gone or can&apos;t be read now, so this person gets a message instead of the data it limited.</p>;
  }
  const { outside } = ruleReach(model, rule.table);
  const open = outside.filter((item) => rule.openTables.includes(item.key));
  const closed = outside.filter((item) => !rule.openTables.includes(item.key));
  return (
    <p className="text-sm text-muted">
      {[open.length && `In full: ${named(open)}.`, closed.length && `Not on their own: ${named(closed)}.`].filter(Boolean).join(" ")}
    </p>
  );
}

type Props = { dataSourceId: string | null; database: string; model?: Model; problem?: string; rules: ListedRule[]; people: Person[] };

export function RowRules({ dataSourceId, database, model, problem, rules, people }: Props) {
  const router = useRouter();
  const { busy, error, run } = useRequest();
  /** "new", or the rule that is being changed. */
  const [editing, setEditing] = useState<string>();
  const [note, setNote] = useState<string>();

  const open = (id?: string) => {
    setEditing(id);
    setNote(undefined);
  };
  const done = (text: string) => {
    setEditing(undefined);
    setNote(text);
    router.refresh();
  };
  const remove = (rule: ListedRule) => {
    const others = rules.some((item) => item.id !== rule.id && item.person.email === rule.person.email);
    const after = others ? "Only their other rules will limit them then." : `They will then see every row of ${database} that their reports use.`;
    if (!confirm(`Remove the rule on ${fieldLabel(model, rule)} for ${rule.person.name}? ${after}`)) return;
    void run(async () => {
      await post(`/api/row-rules/${rule.id}`, undefined, "DELETE");
      done(`Removed the rule on ${fieldLabel(model, rule)} for ${rule.person.name}.`);
    });
  };

  return (
    <div className="space-y-4">
      <Link href="/databases" className="text-sm text-link hover:underline">All databases</Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Row rules in {database}</h1>
        {model && <button type="button" className="button-primary" onClick={() => open("new")}><Plus size={16} aria-hidden /> Add a rule</button>}
      </div>
      <p className="text-sm text-muted">
        A rule limits what one person sees, such as only the rows of their own region. It counts in every report on this database, for viewers and builders.
        People without a rule see everything in the reports they can open. With more than one rule, a row has to fit them all.
      </p>
      <Problem>{problem}</Problem>
      {editing === "new" && model && <RuleForm dataSourceId={dataSourceId} model={model} people={people} onDone={done} onCancel={() => open()} />}
      <Problem>{error}</Problem>
      {note && <p role="status" className="rounded-md bg-accent-soft px-3 py-2 text-sm">{note}</p>}
      {rules.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rules.map((rule) => editing === rule.id && model ? (
            <li key={rule.id} className="p-3"><RuleForm dataSourceId={dataSourceId} model={model} people={people} rule={rule} onDone={done} onCancel={() => open()} /></li>
          ) : (
            <li key={rule.id} className="flex items-center gap-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{rule.person.name} <span className="text-sm font-normal text-muted">{rule.person.email}</span></p>
                <p className="text-sm break-words">{fieldLabel(model, rule)} is {valuesText(model, rule)}</p>
                {model && <Reach rule={rule} model={model} />}
                {isAdmin(rule.person) && <p className="text-sm text-warning">An administrator can remove this rule, so it keeps nothing secret from them.</p>}
              </div>
              {model && findColumn(model, rule.table, rule.column) && (
                <button type="button" className="button" aria-label={`Change the rule on ${fieldLabel(model, rule)} for ${rule.person.name}`} onClick={() => open(rule.id)}><Pencil size={15} aria-hidden /> Change</button>
              )}
              <button type="button" className="icon-button" aria-label={`Remove the rule on ${fieldLabel(model, rule)} for ${rule.person.name}`} title="Remove" disabled={busy} onClick={() => remove(rule)}>
                <Trash2 size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No rules yet. Everyone sees every row in the reports they can open.</p>}
    </div>
  );
}
