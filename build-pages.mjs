import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const output = join("dist", "pages");
const files = [
  "app.js",
  "app-storage.js",
  "calendar-date.js",
  "cycle.js",
  "index.html",
  "journal.js",
  "style.css",
  "today-chart.js",
  "together.js",
  "worker.js",
  "icon-192.png",
  "icon-512.png",
  "manifest.webmanifest",
  ...["today", "calendar", "add", "journal", "history", "bell", "prev", "next"].map((name) => `icons/${name}.png`),
];

await rm(output, { recursive: true, force: true });

async function writeAsset(path, content) {
  const destination = join(output, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, content);
}

for (const path of files) {
  let content = await readFile(path);
  if (path === "index.html") {
    content = content.toString("utf8")
      .replaceAll('="/', '="./')
      .replace("<title>", '<meta name="ritm-static" content="true">\n    <title>');
  } else if (path === "style.css") {
    content = content.toString("utf8").replaceAll('url("/icons/', 'url("./icons/');
  } else if (path === "together.js") {
    content = content.toString("utf8")
      .replace('navigator.serviceWorker.register("/worker.js")', 'navigator.serviceWorker.register("./worker.js")')
      .replace('fetch(`/api/together${path}`, {', 'fetch(new URL(`./api/together${path}`, location.href), {')
      .replace('new URL(`/#impreuna/invita/${invite}`, location.origin)', 'new URL(`./#impreuna/invita/${invite}`, location.href)');
  } else if (path === "worker.js") {
    content = content.toString("utf8")
      .replace('icon: "/icon-192.png"', 'icon: "./icon-192.png"')
      .replace('app.navigate("/#impreuna")', 'app.navigate(new URL("./#impreuna", self.location.href))')
      .replace('self.clients.openWindow("/#impreuna")', 'self.clients.openWindow(new URL("./#impreuna", self.location.href))');
  } else if (path === "manifest.webmanifest") {
    const manifest = JSON.parse(content.toString("utf8"));
    manifest.id = "./";
    manifest.scope = "./";
    manifest.start_url = "./";
    manifest.icons = manifest.icons.map((icon) => ({ ...icon, src: `.${icon.src}` }));
    content = `${JSON.stringify(manifest, null, 2)}\n`;
  }
  await writeAsset(path, content);
}

await writeAsset(".nojekyll", "");
process.stdout.write(`GitHub Pages site built in ${output}\n`);
