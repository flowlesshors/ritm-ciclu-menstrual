import { applyPeriodDayEdits, describeDay, formatDay, historyFor, localToday, periodEditLimit, recordedOn, suggestedPeriodEdits, toDay, toISO, validCycleLength } from "./cycle.js";
import { compareCycles, escapeHtml as escape, journalFields, journalSections, readJournalEntry, reportRows, shortcutFields, shortcutsFor, symptoms } from "./journal.js";
import { createTogether } from "./together.js";
import { mountTodayCharts } from "./today-chart.js";

const key = "ritm-web.v1";
const themeKey = "ritm-web.theme";
const themes = { salvie: "Salvie", lavanda: "Lavandă", piersica: "Piersică", ocean: "Ocean", noapte: "Noapte" };
const defaults = () => ({ periods: [], journal: {}, preferences: { fertility: true, reminder: true, usualCycleDays: null } });
const weekdays = ["Lu", "Ma", "Mi", "Jo", "Vi", "Sâ", "Du"];
const calendarSteps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const page = document.querySelector("#page");
const dialog = document.querySelector("#dialog");
const status = document.querySelector("#status");
const sectionTitles = { azi: "Astăzi", calendar: "Calendar", jurnal: "Jurnal", istoric: "Istoric", impreuna: "Împreună", setari: "Setări" };
const fullDate = { day: "numeric", month: "long", year: "numeric" };
const compactComparison = matchMedia("(max-width: 620px)");
const comparisonPage = () => compactComparison.matches ? 7 : 28;

let data = load();
let today = localToday();
let viewedDay = today;
let calendarView = "month";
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
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved && Array.isArray(saved.periods) && saved.journal && saved.preferences) return saved;
  } catch {
    // A first run and unavailable storage both open an empty calendar.
  }
  return defaults();
}

function save(next) {
  try {
    localStorage.setItem(key, JSON.stringify(next));
    data = next;
    together.sync();
    return true;
  } catch {
    announce("Browserul nu a putut salva datele.");
    return false;
  }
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
    preferences: { fertility: true, reminder: true },
  };
}

function appData() {
  return preview ? demoData() : data;
}

function insightsFor(current) {
  return historyFor(current.periods, today, current.preferences.usualCycleDays);
}

