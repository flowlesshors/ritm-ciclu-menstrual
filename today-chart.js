import { toISO } from "./cycle.js";

const turn = Math.PI * 2;
const dialPhaseNames = {
  recorded: "Menstruație",
  follicular: "Foliculară",
  fertility: "Fereastră fertilă",
  ovulation: "Ovulație",
  luteal: "Luteală",
};

function drawDialPhaseNames(context, tones, x, y, radius, dateRadius, color) {
  const phases = tones.map((tone) => tone === "estimate" ? "recorded" : tone);
  const groups = new Map();
  for (let first = 0; first < phases.length;) {
    let end = first + 1;
    while (phases[end] === phases[first]) end++;
    const tone = phases[first];
    if (dialPhaseNames[tone] && end - first > (groups.get(tone)?.length ?? 0)) {
      groups.set(tone, { middle: (first + end) / 2, length: end - first });
    }
    first = end;
  }

  context.font = "650 11px system-ui, sans-serif";
  const occupied = [];
  for (const [tone, { middle }] of groups) {
    const label = dialPhaseNames[tone];
    const angle = middle * turn / tones.length - Math.PI / 2;
    const halfWidth = context.measureText(label).width / 2;
    const span = (halfWidth + 4.5) / (radius - 12);
    const inner = occupied.some((other) => !other.inner &&
      Math.abs(Math.atan2(Math.sin(angle - other.angle), Math.cos(angle - other.angle))) < span + other.span);
    occupied.push({ angle, span, inner });
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const horizontalLimit = (x - 4 - halfWidth * Math.abs(dy) - 6 * Math.abs(dx)) / Math.max(.001, Math.abs(dx));
    const verticalLimit = (y - 4 - halfWidth * Math.abs(dx) - 6 * Math.abs(dy)) / Math.max(.001, Math.abs(dy));
    const labelRadius = Math.min(radius - (inner ? 13 : 0), horizontalLimit, verticalLimit);
    const ink = tone === "luteal" ? color("luteal-label") || color(tone) : color(tone);
    context.beginPath();
    context.moveTo(x + dx * (dateRadius + 6), y + dy * (dateRadius + 6));
    context.lineTo(x + dx * (labelRadius - 7), y + dy * (labelRadius - 7));
    context.strokeStyle = ink;
    context.lineWidth = 1;
    context.stroke();
    context.save();
    context.translate(x + dx * labelRadius, y + dy * labelRadius);
    context.rotate(angle + (dy <= 0 ? Math.PI / 2 : -Math.PI / 2));
    context.fillStyle = ink;
    context.fillText(label, 0, 0);
    context.restore();
  }
}

function drawDialPie(context, tones, x, y, radius, color) {
  const dayAngle = turn / tones.length;
  for (let first = 0; first < tones.length;) {
    const tone = tones[first];
    let end = first + 1;
    while (tones[end] === tone) end++;
    context.beginPath();
    context.moveTo(x, y);
    context.arc(x, y, radius, first * dayAngle - Math.PI / 2, end * dayAngle - Math.PI / 2);
    context.closePath();
    context.fillStyle = tone === "quiet" ? color("muted", "30") : color(tone);
    context.fill();
    if (end - first !== tones.length) {
      context.strokeStyle = color("background");
      context.lineWidth = 1.5;
      context.stroke();
    }
    first = end;
  }
  context.beginPath();
  context.arc(x, y, radius, 0, turn);
  context.strokeStyle = color("luteal-outline") || color("grid");
  context.lineWidth = 1;
  context.stroke();
}

function drawDialPhaseArcs(context, tones, x, y, radius, color) {
  const phases = tones.map((tone) => tone === "estimate" ? "recorded" : tone);
  const step = turn / phases.length;
  const gap = Math.min(.035, step * .2);
  const thickness = Math.min(5, radius * .036);
  context.save();
  context.lineCap = "round";
  for (let first = 0; first < phases.length;) {
    const tone = phases[first];
    let end = first + 1;
    while (phases[end] === tone) end++;
    if (dialPhaseNames[tone]) {
      context.beginPath();
      context.arc(x, y, radius, first * step - Math.PI / 2 + gap, end * step - Math.PI / 2 - gap);
      const outline = tone === "luteal" ? color("luteal-outline") : "";
      if (outline) {
        context.lineWidth = thickness + 1.5;
        context.strokeStyle = outline;
        context.stroke();
      }
      context.lineWidth = thickness;
      context.strokeStyle = color(tone);
      context.stroke();
    }
    first = end;
  }
  context.restore();
}

