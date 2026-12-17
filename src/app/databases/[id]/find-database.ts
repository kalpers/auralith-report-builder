import { notFound } from "next/navigation";
import { z } from "zod";

import { HttpError } from "@/http/errors";
import { BUILT_IN } from "@/modules/sources/rules";
import { builtInName, findSource } from "@/modules/sources/sources";

/** The database in the address of a page. Its `sourceId` is empty for the one in .env. */
export async function findDatabase(id: string): Promise<{ sourceId: string | null; name: string }> {
  if (id === BUILT_IN) return { sourceId: null, name: builtInName() ?? notFound() };
  if (!z.uuid().safeParse(id).success) notFound();
  try {
    return { sourceId: id, name: (await findSource(id)).name };
  } catch (error) {
    if (error instanceof HttpError) notFound();
    throw error;
  }
}
