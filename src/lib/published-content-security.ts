export function publishedContentSecurityPolicy(extension: string, mimeType: string | null | undefined): string | null {
  const normalizedExtension = extension.toLowerCase();
  if (["html", "htm"].includes(normalizedExtension) || mimeType?.split(";")[0]?.trim() === "text/html" || mimeType === "application/xhtml+xml") {
    return "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *";
  }
  if (normalizedExtension === "svg" || mimeType === "image/svg+xml") {
    return "sandbox; frame-ancestors *";
  }
  return null;
}
