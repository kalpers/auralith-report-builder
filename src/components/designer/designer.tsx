"use client";

import {
  DndContext, DragOverlay, getClientRect, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent,
} from "@dnd-kit/core";
import { CopyPlus, File, Files, FilterX, Moon, Pencil, Play, Plus, Printer, Redo2, Share2, Sun, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import { LogoGlyph } from "@/components/logo";
import type { Access } from "@/modules/accounts/roles";
import type { Model } from "@/modules/model/types";
import { activeFilters, addField, addFilter, addToWell, newVisual, toDimension, visualFromField, type FieldItem, type VisualChoice, type WellName } from "@/modules/reports/build";
import {
  emptyPage, newId, PAGE_HEIGHT, PAGE_WIDTH, type Condition, type Filter, type Measure, type Page, type ReportDefinition, type Source, type Visual,
} from "@/modules/reports/definition";

import { AskBar } from "./ask-bar";
import { BuildPanel } from "./build-panel";
import { forgetData, post, refreshData } from "./data";
import { ExplainDialog, MeasureDialog, SqlDialog } from "./dialogs";
import { FieldList } from "./field-list";
import { newFilter } from "./filter-choice";
import { Freshness } from "./freshness";
import { findSpace, place, type Guide } from "./layout";
import { ShareDialog } from "./share-dialog";
import { Menu } from "./overlays";
import { PrintPages, PrintSheet } from "./print-pages";
import { isPrinting, onPrinting } from "./printing";
import { toggleTheme, useThemeName } from "./theme";
import { useReport, type Doc, type SaveStatus } from "./use-report";
import { VisualFrame } from "./visual-frame";

type Dragged =
  | { kind: "field"; item: FieldItem; label: string }
  | { kind: "chip"; well: WellName; index: number; label: string }
  | { kind: "type"; type: VisualChoice; label: string };
type Target = { to: "canvas" } | { to: "visual"; id: string; order: number } | { to: "well"; well: WellName } | { to: "filters"; scope: "visual" | "page"; group?: number };
type Open = { kind: "share" } | { kind: "measure"; measure?: Measure } | { kind: "sql" | "explain"; id: string };

/** Places are measured as they look. Otherwise the page counts at its full size, and reaches under the panels beside it. */
const MEASURING = { droppable: { measure: getClientRect } };

/** Wells and filter lists first, with a group before the list it is in, then the visual on top, then the page. */
const collide: CollisionDetection = (args) => {
  const rank = (id: string | number) => {
    const target = args.droppableContainers.find((item) => item.id === id)?.data.current as Target | undefined;
    if (target?.to === "canvas") return -1;
    if (target?.to === "visual") return target.order;
    return target?.to === "filters" && target.group !== undefined ? 1e6 + 1 : 1e6;
  };
  return pointerWithin(args).sort((a, b) => rank(b.id) - rank(a.id));
};

// Screens only, and never while printing: paper is often narrower than this, and keeps the designed layout.
const NARROW = "screen and (max-width: 860px)";
const useNarrow = () =>
  useSyncExternalStore(
    (listener) => {
      const query = matchMedia(NARROW);
      query.addEventListener("change", listener);
      const stop = onPrinting(listener, flushSync);
      return () => {
        query.removeEventListener("change", listener);
        stop();
      };
    },
    () => !isPrinting() && matchMedia(NARROW).matches,
    () => false,
  );

const ignore = () => {};

const PART_OF_DATA = "Your account only sees part of this data, so totals can differ from what others see.";
/** On paper, where the line above the page is left out. */
const LimitedNote = () => <p className="pointer-events-none absolute right-2 bottom-1 hidden text-xs text-muted print:block">{PART_OF_DATA}</p>;

const without = <Item,>(record: Record<string, Item>, id: string) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

type Props = {
  id: string; initial: Doc; revision: number; initialModel: Model; access: Access;
  /** Where the report gets its data. Only for builders. */
  database?: { id: string | null; name: string };
  /** Whether row rules hide part of the data from this person. */
  limited: boolean;
};

export function Designer({ id, initial, revision, initialModel, access, database, limited }: Props) {
  const { doc, status, reason, canUndo, canRedo, undo, redo, change } = useReport(id, initial, revision);
  const { definition } = doc;
  const router = useRouter();
  const [copying, setCopying] = useState(false);
  const { measures } = definition;
  const [model, setModel] = useState(initialModel);
  const [pageId, setPageId] = useState(definition.pages[0]!.id);
  const [chosenId, setChosenId] = useState<string>();
  const [viewing, setViewing] = useState(false);
  const [open, setOpen] = useState<Open>();
  const [dragged, setDragged] = useState<Dragged>();
  const [problem, setProblem] = useState<string>();
  const [printingAll, setPrintingAll] = useState(false);
  const stopPrintingAll = useCallback(() => setPrintingAll(false), []);
  const printTooSlow = useCallback(() => {
    setPrintingAll(false);
    setProblem("The pages took too long to load, so nothing was printed. Try printing one page at a time.");
  }, []);
  // What people do while looking at a report. It isn't saved with it.
  const [selections, setSelections] = useState<Record<string, Filter[]>>({});
  const [slicers, setSlicers] = useState<Record<string, Filter>>({});
  const [drills, setDrills] = useState<Record<string, Filter[]>>({});
  const narrow = useNarrow();
  const editing = access !== "view" && !viewing && !narrow;
  // The server only lets viewers ask for what a saved visual shows, so their requests say which one.
  const whole: Source | undefined = database && { dataSourceId: database.id };
  const sourceOn = (on: Page, visual: Visual): Source => whole ?? { reportId: id, pageId: on.id, visualId: visual.id };
  const sourceOf = (visual: Visual) => sourceOn(page, visual);
  const theme = useThemeName();
  const sheet = useRef<HTMLDivElement>(null);

  const page = definition.pages.find((item) => item.id === pageId) ?? definition.pages[0]!;
  const chosen = page.visuals.find((item) => item.id === chosenId);

  const changeDefinition = useCallback(
    (edit: (definition: ReportDefinition) => ReportDefinition, key?: string) => change((now) => ({ ...now, definition: edit(now.definition) }), key),
    [change],
  );
  const changePage = useCallback(
    (edit: (page: Page) => Page, key?: string) =>
      changeDefinition((now) => ({ ...now, pages: now.pages.map((item) => (item.id === page.id ? edit(item) : item)) }), key),
    [changeDefinition, page.id],
  );
  const changeVisual = (visualId: string, edit: (visual: Visual) => Visual, key?: string) => {
    changePage((now) => ({ ...now, visuals: now.visuals.map((item) => (item.id === visualId ? edit(item) : item)) }), key);
    // Other fields make an old selection or drill path meaningless.
    if (!key) clearState(visualId);
  };
  const clearState = (visualId: string) => {
    setSelections((now) => (visualId in now ? without(now, visualId) : now));
    setDrills((now) => (visualId in now ? without(now, visualId) : now));
  };
  const addVisual = (visual: Visual, at?: { x: number; y: number }) => {
    const added = { ...visual, ...place({ ...visual, ...(at ?? findSpace(visual, page.visuals)) }) };
    changePage((now) => ({ ...now, visuals: [...now.visuals, added] }));
    setChosenId(added.id);
  };
  const removeVisual = (visualId: string) => {
    changePage((now) => ({ ...now, visuals: now.visuals.filter((item) => item.id !== visualId) }));
    clearState(visualId);
    setSlicers((now) => without(now, visualId));
  };
  const duplicate = (visual: Visual) => addVisual({ ...visual, id: newId() }, { x: visual.x + 24, y: visual.y + 24 });

  const addClicked = (item: FieldItem) => {
    if (chosen && chosen.type !== "text") changeVisual(chosen.id, (now) => addField(model, now, item));
    else addVisual(visualFromField(model, item, { x: 0, y: 0 }));
  };

  /** What the rest of the page asks this visual to leave out. */
  const filtersOn = (on: Page, visual?: Visual): Condition[] => {
    const others = on.visuals.filter((item) => item.id !== visual?.id);
    return activeFilters([
      ...on.filters,
      ...others.flatMap((item) => (item.type === "slicer" && slicers[item.id] ? [slicers[item.id]!] : [])),
      ...others.flatMap((item) => selections[item.id] ?? []),
    ]);
  };
  const filtersFor = (visual?: Visual) => filtersOn(page, visual);
  const narrowed = page.visuals.some((item) => selections[item.id] || drills[item.id] || (slicers[item.id] && activeFilters([slicers[item.id]!]).length));

  const drop = (event: DragEndEvent) => {
    setDragged(undefined);
    const from = event.active.data.current as Dragged;
    const target = event.over?.data.current as Target | undefined;
    if (!target) return;

    if (target.to === "canvas" || (target.to === "visual" && from.kind === "type")) {
      const box = sheet.current!.getBoundingClientRect();
      const pointer = event.activatorEvent as PointerEvent;
      const scale = box.width / PAGE_WIDTH;
      const at = { x: (pointer.clientX + event.delta.x - box.left) / scale, y: (pointer.clientY + event.delta.y - box.top) / scale };
      const visual = from.kind === "type" ? newVisual(from.type, at) : from.kind === "field" ? visualFromField(model, from.item, at) : undefined;
      if (visual) addVisual(visual, { x: at.x - visual.w / 2, y: at.y - 20 });
    } else if (target.to === "visual" && from.kind === "field") {
      changeVisual(target.id, (now) => addField(model, now, from.item));
      setChosenId(target.id);
    } else if (target.to === "well" && chosen) {
      if (from.kind === "field") changeVisual(chosen.id, (now) => addToWell(model, now, target.well, from.item));
      if (from.kind === "chip") changeVisual(chosen.id, (now) => moveChip(now, from, target.well));
    } else if (target.to === "filters" && from.kind === "field") {
      const field = toDimension(model, from.item);
      if (!field) return setProblem("Only fields can be filters, not totals.");
      const add = (filters: Condition[]) => addFilter(filters, newFilter(model, field), target.group);
      if (target.scope === "page") changePage((now) => ({ ...now, filters: add(now.filters) }));
      else if (chosen) changeVisual(chosen.id, (now) => ({ ...now, filters: add(now.filters) }));
    }
  };
  const moveChip = (visual: Visual, from: Extract<Dragged, { kind: "chip" }>, to: WellName): Visual => {
    const source = visual[from.well][from.index];
    if (!source) return visual;
    if (from.well === to) {
      // Dropped in its own list: it goes last.
      const list = visual[to] as unknown[];
      return { ...visual, [to]: [...list.filter((_, i) => i !== from.index), source] };
    }
    const item: FieldItem =
      "type" in source && source.type === "measure" ? { kind: "measure", id: source.id }
      : "column" in source && source.column === "*" ? { kind: "rows", table: source.table }
      : { kind: "column", table: (source as { table: string }).table, column: (source as { column: string }).column };
    const added = addToWell(model, visual, to, item);
    return added === visual ? visual : { ...added, [from.well]: visual[from.well].filter((_, i) => i !== from.index) };
  };

  const refresh = async () => {
    try {
      setModel(await post<Model>("/api/model", { dataSourceId: database!.id }));
      refreshData();
      setProblem(undefined);
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  const copyReport = async () => {
    setCopying(true);
    try {
      const copy = await post<{ id: string }>(`/api/reports/${id}/copy`);
      router.push(`/reports/${copy.id}`);
    } catch (error) {
      setProblem((error as Error).message);
      setCopying(false);
    }
  };

  // Opening a report again asks the server, which knows how long answers may be kept.
  useEffect(() => forgetData, []);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, dialog, [contenteditable]")) return;
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (event.key === "Escape") {
        if (viewing) setViewing(false);
        else setChosenId(undefined);
      }
      if (!editing) return;
      if (command && key === "z") (event.shiftKey ? redo : undo)();
      else if (command && key === "y") redo();
      else if (command && key === "d" && chosen) duplicate(chosen);
      else if ((event.key === "Delete" || event.key === "Backspace") && chosen && !target.closest("aside")) removeVisual(chosen.id);
      else if (event.key.startsWith("Arrow") && chosen && target.closest("[data-visual], body") && !target.closest("aside, header, nav, [role=menu]")) {
        const step = event.shiftKey ? 40 : 8;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        changeVisual(chosen.id, (now) => ({ ...now, ...place({ ...now, x: now.x + dx, y: now.y + dy }) }), `nudge:${chosen.id}`);
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const subject = open && "id" in open ? page.visuals.find((item) => item.id === open.id) : undefined;

  const addPage = (copy?: Page) => {
    const number = definition.pages.length + 1;
    const added = copy ? { ...copy, id: newId(), name: `${copy.name} copy`.slice(0, 80), visuals: copy.visuals.map((item) => ({ ...item, id: newId() })) } : emptyPage(`Page ${number}`);
    changeDefinition((now) => ({ ...now, pages: [...now.pages, added] }));
    setPageId(added.id);
    setChosenId(undefined);
  };
  const removePage = () => {
    changeDefinition((now) => ({ ...now, pages: now.pages.filter((item) => item.id !== page.id) }));
    setPageId(definition.pages.find((item) => item.id !== page.id)!.id);
  };

  return (
    <DndContext id="designer" sensors={sensors} collisionDetection={collide} measuring={MEASURING} onDragStart={(event) => setDragged(event.active.data.current as Dragged)} onDragEnd={drop} onDragCancel={() => setDragged(undefined)}>
      <div className="relative flex h-dvh flex-col overflow-hidden print:block print:h-auto print:overflow-visible">
        <header className="no-print flex h-13 shrink-0 items-center gap-2 border-b border-line px-3">
          <Link href="/" aria-label="All reports" title="All reports" className="shrink-0 rounded-md"><LogoGlyph /></Link>
          {editing ? (
            <TextBox label="Report name" value={doc.name} max={120} className="w-48 text-sm font-semibold" onCommit={(name) => change((now) => ({ ...now, name }))} />
          ) : (
            <h1 className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">{doc.name}</h1>
          )}
          {editing && (
            <>
              <button type="button" className="icon-button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 size={17} aria-hidden /></button>
              <button type="button" className="icon-button" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}><Redo2 size={17} aria-hidden /></button>
              <SaveNote status={status} />
              <div className="flex min-w-0 flex-1 justify-center px-2">{whole && <AskBar source={whole} model={model} measures={measures} filters={activeFilters(page.filters)} onAdd={addVisual} />}</div>
            </>
          )}
          {narrowed && (
            <button type="button" className="button" onClick={() => { setSelections({}); setSlicers({}); setDrills({}); }}>
              <FilterX size={15} aria-hidden /> <span className="max-lg:hidden">Clear selections</span>
            </button>
          )}
          {definition.pages.length > 1 ? (
            <Menu
              label="Print or save as PDF" icon={<Printer size={17} aria-hidden />}
              items={[
                { label: "This page", icon: <File size={15} aria-hidden />, onSelect: () => window.print() },
                { label: `All ${definition.pages.length} pages`, icon: <Files size={15} aria-hidden />, onSelect: () => setPrintingAll(true) },
              ]}
            />
          ) : (
            <button type="button" className="icon-button" aria-label="Print or save as PDF" title="Print or save as PDF" onClick={() => window.print()}><Printer size={17} aria-hidden /></button>
          )}
          {database && (
            // The server copies what is saved, so this waits for the latest changes.
            <button type="button" className="icon-button" aria-label="Make a copy of this report" title="Make a copy of this report" disabled={copying || status !== "saved"} onClick={() => void copyReport()}><CopyPlus size={17} aria-hidden /></button>
          )}
          <button type="button" className="icon-button" aria-label={theme === "dark" ? "Use light colors" : "Use dark colors"} title={theme === "dark" ? "Use light colors" : "Use dark colors"} onClick={toggleTheme} suppressHydrationWarning>
            {theme === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
          </button>
          {access === "owner" && (
            <button type="button" className="button" onClick={() => setOpen({ kind: "share" })}><Share2 size={15} aria-hidden /> <span className="max-lg:hidden">Share</span></button>
          )}
          {!narrow && access !== "view" && (
            <button type="button" className="button-primary" onClick={() => setViewing(!viewing)}>
              {viewing ? <Pencil size={15} aria-hidden /> : <Play size={15} aria-hidden />} {viewing ? "Edit" : "Present"}
            </button>
          )}
        </header>

        {limited && <p className="no-print bg-accent-soft px-4 py-1.5 text-sm">{PART_OF_DATA}</p>}
        {reason && <p role="alert" className="bg-warning-soft px-4 py-2 text-sm text-warning">{reason}</p>}
        {(status === "conflict" || problem) && (
          <p role="alert" className="no-print flex items-center justify-between gap-4 bg-warning-soft px-4 py-2 text-sm text-warning">
            {status === "conflict" ? "This report was changed in another window, so your latest changes here aren't saved." : problem}
            <button type="button" className="button" onClick={() => (status === "conflict" ? location.reload() : setProblem(undefined))}>{status === "conflict" ? "Load the newer report" : "Dismiss"}</button>
          </p>
        )}

        <div className="flex min-h-0 flex-1 print:block">
          {editing && database && <FieldList database={database.name} model={model} measures={measures} onAdd={addClicked} onMeasure={(measure) => setOpen({ kind: "measure", measure })} onRefresh={refresh} />}
          <div className="flex min-w-0 flex-1 flex-col print:block">
            {printingAll ? (
              // In place of the page on screen, so no visual is ever on the page twice.
              <PrintPages onDone={stopPrintingAll} onTooSlow={printTooSlow} onCancel={stopPrintingAll}>
                {definition.pages.map((each) => (
                  <PrintSheet key={each.id}>
                    {each.visuals.map((visual, order) => (
                      <VisualFrame
                        key={visual.id} visual={visual} model={model} measures={measures} filters={filtersOn(each, visual)} drill={drills[visual.id] ?? []}
                        source={sourceOn(each, visual)} selection={selections[visual.id]} slicer={slicers[visual.id]} editing={false} stacked={false} chosen={false}
                        order={order} scale={1} others={[]}
                        onChoose={ignore} onGuides={ignore} onMove={ignore} onSelect={ignore} onClearSelection={ignore} onSlicer={ignore}
                        onDrill={ignore} onExplain={ignore} onShowSql={ignore} onDuplicate={ignore} onDelete={ignore}
                      />
                    ))}
                    {limited && <LimitedNote />}
                  </PrintSheet>
                ))}
              </PrintPages>
            ) : (
            <Canvas sheet={sheet} editing={editing} stacked={narrow} empty={!page.visuals.length} onBackground={() => setChosenId(undefined)} note={limited && <LimitedNote />}>
              {(scale, setGuides) =>
                (narrow ? [...page.visuals].sort((a, b) => a.y - b.y || a.x - b.x) : page.visuals).map((visual, order) => (
                  <VisualFrame
                    key={visual.id} visual={visual} model={model} measures={measures} filters={filtersFor(visual)} drill={drills[visual.id] ?? []}
                    source={sourceOf(visual)} selection={selections[visual.id]} slicer={slicers[visual.id]} editing={editing} stacked={narrow} chosen={visual.id === chosenId}
                    order={order} scale={scale} others={page.visuals.filter((item) => item.id !== visual.id)}
                    onChoose={() => setChosenId(visual.id)}
                    onGuides={setGuides}
                    onMove={(rect) => changePage((now) => ({ ...now, visuals: now.visuals.map((item) => (item.id === visual.id ? { ...item, ...rect } : item)) }))}
                    onSelect={(filters) => setSelections((now) => (JSON.stringify(now[visual.id]) === JSON.stringify(filters) ? without(now, visual.id) : { ...now, [visual.id]: filters }))}
                    onClearSelection={() => setSelections((now) => without(now, visual.id))}
                    onSlicer={(filter) => setSlicers((now) => ({ ...now, [visual.id]: filter }))}
                    onDrill={(drill) => {
                      setDrills((now) => (drill.length ? { ...now, [visual.id]: drill } : without(now, visual.id)));
                      setSelections((now) => without(now, visual.id));
                    }}
                    onExplain={() => setOpen({ kind: "explain", id: visual.id })}
                    onShowSql={() => setOpen({ kind: "sql", id: visual.id })}
                    onDuplicate={() => duplicate(visual)}
                    onDelete={() => removeVisual(visual.id)}
                  />
                ))
              }
            </Canvas>
            )}
            <div className="no-print flex h-10 shrink-0 items-center border-t border-line">
            <nav aria-label="Pages" className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-3">
              {definition.pages.map((item) =>
                item.id === page.id && editing ? (
                  <TextBox
                    key={item.id} label="Page name" value={item.name} max={80} className="w-36 shrink-0 bg-accent-soft text-center text-sm font-medium"
                    onCommit={(name) => changePage((now) => ({ ...now, name }))}
                  />
                ) : (
                  <button
                    key={item.id} type="button" aria-current={item.id === page.id ? "page" : undefined}
                    className={`h-7 shrink-0 rounded-md px-3 text-sm ${item.id === page.id ? "bg-accent-soft font-medium" : "text-muted hover:bg-hover"}`}
                    onClick={() => { setPageId(item.id); setChosenId(undefined); }}
                  >
                    {item.name}
                  </button>
                ),
              )}
              {editing && (
                <>
                  <button type="button" className="icon-button h-7 w-7" aria-label="Add a page" title="Add a page" disabled={definition.pages.length >= 30} onClick={() => addPage()}><Plus size={15} aria-hidden /></button>
                  <button type="button" className="icon-button h-7 w-7" aria-label="Copy this page" title="Copy this page" disabled={definition.pages.length >= 30} onClick={() => addPage(page)}><CopyPlus size={15} aria-hidden /></button>
                  <button type="button" className="icon-button h-7 w-7" aria-label="Delete this page" title="Delete this page" disabled={definition.pages.length === 1} onClick={removePage}><Trash2 size={15} aria-hidden /></button>
                </>
              )}
            </nav>
            <Freshness />
            </div>
          </div>
          {editing && whole && (
            <BuildPanel
              source={whole}
              key={chosen?.id ?? page.id} model={model} measures={measures} page={page} visual={chosen}
              onVisual={(edit, key) => chosen && changeVisual(chosen.id, edit, key)} onPage={changePage} onNew={(type) => addVisual(newVisual(type, { x: 0, y: 0 }))}
            />
          )}
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {dragged && <div className="inline-flex w-max max-w-56 cursor-grabbing items-center truncate rounded-md border border-accent bg-raised px-3 py-1.5 text-sm font-medium shadow-lg">{dragged.label}</div>}
      </DragOverlay>

      {open?.kind === "measure" && whole && (
        <MeasureDialog
          source={whole} model={model} measures={measures} measure={open.measure} onClose={() => setOpen(undefined)}
          onSave={(measure) => {
            const before = open.measure?.name;
            changeDefinition((now) => ({ ...now, measures: saveMeasure(now.measures, measure, before) }));
            setOpen(undefined);
          }}
          onDelete={(measure) => {
            changeDefinition((now) => ({
              ...now,
              measures: now.measures.filter((item) => item.id !== measure.id),
              pages: now.pages.map((item) => ({
                ...item,
                visuals: item.visuals.map((visual) => ({ ...visual, values: visual.values.filter((value) => value.type !== "measure" || value.id !== measure.id) })),
              })),
            }));
            setOpen(undefined);
          }}
        />
      )}
      {open?.kind === "share" && <ShareDialog reportId={id} onClose={() => setOpen(undefined)} />}
      {open?.kind === "sql" && subject && <SqlDialog source={sourceOf(subject)} model={model} measures={measures} visual={subject} drill={drills[subject.id] ?? []} filters={filtersFor(subject)} onClose={() => setOpen(undefined)} />}
      {open?.kind === "explain" && subject && (
        <ExplainDialog
          source={sourceOf(subject)}
          model={model} measures={measures} visual={subject} drill={drills[subject.id] ?? []} filters={filtersFor(subject)} selection={selections[subject.id]}
          onAdd={editing ? (visual) => { addVisual(visual); setOpen(undefined); } : undefined} onClose={() => setOpen(undefined)}
        />
      )}
    </DndContext>
  );
}

/** Saves a measure. A new name is also put into the formulas that use the old one. */
function saveMeasure(measures: Measure[], measure: Measure, before?: string): Measure[] {
  if (before === undefined) return [...measures, measure];
  return measures.map((item) => {
    if (item.id === measure.id) return measure;
    const formula = item.formula.replace(/\[([^\]]+)\]/g, (text, name: string) => (name.trim().toLowerCase() === before.trim().toLowerCase() ? `[${measure.name}]` : text));
    return formula === item.formula ? item : { ...item, formula };
  });
}

function SaveNote({ status }: { status: SaveStatus }) {
  const text = { saved: "Saved", saving: "Saving", error: "Not saved, trying again", conflict: "Not saved", refused: "Not saved" }[status];
  return <span role="status" className={`shrink-0 text-xs ${["error", "conflict", "refused"].includes(status) ? "text-danger" : "text-muted"}`}>{text}</span>;
}

/** A name that is edited in place. It is kept on Enter or on leaving the box, and can't be empty. */
function TextBox({ label, value, max, className, onCommit }: { label: string; value: string; max: number; className: string; onCommit: (value: string) => void }) {
  const commit = (element: HTMLInputElement) => {
    const text = element.value.trim();
    if (text && text !== value) onCommit(text);
    else element.value = value;
  };
  return (
    <input
      key={value} defaultValue={value} aria-label={label} title={label} maxLength={max}
      className={`h-7 rounded-md border border-transparent px-2 hover:border-line focus:bg-canvas ${className}`}
      onBlur={(event) => commit(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.currentTarget.value = value;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

type CanvasProps = {
  sheet: React.RefObject<HTMLDivElement | null>;
  editing: boolean;
  stacked: boolean;
  empty: boolean;
  onBackground: () => void;
  note: React.ReactNode;
  children: (scale: number, setGuides: (guides: Guide[]) => void) => React.ReactNode;
};

/** The page. It is laid out at one size and scaled to the room there is. */
function Canvas({ sheet, editing, stacked, empty, onBackground, note, children }: CanvasProps) {
  const [scale, setScale] = useState(0);
  const [guides, setGuides] = useState<Guide[]>([]);
  const room = useRef<HTMLDivElement>(null);
  const { setNodeRef, isOver } = useDroppable({ id: "canvas", data: { to: "canvas" }, disabled: !editing });

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setScale(Math.min(width / PAGE_WIDTH, height / PAGE_HEIGHT));
    });
    observer.observe(room.current!);
    return () => observer.disconnect();
  }, []);

  if (stacked) {
    return (
      <div ref={room} className="min-h-0 flex-1 overflow-y-auto bg-sidebar p-3">
        <div className="flex flex-col gap-3">{children(1, setGuides)}</div>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 bg-sidebar p-4 print:bg-transparent print:p-0" onPointerDown={onBackground}>
      <div ref={room} className="flex h-full w-full items-center justify-center print:block print:h-auto">
        <div ref={sheet} style={{ width: PAGE_WIDTH * scale, height: PAGE_HEIGHT * scale }} className="shrink-0 print:h-auto! print:w-auto!">
          <div
            ref={setNodeRef}
            style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT, transform: `scale(${scale})`, visibility: scale ? "visible" : "hidden" }}
            className={`relative origin-top-left overflow-hidden rounded-lg bg-canvas shadow-sm print-sheet print:shadow-none ${isOver ? "outline-2 outline-accent outline-dashed" : "outline-1 outline-line"} print:outline-none`}
          >
            {children(scale || 1, setGuides)}
            {note}
            {guides.map((guide) => (
              <span key={guide.axis} aria-hidden className="pointer-events-none absolute z-50 bg-accent" style={guide.axis === "x" ? { left: guide.at, top: 0, bottom: 0, width: 1 } : { top: guide.at, left: 0, right: 0, height: 1 }} />
            ))}
            {empty && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
                <p className="text-xl font-semibold tracking-tight">{editing ? "Drag a field here" : "This page is empty"}</p>
                {editing && <p className="max-w-sm text-muted">Auralith picks a chart that suits it. Drop more fields on the chart to build it up, or describe what you want in the box above.</p>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
