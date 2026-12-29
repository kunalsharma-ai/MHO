// Payout level per segment (Kunal, 2026-12-29): patients and caregivers 20,000 points ($20), healthcare professionals
// 50,000 points ($50), at 1,000 points = $1. No database needed.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const k of ["MHO_PAYOUT_THRESHOLD", "MHO_PAYOUT_THRESHOLD_PATIENT", "MHO_PAYOUT_THRESHOLD_CAREGIVER", "MHO_PAYOUT_THRESHOLD_HCP", "MHO_POINTS_PER_USD"]) delete process.env[k];
const { thresholdFor, summarize, CONVERSION_RATE } = await import("../app/lib/points.js");

test("each segment has its own payout level, whatever spelling its category was saved with", () => {
    for (const c of ["patient", "Patient", "adult patient", "minor patient"]) assert.equal(thresholdFor(c), 20000, c);
    for (const c of ["care giver", "Caregiver", "caregivers"]) assert.equal(thresholdFor(c), 20000, c);
    for (const c of ["healthcare professional", "Healthcare Professionals", "professional"]) assert.equal(thresholdFor(c), 50000, c);
});

test("the levels are worth $20 and $50 at the default rate", () => {
    assert.equal(thresholdFor("patient") * CONVERSION_RATE, 20);
    assert.equal(thresholdFor("care giver") * CONVERSION_RATE, 20);
    assert.equal(thresholdFor("healthcare professional") * CONVERSION_RATE, 50);
});

test("the balance answer carries the member's own level", () => {
    assert.equal(summarize([], { category: "healthcare professional" }).threshold, 50000);
    assert.equal(summarize([], { category: "care giver" }).threshold, 20000);
});

test("a server can change one segment's level without touching the code", async () => {
    process.env.MHO_PAYOUT_THRESHOLD_HCP = "60000";
    const m = await import(`../app/lib/points.js?hcp=${Date.now()}`);
    assert.equal(m.thresholdFor("healthcare professional"), 60000);
    assert.equal(m.thresholdFor("patient"), 20000);
    delete process.env.MHO_PAYOUT_THRESHOLD_HCP;
});
