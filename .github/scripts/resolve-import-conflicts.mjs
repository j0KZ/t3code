// Upstream and the fork often add imports on the same line. Each side's additions and removals
// are independent, so those conflicts resolve as a three-way set merge. Anything else is left
// conflicted for a person. The type check and tests still decide whether the result ships.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CONFLICT =
  /^<<<<<<< [^\n]*\n([\s\S]*?)^\|\|\|\|\|\|\|[^\n]*\n([\s\S]*?)^=======\n([\s\S]*?)^>>>>>>> [^\n]*\n/gm;
const STATEMENT =
  /import (type )?(?:\{([^{}]*)\}|(\* as [\w$]+|[\w$]+)) from ("[^"\n]+");\n/y;
const SPECIFIER = /^(?:type )?[\w$]+(?: as [\w$]+)?$/;
const PRINT_WIDTH = 100;

function specifiers(text) {
  const items = text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.every((item) => SPECIFIER.test(item)) ? items : null;
}

// Keeps what both sides have plus what either added, and drops what either removed.
function mergeItems(ours, base, theirs) {
  return [
    ...ours.filter((item) => theirs.includes(item) || !base.includes(item)),
    ...theirs.filter((item) => !ours.includes(item) && !base.includes(item)),
  ];
}

const localName = (item) => item.replace(/^type /, "").split(" as ").at(-1).trim();
const hasDuplicates = (names) => new Set(names).size !== names.length;

function parseStatements(text) {
  const statements = new Map();
  STATEMENT.lastIndex = 0;
  for (let end = 0; end < text.length; end = STATEMENT.lastIndex) {
    const match = STATEMENT.exec(text);
    if (!match) return null;
    const [, type = "", named, binding, source] = match;
    const items = named === undefined ? [binding] : specifiers(named);
    const key = `${type}|${named === undefined ? binding : "{}"}|${source}`;
    if (!items || statements.has(key)) return null;
    statements.set(key, { type, named: named !== undefined, items, source });
  }
  return statements;
}

function printStatement({ type, named, items, source }) {
  if (!named) return `import ${type}${items[0]} from ${source};\n`;
  const line = `import ${type}{ ${items.join(", ")} } from ${source};`;
  if (line.length <= PRINT_WIDTH) return `${line}\n`;
  return `import ${type}{\n${items.map((item) => `  ${item},\n`).join("")}} from ${source};\n`;
}

function mergeStatements(sides) {
  const [ours, base, theirs] = sides.map(parseStatements);
  if (!ours || !base || !theirs) return null;
  const merged = [];
  for (const key of new Set([...ours.keys(), ...theirs.keys()])) {
    const items = mergeItems(
      ...[ours, base, theirs].map((side) => side.get(key)?.items ?? []),
    );
    if (items.length > 0) merged.push({ ...(ours.get(key) ?? theirs.get(key)), items });
  }
  if (hasDuplicates(merged.flatMap(({ items }) => items.map(localName)))) return null;
  return merged.map(printStatement).join("");
}

// The conflict can also sit inside the braces of one multi-line import.
function mergeSpecifierLines(sides, before) {
  if (!/(?:^|\n)import (?:type )?\{\n(?:  [^\n{}]+,\n)*$/.test(before)) return null;
  if (!sides.every((side) => /^(?:  [^\n{}]+,\n)*$/.test(side))) return null;
  const [ours, base, theirs] = sides.map(specifiers);
  if (!ours || !base || !theirs) return null;
  const merged = mergeItems(ours, base, theirs);
  if (hasDuplicates(merged.map(localName))) return null;
  return merged.map((item) => `  ${item},\n`).join("");
}

/** Takes a file with diff3 markers. Returns null unless every conflict is import-only. */
export function resolveImportConflicts(text) {
  let resolved = true;
  const result = text.replace(CONFLICT, (_, ours, base, theirs, offset) => {
    const sides = [ours, base, theirs];
    const merged = mergeStatements(sides) ?? mergeSpecifierLines(sides, text.slice(0, offset));
    if (merged === null) resolved = false;
    return merged ?? "";
  });
  return resolved && !/^(?:<{7}|\|{7}|>{7})/m.test(result) ? result : null;
}

function main() {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const stages = new Map();
  for (const entry of git("ls-files", "-u", "-z").split("\0").filter(Boolean)) {
    const [info, file] = entry.split("\t");
    stages.set(file, (stages.get(file) ?? "") + info.split(" ")[2]);
  }
  for (const [file, present] of stages) {
    // A file that one side deleted or both added has no three-way content to merge.
    if (present !== "123" || !/\.[cm]?tsx?$/.test(file)) continue;
    git("checkout", "--conflict=diff3", "--", file);
    const resolved = resolveImportConflicts(readFileSync(file, "utf8"));
    if (resolved === null) continue;
    writeFileSync(file, resolved);
    git("add", "--", file);
    console.log(file);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
