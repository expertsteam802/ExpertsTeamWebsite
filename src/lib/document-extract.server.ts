import { inflateRawSync, inflateSync } from "node:zlib";

type ZipEntry = { name: string; data: Buffer };

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function xmlText(xml: string): string {
  return decodeXml(xml.replace(/<\/(?:w:p|a:p|row|si|c|p)>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n[ \t]+/g, "\n"))
    .replace(/\n{3,}/g, "\n\n").trim();
}

function unzip(buffer: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const min = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This Office document is not a valid ZIP container.");
  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  for (let index = 0; index < count && cursor + 46 <= buffer.length; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    cursor += 46 + nameLength + extraLength + commentLength;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const dataStart = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    try {
      const data = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
      if (data) entries.push({ name, data });
    } catch { /* Skip a corrupt member and continue. */ }
  }
  return entries;
}

function extractOfficeDocument(kind: "docx" | "pptx" | "xlsx", buffer: Buffer): string {
  const entries = unzip(buffer);
  const read = (name: string) => entries.find((entry) => entry.name === name)?.data.toString("utf8") ?? "";
  if (kind === "docx") {
    const body = read("word/document.xml");
    if (!body) throw new Error("No readable document body was found in this DOCX file.");
    return [...body.matchAll(/<w:p\b[\s\S]*?<\/w:p>/gi)].map((match) => xmlText(match[0])).filter(Boolean).join("\n");
  }
  if (kind === "pptx") {
    const slides = entries.filter((entry) => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name))
      .sort((a, b) => Number(a.name.match(/slide(\d+)/i)?.[1] ?? 0) - Number(b.name.match(/slide(\d+)/i)?.[1] ?? 0));
    return slides.map((slide, index) => "Slide " + (index + 1) + "\n" + xmlText(slide.data.toString("utf8"))).join("\n\n");
  }
  const sharedXml = read("xl/sharedStrings.xml");
  const shared = [...sharedXml.matchAll(/<si\b[\s\S]*?<\/si>/gi)].map((match) => xmlText(match[0]));
  const sheets = entries.filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name));
  if (!sheets.length) throw new Error("No readable worksheets were found in this XLSX file.");
  return sheets.map((sheet, index) => {
    const xml = sheet.data.toString("utf8");
    const rows = [...xml.matchAll(/<row\b[\s\S]*?<\/row>/gi)].map((row) => {
      const cells = [...row[0].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)].map((cell) => {
        const value = cell[2]?.match(/<v>([\s\S]*?)<\/v>/i)?.[1] ?? "";
        const inline = cell[2]?.match(/<is>([\s\S]*?)<\/is>/i)?.[1];
        const decoded = /t="s"/i.test(cell[1] ?? "") ? shared[Number(value)] ?? value : inline ? xmlText(inline) : decodeXml(value);
        return (cell[1]?.match(/\br="([^"]+)"/i)?.[1] ?? "") + ": " + decoded;
      });
      return cells.join(" | ");
    });
    return "Sheet " + (index + 1) + "\n" + rows.join("\n");
  }).join("\n\n");
}

function pdfLiteral(value: string): string {
  return value.replace(/\\([\\()])/g, "$1").replace(/\\n/g, "\n").replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t").replace(/\\[0-7]{1,3}/g, (octal) => String.fromCharCode(parseInt(octal.slice(1), 8)))
    .replace(/\\\r?\n/g, "");
}

function extractPdfText(buffer: Buffer): string {
  const source = buffer.toString("latin1");
  const streams: string[] = [];
  const streamPattern = /<<(.*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(source)) !== null) {
    const dictionary = match[1] ?? "";
    const raw = Buffer.from(match[2] ?? "", "latin1");
    let decoded = raw;
    if (/\/FlateDecode\b/.test(dictionary)) {
      try { decoded = inflateSync(raw); } catch { continue; }
    } else if (/\/(?:LZWDecode|DCTDecode|JPXDecode|CCITTFaxDecode)\b/.test(dictionary)) continue;
    streams.push(decoded.toString("latin1"));
  }
  const content = streams.length ? streams.join("\n") : source;
  const pieces: string[] = [];
  const textPattern = /\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:\\.|[^\]])*)\]\s*TJ|<([0-9a-f]{4,})>\s*Tj/gi;
  while ((match = textPattern.exec(content)) !== null) {
    if (match[1] !== undefined) pieces.push(pdfLiteral(match[1]));
    else if (match[2] !== undefined) {
      for (const item of match[2].matchAll(/\(((?:\\.|[^\\)])*)\)|<([0-9a-f]{4,})>/gi)) {
        if (item[1] !== undefined) pieces.push(pdfLiteral(item[1]));
        else if (item[2]) {
          let decoded = "";
          for (let i = 0; i + 3 < item[2].length; i += 4) decoded += String.fromCharCode(parseInt(item[2].slice(i, i + 4), 16));
          pieces.push(decoded);
        }
      }
    } else if (match[3]) {
      let decoded = "";
      for (let i = 0; i + 1 < match[3].length; i += 2) decoded += String.fromCharCode(parseInt(match[3].slice(i, i + 2), 16));
      pieces.push(decoded);
    }
  }
  const text = Array.from(pieces.join(" ")).filter((character) => {
    const code = character.charCodeAt(0);
    return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || (code >= 160 && code <= 255);
  }).join("").replace(/[ ]{2,}/g, " ").trim();
  if (!text) throw new Error("No selectable text was found in this PDF. Scanned PDFs need OCR before they can be read.");
  return text;
}

export function extractUploadedDocument(name: string, mimeType: string, base64: string): string {
  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length || buffer.length > 3_000_000) throw new Error("Document must be smaller than 3 MB.");
  const extension = name.toLowerCase().split(".").pop() ?? "";
  if (extension === "pdf" || mimeType === "application/pdf") return extractPdfText(buffer);
  if (extension === "docx" || mimeType.includes("wordprocessingml")) return extractOfficeDocument("docx", buffer);
  if (extension === "pptx" || mimeType.includes("presentationml")) return extractOfficeDocument("pptx", buffer);
  if (extension === "xlsx" || mimeType.includes("spreadsheetml")) return extractOfficeDocument("xlsx", buffer);
  throw new Error("Supported document formats are PDF, DOCX, PPTX and XLSX.");
}
