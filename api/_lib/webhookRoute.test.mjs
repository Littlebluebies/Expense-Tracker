import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createWebhookHandler } from "./webhookRoute.mjs";
import { createFakeStore, fakeFetch } from "./testing/fakes.mjs";

const SECRET = "sec";
const REPLY = "https://api.line.me/v2/bot/message/reply";
const NOW = new Date("2026-10-14T05:00:00Z");
const sign = (body) => createHmac("sha256", SECRET).update(body).digest("base64");
const request = (body, signature = sign(body)) =>
    new Request("https://app.test/api/line/webhook", { method: "POST", headers: { "x-line-signature": signature }, body });
const handler = (store, fetchImpl) =>
    createWebhookHandler({ channelSecret: SECRET, accessToken: "tok", store, limits: { perMinute: 20, perDay: 300 }, fetchImpl, clock: () => NOW });
const textEvent = (userId, text, replyToken = "r1") => ({
    type: "message",
    replyToken,
    source: { type: "user", userId },
    message: { type: "text", id: `id-${replyToken}`, text },
});

test("an invalid signature is rejected with 401 and nothing is processed", async () => {
    const store = createFakeStore();
    const f = fakeFetch({ [REPLY]: { body: {} } });
    const body = JSON.stringify({ events: [textEvent("U1", "ค่าข้าว 50")] });
    const res = await handler(store, f)(request(body, sign("something else")));
    assert.equal(res.status, 401);
    assert.equal(f.calls.length, 0);
});

test("LINE's webhook verification (no events) gets 200 without a reply", async () => {
    const f = fakeFetch({ [REPLY]: { body: {} } });
    const res = await handler(createFakeStore(), f)(request(JSON.stringify({ destination: "x", events: [] })));
    assert.equal(res.status, 200);
    assert.equal(f.calls.length, 0);
});

