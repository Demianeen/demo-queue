import assert from "node:assert/strict";
import test from "node:test";

import { PREVIEW_PAGES, PREVIEW_TABS, parsePreviewPage, parsePreviewStyle, previewPageLabel, previewStyleSegment, previewTab, stylePreviewPath } from "../lib/style-preview.ts";
import { VISUAL_STYLES } from "../lib/visual-style.ts";

const theme = { background: "#0D0F10", foreground: "#f3eee3", accent: "#4f46e5", font: "serif", radius: 12 };

test("a built-in style is addressed by its name only", () => {
  for (const preset of VISUAL_STYLES) {
    assert.equal(previewStyleSegment({ visualStyle: preset }), preset);
    assert.deepEqual(parsePreviewStyle(preset), { visualStyle: preset });
  }
  assert.equal(stylePreviewPath({ visualStyle: "outpost" }, "welcome"), "/preview/outpost/welcome");
});

test("a saved style carries only its five theme values, and they read back the same", () => {
  const segment = previewStyleSegment({ visualStyle: "neutral", theme });
  assert.equal(segment, "theme-0d0f10-f3eee3-4f46e5-serif-12");
  assert.deepEqual(parsePreviewStyle(segment), { visualStyle: "neutral", theme: { ...theme, background: "#0d0f10" } });
  assert.equal(stylePreviewPath({ visualStyle: "neutral", theme }, "submit"), "/preview/theme-0d0f10-f3eee3-4f46e5-serif-12/submit");
});

test("the radius is clamped to what a style can save", () => {
  assert.equal(parsePreviewStyle("theme-ffffff-000000-000000-sans-999").theme.radius, 24);
  assert.equal(previewStyleSegment({ visualStyle: "neutral", theme: { ...theme, radius: 40 } }), "theme-0d0f10-f3eee3-4f46e5-serif-24");
  assert.equal(previewStyleSegment({ visualStyle: "neutral", theme: { ...theme, radius: -3 } }), "theme-0d0f10-f3eee3-4f46e5-serif-0");
});

test("anything else in the address is refused", () => {
  for (const segment of ["", "outpost-orange", "theme-ffffff-000000-000000-comic-6", "theme-fff-000000-000000-sans-6", "theme-ffffff-000000-000000-sans-6-extra", "theme-url(x)-000000-000000-sans-6", "theme-ffffff-000000-000000-sans--1", "theme-gggggg-000000-000000-sans-6"]) {
    assert.equal(parsePreviewStyle(segment), null, segment);
  }
  assert.equal(parsePreviewPage("stage"), "stage");
  assert.equal(parsePreviewPage("submit"), "submit");
  assert.equal(parsePreviewPage("admin"), null);
});

test("every page belongs to exactly one tab, and each state names its tab", () => {
  const pages = PREVIEW_TABS.flatMap((tab) => tab.pages.map((item) => item.page));
  assert.deepEqual([...pages].sort(), [...PREVIEW_PAGES].sort());
  for (const page of PREVIEW_PAGES) assert.equal(parsePreviewPage(page), page);
  assert.equal(previewTab("winners-only").label, "Stage", "the winners are a moment of the stage");
  assert.equal(previewTab("welcome").label, "Stage");
  assert.equal(previewPageLabel("stage"), "Stage, Pitching");
  assert.equal(previewTab("status-1st").label, "Submit form", "the status page is the form's later steps");
  assert.equal(previewPageLabel("status-1st"), "Submit form, 1st");
  assert.equal(previewPageLabel("winners-only"), "Stage, Winners only");
  assert.equal(previewTab("stage").phone, false, "the stage is a projector page");
  assert.equal(previewTab("submit").phone, true);
  assert.equal(stylePreviewPath({ visualStyle: "codex" }, "status-finalist"), "/preview/codex/status-finalist");
  assert.equal(parsePreviewPage("status"), null);
  assert.equal(parsePreviewPage("status-4th"), null);
});
