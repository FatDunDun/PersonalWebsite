import { visit } from "unist-util-visit";

// Content stores paths relative to public/, independent of the target Pages repository.
const mediaPath = /^\/(?:article-assets|article-videos|personal-photo|personal-video|images|videos|site-assets|recommendation-assets)\//;
const mediaTags = new Set(["video", "source", "img", "track", "audio"]);

export function rehypeMediaBase({ base }) {
  const prefix = base.replace(/\/+$/, "");
  if (!prefix) return;
  const resolve = (value) =>
    typeof value === "string" && mediaPath.test(value) && !value.startsWith(prefix + "/")
      ? prefix + value
      : value;
  return (tree) => {
    visit(tree, ["element", "mdxJsxFlowElement", "mdxJsxTextElement"], (node) => {
      if (!mediaTags.has(node.tagName ?? node.name)) return;
      if (node.type === "element") {
        for (const key of ["src", "poster"]) {
          if (key in node.properties) node.properties[key] = resolve(node.properties[key]);
        }
      } else {
        for (const attr of node.attributes) {
          if (attr.name === "src" || attr.name === "poster") attr.value = resolve(attr.value);
        }
      }
    });
  };
}
