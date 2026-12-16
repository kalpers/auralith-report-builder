import { signedInWithBody } from "@/http/json";
import { HttpError } from "@/http/errors";
import { canBuild } from "@/modules/accounts/roles";
import { explain, explainSchema } from "@/modules/query/explain";
import { limitToReport } from "@/modules/query/viewer";
import { getReport } from "@/modules/reports/store";

export const POST = (request: Request) =>
  signedInWithBody(request, explainSchema, async ({ source, ...input }, person) => {
    if (canBuild(person)) return explain(input);
    if (!source) throw new HttpError(403, "Your account can only open reports that are shared with it.");
    const { definition } = await getReport(person, source.reportId);
    const { filters, measures, fields } = limitToReport(definition, source, { dimensions: [input.field], values: [input.value], filters: input.filters });
    return explain({ ...input, filters, measures }, fields);
  });
