import { formatDay, localToday, recordedOn, toDay, toISO } from "./cycle.js";
import { escapeHtml as escape } from "./journal.js";

const permissions = {
  periods: "Menstruații înregistrate în ultimele 12 luni",
  forecast: "Următoarea menstruație estimată",
  fertility: "Ovulație și fereastră fertilă estimate",
};
const initialChoices = { periods: true, forecast: false, fertility: false };
const weekdays = ["Lu", "Ma", "Mi", "Jo", "Vi", "Sâ", "Du"];
const invitationHash = /^#impreuna\/invita\/([\w-]{43})$/;
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);

export function sharedCalendar(current, insights, options) {
  const days = [];
  if (options.periods) {
    for (let day = insights.today - 365; day <= insights.today; day++) {
      if (recordedOn(current.periods, day)) days.push(toISO(day));
    }
  }
  const period = options.forecast ? insights.forecast : null;
  const fertility = options.fertility && current.preferences.fertility ? insights.forecast?.fertility : null;
  return {
    options,
    days,
    forecast: period ? { center: toISO(period.center), from: toISO(period.from), to: toISO(period.to) } : null,
    fertility: fertility ? {
      date: toISO(fertility.ovulation),
      from: fertility.from === null ? null : toISO(fertility.from),
      to: fertility.to === null ? null : toISO(fertility.to),
    } : null,
  };
}

function calendarView(calendar, message, month, interactive = true) {
  const start = new Date(toISO(month));
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const offset = (start.getUTCDay() + 6) % 7;
  const count = Math.round((end - start) / 86_400_000);
  const today = localToday();
  const recorded = new Set(calendar.days);
  const forecast = calendar.forecast?.to >= toISO(today) ? calendar.forecast : null;
  const fertility = calendar.fertility;
  const types = [
    ["recorded", "Menstruație înregistrată"],
    ["forecast", "Menstruație estimată"],
    ["forecast-center", "Data centrală estimată"],
    ["ovulation", "Ovulație estimată"],
    ["fertile", "Fereastră fertilă estimată"],
  ];
  const shownTypes = [recorded.size, forecast, forecast, fertility, fertility?.from];
  const info = [...(forecast ? [[types[1][1], formatDay(toDay(forecast.center))]] : []),
    ...(fertility ? [[types[3][1], formatDay(toDay(fertility.date))]] : [])];
  return `
    ${message ? `<section class="shared-message"><h3>Mesaj pentru tine</h3><p>${escape(message)}</p></section>` : ""}
    ${info.length ? `<dl class="forecast-facts shared-facts">${info.map(([label, date]) => `<div><dt>${label}</dt><dd>${date}</dd></div>`).join("")}</dl>` : ""}
    <div class="month-heading shared-month">
      ${interactive ? '<button type="button" class="arrow" data-share-action="previous" aria-label="Luna anterioară">‹</button>' : ""}
      <h3>${formatDay(month, { month: "long", year: "numeric" })}</h3>
      ${interactive ? '<button type="button" class="arrow" data-share-action="next" aria-label="Luna următoare">›</button>' : ""}
    </div>
    <div class="month-grid">${weekdays.map((name) => `<span class="weekday">${name}</span>`).join("")}${"<span></span>".repeat(offset)}
      ${Array.from({ length: count }, (_, index) => {
        const day = month + index;
        const date = toISO(day);
        let type = -1;
        if (recorded.has(date)) type = 0;
        else if (date === fertility?.date) type = 3;
        else if (date === forecast?.center) type = 2;
        else if (date >= forecast?.from && date <= forecast.to) type = 1;
        else if (date >= fertility?.from && date <= fertility.to) type = 4;
        return `<span class="month-day shared-day ${types[type]?.[0] ?? ""}" ${day === today ? 'aria-current="date"' : ""}
          aria-label="${formatDay(day, { dateStyle: "full" })}${type >= 0 ? `, ${types[type][1]}` : ""}">${index + 1}</span>`;
      }).join("")}
    </div>
    ${shownTypes.some(Boolean) ? `<div class="legend">${types.map(([type, label], index) => shownTypes[index] ? `<span><i class="${type}"></i>${label}</span>` : "").join("")}</div>`
      : '<p class="muted">Calendarul partajat nu are încă date.</p>'}
  `;
}

function monthStart(day) {
  return toDay(`${toISO(day).slice(0, 7)}-01`);
}

