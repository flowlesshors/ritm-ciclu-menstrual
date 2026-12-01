import assert from "node:assert/strict";
import test from "node:test";
import { applyPeriodDayEdits, describeDay, formatForecastDate, historyFor, periodEditLimit, rangeBandClasses, recordedOn, registrationCanAdvance, suggestedPeriodEdits, toDay, toISO } from "./cycle.js";
import { compareCycles, journalFields, readJournalEntry, reportRows } from "./journal.js";
import { sharedCalendar } from "./together.js";

const record = (date, duration = 5) => {
  const start = toDay(date);
  return { id: date, start, end: duration === null ? null : start + duration - 1 };
};

test("civil dates reject invalid calendar days and round-trip across years", () => {
  assert.equal(toDay("2026-02-30"), null);
  assert.equal(toISO(toDay("2026-12-31") + 1), "2027-01-01");
});

test("formats the next-period estimate with its exact day, month, and year", () => {
  assert.equal(formatForecastDate(toDay("2026-12-28")), "28 decembrie 2026");
  assert.equal(formatForecastDate(toDay("2027-01-05")), "5 ianuarie 2027");
});

test("period editing can browse future months and years without extending selectable dates", () => {
  const today = toDay("2026-12-01");
  const limit = periodEditLimit([], today, undefined, 5);
  const januaryStart = toDay("2027-01-01");
  const januaryEnd = toDay("2027-01-31");

  assert.ok(januaryStart > limit);
  assert.equal(registrationCanAdvance({
    annual: true, editing: true, year: 2026, monthStart: januaryStart, monthEnd: januaryEnd, limit,
  }), true);
  assert.equal(registrationCanAdvance({
    annual: false, editing: true, year: 2027, monthStart: januaryStart, monthEnd: januaryEnd, limit,
  }), true);
  assert.equal(registrationCanAdvance({
    annual: true, editing: false, year: 2026, monthStart: today, monthEnd: limit, limit,
  }), false);
  assert.equal(registrationCanAdvance({
    annual: false, editing: false, year: 2027, monthStart: januaryStart, monthEnd: januaryEnd, limit,
  }), false);
});

test("calendar range bands stay continuous across weeks and clip at month boundaries", () => {
  const bandInMonth = (prefix, date, rangeStart, rangeEnd, monthStart, monthEnd) => {
    const day = toDay(date);
    const first = toDay(monthStart);
    const last = toDay(monthEnd);
    const column = ((new Date(first * 86_400_000).getUTCDay() + 6) % 7 + day - first) % 7;
    return rangeBandClasses(prefix, day >= toDay(rangeStart) && day <= toDay(rangeEnd),
      day > toDay(rangeStart), day < toDay(rangeEnd), column, day > first, day < last);
  };
  const bleedingStart = "2026-01-30";
  const bleedingEnd = "2026-02-03";
  assert.equal(bandInMonth("bleeding", bleedingStart, bleedingStart, bleedingEnd, "2026-01-01", "2026-01-31"),
    "bleeding-band bleeding-start bleeding-join-right");
  assert.equal(bandInMonth("bleeding", "2026-01-31", bleedingStart, bleedingEnd, "2026-01-01", "2026-01-31"),
    "bleeding-band bleeding-join-left bleeding-clip-right");
  assert.equal(bandInMonth("bleeding", "2026-02-01", bleedingStart, bleedingEnd, "2026-02-01", "2026-02-28"),
    "bleeding-band bleeding-clip-left bleeding-clip-right");
  assert.equal(bandInMonth("bleeding", bleedingEnd, bleedingStart, bleedingEnd, "2026-02-01", "2026-02-28"),
    "bleeding-band bleeding-join-left bleeding-end");

  const fertileStart = "2026-12-27";
  const fertileEnd = "2027-01-02";
  assert.equal(bandInMonth("fertile", fertileStart, fertileStart, fertileEnd, "2026-12-01", "2026-12-31"),
    "fertile-band fertile-start fertile-clip-right");
  assert.equal(bandInMonth("fertile", "2027-01-01", fertileStart, fertileEnd, "2027-01-01", "2027-01-31"),
    "fertile-band fertile-clip-left fertile-join-right");
  assert.equal(bandInMonth("fertile", fertileEnd, fertileStart, fertileEnd, "2027-01-01", "2027-01-31"),
    "fertile-band fertile-join-left fertile-end");
});

