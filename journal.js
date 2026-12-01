import { toDay, toISO } from "./cycle.js";

export const symptoms = ["Crampe", "Balonare", "Durere de cap", "Oboseală", "Sensibilitate la sâni", "Acnee"];
export const journalSections = {
  symptoms: "Simptome",
  flow: "Flux",
  pain: "Durere",
  mood: "Dispoziție",
  energy: "Energie",
  sleep: "Somn",
  cervicalMucus: "Secreții cervicale",
  basalTemperature: "Temperatură bazală",
  ovulationTest: "Test de ovulație",
};
export const defaultShortcuts = ["symptoms", "flow", "pain", "energy"];
const flows = ["Spotting", "Redus", "Mediu", "Abundent"];
const moods = ["Calmă", "Bine", "Sensibilă", "Iritabilă", "Tristă"];
const energy = ["Scăzută", "Medie", "Ridicată"];
const sleep = ["Slab", "Acceptabil", "Odihnitor"];
const cervicalMucus = ["Uscat", "Lipicios", "Cremos", "Apos", "Albuș de ou"];
const ovulationTests = ["Negativ", "Pozitiv"];
const impacts = ["Deloc", "Puțin", "Mult", "Nu mi-am putut continua activitățile"];
const painLevels = Array.from({ length: 11 }, (_, index) => String(index));

export function escapeHtml(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, (character) => entities[character]);
}

function field(label, name, values, selected) {
  const options = values.map((value) => `<option ${value === String(selected) ? "selected" : ""}>${value}</option>`);
  return `<label class="field">${label}<select name="${name}"><option value="">Alege opțional</option>${options.join("")}</select></label>`;
}

export function shortcutsFor(preferences) {
  const saved = preferences.journalShortcuts;
  const available = Array.isArray(saved) ? [...new Set(saved)].filter((name) => Object.hasOwn(journalSections, name)).slice(0, 5) : [];
  return available.length ? available : defaultShortcuts;
}

export function shortcutFields(shortcuts) {
  return Object.entries(journalSections).map(([name, label]) => `<label class="chip">
    <input type="checkbox" name="shortcut" value="${name}" ${shortcuts.includes(name) ? "checked" : ""}><span>${label}</span>
  </label>`).join("");
}

export function journalFields(entry, shortcuts, disabled = false) {
  const selectedSymptoms = entry.symptoms ?? [];
  const fields = {
    symptoms: `<div class="journal-symptoms" role="group" aria-label="Simptome">
      <strong>Simptome</strong>
      <div class="chips">${symptoms.map((symptom) => `<label class="chip"><input type="checkbox" name="symptom" value="${symptom}" ${selectedSymptoms.includes(symptom) ? "checked" : ""}><span>${symptom}</span></label>`).join("")}
        <label class="chip"><input type="checkbox" name="no-symptoms" ${entry.noSymptoms && !selectedSymptoms.length ? "checked" : ""}><span>Fără simptome</span></label>
      </div></div>`,
    flow: field("Flux", "flow", flows, entry.flow),
    pain: `<div class="form-grid">${field("Durere (0–10)", "pain", painLevels, entry.pain)}${field("Efect asupra activităților", "impact", impacts, entry.impact)}</div>`,
    mood: field("Dispoziție", "mood", moods, entry.mood),
    energy: field("Energie", "energy", energy, entry.energy),
    sleep: field("Somn", "sleep", sleep, entry.sleep),
    cervicalMucus: field("Secreții cervicale", "cervicalMucus", cervicalMucus, entry.cervicalMucus),
    basalTemperature: `<label class="field">Temperatură bazală (°C)<input name="basalTemperature" type="number" inputmode="decimal" min="30" max="45" step="0.01" value="${escapeHtml(entry.basalTemperature ?? "")}" placeholder="Opțional"></label>`,
    ovulationTest: field("Test de ovulație", "ovulationTest", ovulationTests, entry.ovulationTest),
  };
  const more = Object.keys(fields).filter((name) => !shortcuts.includes(name));
  const hasMoreValues = more.some((name) => name === "symptoms"
    ? selectedSymptoms.length || entry.noSymptoms : name === "pain" ? entry.pain != null || entry.impact : entry[name]);
  return `<fieldset class="journal-fields" ${disabled ? "disabled" : ""}>
    ${shortcuts.map((name) => fields[name]).join("")}
    <details class="journal-more" ${hasMoreValues || entry.notes ? "open" : ""}>
      <summary>Alte câmpuri și notițe</summary>
      <div class="journal-fields">${more.map((name) => fields[name]).join("")}
        <label class="field">Notițe<textarea name="notes" rows="3" maxlength="2000">${escapeHtml(entry.notes)}</textarea></label>
      </div>
    </details>
  </fieldset>`;
}