export function createTogether({ getCurrent, repaint, announce, openDialog, closeDialog, isPreview }) {
  let status = null;
  let offline = false;
  let choices = { ...initialChoices };
  let changed = false;
  let busy = false;
  let invite = "";
  let support = "";
  let month = monthStart(localToday());
  let queue = Promise.resolve();
  let incoming = "";
  let worker;
  const canNotify = window.isSecureContext && "Notification" in window && "PushManager" in window && "serviceWorker" in navigator;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const staticDeployment = document.querySelector('meta[name="ritm-static"]') !== null;

  function acceptLink() {
    const match = location.hash.match(invitationHash);
    if (!match) return;
    incoming = match[1];
    history.replaceState(null, "", "#impreuna");
  }
  acceptLink();

  function applyStatus(next) {
    status = next;
    offline = false;
    if (!changed) choices = { ...(next.owner?.calendar.options ?? initialChoices) };
    if (next.invite) invite = next.invite;
    if (!next.owner?.inviteExpires) invite = "";
    if (next.partner && canNotify && !worker) {
      worker = navigator.serviceWorker.register("/worker.js").catch(() => null);
    }
  }

  async function request(path = "", method = "GET", body) {
    const response = await fetch(`/api/together${path}`, {
      method, cache: "no-store",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw Object.assign(new Error("Partajare"), { status: response.status });
    return response.json();
  }

  function run(work) {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  }

  function calendarFor(options) {
    const { current, insights } = getCurrent();
    return sharedCalendar(current, insights, options);
  }

  async function updateCalendar() {
    if (!status?.owner) return;
    const last = status.owner.calendar;
    const calendar = calendarFor(last.options);
    if (same(last, calendar)) return;
    try {
      applyStatus(await request("/calendar", "PUT", { calendar }));
    } catch (error) {
      if (error.status !== 409 && error.status !== 404) throw error;
      applyStatus(await request());
    }
  }

  function refresh() {
    return run(async () => {
      const before = status;
      const wasOffline = offline;
      if (staticDeployment) {
        offline = true;
      } else {
        try {
          applyStatus(await request());
          await updateCalendar();
        } catch {
          offline = true;
        }
      }
      if (wasOffline !== offline || !same(before, status)) repaint();
    });
  }

  function sync() {
    if (status?.owner) void run(updateCalendar).catch(() => { offline = true; repaint(); });
  }

  async function act(work, errorMessage = "Partajarea nu a putut fi actualizată. Încearcă din nou.") {
    if (busy) return;
    busy = true;
    repaint();
    try {
      await run(work);
    } catch (error) {
      announce(typeof errorMessage === "function" ? errorMessage(error) : errorMessage);
    } finally {
      busy = false;
      repaint();
    }
  }

  function render() {
    if (isPreview()) return '<section class="paper together-card"><p>Revino la datele tale pentru a folosi partajarea.</p></section>';
    if (staticDeployment) return '<section class="paper together-card"><p>Partajarea necesită serverul Ritm și nu este disponibilă pe GitHub Pages. Datele tale rămân salvate doar în browserul acestui dispozitiv.</p></section>';
    if (incoming) return `<section class="paper together-card"><h2>Invitație la calendar</h2>
      <p class="muted">Vei primi acces la calendarul ales de persoana care te-a invitat.</p>
      <div class="settings-actions"><button type="button" class="button primary" data-share-action="join" ${busy ? "disabled" : ""}>Acceptă invitația</button>
      <button type="button" class="text-action" data-share-action="ignore">Renunță</button></div></section>`;
    if (offline) return '<section class="paper together-card"><p>Serverul de partajare nu răspunde.</p><button type="button" class="text-action" data-share-action="retry">Încearcă din nou</button></section>';
    const partner = status?.partner;
    if (partner) return `<div class="together-layout">
      <section class="paper shared-card"><h2>Calendar partajat</h2>${calendarView(partner.calendar, partner.message, month)}</section>
      <section class="paper together-card"><h2>Notificări</h2>
        <p class="muted">Primești „Ai o actualizare în Ritm” când se schimbă calendarul sau primești un mesaj.</p>
        ${canNotify ? `<button type="button" class="button secondary" data-share-action="notifications" ${busy ? "disabled" : ""}>${partner.notifications ? "Oprește" : "Activează"} notificările</button>`
          : '<p class="muted">Notificările depind de browser și de instalarea aplicației pe telefon.</p>'}
        <button type="button" class="text-action danger leave-sharing" data-share-action="leave">Deconectează calendarul</button>
      </section></div>`;
    if (!status) return '<p class="muted" role="status">Se încarcă partajarea…</p>';
    const owner = status?.owner;
    const inviteLink = invite ? new URL(`/#impreuna/invita/${invite}`, location.origin).href : "";
    return `
      ${status?.expired ? '<p class="share-state" role="status">Accesul la calendarul partajat s-a încheiat.</p>' : ""}
      <div class="together-layout">
        <section class="paper together-card">
          <h2>Ce vede partenerul</h2>
          <form id="share-form" class="share-form">
            <div class="share-options">${Object.entries(permissions).map(([key, label]) =>
              `<label><input type="checkbox" name="permission" value="${key}" ${choices[key] ? "checked" : ""}>${label}</label>`).join("")}</div>
            <p class="muted share-privacy">Calendar doar pentru vizualizare. Jurnalul și notițele sunt private.</p>
            <div class="settings-actions">
              <button type="submit" class="button primary" ${busy || !Object.values(choices).some(Boolean) ? "disabled" : ""}>${owner ? "Salvează accesul" : "Creează invitație"}</button>
              <button type="button" class="button secondary" data-share-action="preview">Previzualizează</button>
            </div>
          </form>
        </section>
        <section class="paper together-card">
          <h2>${owner?.paired ? "Partener conectat" : "Link de invitație"}</h2>
          ${inviteLink ? `<label class="field invite-field">Link valabil 24 de ore<input readonly value="${escape(inviteLink)}" id="invite-link"></label>
            <button type="button" class="button secondary" data-share-action="copy">Copiază linkul</button>`
            : owner?.paired ? '<p class="muted">Partenerul are acces la calendarul pe care l-ai ales.</p>'
              : owner ? '<p class="muted">Poți crea un link nou pentru a invita partenerul.</p>'
                : '<p class="muted">După ce alegi ce partajezi, vei primi un link de trimis partenerului.</p>'}
          ${owner && !owner.paired && !inviteLink ? `<button type="button" class="button secondary" data-share-action="renew" ${busy ? "disabled" : ""}>Generează link nou</button>` : ""}
          ${local && !owner?.paired ? '<p class="muted">Pe alte dispozitive, deschide Ritm de la adresa HTTPS a serverului.</p>' : ""}
          ${!owner ? '<button type="button" class="text-action leave-sharing" data-share-action="paste-invite">Am primit un link</button>' : ""}
          ${owner ? '<button type="button" class="text-action danger leave-sharing" data-share-action="revoke">Oprește partajarea</button>' : ""}
        </section>
        ${owner?.paired ? `<section class="paper together-card message-card">
          <h2>Mesaj pentru partener</h2>
          ${owner.message ? `<p class="sent-message">${escape(owner.message)}</p>` : ""}
          <form id="support-form" class="share-form">
            <label class="field">Cu ce te poate ajuta?<textarea name="support" rows="2" maxlength="240" placeholder="M-ar ajuta să faci cumpărăturile azi." required>${escape(support)}</textarea></label>
            <div class="settings-actions"><button type="submit" class="button primary" ${busy ? "disabled" : ""}>Trimite mesaj</button>
              ${owner.message ? '<button type="button" class="text-action" data-share-action="remove-message">Retrage mesajul</button>' : ""}</div>
          </form></section>` : ""}
      </div>`;
  }

  async function invitePartner() {
    applyStatus(await request("/invite", "POST", { calendar: calendarFor(choices) }));
    changed = false;
    announce("Linkul de invitație a fost creat.");
  }

  async function toggleNotifications() {
    const partner = status.partner;
    if (partner.notifications) {
      applyStatus(await request("/notifications", "PUT", { endpoint: null }));
      const registration = await navigator.serviceWorker.getRegistration();
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
      announce("Notificările au fost oprite.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("permission");
    if (!await worker) throw new Error("worker");
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const applicationServerKey = Uint8Array.from(atob(partner.pushKey.replace(/-/g, "+").replace(/_/g, "/")), (character) => character.charCodeAt(0));
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    }
    applyStatus(await request("/notifications", "PUT", { endpoint: subscription.endpoint }));
    announce("Notificările sunt active.");
  }

  async function revoke() {
    changed = false;
    support = "";
    applyStatus(await request("/share", "DELETE"));
  }

  document.addEventListener("change", (event) => {
    if (event.target.name !== "permission" || !event.target.closest("#share-form")) return;
    choices = { ...choices, [event.target.value]: event.target.checked };
    changed = true;
    event.target.form.querySelector('[type="submit"]').disabled = busy || !Object.values(choices).some(Boolean);
  });
  document.addEventListener("input", (event) => {
    if (event.target.name === "support" && event.target.closest("#support-form")) support = event.target.value;
  });
  document.addEventListener("submit", (event) => {
    if (isPreview()) return;
    if (event.target.id === "join-link-form") {
      event.preventDefault();
      const link = new FormData(event.target).get("link");
      let code;
      try {
        const url = new URL(link);
        if (url.origin === location.origin) code = url.hash.match(invitationHash)?.[1];
      } catch {
        // An incomplete URL is handled by the form below.
      }
      if (!code) {
        event.target.querySelector(".form-error").textContent = "Lipește linkul de invitație primit pentru această adresă Ritm.";
        return;
      }
      incoming = code;
      closeDialog();
      repaint();
    }
    if (event.target.id === "share-form") {
      event.preventDefault();
      if (!Object.values(choices).some(Boolean)) return;
      void act(async () => {
        if (!status?.owner) return invitePartner();
        applyStatus(await request("/options", "PUT", { calendar: calendarFor(choices) }));
        changed = false;
        announce("Accesul a fost actualizat.");
      });
    }
    if (event.target.id === "support-form") {
      event.preventDefault();
      const message = support.trim();
      if (!message) return;
      void act(async () => {
        applyStatus(await request("/message", "POST", { message }));
        support = "";
        announce("Mesaj trimis.");
      });
    }
  });
  document.addEventListener("click", (event) => {
    const action = event.target.closest("[data-share-action]")?.dataset.shareAction;
    if (!action || isPreview()) return;
    if (action === "previous" || action === "next") {
      const date = new Date(toISO(month));
      date.setUTCMonth(date.getUTCMonth() + (action === "next" ? 1 : -1));
      month = toDay(date.toISOString().slice(0, 10)) ?? month;
      repaint();
      document.querySelector(`[data-share-action="${action}"]`)?.focus();
    }
    if (action === "retry") void refresh();
    if (action === "ignore") { incoming = ""; repaint(); }
    if (action === "paste-invite") openDialog("Deschide o invitație", `<form id="join-link-form" class="share-form">
      <label class="field">Link primit<input name="link" type="url" maxlength="2048" required autocomplete="off" spellcheck="false"></label>
      <p class="form-error" role="alert"></p>
      <div class="dialog-actions"><button type="submit" class="button primary">Deschide invitația</button></div></form>`);
    if (action === "join") void act(async () => {
      applyStatus(await request("/join", "POST", { code: incoming }));
      incoming = "";
      month = monthStart(localToday());
      announce("Calendar conectat.");
    }, (error) => error.status === 404 ? "Linkul a expirat sau a fost folosit." :
      error.status === 409 ? "Deschide invitația într-un alt profil de browser sau deconectează calendarul curent." :
        "Serverul nu a putut deschide invitația.");
    if (action === "preview") {
      openDialog("Ce vede partenerul", `<div class="share-preview">${calendarView(calendarFor(choices), status?.owner?.message, monthStart(localToday()), false)}</div>`, "share-dialog");
    }
    if (action === "copy") {
      const input = document.querySelector("#invite-link");
      input.select();
      navigator.clipboard?.writeText(input.value).then(() => announce("Link copiat.")).catch(() => input.focus());
    }
    if (action === "renew") void act(invitePartner);
    if (action === "notifications") {
      void act(toggleNotifications, (error) => error.message === "permission" ? "Permisiunea pentru notificări nu a fost acordată." :
        "Browserul nu a putut activa notificările. Verifică permisiunile și conexiunea.");
    }
    if (action === "leave") void act(async () => {
      applyStatus(await request("/connection", "DELETE"));
      announce("Calendarul a fost deconectat.");
    });
    if (action === "remove-message") void act(async () => {
      applyStatus(await request("/message", "POST", { message: "" }));
      announce("Mesaj retras.");
    });
    if (action === "revoke") openDialog("Oprești partajarea?", `<p>Invitația va deveni inactivă și partenerul va pierde accesul la calendar.</p>
      <div class="dialog-actions"><button type="button" class="button secondary" data-action="close">Anulează</button>
      <button type="button" class="button destructive" data-share-action="confirm-revoke">Oprește accesul</button></div>`);
    if (action === "confirm-revoke") void act(async () => {
      await revoke();
      closeDialog();
      announce("Partajarea a fost oprită.");
    });
  });
  setInterval(() => {
    if (location.hash === "#impreuna" && !document.hidden && !busy && (status?.partner || status?.owner)) void refresh();
  }, 10_000);

  return { render, refresh, sync, acceptLink, revoke: () => staticDeployment ? Promise.resolve() : run(revoke) };
}
