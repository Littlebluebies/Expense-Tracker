import { test } from "node:test";
import assert from "node:assert/strict";
import { handleEvent } from "./bot.mjs";
import { createFakeStore } from "./testing/fakes.mjs";

const NOW = new Date("2026-10-14T05:00:00Z"); // เที่ยงวันเวลาไทย
const LIMITS = { perMinute: 20, perDay: 300, aiPerDay: 20 };
const WEB = "https://app.test";
const ANN = { U1: { userId: "u1", displayName: "Ann" } };
const linkedStore = () => {
    const s = createFakeStore({ links: ANN });
    s.consents.set("u1", { aiConsent: true });
    return s;
};
const text = (t, id = "m1") => ({
    type: "message",
    replyToken: "rt",
    source: { type: "user", userId: "U1" },
    message: { type: "text", id, text: t },
});
const fakeAi = (result) => {
    const ai = async () => {
        ai.calls += 1;
        return result;
    };
    ai.calls = 0;
    return ai;
};
const run = (store, event, ai, limits = LIMITS) => handleEvent(event, { store, now: NOW, limits, webUrl: WEB, ai });
const str = (m) => JSON.stringify(m);
const onlyDraft = (store) => [...store.drafts.values()][0];
const BILL = { date: null, items: [{ note: "ค่าไฟ", amount: 1200, type: "expense", category: "bills" }] };

test("rules-confident text never calls AI", async () => {
    const store = linkedStore();
    const ai = fakeAi(BILL);
    await run(store, text("ค่าข้าว 50"), ai);
    assert.equal(ai.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
});

test("no amount found → AI items go into a draft marked source ai, with the AI line on the date card", async () => {
    const store = linkedStore();
    const msgs = await run(store, text("จ่ายค่าไฟไปพันสอง"), fakeAi(BILL));
    const d = onlyDraft(store);
    assert.equal(d.source, "ai");
    assert.equal(d.items[0].amount, 1200);
    assert.match(str(msgs), /อ่านด้วย AI/);
});

test("ignored tail calls AI and replaces the rule result", async () => {
    const store = linkedStore();
    const ai = fakeAi({ date: null, items: [{ note: "ชาบู", amount: 300, type: "expense", category: "food" }] });
    await run(store, text("ชาบู 1200 หารกัน"), ai);
    assert.equal(ai.calls, 1);
    const d = onlyDraft(store);
    assert.equal(d.items[0].amount, 300);
    assert.equal(d.ignored, null);
});

test("AI null or empty falls back to the rule result", async () => {
    for (const result of [null, { date: null, items: [] }]) {
        const store = linkedStore();
        await run(store, text("ค่าข้าว 50 หารกัน"), fakeAi(result));
        const d = onlyDraft(store);
        assert.equal(d.items[0].amount, 50);
        assert.equal("source" in d, false);
    }
});

test("AI quota exhausted: AI is not called and rules are used", async () => {
    const store = linkedStore();
    const ai = fakeAi(BILL);
    const msgs = await run(store, text("ค่าข้าว 50 หารกัน"), ai, { ...LIMITS, aiPerDay: 0 });
    assert.equal(ai.calls, 0);
    assert.equal(onlyDraft(store).items[0].amount, 50);
    assert.ok(msgs.length > 0);
});

test("AI date is used without asking", async () => {
    const store = linkedStore();
    const msgs = await run(store, text("จ่ายค่าไฟไปพันสอง"), fakeAi({ ...BILL, date: "2026-10-13" }));
    assert.match(str(msgs), /อ่านด้วย AI/);
    assert.match(str(msgs), /บันทึกแล้ว/);
    assert.equal(store.txs.size, 1);
});

test("no deps.ai: behaves exactly as before", async () => {
    const store = linkedStore();
    const msgs = await run(store, text("จ่ายค่าไฟไปพันสอง"), undefined);
    assert.match(str(msgs), /ไม่พบจำนวนเงิน/);
    assert.equal(store.aiQuotaCalls, 0);
});

test("redelivered event with the same message id creates no second draft", async () => {
    const store = linkedStore();
    const ai = fakeAi(BILL);
    assert.ok((await run(store, text("จ่ายค่าไฟไปพันสอง", "m9"), ai)).length > 0);
    assert.deepEqual(await run(store, text("จ่ายค่าไฟไปพันสอง", "m9"), ai), []);
    assert.equal(store.drafts.size, 1);
});

test("rule date is kept when AI is used; rule date wins over a different AI date", async () => {
    for (const aiDate of [null, "2026-10-01"]) {
        const store = linkedStore();
        const ai = fakeAi({ date: aiDate, items: [{ note: "ค่าแท็กซี่", amount: 60, type: "expense", category: "transport" }] });
        const msgs = await run(store, text("เมื่อวาน ค่าแท็กซี่ 120 แบ่งกัน 2 คน"), ai);
        assert.equal(ai.calls, 1);
        assert.match(str(msgs), /บันทึกแล้ว/);
        const tx = [...store.txs.values()][0];
        assert.equal(tx.amount, 60);
        assert.equal(tx.date.toISOString().slice(0, 10), "2026-10-13");
    }
});

test("polite-only or emoji-only tail does not call AI", async () => {
    for (const t of ["ค่าข้าว 50 ครับ", "ชาบู 300 นะคะ", "ค่าข้าว 50 😋"]) {
        const store = linkedStore();
        const ai = fakeAi(BILL);
        await run(store, text(t), ai);
        assert.equal(ai.calls, 0, t);
        assert.equal(store.aiQuotaCalls, 0, t);
        assert.equal(onlyDraft(store).items[0].amount, t.includes("ชาบู") ? 300 : 50);
        assert.equal(onlyDraft(store).ignored, null, t); // ไม่ขึ้นบรรทัด "ไม่ได้บันทึก" สำหรับคำลงท้าย
    }
});

test("a meaningful tail still shows the not-saved line when AI is off", async () => {
    const store = linkedStore();
    await run(store, text("ค่าข้าว 50 หารกัน"));
    assert.equal(onlyDraft(store).ignored, "หารกัน");
});

test("personal category wins over AI category", async () => {
    const store = createFakeStore({ links: ANN, words: { u1: { ชาบู: "entertainment" } } });
    store.consents.set("u1", { aiConsent: true });
    const ai = fakeAi({ date: "2026-10-14", items: [{ note: "ชาบู", amount: 300, type: "expense", category: "food" }] });
    await run(store, text("ชาบู 1200 หารกัน"), ai);
    const tx = [...store.txs.values()][0];
    assert.equal(tx.category, "entertainment");
    assert.equal(tx.type, "expense");
});

test("quota store error falls back to rules", async () => {
    const store = linkedStore();
    store.consumeAiQuota = async () => {
        throw new Error("boom");
    };
    const ai = fakeAi(BILL);
    const msgs = await run(store, text("ค่าข้าว 50 หารกัน"), ai);
    assert.equal(ai.calls, 0);
    assert.equal(onlyDraft(store).items[0].amount, 50);
    assert.ok(msgs.length > 0);
});
