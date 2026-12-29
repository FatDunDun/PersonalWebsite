import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { projectLink } from "../src/utils/project-link.mjs";
import { rehypeMediaBase } from "../scripts/rehype-media-base.mjs";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const base = "/PersonalWebsite";
const external = "https://github.com/FatDunDun/PersonalWebsite";
for (const value of ["", null, "#", "https://github.com/", "https://www.github.com", "//example.com", "javascript:void(0)"]) {
  assert.equal(projectLink(value), null);
}
assert.deepEqual(projectLink(external), { href: external, target: "_blank", rel: "noopener noreferrer" });
assert.deepEqual(projectLink("/projects/", path => base + path), { href: base + "/projects/" });

const settings = JSON.parse(read("src/data/siteSettings.ts").match(/=\s*([\s\S]+);/)[1]);
assert.doesNotMatch(JSON.stringify(settings.pages.about), /可在管理页填写公司|hello@example\.com|这个页面可以作为公开简历/);
const projects = JSON.parse(read("src/data/projects.ts").match(/=\s*([\s\S]+);/)[1]);
for (const project of projects) {
  if (project.link) assert.ok(projectLink(project.link), "Expected a project-specific URL for " + project.name);
}
const layout = read("src/layouts/BaseLayout.astro");
for (const icon of ["favicon.ico", "favicon.svg"]) {
  assert.ok(layout.includes('withBase("/' + icon + '")') && read("public/" + icon).length);
}

// Exercise the configured .md pipeline with raw markup and Markdown media.
process.env.PUBLIC_BASE_PATH = base;
const { default: config } = await import("../astro.config.mjs");
const renderer = await config.markdown.processor.createRenderer({ syntaxHighlight: false });
const { code } = await renderer.render([
  '<video controls poster="/article-assets/cover.jpg"><source src="/article-videos/clip.mp4?t=1"></video>',
  '![photo](/article-assets/photo.jpg)',
  '`<video src="/article-videos/sample.mp4"></video>`',
].join("\n\n"));
for (const url of ["/article-assets/cover.jpg", "/article-videos/clip.mp4?t=1", "/article-assets/photo.jpg"]) {
  assert.ok(code.includes(base + url), "Missing Pages base for " + url);
}
assert.ok(!code.includes(base + "/article-videos/sample.mp4"), "Code examples must stay intact");

// MDX attributes can also be expressions. Leave them, remote URLs and prefixed paths alone.
const expression = { type: "mdxJsxAttributeValueExpression", value: "post.video" };
const attrs = ["/article-videos/clip.mp4", "https://assets.invalid/clip.mp4", expression, "/PersonalWebsite/article-videos/clip.mp4"]
  .map(value => ({ type: "mdxJsxAttribute", name: "src", value }));
const tree = { type: "root", children: attrs.map(attr => ({ type: "mdxJsxFlowElement", name: "video", attributes: [attr] })) };
rehypeMediaBase({ base: "/" })?.(tree);
assert.equal(attrs[0].value, "/article-videos/clip.mp4");
rehypeMediaBase({ base: base + "/" })(tree);
assert.deepEqual(attrs.map(a => a.value), [base + "/article-videos/clip.mp4", "https://assets.invalid/clip.mp4", expression, base + "/article-videos/clip.mp4"]);
console.log("Public content checks passed (project links, profile, icons, Markdown and MDX media)");
