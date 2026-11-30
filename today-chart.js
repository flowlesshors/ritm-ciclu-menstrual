const turn = Math.PI * 2;

// Each moon marks one selectable day. Its fill follows progression through the dial.
function drawDial(context, width, height, tones, selected, color) {
  const orbit = Math.min(width, height) / 2 - 16;
  const step = turn / tones.length;
  const size = Math.min(9.5, orbit * Math.sin(step / 2) * .7);
  const palette = ["#c18294", "#f1aebc", "#f1d5e1", "#d7bcff", "#bce3cc", "#f3eab6", "#dddcc9"];
  tones.forEach((tone, index) => {
    const progress = (index + .5) / tones.length;
    const angle = progress * turn - Math.PI / 2;
    const x = width / 2 + Math.cos(angle) * orbit;
    const y = height / 2 + Math.sin(angle) * orbit;
    const terminator = Math.cos(progress * turn) * .94;
    context.save();
    context.translate(x, y);
    context.rotate(angle + Math.PI / 2);
    context.fillStyle = tone === "quiet"
      ? palette[Math.min(palette.length - 1, Math.floor(progress * palette.length))]
      : color(tone);
    context.beginPath();
    context.arc(0, 0, size, -Math.PI / 2, Math.PI / 2);
    context.ellipse(0, 0, Math.max(.02, Math.abs(terminator) * size), size, 0,
      Math.PI / 2, -Math.PI / 2, terminator >= 0);
    context.fill();
    if (index === selected) {
      context.beginPath();
      context.arc(0, 0, size + 3.5, 0, turn);
      context.strokeStyle = color("ink");
      context.lineWidth = 1.5;
      context.stroke();
    }
    context.restore();
  });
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
    { tone: "phase", center: .36, spread: .17, peak: .74 },
    { tone: "fertility", center: .56, spread: .079, peak: .98 },
    { tone: "gold", center: .81, spread: .19, peak: .72 },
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
    drawDial(context, width, height, canvas.dataset.tones.split(","), Number(canvas.dataset.selected), color);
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