function render() {
  const raw = location.hash.slice(1);
  const section = Object.hasOwn(sectionTitles, raw) ? raw : "azi";
  for (const link of document.querySelectorAll(".navigation a")) {
    if (link.hash === `#${section}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = `${sectionTitles[section]} · Ritm`;
  document.documentElement.dataset.screen = section;
  applyTheme();
  const current = appData();
  const insights = insightsFor(current);
  const banner = preview ? '<div class="preview-banner">Exemplu cu date fictive <button type="button" data-action="exit-preview">Înapoi la datele mele</button></div>' : "";
  const views = { azi: renderToday, calendar: renderCalendar, jurnal: renderJournal, istoric: renderHistory, impreuna: () => heading("Împreună") + together.render(), setari: renderSettings };
  page.innerHTML = banner + views[section](current, insights) + renderDock(section);
  mountTodayCharts(page);
}

function forecastHint(reason) {
  const messages = {
    history: "Înregistrează începutul menstruației pentru a vedea o estimare inițială bazată pe un ciclu orientativ de 28 de zile. O poți personaliza în Setări.",
    variable: "Verifică ultima înregistrare. Zilele marcate depășesc data centrală calculată.",
    expired: "Intervalul estimat anterior a trecut. Adaugă o menstruație când o poți înregistra.",
  };
  return messages[reason] ?? "";
}

function forecastRange(from, to) {
  const options = toISO(from).slice(0, 4) === toISO(to).slice(0, 4)
    ? { day: "numeric", month: "short" }
    : { day: "numeric", month: "short", year: "numeric" };
  return `${formatDay(from, options)} – ${formatDay(to, options)}`;
}

function renderForecast(current, insights) {
  const { forecast, reason } = insights;
  if (!forecast) {
    const status = { history: "Istoric insuficient", variable: "Estimare indisponibilă", expired: "Interval anterior încheiat" };
    return `<p class="muted">${status[reason]}</p>`;
  }
  const daysToRange = forecast.from - today;
  const remind = current.preferences.reminder && daysToRange >= 0 && daysToRange <= 3;
  const fertility = current.preferences.fertility ? forecast.fertility : null;
  return `
    <button class="forecast-date" type="button" data-action="forecast-basis" aria-label="${formatDay(forecast.center)}. Cum s-a calculat?">${formatDay(forecast.center, { day: "numeric", month: "long" })}</button>
    <dl class="forecast-facts">
      <div><dt>Interval estimat</dt><dd>${forecastRange(forecast.from, forecast.to)}</dd></div>
      ${fertility ? `<div><dt>Ovulație estimată</dt><dd>${formatDay(fertility.ovulation)}</dd></div>` : ""}
      ${remind ? `<div><dt>Începutul intervalului</dt><dd>${daysToRange === 0 ? "Astăzi" : `În ${daysToRange} ${daysToRange === 1 ? "zi" : "zile"}`}</dd></div>` : ""}
    </dl>
    ${forecast.assumedCycleLength ? '<p class="forecast-caution">Estimare inițială bazată pe un ciclu orientativ de 28 de zile.</p>' : ""}
  `;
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
  recorded: "recorded", continuation: "estimate", forecast: "estimate",
  ovulation: "fertility", fertile: "fertility", follicular: "phase", luteal: "gold",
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
  const phases = {
    recorded: "Menstruație", continuation: "Menstruație", forecast: "Menstruație",
    ovulation: "Ovulație", fertile: "Fereastră fertilă",
    follicular: "Fază foliculară", luteal: "Fază luteală",
  };
  const remaining = insights.forecast ? insights.forecast.center - day : null;
  const title = phases[info?.type] || (range ? "Ciclul tău" : "Primul ciclu");
  const scope = info && info.type !== "recorded" ? " · estimare" : "";
  const tones = Array.from({ length: end - start + 1 }, (_, index) => {
    const event = describeDay(current.periods, insights, start + index, current.preferences.fertility);
    return todayTone[event?.type] ?? "quiet";
  });
  const content = `<canvas class="today-dial-canvas" data-today-chart="dial" data-tones="${tones.join(",")}" data-selected="${range ? day - start : -1}" aria-hidden="true"></canvas>
    <span class="wheel-face">
      <span class="today-kicker">${range ? `Ziua ${day - insights.last.start + 1}${scope}` : "Calendar menstrual"}</span>
      <strong class="wheel-phase">${title}</strong>
      ${remaining !== null && remaining >= 0 ? `<small>Următoarea menstruație</small><span class="wheel-count">${remaining === 0 ? "Astăzi" : `<b>${remaining}</b> ${remaining === 1 ? "zi" : "zile"}`}</span>`
        : `<small>${range ? "Estimare indisponibilă" : "Când a început menstruația?"}</small>`}
    </span>`;
  return `<div class="cycle-wheel" id="cycle-wheel">
    <div class="wheel-stage">${range ? `<button class="wheel-dial" type="button" data-action="wheel-dial" data-day="${day}" data-start="${start}" data-end="${end}"
      aria-label="${date}, ${label}. Deschide fișa zilei.">${content}</button>` : `<div class="wheel-dial">${content}</div>`}
      ${!preview ? `<button class="today-edit" type="button" data-action="${range ? "edit-calendar" : "add-period"}" ${range ? `data-day="${day}"` : ""}>${range ? "Editează zilele" : "Înregistrează ziua"} ${todayIcon("next")}</button>` : ""}
    </div>
    ${range ? `<div class="wheel-controls">
      <button type="button" data-action="wheel-back" aria-label="Ziua precedentă" ${day === start ? "disabled" : ""}>${todayIcon("prev")}</button>
      <button type="button" data-action="wheel-today" aria-label="Revino la astăzi" ${day === today ? 'aria-current="date"' : ""}>${date}</button>
      <button type="button" data-action="wheel-next" aria-label="Ziua următoare" ${day === end ? "disabled" : ""}>${todayIcon("next")}</button>
    </div>` : ""}
    <span class="sr-only" aria-live="polite" id="wheel-announcement"></span>
  </div>`;
}

function updateWheel(day, focus) {
  const current = appData();
  const insights = insightsFor(current);
  const range = ringRange(insights);
  if (!range) return;
  ringDay = Math.max(range.start, Math.min(day, range.end));
  document.querySelector("#cycle-wheel").outerHTML = renderCycleWheel(current, insights);
  document.querySelector("#today-week").outerHTML = renderTodayWeek(current, insights);
  mountTodayCharts(page);
  const control = page.querySelector(`[data-action="${focus}"]`);
  const dial = page.querySelector('[data-action="wheel-dial"]');
  page.querySelector("#wheel-announcement").textContent = dial.getAttribute("aria-label");
  (control.disabled ? dial : control).focus({ preventScroll: true });
}

function renderTodayWeek(current, insights) {
  const selected = wheelDate(insights);
  const dates = Array.from({ length: 7 }, (_, index) => {
    const date = selected + index - 3;
    const info = describeDay(current.periods, insights, date, current.preferences.fertility);
    return { date, info, tone: todayTone[info?.type] ?? "quiet" };
  });
  return `<section class="today-week" id="today-week" aria-labelledby="today-week-title">
    <div class="today-section-heading"><h2 id="today-week-title">${formatDay(selected, { month: "long", year: "numeric" })}</h2><a href="#calendar">Calendar ${todayIcon("next")}</a></div>
    <div class="week">${dates.map(({ date, info, tone }) => `
      <button type="button" class="week-day" data-tone="${tone}" data-action="day" data-day="${date}" ${date === today ? 'aria-current="date"' : ""} 
        ${date === selected ? 'data-selected="true"' : ""} aria-label="${escape(formatDay(date, { dateStyle: "full" }))}${info ? `, ${info.label}` : ""}">
        <span>${formatDay(date, { weekday: "short" })}</span><strong>${formatDay(date, { day: "numeric" })}</strong>
      </button>`).join("")}</div>
    <figure class="phase-figure"><figcaption>Fazele ciclului <span>schemă orientativă</span></figcaption>
      <canvas class="today-week-canvas" data-today-chart="phases" aria-hidden="true"></canvas>
      <ol class="phase-legend"><li>Menstruație</li><li>Foliculară</li><li>Ovulație</li><li>Luteală</li></ol>
    </figure>
  </section>`;
}

function renderToday(current, insights) {
  return `<div class="today-screen">
    <header class="today-header">
      <button class="today-menu" type="button" data-action="today-menu" aria-label="Deschide meniul">Meniu</button>
      <div class="today-header-info"><h1 class="today-brand">Ritm</h1><time datetime="${toISO(today)}">${formatDay(today, { weekday: "long", day: "numeric", month: "long" })}</time></div>
      <button class="today-alert" type="button" data-action="today-reminders" aria-label="Remindere">${todayIcon("bell")}</button>
    </header>
    <div class="today-content">
      <section class="today-cycle" aria-label="Ciclul tău">
        ${renderCycleWheel(current, insights)}
        ${!insights.last && !preview ? '<button type="button" class="today-demo" data-action="preview">Explorează un exemplu</button>' : ""}
      </section>
      <div class="today-details">
        ${renderTodayWeek(current, insights)}
        ${insights.last ? `<section class="today-forecast" aria-labelledby="today-forecast-title">
          <h2 id="today-forecast-title">Următoarea menstruație</h2>
          ${renderForecast(current, insights)}
        </section>` : ""}
      </div>
    </div>
  </div>`;
}

function renderDock(section) {
  const item = (route, icon) => `<a href="#${route}" ${section === route ? 'aria-current="page"' : ""} ${route === "jurnal" ? 'data-action="journal-today"' : ""}>${todayIcon(icon)}<span>${sectionTitles[route]}</span></a>`;
  return `<nav class="today-nav" aria-label="Navigare rapidă">
      ${item("azi", "today")}${item("calendar", "calendar")}
      <button class="today-add" type="button" data-action="add-period" aria-label="Adaugă menstruație" ${preview ? "disabled" : ""}>${todayIcon("add")}</button>
      ${item("jurnal", "journal")}${item("istoric", "history")}
    </nav>`;
}

function showTodayReminders() {
  const current = appData();
  const { forecast } = insightsFor(current);
  const enabled = current.preferences.reminder;
  openDialog("Remindere", `<p>${enabled ? "Reminderul de menstruație este activ." : "Reminderul de menstruație este dezactivat."}</p>
    ${enabled && forecast ? `<p class="muted">Următorul interval estimat · ${forecastRange(forecast.from, forecast.to)}</p>` : ""}
    <div class="dialog-actions"><a class="button primary" href="#setari" data-action="today-reminder-settings">Setări</a></div>`);
}

function monthDates(day = viewedDay) {
  const start = toDay(`${toISO(day).slice(0, 7)}-01`);
  const date = new Date(toISO(start));
  date.setUTCMonth(date.getUTCMonth() + 1);
  return { start, end: date.valueOf() / 86_400_000, offset: (new Date(toISO(start)).getUTCDay() + 6) % 7 };
}

function renderMonthGrid(current, insights, { start, end, offset }, selection = null) {
  const roving = !selection && calendarView === "year";
  return `<div class="month-grid">${weekdays.map((label) => `<span class="weekday">${label}</span>`).join("")}${"<span></span>".repeat(offset)}
      ${Array.from({ length: end - start }, (_, index) => {
        const day = start + index;
        const info = describeDay(current.periods, insights, day, current.preferences.fertility);
        const entry = current.journal[toISO(day)];
        const matches = !selection && calendarSymptom && entry?.symptoms?.includes(calendarSymptom);
        const hasJournal = Boolean(entry && (selection || !calendarSymptom || matches));
        const action = selection ? "pick-period-day" : "day";
        const edit = selection?.edits.get(day);
        const selected = edit ?? (info?.type === "recorded" || info?.type === "continuation");
        const markType = day > today ? "continuation" : "recorded";
        const type = edit === true ? markType : edit === false ? "unmarked" : info?.type ?? "";
        const center = info?.center && edit == null ? "forecast-center" : "";
        const band = !selection && type === "recorded"
          ? [index > 0 && (index + offset) % 7 !== 0 && recordedOn(current.periods, day - 1) ? "band-from" : "",
            day + 1 < end && day < today && (index + offset) % 7 !== 6 && recordedOn(current.periods, day + 1) ? "band-to" : ""].join(" ")
          : "";
        const markedLabel = day > today ? "Continuare estimată, marcată pentru salvare" : "Zi marcată pentru salvare";
        const dayDescription = edit === true ? markedLabel : edit === false ? "Zi scoasă din selecție" : info?.label;
        const label = [formatDay(day, { dateStyle: "full" }), dayDescription, matches ? calendarSymptom : hasJournal ? "notiță în jurnal" : ""].filter(Boolean).join(", ");
        const focus = selection ? `tabindex="-1" aria-pressed="${selected}"` : roving ? `tabindex="${day === viewedDay ? 0 : -1}"` : "";
        return `<button type="button" class="month-day ${type} ${center} ${band} ${matches ? "symptom-match" : ""}" data-action="${action}" data-day="${day}" ${day === today ? 'aria-current="date"' : ""} ${focus} ${selection && day > selection.limit ? "disabled" : ""} aria-label="${escape(label)}">${index + 1}${hasJournal ? '<i class="dot" aria-hidden="true"></i>' : ""}</button>`;
      }).join("")}</div>`;
}

function renderCalendarForecast(current, { forecast, reason }) {
  if (!forecast) return `<section class="paper calendar-forecast"><h2>Estimările ciclului</h2><p class="muted">${forecastHint(reason)}</p></section>`;
  const fertility = current.preferences.fertility ? forecast.fertility : null;
  return `<section class="paper calendar-forecast" aria-label="Estimările ciclului">
      <div class="calendar-forecast-grid">
        <div><p class="eyebrow">Următoarea menstruație</p>
          <button class="forecast-jump" type="button" data-action="forecast-basis" aria-label="${formatDay(forecast.center)}. Cum s-a calculat?">${formatDay(forecast.center, { day: "numeric", month: "long" })}</button>
          <p>Interval orientativ ${forecastRange(forecast.from, forecast.to)}</p>
        </div>
        <div><p class="eyebrow">Ovulație estimată</p>
          ${fertility ? `<button class="forecast-jump ovulation-jump" data-action="forecast-day" data-day="${fertility.ovulation}">în jur de ${formatDay(fertility.ovulation, { day: "numeric", month: "long" })}</button>
            <p>${fertility.from === null ? "Istoricul nu susține o fereastră fertilă suficient de fiabilă." : `Fereastră fertilă estimată ${forecastRange(fertility.from, fertility.to)}`}</p>`
            : current.preferences.fertility ? "<p>Istoricul actual nu permite afișarea unei date orientative.</p>"
              : '<button class="text-action" data-action="show-fertility">Afișează ovulația</button>'}
        </div>
      </div>
      ${forecast.assumedCycleLength ? '<p class="forecast-caution">Estimare inițială bazată pe un ciclu orientativ de 28 de zile. Datele sunt aproximative și nu trebuie folosite pentru contracepție.</p>' : '<p class="forecast-caution">Estimările sunt orientative și nu trebuie folosite pentru contracepție.</p>'}
    </section>`;
}

function renderCalendar(current, insights) {
  const month = monthDates();
  const year = toISO(month.start).slice(0, 4);
  const annual = calendarView === "year";
  const months = annual ? Array.from({ length: 12 }, (_, index) => monthDates(toDay(`${year}-${String(index + 1).padStart(2, "0")}-01`))) : [month];
  const fertility = current.preferences.fertility ? insights.forecast?.fertility : null;
  const hasContinuation = current.periods.some(({ start, end }) => (end ?? start) > today &&
    (end ?? start) >= months[0].start && start < months.at(-1).end);
  const legend = `<div class="legend"><span><i class="recorded"></i>Menstruație înregistrată</span>${hasContinuation ? '<span><i class="continuation"></i>Continuare estimată</span>' : ""}${insights.forecast ? '<span><i class="forecast"></i>Început posibil</span><span><i class="forecast-center"></i>Data centrală estimată</span>' : ""}${fertility ? '<span><i class="follicular"></i>Fază foliculară estimată</span><span><i class="ovulation"></i>Ovulație estimată</span><span><i class="luteal"></i>Fază luteală estimată</span>' : ""}${fertility?.from != null ? '<span><i class="fertile"></i>Fereastră fertilă estimată</span>' : ""}${calendarSymptom ? `<span><i class="symptom-key"></i>${calendarSymptom}</span>` : ""}</div>`;
  return `
    ${heading("Calendar")}
    ${renderCalendarForecast(current, insights)}
    <section class="paper ${annual ? "calendar-year-card" : "month-card"}">
      <div class="month-heading"><button class="arrow" aria-label="${annual ? "Anul anterior" : "Luna anterioară"}" data-action="previous">‹</button><h2>${annual ? year : formatDay(month.start, { month: "long", year: "numeric" })}</h2><button class="arrow" aria-label="${annual ? "Anul următor" : "Luna următoare"}" data-action="next">›</button></div>
      <div class="calendar-toolbar">
        <div class="registration-views" role="group" aria-label="Vizualizare calendar">
          <button type="button" data-action="calendar-month" aria-pressed="${!annual}">Lună</button>
          <button type="button" data-action="calendar-year" aria-pressed="${annual}">An</button>
        </div>
        <label class="field calendar-filter">Simptom<select id="calendar-symptom">
          <option value="">Fără filtru</option>${symptoms.map((name) => `<option ${name === calendarSymptom ? "selected" : ""}>${name}</option>`).join("")}
        </select></label>
      </div>
      ${annual ? `<div class="registration-year calendar-year">${months.map((dates) => `<section class="month-card calendar-month" aria-label="${formatDay(dates.start, { month: "long", year: "numeric" })}">
        <h4>${formatDay(dates.start, { month: "long" })}</h4>${renderMonthGrid(current, insights, dates)}</section>`).join("")}</div>` : renderMonthGrid(current, insights, month)}
      ${legend}
    </section>
    <div class="calendar-actions">${preview ? "" : '<button class="button primary" data-action="add-period">Înregistrează menstruația</button>'}${!preview && current.periods.length ? '<button class="button secondary" data-action="edit-calendar">Editează zilele</button>' : ""}<button class="text-action" data-action="current-month">${annual ? "Anul curent" : "Luna curentă"}</button></div>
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
    return `<li><div><strong>${dates}</strong><small>${showYear ? year : ""}${end === null ? " · final neînregistrat" : excluded?.length ? ` · ${count} zile marcate` : ""}</small>
      ${interval ? `<small>Ciclu de ${interval.length} zile${interval.omitted ? " · exclus din estimări" : ""}</small>` : ""}</div>
      ${preview ? "" : `<div class="history-actions">
        ${interval ? `<button type="button" class="text-action" data-action="toggle-forecast-cycle" data-id="${escape(id)}">${interval.omitted ? "Include" : "Exclude"} din estimări</button>` : ""}
        <button type="button" class="text-action" data-action="edit-period" data-id="${escape(id)}">Modifică zilele</button>
        <button type="button" class="text-action danger" data-action="delete-period" data-id="${escape(id)}">Șterge</button></div>`}</li>`;
  }).join("");
  return `
    <div class="history-heading">${heading("Istoric")}<button type="button" class="button secondary" data-action="report">Raport PDF</button></div>
    <div class="stats-grid">
      <section class="paper"><h2>Ciclu tipic</h2><strong>${value(insights.typical)}</strong></section>
      <section class="paper"><h2>Durată tipică a menstruației</h2><strong>${value(insights.usualBleeding)}</strong></section>
      <section class="paper"><h2>Diferența între cicluri</h2><strong>${value(insights.variation)}</strong></section>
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

function renderSettings(current) {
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
        ${preview ? "" : `<form id="cycle-length-form">
          <label class="field">Durata obișnuită a ciclului (opțional)<input name="length" type="number" inputmode="numeric" min="15" max="90" step="1" value="${escape(current.preferences.usualCycleDays ?? "")}" placeholder="Zile între începuturi"></label>
          <p class="muted">Dacă nu o completezi, prima estimare folosește un reper orientativ de 28 de zile. Actualizează-l dacă îți cunoști durata obișnuită.</p>
          <button class="button secondary" type="submit">Salvează durata</button>
        </form>`}
      </section>
      <section class="paper"><h2>Datele tale</h2><p class="muted">Înregistrările sunt păstrate în acest browser. Poți descărca o copie sau șterge istoricul și jurnalul de pe acest dispozitiv.</p>
        ${preview ? "" : '<div class="settings-actions"><button class="button secondary" data-action="export">Exportă datele</button><button class="text-action danger" data-action="delete-all">Șterge toate datele</button></div>'}
      </section>
    </div>
  `;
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
  const entry = current.journal[toISO(day)] ?? {};
  const periodAction = preview ? "" : record ?
    `<button type="button" class="button secondary" data-action="edit-calendar" data-day="${day}">Modifică zilele menstruației</button>` :
    day <= today ? `<button type="button" class="button secondary" data-action="add-period" data-day="${day}">Înregistrează menstruația</button>` : "";
  const estimateAction = info && ["forecast", "ovulation", "fertile", "follicular", "luteal"].includes(info.type)
    ? '<button type="button" class="text-action" data-action="forecast-basis">Cum s-a calculat?</button>' : "";
  openDialog(formatDay(day, { dateStyle: "full" }), `
    <div class="day-status"><p>${info?.label ?? "Nicio menstruație înregistrată"}</p>${estimateAction}</div>
    ${day <= today ? `<form id="day-journal-form" class="day-form" data-journal-day="${day}">
      ${journalFields(entry, shortcutsFor(current.preferences), preview)}
      <div class="dialog-actions">${periodAction}${preview ? "" : '<button type="submit" class="button primary">Salvează jurnalul</button>'}</div>
    </form>` : `<div class="dialog-actions">${periodAction}</div>`}`, "day-dialog");
}