export function readJournalEntry(values) {
  const selectedSymptoms = symptoms.filter((symptom) => values.getAll("symptom").includes(symptom));
  const pain = values.get("pain");
  const temperature = String(values.get("basalTemperature") ?? "");
  const basalTemperature = temperature && Number.isFinite(Number(temperature)) &&
    Number(temperature) >= 30 && Number(temperature) <= 45 ? Number(temperature) : null;
  const entry = {
    symptoms: selectedSymptoms,
    noSymptoms: values.has("no-symptoms") && !selectedSymptoms.length,
    flow: String(values.get("flow") ?? ""),
    mood: String(values.get("mood") ?? ""),
    energy: String(values.get("energy") ?? ""),
    sleep: String(values.get("sleep") ?? ""),
    cervicalMucus: cervicalMucus.includes(values.get("cervicalMucus")) ? String(values.get("cervicalMucus")) : "",
    basalTemperature,
    ovulationTest: ovulationTests.includes(values.get("ovulationTest")) ? String(values.get("ovulationTest")) : "",
    pain: painLevels.includes(pain) ? Number(pain) : null,
    impact: String(values.get("impact") ?? ""),
    notes: String(values.get("notes") ?? "").trim(),
  };
  return selectedSymptoms.length || entry.noSymptoms || entry.pain !== null ||
    [entry.flow, entry.mood, entry.energy, entry.sleep, entry.cervicalMucus, entry.ovulationTest, entry.impact, entry.notes].some(Boolean) ||
    entry.basalTemperature !== null ? entry : null;
}

export function compareCycles(ordered, journal, symptom, today) {
  const rows = ordered.slice(-4).map(({ start }, index, latest) => ({
    start,
    end: latest[index + 1] ? latest[index + 1].start - 1 : today,
    ongoing: index === latest.length - 1,
    days: new Map(),
  }));
  for (const [date, entry] of Object.entries(journal)) {
    const day = toDay(date);
    if (day === null) continue;
    const hasSymptoms = entry.symptoms?.length || entry.noSymptoms;
    if (!hasSymptoms) continue;
    const row = rows.find(({ start, end }) => start <= day && day <= end);
    if (row) row.days.set(day - row.start + 1, entry.symptoms?.includes(symptom) ? "match" : "checked");
  }
  const reviewed = rows.filter(({ days }) => days.size).length;
  const matching = rows.filter(({ days }) => [...days.values()].includes("match")).length;
  const matchedDays = [...new Set(rows.flatMap(({ days }) =>
    [...days].filter(([, status]) => status === "match").map(([day]) => day)))].sort((a, b) => a - b);
  return { rows, reviewed, matching, matchedDays, maxLength: Math.max(1, ...rows.map(({ start, end }) => end - start + 1)) };
}

export function reportRows(current, { from, to, periods, selected, pain, impact }) {
  const bleeding = periods ? current.periods.filter(({ start, end }) => start <= to && (end ?? start) >= from)
    .sort((a, b) => a.start - b.start).flatMap(({ start, end, excluded = [] }) => {
      let first = Math.max(from, start);
      let last = Math.min(to, end ?? start);
      while (first <= last && excluded.includes(first)) first++;
      while (last >= first && excluded.includes(last)) last--;
      if (first > last) return [];
      const days = last - first + 1 - excluded.filter((day) => day >= first && day <= last).length;
      const complete = end !== null && start >= from && end <= to;
      return [{ first, last, days, complete }];
    }) : [];
  const observations = Object.entries(current.journal).sort(([left], [right]) => left.localeCompare(right))
    .filter(([date]) => date >= toISO(from) && date <= toISO(to))
    .flatMap(([date, entry]) => {
      const logged = (entry.symptoms ?? []).filter((symptom) => selected.includes(symptom));
      const intensity = pain ? entry.pain ?? null : null;
      const effect = impact ? entry.impact ?? "" : "";
      return logged.length || intensity !== null || effect ? [{ date, symptoms: logged, intensity, effect }] : [];
    });
  return { bleeding, observations };
}
