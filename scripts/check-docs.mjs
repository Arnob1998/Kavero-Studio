import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
const files = ["README.md", "GLOSSARY.md", ...globSync(["documentation/**/*.md", "src/modules/**/*.md"])];
const headings = new Map();

function hasHeading(file, anchor) {
  if (!headings.has(file)) {
    const titles = readFileSync(file, "utf8").matchAll(/^#{1,6}\s+(.+)$/gm);
    headings.set(file, new Set(Array.from(titles, ([, title]) =>
      title.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, "").replaceAll(" ", "-"))));
  }
  return headings.get(file).has(anchor);
}

for (const file of files) {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  let fenced = false;
  for (const [index, line] of lines.entries()) {
    const fail = message => {
      console.error(file + ":" + (index + 1) + " " + message);
      process.exitCode = 1;
    };
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) {
      for (const [, href] of line.matchAll(/\]\(([^\s)]+)\)/g)) {
        if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) continue;
        const [path, anchor] = href.split("#");
        const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
        if (!existsSync(target)) fail("Missing link target " + href);
        else if (anchor && target.endsWith(".md") && !hasHeading(target, decodeURIComponent(anchor))) {
          fail("Missing heading " + href);
        }
      }
    }
    // Inspect examples without executing setup, migration or paid commands.
    const examples = fenced ? [line] : Array.from(line.matchAll(/`([^`]+)`/g), match => match[1]);
    for (const example of examples) {
      const pnpm = example.match(/^\s*pnpm(?:\.cmd)?\s+(run\s+)?([\w:.-]+)/);
      if (pnpm && (pnpm[1] || !["install", "exec"].includes(pnpm[2])) && !Object.hasOwn(scripts, pnpm[2])) {
        fail("Unknown package script " + pnpm[2]);
      }
      const executable = example.match(/^\s*pnpm(?:\.cmd)?\s+exec\s+([\w.-]+)/);
      if (executable && !existsSync("node_modules/.bin/" + executable[1])) {
        fail("Missing local executable " + executable[1]);
      }
      const node = example.match(/\bnode\s+((?:\.\/)?scripts\/[^\s]+)/);
      if (node && !existsSync(node[1])) fail("Missing Node script " + node[1]);
    }
  }
}
if (!process.exitCode) console.log("Checked local links and script references in " + files.length + " Markdown files.");
