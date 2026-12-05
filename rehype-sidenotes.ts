import type { Element, ElementContent, Root, RootContent } from "hast";

/**
 * Turns GFM footnotes into sidenotes. A copy of each note is placed right
 * after its first reference, so CSS can float it into the right margin at the
 * height of the reference. The footnotes section at the end stays: narrow
 * screens show it, wide screens keep it for screen readers only (the copies
 * are aria-hidden, so notes are never read twice).
 */
export default function rehypeSidenotes() {
  return (tree: Root) => {
    const section = find(
      tree,
      (el) => el.tagName === "section" && "dataFootnotes" in el.properties,
    );
    if (!section) return;

    const notes = new Map<string, ElementContent[]>();
    walk(section, (el) => {
      if (el.tagName !== "li") return;
      const id = String(el.properties.id ?? "");
      notes.set(id, inline(withoutBackrefs(el.children)));
    });

    const placed = new Set<string>();
    walk(tree, (el, parent, index) => {
      if (el === section || el.tagName !== "sup") return;
      const ref = el.children.find(
        (c): c is Element =>
          c.type === "element" && "dataFootnoteRef" in c.properties,
      );
      if (!ref || !parent || index === undefined) return;
      const target = String(ref.properties.href ?? "").replace(/^#/, "");
      const content = notes.get(target);
      if (!content || placed.has(target)) return;
      placed.add(target);

      const label = ref.children
        .map((c) => (c.type === "text" ? c.value : ""))
        .join("");
      const note: Element = {
        type: "element",
        tagName: "span",
        properties: { className: ["sidenote"], ariaHidden: "true" },
        children: [
          {
            type: "element",
            tagName: "span",
            properties: { className: ["sidenote-num"] },
            children: [{ type: "text", value: label }],
          },
          ...content,
        ],
      };
      parent.children.splice(index + 1, 0, note);
    });
  };
}

type Parent = Root | Element;

function walk(
  node: Parent,
  visit: (el: Element, parent: Parent, index: number) => void,
) {
  // Iterate over a snapshot so insertions do not get visited.
  const children = [...node.children] as RootContent[];
  for (const child of children) {
    if (child.type !== "element") continue;
    visit(child, node, node.children.indexOf(child as never));
    walk(child, visit);
  }
}

function find(node: Parent, test: (el: Element) => boolean): Element | null {
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (test(child)) return child;
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}

function withoutBackrefs(nodes: ElementContent[]): ElementContent[] {
  return nodes
    .filter(
      (n) => !(n.type === "element" && "dataFootnoteBackref" in n.properties),
    )
    .map((n) =>
      n.type === "element"
        ? { ...n, children: withoutBackrefs(n.children) }
        : n,
    );
}

// The copy sits inside a paragraph, so block elements become spans.
const BLOCKS = new Set(["p", "ul", "ol", "li", "blockquote", "pre", "div"]);

function inline(nodes: ElementContent[]): ElementContent[] {
  // Whitespace between blocks is formatting; between inline elements it is
  // a real space, so only drop it from lists of blocks.
  const hasBlocks = nodes.some(
    (n) => n.type === "element" && BLOCKS.has(n.tagName),
  );
  return nodes
    .filter((n) => !(hasBlocks && n.type === "text" && !n.value.trim()))
    .map((n): ElementContent => {
      if (n.type !== "element") return n;
      const children = inline(n.children);
      if (!BLOCKS.has(n.tagName)) return { ...n, children };
      return {
        type: "element",
        tagName: "span",
        properties: { className: [`sidenote-${n.tagName}`] },
        children,
      };
    });
}
