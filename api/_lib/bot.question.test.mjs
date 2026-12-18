import { test } from "node:test";
import assert from "node:assert/strict";
import { handleEvent } from "./bot.mjs";
import { createFakeStore } from "./testing/fakes.mjs";
import { noonBangkok } from "./thaiDate.mjs";
import { MSG, allowanceAnswer, consentCard, questionScope, questionUnavailable } from "./messages.mjs";

const NOW = new Date("2026-12-01T05:00:00Z"); // เที่ยงวันเวลาไทย
const LIMITS = { perMinute: 20, perDay: 300, aiPerDay: 20 };
const WEB = "https://app.test";
const FOOT = "\n\nตอบจากรายการที่บันทึกไว้ · AI ช่วยแปลคำถาม";
const text = (t, id = "m1") => ({
    type: "message",
    replyToken: "rt",
    source: { type: "user", userId: "U1" },
    message: { type: "text", id, text: t },
});
const tx = (store, id, userId, category, amount, d, type = "expense") =>
    store.txs.set(id, { userId, type, amount, category, note: "x", date: noonBangkok(d) });
const seeded = () => {
    const store = createFakeStore({ links: { U1: { userId: "u1" } } });
    store.consents.set("u1", { aiConsent: true });
    tx(store, "a", "u1", "food", 100, "2026-11-01");
    tx(store, "b", "u1", "food", 50, "2026-11-30");
    tx(store, "c", "u1", "food", 999, "2026-12-01");
    tx(store, "d", "u2", "food", 777, "2026-11-15");
    tx(store, "e", "u1", "bills", 300, "2026-11-10");
    return store;
};
const fakeAsk = (result) => {
    const ask = async () => {
        ask.calls += 1;
        if (result instanceof Error) throw result;
        return result;
    };
    ask.calls = 0;
    return ask;
};
const fakeAi = () => {
    const ai = async () => {
        ai.calls += 1;
        return null;
    };
    ai.calls = 0;
    return ai;
};
const SUM = { name: "sumTransactions", args: { from: "2026-11-01", to: "2026-11-30", type: "expense", category: "food" } };
const run = (store, event, { ask = null, ai = null, limits = LIMITS } = {}) =>
    handleEvent(event, { store, now: NOW, limits, webUrl: WEB, ai, ask });

test("sum question is answered from the user's own saved rows in range", async () => {
    const store = seeded();
    const ai = fakeAi();
    const msgs = await run(store, text("เดือนนี้ค่ากินเท่าไหร่"), { ask: fakeAsk(SUM), ai });
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].text, "อาหาร/เครื่องดื่ม 1–30 พ.ย.: จ่ายไป 150 บาท (2 รายการ)" + FOOT);
    assert.equal(store.drafts.size, 0);
    assert.equal(store.aiQuotaCalls, 1);
    assert.equal(ai.calls, 0);
});

test("topCategories answers with a ranking", async () => {
    const store = seeded();
    const ask = fakeAsk({ name: "topCategories", args: { from: "2026-11-01", to: "2026-11-30", type: "expense" } });
    const msgs = await run(store, text("เดือนที่แล้วใช้อะไรเยอะสุด"), { ask });
    assert.match(msgs[0].text, /^1–30 พ\.ย\. ใช้เยอะสุด/);
});

test("budgetStatus returns the same card as typing สรุป", async () => {
    const store = seeded();
    const [expected] = await run(store, text("สรุป"));
    const msgs = await run(store, text("งบเดือนนี้เหลือเท่าไหร่"), { ask: fakeAsk({ name: "budgetStatus" }) });
    assert.equal(JSON.stringify(msgs[0]), JSON.stringify(expected));
});

test("cannotAnswer returns the scope message", async () => {
    const msgs = await run(seeded(), text("ปีหน้าจะใช้เท่าไหร่"), { ask: fakeAsk({ name: "cannotAnswer" }) });
    assert.deepEqual(msgs, [questionScope()]);
});

test("null / invalid args / no ask / quota exhausted → unavailable, no draft", async () => {
    const cases = [
        { ask: fakeAsk(null) },
        { ask: fakeAsk({ name: "sumTransactions", args: { from: "bad" } }) },
        { ask: null },
        { ask: fakeAsk(SUM), limits: { ...LIMITS, aiPerDay: 0 } },
    ];
    for (const c of cases) {
        const store = seeded();
        const msgs = await run(store, text("เดือนนี้ค่ากินเท่าไหร่"), c);
        assert.deepEqual(msgs, [questionUnavailable(WEB)]);
        assert.equal(store.drafts.size, 0);
        if (c.limits) assert.equal(c.ask.calls, 0);
    }
});

test("ask throwing → unavailable", async () => {
    const msgs = await run(seeded(), text("เดือนนี้ค่ากินเท่าไหร่"), { ask: fakeAsk(new Error("boom")) });
    assert.deepEqual(msgs, [questionUnavailable(WEB)]);
});

