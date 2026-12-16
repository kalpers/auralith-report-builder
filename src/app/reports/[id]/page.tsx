import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { Designer } from "@/components/designer/designer";
import { HttpError } from "@/http/errors";
import { currentPerson, pagePerson } from "@/http/session";
import { canBuild } from "@/modules/accounts/roles";
import { getModel } from "@/modules/query/run";
import { modelForReport } from "@/modules/query/viewer";
import { getReport } from "@/modules/reports/store";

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
  const model = await getModel();
  const builder = canBuild(person);
  const { name, definition, revision, access } = report;
  return (
    <Designer
      key={id} id={id} initial={{ name, definition }} revision={revision} access={access} builder={builder}
      initialModel={builder ? model : modelForReport(model, definition)}
    />
  );
}