test("each event is answered through the reply API with its own token, using the request origin for links", async () => {
    const f = fakeFetch({ [REPLY]: { body: {} } });
    const body = JSON.stringify({ events: [textEvent("U9", "ค่าข้าว 50", "r1"), textEvent("U9", "สวัสดี", "r2")] });
    const res = await handler(createFakeStore(), f)(request(body));
    assert.equal(res.status, 200);
    assert.deepEqual(f.calls.map((c) => JSON.parse(c.body).replyToken), ["r1", "r2"]);
    assert.match(f.calls[0].body, /https:\/\/app\.test\//);
});

test("Thai text survives the raw-body signature check", async () => {
    const store = createFakeStore({ links: { U1: { userId: "u1" } } });
    const f = fakeFetch({ [REPLY]: { body: {} } });
    await handler(store, f)(request(JSON.stringify({ events: [textEvent("U1", "ค่าข้าวตอนกลางวัน 50 บาท")] })));
    assert.equal(store.drafts.get("id-r1").items[0].note, "ค่าข้าวตอนกลางวัน");
});

test("when an event fails the user gets the system error and LINE still gets 200", async () => {
    const store = createFakeStore();
    store.findLink = async () => {
        throw new Error("db down");
    };
    const f = fakeFetch({ [REPLY]: { body: {} } });
    const res = await handler(store, f)(request(JSON.stringify({ events: [textEvent("U1", "ค่าข้าว 50")] })));
    assert.equal(res.status, 200);
    assert.match(f.calls[0].body, /ระบบขัดข้อง/);
});

test("a failed reply after a committed save is not followed by a second, misleading system-error reply", async () => {
    const store = createFakeStore({ links: { U1: { userId: "u1" } } });
    const f = fakeFetch({ [REPLY]: { status: 400, body: { message: "Invalid reply token" } } });
    const res = await handler(store, f)(request(JSON.stringify({ events: [textEvent("U1", "เมื่อวาน ค่าข้าว 50")] })));
    assert.equal(res.status, 200);
    assert.equal(f.calls.filter((c) => c.url === REPLY).length, 1);
    assert.doesNotMatch(f.calls[0].body, /ระบบขัดข้อง/);
    assert.equal(store.txs.size, 1);
    assert.equal([...store.txs.values()][0].note, "ค่าข้าว");
});

test("events without a reply token are processed but never replied to", async () => {
    const f = fakeFetch({ [REPLY]: { body: {} } });
    const { replyToken, ...noToken } = textEvent("U1", "ค่าข้าว 50");
    const res = await handler(createFakeStore(), f)(request(JSON.stringify({ events: [noToken] })));
    assert.equal(res.status, 200);
    assert.equal(f.calls.length, 0);
});

test("a body that is not JSON gets 400", async () => {
    const res = await handler(createFakeStore(), fakeFetch({}))(request("not json"));
    assert.equal(res.status, 400);
});

test("an injected ai parser is passed through to the bot and used for text the rules cannot read", async () => {
    const store = createFakeStore({ links: { U1: { userId: "u1" } } });
    store.consents.set("u1", { aiConsent: true });
    const f = fakeFetch({ [REPLY]: { body: {} } });
    let calls = 0;
    const ai = async () => {
        calls += 1;
        return null;
    };
    const h = createWebhookHandler({
        channelSecret: SECRET,
        accessToken: "tok",
        store,
        limits: { perMinute: 20, perDay: 300, aiPerDay: 20 },
        ai,
        fetchImpl: f,
        clock: () => NOW,
    });
    const res = await h(request(JSON.stringify({ events: [textEvent("U1", "จ่ายค่าไฟไปพันสอง")] })));
    assert.equal(res.status, 200);
    assert.equal(calls, 1);
});

test("an injected ask is passed through to the bot and used for questions", async () => {
    const store = createFakeStore({ links: { U1: { userId: "u1" } } });
    store.consents.set("u1", { aiConsent: true });
    const f = fakeFetch({ [REPLY]: { body: {} } });
    let calls = 0;
    const ask = async () => {
        calls += 1;
        return { name: "cannotAnswer" };
    };
    const h = createWebhookHandler({
        channelSecret: SECRET,
        accessToken: "tok",
        store,
        limits: { perMinute: 20, perDay: 300, aiPerDay: 20 },
        ask,
        fetchImpl: f,
        clock: () => NOW,
    });
    const res = await h(request(JSON.stringify({ events: [textEvent("U1", "เดือนนี้ค่ากินเท่าไหร่")] })));
    assert.equal(res.status, 200);
    assert.equal(calls, 1);
});

test("an image event fetches the image, shows loading, and replies with the AI-read card", async () => {
    const store = createFakeStore({ links: { U1: { userId: "u1" } } });
    store.consents.set("u1", { aiConsent: true });
    const CONTENT = "https://api-data.line.me/v2/bot/message/img1/content";
    const LOADING = "https://api.line.me/v2/bot/chat/loading/start";
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        calls.push({ url: String(url), body: init.body === undefined ? "" : String(init.body) });
        if (String(url) === CONTENT) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "image/jpeg" } });
        if (String(url) === LOADING) return new Response("{}", { status: 202 });
        if (String(url) === REPLY) return new Response("{}", { status: 200 });
        return new Response("not found", { status: 404 });
    };
    let seen = null;
    const ai = async (input) => {
        seen = input;
        return { date: "2026-10-14", items: [{ amount: 120, type: "expense", category: "food", note: "ร้านอาหาร" }] };
    };
    const h = createWebhookHandler({
        channelSecret: SECRET,
        accessToken: "tok",
        store,
        limits: { perMinute: 20, perDay: 300, aiPerDay: 20 },
        ai,
        fetchImpl,
        clock: () => NOW,
    });
    const event = { type: "message", replyToken: "r1", source: { type: "user", userId: "U1" }, message: { type: "image", id: "img1" } };
    const res = await h(request(JSON.stringify({ events: [event] })));
    assert.equal(res.status, 200);
    assert.ok(calls.some((c) => c.url === CONTENT));
    assert.ok(calls.some((c) => c.url === LOADING && c.body.includes("U1")));
    assert.ok(seen?.image, "ai received the image");
    const reply = calls.find((c) => c.url === REPLY);
    assert.ok(reply, "a reply was sent");
    assert.match(reply.body, /อ่านด้วย AI/);
});
