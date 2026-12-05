import test from "node:test";
import assert from "node:assert/strict";
import { toDay } from "./cycle.js";
import { shiftCalendarDate } from "./calendar-date.js";

test("calendar month navigation preserves the selected day across month and year boundaries", () => {
  const selected = toDay("2026-12-05");
  assert.equal(shiftCalendarDate(selected, 1), toDay("2027-01-05"));
  assert.equal(shiftCalendarDate(selected, -1), toDay("2026-11-05"));
  assert.equal(shiftCalendarDate(selected, 12), toDay("2027-12-05"));
});

test("calendar month navigation clamps to the last valid day in shorter months", () => {
  assert.equal(shiftCalendarDate(toDay("2026-03-31"), -1), toDay("2026-02-28"));
  assert.equal(shiftCalendarDate(toDay("2028-03-31"), -1), toDay("2028-02-29"));
});
