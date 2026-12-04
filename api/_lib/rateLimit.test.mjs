import { test } from "node:test";
import assert from "node:assert/strict";
import { decideQuota, decideAiQuota, decideGlobalAi } from "./rateLimit.mjs";
import { createFakeStore } from "./testing/fakes.mjs";

const limits = { perMinute: 2, perDay: 3 };
const ctx = (minute, today = "2026-10-14") => ({ today, minute, limits });

function runMany(decisions, usage, contexts) {
    for (const c of contexts) {
        const { decision, next } = decideQuota(usage, c);
        decisions.push(decision);
        if (next) usage = next;
    }
    return usage;
}

test("counts per minute: warn once, then silent, then reset next minute", () => {
    const seen = [];
    runMany(seen, undefined, [ctx(1), ctx(1), ctx(1), ctx(1), ctx(2)]);
    assert.deepEqual(seen, ["ok", "ok", "warnMinute", "silent", "ok"]);
});

test("counts per day: warn once, then silent, then reset the next day", () => {
    const seen = [];
    runMany(seen, undefined, [ctx(1), ctx(2), ctx(3), ctx(4), ctx(5), ctx(6, "2026-10-15")]);
    assert.deepEqual(seen, ["ok", "ok", "ok", "warnDay", "silent", "ok"]);
});

test("silent decisions write nothing", () => {
    const usage = { day: "2026-10-14", dayCount: 3, minute: 9, minuteCount: 0, warnedDay: true, warnedMinute: false };
    assert.deepEqual(decideQuota(usage, ctx(9)), { decision: "silent", next: null });
});

test("per-user overrides beat the defaults; 0 suspends the bot", () => {
    assert.equal(decideQuota({ limitPerDay: 0 }, ctx(1)).decision, "warnDay");
    const { next } = decideQuota({ limitPerMinute: 1 }, ctx(1));
    assert.equal(decideQuota(next, ctx(1)).decision, "warnMinute");
    assert.equal(next.limitPerMinute, 1);
});

test("AI quota: allows `limit` calls per day, then refuses until the next day", () => {
    let usage;
    const seen = [];
    for (const today of ["2026-12-01", "2026-12-01", "2026-12-01", "2026-12-02"]) {
        const { ok, next } = decideAiQuota(usage, { today, limit: 2 });
        seen.push(ok);
        if (next) usage = next;
    }
    assert.deepEqual(seen, [true, true, false, true]);
});

test("AI quota keeps the chat counters, and chat quota keeps the AI counters", () => {
    const chat = { day: "2026-12-01", dayCount: 5, minute: 9, minuteCount: 1, warnedDay: false, warnedMinute: false };
    const { next } = decideAiQuota(chat, { today: "2026-12-01", limit: 20 });
    assert.equal(next.dayCount, 5);
    assert.equal(next.aiCount, 1);
    const after = decideQuota(next, { today: "2026-12-01", minute: 9, limits: { perMinute: 20, perDay: 300 } }).next;
    assert.equal(after.aiCount, 1);
});

test("per-user aiLimitPerDay overrides the default; 0 turns AI off", () => {
    assert.equal(decideAiQuota({ aiLimitPerDay: 0 }, { today: "2026-12-01", limit: 20 }).ok, false);
    assert.equal(decideAiQuota({ aiLimitPerDay: 3 }, { today: "2026-12-01", limit: 0 }).ok, true);
});

test("AI quota fails closed when the limit is not a non-negative integer", () => {
    for (const limit of [undefined, NaN, -1, 1.5, "5", null]) {
        assert.equal(decideAiQuota(undefined, { today: "2026-12-01", limit }).ok, false);
    }
    assert.equal(decideAiQuota({ aiLimitPerDay: "x" }, { today: "2026-12-01", limit: 20 }).ok, false);
});

test("decideGlobalAi: new day resets, counts up, stops at the limit", () => {
    assert.deepEqual(decideGlobalAi(undefined, { today: "d1", limit: 2 }), { ok: true, next: { day: "d1", count: 1 } });
    assert.deepEqual(decideGlobalAi({ day: "d0", count: 99 }, { today: "d1", limit: 2 }), { ok: true, next: { day: "d1", count: 1 } });
    assert.deepEqual(decideGlobalAi({ day: "d1", count: 1 }, { today: "d1", limit: 2 }), { ok: true, next: { day: "d1", count: 2 } });
    assert.deepEqual(decideGlobalAi({ day: "d1", count: 2 }, { today: "d1", limit: 2 }), { ok: false, next: null });
});

test("decideGlobalAi: limit 0 disables AI", () => {
    assert.deepEqual(decideGlobalAi(undefined, { today: "d1", limit: 0 }), { ok: false, next: null });
});

test("fake consumeAiQuota: global cap reached -> false and per-user count unchanged", async () => {
    const s = createFakeStore();
    s.globalAi = { day: "d1", count: 1 };
    assert.equal(await s.consumeAiQuota("u1", { today: "d1", limit: 5, globalLimit: 1 }), false);
    assert.equal(s.usage.get("u1")?.aiCount ?? 0, 0);
    assert.deepEqual(s.globalAi, { day: "d1", count: 1 });
});

test("fake consumeAiQuota: per-user cap reached -> false and global counter unchanged", async () => {
    const s = createFakeStore();
    s.usage.set("u1", { aiDay: "d1", aiCount: 1 });
    assert.equal(await s.consumeAiQuota("u1", { today: "d1", limit: 1, globalLimit: 10 }), false);
    assert.equal(s.usage.get("u1").aiCount, 1);
    assert.equal(s.globalAi.count ?? 0, 0);
});

test("fake consumeAiQuota: passes both -> increments both; no globalLimit -> global untouched", async () => {
    const s = createFakeStore();
    assert.equal(await s.consumeAiQuota("u1", { today: "d1", limit: 5, globalLimit: 10 }), true);
    assert.equal(s.usage.get("u1").aiCount, 1);
    assert.deepEqual(s.globalAi, { day: "d1", count: 1 });
    assert.equal(await s.consumeAiQuota("u1", { today: "d1", limit: 5 }), true);
    assert.equal(s.usage.get("u1").aiCount, 2);
    assert.deepEqual(s.globalAi, { day: "d1", count: 1 });
});

test("fake AI consent: null until set, then true/false", async () => {
    const s = createFakeStore();
    assert.equal(await s.getAiConsent("u1"), null);
    await s.setAiConsent("u1", true, new Date(0));
    assert.equal(await s.getAiConsent("u1"), true);
    await s.setAiConsent("u1", false, new Date(0));
    assert.equal(await s.getAiConsent("u1"), false);
});
