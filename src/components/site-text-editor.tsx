import { useEffect } from "react";
import { useSiteSettings } from "@/hooks/use-site-settings";

// What the page wrote, and what we last put there. When the two differ the page
// has changed the text since (a counter, a name), and that newer text wins.
const originalText = new WeakMap<Text, { source: string; shown: string }>();

function textKey(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function applySiteCopy(copy: Record<string, string>, root: Node = document.body) {
  const process = (current: Text) => {
    const parent = current.parentElement;
    const excluded = parent?.closest(
      "script,style,textarea,input,select,option,code,pre,svg,[contenteditable=true],[data-site-copy-ignore]",
    );
    if (excluded || !current.nodeValue?.trim()) return;
    const known = originalText.get(current);
    const source = known && known.shown === current.nodeValue ? known.source : current.nodeValue;
    const replacement = copy[textKey(source)];
    const leading = source.match(/^\s*/)?.[0] ?? "";
    const trailing = source.match(/\s*$/)?.[0] ?? "";
    const next = replacement === undefined ? source : leading + replacement + trailing;
    originalText.set(current, { source, shown: next });
    if (current.nodeValue !== next) current.nodeValue = next;
  };

  if (root.nodeType === Node.TEXT_NODE) {
    process(root as Text);
    return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode() as Text | null;
  while (current) {
    process(current);
    current = walker.nextNode() as Text | null;
  }
}

export function SiteTextEditor() {
  const settings = useSiteSettings();

  useEffect(() => {
    const copy = settings.site_copy;
    // With no custom copy there is nothing to observe on every DOM mutation.
    // The one initial pass also restores text if an admin cleared all overrides.
    applySiteCopy(copy);
    if (Object.keys(copy).length === 0) return;

    let frame = 0;
    const pending = new Set<Node>();
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) pending.add(node);
      }
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        for (const node of pending) applySiteCopy(copy, node);
        pending.clear();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      pending.clear();
    };
  }, [settings.site_copy]);

  return null;
}
