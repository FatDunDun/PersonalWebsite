// Offline integration test. Optional arguments: a local MP4 and a NEW output directory for a static build fixture.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { projectLink } from "../src/utils/project-link.mjs";

const [input, output] = process.argv.slice(2);
const bytes = input ? readFileSync(input) : Buffer.from("synthetic upload payload");
const file = new File([bytes], "sample.mp4", { type: "video/mp4" });
const origin = "https://pages.invalid";
const assets = "https://assets.invalid";
const workerOrigin = "https://media.invalid";
const github = "https://api.github.com/repos/test/site";
const videoPath = "src/data/videos.ts";
const articlePath = "src/content/posts/sync-check.mdx";

// Run the actual Worker with web APIs and an in-memory bucket. No external fetch is exposed.
const workerSource = readFileSync(new URL("../workers/media-api/src/index.ts", import.meta.url), "utf8");
const worker = {};
vm.runInNewContext(ts.transpileModule(workerSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: worker, File, URL, Headers, Response });

const objects = new Map();
const events = [];
let nextCursor = "";
const env = {
  ADMIN_TOKEN: "test-media", ALLOWED_ORIGIN: origin, ASSET_BASE_URL: assets,
  ASSETS_BUCKET: {
    async put(key, stream, options) {
      events.push("put");
      const data = Buffer.from(await new Response(stream).arrayBuffer());
      objects.set(key, { key, data, size: data.length, uploaded: new Date(), ...options });
    },
    async list({ prefix }) {
      return {
        objects: [...objects.values()].filter(o => o.key.startsWith(prefix)),
        ...(nextCursor ? { truncated: true, cursor: nextCursor } : { truncated: false }),
      };
    },
    async delete(key) {
      events.push("delete");
      assert.ok(objects.delete(key));
    },
  },
};

// Commit only on PATCH, as creating a Git blob/tree/commit cannot update the branch by itself.
const blobs = new Map();
const published = new Map();
let revision = 0;
let entries;
let rejectUpdate = false;
let rejectDelete = false;
const mockFetch = async (url, options = {}) => {
  const request = new Request(url, options);
  const route = new URL(url);
  if (route.origin === workerOrigin) {
    request.headers.set("Origin", origin);
    if (request.method === "DELETE" && rejectDelete) {
      events.push("delete-failed");
      return Response.json({ message: "retry delete" }, { status: 503 });
    }
    const response = await worker.default.fetch(request, env);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
    return response;
  }
  assert.ok(url.startsWith(github + "/"), "Unexpected request outside mock services");
  assert.equal(request.headers.get("Authorization"), "Bearer test-git");
  const body = request.body ? await request.json() : null;
  const head = "head-" + revision;
  const tree = "tree-" + revision;
  const next = revision + 1;
  switch (request.method + " " + url.slice(github.length)) {
    case "GET /git/ref/heads/main":
      return Response.json({ object: { sha: head } });
    case "GET /git/commits/" + head:
      return Response.json({ tree: { sha: tree } });
    case "POST /git/blobs": {
      assert.equal(body.encoding, "base64");
      const sha = "blob-" + blobs.size;
      blobs.set(sha, Buffer.from(body.content, "base64"));
      return Response.json({ sha });
    }
    case "POST /git/trees":
      assert.equal(body.base_tree, tree);
      entries = body.tree;
      for (const entry of entries) {
        assert.equal(entry.mode, "100644");
        assert.equal(entry.type, "blob");
        assert.ok(blobs.has(entry.sha));
      }
      return Response.json({ sha: "tree-" + next });
    case "POST /git/commits":
      assert.deepEqual(body.parents, [head]);
      assert.equal(body.tree, "tree-" + next);
      return Response.json({ sha: "head-" + next });
    case "PATCH /git/refs/heads/main":
      assert.deepEqual(body, { sha: "head-" + next, force: false });
      if (rejectUpdate) return Response.json({ message: "branch moved" }, { status: 409 });
      events.push("publish");
      for (const entry of entries) published.set(entry.path, blobs.get(entry.sha));
      revision++;
      return Response.json({ object: { sha: body.sha } });
    case "GET /contents/" + videoPath + "?ref=main":
      return Response.json({ content: published.get(videoPath).toString("base64") });
    default:
      assert.fail("Unexpected GitHub route or method");
  }
};

// Extract the admin's declarations, leaving browser startup, real session storage and DOM rendering out.
const pages = new URL("../src/pages/", import.meta.url);
const admin = readdirSync(pages, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => new URL(entry.name + "/index.astro", pages))
  .filter(path => existsSync(path))
  .map(path => readFileSync(path, "utf8"))
  .find(source => source.includes("const syncPendingChanges ="));
const script = admin.match(/<script>([\s\S]*?)<\/script>/)[1];
const source = ts.createSourceFile("admin.js", script, ts.ScriptTarget.Latest, true);
const fields = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }]));
const personalVideoFields = fields({ title: "测试视频", description: "媒体与内容同步", video: "", poster: "", date: "2026-01-01" });
const postFields = fields({ slug: "sync-check", title: "测试文章", description: "发布回归", publishDate: "2026-01-01", cover: "", tags: "", body: "正文", draft: "" });
const projectFields = fields({ name: "Sample", description: "Sample project", year: "2026", tags: "", link: "https://github.com/" });
const context = {
  projectFields, projectLink, newProject: () => {},
  URL, FormData, crypto, TextEncoder, TextDecoder, btoa, atob, fetch: mockFetch,
  INITIAL_DATA: {}, OWNER: "test", REPO: "site", MEDIA_API_URL: workerOrigin, ASSET_BASE_URL: assets,
  sessionStorage: { getItem: () => null }, status: {}, confirm: () => true,
  personalVideoFields, postFields,
};
for (const name of ["updatePendingChangesUi", "updateCounts", "selectVideo", "selectImage", "renderList", "newPost", "newPersonalVideo"]) {
  context[name] = () => {};
}
const declarations = source.statements.filter(ts.isVariableStatement)
  .flatMap(statement => [...statement.declarationList.declarations])
  .filter(d => d.initializer && !Object.hasOwn(context, d.name.text) && (
    ts.isArrowFunction(d.initializer) || ts.isStringLiteral(d.initializer) ||
    ["state", "mediaLibraries", "MEDIA_LIMITS"].includes(d.name.text)
  ))
  .map(d => "const " + d.getText(source) + ";");
