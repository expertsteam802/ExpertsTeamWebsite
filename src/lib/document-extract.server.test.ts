import assert from "node:assert/strict";
import { test } from "node:test";

import { extractUploadedDocument } from "./document-extract.server";

test("extracts selectable text from a simple PDF content stream", () => {
  const pdf = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Length 30 >>\nstream\nBT (Hello ExpertAI) Tj ET\nendstream\nendobj\n%%EOF",
    "latin1",
  );
  const result = extractUploadedDocument("brief.pdf", "application/pdf", pdf.toString("base64"));
  assert.match(result, /Hello ExpertAI/);
});

test("reports scanned PDFs that have no selectable text", () => {
  const pdf = Buffer.from("%PDF-1.4\n%%EOF", "latin1");
  assert.throws(
    () => extractUploadedDocument("scan.pdf", "application/pdf", pdf.toString("base64")),
    /No selectable text/,
  );
});

test("rejects unsupported document formats", () => {
  assert.throws(
    () => extractUploadedDocument("archive.zip", "application/zip", Buffer.from("zip").toString("base64")),
    /Supported document formats/,
  );
});
