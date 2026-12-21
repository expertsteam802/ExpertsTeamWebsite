import assert from "node:assert/strict";
import test from "node:test";
import { mapOsvAdvisories, parseNpmLockfile, parsePnpmLockfile, parseYarnLockfile, parseBunLockfile, parseProjectDependencyLockfile } from "./project-dependency-advisories";

test("reads scoped, nested and duplicate npm lockfile packages", () => {
  const lock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "demo", version: "1.0.0" },
      "node_modules/react": { version: "19.0.0" },
      "node_modules/@scope/pkg": { version: "2.3.4" },
      "node_modules/app/node_modules/react": { version: "19.0.0" },
      "node_modules/no-version": {},
    },
  });
  assert.deepEqual(parseNpmLockfile(lock), [
    { name: "@scope/pkg", version: "2.3.4" },
    { name: "react", version: "19.0.0" },
  ]);
});

test("maps OSV vulnerabilities to package versions and fixed releases", () => {
  const packages = [{ name: "example", version: "1.2.0" }];
  const findings = mapOsvAdvisories(packages, {
    results: [{
      vulns: [{
        id: "GHSA-test-1234",
        summary: "Example vulnerability",
        database_specific: { severity: "HIGH" },
        affected: [{ ranges: [{ events: [{ introduced: "0" }, { fixed: "1.2.3" }] }] }],
      }],
    }],
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.severity, "high");
  assert.deepEqual(findings[0]?.fixedVersions, ["1.2.3"]);
});

test("rejects unsupported or malformed npm lockfiles", () => {
  assert.throws(() => parseNpmLockfile("{"));
  assert.throws(() => parseNpmLockfile(JSON.stringify({ dependencies: {} })));
});


test("parses exact package versions from pnpm lockfile v9", () => {
  const lock = `lockfileVersion: '9.0'
packages:
  '@scope/pkg@2.3.4':
    resolution: {integrity: sha512-test}
  'react@19.0.0':
    resolution: {integrity: sha512-test}
  'lodash@4.17.21':
    resolution: {integrity: sha512-test}
`;
  assert.deepEqual(parsePnpmLockfile(lock), [
    { name: "@scope/pkg", version: "2.3.4" },
    { name: "lodash", version: "4.17.21" },
    { name: "react", version: "19.0.0" },
  ]);
});

test("parses Yarn Classic and Berry lockfile versions", () => {
  const classic = `# yarn lockfile v1

"@scope/pkg@^2.0.0", "@scope/pkg@^2.3.0":
  version "2.3.4"
  resolved "https://registry.yarnpkg.com/pkg"

react@^19.0.0:
  version "19.0.0"
`;
  assert.deepEqual(parseYarnLockfile(classic), [
    { name: "@scope/pkg", version: "2.3.4" },
    { name: "react", version: "19.0.0" },
  ]);

  const berry = `__metadata:
  version: 6

"@scope/pkg@npm:^2.0.0":
  version: 2.3.4
  resolution: "@scope/pkg@npm:2.3.4"

"react@npm:^19.0.0":
  version: 19.0.0
  resolution: "react@npm:19.0.0"
`;
  assert.deepEqual(parseYarnLockfile(berry), [
    { name: "@scope/pkg", version: "2.3.4" },
    { name: "react", version: "19.0.0" },
  ]);
});

test("parses Bun lockfile resolved package descriptors", () => {
  const lock = JSON.stringify({
    lockfileVersion: 1,
    workspaces: { "": { dependencies: { react: "^19.0.0" } } },
    packages: {
      "@scope/pkg": ["@scope/pkg@2.3.4", "", {}],
      react: ["react@19.0.0", "", {}],
      lodash: ["lodash@4.17.21", "", {}],
    },
  });
  assert.deepEqual(parseBunLockfile(lock), [
    { name: "@scope/pkg", version: "2.3.4" },
    { name: "lodash", version: "4.17.21" },
    { name: "react", version: "19.0.0" },
  ]);
});

test("selects the package manager lockfile declared by package.json", () => {
  const files = {
    "package.json": JSON.stringify({ packageManager: "pnpm@10.2.0" }),
    "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/npm-only": { version: "1.0.0" } } }),
    "pnpm-lock.yaml": `lockfileVersion: '9.0'
packages:
  'pnpm-only@2.0.0':
    resolution: {integrity: sha512-test}
`,
  };
  const result = parseProjectDependencyLockfile(files);
  assert.equal(result?.lockfileType, "pnpm");
  assert.deepEqual(result?.packages, [{ name: "pnpm-only", version: "2.0.0" }]);
});
