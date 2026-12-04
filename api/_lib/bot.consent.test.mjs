import { test } from "node:test";
import assert from "node:assert/strict";
import { handleEvent } from "./bot.mjs";
import { createFakeStore } from "./testing/fakes.mjs";
import { encodePostback } from "./postback.mjs";
import { MSG } from "./messages.mjs";

const NOW = new Date("2026-10-14T05:00:00Z");
const LIMITS = { perMinute: 20, perDay: 300, aiPerDay: 20, aiGlobalPerDay: 5 };
const WEB = "https://app.test";
const ANN = { U1: { userId: "u1", displayName: "Ann" } };
const store0 = (consent) => {
    const s = createFakeStore({ links: ANN });
    if (consent !== undefined) s.consents.set("u1", { aiConsent: consent });
    return s;
};
const src = { type: "user", userId: "U1" };
const text = (t, id = "m1") => ({ type: "message", replyToken: "rt", source: src, message: { type: "text", id, text: t } });
const image = { type: "message", replyToken: "rt", source: src, message: { type: "image", id: "i1" } };
const pbEvent = (data, source = src) => ({ type: "postback", replyToken: "rt", source, postback: { data } });
const spy = (result) => {
    const f = async () => {
        f.calls += 1;
        return result;
    };
    f.calls = 0;
    return f;
};
const BILL = { date: null, items: [{ note: "ค่าไฟ", amount: 1200, type: "expense", category: "bills" }] };
const getImage = spy({ bytes: Buffer.from("x"), mimeType: "image/jpeg" });
const run = (store, event, extra = {}) =>
    handleEvent(event, { store, now: NOW, limits: LIMITS, webUrl: WEB, ai: spy(BILL), ask: spy({ name: "cannotAnswer" }), getImage, ...extra });
const str = (m) => JSON.stringify(m);
const isCard = (m) => /"a":"consent"|a=consent/.test(decodeURIComponent(str(m)));

test("consent null + rules-readable text records normally, no card, no AI, no consent read", async () => {
    const store = store0();
    let reads = 0;
    const orig = store.getAiConsent;
    store.getAiConsent = (...a) => (reads++, orig(...a));
    const ai = spy(BILL);
    const msgs = await run(store, text("ค่าข้าว 50"), { ai });
    assert.equal(store.drafts.size, 1);
    assert.ok(!isCard(msgs));
    assert.equal(ai.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
    assert.equal(reads, 0);
});

test("consent null + no items text -> card, no ai call, no AI quota", async () => {
    const store = store0();
    const ai = spy(BILL);
    const msgs = await run(store, text("จ่ายค่าไฟไปพันสอง"), { ai });
    assert.ok(isCard(msgs));
    assert.equal(ai.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
    assert.equal(store.drafts.size, 0);
});

test("consent null + image -> card, no getImage/ai/quota", async () => {
    const store = store0();
    const ai = spy(BILL);
    const g = spy(null);
    const msgs = await run(store, image, { ai, getImage: g });
    assert.ok(isCard(msgs));
    assert.equal(ai.calls + g.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
});

test("consent null + question -> card, no ask/quota", async () => {
    const store = store0();
    const ask = spy({ name: "cannotAnswer" });
    const msgs = await run(store, text("เดือนนี้กินไปเท่าไหร่"), { ask });
    assert.ok(isCard(msgs));
    assert.equal(ask.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
});

test("consent false: text with ignored tail uses rules only; no-item text gets help", async () => {
    const store = store0(false);
    const ai = spy(BILL);
    await run(store, text("ค่าข้าว 50 หารกัน"), { ai });
    assert.equal(store.drafts.size, 1);
    const msgs = await run(store, text("จ่ายค่าไฟไปพันสอง", "m2"), { ai });
    assert.ok(!isCard(msgs));
    assert.equal(ai.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
});

test("consent false: image and question get the AI-off message", async () => {
    const store = store0(false);
    const ai = spy(BILL);
    const ask = spy({ name: "cannotAnswer" });
    const a = await run(store, image, { ai });
    const b = await run(store, text("เดือนนี้กินไปเท่าไหร่", "m2"), { ask });
    assert.match(str(a), /app\.test\/settings/);
    assert.match(str(b), /app\.test\/settings/);
    assert.notEqual(str(a), str(b));
    assert.equal(ai.calls + ask.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
});

test("consent true passes globalLimit to the AI quota", async () => {
    const store = store0(true);
    const seen = [];
    const orig = store.consumeAiQuota;
    store.consumeAiQuota = (uid, o) => (seen.push(o.globalLimit), orig(uid, o));
    await run(store, text("จ่ายค่าไฟไปพันสอง"));
    await run(store, image);
    await run(store, text("เดือนนี้กินไปเท่าไหร่", "m3"));
    assert.deepEqual(seen, [5, 5, 5]);
});

test("global cap exhausted: AI is not used and per-user count is not bumped", async () => {
    const store = store0(true);
    store.globalAi = { day: "2026-10-14", count: 5 };
    const ai = spy(BILL);
    await run(store, text("จ่ายค่าไฟไปพันสอง"), { ai });
    assert.equal(ai.calls, 0);
    assert.equal(store.usage.get("u1")?.aiCount ?? 0, 0);
});

test("postback consent yes/no stores the choice and replies", async () => {
    for (const [v, want] of [["yes", true], ["no", false]]) {
        const store = store0();
        const msgs = await run(store, pbEvent(encodePostback({ a: "consent", v })));
        assert.equal(store.consents.get("u1").aiConsent, want);
        assert.equal(msgs.length, 1);
        assert.equal(store.aiQuotaCalls, 0);
    }
});

test("postback consent with a bad value or from an unlinked user writes nothing", async () => {
    const store = store0();
    assert.deepEqual(await run(store, pbEvent(encodePostback({ a: "consent", v: "maybe" }))), []);
    assert.deepEqual(await run(store, pbEvent(encodePostback({ a: "consent" }))), []);
    assert.equal(store.consents.size, 0);
    const other = { type: "user", userId: "U9" };
    await run(store, pbEvent(encodePostback({ a: "consent", v: "yes" }), other));
    assert.equal(store.consents.size, 0);
});

test("consent postback is exempt from the chat quota", async () => {
    const store = store0();
    const limits = { ...LIMITS, perMinute: 0, perDay: 0 };
    const msgs = await handleEvent(pbEvent(encodePostback({ a: "consent", v: "yes" })), { store, now: NOW, limits, webUrl: WEB });
    assert.equal(store.consents.get("u1").aiConsent, true);
    assert.equal(msgs.length, 1);
});

test("chat commands ปิด AI / เปิด AI change consent without calling AI", async () => {
    const s = store0(true);
    const off = await run(s, text("ปิด AI"));
    assert.equal(await s.getAiConsent("u1"), false);
    assert.equal(off[0].text, MSG.consentNo);
    const on = await run(s, text("เปิด ai", "m2"));
    assert.equal(await s.getAiConsent("u1"), true);
    assert.equal(on[0].text, MSG.consentYes);
    assert.equal(s.aiQuotaCalls, 0);
});

test("prototype words like constructor are not AI commands", async () => {
    const s = store0(true);
    await run(s, text("constructor"));
    assert.equal(await s.getAiConsent("u1"), true);
});
