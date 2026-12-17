import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { WelcomeFrame } from "@/components/app-header";
import { Designer } from "@/components/designer/designer";
import { HttpError } from "@/http/errors";
import { loadModel } from "@/http/load-model";
import { currentPerson, pagePerson } from "@/http/session";
import { canBuild } from "@/modules/accounts/roles";
import { modelForReport } from "@/modules/query/viewer";
import { getReport } from "@/modules/reports/store";
import { rulesFor } from "@/modules/sources/row-rules";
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

export default async function ReportPage({ params }: Props) {
  const { id } = await params;
  const person = await pagePerson(`/reports/${id}`);
  const report = await load(id);
  if (!report) notFound();
  const { name, definition, revision, access, dataSourceId } = report;
  const { model, problem } = await loadModel(dataSourceId, "/reports/[id]");
  if (!model) {
    return (
      <WelcomeFrame title={name}>
        <p role="alert" className="mb-5 text-sm">{problem}</p>
        <Link href="/" className="button w-full">All reports</Link>
      </WelcomeFrame>
    );
  }
  const database = canBuild(person) ? { id: dataSourceId, name: dataSourceId ? (await findSource(dataSourceId)).name : builtInName() } : undefined;
  const limited = (await rulesFor(person, dataSourceId)).length > 0;
  return (
    <Designer
      key={id} id={id} initial={{ name, definition }} revision={revision} access={access} database={database} limited={limited}
      initialModel={database ? model : modelForReport(model, definition)}
    />
  );
}
