import test from "node:test";
import assert from "node:assert/strict";
import { toDay } from "./cycle.js";
import { periodCountdownLabel, shiftCalendarDate } from "./calendar-date.js";

test("period countdown distinguishes today, upcoming estimates, and delays", () => {
  const today = toDay("2026-12-06");
  assert.equal(periodCountdownLabel(today, today), "astăzi");
  assert.equal(periodCountdownLabel(today + 1, today), "peste 1 zi");
  assert.equal(periodCountdownLabel(today + 15, today), "peste 15 zile");
  assert.equal(periodCountdownLabel(today - 1, today), "întârziere 1 zi");
  assert.equal(periodCountdownLabel(today - 5, today), "întârziere 5 zile");
  assert.equal(periodCountdownLabel(null, today), null);
});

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
