import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { calculateTenderQualityMetrics } from "./tender-quality-metrics.js";

describe("calculateTenderQualityMetrics", () => {
  test("counts human acceptance, not automatic promotion", () => {
    const metrics = calculateTenderQualityMetrics([
      { recommendation: "PURSUE", status: "new", opportunityId: 101 },
      { recommendation: "CONSIDER", status: "saved", opportunityId: 102 },
      { recommendation: "SKIP", status: "saved", opportunityId: null },
      {
        recommendation: "SKIP",
        status: "dismissed",
        rawData: { feedback: { reason: "wrong_service" } },
      },
    ]);

    assert.equal(metrics.actionable, 2);
    assert.equal(metrics.accepted, 1);
    assert.equal(metrics.acceptedPerWeek, 0.25);
    assert.equal(metrics.acceptanceRate, 0.5);
    assert.deepEqual(metrics.dismissalReasons, { wrong_service: 1 });
  });
});
