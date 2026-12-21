import type { DatasetSpec, VisualSpec } from "./objective";

// Validate every visual specification against its referenced dataset so charts
// can never reference missing columns, invalid ranges, or executable content.
export function validateVisuals(
  visuals: VisualSpec[],
  datasets: DatasetSpec[],
): { visuals: VisualSpec[]; errors: string[] } {
  const byId = new Map(datasets.map((d) => [d.id, d]));
  const valid: VisualSpec[] = [];
  const errors: string[] = [];
  for (const v of visuals) {
    if (v.type === "none") continue;
    const ds = byId.get(v.datasetId);
    if (!ds) {
      errors.push(`Visual ${v.id} references missing dataset ${v.datasetId}.`);
      continue;
    }
    const cols = new Set(ds.columns.map((c) => c.key));
    const required = [
      v.xField,
      v.yField,
      v.secondaryYField,
      v.seriesField,
      v.lowField,
      v.highField,
      v.predictedField,
      v.expectedField,
      v.flaggedField,
      v.countField,
      v.q1Field,
      v.medianField,
      v.q3Field,
      v.minField,
      v.maxField,
    ].filter((k): k is string => Boolean(k));
    const missing = required.filter((k) => !cols.has(k));
    if (missing.length) {
      errors.push(
        `Visual ${v.id} references missing columns: ${missing.join(", ")}.`,
      );
      continue;
    }
    if (!ds.rows.length) {
      errors.push(`Visual ${v.id} references empty dataset ${v.datasetId}.`);
      continue;
    }
    if (!byId.has(v.tableFallbackId)) {
      errors.push(
        `Visual ${v.id} references missing table fallback ${v.tableFallbackId}.`,
      );
      continue;
    }
    const numericValues = ds.rows
      .map((r) => r[v.yField])
      .filter((x): x is number => typeof x === "number");
    if (
      numericValues.length &&
      numericValues.some((n) => !Number.isFinite(n))
    ) {
      errors.push(`Visual ${v.id} contains non-finite numeric values.`);
      continue;
    }
    if (v.lowField && v.highField) {
      const badInterval = ds.rows.some((r) => {
        const lo = r[v.lowField!],
          hi = r[v.highField!],
          val = r[v.yField];
        if (typeof lo !== "number" || typeof hi !== "number") return false;
        if (typeof val !== "number") return false;
        return lo > val + 1e-6 || hi < val - 1e-6 || lo > hi;
      });
      if (badInterval) {
        errors.push(`Visual ${v.id} contains inverted interval bounds.`);
        continue;
      }
    }
    const zeroBaseline = [
      "bar",
      "horizontal_bar",
      "stacked_bar",
      "error_bar",
    ].includes(v.type)
      ? true
      : v.zeroBaseline;
    valid.push({ ...v, zeroBaseline });
  }
  return { visuals: valid, errors };
}
