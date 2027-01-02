/** A small Markdown reader for chat answers. Returns data; the page decides how to draw it. */
export type ListItem = { text: string; checked?: boolean; children: Block[] };
export type Block =
  | { type: "code"; language: string; code: string; closed: boolean }
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; blocks: Block[] }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "table"; header: string[]; align: ("left" | "center" | "right")[]; rows: string[][] }
  | { type: "rule" };

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (line: string) => line.replace(/\t/g, "    ").match(/^ */)?.[0].length ?? 0;

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

export function parseMarkdown(source: string): Block[] {
  return parseLines(source.replace(/\r\n?/g, "\n").split("\n"), 0);
}

function parseLines(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const endParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.trim()) {
      endParagraph();
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      endParagraph();
      const indent = fence[1]?.length ?? 0;
      const mark = fence[2] ?? "```";
      const close = new RegExp("^\\s*" + mark[0] + "{" + mark.length + ",}\\s*$");
      const code: string[] = [];
      let closed = false;
      for (index += 1; index < lines.length; index += 1) {
        const next = lines[index] ?? "";
        if (close.test(next)) {
          closed = true;
          break;
        }
        code.push(next.slice(0, indent).trim() ? next : next.slice(indent));
      }
      blocks.push({
        type: "code",
        language: (fence[3] ?? "").toLowerCase(),
        code: code.join("\n"),
        closed,
      });
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      endParagraph();
      blocks.push({ type: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      continue;
    }
    if (RULE.test(line)) {
      endParagraph();
      blocks.push({ type: "rule" });
      continue;
    }

    if (
      line.includes("|") &&
      TABLE_RULE.test(lines[index + 1] ?? "") &&
      (lines[index + 1] ?? "").includes("-") &&
      tableCells(line).length === tableCells(lines[index + 1] ?? "").length
    ) {
      endParagraph();
      const align = tableCells(lines[index + 1] ?? "").map((cell) =>
        cell.endsWith(":")
          ? cell.startsWith(":")
            ? ("center" as const)
            : ("right" as const)
          : ("left" as const),
      );
      const rows: string[][] = [];
      index += 2;
      while (
        index < lines.length &&
        (lines[index] ?? "").includes("|") &&
        (lines[index] ?? "").trim()
      ) {
        rows.push(tableCells(lines[index] ?? ""));
        index += 1;
      }
      index -= 1;
      blocks.push({ type: "table", header: tableCells(line), align, rows });
      continue;
    }

    if (/^\s{0,3}>/.test(line)) {
      endParagraph();
      const quoted: string[] = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index] ?? "")) {
        quoted.push((lines[index] ?? "").replace(/^\s{0,3}>\s?/, ""));
        index += 1;
      }
      index -= 1;
      blocks.push({
        type: "quote",
        blocks:
          depth < 4
            ? parseLines(quoted, depth + 1)
            : [{ type: "paragraph", text: quoted.join("\n") }],
      });
      continue;
    }

    const first = line.match(ITEM);
    if (first) {
      endParagraph();
      const base = indentOf(line);
      const ordered = /\d/.test(first[2] ?? "");
      const items: ListItem[] = [];
      let body: string[] = [];
      let text = "";
      const endItem = () => {
        const task = text.match(/^\[([ xX])\]\s+(.*)$/);
        items.push({
          text: task ? (task[2] ?? "") : text,
          ...(task ? { checked: task[1] !== " " } : {}),
          children:
            body.some((item) => item.trim()) && depth < 6 ? parseLines(body, depth + 1) : [],
        });
        body = [];
      };
      let open = false;
      for (; index < lines.length; index += 1) {
        const next = lines[index] ?? "";
        if (!next.trim()) {
          // A blank line ends the list unless its content continues below.
          const after = lines.slice(index + 1).find((item) => item.trim());
          const item = after?.match(ITEM);
          const continues =
            after !== undefined &&
            (indentOf(after) > base ||
              (item && indentOf(after) === base && /\d/.test(item[2] ?? "") === ordered));
          if (!continues) break;
          body.push("");
          continue;
        }
        const item = next.match(ITEM);
        if (item && indentOf(next) <= base) {
          if (/\d/.test(item[2] ?? "") !== ordered || indentOf(next) < base) break;
          if (open) endItem();
          open = true;
          text = item[3] ?? "";
          continue;
        }
        if (indentOf(next) <= base) {
          if (body.length || FENCE.test(next) || /^\s*(?:#{1,6}\s|>|\|)/.test(next)) break;
          text += "\n" + next.trim();
          continue;
        }
        body.push(
          next.replace(/\t/g, "    ").slice(Math.min(indentOf(next), base + (ordered ? 3 : 2))),
        );
      }
      endItem();
      index -= 1;
      blocks.push({
        type: "list",
        ordered,
        start: ordered ? Number.parseInt(first[2] ?? "1", 10) : 1,
        items,
      });
      continue;
    }
    paragraph.push(line.trim());
  }
  endParagraph();
  return blocks;
}

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong" | "em" | "strike"; children: Inline[] }
  | { type: "link"; url: string; children: Inline[] };