test("starts with a reported length or one measured interval and refines the prediction from history", () => {
  const records = ["2026-09-20", "2026-10-18", "2026-11-15"].map((day) => record(day));
  const today = toDay("2026-11-28");
  const initialDefault = historyFor(records.slice(-1), today).forecast;
  assert.equal(initialDefault.assumedCycleLength, true);
  assert.equal(toISO(initialDefault.center), "2026-12-13");
  const initial = historyFor(records.slice(-1), today, 29).forecast;
  assert.equal(initial.usingProfile, true);
  assert.equal(toISO(initial.center), "2026-12-14");
  assert.equal(historyFor(records.slice(1), today).forecast.limited, true);
  const insights = historyFor(records, today);
  assert.equal(insights.typical, 28);
  assert.equal(toISO(insights.forecast.from), "2026-12-11");
  assert.equal(toISO(insights.forecast.to), "2026-12-15");
  assert.equal(describeDay(records, insights, today, false).type, "follicular");
  assert.equal(describeDay(records, insights, today, true).type, "fertile");
  assert.equal(describeDay(records, insights, toDay("2026-11-29"), true).type, "ovulation");
  assert.equal(describeDay(records, insights, records[2].start, true).type, "recorded");
});

test("provides an initial, clearly limited estimate after the first period is recorded", () => {
  const start = toDay("2026-11-15");
  const records = [{ id: "first", start, end: start + 4 }];
  const insights = historyFor(records, toDay("2026-11-20"));
  const forecast = insights.forecast;

  assert.equal(forecast.assumedCycleLength, true);
  assert.equal(forecast.limited, true);
  assert.equal(toISO(forecast.center), "2026-12-13");
  assert.equal(toISO(forecast.from), "2026-12-08");
  assert.equal(toISO(forecast.to), "2026-12-18");
  assert.equal(toISO(forecast.fertility.ovulation), "2026-11-29");
  assert.equal(toISO(forecast.fertility.from), "2026-11-24");
  assert.equal(toISO(forecast.fertility.to), "2026-11-30");
  assert.equal(describeDay(records, insights, toDay("2026-11-29"), true).type, "ovulation");
  assert.equal(describeDay(records, insights, toDay("2026-11-24"), true).type, "fertile");
});

test("labels recorded bleeding, both cycle phases, ovulation, and the next-period estimate distinctly", () => {
  const start = toDay("2026-11-15");
  const records = [{ id: "first", start, end: start + 4 }];
  const insights = historyFor(records, toDay("2026-11-20"));

  assert.equal(describeDay(records, insights, toDay("2026-11-17"), true).type, "recorded");
  assert.equal(describeDay(records, insights, toDay("2026-11-23"), true).type, "follicular");
  assert.equal(describeDay(records, insights, toDay("2026-11-29"), true).type, "ovulation");
  assert.equal(describeDay(records, insights, toDay("2026-11-30"), true).phase, "luteal");
  assert.equal(describeDay(records, insights, toDay("2026-12-08"), true).type, "forecast");
  assert.match(describeDay(records, insights, toDay("2026-12-08"), true).label, /Început posibil/);
});

test("does not invent an end date and withholds expired predictions", () => {
  const records = [record("2026-09-20"), record("2026-10-18"), record("2026-11-15", null)];
  const today = toDay("2026-11-28");
  assert.equal(recordedOn(records, records[2].start + 1), undefined);
  assert.equal(toISO(historyFor(records, today).forecast.fertility.ovulation), "2026-11-29");
  assert.equal(historyFor(records, toDay("2026-12-16")).reason, "expired");
  const stale = historyFor([record("2026-08-01")], toDay("2026-10-15"));
  assert.equal(stale.reason, "expired");
  assert.equal(stale.forecast, null);
  assert.deepEqual(stale.projections, []);
});