// Each moon marks one selectable day. Its fill follows progression through the dial.
function drawDial(context, width, height, tones, selected, start, color) {
  const edge = Math.min(width, height) / 2;
  const phaseRadius = edge - 13;
  const outer = start === null ? edge - 10 : phaseRadius - 28;
  const tracks = Math.min(3, Math.max(1, Math.ceil(tones.length * 13 / (outer * turn))));
  const orbit = start === null ? edge - 16 : outer - 10 * tracks - 8;
  const step = turn / tones.length;
  const halfSpacing = orbit * Math.sin(step / 2);
  const ringRadius = Math.min(12.5, halfSpacing * .88);
  const size = Math.min(9.5, ringRadius * .76);
  const ringColor = color("moon-ring");
  const lutealOutline = color("luteal-outline");
  const fontSize = Math.max(7, Math.min(12, Math.floor(outer * step * tracks / 1.5)));
  context.textAlign = "center";
  context.textBaseline = "middle";
  if (start !== null) {
    drawDialPie(context, tones, width / 2, height / 2, orbit - ringRadius - 10, color);
    drawDialPhaseArcs(context, tones, width / 2, height / 2, outer + 12, color);
  }
  tones.forEach((tone, index) => {
    const progress = (index + .5) / tones.length;
    const angle = progress * turn - Math.PI / 2;
    const x = width / 2 + Math.cos(angle) * orbit;
    const y = height / 2 + Math.sin(angle) * orbit;
    const terminator = Math.cos(progress * turn) * .94;
    context.save();
    context.translate(x, y);
    context.rotate(angle + Math.PI / 2);
    context.fillStyle = tone === "quiet" ? color("muted", "80") : color(tone);
    context.beginPath();
    context.arc(0, 0, size, -Math.PI / 2, Math.PI / 2);
    context.ellipse(0, 0, Math.max(.02, Math.abs(terminator) * size), size, 0,
      Math.PI / 2, -Math.PI / 2, terminator >= 0);
    context.fill();
    if (tone === "luteal" && lutealOutline) {
      context.strokeStyle = lutealOutline;
      context.lineWidth = 1;
      context.stroke();
    }
    context.beginPath();
    context.arc(0, 0, ringRadius, 0, turn);
    context.strokeStyle = ringColor;
    context.lineWidth = Math.min(index === selected ? 2.4 : 1, halfSpacing * .18);
    context.stroke();
    context.restore();
    if (start !== null) {
      const labelOrbit = outer - (index % tracks) * 10;
      const day = Number(toISO(start + index).slice(-2));
      context.font = `${index === selected ? 750 : 600} ${fontSize}px system-ui, sans-serif`;
      context.fillStyle = color(index === selected ? "accent" : "ink");
      context.fillText(day, width / 2 + Math.cos(angle) * labelOrbit, height / 2 + Math.sin(angle) * labelOrbit);
    }
  });
  if (start !== null) drawDialPhaseNames(context, tones, width / 2, height / 2, phaseRadius, outer, color);
}

// Relative placement illustrates the order of the phases. Heights are decorative.
function drawPhases(context, width, height, color) {
  const base = height - 2;
  context.lineWidth = 1;
  context.strokeStyle = color("grid");
  for (let i = 0; i < 7; i++) {
    const x = width * (i + .5) / 7;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, base);
    context.stroke();
  }
  const bands = [
    { tone: "recorded", center: .12, spread: .15, peak: .55 },
    { tone: "follicular", center: .36, spread: .17, peak: .74 },
    { tone: "ovulation", center: .56, spread: .079, peak: .98 },
    { tone: "luteal", center: .81, spread: .19, peak: .72 },
  ];
  for (const { tone, center, spread, peak } of bands) {
    const fill = context.createLinearGradient(0, base * (1 - peak), 0, height);
    fill.addColorStop(0, color(tone, "df"));
    fill.addColorStop(.62, color(tone, "82"));
    fill.addColorStop(1, color(tone, "17"));
    context.beginPath();
    context.moveTo(0, base);
    for (let x = 0; x <= width + 2; x += 2) {
      const distance = (x / width - center) / spread;
      context.lineTo(x, base * (1 - peak * Math.exp(-distance * distance / 2)));
    }
    context.lineTo(width, base);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    const outline = color("luteal-outline");
    if (tone === "luteal" && outline) {
      context.strokeStyle = outline;
      context.stroke();
    }
  }
}

const wheelCenter = 330;
const wheelRadius = 316;
const datesBand = 32;
const phaseBand = 36;
const legendStart = -Math.PI / 2;
const legendSpan = Math.PI * 0.36;
const datesStart = legendStart + legendSpan;
const swatchOffset = .085;

export function phaseLegendLayout(row) {
  const radius = wheelRadius - datesBand - (row + .5) * phaseBand;
  const angle = legendStart + legendSpan / 2;
  const x = wheelCenter + radius * Math.cos(angle);
  const y = wheelCenter + radius * Math.sin(angle);
  const path = `M ${wheelCenter} ${wheelCenter - radius} A ${radius} ${radius} 0 0 1 ${wheelCenter + radius * Math.cos(datesStart)} ${wheelCenter + radius * Math.sin(datesStart)}`;
  return { path, textStart: radius * swatchOffset + 14, x: x / 6.6, y: y / 6.6, width: radius * legendSpan * .86 / 6.6, rotation: legendSpan * 90 / Math.PI };
}