const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\[([^\]\n]+)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*|\/[^\s()]*)(?:\s+"[^"]*")?\)|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__(?!\w)|~~(?=\S)([\s\S]*?\S)~~|(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])|(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])|(https?:\/\/[^\s<>()[\]]+(?:\([^\s<>()]*\)[^\s<>()[\]]*)*)/g;

export function parseInline(source: string, depth = 0): Inline[] {
  const nodes: Inline[] = [];
  const pattern = new RegExp(INLINE.source, "g");
  let cursor = 0;
  let match: RegExpExecArray | null;
  const nested = (text: string): Inline[] =>
    depth < 4 ? parseInline(text, depth + 1) : [{ type: "text", text }];
  while ((match = pattern.exec(source))) {
    const start = match.index;
    if (source[start - 1] === "\\") {
      pattern.lastIndex = start + 1;
      continue;
    }
    let end = pattern.lastIndex;
    let node: Inline;
    if (match[2] !== undefined) node = { type: "code", text: match[2].trim() || match[2] };
    else if (match[3] !== undefined)
      node = { type: "link", url: match[4] ?? "", children: nested(match[3]) };
    else if (match[5] !== undefined || match[6] !== undefined)
      node = { type: "strong", children: nested(match[5] ?? match[6] ?? "") };
    else if (match[7] !== undefined) node = { type: "strike", children: nested(match[7]) };
    else if (match[8] !== undefined || match[9] !== undefined)
      node = { type: "em", children: nested(match[8] ?? match[9] ?? "") };
    else {
      const url = (match[10] ?? "").replace(/[.,;:!?'"*]+$/, "");
      end = start + url.length;
      pattern.lastIndex = end;
      node = {
        type: "link",
        url,
        children: [{ type: "text", text: url.replace(/^https?:\/\/(?:www\.)?/, "") }],
      };
    }
    if (start > cursor) nodes.push({ type: "text", text: source.slice(cursor, start) });
    nodes.push(node);
    cursor = end;
  }
  if (cursor < source.length) nodes.push({ type: "text", text: source.slice(cursor) });
  return nodes.map((node) =>
    node.type === "text"
      ? { type: "text", text: node.text.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, "$1") }
      : node,
  );
}

export function collectLinks(content: string): { title: string; url: string }[] {
  const links: { title: string; url: string }[] = [];
  const seen = new Set<string>();
  const pattern = /\[([^\]\n]{1,100})\]\((https?:\/\/[^\s)]+)\)/g;
  let match: RegExpExecArray | null;
  const prose = content.replace(/```[\s\S]*?(?:```|$)/g, "");
  while ((match = pattern.exec(prose)) && links.length < 8) {
    const title = match[1]?.trim() ?? "";
    const url = match[2] ?? "";
    if (!title || seen.has(url)) continue;
    seen.add(url);
    links.push({ title, url });
  }
  return links;
}