test("widens the possible start range when measured intervals vary substantially", () => {
  const records = [record("2026-08-07"), record("2026-09-03"), record("2026-10-01"), record("2026-11-27", null)];
  const insights = historyFor(records, toDay("2026-11-28"));
  assert.equal(insights.typical, 37);
  assert.equal(toISO(insights.forecast.center), "2027-01-03");
  assert.equal(toISO(insights.forecast.from), "2026-12-19");
  assert.equal(toISO(insights.forecast.to), "2027-01-28");
  assert.equal(insights.forecast.limited, true);
  assert.equal(toISO(insights.forecast.fertility.ovulation), "2026-12-20");
  assert.equal(toISO(insights.forecast.fertility.from), "2026-12-15");
  assert.equal(toISO(insights.forecast.fertility.to), "2026-12-21");
  assert.equal(describeDay(records, insights, toDay("2026-12-20"), true).type, "ovulation");
});

test("can edit a single day inside a recorded period without creating a false cycle", () => {
  const records = [record("2026-02-02"), record("2026-03-02", null)];
  const gap = toDay("2026-02-04");
  const next = applyPeriodDayEdits(records, new Map([[gap, false]]), () => "new");
  assert.equal(next.length, 2);
  assert.equal(next[0].id, records[0].id);
  assert.equal(recordedOn(next, gap), undefined);
  assert.equal(historyFor(next, toDay("2026-03-03")).usualBleeding, 4);
  const restored = applyPeriodDayEdits(next, new Map([[gap, true]]), () => "new");
  assert.equal(recordedOn(restored, gap)?.id, records[0].id);
});

test("groups additions across a year boundary and preserves untouched records", () => {
  const singleton = record("2026-01-20", null);
  const first = toDay("2025-12-31");
  const second = toDay("2026-01-01");
  const next = applyPeriodDayEdits([singleton], new Map([[second, true], [first, true]]), () => "new");
  assert.deepEqual(next[0], { id: "new", start: first, end: second, excluded: [] });
  assert.equal(next[1], singleton);
  const updated = applyPeriodDayEdits(next, new Map([[first, false], [second, false]]), () => "unused");
  assert.deepEqual(updated, [singleton]);
});

test("proposes the start and the next four days across a month boundary", () => {
  const today = toDay("2026-11-28");
  const edits = suggestedPeriodEdits([], today);
  assert.deepEqual([...edits.keys()].map(toISO), [
    "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02",
  ]);
  assert.equal(periodEditLimit([], today), today);
  assert.equal(periodEditLimit([], today, today), today + 4);

  const periods = applyPeriodDayEdits([], edits, () => "new", today);
  const insights = historyFor(periods, today);
  assert.equal(describeDay(periods, insights, today, false).type, "recorded");
  assert.equal(describeDay(periods, insights, today + 4, false).type, "continuation");
  assert.equal(describeDay(periods, insights, today + 5, false).type, "follicular");
  assert.equal(insights.usualBleeding, null);
});

test("keeps adjusted suggestions in one period and extends existing starts", () => {
  const today = toDay("2026-11-28");
  const previous = record("2026-11-28", null);
  const edits = suggestedPeriodEdits([previous], today);
  assert.equal(edits.size, 4);
  const extended = applyPeriodDayEdits([previous], edits, () => "unused", today);
  assert.equal(extended[0].id, previous.id);
  assert.equal(extended[0].end, today + 4);

  edits.delete(today + 1);
  const adjustedExtension = applyPeriodDayEdits([previous], edits, () => "unused", today);
  assert.equal(adjustedExtension.length, 1);
  assert.equal(adjustedExtension[0].id, previous.id);
  assert.deepEqual(adjustedExtension[0].excluded, [today + 1]);

  const adjusted = suggestedPeriodEdits([], today);
  adjusted.delete(today + 2);
  const periods = applyPeriodDayEdits([], adjusted, () => "new", today);
  assert.equal(periods.length, 1);
  assert.deepEqual(periods[0].excluded, [today + 2]);
  assert.equal(recordedOn(periods, today + 2), undefined);
  assert.equal(periodEditLimit(periods, today), today + 4);
});

