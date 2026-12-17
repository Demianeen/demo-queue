import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { createEvent, setupTest } from "./behaviour.testing";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const entry = {
  slug: "shipmas", participantToken: "private-demo-receipt", clientId: "shipmas-test-browser",
  name: "Alex Snow", email: "alex@example.com",
  siteUrl: "snow-globe.maker.chatgpt.site/play?source=share#start",
  socialPostUrl: "social.example/@alex/123?shared=true",
  phone: "", demoTitle: "", description: "", queueOrder: 0,
};
const event = { slug: entry.slug, eventType: "demo", extra: { visualStyle: "shipmas" } } as const;

test("Shipmas keeps the two links on private receipts and the organiser board, off the stage", async () => {
  const { t, root } = setupTest();
  await createEvent(t, event);
  const { slug, participantToken } = entry;
  const result = await root.mutation(api.events.submitDemo, entry);
  if (!("submissionId" in result)) throw new Error("Expected a new submission");
  const links = { siteUrl: `https://${entry.siteUrl}`, socialPostUrl: `https://${entry.socialPostUrl}` };
  const { pool } = await t.query(api.events.getAdmin, { slug });
  expect(pool).toMatchObject([{ ...links, email: entry.email, name: entry.name, demoTitle: "Snow Globe", description: "", phone: "" }]);
  expect((await root.query(api.events.getParticipant, { slug, participantToken })).submission).toMatchObject(links);
  expect(await root.query(api.events.getSubmittedView, { slug, participantToken })).toMatchObject(links);
  expect(await root.query(api.events.getSubmittedView, { slug, participantToken: "wrong" })).toBeNull();
  expect(await root.mutation(api.events.submitDemo, { ...entry, email: "ALEX@example.com", participantToken: "another" })).toMatchObject({ emailTaken: true });

  await t.mutation(api.events.reorderLineup, { slug, orderedIds: [result.submissionId] });
  await t.mutation(api.events.publishQueue, { slug });
  expect((await t.query(api.events.getAdmin, { slug })).lineup[0]).toMatchObject(links);
  const stage = await root.query(api.events.getStage, { slug });
  expect(stage.current).toMatchObject({ demoTitle: "Snow Globe", name: entry.name });
  expect(JSON.stringify(stage)).not.toMatch(/siteUrl|socialPostUrl|source=share|social\.example|alex@example|private-demo-receipt/);
});

test("Shipmas requires name, email and two usable links even if a client submits the old fields", async () => {
  const { t, root } = setupTest();
  await createEvent(t, event);
  for (const change of [
    { name: "   " }, { email: "" }, { email: "broken" }, { siteUrl: "" }, { socialPostUrl: undefined },
    { siteUrl: "javascript:alert(1)" }, { socialPostUrl: "data:text/html,example" },
  ]) {
    await expect(root.mutation(api.events.submitDemo, { ...entry, ...change })).rejects.toThrow();
  }
  expect((await t.query(api.events.getAdmin, { slug: entry.slug })).pool).toHaveLength(0);
  await root.mutation(api.events.submitDemo, {
    ...entry, demoTitle: "Ignore this", description: "Extra text", phone: "1234567", socialPostUrl: "http://t.co/abc",
  });
  expect((await t.query(api.events.getAdmin, { slug: entry.slug })).pool[0]).toMatchObject({
    demoTitle: "Snow Globe", description: "", phone: "", socialPostUrl: "http://t.co/abc",
  });
});

test("other styles retain the usual demo form and Shipmas hackathons retain project submission", async () => {
  const { t, root } = setupTest();
  await createEvent(t, { ...event, extra: { visualStyle: "astra" } });
  await expect(root.mutation(api.events.submitDemo, entry)).rejects.toThrow("standard demo form");
  const standard = { ...entry, siteUrl: undefined, socialPostUrl: undefined, demoTitle: "Original", description: "Details", phone: "1234567" };
  await expect(root.mutation(api.events.submitDemo, standard)).resolves.toHaveProperty("submissionId");
  const { pool } = await t.query(api.events.getAdmin, { slug: entry.slug });
  expect(pool[0]).toMatchObject({ demoTitle: "Original", description: "Details", phone: "1234567" });
  expect(pool[0]).not.toHaveProperty("siteUrl");
  await createEvent(t, { ...event, slug: "winter-hack", eventType: "hackathon" });
  await expect(root.mutation(api.events.submitDemo, { ...entry, slug: "winter-hack" })).rejects.toThrow("hackathon submission form");
});