const api = vm.runInNewContext(declarations.join("\n") + "\n({ state, uploadVideo, mediaContentValue, mediaApi, saveProject, savePersonalVideo, deletePersonalVideo, savePost, selectDraft, syncSelectedPendingChanges, syncPendingChanges, allPendingChanges, loadPersonalVideos })", context);
const { state } = api;
state.token = "test-git";
state.mediaToken = "test-media";
await assert.rejects(api.savePost(), /GitHub/);
state.remoteContentReady = true;
await assert.rejects(api.mediaApi("/media/upload", { method: "POST", body: new FormData() }), { statusCode: 400 });
await api.savePost();
api.selectDraft(state.pendingChanges.files[0], false);

async function queueVideo() {
  const upload = await api.uploadVideo(file, { directory: "public/personal-video", publicRoot: "/personal-video" });
  personalVideoFields.video.value = api.mediaContentValue(upload);
  await api.savePersonalVideo();
  return upload;
}
const upload = await queueVideo();
assert.equal(api.allPendingChanges().length, 3);
assert.deepEqual(events, [], "Saving drafts must not upload or publish");
state.mediaToken = "invalid";
await assert.rejects(api.syncSelectedPendingChanges(), { statusCode: 401 });
assert.equal(api.allPendingChanges().length, 3);
assert.deepEqual(events, []);

state.mediaToken = "test-media";
await api.syncSelectedPendingChanges();
assert.deepEqual(events, ["put", "publish"]);
assert.deepEqual([...published.keys()], [videoPath]);
assert.deepEqual(objects.get(upload.key).data, bytes);
assert.equal(objects.get(upload.key).httpMetadata.contentType, "video/mp4");
assert.equal(state.personalVideoAssets[0].url, assets + "/" + upload.key);
const listing = await api.mediaApi("/media?prefix=personal-video");
assert.equal(listing.objects[0].key, upload.key);
assert.equal(listing.cursor, "");
nextCursor = "next-page";
assert.equal((await api.mediaApi("/media?prefix=personal-video")).cursor, nextCursor);
nextCursor = "";
assert.equal(api.allPendingChanges().length, 1);
assert.equal(api.allPendingChanges()[0].path, articlePath);
await api.loadPersonalVideos();
assert.equal(state.personalVideos[0].video, assets + "/" + upload.key);
assert.equal(state.personalVideos[0].title, "测试视频");

// A failed branch update must not delete media, and a failed cleanup must not repeat the commit.
state.current.personalVideoIndex = 0;
await api.deletePersonalVideo();
rejectUpdate = true;
await assert.rejects(api.syncPendingChanges(), { statusCode: 409 });
assert.equal(api.allPendingChanges().length, 3);
assert.deepEqual(events, ["put", "publish"]);
rejectUpdate = false;
rejectDelete = true;
await assert.rejects(api.syncPendingChanges(), /retry delete/);
assert.deepEqual(events, ["put", "publish", "publish", "delete-failed"]);
assert.match(published.get(articlePath).toString(), /测试文章/);
await api.loadPersonalVideos();
assert.equal(state.personalVideos.length, 0);
assert.equal(api.allPendingChanges().length, 1);
assert.equal(api.allPendingChanges()[0].draftKind, "media-delete");
rejectDelete = false;
await api.syncPendingChanges();
assert.equal(api.allPendingChanges().length, 0);
assert.equal(objects.size, 0);
assert.deepEqual(events, ["put", "publish", "publish", "delete-failed", "delete"]);

// Without R2, the actual content module and binary must land together in one Git update.
context.MEDIA_API_URL = "";
state.current.personalVideoIndex = -1;
const local = await queueVideo();
await api.syncPendingChanges();
assert.equal(revision, 3);
assert.deepEqual(entries.map(item => item.path), [videoPath, local.path]);
assert.deepEqual(published.get(local.path), bytes);
await api.loadPersonalVideos();
assert.equal(state.personalVideos[0].video, local.publicPath);
assert.equal(api.allPendingChanges().length, 0);
// Blank project links survive saving, while a generic GitHub homepage is rejected.
await assert.rejects(api.saveProject(), /具体项目/);
assert.equal(api.allPendingChanges().length, 0);
projectFields.link.value = "  ";
await api.saveProject();
assert.match(api.allPendingChanges()[0].content, /"link": ""/);
if (output) {
  assert.match(local.path, /^public\/personal-video\/[\w-]+\.mp4$/);
  mkdirSync(output);
  mkdirSync(join(output, "src/data"), { recursive: true });
  mkdirSync(join(output, "public/personal-video"), { recursive: true });
  for (const path of [videoPath, local.path]) writeFileSync(join(output, path), published.get(path), { flag: "wx" });
}
console.log("Offline admin sync passed: upload, draft selection, one-commit publish, conflict, deletion retry, Git media fallback");
