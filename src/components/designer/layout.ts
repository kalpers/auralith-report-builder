import { PAGE_HEIGHT, PAGE_WIDTH } from "@/modules/reports/definition";

export type Rect = { x: number; y: number; w: number; h: number };
export type Guide = { axis: "x" | "y"; at: number };
/** Which sides a drag moves: all for a move, or any of n, e, s and w for a resize. */
export type Handle = "move" | "n" | "e" | "s" | "w" | "ne" | "nw" | "se" | "sw";

const GRID = 8;
const MARGIN = 16;
const PULL = 6;
const SMALLEST = { w: 96, h: 48 };

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Lines worth lining up with: the other visuals' sides and centers, and the page's margins and middle. */
function targets(others: Rect[], axis: "x" | "y") {
  const size = axis === "x" ? PAGE_WIDTH : PAGE_HEIGHT;
  const length = axis === "x" ? "w" : "h";
  return [MARGIN, size / 2, size - MARGIN, ...others.flatMap((rect) => [rect[axis], rect[axis] + rect[length] / 2, rect[axis] + rect[length]])];
}

/** Moves a side onto a nearby line, or onto the grid. `points` are the offsets of the sides that can meet a line. */
function snap(value: number, points: number[], lines: number[]): { value: number; line?: number } {
  let best: { value: number; line?: number } = { value: Math.round(value / GRID) * GRID };
  let nearest = PULL + 0.01;
  for (const point of points) {
    for (const line of lines) {
      const distance = Math.abs(value + point - line);
      if (distance < nearest) {
        nearest = distance;
        best = { value: line - point, line };
      }
    }
  }
  return best;
}

export function dragRect(start: Rect, handle: Handle, dx: number, dy: number, others: Rect[]): { rect: Rect; guides: Guide[] } {
  const guides: Guide[] = [];
  const rect = { ...start };
  for (const axis of ["x", "y"] as const) {
    const length = axis === "x" ? "w" : "h";
    const page = axis === "x" ? PAGE_WIDTH : PAGE_HEIGHT;
    const delta = axis === "x" ? dx : dy;
    const lines = targets(others, axis);
    const near = handle.includes(axis === "x" ? "w" : "n") && handle !== "move";
    const far = handle.includes(axis === "x" ? "e" : "s") && handle !== "move";
    let line: number | undefined;
    if (handle === "move") {
      const size = start[length];
      const result = snap(start[axis] + delta, [0, size / 2, size], lines);
      rect[axis] = clamp(result.value, 0, page - size);
      line = result.line;
    } else if (near) {
      const end = start[axis] + start[length];
      const result = snap(start[axis] + delta, [0], lines);
      rect[axis] = clamp(result.value, 0, end - SMALLEST[length]);
      rect[length] = end - rect[axis];
      line = result.line;
    } else if (far) {
      const result = snap(start[axis] + start[length] + delta, [0], lines);
      rect[length] = clamp(result.value - start[axis], SMALLEST[length], page - start[axis]);
      line = result.line;
    }
    if (line !== undefined) guides.push({ axis, at: line });
  }
  return { rect, guides };
}

/** Keeps a rectangle on the page, on the grid. */
export function place(rect: Rect): Rect {
  const w = Math.min(rect.w, PAGE_WIDTH);
  const h = Math.min(rect.h, PAGE_HEIGHT);
  const onGrid = (value: number) => Math.round(value / GRID) * GRID;
  return { w, h, x: clamp(onGrid(rect.x), 0, PAGE_WIDTH - w), y: clamp(onGrid(rect.y), 0, PAGE_HEIGHT - h) };
}

/** The first empty spot that fits, reading left to right. On a full page, a spot near the corner. */
export function findSpace(size: { w: number; h: number }, others: Rect[]): { x: number; y: number } {
  const free = (x: number, y: number) =>
    others.every((rect) => x + size.w + MARGIN <= rect.x || rect.x + rect.w + MARGIN <= x || y + size.h + MARGIN <= rect.y || rect.y + rect.h + MARGIN <= y);
  for (let y = MARGIN; y + size.h <= PAGE_HEIGHT - MARGIN; y += GRID) {
    for (let x = MARGIN; x + size.w <= PAGE_WIDTH - MARGIN; x += GRID) if (free(x, y)) return { x, y };
  }
  const step = (others.length % 8) * 24 + 40;
  return { x: step, y: step };
}