test("excludes the selected completed interval only from the forecast and keeps the choice after editing", () => {
  const first = record("2026-08-07");
  const outlier = { ...record("2026-09-04"), omitFromForecast: true };
  const records = [first, outlier, record("2026-10-26"), record("2026-11-23")];
  const today = toDay("2026-11-28");
  const changed = applyPeriodDayEdits(records, new Map([[outlier.start + 2, false]]), () => "unused");
  const { lengths, forecast, omittedCount } = historyFor(changed, today);
  assert.deepEqual(lengths, [28, 52, 28]);
  assert.equal(omittedCount, 1);
  assert.equal(forecast.measuredCount, 2);
  assert.equal(forecast.shortest, 28);
  assert.equal(forecast.longest, 28);
  assert.equal(toISO(forecast.center), "2026-12-21");
});

test("compares only cycles with symptom observations, keeping explicit absence distinct from missing data", () => {
  const periods = ["2026-09-04", "2026-10-02", "2026-10-30"].map((date) => record(date));
  const journal = {
    "2026-09-05": { symptoms: ["Crampe"] },
    "2026-10-03": { noSymptoms: true, symptoms: [] },
    "2026-10-31": { notes: "Notiță privată", symptoms: [] },
  };
  const result = compareCycles(periods, journal, "Crampe", toDay("2026-11-01"));
  assert.equal(result.reviewed, 2);
  assert.equal(result.matching, 1);
  assert.deepEqual(result.matchedDays, [2]);
  assert.deepEqual(result.rows.map(({ days }) => days.get(2)), ["match", "checked", undefined]);
});

test("reports and sharing expose only the fields and dates selected by the user", () => {
  const today = toDay("2026-11-28");
  const privateEntry = { symptoms: ["Crampe", "Oboseală"], pain: 5, impact: "Mult", notes: "Notiță privată" };
  const current = {
    periods: [record("2026-10-31"), record("2026-11-28")],
    journal: { "2026-11-28": privateEntry },
    preferences: { fertility: true },
  };
  const rows = reportRows(current, { from: today, to: today, periods: true, selected: ["Crampe"], pain: false, impact: true });
  assert.deepEqual(rows.bleeding, [{ first: today, last: today, days: 1, complete: false }]);
  assert.deepEqual(rows.observations, [{ date: "2026-11-28", symptoms: ["Crampe"], intensity: null, effect: "Mult" }]);
  const insights = historyFor(current.periods, today);
  const calendar = sharedCalendar(current, insights, { periods: true, forecast: false, fertility: false });
  assert.equal(calendar.days.at(-1), "2026-11-28");
  assert.equal(calendar.forecast, null);
  assert.equal(calendar.fertility, null);
  assert.equal(Object.hasOwn(calendar, "journal"), false);
});

test("projects the January 2027 example through the next year without treating estimates as history", () => {
  const start = toDay("2027-01-01");
  const records = [{ id: "first", start, end: start + 3 }];
  const insights = historyFor(records, start, 28, { usualBleedingDays: 4, regularity: "regular" });

  assert.deepEqual(insights.projections.slice(0, 3).map(({ start: day, end }) => [toISO(day), toISO(end)]), [
    ["2027-01-29", "2027-02-01"],
    ["2027-02-26", "2027-03-01"],
    ["2027-03-26", "2027-03-29"],
  ]);
  const day = (date) => describeDay(records, insights, toDay(date), true);
  assert.equal(day("2027-01-05").phase, "follicular");
  assert.deepEqual([day("2027-01-10").type, day("2027-01-10").phase, day("2027-01-10").fertile], ["fertile", "follicular", true]);
  assert.equal(day("2027-01-15").type, "ovulation");
  assert.deepEqual([day("2027-01-16").phase, day("2027-01-16").fertile], ["luteal", true]);
  assert.equal(day("2027-01-29").type, "forecast-period");
  assert.equal(day("2027-02-12").type, "ovulation");
  assert.ok(insights.projections.some(({ start: projected }) => projected >= toDay("2027-12-31")));
  assert.equal(insights.intervals.length, 0);
});

test("covers every date of the next calendar year with period or phase estimates", () => {
  const records = [record("2026-11-10", 4)];
  const insights = historyFor(records, toDay("2026-12-01"), 28, {
    usualBleedingDays: 4, regularity: "regular",
  });
  const firstDay = toDay("2027-01-01");
  const lastDay = toDay("2027-12-31");

  assert.equal(toISO(insights.projections.at(-1).start), "2027-12-07");
  assert.equal(describeDay(records, insights, firstDay, true)?.phase, "luteal");
  assert.equal(describeDay(records, insights, lastDay, true)?.phase, "luteal");
  for (let day = firstDay; day <= lastDay; day++) {
    const info = describeDay(records, insights, day, true);
    assert.ok(info, `Missing estimate for ${toISO(day)}`);
    assert.ok(["follicular", "luteal"].includes(info.phase), `Missing phase for ${toISO(day)}`);
  }
});

