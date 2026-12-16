import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { WelcomeFrame } from "@/components/app-header";
import { Designer } from "@/components/designer/designer";
import { isUnreachable, logError } from "@/http/error-log";
import { HttpError } from "@/http/errors";
import { currentPerson, pagePerson } from "@/http/session";
import { canBuild } from "@/modules/accounts/roles";
import { ReportError } from "@/modules/query/formula";
import { getModel } from "@/modules/query/run";
import { modelForReport } from "@/modules/query/viewer";
import { getReport } from "@/modules/reports/store";
import { builtInName, findSource } from "@/modules/sources/sources";

type Props = { params: Promise<{ id: string }> };

/** The report, or undefined when this person may not see it. */
const load = cache(async (id: string) => {
  const person = await currentPerson();
  if (!person || !z.uuid().safeParse(id).success) return undefined;
  try {
    return await getReport(person, id);
  } catch (error) {
    if (error instanceof HttpError) return undefined;
    throw error;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const report = await load((await params).id);
  return { title: report ? `${report.name} - Auralith` : "Auralith Report Builder" };
}

/** The fields to show, or why there are none. One database that is down shouldn't look like a broken app. */
async function loadModel(sourceId: string | null) {
  try {
    return { model: await getModel(sourceId) };
  } catch (error) {
    if (error instanceof ReportError) return { problem: error.message };
    if (!isUnreachable(error)) throw error;
    const code = logError(error, "GET /reports/[id]");
    return { problem: `The database this report reads from can't be reached. Try again in a moment. If it keeps happening, give your administrator this code: ${code}` };
  }
}

export default async function ReportPage({ params }: Props) {
  const { id } = await params;
  const person = await pagePerson(`/reports/${id}`);
  const report = await load(id);
  if (!report) notFound();
  const { name, definition, revision, access, dataSourceId } = report;
  const { model, problem } = await loadModel(dataSourceId);
  if (!model) {
    return (
      <WelcomeFrame title={name}>
        <p role="alert" className="mb-5 text-sm">{problem}</p>
        <Link href="/" className="button w-full">All reports</Link>
      </WelcomeFrame>
    );
  }
  const database = canBuild(person) ? { id: dataSourceId, name: dataSourceId ? (await findSource(dataSourceId)).name : builtInName() } : undefined;
  return (
    <Designer
      key={id} id={id} initial={{ name, definition }} revision={revision} access={access} database={database}
      initialModel={database ? model : modelForReport(model, definition)}
    />
  );
}
