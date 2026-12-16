import type { Dimension, Measure, ReportDefinition, Value, Visual } from "./definition";

const field = (table: string, column: string, grain?: Dimension["grain"]): Dimension => ({
  table: `sales.${table}`,
  column,
  ...(grain && { grain }),
});

const month = field("calendar", "date", "month");
const region = field("regions", "region");
const channel = field("channels", "channel");
const category = field("products", "category");

export const sampleMeasures: Measure[] = [
  { id: "revenue", name: "Revenue", format: "usd", formula: "SUM(order_items.quantity * order_items.unit_price * (1 - order_items.discount))" },
  { id: "cost", name: "Cost of goods", format: "usd", formula: "SUM(order_items.quantity * products.unit_cost)" },
  { id: "margin", name: "Gross margin", format: "percent", formula: "([Revenue] - [Cost of goods]) / [Revenue]" },
  { id: "orders", name: "Orders", format: "number", formula: "COUNT_DISTINCT(order_items.order_id)" },
  { id: "aov", name: "Average order value", format: "usd", formula: "[Revenue] / [Orders]" },
  { id: "spend", name: "Marketing spend", format: "usd", formula: "SUM(marketing_spend.amount)" },
  { id: "return", name: "Revenue per marketing dollar", format: "usd", formula: "[Revenue] / [Marketing spend]" },
];

const measure = (id: string): Value => ({ type: "measure", id });

const visual = (
  id: string,
  type: Visual["type"],
  [x, y, w, h]: [number, number, number, number],
  rest: Partial<Visual>,
): Visual => ({ id, type, x, y, w, h, category: [], series: [], values: [], filters: [], sort: "auto", stacked: true, ...rest });

export const sampleReport = (): ReportDefinition => ({
  version: 1,
  measures: sampleMeasures,
  pages: [
    {
      id: "overview",
      name: "Sales overview",
      filters: [],
      visuals: [
        visual("channel", "slicer", [16, 16, 232, 152], { category: [channel] }),
        visual("kpi1", "card", [264, 16, 240, 152], { values: [measure("revenue")], category: [month] }),
        visual("kpi2", "card", [520, 16, 240, 152], { values: [measure("orders")], category: [month] }),
        visual("kpi3", "card", [776, 16, 240, 152], { values: [measure("aov")], category: [month] }),
        visual("kpi4", "card", [1032, 16, 232, 152], { values: [measure("margin")], category: [month] }),
        visual("trend", "line", [16, 184, 744, 256], { title: "Revenue by region", category: [month], series: [region], values: [measure("revenue")] }),
        visual("category", "bar", [776, 184, 488, 256], {
          title: "Revenue by category, then product",
          category: [category, field("products", "product")],
          values: [measure("revenue")],
        }),
        visual("mix", "column", [16, 456, 616, 248], {
          title: "Channel mix by quarter",
          category: [field("calendar", "date", "quarter")],
          series: [channel],
          values: [measure("revenue")],
        }),
        visual("matrix", "matrix", [648, 456, 616, 248], { title: "Gross margin", category: [category], series: [region], values: [measure("margin")] }),
      ],
    },
    {
      id: "marketing",
      name: "Marketing",
      filters: [],
      visuals: [
        visual("m1", "card", [16, 16, 304, 152], { values: [measure("spend")], category: [month] }),
        visual("m2", "card", [336, 16, 304, 152], { values: [measure("return")], category: [month] }),
        visual("m3", "slicer", [656, 16, 608, 152], { category: [field("calendar", "date", "day")] }),
        visual("m4", "column", [16, 184, 624, 256], { title: "Marketing spend by channel", category: [month], series: [channel], values: [measure("spend")] }),
        visual("m5", "bar", [656, 184, 608, 256], { title: "Revenue per marketing dollar, by region", category: [region], values: [measure("return")] }),
        visual("m6", "table", [16, 456, 1248, 248], {
          title: "Spend and revenue together",
          category: [region, channel],
          values: [measure("spend"), measure("revenue"), measure("return")],
        }),
      ],
    },
  ],
});
