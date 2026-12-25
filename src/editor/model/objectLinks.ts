import type { RootContent } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { normalizeObjectName } from "./objectNames";

const markdownParser = unified().use(remarkParse);

export function renameObjectLinks(description: string, oldName: string, newName: string): string {
  const replacements: { start: number; end: number }[] = [];
  const replacementName = newName.replace(/&/g, "&amp;").replace(/[\\`*_<>]/g, "\\$&");
  function visit(node: RootContent) {
    if (node.type === "link" || node.type === "linkReference") return;
    if (node.type === "text" && node.position?.start.offset !== undefined && node.position.end.offset !== undefined) {
      const start = node.position.start.offset;
      const source = description.slice(start, node.position.end.offset);
      for (const match of source.matchAll(/\[\[([^\]\n[]+)\]\]/g)) {
        const parsed = markdownParser.parse(match[0]).children[0];
        const text = parsed?.type === "paragraph" && parsed.children.length === 1 && parsed.children[0].type === "text"
          ? parsed.children[0].value.match(/^\[\[([^\]\n[]+)\]\]$/)?.[1]
          : undefined;
        if (text !== undefined && normalizeObjectName(text) === normalizeObjectName(oldName)) {
          replacements.push({ start: start + match.index, end: start + match.index + match[0].length });
        }
      }
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  }
  markdownParser.parse(description).children.forEach(visit);
  for (const { start, end } of replacements.reverse()) {
    description = `${description.slice(0, start)}[[${replacementName}]]${description.slice(end)}`;
  }
  return description;
}
