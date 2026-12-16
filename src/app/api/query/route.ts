import { signedInWithBody } from "@/http/json";
import { HttpError } from "@/http/errors";
import { canBuild } from "@/modules/accounts/roles";
import { runQuery } from "@/modules/query/run";
import { limitToReport } from "@/modules/query/viewer";
import { querySchema, sourceSchema } from "@/modules/reports/definition";
import { getReport } from "@/modules/reports/store";

const schema = querySchema.extend({ source: sourceSchema.optional() });

export const POST = (request: Request) =>
  signedInWithBody(request, schema, async ({ source, ...spec }, person) => {
    if (canBuild(person)) return runQuery(spec);
    if (!source) throw new HttpError(403, "Your account can only open reports that are shared with it.");
    const { definition } = await getReport(person, source.reportId);
    const { filters, measures } = limitToReport(definition, source, spec);
    // Viewers see results, not how the database is laid out.
    return { ...(await runQuery({ ...spec, filters, measures })), sql: "", params: [] };
  });