test("texts with an amount and a question mark are still entries", async () => {
    for (const t of ["ค่าข้าว 50 ไหม", "ซื้อของ 120?"]) {
        const store = seeded();
        const ask = fakeAsk(SUM);
        await run(store, text(t), { ask });
        assert.equal(ask.calls, 0);
        assert.equal(store.drafts.size, 1);
    }
});

test("สรุป never calls ask or uses AI quota", async () => {
    const store = seeded();
    const ask = fakeAsk(SUM);
    await run(store, text("สรุป"), { ask });
    assert.equal(ask.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
});

test("colloquial entry without a question cue still goes to the entry parser", async () => {
    const store = seeded();
    const ask = fakeAsk(SUM);
    const ai = fakeAi();
    await run(store, text("จ่ายค่าไฟไปพันสอง"), { ask, ai });
    assert.equal(ask.calls, 0);
    assert.equal(ai.calls, 1);
});

test("a question with a number in it still goes to ask, not to a draft", async () => {
    for (const t of ["2 อาทิตที่แล้วค่ากินทั้งหมดเท่าไหร่", "ปี 2026 ใช้อะไรเยอะสุด"]) {
        const store = seeded();
        const ask = fakeAsk(SUM);
        await run(store, text(t), { ask });
        assert.equal(ask.calls, 1, t);
        assert.equal(store.drafts.size, 0, t);
    }
});

test("สรุป + a period goes to ask; plain สรุป still shows the month card", async () => {
    const store = seeded();
    const ask = fakeAsk(SUM);
    await run(store, text("สรุปค่าใช้จ่ายเมื่อวาน"), { ask });
    assert.equal(ask.calls, 1);
    await run(store, text("สรุป", "m2"), { ask });
    assert.equal(ask.calls, 1);
});

const ALLOW = (dailyTarget) => ({ name: "dailyAllowance", args: dailyTarget === undefined ? {} : { dailyTarget } });
const withBudget = (store, budget) => {
    store.budgets.u1 = { budget };
    tx(store, "o", "u2", "food", 5000, "2026-12-01"); // ผู้ใช้อื่น ต้องไม่ถูกนับ
    return store;
};

test("dailyAllowance with a budget and no dailyTarget uses the web formula", async () => {
    const store = withBudget(seeded(), 13000);
    const ask = fakeAsk(ALLOW());
    const msgs = await run(store, text("ใช้ได้วันละเท่าไหร่"), { ask });
    // spent = 999 (ธ.ค. ของ u1 เท่านั้น), remaining 12001, 31 วัน → 387
    assert.deepEqual(msgs, [allowanceAnswer({ target: 13000, daysInMonth: 31, daysLeft: 31, spent: 999, remaining: 12001, perDay: 387, dailyTarget: null })]);
    assert.match(msgs[0].text, /ใช้ได้วันละ 387 บาท/);
    assert.equal(store.aiQuotaCalls, 1);
    assert.equal(ask.calls, 1);
});

test("dailyAllowance with dailyTarget overrides the budget", async () => {
    const store = withBudget(seeded(), 13000);
    const msgs = await run(store, text("ถ้าคุมวันละ 200 ใช้ได้วันละเท่าไหร่"), { ask: fakeAsk(ALLOW(200)) });
    assert.deepEqual(msgs, [allowanceAnswer({ target: 6200, daysInMonth: 31, daysLeft: 31, spent: 999, remaining: 5201, perDay: 167, dailyTarget: 200 })]);
});

test("dailyAllowance with dailyTarget works without any budget", async () => {
    const msgs = await run(seeded(), text("ถ้าคุมวันละ 200 ใช้ได้วันละเท่าไหร่"), { ask: fakeAsk(ALLOW(200)) });
    assert.match(msgs[0].text, /ใช้ได้วันละ 167 บาท/);
});

test("dailyAllowance with no budget and no dailyTarget explains how to set one", async () => {
    const store = seeded();
    const msgs = await run(store, text("ใช้ได้วันละเท่าไหร่"), { ask: fakeAsk(ALLOW()) });
    assert.deepEqual(msgs, [{ type: "text", text: MSG.allowanceNoTarget }]);
    assert.equal(store.aiQuotaCalls, 1);
});

test("dailyAllowance when overspent shows no negative numbers", async () => {
    const store = withBudget(seeded(), 500);
    const msgs = await run(store, text("ใช้ได้วันละเท่าไหร่"), { ask: fakeAsk(ALLOW()) });
    assert.deepEqual(msgs, [allowanceAnswer({ target: 500, daysInMonth: 31, daysLeft: 31, spent: 999, remaining: -499, perDay: 0, dailyTarget: null })]);
    assert.match(msgs[0].text, /เกินเป้าไปแล้ว 499 บาท/);
    assert.doesNotMatch(msgs[0].text, /-\d/);
});

test("dailyAllowance needs consent like other questions", async () => {
    const store = withBudget(seeded(), 13000);
    store.consents.delete("u1");
    const ask = fakeAsk(ALLOW());
    const msgs = await run(store, text("ใช้ได้วันละเท่าไหร่"), { ask });
    assert.equal(ask.calls, 0);
    assert.equal(store.aiQuotaCalls, 0);
    assert.deepEqual(msgs, [consentCard()]);
});
