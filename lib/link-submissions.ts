// @ts-expect-error Node's strip-types test runner resolves the source extension directly.
import { SUBMISSION_FIELD_LIMITS } from "./validation.ts";

export const MAX_SUBMISSION_URL_LENGTH = 2048;

type SubmissionLinks =
  | { ok: false; field: "siteUrl" | "socialPostUrl"; message: string }
  | { ok: true; siteUrl: string; socialPostUrl: string; demoTitle: string };

// Both fields accept ordinary web links. Leave paths and share parameters intact.
function webUrl(value: string) {
  const text = value.trim();
  if (!text || text.length > MAX_SUBMISSION_URL_LENGTH || /[\s\\\p{Cc}]/u.test(text)) return null;
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text.replace(/^\/\//, "")}`;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(address)?.[1];
  if (!authority || authority.includes("@")) return null;
  // A single number or word is not a pasted domain. IPv6 literals use brackets.
  if (!authority.includes(".") && !authority.startsWith("[")) return null;
  try {
    const url = new URL(address);
    if (url.href.length > MAX_SUBMISSION_URL_LENGTH || url.hostname.split(".").includes("")) return null;
    return url;
  } catch {
    return null;
  }
}

function projectTitle(host: string) {
  // Published Sites use <project>.<creator>.chatgpt.site. Never put a path,
  // fragment or query string from someone's share link on the projector.
  const domain = host.replace(/^www\./, "");
  const slug = domain.endsWith(".chatgpt.site") ? domain.split(".")[0] : null;
  const title = slug ? slug.replace(/-+/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : domain;
  const max = SUBMISSION_FIELD_LIMITS.demoTitle;
  return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}

/** Shared by the participant form and its server-side submission handler. */
export function parseSubmissionLinks(siteUrl: string, socialPostUrl: string): SubmissionLinks {
  const site = webUrl(siteUrl);
  if (!site) return { ok: false, field: "siteUrl", message: "Enter a link to your project." };
  const post = webUrl(socialPostUrl);
  if (!post) return { ok: false, field: "socialPostUrl", message: "Enter a link to your social post." };
  return { ok: true, siteUrl: site.href, socialPostUrl: post.href, demoTitle: projectTitle(site.hostname) };
}
