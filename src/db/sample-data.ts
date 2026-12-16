import type { Sql } from "postgres";

/** A small made-up furniture seller. The same seed always gives the same data. */

const MONTHS = 24;

export function randomizer(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGIONS = [
  { name: "North", country: "Canada", weight: 18 },
  { name: "South", country: "United States", weight: 24 },
  { name: "East", country: "United States", weight: 30 },
  { name: "West", country: "United States", weight: 28 },
];
const CHANNELS = [
  { name: "Online", weight: 52 },
  { name: "Retail", weight: 30 },
  { name: "Wholesale", weight: 18 },
];
const SEGMENTS = [
  { name: "Consumer", weight: 60 },
  { name: "Small business", weight: 28 },
  { name: "Enterprise", weight: 12 },
];
const PRODUCTS: [category: string, name: string, price: number, cost: number][] = [
  ["Seating", "Alder task chair", 289, 148],
  ["Seating", "Birch lounge chair", 649, 342],
  ["Seating", "Cove sofa", 1490, 866],
  ["Seating", "Drift stool", 119, 52],
  ["Seating", "Ember bench", 329, 171],
  ["Desks", "Fjord standing desk", 899, 471],
  ["Desks", "Grove writing desk", 549, 268],
  ["Desks", "Harbor corner desk", 749, 402],
  ["Storage", "Inlet bookcase", 399, 188],
  ["Storage", "Juniper cabinet", 579, 301],
  ["Storage", "Knoll wall shelf", 99, 36],
  ["Storage", "Larch sideboard", 829, 455],
  ["Lighting", "Mesa floor lamp", 189, 71],
  ["Lighting", "Nook desk lamp", 79, 27],
  ["Lighting", "Orbit pendant", 219, 88],
  ["Decor", "Pine mirror", 149, 58],
  ["Decor", "Quill rug", 359, 162],
  ["Decor", "Reed planter", 59, 19],
];
const FIRST = ["Amber", "Bright", "Cedar", "Delta", "Evergreen", "Fox", "Golden", "Hill", "Iron", "Jade", "Kite", "Lake", "Maple", "North", "Oak", "Pearl", "Quiet", "River", "Silver", "Tall"];
const LAST = ["Studio", "Works", "House", "Office", "Supply", "Market", "Partners", "Goods", "Interiors", "Group"];
/** Furniture sells best late in the year. */
const SEASON = [0.86, 0.84, 0.95, 0.97, 1.0, 0.96, 0.92, 0.98, 1.05, 1.1, 1.28, 1.22];

const iso = (date: Date) => date.toISOString().slice(0, 10);
const round = (value: number) => Math.round(value * 100) / 100;

/** Makes the sample tables. `today` sets the end: the last full month before it. */
export async function loadSampleData(sql: Sql, today: Date) {
  const random = randomizer(20261216);
  const pick = <Item extends { weight: number }>(items: Item[]) => {
    let left = random() * items.reduce((sum, item) => sum + item.weight, 0);
    return items.findIndex((item) => (left -= item.weight) < 0);
  };
  const month = (offset: number) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));

  const calendar: { date: string; is_weekend: boolean }[] = [];
  for (let day = month(-MONTHS); day < month(0); day = new Date(day.getTime() + 86_400_000)) {
    calendar.push({ date: iso(day), is_weekend: day.getUTCDay() % 6 === 0 });
  }
  const customers = Array.from({ length: 600 }, (_, i) => ({
    id: i + 1,
    name: `${FIRST[i % 20]} ${LAST[Math.floor(i / 20) % 10]}${i >= 200 ? ` ${Math.floor(i / 200) + 1}` : ""}`,
    segment: SEGMENTS[pick(SEGMENTS)]!.name,
    region_id: pick(REGIONS) + 1,
  }));

  const orders: { id: number; order_date: string; customer_id: number; channel_id: number; is_returned: boolean }[] = [];
  const items: { id: number; order_id: number; product_id: number; quantity: number; unit_price: number; discount: number }[] = [];
  const spend: { id: number; spend_date: string; region_id: number; channel_id: number; amount: number }[] = [];
  for (let m = 0; m < MONTHS; m++) {
    const start = month(m - MONTHS);
    const days = (month(m - MONTHS + 1).getTime() - start.getTime()) / 86_400_000;
    const last = m === MONTHS - 1;
    // The last month has the season of the month before, so its dip stands out whatever the time of year.
    const season = SEASON[month(m - MONTHS - (last ? 1 : 0)).getUTCMonth()]!;
    const count = Math.round(1100 * (1 + m * 0.018) * season * (0.96 + random() * 0.08));
    for (let i = 0; i < count; i++) {
      const customer = customers[Math.floor(random() * customers.length)]!;
      const channel = pick(CHANNELS);
      // The story in the sample: in the last month, the West lost most of its wholesale orders.
      if (last && customer.region_id === 4 && channel === 2 && random() < 0.95) continue;
      const id = orders.length + 1;
      const date = iso(new Date(start.getTime() + Math.floor(random() * days) * 86_400_000));
      orders.push({ id, order_date: date, customer_id: customer.id, channel_id: channel + 1, is_returned: random() < 0.04 });
      const lines = 1 + Math.floor(random() * 3);
      for (let line = 0; line < lines; line++) {
        const product = Math.floor(random() * PRODUCTS.length);
        const quantity = channel === 2 ? 3 + Math.floor(random() * 8) : 1 + Math.floor(random() * 2);
        items.push({
          id: items.length + 1,
          order_id: id,
          product_id: product + 1,
          quantity,
          unit_price: PRODUCTS[product]![2],
          discount: channel === 2 ? 0.15 : random() < 0.2 ? 0.1 : 0,
        });
      }
    }
    for (let region = 0; region < REGIONS.length; region++) {
      for (let channel = 0; channel < CHANNELS.length; channel++) {
        const base = [5200, 2600, 1300][channel]! * (REGIONS[region]!.weight / 25);
        for (const day of [1, 15]) {
          spend.push({
            id: spend.length + 1,
            spend_date: iso(new Date(start.getTime() + (day - 1) * 86_400_000)),
            region_id: region + 1,
            channel_id: channel + 1,
            amount: round(base * (1 + m * 0.012) * (0.85 + random() * 0.3)),
          });
        }
      }
    }
  }

  await sql.begin(async (tx) => {
    await tx.unsafe(`
      drop schema if exists sales cascade;
      create schema sales;
      create table sales.calendar (date date primary key, is_weekend boolean not null);
      create table sales.regions (id int primary key, region text not null, country text not null);
      create table sales.channels (id int primary key, channel text not null);
      create table sales.products (
        id int primary key, category text not null, product text not null, unit_cost numeric(10, 2) not null);
      create table sales.customers (
        id int primary key, customer text not null, segment text not null,
        region_id int not null references sales.regions);
      create table sales.orders (
        id int primary key, order_date date not null references sales.calendar,
        customer_id int not null references sales.customers,
        channel_id int not null references sales.channels, is_returned boolean not null);
      create table sales.order_items (
        id int primary key, order_id int not null references sales.orders,
        product_id int not null references sales.products, quantity int not null,
        unit_price numeric(10, 2) not null, discount numeric(4, 2) not null);
      create table sales.marketing_spend (
        id int primary key, spend_date date not null references sales.calendar,
        region_id int not null references sales.regions,
        channel_id int not null references sales.channels, amount numeric(12, 2) not null);
    `);
    const insert = async (table: string, rows: Record<string, string | number | boolean>[]) => {
      for (let i = 0; i < rows.length; i += 4000) {
        await tx`insert into ${tx(`sales.${table}`)} ${tx(rows.slice(i, i + 4000))}`;
      }
    };
    await insert("calendar", calendar);
    await insert("regions", REGIONS.map((region, i) => ({ id: i + 1, region: region.name, country: region.country })));
    await insert("channels", CHANNELS.map((channel, i) => ({ id: i + 1, channel: channel.name })));
    await insert("products", PRODUCTS.map(([category, product, , cost], i) => ({ id: i + 1, category, product, unit_cost: cost })));
    await insert("customers", customers.map(({ name, ...customer }) => ({ ...customer, customer: name })));
    await insert("orders", orders);
    await insert("order_items", items);
    await insert("marketing_spend", spend);
    await tx.unsafe(`
      create index on sales.orders (order_date);
      create index on sales.orders (customer_id);
      create index on sales.order_items (order_id);
      create index on sales.order_items (product_id);
      create index on sales.marketing_spend (spend_date);
    `);
  });
  await sql.unsafe("analyze");
  return { orders: orders.length, items: items.length };
}
