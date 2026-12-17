import assert from "node:assert/strict";
import test from "node:test";
import { MAX_SUBMISSION_URL_LENGTH, parseSubmissionLinks } from "../lib/link-submissions.ts";
import { SUBMISSION_FIELD_LIMITS } from "../lib/validation.ts";

const site = "https://snow-globe.maker.chatgpt.site/";
const post = "https://x.com/Maker_1/status/1234567890123456789";

test("published Sites get a short title and retain their navigation links", () => {
  const target = `${site}play?level=2#start`;
  assert.deepEqual(parseSubmissionLinks(`  ${target}  `, `  ${post}?s=46&t=token  `), {
    ok: true, siteUrl: target, socialPostUrl: `${post}?s=46&t=token`, demoTitle: "Snow Globe",
  });
});

test("only the host of a custom site reaches the stage and long labels fit", () => {
  const target = "https://www.Example.com/share/My%20Demo?code=ab12#intro";
  const result = parseSubmissionLinks(target, post);
  assert.equal(result.demoTitle, "example.com");
  assert.equal(result.siteUrl, target.replace("Example", "example"));
  const long = parseSubmissionLinks(`https://${"a".repeat(60)}.projects.example.com`, post);
  assert.equal(long.demoTitle.length, SUBMISSION_FIELD_LIMITS.demoTitle);
  assert.equal(parseSubmissionLinks("https://chatgpt.com/share/abcd?secret=private", post).demoTitle, "chatgpt.com");
});

test("both fields accept pasted domains and preserve share parameters", () => {
  assert.deepEqual(parseSubmissionLinks(" my-project.dev ", " lnkd.in/xyz?a=1#reply "), {
    ok: true, siteUrl: "https://my-project.dev/", socialPostUrl: "https://lnkd.in/xyz?a=1#reply", demoTitle: "my-project.dev",
  });
  assert.equal(parseSubmissionLinks("//demo.example/hello", "x.com/maker").siteUrl, "https://demo.example/hello");
});

test("profiles, posts, short links and custom domains work with either web protocol", () => {
  for (const link of [
    "https://x.com/maker", "https://www.linkedin.com/in/artist", "http://t.co/short",
    "https://www.instagram.com/p/demo/?ref=share", "https://social.example/@artist/123#reply",
    "http://demo.example:8080/app?view=first#intro",
  ]) {
    assert.equal(parseSubmissionLinks(site, link).socialPostUrl, link);
    assert.equal(parseSubmissionLinks(link, post).siteUrl, link);
  }
});

function expectError(siteUrl, socialPostUrl, field) {
  const result = parseSubmissionLinks(siteUrl, socialPostUrl);
  assert.equal(result.ok, false, `${siteUrl} and ${socialPostUrl}`);
  assert.equal(result.field, field);
  assert.ok(result.message.length);
}

test("both fields need a link without credentials or unsafe protocols", () => {
  for (const value of [
    "", " ", "not a URL", "@maker", "plainword", "12345", "https://", "https:///demo.site", "https://a..site",
    "javascript:alert(1)", "javascript://example.com", "data:text/html,unsafe", "ftp://demo.site",
    "https://user:secret@demo.site", "user@demo.site", "https://@demo.site", "https://demo.site/\npath",
  ]) {
    expectError(value, post, "siteUrl");
    expectError(site, value, "socialPostUrl");
  }
  expectError("", "", "siteUrl");
});

test("both fields enforce the URL length bound before and after normalisation", () => {
  assert.equal(MAX_SUBMISSION_URL_LENGTH, 2048);
  const longest = site.padEnd(MAX_SUBMISSION_URL_LENGTH, "a");
  assert.equal(parseSubmissionLinks(longest, post).ok, true);
  expectError(longest + "a", post, "siteUrl");
  expectError(site + "é".repeat(400), post, "siteUrl");
  expectError(site, (post + "?").padEnd(MAX_SUBMISSION_URL_LENGTH + 1, "b"), "socialPostUrl");
});
