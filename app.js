import { applyPeriodDayEdits, calendarMarkerClass, describeDay, formatDay, formatForecastDate, historyFor, localToday, periodEditLimit, recordedOn, registrationCanAdvance, suggestedPeriodEdits, toDay, toISO, validCycleLength } from "./cycle.js";
import { periodCountdownLabel, shiftCalendarDate } from "./calendar-date.js";
import { readAppData, writeAppData } from "./app-storage.js";
import { compareCycles, escapeHtml as escape, journalFields, journalSections, readJournalEntry, reportRows, shortcutFields, shortcutsFor, symptoms } from "./journal.js";
import { createTogether } from "./together.js";
import { mountTodayCharts, phaseLegendLayout } from "./today-chart.js?v=23";

const key = "ritm-web.v1";
const themeKey = "ritm-web.theme";
const themes = { salvie: "Salvie", lavanda: "Lavandă", piersica: "Piersică", ocean: "Ocean", luminoasa: "Luminoasă", noapte: "Noapte" };
const defaults = () => ({
  periods: [], journal: {},
  preferences: {
    fertility: true, reminder: true, usualCycleDays: null, usualBleedingDays: null,
    regularity: "unknown", setupComplete: false, reminderDays: 3,
    reminders: { period: true, fertile: false, ovulation: false, delay: true, daily: false },
    discreetNotifications: true,
  },
});
const weekdays = ["Lu", "Ma", "Mi", "Jo", "Vi", "Sâ", "Du"];
const calendarSteps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const page = document.querySelector("#page");
const dialog = document.querySelector("#dialog");
const status = document.querySelector("#status");
const sectionTitles = { azi: "Acasă", calendar: "Calendar", jurnal: "Jurnal", istoric: "Istoric", impreuna: "Împreună", setari: "Setări" };
const fullDate = { day: "numeric", month: "long", year: "numeric" };
const compactComparison = matchMedia("(max-width: 620px)");
const comparisonPage = () => compactComparison.matches ? 7 : 28;

let data = load();
let today = localToday();
let viewedDay = today;
let calendarView = "month";
let cycleOffset = 0;
let homePeriodDraft = null;
let calendarSymptom = "";
let journalDay = today;
let ringDay = today;
let historySymptom = symptoms[0];
let historyOffset = 0;
let preview = false;
let deletionId = null;
let registration = null;
let statusTimeout;
let activeTheme = loadTheme();
const together = createTogether({
  getCurrent: () => ({ current: data, insights: insightsFor(data) }),
  repaint: () => { if (location.hash === "#impreuna") render(); },
  announce, openDialog, closeDialog: () => dialog.close(), isPreview: () => preview,
});

function load() {
  return readAppData(key, defaults);
}

function save(next) {
  if (!writeAppData(key, next)) {
    announce("Browserul nu a putut salva datele.");
    return false;
  }
  data = next;
  together.sync();
  return true;
}

function loadTheme() {
  try {
    const saved = localStorage.getItem(themeKey);
    if (Object.hasOwn(themes, saved)) return saved;
  } catch {
    // The default theme also works without browser storage.
  }
  return "noapte";
}

function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = activeTheme;
  const color = root.dataset.screen === "azi" ? "--today-background" : "--background";
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue(color).trim();
}

function selectTheme(theme) {
  if (!Object.hasOwn(themes, theme)) return;
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    render();
    announce("Browserul nu a putut salva tema.");
    return;
  }
  activeTheme = theme;
  applyTheme();
}

function announce(message) {
  status.textContent = message;
  clearTimeout(statusTimeout);
  statusTimeout = setTimeout(() => { status.textContent = ""; }, 4500);
}

function heading(section, description = "") {
  return `<header class="page-heading"><h1>${section}</h1>${description ? `<p>${description}</p>` : ""}</header>`;
}

function demoData() {
  const journal = Object.fromEntries([69, 41, 13].map((ago, index) => [toISO(today - ago + 1), {
    symptoms: index === 1 ? ["Crampe"] : ["Crampe", "Oboseală"], flow: "Mediu", pain: 3 + index, impact: "Puțin",
  }]));
  return {
    periods: [69, 41, 13].map((ago, index) => ({ id: `example-${index}`, start: today - ago, end: today - ago + 4 })),
    journal: { ...journal, [toISO(today - 1)]: { symptoms: [], noSymptoms: true, mood: "Calmă" } },
    preferences: { ...defaults().preferences, fertility: true, reminder: true, usualCycleDays: 28, usualBleedingDays: 5, regularity: "regular" },
  };
}

function appData() {
  return preview ? demoData() : data;
}

function insightsFor(current) {
  return historyFor(current.periods, today, current.preferences.usualCycleDays, {
    regularity: current.preferences.regularity,
    usualBleedingDays: current.preferences.usualBleedingDays,
  });
}

function nextPeriodForDate(insights, day) {
  const recorded = insights.ordered.find(({ start }) => start > day);
  const projected = insights.projections.find(({ start }) => start > day);
  if (recorded && (!projected || recorded.start <= projected.start)) {
    return { center: recorded.start, from: recorded.start, to: recorded.start, confirmed: true };
  }
  if (!projected) return null;
  return { center: projected.start, from: projected.from, to: projected.to, confirmed: false };
}

function nextFertilityForDate(insights, day) {
  const current = insights.forecast?.fertility;
  if (current && current.ovulation >= day) return current;
  const projection = insights.projections.find(({ ovulation }) => ovulation >= day);
  return projection ? {
    ovulation: projection.ovulation,
    from: projection.fertileFrom,
    to: projection.fertileTo,
  } : null;
}

