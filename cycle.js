const dayMs = 86_400_000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dayFormatters = new Map();
const suggestedPeriodDays = 5;
const defaultCycleDays = 28;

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

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  return Math.round((ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2);
}

export function validCycleLength(days) {
  return Number.isInteger(days) && days >= 15 && days <= 90;
}

export function historyFor(records, today, usualCycleDays = null) {
  const ordered = records.filter(({ start }) => start <= today).sort((a, b) => a.start - b.start);
  const intervals = ordered.slice(0, -1).map((record, index) => ({
    id: record.id, start: record.start, length: ordered[index + 1].start - record.start, omitted: Boolean(record.omitFromForecast),
  }));
  const recent = intervals.slice(-6);
  const lengths = recent.map(({ length }) => length);
  const last = ordered.at(-1) ?? null;
  const typical = lengths.length ? median(lengths) : null;
  const variation = lengths.length > 1 ? Math.max(...lengths) - Math.min(...lengths) : null;
  const durations = ordered.filter(({ end }) => end !== null && end <= today).slice(-6)
    .map(({ start, end, excluded }) => end - start + 1 - (excluded?.length ?? 0));
  const eligible = recent.filter(({ omitted }) => !omitted);
  const omittedCount = recent.length - eligible.length;
  const base = { today, ordered, intervals, last, lengths, typical, variation, omittedCount, usualBleeding: durations.length ? median(durations) : null, forecast: null };
  const measured = eligible.map(({ length }) => length).filter(validCycleLength);
  const usingProfile = measured.length === 0;
  const assumedCycleLength = usingProfile && usualCycleDays == null;
  const referenceLength = usingProfile ? usualCycleDays ?? defaultCycleDays : median(measured);
  if (!last || !validCycleLength(referenceLength)) return { ...base, reason: "history" };

  const center = last.start + referenceLength;
  const lastLogged = last.end ?? last.start;
  if (lastLogged >= center) return { ...base, reason: "variable" };
  const shortest = usingProfile ? referenceLength : Math.min(...measured);
  const longest = usingProfile ? referenceLength : Math.max(...measured);
  const skipped = eligible.length - measured.length;
  const variable = longest - shortest > 10;
  const limited = measured.length < 2 || variable || skipped > 0;
  const margin = usingProfile ? 5 : measured.length === 1 ? 4 : 2;
  const from = Math.max(lastLogged + 1, last.start + shortest - margin);
  const to = last.start + longest + margin;
  if (today > to) return { ...base, reason: "expired" };
  const ovulation = center - 14;
  const fertileFrom = usingProfile ? ovulation - 5 : from - 19;
  const fertileTo = usingProfile ? ovulation : to - 14;
  const showFertileWindow = fertileFrom > lastLogged && (usingProfile || !limited);
  const fertility = ovulation > lastLogged ? {
    from: showFertileWindow ? fertileFrom : null,
    to: showFertileWindow ? fertileTo : null,
    ovulation,
  } : null;
  return { ...base, reason: null, forecast: {
    from, to, center, fertility, usingProfile, assumedCycleLength, limited, measuredCount: measured.length, shortest, longest, skipped,
  } };
}

export function recordedOn(records, day) {
  return records.find(({ start, end, excluded }) =>
    start <= day && day <= (end ?? start) && !excluded?.includes(day));
}

export function suggestedPeriodEdits(records, start) {
  const edits = new Map();
  for (let day = start; day < start + suggestedPeriodDays; day++) {
    if (!recordedOn(records, day)) edits.set(day, true);
  }
  return edits;
}

export function periodEditLimit(records, today, suggestedStart) {
  const suggestedEnd = suggestedStart == null ? today : suggestedStart + suggestedPeriodDays - 1;
  return records.reduce(
    (limit, { start, end }) => Math.max(limit, end ?? start, start <= today ? start + suggestedPeriodDays - 1 : start),
    Math.max(today, suggestedEnd),
  );
}

export function applyPeriodDayEdits(records, edits, makeId, suggestedStart = null) {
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
      group.start < suggestedStart + suggestedPeriodDays && added.has(group.start) &&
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
  if (recordedOn(records, day)) {
    return day > insights.today
      ? { type: "continuation", label: "Continuarea estimată a menstruației" }
      : { type: "recorded", label: "Menstruație înregistrată" };
  }
  const { forecast, last } = insights;
  if (!forecast || day <= (last.end ?? last.start) || day > forecast.to) return null;
  const fertility = showFertility ? forecast.fertility : null;
  if (day === fertility?.ovulation) return { type: "ovulation", label: "Ovulație estimată, dată orientativă" };
  if (day === forecast.center) return { type: "forecast", center: true, label: "Data centrală estimată a menstruației" };
  if (day >= forecast.from) return { type: "forecast", label: "Început posibil al menstruației" };
  if (fertility?.from == null) return null;
  const { from, to, ovulation } = fertility;
  if (day >= from && day <= to) return { type: "fertile", label: "Fereastră fertilă estimată" };
  return day < ovulation
    ? { type: "follicular", label: "Fază foliculară estimată" }
    : { type: "luteal", label: "Fază luteală estimată" };
}