function openRegistration({ anchor = null, mark = false, edit = false } = {}) {
  if (preview) return;
  const initialDay = anchor ?? (location.hash === "#calendar" ? viewedDay : today);
  const limit = periodEditLimit(data.periods, today);
  registration = { day: Math.min(initialDay, limit), mode: "year", edit, suggestedStart: null, edits: new Map(), error: "" };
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
  const limit = periodEditLimit(data.periods, today, registration.suggestedStart);
  const canAdvance = annual ? year < toISO(limit).slice(0, 4) : anchorMonth.end <= limit;
  const canRetreat = annual ? year > "0001" : anchorISO > "0001-01-01";
  const months = annual
    ? Array.from({ length: 12 }, (_, index) => monthDates(toDay(`${year}-${String(index + 1).padStart(2, "0")}-01`)))
    : [anchorMonth];
  const insights = insightsFor(data);
  const { edit, edits, error, suggestedStart } = registration;
  const instructions = !edit && suggestedStart === null && !edits.size
    ? "Alege prima zi. Următoarele patru se marchează automat."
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
          ${renderMonthGrid(data, insights, month, { edits, limit })}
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
  registration.day = Math.min(day, periodEditLimit(data.periods, today, registration.suggestedStart));
  renderRegistration({ reveal: true, focus });
}

