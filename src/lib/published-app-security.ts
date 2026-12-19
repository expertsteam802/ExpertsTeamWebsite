/**
 * Published project documents are customer-controlled HTML/JavaScript.
 *
 * Keep them in an opaque browser origin even when their file URL is opened
 * directly instead of through the sandboxed /apps/:slug viewer.
 */
export const UNTRUSTED_PUBLIC_DOCUMENT_CSP =
  "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *";