function drawMonthPhaseWheel(context, width, height, canvas, color) {
  const days = Number(canvas.dataset.days);
  const marks = canvas.dataset.marks.split(";").map((row) => row.split("").map(Number));

  context.scale(width / 660, height / 660);
  const cx = wheelCenter, cy = wheelCenter;
  const step = (turn - legendSpan) / days;
  const colors = ["recorded","follicular","fertility","ovulation","luteal"];
  function sector(outer, inner, start, end) {
    context.beginPath();
    context.arc(cx, cy, outer, start, end);
    context.arc(cx, cy, inner, end, start, true);
    context.closePath();
  }
  const grid = color("planner-grid");
  const ink = color("ink");
  const paper = color("planner-cell");
  const heading = color("planner-heading");
  const todayIndex = Number(canvas.dataset.today);
  const selectedIndex = Number(canvas.dataset.selected);
  context.lineWidth = 1.15;
  context.strokeStyle = grid;
  context.textAlign = "center"; context.textBaseline = "middle";
  for (let row = -1; row < 5; row++) {
    const outer = row < 0 ? wheelRadius : wheelRadius - datesBand - row * phaseBand;
    const thickness = row < 0 ? datesBand : phaseBand;
    sector(outer, outer - thickness, legendStart, datesStart);
    context.fillStyle = row < 0 ? heading : paper;
    context.fill();
    context.stroke();
    if (row >= 0) {
      const swatchRadius = outer - thickness / 2;
      const swatchAngle = legendStart + swatchOffset;
      context.fillStyle = color(colors[row]);
      context.beginPath();
      context.arc(cx + swatchRadius * Math.cos(swatchAngle), cy + swatchRadius * Math.sin(swatchAngle), 5, 0, turn);
      context.fill();
      if (colors[row] === "luteal" && color("luteal-outline")) {
        context.save();
        context.strokeStyle = color("luteal-outline");
        context.stroke();
        context.restore();
      }
    }
    for(let day=0;day<days;day++) {

      const a = datesStart + day*step, mid = a+step/2;
      const r = outer-thickness/2;
      sector(outer, outer - thickness, a, a + step);
      const active = row >= 0 && marks[row][day];
      const currentDay = row < 0 && day === todayIndex;
      const selectedDay = row < 0 && day === selectedIndex;
      context.fillStyle = row < 0 ? (selectedDay ? color("accent") : currentDay ? ink : heading) : (active ? color(colors[row]) : paper);
      context.fill();
      context.strokeStyle = active && colors[row] === "luteal" && color("luteal-outline") ? color("luteal-outline") : grid;
      context.stroke();
      context.strokeStyle = grid;
      if (row < 0) {
        context.fillStyle = currentDay || selectedDay ? color("background") : ink;
        context.font = `${currentDay || selectedDay ? 750 : 580} 20px system-ui, sans-serif`;
        context.fillText(String(day + 1), cx + r * Math.cos(mid), cy + r * Math.sin(mid));
      }
    }
  }
  if (Number.isInteger(todayIndex) && todayIndex >= 0 && todayIndex < days) {
    const startAngle = datesStart + todayIndex * step;
    const innerRadius = wheelRadius - datesBand - colors.length * phaseBand;
    sector(wheelRadius, innerRadius, startAngle, startAngle + step);
    context.lineJoin = "round";
    context.strokeStyle = ink;
    context.lineWidth = Math.max(2.6, 1.8 * 660 / width);
    context.stroke();
  }
  if (Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < days && selectedIndex !== todayIndex) {
    const startAngle = datesStart + selectedIndex * step;
    const innerRadius = wheelRadius - datesBand - colors.length * phaseBand;
    sector(wheelRadius, innerRadius, startAngle, startAngle + step);
    context.lineJoin = "round";
    context.strokeStyle = ink;
    context.lineWidth = Math.max(2.6, 1.8 * 660 / width);
    context.stroke();
  }
}

function draw(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(ratio, ratio);
  const style = getComputedStyle(canvas);
  const color = (name, alpha = "") => style.getPropertyValue(`--today-${name}`).trim() + alpha;
  if (canvas.dataset.todayChart === "dial") {
    const start = canvas.dataset.start ? Number(canvas.dataset.start) : null;
    const dial = canvas.parentElement.querySelector(".wheel-dial").getBoundingClientRect();
    context.translate(0, dial.top - canvas.getBoundingClientRect().top);
    drawDial(context, dial.width, dial.height, canvas.dataset.tones.split(","), Number(canvas.dataset.selected), start, color);
  } else if (canvas.dataset.todayChart === "month-phase-wheel") {
    drawMonthPhaseWheel(context, width, height, canvas, color);
  } else {
    drawPhases(context, width, height, color);
  }
}

const resize = new ResizeObserver((entries) => {
  for (const { target } of entries) draw(target);
});

export function mountTodayCharts(page) {
  resize.disconnect();
  for (const canvas of page.querySelectorAll("[data-today-chart]")) {
    draw(canvas);
    resize.observe(canvas);
  }
}
