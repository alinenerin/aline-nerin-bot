import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { applyD1Migrations, reset } from "cloudflare:test";
import worker, { classify, createDraft, parseInbound } from "./worker.js";

const migrations = env.TEST_MIGRATIONS;

async function resetDb() {
  await reset();
  await applyD1Migrations(env.DB, migrations);
}

function event(mid = "m1", channel = "c1", sender = "5511999999999", text = "oi") {
  return { messageEventType: "NEW_MESSAGE", message: {
    _id: mid, channel_id: channel,
    metadata: { from_me: false, middleware: "META_WHATSAPP" },
    sender: { identifier: sender },
    contents: [{ type: "TEXT", message: text }],
  }};
}

function req(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://ly.test${path}`, { method, headers, body });
}

async function handle(request) {
  return worker.fetch(request, env);
}

describe("Ly receive-only Worker with D1", () => {
  beforeEach(async () => resetDb());

  it("accepts only explicitly inbound text events", () => {
    expect(parseInbound(event()).message_id).toBe("m1");
    const own = event(); own.message.metadata.from_me = true;
    expect(parseInbound(own)).toBeNull();
    const missingFlag = event(); delete missingFlag.message.metadata.from_me;
    expect(parseInbound(missingFlag)).toBeNull();
    const image = event(); image.message.contents = [{ type: "IMAGE" }];
    expect(parseInbound(image)).toBeNull();
  });

  it("keeps approved prices and human gates", () => {
    expect(classify("quero saber do pack")).toBe("pack");
    expect(classify("tenho 17 anos")).toBe("menoridade");
    expect(classify("pare")).toBe("opt_out");
    expect(createDraft("pack").text).toContain("R$ 15");
    expect(createDraft("vip").text).toContain("R$ 29,90");
    expect(createDraft("comprovante").needs_human).toBe(true);
    expect(createDraft("menoridade").needs_human).toBe(true);
    expect(createDraft("videochamada").needs_human).toBe(true);
  });

  it("reports receive-only health and never sends outbound messages", async () => {
    const response = await handle(req("/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, mode: "receive_only", outbound_messages: false });
  });

  it("rejects webhook and inbox access without their bearer secrets", async () => {
    expect((await handle(req("/webhook", { method: "POST", body: JSON.stringify(event()) }))).status).toBe(401);
    expect((await handle(req("/inbox"))).status).toBe(401);
  });

  it("persists drafts, deduplicates ids, and isolates channels", async () => {
    const headersToken = "unit-test-webhook-secret";
    const first = await handle(req("/webhook", { method: "POST", token: headersToken, body: JSON.stringify(event("one", "c1", "same" , "quero saber do pack")) }));
    expect(first.status).toBe(202);
    expect(await first.json()).toMatchObject({ accepted: true, duplicate: false, status: "DRAFT" });
    const dup = await handle(req("/webhook", { method: "POST", token: headersToken, body: JSON.stringify(event("one", "c1", "same")) }));
    expect(await dup.json()).toMatchObject({ accepted: true, duplicate: true });
    await handle(req("/webhook", { method: "POST", token: headersToken, body: JSON.stringify(event("two", "c2", "same", "oi")) }));
    const inbox = await handle(req("/inbox?limit=10", { token: "unit-test-inbox-secret" }));
    const { items } = await inbox.json();
    expect(items).toHaveLength(2);
    expect(new Set(items.map(x => x.channel_id))).toEqual(new Set(["c1", "c2"]));
    expect(items.find(x => x.message_id === "one").reply_draft).toContain("R$ 15");
  });

  it("honors opt-out on later messages", async () => {
    const token = "unit-test-webhook-secret";
    const stop = await handle(req("/webhook", { method: "POST", token, body: JSON.stringify(event("stop", "c1", "s1", "pare")) }));
    expect(await stop.json()).toMatchObject({ status: "DRAFT" });
    const later = await handle(req("/webhook", { method: "POST", token, body: JSON.stringify(event("after", "c1", "s1", "oi")) }));
    expect(await later.json()).toMatchObject({ status: "SUPPRESSED", needs_human: false });
    const inbox = await handle(req("/inbox", { token: "unit-test-inbox-secret" }));
    const { items } = await inbox.json();
    expect(items.find(x => x.message_id === "after").reply_draft).toBe("");
  });

  it("rejects invalid JSON and oversize bodies", async () => {
    const token = "unit-test-webhook-secret";
    expect((await handle(req("/webhook", { method: "POST", token, body: "{" }))).status).toBe(400);
    const large = "x".repeat(1_000_001);
    expect((await handle(req("/webhook", { method: "POST", token, body: large }))).status).toBe(413);
  });

  it("returns 404 for unknown inbox records and paths", async () => {
    expect((await handle(req("/inbox/nope", { token: "unit-test-inbox-secret" }))).status).toBe(404);
    expect((await handle(req("/unknown"))).status).toBe(404);
  });
});
