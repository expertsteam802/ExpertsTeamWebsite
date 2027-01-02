/** Pure text helpers for the chat page and endpoint. */

const ATTACHMENT_MARK = /\n\nAttachment ([^\n]{1,255}):\n/;

/** File text is stored after the typed message so later turns can use it; show it as files, not as a wall of text. */
export function splitAttachments(content: string): {
  text: string;
  files: { name: string; text: string }[];
} {
  const parts = content.split(new RegExp(ATTACHMENT_MARK, "g"));
  const files: { name: string; text: string }[] = [];
  for (let index = 1; index < parts.length; index += 2) {
    files.push({ name: parts[index] ?? "File", text: parts[index + 1] ?? "" });
  }
  return { text: (parts[0] ?? "").trim(), files };
}

export function joinAttachments(text: string, files: { name: string; text: string }[]): string {
  return [
    text,
    ...files.map((file) => "Attachment " + file.name.replace(/[\r\n]+/g, " ") + ":\n" + file.text),
  ].join("\n\n");
}

/** What a voice should read: no symbols, no code, no addresses. */
export function toSpeakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, " (code is shown in the chat) ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^[ \t]*\|?[ \t:|-]{3,}\|?[ \t]*$/gm, "")
    .replace(/\|/g, ", ")
    .replace(/^ {0,3}(?:#{1,6}|>)[ \t]*/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ x]\][ \t]*)?/gim, "")
    .replace(/[*_~]{1,3}/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\s+/g, " ")
    .replace(/([.!?:;,])\s*\./g, "$1")
    .trim();
}

export function chatTitle(content: string): string {
  return (
    splitAttachments(content).text.replace(/\s+/g, " ").trim().slice(0, 60) || "New conversation"
  );
}

export type DateGroup = "Today" | "Yesterday" | "Last 7 days" | "Last 30 days" | "Older";

export function dateGroup(value: string, now = new Date()): DateGroup {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = new Date(value).getTime();
  const day = 86_400_000;
  if (time >= midnight) return "Today";
  if (time >= midnight - day) return "Yesterday";
  if (time >= midnight - 7 * day) return "Last 7 days";
  if (time >= midnight - 30 * day) return "Last 30 days";
  return "Older";
}

const EXTENSIONS: Record<string, string> = {
  javascript: "js",
  typescript: "ts",
  python: "py",
  bash: "sh",
  shell: "sh",
  markdown: "md",
  react: "jsx",
  ruby: "rb",
  rust: "rs",
  kotlin: "kt",
  csharp: "cs",
  "c#": "cs",
  "c++": "cpp",
  yml: "yaml",
  plaintext: "txt",
  text: "txt",
  mermaid: "mmd",
};
export function codeFileName(language: string): string {
  const key = language.toLowerCase();
  const extension = EXTENSIONS[key] ?? (/^[a-z0-9]{1,8}$/.test(key) ? key : "txt");
  return "snippet." + extension;
}
