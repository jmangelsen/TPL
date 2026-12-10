import assert from "node:assert/strict";
import { classifyStress, servedLoadDrop } from "../../src/lib/gridStress.ts";

const normal = classifyStress({ demandMw: 80, priorYearPeakMw: 100, iso: "none" });
assert.equal(normal.level, "normal");
assert.ok(normal.pctOfPeak != null && normal.pctOfPeak < 0.9);

const tight = classifyStress({ demandMw: 90, priorYearPeakMw: 100, iso: "none" });
assert.equal(tight.level, "tight");

const stillTight = classifyStress({ demandMw: 96.9, priorYearPeakMw: 100, iso: "none" });
assert.equal(stillTight.level, "tight");

const emergency = classifyStress({ demandMw: 97, priorYearPeakMw: 100, iso: "none" });
assert.equal(emergency.level, "emergency");

const isoWins = classifyStress({ demandMw: 40, priorYearPeakMw: 100, iso: "emergency" });
assert.equal(isoWins.level, "emergency");

const missing = classifyStress({ demandMw: null, priorYearPeakMw: 100, iso: "none" });
assert.equal(missing.level, "unknown");
assert.equal(missing.pctOfPeak, null);

const zeroIsMissing = classifyStress({ demandMw: 0, priorYearPeakMw: 100, iso: "none" });
assert.equal(zeroIsMissing.level, "unknown");
assert.equal(zeroIsMissing.pctOfPeak, null);

const advisory = classifyStress({ demandMw: 50, priorYearPeakMw: 100, iso: "advisory" });
assert.equal(advisory.level, "tight");

const unchecked = classifyStress({ demandMw: 50, priorYearPeakMw: 100, iso: "unknown" });
assert.equal(unchecked.level, "unknown");

assert.equal(servedLoadDrop({ demandMw: 70, sameHourMedianMw: 100, heatOrColdAlert: true }), true);
assert.equal(servedLoadDrop({ demandMw: 70, sameHourMedianMw: 100, heatOrColdAlert: false }), false);
assert.equal(servedLoadDrop({ demandMw: 90, sameHourMedianMw: 100, heatOrColdAlert: true }), false);
assert.equal(servedLoadDrop({ demandMw: 70, sameHourMedianMw: null, heatOrColdAlert: true }), null);
assert.equal(servedLoadDrop({ demandMw: 0, sameHourMedianMw: 100, heatOrColdAlert: true }), null);

console.log("grid stress self-check ok");
