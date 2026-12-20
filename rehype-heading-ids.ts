import type { Element, ElementContent, Root, RootContent } from "hast";

/**
 * Gives each h2 and h3 an id from its text (unless it has one), so the table
 * of contents can link to it. Repeats get -2, -3 and so on.
 */
export default function rehypeHeadingIds() {
  return (tree: Root) => {
    const used = new Map<string, number>();
    const visit = (nodes: RootContent[]) => {
      for (const node of nodes) {
        if (node.type !== "element") continue;
        if ((node.tagName === "h2" || node.tagName === "h3") && !node.properties.id) {
          const base = slugify(text(node)) || "section";
          const count = (used.get(base) ?? 0) + 1;
          used.set(base, count);
          node.properties.id = count === 1 ? base : `${base}-${count}`;
        }
        visit(node.children);
      }
    };
    visit(tree.children);
  };
}

function text(node: Element | ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(text).join("");
  return "";
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/[\s-]+/g, "-");
}
