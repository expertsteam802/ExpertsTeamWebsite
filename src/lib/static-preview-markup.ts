/** Insert markup as early as possible without displacing the doctype (which would force quirks mode). */
export function injectIntoHead(document: string, markup: string): string {
  for (const pattern of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype\b[^>]*>/i]) {
    const match = pattern.exec(document);
    if (match) {
      const end = match.index + match[0].length;
      return document.slice(0, end) + markup + document.slice(end);
    }
  }
  return markup + document;
}