function render() {
  const raw = location.hash.slice(1);
  const section = Object.hasOwn(sectionTitles, raw) ? raw : "azi";
  if (section !== "azi") homePeriodDraft = null;
  for (const link of document.querySelectorAll(".navigation a")) {
    if (link.hash === `#${section}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = `${sectionTitles[section]} · Ritm`;
  document.documentElement.dataset.screen = section;
  applyTheme();
  const current = homePeriodDraft?.edits.size ? periodDraftData(appData(), homePeriodDraft) : appData();
  const insights = insightsFor(current);
  const banner = preview ? '<div class="preview-banner">Exemplu cu date fictive <button type="button" data-action="exit-preview">Înapoi la datele mele</button></div>' : "";
  const views = { azi: renderToday, calendar: renderCalendar, jurnal: renderJournal, istoric: renderHistory, impreuna: () => heading("Împreună") + together.render(), setari: renderSettings };
  page.innerHTML = banner + views[section](current, insights) + renderDock(section);
  mountTodayCharts(page);
  checkLocalReminders();
}

function forecastRange(from, to) {
  const options = toISO(from).slice(0, 4) === toISO(to).slice(0, 4)
    ? { day: "numeric", month: "short" }
    : { day: "numeric", month: "short", year: "numeric" };
  return `${formatDay(from, options)} – ${formatDay(to, options)}`;
}

function showForecast() {
  const { forecast, omittedCount } = insightsFor(appData());
  if (!forecast) return;
  const span = forecast.shortest === forecast.longest ? `${forecast.shortest} zile` : `${forecast.shortest}–${forecast.longest} zile`;
  openDialog("Cum s-a calculat?", `
    <dl class="forecast-facts detail-facts">
      <div><dt>Data centrală</dt><dd>${formatDay(forecast.center, fullDate)}</dd></div>
      <div><dt>Interval estimat</dt><dd>${forecastRange(forecast.from, forecast.to)}</dd></div>
      <div><dt>Cicluri folosite</dt><dd>${forecast.measuredCount}</dd></div>
      <div><dt>${forecast.assumedCycleLength ? "Durata orientativă" : forecast.usingProfile ? "Durata introdusă în Setări" : "Duratele folosite"}</dt><dd>${span}</dd></div>
      ${omittedCount ? `<div><dt>Excluse din calcul</dt><dd>${omittedCount}</dd></div>` : ""}
      ${forecast.skipped ? `<div><dt>În afara intervalului de calcul</dt><dd>${forecast.skipped}</dd></div>` : ""}
    </dl>
    ${forecast.limited ? '<p class="muted detail-note">Estimare cu incertitudine mai mare.</p>' : ""}
    <div class="dialog-actions">
      <button type="button" class="button secondary" data-action="forecast-history">Vezi istoricul</button>
      <button type="button" class="button primary" data-action="forecast-day" data-day="${forecast.center}">Vezi în calendar</button>
    </div>`);
}

function ringRange(insights) {
  const { last, forecast } = insights;
  if (!last) return null;
  const start = Math.max(last.start, today - 89);
  return { start, end: Math.max(start + 27, today, forecast?.center ?? last.end ?? today) };
}

const todayTone = {
  recorded: "recorded", continuation: "estimate", forecast: "estimate", "forecast-period": "estimate",
  ovulation: "ovulation", fertile: "fertility", follicular: "follicular", luteal: "luteal",
};

function todayIcon(name) {
  return `<span class="today-icon today-icon-${name}" aria-hidden="true"></span>`;
}

function wheelDate(insights) {
  const range = ringRange(insights);
  return range ? Math.max(range.start, Math.min(ringDay, range.end)) : today;
}

function renderCycleWheel(current, insights) {
  const range = ringRange(insights);
  const { start, end } = range ?? { start: today - 13, end: today + 14 };
  const day = wheelDate(insights);
  const info = describeDay(current.periods, insights, day, current.preferences.fertility);
  const label = info?.label ?? (range ? day > today ? "Fără estimare" : "De la ultima menstruație" : "Adaugă prima menstruație");
  const date = formatDay(day, { day: "numeric", month: "long" });
  const tones = Array.from({ length: end - start + 1 }, (_, index) => {
    const event = describeDay(current.periods, insights, start + index, current.preferences.fertility);
    return todayTone[event?.type] ?? "quiet";
  });
  const content = `<canvas class="today-dial-canvas" data-today-chart="dial" data-tones="${tones.join(",")}" data-start="${range ? start : ""}" data-selected="${range ? day - start : -1}" aria-hidden="true"></canvas>`;
  return `<div class="cycle-wheel" id="cycle-wheel">
    <div class="wheel-stage">
    ${range ? `<button class="wheel-dial" type="button" data-action="wheel-dial" data-day="${day}" data-start="${start}" data-end="${end}"
      aria-label="${date}, ${label}. Deschide fișa zilei."></button>` : '<div class="wheel-dial"></div>'}
    ${content}</div>
    ${range ? `<div class="wheel-controls">
      <button type="button" data-action="wheel-back" aria-label="Ziua precedentă" ${day === start ? "disabled" : ""}>${todayIcon("prev")}</button>
      <button type="button" data-action="wheel-today" aria-label="Revino la astăzi" ${day === today ? 'aria-current="date"' : ""}>${date}</button>
      <button type="button" data-action="wheel-next" aria-label="Ziua următoare" ${day === end ? "disabled" : ""}>${todayIcon("next")}</button>
    </div>` : ""}
    ${!preview ? `<button class="today-edit" type="button" data-action="${range ? "edit-calendar" : "add-period"}" ${range ? `data-day="${day}"` : ""}>${range ? "Editează zilele" : "Înregistrează ziua"} ${todayIcon("next")}</button>` : ""}
    <span class="sr-only" aria-live="polite" id="wheel-announcement"></span>
  </div>`;
}

function updateWheel(day, focus) {
  const current = appData();
  const insights = insightsFor(current);
  const range = ringRange(insights);
  if (!range) return;
  ringDay = Math.max(range.start, Math.min(day, range.end));
  viewedDay = ringDay;
  document.querySelector("#cycle-wheel").outerHTML = renderCycleWheel(current, insights);
  mountTodayCharts(page);
  const control = page.querySelector(`[data-action="${focus}"]`);
  const dial = page.querySelector('[data-action="wheel-dial"]');
  page.querySelector("#wheel-announcement").textContent = dial.getAttribute("aria-label");
  (control.disabled ? dial : control).focus({ preventScroll: true });
}

function renderToday(current, insights) {
  const wheel = renderHomePhaseCalendar(current, insights);
  const month = monthDates(viewedDay);
  const monthLabel = formatDay(month.start, { month: "long", year: "numeric" });
  const selectedPeriodDays = homePeriodDraft ? [...homePeriodDraft.edits.values()].filter(Boolean).length : 0;
  const removedPeriodDays = homePeriodDraft ? [...homePeriodDraft.edits.values()].filter((marked) => !marked).length : 0;
  return `<div class="today-screen">
    <header class="today-header">
      <button class="today-menu" type="button" data-action="today-menu" aria-label="Deschide meniul">Meniu</button>
      <div class="today-header-info"><h1 class="today-brand">Ritm</h1><time datetime="${toISO(today)}">${formatDay(today, { weekday: "long", day: "numeric", month: "long" })}</time></div>
      <button class="today-alert" type="button" data-action="today-reminders" aria-label="Remindere">${todayIcon("bell")}</button>
    </header>
    <div class="today-content">
      ${wheel}
      <section class="today-calendar" aria-label="Calendar lunar">
        <div class="today-calendar-heading">
          <button type="button" class="arrow" data-action="home-month-prev" aria-label="Luna anterioară">‹</button>
          <div><h2>${monthLabel}</h2></div>
          <button type="button" class="arrow" data-action="home-month-next" aria-label="Luna următoare">›</button>
        </div>
        ${homePeriodDraft ? `<div class="today-calendar-selection"><p>Selectează sau deselectează zilele menstruației. O zi nouă de început marchează automat ${usualBleedingDays(current)} zile. ${selectedPeriodDays ? `${selectedPeriodDays} selectate` : ""}${removedPeriodDays ? ` · ${removedPeriodDays} de scos` : ""}</p><div><button type="button" class="button secondary" data-action="cancel-home-period">Anulează</button><button type="button" class="button primary" data-action="save-home-period" ${homePeriodDraft.edits.size ? "" : "disabled"}>Salvează</button></div></div>` : !insights.last && !preview ? '<div class="today-calendar-empty"><p>Înregistrează prima menstruație pentru a vedea fazele și estimările în calendar.</p><div><button type="button" class="button primary" data-action="add-period">Înregistrează menstruația</button><button type="button" class="button secondary" data-action="preview">Explorează un exemplu</button></div></div>' : ""}
        <section class="today-month" aria-label="${monthLabel}">${renderMonthGrid(current, insights, month, null, null, { draft: homePeriodDraft })}</section>
        ${renderTodayCycleStats(current, insights)}
      </section>
    </div>
  </div>`;
}

function homePhases(insights, showFertility) {
  return [
    { key: "period", label: "Menstruație", color: "recorded", matches: (info) => ["recorded", "continuation", "forecast-period"].includes(info?.type) },
    { key: "follicular", label: "Fază foliculară", color: "follicular", matches: (info) => info?.phase === "follicular" && !["recorded", "continuation", "forecast-period"].includes(info.type) },
    { key: "fertile", label: "Perioadă fertilă", color: "fertility", matches: (info) => Boolean(info?.fertile) },
    { key: "ovulation", label: "Ovulație", color: "ovulation", matches: (info, day) => showFertility && (info?.type === "ovulation" || insights.projections.some((projection) => projection.ovulation === day) || insights.forecast?.fertility?.ovulation === day) },
    { key: "luteal", label: "Fază luteală", color: "luteal", matches: (info) => info?.phase === "luteal" && !["recorded", "continuation", "forecast-period"].includes(info.type) },
  ];
}

function calendarPhaseLabel(info) {
  if (!info) return "Estimare indisponibilă";
  if (info.type === "recorded") return "Menstruație înregistrată";
  if (["continuation", "forecast-period"].includes(info.type)) return "Menstruație · estimată";
  if (info.type === "fertile") return "Fereastră fertilă · estimată";
  if (info.type === "ovulation") return "Ovulație · estimată";
  return `${info.phaseLabel ?? "Estimare indisponibilă"}${info.confirmed ? "" : " · estimată"}`;
}

function renderHomePhaseCalendar(current, insights) {
  const { start, end } = monthDates(viewedDay);
  const days = end - start;
  const phases = homePhases(insights, current.preferences.fertility);
  const marks = phases.map((phase) => Array.from({ length: days }, (_, index) => {
    const day = start + index;
    return phase.matches(describeDay(current.periods, insights, day, current.preferences.fertility), day) ? 1 : 0;
  }));
  const fields = phases.map((phase,index) => {
    const name = current.preferences.phaseNames?.[phase.key] ?? phase.label;
    const layout = phaseLegendLayout(index);
    const pathId = `planner-arc-${phase.key}`;
    return `<label class="planner-label">
      <svg viewBox="0 0 660 660" aria-hidden="true" focusable="false">
        <defs><path id="${pathId}" d="${layout.path}"/></defs>
        <text dy="0.33em"><textPath href="#${pathId}" startOffset="${layout.textStart}">${escape(name)}</textPath></text>
      </svg>
      <input class="planner-name" style="left:${layout.x}%;top:${layout.y}%;width:${layout.width}%;--angle:${layout.rotation}deg" aria-label="Denumire pentru ${phase.label}" data-phase-name="${phase.key}" maxlength="50" value="${escape(name)}" ${preview ? "disabled" : ""}>
    </label>`;
  }).join("");
  const monthLabel = formatDay(start, {month:"long", year:"numeric"});
  const estimateDay = insights.forecast?.center;
  const countdown = periodCountdownLabel(estimateDay, today);
  const estimatedPeriodDate = Number.isInteger(estimateDay) ? formatDay(estimateDay, fullDate) : null;
  const todayDate = formatDay(today, { day: "numeric", month: "long", year: "numeric" });
  const phaseSummary = phases.map((phase, index) => {
    const markedDays = marks[index].flatMap((active, day) => active ? [day + 1] : []);
    const name = current.preferences.phaseNames?.[phase.key] ?? phase.label;
    return `${name}: ${markedDays.join(", ") || "fără zile marcate"}`;
  }).join(". ");
  return `<section class="phase-planner" aria-label="Calendarul fazelor">
    <h2 class="planner-title">Calendarul ciclului</h2><p class="planner-month">${monthLabel}</p>
    <div class="planner-sheet"><canvas data-today-chart="month-phase-wheel" data-days="${days}" data-today="${today >= start && today < end ? today - start : -1}" data-selected="${viewedDay - start}" data-marks="${marks.map(row=>row.join("")).join(";")}" role="img" aria-label="${escape(monthLabel + ". " + phaseSummary)}"></canvas>
    <button class="planner-center" type="button" data-action="home-today" aria-label="${escape(`Astăzi, ${todayDate}. ${countdown ?? "Estimare indisponibilă"}${estimatedPeriodDate ? `; menstruație estimată ${estimatedPeriodDate}` : ""}. Apasă pentru a reveni la calendarul de astăzi.`)}" ${viewedDay === today ? 'aria-current="date"' : ""}>
      <time datetime="${toISO(today)}">Astăzi</time>
      <strong>${countdown ?? "—"}</strong>
      <span>${estimatedPeriodDate ? `Menstruație estimată · ${formatDay(estimateDay, { day: "numeric", month: "short" })}` : "Estimare indisponibilă"}</span>
    </button>
    ${fields}</div>
  </section>`;
}

function renderTodayCycleStats(current, insights) {
  const selectedInfo = describeDay(current.periods, insights, viewedDay, current.preferences.fertility);
  const nextPeriod = nextPeriodForDate(insights, viewedDay);
  const fertility = current.preferences.fertility ? nextFertilityForDate(insights, viewedDay) : null;
  if (!nextPeriod && !selectedInfo) return "";
  const daysUntilOvulation = fertility?.ovulation - viewedDay;
  const ovulationTiming = daysUntilOvulation === 0 ? "Data selectată coincide cu ovulația estimată"
    : daysUntilOvulation > 0 ? `${daysUntilOvulation} zile până la ovulația estimată`
      : `${Math.abs(daysUntilOvulation)} zile după ovulația estimată`;
  const measuredIntervals = insights.intervals.filter(({ length, omitted }) => !omitted && validCycleLength(length)).slice(-6);
  const regularity = insights.regularity === "regular" ? "Regulat" : insights.regularity === "irregular" ? "Neregulat · incertitudine mai mare" : "Necunoscut";
  const regularityQualifier = measuredIntervals.length < 2 && insights.regularity !== "unknown" ? " · declarată" : "";
  return `<section class="today-cycle-stats" aria-label="Estimările următorului ciclu">
    <h3>Estimările ciclului</h3>
    <p class="selected-day-context">Data selectată: ${formatDay(viewedDay, fullDate)}</p>
    <div class="today-stat-grid">
      ${nextPeriod ? `<div><span>${nextPeriod.confirmed ? "Următoarea menstruație înregistrată" : "Următoarea menstruație estimată"}</span><strong>${formatDay(nextPeriod.center, fullDate)}</strong><small>${nextPeriod.confirmed ? "Dată confirmată din istoricul tău" : forecastRange(nextPeriod.from, nextPeriod.to)}</small></div>`
        : '<div><span>Menstruație următoare</span><strong>Estimare indisponibilă</strong></div>'}
      <div><span>Ziua ciclului</span><strong>${selectedInfo?.cycleDay ? `Ziua ${selectedInfo.cycleDay}` : "—"}</strong></div>
      <div><span>Faza la data selectată</span><strong>${calendarPhaseLabel(selectedInfo)}</strong></div>
      <div><span>Durata medie a ciclului</span><strong>${insights.typical ?? current.preferences.usualCycleDays ?? 28} zile${insights.typical === null ? " · reper orientativ" : ""}</strong></div>
      <div><span>Durata obișnuită</span><strong>${usualBleedingDays(current)} zile</strong></div>
      <div><span>Regularitate</span><strong>${regularity}${regularityQualifier}</strong></div>
      ${fertility ? `<div><span>Ovulație estimată</span><strong>${formatDay(fertility.ovulation, { day: "numeric", month: "long", year: "numeric" })}</strong><small>${ovulationTiming}</small></div>
      <div><span>Fereastră fertilă estimată</span><strong>${selectedInfo?.fertile ? "Include data selectată" : forecastRange(fertility.from, fertility.to)}</strong></div>` : ""}
    </div>
    <p class="forecast-caution">Estimările sunt orientative, nu reprezintă un diagnostic și nu trebuie folosite pentru contracepție.</p>
  </section>`;
}

function renderDock(section) {
  const item = (route, icon) => `<a href="#${route}" ${section === route ? 'aria-current="page"' : ""} ${route === "jurnal" ? 'data-action="journal-today"' : ""}>${todayIcon(icon)}<span>${sectionTitles[route]}</span></a>`;
  return `<nav class="today-nav" aria-label="Navigare rapidă">
      ${item("azi", "today")}${item("calendar", "calendar")}
      <button class="today-add" type="button" data-action="${homePeriodDraft ? "cancel-home-period" : "add-period"}" aria-label="${homePeriodDraft ? "Anulează editarea zilelor menstruației" : "Adaugă menstruație"}" ${preview ? "disabled" : ""}>${homePeriodDraft ? '<span aria-hidden="true">×</span>' : todayIcon("add")}</button>
      ${item("jurnal", "journal")}${item("istoric", "history")}
    </nav>`;
}

function showTodayReminders() {
  const current = appData();
  const { forecast } = insightsFor(current);
  const enabled = current.preferences.reminder;
  openDialog("Remindere", `<p>${enabled ? "Reminderul de menstruație este activ." : "Reminderul de menstruație este dezactivat."}</p>
    ${enabled && forecast ? `<p class="muted">Următorul interval estimat · ${forecastRange(forecast.from, forecast.to)}</p>` : ""}
    <p class="muted">Notificările dispozitivului apar numai când aplicația este deschisă.</p>
    <div class="dialog-actions"><a class="button primary" href="#setari" data-action="today-reminder-settings">Setări</a></div>`);
}

function checkLocalReminders() {
  if (typeof Notification !== "function" || Notification.permission !== "granted" || preview) return;
  const preferences = data.preferences;
  const reminders = preferences.reminders;
  const { forecast } = insightsFor(data);
  const lead = preferences.reminderDays ?? 3;
  const candidates = [];
  if (forecast) {
    const periodDays = forecast.center - today;
    const fertileDays = forecast.fertility ? forecast.fertility.from - today : null;
    const ovulationDays = forecast.fertility ? forecast.fertility.ovulation - today : null;
    if (preferences.reminder && reminders.period && periodDays >= 0 && periodDays <= lead) candidates.push(["period", forecast.center, "Se apropie data estimată a menstruației."]);
    if (reminders.fertile && fertileDays !== null && fertileDays >= 0 && fertileDays <= lead) candidates.push(["fertile", forecast.fertility.from, "Începe fereastra fertilă estimată."]);
    if (reminders.ovulation && ovulationDays !== null && ovulationDays >= 0 && ovulationDays <= lead) candidates.push(["ovulation", forecast.fertility.ovulation, "Se apropie ziua estimată a ovulației."]);
    if (reminders.delay && today > forecast.center) candidates.push(["delay", forecast.center, "Estimarea anterioară a trecut. Înregistrează menstruația dacă a început."]);
  }
  if (reminders.daily && !data.journal[toISO(today)]) candidates.push(["daily", today, "Ai un memento pentru jurnalul zilnic."]);
  for (const [kind, reminderDay, message] of candidates) {
    const keyName = `ritm-web.reminder.${kind}`;
    try {
      if (localStorage.getItem(keyName) === toISO(reminderDay)) continue;
      new Notification("Ritm", {
        body: preferences.discreetNotifications ? "Ai un memento disponibil." : message,
        tag: `ritm-${kind}-${toISO(reminderDay)}`,
      });
      localStorage.setItem(keyName, toISO(reminderDay));
    } catch {
      announce("Browserul nu a putut afișa sau salva notificarea locală.");
      return;
    }
  }
}

function monthDates(day = viewedDay) {
  const start = toDay(`${toISO(day).slice(0, 7)}-01`);
  const date = new Date(toISO(start));
  date.setUTCMonth(date.getUTCMonth() + 1);
  return { start, end: date.valueOf() / 86_400_000, offset: (new Date(toISO(start)).getUTCDay() + 6) % 7 };
}

function cycleCalendarDates(current, insights, offset = cycleOffset) {
  const starts = insights.ordered.map(({ start }) => start);
  const latest = insights.last?.start;
  if (!Number.isInteger(latest)) return null;
  const profileLength = current.preferences.usualCycleDays ?? 28;
  const typicalLength = Math.max(1, Math.round(insights.forecast ? insights.forecast.center - latest : insights.typical ?? profileLength));
  let start;
  let nextStart;
  if (offset < 0) {
    const index = starts.length - 1 + offset;
    if (index < 0) return null;
    start = starts[index];
    nextStart = starts[index + 1];
  } else if (offset === 0) {
    start = latest;
    nextStart = Number.isFinite(insights.forecast?.center) ? Math.round(insights.forecast.center) : undefined;
  } else {
    const projection = insights.projections.find(({ index }) => index === offset);
    const nextProjection = insights.projections.find(({ index }) => index === offset + 1);
    start = Number.isFinite(projection?.start) ? Math.round(projection.start) : undefined;
    nextStart = Number.isFinite(nextProjection?.start) ? Math.round(nextProjection.start) : (start === undefined ? undefined : start + typicalLength);
  }
  if (!Number.isInteger(start) || !Number.isInteger(nextStart) || nextStart <= start) return null;
  return {
    start,
    nextStart,
    end: nextStart + 1,
    offset: (new Date(toISO(start)).getUTCDay() + 6) % 7,
    length: nextStart - start,
  };
}

function renderMonthGrid(current, insights, { start, end, offset }, selection = null, cycleStart = null, home = null) {
  const homePeriodDraft = home?.draft;
  const roving = !home && !selection && calendarView === "year";
  const homePeriodStart = Boolean(homePeriodDraft);
  return `<div class="month-grid">${weekdays.map((label) => `<span class="weekday">${label}</span>`).join("")}${"<span></span>".repeat(offset)}
      ${Array.from({ length: end - start }, (_, index) => {
        const day = start + index;
        const cycleDay = Number.isInteger(cycleStart) ? day - cycleStart + 1 : null;
        const info = describeDay(current.periods, insights, day, current.preferences.fertility);
        const entry = current.journal[toISO(day)];
        const matches = !home && !selection && calendarSymptom && entry?.symptoms?.includes(calendarSymptom);
        const hasJournal = Boolean(entry && (homePeriodStart || selection || !calendarSymptom || matches));
        const action = selection ? "pick-period-day" : homePeriodStart ? "pick-home-period" : "day";
        const edit = selection?.edits.get(day);
        const selected = edit ?? (info?.type === "recorded" || info?.type === "continuation");
        const homeEdit = homePeriodDraft?.edits.get(day);
        const homeSelected = homeEdit ?? Boolean(recordedOn(current.periods, day));
        const markType = day > today ? "continuation" : "recorded";
        const type = homePeriodStart && homeEdit !== undefined ? homeEdit ? markType : "unmarked" : edit === true ? markType : edit === false ? "unmarked" : info?.type ?? "";
        const center = (info?.center || info?.type === "forecast-period" && info.start === info.forecastCenter) && edit == null && homeEdit == null ? "forecast-center" : "";
        const estimated = Boolean(type && type !== "recorded" && type !== "unmarked");
        const phase = type === "forecast" ? info.phase : type;
        const phaseClass = !selection && !homePeriodStart && info?.phase ? `phase-${info.phase}` : "";
        const fertileOverlay = !selection && !homePeriodStart && info?.fertile && info.type === "fertile" ? "fertile-overlap" : "";
        const elapsed = day < today && type !== "forecast-period" && type !== "continuation";
        const estimateClass = estimated ? (elapsed ? "elapsed-day" : "estimated-day") : "";
        const markerClass = !home && !selection ? calendarMarkerClass(info?.type) : "";
        const marker = markerClass ? `<i class="${markerClass}" aria-hidden="true"></i>` : "";
        const dateText = cycleDay !== null ? `<span class="month-day-cycle-date" aria-hidden="true">${formatDay(day, { day: "numeric", month: "short" })}</span>` : "";
        const markedLabel = day > today ? "Continuare estimată, marcată pentru salvare" : "Zi marcată pentru salvare";
        const dayDescription = homePeriodStart ? homeEdit === true ? "Zi de menstruație selectată" : homeEdit === false ? "Zi de menstruație deselectată" : homeSelected ? "Menstruație înregistrată, atinge pentru a deselecta" : "Atinge pentru a selecta ziua ca început al menstruației" : edit === true ? markedLabel : edit === false ? "Zi scoasă din selecție" : info?.label;
        const possibleStartPhase = info?.type === "forecast" ? `${info.phaseLabel} estimată` : "";
        const label = [formatDay(day, { dateStyle: "full" }), dayDescription, possibleStartPhase, info?.cycleDay ? `ziua ${info.cycleDay} a ciclului` : "", info?.fertile ? "în fereastra fertilă estimată" : "", matches ? calendarSymptom : hasJournal ? "notiță în jurnal" : ""].filter(Boolean).join(", ");
        const focus = selection ? `tabindex="-1" aria-pressed="${selected}"` : roving ? `tabindex="${day === viewedDay ? 0 : -1}"` : "";
        const selectedDay = !selection && day === viewedDay ? 'data-selected="true"' : "";
        const disabled = selection && day > selection.limit || homePeriodStart && day > today && homeEdit == null;
        const pressed = selection ? `aria-pressed="${selected}"` : homePeriodStart ? `aria-pressed="${homeSelected}"` : "";
        return `<button type="button" class="month-day ${phase} ${phaseClass} ${fertileOverlay} ${center} ${estimateClass} ${matches ? "symptom-match" : ""} ${homePeriodStart ? "home-period-choice" : ""}" data-action="${action}" data-day="${day}" ${day === today ? 'aria-current="date"' : ""} ${selectedDay} ${focus} ${pressed} ${disabled ? "disabled" : ""} aria-label="${escape(label)}"><span class="month-day-number">${cycleDay ?? index + 1}</span>${dateText}${marker}${hasJournal ? '<i class="dot" aria-hidden="true"></i>' : ""}</button>`;
      }).join("")}</div>`;
}

function forecastHint(reason) {
  const messages = {
    history: "Înregistrează începutul menstruației pentru a vedea o estimare inițială bazată pe un ciclu orientativ de 28 de zile. O poți personaliza în Setări.",
    variable: "Verifică ultima înregistrare. Zilele marcate depășesc data centrală calculată.",
    expired: "Intervalul estimat anterior a trecut. Adaugă o menstruație când o poți înregistra.",
  };
  return messages[reason] ?? "";
}

function renderCalendarForecast(current, { forecast, reason }) {
  if (!forecast) return `<section class="paper calendar-forecast"><h2>Estimările ciclului</h2><p class="muted">${forecastHint(reason)}</p></section>`;
  const fertility = current.preferences.fertility ? forecast.fertility : null;
  const forecastDate = formatForecastDate(forecast.center);
  return `<section class="paper calendar-forecast" aria-label="Estimările ciclului">
      <div class="calendar-forecast-grid">
        <div><p class="eyebrow">Următoarea menstruație estimată</p>
          <button class="forecast-jump" type="button" data-action="forecast-basis" aria-label="${forecastDate}. Cum s-a calculat?">${forecastDate}</button>
          <p>Interval orientativ de început ${forecastRange(forecast.from, forecast.to)}</p>
          <p>Durată orientativă ${forecast.bleedingDays} ${forecast.bleedingDays === 1 ? "zi" : "zile"}</p>
        </div>
        <div><p class="eyebrow">Ovulație estimată</p>
          ${fertility ? `<button class="forecast-jump ovulation-jump" type="button" data-action="forecast-day" data-day="${fertility.ovulation}">în jur de ${formatDay(fertility.ovulation, { day: "numeric", month: "long" })}</button>
                <p>Fereastră fertilă estimată ${forecastRange(fertility.from, fertility.to)}</p>`
            : current.preferences.fertility ? "<p>Istoricul actual nu permite afișarea unei date orientative.</p>"
              : '<button class="text-action" type="button" data-action="show-fertility">Afișează ovulația</button>'}
        </div>
      </div>
      ${forecast.assumedCycleLength ? '<p class="forecast-caution">Estimare inițială bazată pe un ciclu orientativ de 28 de zile. Datele sunt aproximative și nu trebuie folosite pentru contracepție.</p>' : '<p class="forecast-caution">Estimările sunt orientative și nu trebuie folosite pentru contracepție.</p>'}
    </section>`;
}

function renderCalendar(current, insights) {
  const month = monthDates();
  const annual = calendarView === "year";
  const cycleView = calendarView === "cycle";
  const cycle = cycleView ? cycleCalendarDates(current, insights) : null;
  const year = toISO(month.start).slice(0, 4);
  const months = annual ? Array.from({ length: 12 }, (_, index) => monthDates(toDay(`${year}-${String(index + 1).padStart(2, "0")}-01`))) : [month];
  const dates = cycleView && cycle ? cycle : month;
  const fertility = current.preferences.fertility ? insights.forecast?.fertility : null;
  const hasContinuation = current.periods.some(({ start, end }) => (end ?? start) > today &&
    (end ?? start) >= months[0].start && start < months.at(-1).end);
  const hasForecastPeriods = insights.projections.some(({ start, end }) => start < months.at(-1).end && end >= months[0].start);
  const canPrevious = !cycleView || !cycle || Boolean(cycleCalendarDates(current, insights, cycleOffset - 1));
  const canNext = !cycleView || !cycle || Boolean(cycleCalendarDates(current, insights, cycleOffset + 1));
  const cycleLabel = cycle ? `Ciclu ${formatDay(cycle.start, { day: "numeric", month: "short" })} – ${formatDay(cycle.nextStart, { day: "numeric", month: "short", year: "numeric" })}` : null;
  const calendarLabel = annual ? year : cycleView && cycleLabel ? cycleLabel : formatDay(month.start, { month: "long", year: "numeric" });
  const phaseChips = `<ul class="calendar-phase-chips" aria-label="Fazele ciclului">
    <li class="phase-chip phase-menstruation"><i aria-hidden="true"></i>Menstruație</li>
    ${insights.forecast ? '<li class="phase-chip phase-follicular"><i aria-hidden="true"></i>Foliculară</li><li class="phase-chip phase-luteal"><i aria-hidden="true"></i>Luteală</li>' : ""}
    ${fertility ? '<li class="phase-chip phase-fertile"><i aria-hidden="true"></i>Fereastră fertilă estimată</li><li class="phase-chip phase-ovulation"><i aria-hidden="true"></i>Ovulație estimată</li>' : ""}
  </ul>`;
  const legend = `<div class="legend"><span><i class="recorded"></i>Menstruație înregistrată</span>${hasForecastPeriods || hasContinuation ? '<span><i class="forecast-period"></i>Menstruație estimată</span>' : ""}${insights.forecast ? '<span><i class="forecast"></i>Interval posibil de început</span><span><i class="follicular"></i>Fază foliculară</span><span><i class="luteal"></i>Fază luteală</span>' : ""}${fertility ? '<span><i class="ovulation"></i>Ovulație estimată</span><span><i class="fertile"></i>Fereastră fertilă estimată</span>' : ""}${calendarSymptom ? `<span><i class="symptom-key"></i>${escape(calendarSymptom)}</span>` : ""}<span class="legend-current"><i></i>Astăzi</span></div>`;
  return `
    ${heading("Calendar")}
    ${renderCalendarForecast(current, insights)}
    <section class="paper ${annual ? "calendar-year-card" : "month-card"}">
      <div class="calendar-sticky">
        <div class="month-heading"><button class="arrow" aria-label="${annual ? "Anul anterior" : cycleView ? "Ciclul anterior" : "Luna anterioară"}" data-action="previous" ${canPrevious ? "" : "disabled"}>‹</button><h2>${calendarLabel}</h2><button class="arrow" aria-label="${annual ? "Anul următor" : cycleView ? "Ciclul următor" : "Luna următoare"}" data-action="next" ${canNext ? "" : "disabled"}>›</button></div>
        <div class="calendar-toolbar">
          <div class="registration-views calendar-view-toggle" role="group" aria-label="Vizualizare calendar">
            <button type="button" data-action="calendar-month" aria-pressed="${!annual && !cycleView}">Lună</button>
            <button type="button" data-action="calendar-cycle" aria-pressed="${!annual && calendarView === "cycle"}" ${cycleCalendarDates(current, insights) ? "" : "disabled"}>Ciclu</button>
            <button type="button" data-action="calendar-year" aria-pressed="${annual}">An</button>
          </div>
          <label class="field calendar-filter">Simptom<select id="calendar-symptom">
            <option value="">Fără filtru</option>${symptoms.map((name) => `<option ${name === calendarSymptom ? "selected" : ""}>${escape(name)}</option>`).join("")}
          </select></label>
        </div>
        ${phaseChips}
      </div>
      ${annual ? `<div class="registration-year calendar-year">${months.map((dates) => `<section class="month-card calendar-month" aria-label="${formatDay(dates.start, { month: "long", year: "numeric" })}">
        <h4>${formatDay(dates.start, { month: "long" })}</h4>${renderMonthGrid(current, insights, dates)}</section>`).join("")}</div>` : renderMonthGrid(current, insights, dates, null, cycle?.start ?? null)}
      ${legend}
    </section>
    <div class="calendar-actions">${preview ? "" : '<button class="button primary" data-action="add-period">Înregistrează menstruația</button>'}${!preview && current.periods.length ? '<button class="button secondary" data-action="edit-calendar">Editează zilele</button>' : ""}<button class="text-action" data-action="current-cycle">${annual ? "Anul curent" : cycleView ? "Ciclul curent" : "Luna curentă"}</button></div>
    ${current.preferences.fertility ? '<p class="muted caveat">Estimările din calendar sunt orientative. Nu le folosi pentru contracepție.</p>' : ""}
  `;
}

function renderJournal(current) {
  const date = toISO(journalDay);
  return `
    ${heading("Jurnal")}
    <section class="paper journal-card">
      <div class="journal-toolbar">
        <label class="field date-switch">Ziua jurnalului<input type="date" id="journal-date" max="${toISO(today)}" value="${date}"></label>
        ${preview ? "" : '<button type="button" class="button secondary" data-action="journal-shortcuts">Scurtături</button>'}
      </div>
      <form id="journal-form" data-journal-day="${journalDay}">
        ${journalFields(current.journal[date] ?? {}, shortcutsFor(current.preferences), preview)}
        ${preview ? "" : '<button type="submit" class="button primary">Salvează jurnalul</button>'}
      </form>
    </section>
  `;
}

function showShortcuts() {
  openDialog("Scurtături pentru jurnal", `<form id="shortcut-form">
    <fieldset><legend>Alege până la 5 câmpuri</legend><div class="chips">${shortcutFields(shortcutsFor(data.preferences))}</div></fieldset>
    <p class="form-error" role="alert"></p>
    <div class="dialog-actions"><button type="submit" class="button primary">Salvează scurtăturile</button></div>
  </form>`);
}

function renderComparison(current, insights) {
  const { rows, reviewed, matching, matchedDays, maxLength } = compareCycles(insights.ordered, current.journal, historySymptom, today);
  const size = comparisonPage();
  const offset = Math.min(historyOffset, Math.floor((maxLength - 1) / size) * size);
  const visible = Array.from({ length: Math.min(size, maxLength - offset) }, (_, index) => offset + index + 1);
  const summary = reviewed ? `${historySymptom} · ${matching} din ${reviewed} ${reviewed === 1 ? "ciclu cu jurnal de simptome" : "cicluri cu jurnal de simptome"}`
    : "Înregistrează simptomele în jurnal pentru a le compara.";
  const matches = matchedDays.slice(0, 8).join(", ");
  return `<section class="paper comparison-card">
    <div class="section-title"><h2>Compară ciclurile</h2>
      <label class="field comparison-picker">Simptom<select id="history-symptom">
        ${symptoms.map((name) => `<option ${name === historySymptom ? "selected" : ""}>${name}</option>`).join("")}</select></label>
    </div>
    <p class="comparison-summary">${summary}</p>
    ${matches ? `<p class="muted comparison-days">Zile în care ai notat simptomul · ${matches}${matchedDays.length > 8 ? ` și încă ${matchedDays.length - 8}` : ""}</p>` : ""}
    ${rows.length ? `
      <div class="comparison-scroll" tabindex="0" aria-label="Comparația pe zile de ciclu">
        <table class="comparison-table">
          <thead><tr><th scope="col">Ziua ciclului</th>${visible.map((day) => `<th scope="col">${day}</th>`).join("")}</tr></thead>
          <tbody>${rows.map(({ start, end, ongoing, days }) => `<tr>
            <th scope="row">${formatDay(start)}${ongoing ? "<small>Actual</small>" : ""}</th>
            ${visible.map((day) => {
              const date = start + day - 1;
              if (date > end) return "<td></td>";
              const kind = days.get(day);
              const title = `${formatDay(date)} · ${kind === "match" ? historySymptom : kind === "checked" ? "Zi notată" : "Fără date despre simptome"}`;
              return `<td>${kind ? `<button type="button" class="comparison-cell ${kind}" data-action="day" data-day="${date}" aria-label="${title}" title="${title}">${kind === "match" ? "●" : "◦"}</button>`
                : `<span class="comparison-cell missing" title="${title}" aria-label="${title}">·</span>`}</td>`;
            }).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>
      <div class="comparison-footer">
        <div class="legend comparison-legend"><span><i class="symptom-key"></i>Simptom notat</span><span><i class="checked-key"></i>Zi notată</span><span><i class="missing-key"></i>Fără date</span></div>
        ${maxLength > size ? `<div class="comparison-controls">
          <button type="button" class="arrow" data-action="comparison-previous" aria-label="Zilele anterioare" ${offset === 0 ? "disabled" : ""}>‹</button>
          <span>${offset + 1}–${visible.at(-1)}</span>
          <button type="button" class="arrow" data-action="comparison-next" aria-label="Zilele următoare" ${offset + visible.length >= maxLength ? "disabled" : ""}>›</button>
        </div>` : ""}
      </div>` : ""}
  </section>`;
}

function renderHistory(current, insights) {
  const value = (number) => number === null ? "—" : `${number} zile`;
  const entries = Object.values(current.journal);
  const counts = symptoms.map((symptom) => [symptom, entries.filter((entry) => entry.symptoms?.includes(symptom)).length]).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
  const intervals = new Map(insights.intervals.map((interval) => [interval.id, interval]));
  const periods = [...insights.ordered].reverse().map(({ id, start, end, excluded }) => {
    const dates = end !== null && end !== start ? forecastRange(start, end) : formatDay(start);
    const year = toISO(start).slice(0, 4);
    const showYear = end === null || toISO(end).slice(0, 4) === year;
    const count = end !== null ? end - start + 1 - (excluded?.length ?? 0) : null;
    const interval = intervals.get(id);
    const difference = current.periods.find((period) => period.id === id)?.forecastDifference;
    return `<li><div><strong>${dates}</strong><small>${showYear ? year : ""}${end === null ? " · final neînregistrat" : excluded?.length ? ` · ${count} zile marcate` : ""}</small>
      ${interval ? `<small>Ciclu de ${interval.length} zile${interval.omitted ? " · exclus din estimări" : ""}</small>` : ""}</div>
      ${Number.isInteger(difference) ? `<small>Înregistrată cu ${Math.abs(difference)} ${Math.abs(difference) === 1 ? "zi" : "zile"} ${difference < 0 ? "mai devreme" : difference > 0 ? "mai târziu" : "la data centrală"} față de estimare</small>` : ""}
      ${preview ? "" : `<div class="history-actions">
        ${interval ? `<button type="button" class="text-action" data-action="toggle-forecast-cycle" data-id="${escape(id)}">${interval.omitted ? "Include" : "Exclude"} din estimări</button>` : ""}
        <button type="button" class="text-action" data-action="edit-period" data-id="${escape(id)}">Modifică zilele</button>
        <button type="button" class="text-action danger" data-action="delete-period" data-id="${escape(id)}">Șterge</button></div>`}</li>`;
  }).join("");
  return `
    <div class="history-heading">${heading("Istoric")}<button type="button" class="button secondary" data-action="report">Raport PDF</button></div>
    <div class="stats-grid">
      <section class="paper"><h2>Durata medie a ciclului</h2><strong>${value(insights.typical)}</strong></section>
      <section class="paper"><h2>Durată tipică a menstruației</h2><strong>${value(insights.usualBleeding)}</strong></section>
      <section class="paper"><h2>Diferența între cicluri</h2><strong>${value(insights.variation)}</strong></section>
      <section class="paper"><h2>Cel mai scurt ciclu</h2><strong>${value(insights.lengths.length ? Math.min(...insights.lengths) : null)}</strong></section>
      <section class="paper"><h2>Cel mai lung ciclu</h2><strong>${value(insights.lengths.length ? Math.max(...insights.lengths) : null)}</strong></section>
    </div>
    ${renderComparison(current, insights)}
    ${insights.lengths.length ? `<section class="paper stats-chart"><h2>Lungimea ultimelor cicluri</h2><ol>${insights.intervals.slice(-6).map(({ length, start, omitted }) => `<li><span>${formatDay(start)}</span><i><i style="width:${length / Math.max(...insights.lengths) * 100}%"></i></i><strong>${length} zile</strong>${omitted ? '<span class="sr-only">Exclus din estimări</span>' : ""}</li>`).join("")}</ol></section>` : ""}
    <div class="history-grid">
      <section class="paper"><h2>Menstruații</h2>${periods ? `<ul class="item-list">${periods}</ul>` : '<p class="muted">Istoricul apare după prima înregistrare.</p>'}</section>
      <section class="paper"><h2>Simptome frecvente</h2>${counts.length ? `<ul class="item-list">${counts.map(([symptom, count]) => `<li><span>${symptom}</span><strong>${count} ${count === 1 ? "zi" : "zile"}</strong></li>`).join("")}</ul>` : '<p class="muted">Simptomele apar aici după ce le notezi în jurnal.</p>'}</section>
    </div>
  `;
}

function showReport() {
  const since = new Date(toISO(today));
  since.setUTCDate(1);
  since.setUTCMonth(since.getUTCMonth() - 2);
  openDialog("Raport pentru consultație", `<form id="report-form" class="report-form">
    <div class="form-grid"><label class="field">De la<input name="from" type="date" required max="${toISO(today)}" value="${since.toISOString().slice(0, 10)}"></label>
      <label class="field">Până la<input name="to" type="date" required max="${toISO(today)}" value="${toISO(today)}"></label></div>
    <fieldset><legend>Ce apare în raport</legend><div class="chips">
      <label class="chip"><input type="checkbox" name="periods" checked><span>Menstruații</span></label>
      <label class="chip"><input type="checkbox" name="pain"><span>Intensitatea durerii</span></label>
      <label class="chip"><input type="checkbox" name="impact"><span>Efectul asupra activităților</span></label>
    </div></fieldset>
    <fieldset><legend>Simptome incluse</legend><div class="chips">${symptoms.map((name) => `<label class="chip"><input type="checkbox" name="symptom" value="${name}"><span>${name}</span></label>`).join("")}</div></fieldset>
    <div class="report-preview" id="report-preview" aria-label="Previzualizare raport"></div>
    <div class="dialog-actions"><button type="submit" class="button primary">Imprimă / salvează PDF</button></div>
  </form>`, "report-dialog");
  previewReport();
}

function previewReport(print = false) {
  const form = dialog.querySelector("#report-form");
  const values = new FormData(form);
  const from = toDay(values.get("from"));
  const to = toDay(values.get("to"));
  const valid = from !== null && to !== null && from <= to && to <= today;
  const periods = values.has("periods");
  const selected = values.getAll("symptom");
  const pain = values.has("pain");
  const impact = values.has("impact");
  const observations = selected.length || pain || impact;
  const enabled = valid && (periods || observations);
  const output = dialog.querySelector("#report-preview");
  form.querySelector('[type="submit"]').disabled = !enabled;
  if (!enabled) {
    output.innerHTML = `<p class="muted">${valid ? "Alege datele pe care vrei să le incluzi." : "Alege un interval valid."}</p>`;
    return;
  }
  const rows = reportRows(appData(), { from, to, periods, selected, pain, impact });
  const column = (label, visible) => visible ? `<th scope="col">${label}</th>` : "";
  const cell = (value, visible) => visible ? `<td>${escape(value || "—")}</td>` : "";
  output.innerHTML = `<header class="report-heading"><h3>Ritm · Istoric pentru consultație</h3>
    <p>${formatDay(from, fullDate)} – ${formatDay(to, fullDate)}</p>${preview ? '<p>Exemplu cu date fictive</p>' : ""}</header>
    ${periods ? `<section><h4>Menstruații</h4>${rows.bleeding.length ? `<table><thead><tr><th scope="col">Zile înregistrate</th><th scope="col">Durată</th></tr></thead><tbody>
        ${rows.bleeding.map(({ first, last, days, complete }) => `<tr><td>${first === last ? formatDay(first, fullDate) : forecastRange(first, last)}</td><td>${days} ${days === 1 ? "zi" : "zile"}${complete ? "" : " în interval"}</td></tr>`).join("")}
      </tbody></table>` : "<p>În acest interval nu sunt menstruații înregistrate.</p>"}</section>` : ""}
    ${observations ? `<section><h4>Observații din jurnal</h4>${rows.observations.length ? `<table><thead><tr>
        <th scope="col">Dată</th>${column("Simptome", selected.length)}${column("Durere", pain)}${column("Activități", impact)}</tr></thead><tbody>
        ${rows.observations.map(({ date, symptoms: logged, intensity, effect }) => `<tr><td>${formatDay(toDay(date), fullDate)}</td>
          ${cell(logged.join(", "), selected.length)}${cell(intensity == null ? "" : `${intensity}/10`, pain)}${cell(effect, impact)}</tr>`).join("")}
      </tbody></table>` : "<p>În acest interval nu sunt observații pentru câmpurile selectate.</p>"}</section>` : ""}`;
  if (print) {
    const printable = document.querySelector("#report-print");
    printable.innerHTML = output.innerHTML;
    document.body.classList.add("printing-report");
    window.print();
  }
}

function renderSettings(current, insights) {
  return `
    ${heading("Setări")}
    <div class="settings-grid">
      <section class="paper theme-card" aria-labelledby="theme-heading">
        <h2 id="theme-heading">Temă de culoare</h2>
        <div class="theme-options" role="radiogroup" aria-labelledby="theme-heading">${Object.entries(themes).map(([id, name]) => `
          <label class="theme-option">
            <span class="theme-swatch" data-theme="${id}" aria-hidden="true"><i></i><i></i><i></i></span>
            <input type="radio" name="theme" value="${id}" ${activeTheme === id ? "checked" : ""}>
            <span class="theme-name">${name}</span>
          </label>`).join("")}
        </div>
      </section>
      <section class="paper"><h2>Ce vrei să urmărești</h2>
        <label class="preference"><span><strong>Ovulație și fazele ciclului</strong><small>Afișează estimări orientative, inclusiv după prima înregistrare.</small></span><input type="checkbox" data-preference="fertility" ${current.preferences.fertility ? "checked" : ""} ${preview ? "disabled" : ""}></label>
        <label class="preference"><span><strong>Reminder pentru menstruație</strong><small>Apare în aplicație înaintea intervalului estimat.</small></span><input type="checkbox" data-preference="reminder" ${current.preferences.reminder ? "checked" : ""} ${preview ? "disabled" : ""}></label>
        ${preview ? "" : `<form id="cycle-profile-form">
          ${current.periods.length ? `<label class="field">Prima zi a ultimei menstruații înregistrate<input name="lastPeriod" type="date" max="${toISO(today)}" value="${toISO(insights.last.start)}"></label>` : ""}
          <label class="field">Durata obișnuită a ciclului<select name="cycleDays">
            <option value="">Nu știu — folosim provizoriu 28 de zile</option>${Array.from({ length: 76 }, (_, index) => index + 15).map((days) => `<option value="${days}" ${days === current.preferences.usualCycleDays ? "selected" : ""}>${days} zile</option>`).join("")}
          </select></label>
          <label class="field">Durata obișnuită a menstruației<select name="bleedingDays">
            <option value="">Nu știu — estimare din istoricul confirmat</option>${Array.from({ length: 10 }, (_, index) => index + 1).map((days) => `<option value="${days}" ${days === current.preferences.usualBleedingDays ? "selected" : ""}>${days} ${days === 1 ? "zi" : "zile"}</option>`).join("")}
          </select></label>
          <label class="field">Regularitatea ciclului<select name="regularity">
            <option value="unknown" ${current.preferences.regularity === "unknown" ? "selected" : ""}>Nu știu</option>
            <option value="regular" ${current.preferences.regularity === "regular" ? "selected" : ""}>Regulat</option>
            <option value="irregular" ${current.preferences.regularity === "irregular" ? "selected" : ""}>Neregulat</option>
          </select></label>
          <p class="muted">Dacă nu cunoști durata ciclului, prima estimare folosește provizoriu 28 de zile. Datele confirmate și estimările sunt păstrate separat.</p>
          <button class="button secondary" type="submit">Salvează profilul ciclului</button>
        </form>`}
      </section>
      ${preview ? "" : `<section class="paper"><h2>Notificări</h2>
        <p class="muted">Notificările de pe acest dispozitiv apar doar când aplicația este deschisă. Nu trimitem datele ciclului către un serviciu pentru a le programa.</p>
        <form id="reminder-settings-form">
          ${Object.entries({ period: "Menstruație estimată", fertile: "Începutul ferestrei fertile", ovulation: "Ovulație estimată", delay: "Întârziere", daily: "Jurnal zilnic" }).map(([name, label]) => `
            <label class="preference"><span><strong>${label}</strong></span><input type="checkbox" name="${name}" ${current.preferences.reminders[name] ? "checked" : ""}></label>`).join("")}
          <label class="field">Memento-uri înainte, în zile<select name="reminderDays">${Array.from({ length: 7 }, (_, index) => index + 1).map((days) => `<option value="${days}" ${days === current.preferences.reminderDays ? "selected" : ""}>${days} ${days === 1 ? "zi" : "zile"}</option>`).join("")}</select></label>
          <label class="preference"><span><strong>Notificare discretă</strong><small>Ascunde detaliile intime din notificarea de pe ecran.</small></span><input type="checkbox" name="discreet" ${current.preferences.discreetNotifications ? "checked" : ""}></label>
          <div class="settings-actions"><button class="button secondary" type="submit">Salvează notificările</button><button class="text-action" type="button" data-action="enable-notifications">Activează notificările dispozitivului</button></div>
        </form>
      </section>`}
      <section class="paper"><h2>Datele tale</h2><p class="muted">Înregistrările sunt păstrate în acest browser și nu sunt trimise automat. Dacă activezi „Împreună”, numai elementele alese explicit din calendar sunt partajate; jurnalul rămâne privat. Poți descărca o copie sau șterge datele de pe acest dispozitiv.</p>
        <p class="muted">Ritm nu criptează datele din spațiul local al browserului; protejează accesul la dispozitiv și exportă o copie pentru backup. Nu este configurată o blocare PIN/biometrică în această versiune web.</p>
        ${preview ? "" : '<div class="settings-actions"><button class="button secondary" data-action="export">Exportă datele</button><button class="text-action danger" data-action="delete-all">Șterge toate datele</button></div>'}
      </section>
    </div>
  `;
}

function showInitialSetup() {
  if (preview || data.periods.length || data.preferences.setupComplete) return;
  const bleedingOptions = Array.from({ length: 10 }, (_, index) => index + 1);
  const cycleOptions = Array.from({ length: 76 }, (_, index) => index + 15);
  openDialog("Configurează-ți ciclul", `
    <p class="muted">Adaugă doar informațiile pe care le cunoști. Duratele obișnuite ajută estimările, dar nu sunt adăugate ca zile confirmate în istoricul tău.</p>
    <form id="initial-setup-form" class="setup-form">
      <label class="field">Prima zi a ultimei menstruații<input name="lastPeriod" type="date" required max="${toISO(today)}"></label>
      <label class="field">Durata obișnuită a menstruației<select name="bleedingDays">
        <option value="">Nu știu</option>${bleedingOptions.map((days) => `<option value="${days}">${days} ${days === 1 ? "zi" : "zile"}</option>`).join("")}
      </select></label>
      <label class="field">Durata medie a ciclului<select name="cycleDays">
        <option value="" selected>Nu știu — estimare provizorie de 28 de zile</option>${cycleOptions.map((days) => `<option value="${days}">${days} zile</option>`).join("")}
      </select></label>
      <label class="field">Regularitatea ciclului<select name="regularity">
        <option value="unknown" selected>Nu știu</option><option value="regular">Regulat</option><option value="irregular">Neregulat</option>
      </select></label>
      <p class="forecast-caution">Estimările despre menstruație și ovulație sunt orientative, nu sunt certitudini medicale și nu trebuie folosite ca metodă contraceptivă.</p>
      <div class="dialog-actions"><button class="button primary" type="submit">Începe</button></div>
    </form>`, "setup-dialog");
}

function finishPeriod(day, id) {
  const current = load();
  const period = current.periods.find(({ id: periodId }) => periodId === id);
  if (!period || period.end !== null || day < period.start || day > today) return;
  const periods = current.periods.map((item) => item.id === id ? { ...item, end: day } : item);
  if (save({ ...current, periods })) {
    dialog.close();
    announce("Ultima zi a menstruației a fost salvată.");
    render();
  }
}

function openDialog(title, contents, style = "") {
  dialog.className = style;
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title" tabindex="-1">${title}</h2><button type="button" class="arrow" data-action="close" aria-label="Închide">×</button></div>${contents}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector("#dialog-title").focus({ preventScroll: true });
}

function showDay(day) {
  const current = appData();
  const insights = insightsFor(current);
  const info = describeDay(current.periods, insights, day, current.preferences.fertility);
  const record = recordedOn(current.periods, day);
  const activePeriod = current.periods.filter(({ start, end }) => end === null && start <= day && day <= today)
    .sort((a, b) => b.start - a.start)[0];
  const entry = current.journal[toISO(day)] ?? {};
  const periodAction = preview ? "" : record || activePeriod ?
    `<button type="button" class="button secondary" data-action="edit-calendar" data-day="${activePeriod?.start ?? day}">Modifică zilele menstruației</button>` :
    day <= today ? `<button type="button" class="button secondary" data-action="add-period" data-day="${day}">Înregistrează menstruația</button>` : "";
  const estimateAction = info && ["forecast", "forecast-period", "ovulation", "fertile", "follicular", "luteal"].includes(info.type)
    ? '<button type="button" class="text-action" data-action="forecast-basis">Cum s-a calculat?</button>' : "";
  const dayFacts = info ? `<dl class="forecast-facts detail-facts">
      ${info.cycleDay ? `<div><dt>Ziua ciclului</dt><dd>Ziua ${info.cycleDay}</dd></div>` : ""}
      <div><dt>Faza biologică</dt><dd>${info.phaseLabel ?? "Estimare indisponibilă"}</dd></div>
      <div><dt>Înregistrare</dt><dd>${info.confirmed ? "Confirmată" : "Estimare orientativă"}</dd></div>
      <div><dt>Fereastra fertilă estimată</dt><dd>${info.fertile ? "Această zi este inclusă" : "Nu este inclusă în estimare"}</dd></div>
    </dl>` : '<p class="muted">Nu există suficiente date pentru o estimare a fazei în această zi.</p>';
  const finishAction = !preview && activePeriod ? `<button type="button" class="button secondary" data-action="finish-period" data-id="${escape(activePeriod.id)}" data-day="${day}">Încheie menstruația în această zi</button>` : "";
  openDialog(formatDay(day, { dateStyle: "full" }), `
    <div class="day-status"><p>${info?.label ?? "Nicio menstruație înregistrată"}</p>${estimateAction}</div>
    ${dayFacts}
    ${day <= today ? `<form id="day-journal-form" class="day-form" data-journal-day="${day}">
      ${journalFields(entry, shortcutsFor(current.preferences), preview)}
      <div class="dialog-actions">${periodAction}${finishAction}${preview ? "" : '<button type="submit" class="button primary">Salvează jurnalul</button>'}</div>
    </form>` : `<div class="dialog-actions">${periodAction}${finishAction}</div>`}
    <p class="forecast-caution">Estimările nu sunt certitudini medicale, nu indică zile garantat nefertile și nu trebuie folosite ca metodă contraceptivă.</p>`, "day-dialog");
}

function usualBleedingDays(current = data) {
  return current.preferences.usualBleedingDays ?? insightsFor(current).usualBleeding ?? 5;
}

function openRegistration({ anchor = null, mark = false, edit = false } = {}) {
  if (preview) return;
  const initialDay = anchor ?? (location.hash === "#calendar" ? viewedDay : today);
  const limit = periodEditLimit(data.periods, today, undefined, usualBleedingDays());
  registration = { day: Math.min(initialDay, limit), mode: "month", edit, suggestedStart: null, edits: new Map(), error: "" };
  if (mark && anchor !== null && anchor <= today && !recordedOn(data.periods, anchor)) {
    suggestRegistrationPeriod(anchor);
  }
  renderRegistration({ reveal: true, focus: "#dialog-title" });
}

function renderRegistration({ reveal = false, focus = "" } = {}) {
  const oldScroll = dialog.querySelector(".registration-scroll")?.scrollTop ?? 0;
  const anchorMonth = monthDates(registration.day);
  const annual = registration.mode === "year";
  const anchorISO = toISO(anchorMonth.start);
  const year = anchorISO.slice(0, 4);
  const { edit, edits, error, suggestedStart } = registration;
  const limit = periodEditLimit(data.periods, today, registration.suggestedStart, usualBleedingDays());
  const canAdvance = registrationCanAdvance({
    annual, editing: edit, year: Number(year), monthStart: anchorMonth.start, monthEnd: anchorMonth.end, limit,
  });
  const canRetreat = annual ? year > "0001" : anchorISO > "0001-01-01";
  const months = annual
    ? Array.from({ length: 12 }, (_, index) => monthDates(toDay(`${year}-${String(index + 1).padStart(2, "0")}-01`)))
    : [anchorMonth];
  const draftData = edits.size ? periodDraftData(data, registration) : data;
  const insights = insightsFor(draftData);
  const instructions = !edit && suggestedStart === null && !edits.size
    ? `Alege prima zi. Se marchează automat ${usualBleedingDays(data)} zile de menstruație.`
    : "Atinge fiecare zi pe care vrei s-o adaugi sau s-o scoți.";
  const added = [...edits.values()].filter(Boolean).length;
  const removed = edits.size - added;
  const changes = [
    added ? `${added} ${added === 1 ? "zi de adăugat" : "zile de adăugat"}` : "",
    removed ? `${removed} ${removed === 1 ? "zi de scos" : "zile de scos"}` : "",
  ].filter(Boolean).join(" · ");
  dialog.className = "registration-dialog";
  dialog.innerHTML = `
    <div class="dialog-heading">
      <h2 id="dialog-title" tabindex="-1">${edit ? "Editează zilele menstruației" : "Înregistrează menstruația"}</h2>
      <button type="button" class="arrow" data-action="close" aria-label="Închide">×</button>
    </div>
    <div class="registration-toolbar">
      ${edit ? "" : `<label class="field registration-start">Data începerii menstruației<input type="date" data-action="registration-start" max="${toISO(today)}" value="${toISO(registration.day)}"></label>`}
      <div class="registration-period">
        <button type="button" class="arrow" data-action="registration-previous" aria-label="${annual ? "Anul anterior" : "Luna anterioară"}" ${canRetreat ? "" : "disabled"}>‹</button>
        <h3 id="registration-period" tabindex="-1" aria-live="polite">${annual ? year : formatDay(anchorMonth.start, { month: "long", year: "numeric" })}</h3>
        <button type="button" class="arrow" data-action="registration-next" aria-label="${annual ? "Anul următor" : "Luna următoare"}" ${canAdvance ? "" : "disabled"}>›</button>
      </div>
      <div class="registration-views" role="group" aria-label="Vizualizare calendar">
        <button type="button" data-action="registration-month" aria-pressed="${!annual}">Lună</button>
        <button type="button" data-action="registration-year" aria-pressed="${annual}">An</button>
      </div>
    </div>
    <div class="registration-scroll" tabindex="0" role="region" aria-label="Zilele calendarului">
      <div class="registration-months ${annual ? "registration-year" : ""}">
        ${months.map((month) => `<section class="paper month-card" data-month="${month.start}" aria-label="${formatDay(month.start, { month: "long", year: "numeric" })}">
          ${annual ? `<h4>${formatDay(month.start, { month: "long" })}</h4>` : ""}
          ${renderMonthGrid(draftData, insights, month, { edits, limit })}
        </section>`).join("")}
      </div>
    </div>
    <footer class="registration-footer">
      <div class="registration-summary" aria-live="polite">
        <p>${instructions}</p>
        ${changes ? `<p class="registration-changes"><strong>${changes}</strong></p>` : ""}
        ${error ? `<p class="form-error" role="alert">${error}</p>` : ""}
      </div>
      <div class="registration-actions">
        <button type="button" class="button secondary" data-action="close">Anulează</button>
        ${edits.size ? '<button type="button" class="text-action" data-action="reset-period-selection">Resetează selecția</button>' : ""}
        <button type="button" class="button primary" data-action="save-period-selection" ${edits.size ? "" : "disabled"}>Salvează</button>
      </div>
    </footer>`;
  if (!dialog.open) dialog.showModal();
  const scroll = dialog.querySelector(".registration-scroll");
  const available = [...scroll.querySelectorAll(".month-day:enabled")];
  const tabStop = available.find((button) => Number(button.dataset.day) >= registration.day) ?? available.at(-1);
  if (tabStop) tabStop.tabIndex = 0;
  if (reveal) {
    const month = scroll.querySelector(`[data-month="${anchorMonth.start}"]`);
    scroll.scrollTop = month.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 10;
  } else {
    scroll.scrollTop = oldScroll;
  }
  if (focus) {
    const target = dialog.querySelector(focus);
    (target && !target.disabled ? target : dialog.querySelector("#registration-period")).focus({ preventScroll: true });
  }
}

function shiftRegistration(amount, focus) {
  const date = new Date(toISO(monthDates(registration.day).start));
  if (registration.mode === "year") date.setUTCFullYear(date.getUTCFullYear() + amount);
  else date.setUTCMonth(date.getUTCMonth() + amount);
  const day = toDay(date.toISOString().slice(0, 10));
  if (day === null || day < toDay("0001-01-01")) return;
  const limit = periodEditLimit(data.periods, today, registration.suggestedStart, usualBleedingDays());
  registration.day = registration.edit ? day : Math.min(day, limit);
  renderRegistration({ reveal: true, focus });
}

function setRegistrationView(mode, focus) {
  if (registration.mode === mode) return;
  registration.mode = mode;
  renderRegistration({ reveal: true, focus });
}

function suggestRegistrationPeriod(day) {
  registration.suggestedStart = day;
  registration.edits = suggestedPeriodEdits(data.periods, day, usualBleedingDays());
}

function toggleHomePeriodDay(day) {
  const draft = homePeriodDraft;
  if (!draft || !Number.isInteger(day) || day > today && !draft.edits.has(day)) return;
  const actual = Boolean(recordedOn(data.periods, day));
  const marked = draft.edits.get(day) ?? actual;
  if (marked) {
    draft.edits.set(day, false);
  } else {
    if (actual) draft.edits.delete(day);
    else draft.edits.set(day, true);
    if (!actual && draft.suggestedStart === null) {
      draft.suggestedStart = day;
      for (const [suggestedDay, selected] of suggestedPeriodEdits(data.periods, day, usualBleedingDays(data))) {
        if (!draft.edits.has(suggestedDay)) draft.edits.set(suggestedDay, selected);
      }
    }
  }
  render();
}

function periodDraftData(current, { edits, suggestedStart }, persist = false) {
  let temporaryId = 0;
  const makeId = () => persist ? crypto.randomUUID() : `draft-${++temporaryId}`;
  const periods = applyPeriodDayEdits(current.periods, edits, makeId, suggestedStart, usualBleedingDays(current));
  const previousForecast = persist && insightsFor(current).forecast;
  const addedPeriod = previousForecast && periods.find(({ id, start }) =>
    start === suggestedStart && !current.periods.some((period) => period.id === id));
  const confirmedPeriods = addedPeriod && previousForecast
    ? periods.map((period) => period.id === addedPeriod.id
      ? { ...period, previousForecastCenter: previousForecast.center, forecastDifference: period.start - previousForecast.center }
      : period)
    : periods;
  const preferences = current.periods.length === 0
    ? { ...current.preferences, fertility: true, setupComplete: true }
    : current.preferences;
  return { ...current, periods: confirmedPeriods, preferences };
}

function saveHomePeriodDraft() {
  if (!homePeriodDraft?.edits.size) return;
  const { edits, suggestedStart } = homePeriodDraft;
  if (!save(periodDraftData(load(), homePeriodDraft, true))) return;
  homePeriodDraft = null;
  viewedDay = suggestedStart ?? Math.min(...edits.keys());
  render();
  announce("Zilele menstruației au fost actualizate. Estimările ciclului au fost recalculate.");
}

function selectRegistrationDay(day) {
  if (!Number.isInteger(day) || day > periodEditLimit(data.periods, today, registration.suggestedStart, usualBleedingDays())) return;
  const record = recordedOn(data.periods, day);
  const canStart = !record || (record.start === day && record.end === null);
  if (!registration.edit && registration.suggestedStart === null && !registration.edits.size && day <= today && canStart) {
    suggestRegistrationPeriod(day);
  } else if (registration.edits.has(day)) registration.edits.delete(day);
  else registration.edits.set(day, !record);
  registration.day = day;
  registration.error = "";
  renderRegistration({ focus: `[data-day="${day}"]` });
}

function setRegistrationStart(value) {
  const day = toDay(value);
  if (day === null || day > today) {
    registration.edits.clear();
    registration.suggestedStart = null;
    registration.error = "Alege o dată de început validă, cel târziu astăzi.";
    renderRegistration();
    return;
  }
  if (recordedOn(data.periods, day)) {
    registration.edits.clear();
    registration.suggestedStart = null;
    registration.day = day;
    registration.error = "Această zi face deja parte dintr-o menstruație înregistrată. Editează zilele din calendar.";
    renderRegistration({ reveal: true });
    return;
  }
  registration.day = day;
  registration.error = "";
  suggestRegistrationPeriod(day);
  renderRegistration({ reveal: true, focus: '[data-action="save-period-selection"]' });
}

function resetRegistrationSelection() {
  const previousDay = registration.day;
  registration.edits.clear();
  registration.suggestedStart = null;
  registration.day = Math.min(registration.day, periodEditLimit(data.periods, today, undefined, usualBleedingDays()));
  registration.error = "";
  renderRegistration({ reveal: registration.day !== previousDay, focus: `[data-day="${registration.day}"]` });
}

function saveRegistration() {
  const { edits, day } = registration;
  if (!edits.size) return;
  if (!save(periodDraftData(load(), registration, true))) {
    registration.error = "Browserul nu a putut salva zilele. Încearcă din nou.";
    renderRegistration({ focus: '[data-action="save-period-selection"]' });
    return;
  }
  viewedDay = day;
  dialog.close();
  announce("Zilele menstruației au fost actualizate.");
  render();
  page.focus({ preventScroll: true });
}

function confirmDeletion(id = null) {
  deletionId = id;
  openDialog(id ? "Ștergi menstruația?" : "Ștergi toate datele locale?", `<p>${id ? "Această înregistrare va dispărea din calendar și istoric." : "Menstruațiile și notițele vor fi șterse de pe acest dispozitiv. Partajarea calendarului va fi oprită."}</p>
    <form id="delete-form" class="dialog-actions"><button class="button secondary" type="button" data-action="close">Anulează</button><button class="button destructive">Șterge</button></form>`);
}

function jumpToJournal(day) {
  journalDay = day;
  dialog.close();
  if (location.hash === "#jurnal") render();
  else location.hash = "#jurnal";
}

function shiftMonth(amount) {
  const current = appData();
  const insights = insightsFor(current);
  if (calendarView === "cycle" && cycleCalendarDates(current, insights)) {
    const nextOffset = cycleOffset + amount;
    if (!cycleCalendarDates(current, insights, nextOffset)) return;
    const currentCycle = cycleCalendarDates(current, insights, cycleOffset);
    const nextCycle = cycleCalendarDates(current, insights, nextOffset);
    const cycleDayOffset = currentCycle && viewedDay >= currentCycle.start && viewedDay < currentCycle.nextStart
      ? viewedDay - currentCycle.start : 0;
    cycleOffset = nextOffset;
    viewedDay = Math.min(nextCycle.start + cycleDayOffset, nextCycle.nextStart - 1);
    ringDay = viewedDay;
    render();
    page.querySelector(`[data-action="${amount < 0 ? "previous" : "next"}"]`).focus();
    return;
  }
  const next = shiftCalendarDate(viewedDay, calendarView === "year" ? amount * 12 : amount);
  if (next === null || Number(toISO(next).slice(0, 4)) < 1) return;
  viewedDay = next;
  ringDay = next;
  render();
  page.querySelector(`[data-action="${amount < 0 ? "previous" : "next"}"]`).focus();
}

function shiftHomeMonth(amount, focus) {
  const next = shiftCalendarDate(viewedDay, amount);
  if (next === null) return;
  viewedDay = next;
  ringDay = next;
  rerenderAt(focus);
}

function jumpToCalendar(day) {
  if (dialog.open) dialog.close();
  viewedDay = day;
  ringDay = day;
  calendarView = "cycle";
  const current = appData();
  const insights = insightsFor(current);
  cycleOffset = cycleOffsetForDay(current, insights, day);
  if (location.hash !== "#calendar") {
    location.hash = "#calendar";
    return;
  }
  render();
  page.querySelector(`.month-day[data-day="${day}"]`)?.focus();
}

function cycleOffsetForDay(current, insights, day) {
  const currentRange = cycleCalendarDates(current, insights, 0);
  if (!currentRange || day < currentRange.start) {
    for (let offset = -1; offset >= -insights.ordered.length; offset--) {
      const range = cycleCalendarDates(current, insights, offset);
      if (range && day >= range.start && day < range.nextStart) return offset;
    }
  }
  if (currentRange && day >= currentRange.nextStart) {
    for (let offset = 1; offset <= insights.projections.length; offset++) {
      const range = cycleCalendarDates(current, insights, offset);
      if (range && day >= range.start && day < range.nextStart) return offset;
    }
  }
  return 0;
}

function rerenderAt(selector) {
  render();
  page.querySelector(selector)?.focus({ preventScroll: true });
}

function adjustCycle(id) {
  const current = load();
  const record = current.periods.find((period) => period.id === id);
  if (!record) return;
  const omitted = !record.omitFromForecast;
  const periods = current.periods.map((period) => period.id === id ? { ...period, omitFromForecast: omitted } : period);
  if (!save({ ...current, periods })) return;
  rerenderAt(`[data-action="toggle-forecast-cycle"][data-id="${CSS.escape(id)}"]`);
  announce(omitted ? "Ciclul a fost exclus din estimări." : "Ciclul este folosit din nou la estimări.");
}

function enableFertility() {
  if (!save({ ...data, preferences: { ...data.preferences, fertility: true } })) return;
  render();
  page.querySelector(".ovulation-jump")?.focus({ preventScroll: true });
}

function exportData() {
  const blob = new Blob([JSON.stringify({ version: 1, ...data }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "ritm-date.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.addEventListener("click", (event) => {
  const control = event.target.closest("[data-action]");
  if (!control) return;
  const { action, id } = control.dataset;
  const day = Number(control.dataset.day ?? today);
  const focus = `[data-action="${action}"]`;
  const actions = {
    "preview": () => { preview = true; render(); },
    "exit-preview": () => { preview = false; render(); },
    "day": () => {
      if (control.classList.contains("month-day")) {
        viewedDay = day;
        ringDay = day;
        render();
      }
      showDay(day);
    },
    "previous": () => shiftMonth(-1),
    "next": () => shiftMonth(1),
    "current-cycle": () => { viewedDay = today; ringDay = today; cycleOffset = 0; render(); },
    "calendar-cycle": () => {
      calendarView = "cycle";
      cycleOffset = 0;
      const current = appData();
      const cycle = cycleCalendarDates(current, insightsFor(current));
      if (cycle && (viewedDay < cycle.start || viewedDay >= cycle.nextStart)) {
        viewedDay = Math.min(Math.max(today, cycle.start), cycle.nextStart - 1);
      }
      ringDay = viewedDay;
      rerenderAt(focus);
    },
    "calendar-month": () => { calendarView = "month"; rerenderAt(focus); },
    "calendar-year": () => { calendarView = "year"; rerenderAt(focus); },
    "journal-today": () => jumpToJournal(today),
    "journal-shortcuts": showShortcuts,
    "add-period": () => {
      if (!preview && (!location.hash || location.hash === "#azi")) {
        homePeriodDraft = { edits: new Map(), suggestedStart: null };
        if (dialog.open) dialog.close();
        if (control.hasAttribute("data-day")) toggleHomePeriodDay(day);
        else render();
        return;
      }
      openRegistration({ anchor: control.dataset.day === undefined ? null : day, mark: true });
    },
    "cancel-home-period": () => { homePeriodDraft = null; render(); },
    "pick-home-period": () => toggleHomePeriodDay(day),
    "save-home-period": saveHomePeriodDraft,
    "edit-calendar": () => openRegistration({ anchor: control.dataset.day === undefined ? null : day, edit: true }),
    "edit-period": () => {
      const record = data.periods.find((period) => period.id === id);
      if (record) openRegistration({ anchor: record.start, edit: true });
    },
    "forecast-day": () => jumpToCalendar(day),
    "forecast-basis": showForecast,
    "today-reminders": showTodayReminders,
    "today-menu": () => openDialog("Meniu", `<nav class="route-menu">${Object.entries(sectionTitles).map(([route, name]) => `<a href="#${route}" data-action="menu-route">${name}</a>`).join("")}</nav>`),
    "menu-route": () => { dialog.close(); location.hash = control.hash; },
    "today-reminder-settings": () => { dialog.close(); location.hash = "#setari"; },
    "forecast-history": () => { dialog.close(); location.hash = "#istoric"; },
    "wheel-back": () => updateWheel(Number(page.querySelector('[data-action="wheel-dial"]').dataset.day) - 1, action),
    "home-today": () => { viewedDay = today; ringDay = today; cycleOffset = 0; rerenderAt(focus); },
    "home-month-prev": () => shiftHomeMonth(-1, focus),
    "home-month-next": () => shiftHomeMonth(1, focus),
    "wheel-next": () => updateWheel(Number(page.querySelector('[data-action="wheel-dial"]').dataset.day) + 1, action),
    "wheel-today": () => updateWheel(today, action),
    "wheel-dial": () => {
      const bounds = control.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      if (!event.detail || Math.hypot(x, y) < bounds.width * .25) return showDay(day);
      const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
      const start = Number(control.dataset.start);
      const end = Number(control.dataset.end);
      updateWheel(start + Math.floor(turn * (end - start + 1)), action);
    },
    "show-fertility": enableFertility,
    "enable-notifications": () => {
      if (typeof Notification !== "function") return announce("Acest browser nu oferă notificări pe dispozitiv.");
      Notification.requestPermission().then((permission) => {
        announce(permission === "granted" ? "Notificările dispozitivului au fost activate." : "Permisiunea pentru notificări nu a fost acordată.");
        if (permission === "granted") checkLocalReminders();
      }).catch(() => announce("Browserul nu a putut solicita permisiunea pentru notificări."));
    },
    "finish-period": () => finishPeriod(day, id),
    "registration-previous": () => shiftRegistration(-1, focus),
    "registration-next": () => shiftRegistration(1, focus),
    "registration-month": () => setRegistrationView("month", focus),
    "registration-year": () => setRegistrationView("year", focus),
    "pick-period-day": () => selectRegistrationDay(day),
    "reset-period-selection": resetRegistrationSelection,
    "save-period-selection": saveRegistration,
    "toggle-forecast-cycle": () => adjustCycle(id),
    "comparison-previous": () => {
      historyOffset = Math.max(0, historyOffset - comparisonPage());
      rerenderAt(focus);
    },
    "comparison-next": () => { historyOffset += comparisonPage(); rerenderAt(focus); },
    "report": showReport,
    "delete-period": () => confirmDeletion(id),
    "delete-all": () => confirmDeletion(),
    "close": () => dialog.close(),
    "export": exportData,
  };
  if (actions[action]) {
    event.preventDefault();
    actions[action]();
  }
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (form.id === "report-form") {
    event.preventDefault();
    previewReport(true);
    return;
  }
  if (preview || !["initial-setup-form", "cycle-profile-form", "reminder-settings-form", "delete-form", "journal-form", "day-journal-form", "shortcut-form"].includes(form.id)) return;
  event.preventDefault();
  const values = new FormData(form);
  const current = load();
  let next;
  let message;
  if (form.id === "initial-setup-form") {
    const start = toDay(values.get("lastPeriod"));
    const cycleValue = values.get("cycleDays");
    const bleedingValue = values.get("bleedingDays");
    const cycleDays = cycleValue ? Number(cycleValue) : null;
    const bleedingDays = bleedingValue ? Number(bleedingValue) : null;
    const regularity = values.get("regularity");
    if (start === null || start > today || (cycleDays !== null && !validCycleLength(cycleDays)) ||
      (bleedingDays !== null && (!Number.isInteger(bleedingDays) || bleedingDays < 1 || bleedingDays > 10)) ||
      !["unknown", "regular", "irregular"].includes(regularity)) {
      announce("Verifică datele profilului și încearcă din nou.");
      return;
    }
    next = {
      ...current,
      periods: [{ id: crypto.randomUUID(), start, end: null, excluded: [] }, ...current.periods],
      preferences: {
        ...current.preferences, setupComplete: true,
        usualCycleDays: cycleDays, usualBleedingDays: bleedingDays, regularity,
      },
    };
    message = "Profilul salvat. Estimările viitoare sunt orientative.";
  } else if (form.id === "cycle-profile-form") {
    const cycleValue = values.get("cycleDays");
    const bleedingValue = values.get("bleedingDays");
    const cycleDays = cycleValue ? Number(cycleValue) : null;
    const bleedingDays = bleedingValue ? Number(bleedingValue) : null;
    const regularity = values.get("regularity");
    const updatedStart = values.get("lastPeriod") ? toDay(values.get("lastPeriod")) : null;
    if ((cycleDays !== null && !validCycleLength(cycleDays)) ||
      (bleedingDays !== null && (!Number.isInteger(bleedingDays) || bleedingDays < 1 || bleedingDays > 10)) ||
      !["unknown", "regular", "irregular"].includes(regularity) ||
      (values.get("lastPeriod") && (updatedStart === null || updatedStart > today))) return;
    let periods = current.periods;
    if (updatedStart !== null) {
      const lastPeriod = [...current.periods].filter(({ start }) => start <= today).sort((a, b) => b.start - a.start)[0];
      if (lastPeriod) {
        const shift = updatedStart - lastPeriod.start;
        const updatedEnd = lastPeriod.end === null ? null : lastPeriod.end + shift;
        const overlaps = current.periods.some((period) => period.id !== lastPeriod.id &&
          period.start <= (updatedEnd ?? updatedStart) && (period.end ?? period.start) >= updatedStart);
        if (updatedEnd !== null && (updatedEnd < updatedStart || updatedEnd > today) || overlaps) {
          announce("Data începutului intră în conflict cu o altă menstruație înregistrată.");
          return;
        }
        periods = current.periods.map((period) => period.id === lastPeriod.id ? {
          ...period,
          start: updatedStart,
          end: updatedEnd,
          excluded: (period.excluded ?? []).map((day) => day + shift),
        } : period);
      }
    }
    next = {
      ...current,
      periods,
      preferences: { ...current.preferences, usualCycleDays: cycleDays, usualBleedingDays: bleedingDays, regularity, setupComplete: true },
    };
    message = "Profilul ciclului a fost actualizat.";
  } else if (form.id === "reminder-settings-form") {
    const reminders = Object.fromEntries(["period", "fertile", "ovulation", "delay", "daily"].map((name) => [name, values.has(name)]));
    const days = Number(values.get("reminderDays"));
    if (!Number.isInteger(days) || days < 1 || days > 7) return;
    next = {
      ...current,
      preferences: { ...current.preferences, reminders, reminderDays: days, discreetNotifications: values.has("discreet") },
    };
    message = "Setările notificărilor au fost salvate.";
  } else if (form.id === "delete-form") {
    if (deletionId !== null) {
      next = { ...current, periods: current.periods.filter(({ id }) => id !== deletionId) };
      message = "Menstruație ștearsă.";
    } else {
      form.querySelector('[type="submit"], .destructive').disabled = true;
      message = "Datele locale au fost șterse.";
      try {
        await together.revoke();
      } catch {
        message = "Datele locale au fost șterse. Serverul nu a confirmat oprirea partajării.";
      }
      next = defaults();
    }
  } else if (form.id === "shortcut-form") {
    const selected = values.getAll("shortcut").filter((name) => Object.hasOwn(journalSections, name));
    if (selected.length < 1 || selected.length > 5) {
      form.querySelector(".form-error").textContent = "Alege între 1 și 5 câmpuri.";
      return;
    }
    next = { ...current, preferences: { ...current.preferences, journalShortcuts: selected } };
    message = "Scurtăturile au fost salvate.";
  } else {
    const date = Number(form.dataset.journalDay);
    if (!Number.isInteger(date) || date > today) return;
    const entry = readJournalEntry(values);
    const journal = { ...current.journal };
    if (entry) journal[toISO(date)] = entry;
    else delete journal[toISO(date)];
    next = { ...current, journal };
    message = "Jurnal salvat.";
  }
  if (save(next)) {
    if (dialog.open) dialog.close();
    announce(message);
    if (form.id === "day-journal-form") rerenderAt(`[data-action="day"][data-day="${form.dataset.journalDay}"]`);
    else render();
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("[data-phase-name]")) {
    const input = event.target;
    const phaseNames = { ...data.preferences.phaseNames, [input.dataset.phaseName]: input.value.trim() };
    if (!phaseNames[input.dataset.phaseName]) delete phaseNames[input.dataset.phaseName];
    if (save({ ...data, preferences: { ...data.preferences, phaseNames } })) render();
    return;
  }
  const control = event.target;
  if (control.dataset.action === "registration-start" && registration) {
    setRegistrationStart(control.value);
  } else if (control.form?.id === "report-form") {
    previewReport();
  } else if (control.id === "history-symptom" && symptoms.includes(control.value)) {
    historySymptom = control.value;
    historyOffset = 0;
    rerenderAt("#history-symptom");
  } else if (control.id === "calendar-symptom" && (!control.value || symptoms.includes(control.value))) {
    calendarSymptom = control.value;
    rerenderAt("#calendar-symptom");
  } else if (control.name === "no-symptoms" && control.checked) {
    for (const symptom of control.form.querySelectorAll('[name="symptom"]')) symptom.checked = false;
  } else if (control.name === "symptom" && control.checked) {
    const noSymptoms = control.form?.querySelector('[name="no-symptoms"]');
    if (noSymptoms) noSymptoms.checked = false;
  } else if (control.name === "theme") {
    selectTheme(control.value);
  } else if (control.id === "journal-date") {
    const day = toDay(control.value);
    if (day !== null && day <= today) {
      journalDay = day;
      render();
      page.querySelector("#journal-date").focus();
    }
  } else if (control.dataset.preference && !preview) {
    if (!save({ ...data, preferences: { ...data.preferences, [control.dataset.preference]: control.checked } })) control.checked = !control.checked;
  }
});

window.addEventListener("hashchange", () => {
  together.acceptLink();
  render();
  window.scrollTo(0, 0);
  page.focus({ preventScroll: true });
  if (location.hash === "#impreuna") void together.refresh();
});
compactComparison.addEventListener("change", () => {
  historyOffset = 0;
  if (location.hash === "#istoric") render();
});
window.addEventListener("focus", () => {
  const next = localToday();
  if (next !== today && !dialog.open) {
    if (ringDay === today) ringDay = next;
    if (viewedDay === today) viewedDay = next;
    today = next;
    render();
  }
  void together.refresh();
});
window.addEventListener("storage", (event) => {
  if (event.key !== key) return;
  data = load();
  together.sync();
  if (!dialog.open) render();
});
window.addEventListener("afterprint", () => {
  document.body.classList.remove("printing-report");
  document.querySelector("#report-print").textContent = "";
});
dialog.addEventListener("close", () => {
  if (!dialog.open) {
    registration = null;
    dialog.className = "";
  }
});
dialog.addEventListener("keydown", (event) => {
  const step = calendarSteps[event.key];
  const dayButton = event.target.closest('[data-action="pick-period-day"]');
  if (!step || !dayButton || !registration) return;
  event.preventDefault();
  const day = Number(dayButton.dataset.day);
  for (let next = day + step; ; next += step) {
    const button = dialog.querySelector(`[data-day="${next}"]`);
    if (!button) return;
    if (!button.disabled) {
      dayButton.tabIndex = -1;
      button.tabIndex = 0;
      registration.day = next;
      button.focus();
      return;
    }
  }
});
page.addEventListener("keydown", (event) => {
  const target = event.target;
  if (target.dataset.action === "wheel-dial" && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
    event.preventDefault();
    updateWheel(Number(target.dataset.day) + (event.key === "ArrowLeft" ? -1 : 1), "wheel-dial");
  }
  const step = calendarSteps[event.key];
  if (step && target.classList.contains("month-day")) {
    const day = Number(target.dataset.day) + step;
    const next = page.querySelector(`.month-day[data-day="${day}"]`);
    if (!next) return;
    event.preventDefault();
    if (calendarView === "year") {
      target.tabIndex = -1;
      next.tabIndex = 0;
      viewedDay = day;
    }
    next.focus();
  }
});
let calendarSwipeStart = null;
page.addEventListener("pointerdown", (event) => {
  if (!["touch", "pen"].includes(event.pointerType) || location.hash !== "#calendar" ||
    !event.target.closest(".month-card, .calendar-year-card, .calendar-month")) return;
  calendarSwipeStart = { x: event.clientX, y: event.clientY };
});
page.addEventListener("pointerup", (event) => {
  if (!calendarSwipeStart) return;
  const deltaX = event.clientX - calendarSwipeStart.x;
  const deltaY = event.clientY - calendarSwipeStart.y;
  calendarSwipeStart = null;
  if (Math.abs(deltaX) > 60 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3) shiftMonth(deltaX < 0 ? 1 : -1);
});
page.addEventListener("pointercancel", () => { calendarSwipeStart = null; });
applyTheme();
render();
void together.refresh();
