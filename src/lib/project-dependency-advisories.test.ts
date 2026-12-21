import assert from "node:assert/strict";
import test from "node:test";
import { mapOsvAdvisories, parseNpmLockfile } from "./project-dependency-advisories";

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
