import { test } from "node:test";
import assert from "node:assert/strict";
import { chartGroups } from "../lib/chart-groups";
const gdp = {
  name: "GDP",
  unit: "US$ billion",
  points: [{ label: "2024", value: 120 }],
};
const sectors = {
  name: "Sectors",
  unit: "% of GDP",
  points: [{ label: "Services", value: 50 }],
};
test("GDP amounts and sector shares never share a chart axis", () => {
  assert.deepEqual(chartGroups([gdp, sectors], "bar"), [[gdp], [sectors]]);
  assert.equal(
    chartGroups([gdp, { ...gdp, name: "Neighbour" }], "line").length,
    1,
  );
  assert.equal(
    chartGroups(
      [sectors, { ...sectors, points: [{ label: "2024", value: 3 }] }],
      "bar",
    ).length,
    2,
  );
});
test("scatter keeps its paired axes; separate pie series are all shown", () => {
  assert.equal(chartGroups([gdp, sectors], "scatter").length, 1);
  assert.equal(chartGroups([gdp, sectors], "pie").length, 2);
});
