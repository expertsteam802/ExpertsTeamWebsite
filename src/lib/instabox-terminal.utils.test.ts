import assert from "node:assert/strict";
import test from "node:test";
import { isInstaBoxMachineNotFoundError } from "./instabox-terminal.utils";

test("recognizes InstaBox machine_not_found provider errors", () => {
  assert.equal(
    isInstaBoxMachineNotFoundError(new Error("InstaBox API 404 [machine_not_found]: machine not found")),
    true,
  );
});

test("recognizes the machine_not_found code even when the provider message is generic", () => {
  assert.equal(isInstaBoxMachineNotFoundError("InstaBox API 404 [machine_not_found]: No machine with that id"), true);
});

test("recognizes InstaBox's documented generic not_found code for machine lookups", () => {
  assert.equal(isInstaBoxMachineNotFoundError("InstaBox API 404 [not_found]: No machine with that id"), true);
});

test("recognizes plain machine-not-found responses", () => {
  assert.equal(isInstaBoxMachineNotFoundError("InstaBox API 404: machine not found"), true);
});

test("does not treat unrelated provider 404 errors as a deleted machine", () => {
  assert.equal(isInstaBoxMachineNotFoundError("InstaBox API 404 [route_not_found]: endpoint not found"), false);
  assert.equal(isInstaBoxMachineNotFoundError("InstaBox API 403: permission denied"), false);
});
