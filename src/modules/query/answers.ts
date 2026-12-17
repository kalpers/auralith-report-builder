import type { Database } from "@/modules/sources/engines/database";

/**
 * Answers kept for a short time, so opening a report again doesn't run every query again. Only in memory,
 * because they are report data. Whoever asks must have been checked first: this only compares the question.
 */
type Kept<Answer> = { at: number; database: Database; answer: Promise<Answer>; bytes: number; timer: NodeJS.Timeout };
type Rows = { rows: unknown[][] };

const MOST_BYTES = 100_000_000;
/** One large answer shouldn't push out all the others. */
const MOST_BYTES_EACH = MOST_BYTES / 10;

// `next dev` reloads modules, so the answers are kept on globalThis.
const store = globalThis as unknown as { auralithAnswers?: Map<string, Kept<Rows>> };
const answers = () => (store.auralithAnswers ??= new Map());

function drop(key: string, entry: Kept<Rows>) {
  clearTimeout(entry.timer);
  if (answers().get(key) === entry) answers().delete(key);
}

/** Roughly what the rows take in memory. */
const sizeOf = (rows: unknown[][]) =>
  rows.reduce((sum, row) => row.reduce<number>((bytes, cell) => bytes + 16 + (typeof cell === "string" ? cell.length * 2 : 0), sum + 32), 0);

/** Removes the oldest answers until the rest fits. */
function makeRoom() {
  let bytes = [...answers().values()].reduce((sum, entry) => sum + entry.bytes, 0);
  for (const [key, entry] of answers()) {
    if (bytes <= MOST_BYTES) return;
    bytes -= entry.bytes;
    drop(key, entry);
  }
}

type Question = {
  /** Belongs to one connection pool, so a database that was changed never gives the answers of the one before. */
  database: Database;
  /** Everything that decides the answer, with all values. */
  key: string;
  /** 0: never keep them. */
  minutes: number;
  /** In milliseconds. After a refresh, older answers won't do. */
  maxAge?: number;
};

/** Gives the kept answer, or reads it. People who ask the same at once share one query. `at` is when reading started. */
export async function keptAnswer<Answer extends Rows>({ database, key, minutes, maxAge = Infinity }: Question, read: () => Promise<Answer>): Promise<{ answer: Answer; at: number }> {
  const now = Date.now();
  if (!minutes) return { answer: await read(), at: now };
  const lifetime = minutes * 60_000;
  const kept = answers().get(key) as Kept<Answer> | undefined;
  const age = kept ? now - kept.at : Infinity;
  if (kept && kept.database === database && age >= 0 && age < lifetime && age <= maxAge) return { answer: await kept.answer, at: kept.at };

  if (kept) drop(key, kept);
  const entry: Kept<Answer> = { at: now, database, answer: read(), bytes: 0, timer: setTimeout(() => drop(key, entry), lifetime) };
  entry.timer.unref();
  answers().set(key, entry);
  entry.answer.then(
    ({ rows }) => {
      entry.bytes = sizeOf(rows);
      if (entry.bytes > MOST_BYTES_EACH) drop(key, entry);
      else makeRoom();
    },
    // A problem may be gone the next time.
    () => drop(key, entry),
  );
  return { answer: await entry.answer, at: now };
}
