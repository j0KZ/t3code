import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveImportConflicts } from "./resolve-import-conflicts.mjs";

const conflict = (ours, base, theirs) =>
  `<<<<<<< HEAD\n${ours}||||||| base\n${base}=======\n${theirs}>>>>>>> upstream\n`;

test("keeps both sides' additions and honours a removal", () => {
  const text = conflict(
    'import { a, b, fork } from "./x";\n',
    'import { a, b } from "./x";\n',
    'import { b, upstream } from "./x";\n',
  );
  assert.equal(resolveImportConflicts(text), 'import { b, fork, upstream } from "./x";\n');
});

test("keeps different modules added at the same place", () => {
  const text = conflict('import * as Fork from "./f.ts";\n', "", 'import { up } from "./u.ts";\n');
  assert.equal(
    resolveImportConflicts(text),
    'import * as Fork from "./f.ts";\nimport { up } from "./u.ts";\n',
  );
});

test("merges specifier lines only inside an import", () => {
  const lines = conflict("  fork,\n", "", "  upstream,\n");
  assert.equal(
    resolveImportConflicts(`import {\n  a,\n${lines}} from "./x";\n`),
    'import {\n  a,\n  fork,\n  upstream,\n} from "./x";\n',
  );
  assert.equal(resolveImportConflicts(`call({\n  a,\n${lines}});\n`), null);
});

test("leaves code, clashing names and mixed files to a person", () => {
  const imports = conflict('import { a } from "./x";\n', "", 'import { b } from "./x";\n');
  const code = conflict("const a = 1;\n", "const a = 0;\n", "const a = 2;\n");
  assert.equal(resolveImportConflicts(code), null);
  assert.equal(resolveImportConflicts(imports + code), null);
  assert.equal(
    resolveImportConflicts(
      conflict('import { a } from "./x";\n', "", 'import { a } from "./y";\n'),
    ),
    null,
  );
});
