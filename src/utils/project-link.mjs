// The editor stores unprefixed site paths. Only public pages apply the deployment base.
export function projectLink(value, withBase = (path) => path) {
  const href = typeof value === "string" ? value.trim() : "";
  if (!href || /[\s\\]/.test(href)) return null;
  if (/^\/(?!\/)/.test(href)) return { href: withBase(href) };
  if (!/^https?:\/\/[^/]/i.test(href)) return null;
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (/^(www\.)?github\.com$/.test(url.hostname) && /^\/+$/.test(url.pathname)) return null;
  return { href, target: "_blank", rel: "noopener noreferrer" };
}
