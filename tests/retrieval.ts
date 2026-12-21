import assert from "node:assert/strict";
import { contextFor } from "@/lib/context";
import { indexCatalog, semanticScores } from "@/lib/semantic";
import type { Catalog, Field } from "@/lib/types";

// Each expected column has an opaque physical name. Queries and operator
// descriptions are deliberately different. No provider call or customer data.
const queries = [
  ["employee remuneration", "How much did we pay staff in wages?"],
  ["duration of inpatient stay", "How long were people hospitalized?"],
  ["aircraft departure delay", "Which flights took off late?"],
  ["vehicle fuel consumption", "How much gasoline did the trucks burn?"],
  ["university enrollment count", "How many students signed up for college?"],
  [
    "subscription cancellation percentage",
    "What fraction of subscribers churned?",
  ],
  [
    "industrial equipment downtime",
    "How long were factory machines out of service?",
  ],
  [
    "number of rejected loan applications",
    "How many borrowers were denied financing?",
  ],
  ["electrical energy usage", "How much power did we consume?"],
  ["agricultural crop yield", "What quantity did farmers harvest?"],
  ["shipment mass in kilograms", "How heavy were the parcels?"],
  ["water reservoir storage volume", "How much liquid was kept in the dam?"],
];
async function evaluate() {
  assert.ok(process.env.SEMANTIC_MODEL_DIR, "Configure the offline encoder");
  const descriptions = [
    "supplier invoice",
    "annual premium",
    "driver license",
    "shop floor",
    "academic course",
    "new registration",
    "supply order",
    "repair ticket",
    "medical equipment",
    "package delivery",
    "operating expense",
    "electrical supply",
    "facility opening",
    "insurance policy",
    "payroll department",
    "inspection visit",
  ];
  const measures = [
    "reference",
    "adjusted price",
    "approval count",
    "submission date",
    "distance",
    "total cost",
    "severity score",
    "estimated capacity",
  ];
  const fields: Field[] = Array.from({ length: 1024 }, (_, i) => ({
    name: "readings.x" + i,
    type: "number",
    meaning:
      descriptions[i % descriptions.length] +
      " " +
      measures[Math.floor(i / descriptions.length) % measures.length] +
      " " +
      (1 + Math.floor(i / 128)),
  }));
  const expected = queries.map(([meaning], i) => {
    const index = (i * 233 + 91) % fields.length;
    fields[index].meaning = meaning;
    return fields[index].name;
  });
  const catalog: Catalog = await indexCatalog({
    table: "readings",
    description: "",
    fields,
    refreshed: "",
    rows: null,
  });
  const signal = new AbortController().signal;
  const results: {
    query: string;
    expected: string;
    lexical: number | null;
    hybrid: number | null;
    ms: number;
  }[] = [];
  for (const [i, [, q]] of queries.entries()) {
    const start = performance.now();
    const scores = await semanticScores(catalog, q, signal);
    assert.ok(scores);
    const rank = (v?: number[]) => {
      const position = contextFor(q, catalog, undefined, v).fields.findIndex(
        (f) => f.name === expected[i],
      );
      return position === -1 ? null : position + 1;
    };
    results.push({
      query: q,
      expected: expected[i],
      lexical: rank(),
      hybrid: rank(scores),
      ms: Math.round(performance.now() - start),
    });
  }
  const counts = (key: "lexical" | "hybrid") =>
    [1, 5, 10, Infinity].map(
      (k) => results.filter((x) => x[key] !== null && x[key] <= k).length,
    );
  console.log(
    JSON.stringify(
      {
        model: catalog.index?.version,
        fields: fields.length,
        questions: queries.length,
        cutoffs: [1, 5, 10, "context"],
        lexical: counts("lexical"),
        hybrid: counts("hybrid"),
        results,
      },
      null,
      2,
    ),
  );
}
evaluate().catch(() => {
  console.error("Retrieval evaluation failed");
  process.exitCode = 1;
});