test("uses the mean of at most six confirmed cycle intervals and never a predicted interval", () => {
  const dates = ["2026-01-01", "2026-01-22", "2026-02-19", "2026-03-26", "2026-04-23", "2026-05-21", "2026-06-18", "2026-07-16"];
  const records = dates.map((date) => record(date, 4));
  const insights = historyFor(records, toDay("2026-07-17"));
  const expectedLengths = [28, 35, 28, 28, 28, 28];
  assert.deepEqual(insights.lengths, expectedLengths);
  assert.equal(insights.typical, 29);
  assert.equal(insights.forecast.measuredCount, 6);
  assert.equal(insights.projections[0].start, toDay("2026-08-14"));
});

test("estimates cycle lengths of 21 and 35 days and widens irregular forecasts", () => {
  const start = toDay("2027-01-01");
  for (const cycleDays of [21, 28, 35]) {
    const insights = historyFor([{ id: String(cycleDays), start, end: start + 3 }], start, cycleDays, {
      usualBleedingDays: 4, regularity: "regular",
    });
    assert.equal(insights.forecast.center, start + cycleDays);
    assert.equal(insights.projections[0].end - insights.projections[0].start + 1, 4);
  }
  const regular = historyFor([{ id: "r", start, end: start + 3 }], start, 28, { regularity: "regular" });
  const irregular = historyFor([{ id: "i", start, end: start + 3 }], start, 28, { regularity: "irregular" });
  assert.ok(irregular.forecast.margin > regular.forecast.margin);
  assert.equal(irregular.forecast.limited, true);
});

test("recalculates from an early or late confirmed start and learns regularity from actual cycles", () => {
  const first = toDay("2027-01-01");
  const baseline = [{ id: "first", start: first, end: first + 3 }];
  const earlierStart = toDay("2027-01-27");
  const earlyRecords = applyPeriodDayEdits(baseline, suggestedPeriodEdits(baseline, earlierStart, 4), () => "early", earlierStart, 4);
  const early = historyFor(earlyRecords, toDay("2027-01-28"), 28, { usualBleedingDays: 4 });
  assert.equal(early.lengths[0], 26);
  assert.equal(early.forecast.center, earlierStart + 26);

  const laterStart = toDay("2027-01-31");
  const lateRecords = applyPeriodDayEdits(baseline, suggestedPeriodEdits(baseline, laterStart, 4), () => "late", laterStart, 4);
  const late = historyFor(lateRecords, toDay("2027-02-01"), 28, { usualBleedingDays: 4 });
  assert.equal(late.lengths[0], 30);
  assert.equal(late.forecast.center, laterStart + 30);
  assert.equal(late.intervals.length, 1);
  assert.equal(late.projections[0].start, late.forecast.center);

  const variable = [record("2026-01-01"), record("2026-01-29"), record("2026-02-26"), record("2026-04-04")];
  assert.equal(historyFor(variable, toDay("2026-04-05")).regularity, "irregular");
  assert.equal(historyFor([record("2026-01-01"), record("2026-01-29"), record("2026-02-26")], toDay("2026-02-27")).regularity, "regular");
});

test("stores the additional private daily observations and renders them as optional journal fields", () => {
  const values = new URLSearchParams({
    cervicalMucus: "Apos",
    basalTemperature: "36.54",
    ovulationTest: "Pozitiv",
  });
  const entry = readJournalEntry(values);
  assert.equal(entry.cervicalMucus, "Apos");
  assert.equal(entry.basalTemperature, 36.54);
  assert.equal(entry.ovulationTest, "Pozitiv");
  assert.equal(readJournalEntry(new URLSearchParams({ basalTemperature: "99" })), null);
  const html = journalFields(entry, []);
  assert.match(html, /name="cervicalMucus"/);
  assert.match(html, /name="basalTemperature"/);
  assert.match(html, /name="ovulationTest"/);
});
