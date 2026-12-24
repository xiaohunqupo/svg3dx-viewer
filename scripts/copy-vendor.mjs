/**
 * tsc emits dist/*.js from src/*.ts and leaves plain JS (ViewHelper) behind.
 * createViewer.js imports ./vendor/ViewHelper.js, so copy those files into dist.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src", "vendor");
const destDir = path.join(root, "dist", "vendor");

if (!fs.existsSync(srcDir)) {
  console.error(`vendor dir missing: ${srcDir}`);
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
for (const name of fs.readdirSync(srcDir)) {
  const from = path.join(srcDir, name);
  const to = path.join(destDir, name);
  if (fs.statSync(from).isDirectory()) {
    fs.cpSync(from, to, { recursive: true });
    continue;
  }
  if (!name.endsWith(".js") && !name.endsWith(".d.ts")) continue;
  fs.copyFileSync(from, to);
}

const fontSrc = path.join(root, "src", "assets", "fonts");
const fontDest = path.join(root, "dist", "assets", "fonts");
if (fs.existsSync(fontSrc)) {
  fs.mkdirSync(fontDest, { recursive: true });
  fs.cpSync(fontSrc, fontDest, { recursive: true });
}
