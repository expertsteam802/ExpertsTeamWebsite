import assert from "node:assert/strict";
import test from "node:test";
import { isInternalRuntimeProjectPath } from "./agent-project-paths";

test("DevStudio-generated Codespaces bootstrap files never enter the project file store", () => {
  assert.equal(isInternalRuntimeProjectPath(".devcontainer/codespaces-12345678-ab12cd/devcontainer.json"), true);
  assert.equal(isInternalRuntimeProjectPath(".devcontainer/codespaces-12345678-ab12cd/start-kilo.sh"), true);
  assert.equal(isInternalRuntimeProjectPath(".devcontainer/codespaces-12345678-ab12cd/nested/config.json"), true);
});

test("normal user devcontainer configuration remains part of the project", () => {
  assert.equal(isInternalRuntimeProjectPath(".devcontainer/devcontainer.json"), false);
  assert.equal(isInternalRuntimeProjectPath(".devcontainer/features/node/devcontainer-feature.json"), false);
});
