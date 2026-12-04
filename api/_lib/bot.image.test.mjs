import { test } from "node:test";
import assert from "node:assert/strict";
import { handleEvent } from "./bot.mjs";
import { MSG } from "./messages.mjs";
import { learnKey } from "./parse.mjs";
import { createFakeStore } from "./testing/fakes.mjs";

const NOW = new Date("2026-10-14T05:00:00Z"); // เที่ยงวันเวลาไทย
const LIMITS = { perMinute: 20, perDay: 300, aiPerDay: 20 };
const WEB = "https://app.test";
const ANN = { U1: { userId: "u1", displayName: "Ann" } };
const linkedStore = (extra = {}) => {
    const s = createFakeStore({ links: ANN, ...extra });
    s.consents.set("u1", { aiConsent: true });
    return s;
};
const image = (id = "m1", source = { type: "user", userId: "U1" }) => ({
    type: "message",
    replyToken: "rt",
    source,
    message: { type: "image", id },
});
const counter = (fn) => {
    const f = async (...a) => {
        f.calls += 1;
        return fn(...a);
    };
    f.calls = 0;
    return f;
};
const fakeAi = (result) => counter(() => (result instanceof Error ? Promise.reject(result) : result));
const fakeImage = (result = { bytes: Buffer.from("x"), mimeType: "image/jpeg" }) => counter(() => result);
const fakeLoading = (err) => counter(() => (err ? Promise.reject(err) : undefined));
const run = (store, event, deps = {}, limits = LIMITS) =>
    handleEvent(event, { store, now: NOW, limits, webUrl: WEB, ...deps });
const str = (m) => JSON.stringify(m);
const onlyDraft = (store) => [...store.drafts.values()][0];
const SLIP = {
    date: "2026-10-13",
    items: [{ note: "โอนให้ ร้านป้าแดง", amount: 85, type: "expense", category: "food" }],
};
const NODATE = { date: null, items: [{ note: "ร้านกาแฟ", amount: 60, type: "expense", category: null }] };

test("no ai or no getImage: replies imageNoAi and stores nothing", async () => {
    for (const deps of [{ getImage: fakeImage() }, { ai: fakeAi(SLIP) }, {}]) {
        const store = linkedStore();
        const msgs = await run(store, image(), deps);
        assert.match(str(msgs), new RegExp(MSG.imageNoAi));
        assert.equal(store.drafts.size, 0);
    }
});

test("AI quota used up: replies imageQuota and never downloads", async () => {
    const store = linkedStore();
    const getImage = fakeImage();
    const ai = fakeAi(SLIP);
    const msgs = await run(store, image(), { ai, getImage }, { ...LIMITS, aiPerDay: 0 });
    assert.match(str(msgs), new RegExp(MSG.imageQuota));
    assert.equal(getImage.calls, 0);
    assert.equal(ai.calls, 0);
});

test("download fails: replies imageUnreadable", async () => {
    const store = linkedStore();
    const ai = fakeAi(SLIP);
    const msgs = await run(store, image(), { ai, getImage: fakeImage(null) });
    assert.match(str(msgs), new RegExp(MSG.imageUnreadable));
    assert.equal(ai.calls, 0);
    assert.equal(store.drafts.size, 0);
});

test("AI returns nothing, null, or two items: replies imageUnreadable", async () => {
    const two = { date: null, items: [...SLIP.items, ...SLIP.items] };
    for (const result of [{ date: null, items: [] }, null, two]) {
        const store = linkedStore();
        const msgs = await run(store, image(), { ai: fakeAi(result), getImage: fakeImage() });
        assert.match(str(msgs), new RegExp(MSG.imageUnreadable));
        assert.equal(store.drafts.size, 0);
    }
});

test("one item with a date is saved right away and marked AI", async () => {
    const store = linkedStore();
    const ai = fakeAi(SLIP);
    const msgs = await run(store, image(), { ai, getImage: fakeImage() });
    assert.equal(store.txs.size, 1);
    assert.equal(onlyDraft(store).source, "ai");
    assert.match(str(msgs), /อ่านด้วย AI/);
    assert.equal(store.aiQuotaCalls, 1);
});

test("one item without date or category asks for the date first", async () => {
    const store = linkedStore();
    const msgs = await run(store, image(), { ai: fakeAi(NODATE), getImage: fakeImage() });
    assert.equal(onlyDraft(store).status, "awaitingDate");
    assert.equal(store.txs.size, 0);
    assert.match(str(msgs), /อ่านด้วย AI/);
});

test("personal category wins over the AI category", async () => {
    const store = linkedStore({ words: { u1: { [learnKey("โอนให้ ร้านป้าแดง")]: "entertainment" } } });
    await run(store, image(), { ai: fakeAi(SLIP), getImage: fakeImage() });
    assert.equal(onlyDraft(store).items[0].category, "entertainment");
});

test("loading animation is started and its failure is ignored", async () => {
    const store = linkedStore();
    const startLoading = fakeLoading(new Error("boom"));
    await run(store, image(), { ai: fakeAi(SLIP), getImage: fakeImage(), startLoading });
    assert.equal(startLoading.calls, 1);
    assert.equal(store.drafts.size, 1);
});

test("a redelivered image event creates no second draft", async () => {
    const store = linkedStore();
    const deps = { ai: fakeAi(SLIP), getImage: fakeImage() };
    await run(store, image("same"), deps);
    const again = await run(store, image("same"), deps);
    assert.equal(store.drafts.size, 1);
    assert.deepEqual(again, []);
});

test("an image from a group or an unlinked user is ignored before downloading", async () => {
    const getImage = fakeImage();
    const ai = fakeAi(SLIP);
    const group = image("m1", { type: "group", groupId: "G1", userId: "U1" });
    await run(linkedStore(), group, { ai, getImage });
    await run(createFakeStore(), image(), { ai, getImage });
    assert.equal(getImage.calls, 0);
    assert.equal(ai.calls, 0);
});

test("a thrown AI or quota error replies imageUnreadable, not a system error", async () => {
    const store = linkedStore();
    const msgs = await run(store, image(), { ai: fakeAi(new Error("x")), getImage: fakeImage() });
    assert.match(str(msgs), new RegExp(MSG.imageUnreadable));
    const store2 = linkedStore();
    store2.consumeAiQuota = async () => {
        throw new Error("db");
    };
    const msgs2 = await run(store2, image(), { ai: fakeAi(SLIP), getImage: fakeImage() });
    assert.match(str(msgs2), new RegExp(MSG.imageUnreadable));
    assert.equal(store2.drafts.size, 0);
});
