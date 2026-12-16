import type { Model } from "@/modules/model/types";
import { ReportError } from "@/modules/query/formula";
import { getModel } from "@/modules/query/run";

import { isUnreachable, logError } from "./error-log";

type Loaded = { model: Model; problem?: undefined } | { model?: undefined; problem: string };

/** For pages: the fields of a database, or why there are none. One database that is down shouldn't look like a broken app. */
export async function loadModel(sourceId: string | null, route: string, fresh = false): Promise<Loaded> {
  try {
    return { model: await getModel(sourceId, fresh) };
  } catch (error) {
    if (error instanceof ReportError) return { problem: error.message };
    if (!isUnreachable(error)) throw error;
    const code = logError(error, `GET ${route}`);
    return { problem: `This database can't be reached. Try again in a moment. If it keeps happening, give your administrator this code: ${code}` };
  }
}