function setRegistrationView(mode, focus) {
  if (registration.mode === mode) return;
  registration.mode = mode;
  renderRegistration({ reveal: true, focus });
}

function suggestRegistrationPeriod(day) {
  registration.suggestedStart = day;
  registration.edits = suggestedPeriodEdits(data.periods, day);
}

function selectRegistrationDay(day) {
  if (!Number.isInteger(day) || day > periodEditLimit(data.periods, today, registration.suggestedStart)) return;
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
  registration.day = Math.min(registration.day, periodEditLimit(data.periods, today));
  registration.error = "";
  renderRegistration({ reveal: registration.day !== previousDay, focus: `[data-day="${registration.day}"]` });
}

function saveRegistration() {
  const { edits, day, suggestedStart } = registration;
  if (!edits.size) return;
  const current = load();
  const periods = applyPeriodDayEdits(current.periods, edits, () => crypto.randomUUID(), suggestedStart);
  const preferences = current.periods.length === 0
    ? { ...current.preferences, fertility: true }
    : current.preferences;
  if (!save({ ...current, periods, preferences })) {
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
  const date = new Date(toISO(monthDates().start));
  date.setUTCMonth(date.getUTCMonth() + (calendarView === "year" ? amount * 12 : amount));
  const next = toDay(date.toISOString().slice(0, 10));
  if (next === null || date.getUTCFullYear() < 1) return;
  viewedDay = next;
  render();
  page.querySelector(`[data-action="${amount < 0 ? "previous" : "next"}"]`).focus();
}

function jumpToCalendar(day) {
  if (dialog.open) dialog.close();
  viewedDay = day;
  calendarView = "month";
  if (location.hash !== "#calendar") {
    location.hash = "#calendar";
    return;
  }
  render();
  page.querySelector(`.month-day[data-day="${day}"]`)?.focus();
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
      if (calendarView === "year" && control.classList.contains("month-day")) {
        page.querySelector('.month-day[tabindex="0"]')?.setAttribute("tabindex", "-1");
        control.tabIndex = 0;
        viewedDay = day;
      }
      showDay(day);
    },
    "previous": () => shiftMonth(-1),
    "next": () => shiftMonth(1),
    "current-month": () => { viewedDay = today; render(); },
    "calendar-month": () => { calendarView = "month"; rerenderAt(focus); },
    "calendar-year": () => { calendarView = "year"; rerenderAt(focus); },
    "journal-today": () => jumpToJournal(today),
    "journal-shortcuts": showShortcuts,
    "add-period": () => openRegistration({ anchor: control.dataset.day === undefined ? null : day, mark: true }),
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
    "wheel-next": () => updateWheel(Number(page.querySelector('[data-action="wheel-dial"]').dataset.day) + 1, action),
    "wheel-today": () => updateWheel(today, action),
    "wheel-dial": () => {
      const bounds = control.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      if (!event.detail || Math.hypot(x, y) < bounds.width / 2 - 33) return showDay(day);
      const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
      const start = Number(control.dataset.start);
      const end = Number(control.dataset.end);
      updateWheel(start + Math.floor(turn * (end - start + 1)), action);
    },
    "show-fertility": enableFertility,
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
  if (preview || !["cycle-length-form", "delete-form", "journal-form", "day-journal-form", "shortcut-form"].includes(form.id)) return;
  event.preventDefault();
  const values = new FormData(form);
  const current = load();
  let next;
  let message;
  if (form.id === "cycle-length-form") {
    const value = values.get("length");
    const days = value ? Number(value) : null;
    if (days !== null && !validCycleLength(days)) return;
    next = { ...current, preferences: { ...current.preferences, usualCycleDays: days } };
    message = days === null ? "Durata obișnuită a fost eliminată." : "Durata obișnuită a fost salvată.";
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
  const control = event.target;
  if (control.dataset.action === "registration-start" && registration) {
    setRegistrationStart(control.value);
  } else if (control.form?.id === "report-form") {
    previewReport();
  } else if (control.id === "calendar-symptom" && (!control.value || symptoms.includes(control.value))) {
    calendarSymptom = control.value;
    rerenderAt("#calendar-symptom");
  } else if (control.id === "history-symptom" && symptoms.includes(control.value)) {
    historySymptom = control.value;
    historyOffset = 0;
    rerenderAt("#history-symptom");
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
applyTheme();
render();
void together.refresh();
