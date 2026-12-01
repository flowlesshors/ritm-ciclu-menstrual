const dayMs = 86_400_000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dayFormatters = new Map();
const suggestedPeriodDays = 5;
const defaultCycleDays = 28;
const defaultBleedingDays = 5;

export function toDay(date) {
  if (!datePattern.test(date)) return null;
  const time = Date.parse(date);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return null;
  return time / dayMs;
}

export function toISO(day) {
  return new Date(day * dayMs).toISOString().slice(0, 10);
}

export function localToday() {
  const date = new Date();
  return toDay([date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-"));
}

export function formatDay(day, options = { day: "numeric", month: "short" }) {
  const key = JSON.stringify(options);
  if (!dayFormatters.has(key)) {
    dayFormatters.set(key, new Intl.DateTimeFormat("ro-RO", { ...options, timeZone: "UTC" }));
  }
  return dayFormatters.get(key).format(day * dayMs);
}

export function formatForecastDate(day) {
  return formatDay(day, { day: "numeric", month: "long", year: "numeric" });
}

function average(values) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}

export function validCycleLength(days) {
  return Number.isInteger(days) && days >= 15 && days <= 90;
}

export function historyFor(records, today, usualCycleDays = null, profile = {}) {
  const ordered = records.filter(({ start }) => start <= today).sort((a, b) => a.start - b.start);
  const intervals = ordered.slice(0, -1).map((record, index) => ({
    id: record.id, start: record.start, length: ordered[index + 1].start - record.start, omitted: Boolean(record.omitFromForecast),
  }));
  const recent = intervals.slice(-6);
  const lengths = recent.map(({ length }) => length);
  const last = ordered.at(-1) ?? null;
  const typical = average(lengths);
  const variation = lengths.length > 1 ? Math.max(...lengths) - Math.min(...lengths) : null;
  const durations = ordered.filter(({ end }) => end !== null && end <= today).slice(-6)
    .map(({ start, end, excluded }) => end - start + 1 - (excluded?.length ?? 0));
  const usualBleeding = average(durations);
  const eligible = recent.filter(({ omitted }) => !omitted);
  const omittedCount = recent.length - eligible.length;
  const measured = eligible.map(({ length }) => length).filter(validCycleLength).slice(-6);
  const measuredVariation = measured.length > 1 ? Math.max(...measured) - Math.min(...measured) : null;
  const regularity = measuredVariation === null ? profile.regularity ?? "unknown" : measuredVariation > 7 ? "irregular" : "regular";
  const base = {
    today, ordered, intervals, last, lengths, typical, variation, omittedCount,
    usualBleeding, estimatedBleedingDays: profile.usualBleedingDays ?? usualBleeding ?? defaultBleedingDays,
    forecast: null, projections: [], regularity,
  };
  const usingProfile = measured.length === 0;
  const assumedCycleLength = usingProfile && usualCycleDays == null;
  const referenceLength = usingProfile ? usualCycleDays ?? defaultCycleDays : average(measured);
  if (!last || !validCycleLength(referenceLength)) return { ...base, reason: "history" };

  const center = last.start + referenceLength;
  const lastLogged = last.end ?? last.start;
  if (lastLogged >= center) return { ...base, reason: "variable" };
  if (today > center + referenceLength) return { ...base, reason: "expired" };
  const shortest = usingProfile ? referenceLength : Math.min(...measured);
  const longest = usingProfile ? referenceLength : Math.max(...measured);
  const skipped = eligible.length - measured.length;
  const variable = longest - shortest > 7 || regularity === "irregular";
  const limited = measured.length < 2 || variable || skipped > 0;
  const margin = (usingProfile ? 5 : measured.length === 1 ? 4 : 2) + (regularity === "irregular" ? 3 : 0);
  const from = Math.max(lastLogged + 1, last.start + shortest - margin);
  const to = last.start + longest + margin;
  const ovulation = center - 14;
  const fertility = ovulation > lastLogged ? {
    from: ovulation - 5,
    to: ovulation + 1,
    ovulation,
  } : null;
  const bleedingDays = profile.usualBleedingDays ?? usualBleeding ?? defaultBleedingDays;
  const forecastEnd = toDay(`${Number(toISO(today).slice(0, 4)) + 1}-12-31`);
  const projections = [];
  for (let index = 1, start = center; start <= forecastEnd; index++) {
    const projectionFrom = Math.max(lastLogged + 1,
      start + index * (shortest - referenceLength) - margin);
    const projectionTo = start + index * (longest - referenceLength) + margin;
    projections.push({
      start,
      end: start + bleedingDays - 1,
      cycleLength: referenceLength,
      from: projectionFrom,
      to: projectionTo,
      ovulation: start + referenceLength - 14,
      fertileFrom: start + referenceLength - 19,
      fertileTo: start + referenceLength - 13,
      index,
    });
    start += referenceLength;
  }
  if (!projections.length) projections.push({
    start: center, end: center + bleedingDays - 1, cycleLength: referenceLength,
    from, to, ovulation: center - 14, fertileFrom: center - 19, fertileTo: center - 13, index: 1,
  });
  return { ...base, reason: today > to ? "expired" : null, forecast: {
    from, to, center, fertility, usingProfile, assumedCycleLength, limited, measuredCount: measured.length, shortest, longest, skipped,
    overdue: today > to, bleedingDays, margin,
  }, projections };
}

export function recordedOn(records, day) {
  return records.find(({ start, end, excluded }) =>
    start <= day && day <= (end ?? start) && !excluded?.includes(day));
}

export function suggestedPeriodEdits(records, start, periodDays = suggestedPeriodDays) {
  const edits = new Map();
  for (let day = start; day < start + periodDays; day++) {
    if (!recordedOn(records, day)) edits.set(day, true);
  }
  return edits;
}

export function periodEditLimit(records, today, suggestedStart, periodDays = suggestedPeriodDays) {
  const suggestedEnd = suggestedStart == null ? today : suggestedStart + periodDays - 1;
  return records.reduce(
    (limit, { start, end }) => Math.max(limit, end ?? start, start <= today ? start + periodDays - 1 : start),
    Math.max(today, suggestedEnd),
  );
}

export function registrationCanAdvance({ annual, editing, year, monthStart, monthEnd, limit }) {
  if (editing) return annual ? year < 9999 : monthStart < toDay("9999-12-01");
  return annual ? year < Number(toISO(limit).slice(0, 4)) : monthEnd <= limit;
}

export function rangeBandClasses(prefix, active, previousActive, nextActive, column, hasPreviousCell, hasNextCell) {
  if (!active) return "";
  const left = previousActive
    ? hasPreviousCell && column > 0 ? "join-left" : "clip-left"
    : "start";
  const right = nextActive
    ? hasNextCell && column < 6 ? "join-right" : "clip-right"
    : "end";
  return `${prefix}-band ${prefix}-${left} ${prefix}-${right}`;
}

export function applyPeriodDayEdits(records, edits, makeId, suggestedStart = null, periodDays = suggestedPeriodDays) {
  const added = new Set([...edits].filter(([, marked]) => marked).map(([day]) => day));
  const groups = [];
  for (const record of records) {
    let { start } = record;
    let end = record.end ?? start;
    const inside = [...edits].filter(([day]) => day >= start && day <= end);
    if (!inside.length) {
      groups.push(record);
      continue;
    }
    const excluded = new Set(record.excluded ?? []);
    for (const [day, marked] of inside) {
      if (marked) {
        added.delete(day);
        excluded.delete(day);
      } else {
        excluded.add(day);
      }
    }
    while (start <= end && excluded.delete(start)) start++;
    while (end >= start && excluded.delete(end)) end--;
    if (start <= end) {
      groups.push({ ...record, start, end: record.end === null ? null : end, excluded: [...excluded].sort((a, b) => a - b) });
    }
  }
  for (const day of added) groups.push({ id: null, start: day, end: null });
  groups.sort((a, b) => a.start - b.start);

  const merged = [];
  for (const group of groups) {
    const previous = merged.at(-1);
    if (!previous) {
      merged.push(group);
      continue;
    }
    const previousEnd = previous.end ?? previous.start;
    const addedBoundary = added.has(previousEnd) || added.has(group.start);
    const sameSuggestion = suggestedStart !== null && previousEnd >= suggestedStart &&
      group.start < suggestedStart + periodDays && added.has(group.start) &&
      (added.has(previousEnd) || previous.start === suggestedStart);
    if (!(previousEnd + 1 === group.start && addedBoundary) && !sameSuggestion) {
      merged.push(group);
      continue;
    }
    const between = Array.from({ length: group.start - previousEnd - 1 }, (_, index) => previousEnd + index + 1);
    merged[merged.length - 1] = {
      ...(previous.id === null ? group : previous),
      start: previous.start,
      end: group.end ?? group.start,
      excluded: [...(previous.excluded ?? []), ...between, ...(group.excluded ?? [])],
    };
  }
  return merged.map((period) => period.id === null ? { ...period, id: makeId() } : period);
}

export function describeDay(records, insights, day, showFertility) {
  const actual = recordedOn(records, day);
  const projected = insights.projections.find(({ start, end }) => day >= start && day <= end);
  const anchors = [
    ...insights.ordered.map(({ start, end }) => ({ start, end, confirmed: true })),
    ...insights.projections.map(({ start, end, cycleLength }) => ({ start, end, cycleLength, confirmed: false })),
  ].sort((a, b) => a.start - b.start);
  let anchorIndex = -1;
  for (let index = 0; index < anchors.length; index++) {
    if (anchors[index].start > day) break;
    anchorIndex = index;
  }
  const anchor = anchorIndex >= 0 ? anchors[anchorIndex] : null;
  const nextAnchor = anchors[anchorIndex + 1] ?? null;
  const nextStart = nextAnchor?.start ?? (anchor?.confirmed
    ? insights.forecast?.center ?? null
    : anchor ? anchor.start + anchor.cycleLength : null);
  const cycleLength = anchor && nextStart !== null ? nextStart - anchor.start : null;
  const cycleDay = anchor ? day - anchor.start + 1 : null;
  const ovulation = cycleLength === null ? null : anchor.start + cycleLength - 14;
  const phase = ovulation !== null && day > ovulation ? "luteal" : "follicular";
  const inFertileWindow = showFertility && !actual && !projected && ovulation !== null &&
    day >= ovulation - 5 && day <= ovulation + 1;
  const details = {
    phase,
    cycleDay,
    confirmed: Boolean(actual),
    fertile: Boolean(inFertileWindow),
    phaseLabel: phase === "follicular" ? "Fază foliculară" : "Fază luteală",
  };

  if (actual) return {
    type: day > insights.today ? "continuation" : "recorded",
    label: day > insights.today ? "Continuarea estimată a menstruației" : "Menstruație înregistrată",
    ...details,
  };
  if (anchor?.confirmed && anchor.end === null && day > anchor.start &&
    day < anchor.start + insights.estimatedBleedingDays) {
    return { type: "continuation", label: "Continuarea estimată a menstruației", ...details, confirmed: false };
  }
  if (projected) return {
    type: "forecast-period", label: "Menstruație estimată", ...details, confirmed: false,
    start: projected.start, forecastCenter: insights.forecast?.center, center: projected.start === insights.forecast?.center,
  };
  if (inFertileWindow && day === ovulation) return { type: "ovulation", label: "Ovulație estimată, dată orientativă", ...details };
  if (inFertileWindow) return { type: "fertile", label: "Fereastră fertilă estimată", ...details };

  const possibleStart = insights.projections.find(({ from, to }) => day >= from && day <= to);
  if (possibleStart) return { type: "forecast", label: "Început posibil al menstruației", ...details };
  if (!anchor || cycleLength === null || day >= nextStart) return null;
  return { type: phase, label: `${details.phaseLabel} estimată`, ...details };
}
