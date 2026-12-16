import type { Sql } from "postgres";

import { randomizer } from "./sample-data";

/** A second made-up database: the help desk of the furniture seller. It shows reports on more than one database. */

const DAYS = 365;
const AGENTS = [["Ines", "Phone"], ["Jonas", "Phone"], ["Kofi", "Email"], ["Lena", "Email"], ["Mira", "Chat"], ["Noor", "Chat"]] as const;
const TOPICS = ["Delivery", "Damaged item", "Assembly", "Invoice", "Return"];
/** No foreign key says that tickets belong to these, as in many real databases. A link added in the app does. */
const DEPARTMENTS = [["Delivery", "Logistics"], ["Damaged item", "Logistics"], ["Assembly", "Product"], ["Invoice", "Finance"], ["Return", "Finance"]] as const;
const PRIORITIES = ["Low", "Normal", "Urgent"];

/** Makes the sample tables, for the year before `today`. */
export async function loadSampleSupport(sql: Sql, today: Date) {
  const random = randomizer(20261217);
  const oneOf = (count: number) => Math.floor(random() * count);
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);

  const tickets = Array.from({ length: 4200 }, (_, i) => {
    const priority = oneOf(10);
    const level = priority < 3 ? 0 : priority < 8 ? 1 : 2;
    const hours = Math.round((2 + random() * 60) * [1.4, 1, 0.4][level]! * 10) / 10;
    return {
      id: i + 1,
      opened_on: new Date(end - (DAYS - Math.floor((i / 4200) * DAYS)) * 86_400_000).toISOString().slice(0, 10),
      agent_id: 1 + oneOf(AGENTS.length),
      topic: TOPICS[oneOf(TOPICS.length)]!,
      priority: PRIORITIES[level]!,
      hours_to_solve: hours,
      // People who waited longer are less happy, and not everyone answers.
      rating: random() < 0.4 ? null : Math.max(1, 5 - Math.floor(hours / 22) - oneOf(2)),
    };
  });

  await sql.begin(async (tx) => {
    await tx.unsafe(`
      drop schema if exists support cascade;
      create schema support;
      create table support.agents (id int primary key, agent text not null, team text not null);
      create table support.tickets (
        id int primary key, opened_on date not null, agent_id int not null references support.agents,
        topic text not null, priority text not null, hours_to_solve numeric(6, 1) not null, rating int);
      create table support.departments (topic text not null, department text not null);
    `);
    await tx`insert into support.agents ${tx(AGENTS.map(([agent, team], i) => ({ id: i + 1, agent, team })))}`;
    await tx`insert into support.tickets ${tx(tickets)}`;
    await tx`insert into support.departments ${tx(DEPARTMENTS.map(([topic, department]) => ({ topic, department })))}`;
  });
  await sql.unsafe("analyze");
  return { tickets: tickets.length };
}
