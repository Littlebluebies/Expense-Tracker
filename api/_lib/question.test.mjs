import { test } from "node:test";
import assert from "node:assert/strict";
import { computeAllowance, hasQuestionCue, isStrongQuestion, validateQuestion, sumRows, rankCategories } from "./question.mjs";
import { dayStart, daysBetween } from "./thaiDate.mjs";

const T = "2026-12-01";
const sum = (args) => ({ name: "sumTransactions", args });

test("hasQuestionCue detects questions and ignores entries", () => {
    for (const q of ["เดือนนี้ค่ากินเท่าไหร่", "อาทิตย์นี้ใช้ไปเท่าไร", "ใช้อะไรเยอะสุด", "งบเหลือเท่าไหร่", "เดือนนี้เกินงบไหม", "รายรับเดือนก่อน?", "งบเหลือกี่บาท"])
        assert.equal(hasQuestionCue(q), true, q);
    for (const t of ["ค่าข้าว 50", "จ่ายค่าไฟไปพันสอง", "เหลือเงินทอน 20", "ชาบู 4 คน 1200 หารกัน"])
        assert.equal(hasQuestionCue(t), false, t);
});

test("validateQuestion accepts valid calls", () => {
    assert.deepEqual(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "food" }), T),
        { name: "sumTransactions", from: "2026-11-01", to: "2026-11-30", type: "expense", category: "food" });
    assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense" }), T).category, null);
    assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "" }), T).category, null);
    assert.ok(validateQuestion(sum({ from: "2025-11-29", to: "2026-11-30", type: "expense" }), T)); // 366 วัน ผ่าน
    assert.equal(validateQuestion({ name: "topCategories", args: { from: "2026-11-01", to: "2026-11-30", type: "income" } }, T).name, "topCategories");
    assert.deepEqual(validateQuestion({ name: "budgetStatus", args: {} }, T), { name: "budgetStatus" });
    assert.deepEqual(validateQuestion({ name: "cannotAnswer" }, T), { name: "cannotAnswer" });
});

test("validateQuestion clamps a future to", () => {
    assert.equal(validateQuestion(sum({ from: "2026-12-01", to: "2026-12-31", type: "expense" }), T).to, "2026-12-01");
    assert.equal(validateQuestion(sum({ from: "2026-12-01", to: "2026-12-02", type: "expense" }), T).to, "2026-12-01");
});

test("validateQuestion rejects bad calls without throwing", () => {
    assert.equal(validateQuestion(sum({ from: "2026-12-02", to: "2026-12-31", type: "expense" }), T), null); // from อยู่ในอนาคต
    assert.equal(validateQuestion(sum({ from: "2026-11-30", to: "2026-11-01", type: "expense" }), T), null); // from > to
    assert.equal(validateQuestion(sum({ from: "2025-11-28", to: "2026-11-30", type: "expense" }), T), null); // 367 วัน
    assert.equal(validateQuestion(sum({ from: "2026-02-30", to: "2026-03-01", type: "expense" }), T), null); // วันไม่มีจริง
    assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "salary" }), T), null); // หมวดผิด type
    assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "nope" }), T), null);
    assert.equal(validateQuestion(sum({ from: 20261101, to: "2026-11-30", type: "expense" }), T), null);
    assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "loan" }), T), null);
    assert.equal(validateQuestion(sum(undefined), T), null);
    assert.equal(validateQuestion({ name: "deleteAll", args: {} }, T), null);
    assert.equal(validateQuestion(null, T), null);
    assert.equal(validateQuestion(undefined, T), null);
    assert.equal(validateQuestion("x", T), null);
    assert.equal(validateQuestion(sum(null), T), null);
});

const rows = [
    { type: "expense", amount: 100.25, category: "food" }, { type: "expense", amount: 50, category: "food" },
    { type: "expense", amount: 300, category: "housing" }, { type: "expense", amount: 20, category: "travel" },
    { type: "expense", amount: 10, category: "other" }, { type: "income", amount: 5000, category: "salary" },
];

test("sumRows and rankCategories", () => {
    assert.deepEqual(sumRows(rows, { type: "expense", category: null }), { total: 480.25, count: 5 });
    assert.deepEqual(sumRows(rows, { type: "expense", category: "food" }), { total: 150.25, count: 2 });
    assert.deepEqual(sumRows([], { type: "income", category: null }), { total: 0, count: 0 });
    assert.deepEqual(rankCategories(rows, "expense"), [
        { category: "housing", total: 300 }, { category: "food", total: 150.25 }, { category: "travel", total: 20 }]);
    assert.deepEqual(rankCategories(rows, "income"), [{ category: "salary", total: 5000 }]);
});

test("thaiDate helpers dayStart and daysBetween", () => {
    assert.equal(dayStart("2026-12-01").toISOString(), "2026-11-30T17:00:00.000Z");
    assert.equal(daysBetween("2025-11-30", "2026-11-30"), 365);
});

test("isStrongQuestion: question words win even when the text has a number", () => {
    for (const q of ["2 อาทิตที่แล้วค่ากินทั้งหมดเท่าไหร่", "3 วันที่ผ่านมาใช้ไปเท่าไร", "ปี 2026 ใช้อะไรเยอะสุด", "เดือนนี้ค่ากินกี่บาท"])
        assert.equal(isStrongQuestion(q), true, q);
    for (const t of ["ค่าข้าว 50 ไหม", "ซื้อของ 120?", "งบเหลือ 500", "ค่าข้าว 50", null])
        assert.equal(isStrongQuestion(t), false, String(t));
});

test("isStrongQuestion: a text starting with สรุป is a question", () => {
    for (const q of ["สรุปค่าใช้จ่ายเมื่อวาน", "สรุปค่าใช้จ่ายอาทิตที่แล้ว", "สรุป 2 วันที่แล้ว"])
        assert.equal(isStrongQuestion(q), true, q);
    assert.equal(isStrongQuestion("ค่าสรุปงาน 50"), false);
});

const da = (args) => validateQuestion({ name: "dailyAllowance", args }, T);

test("validateQuestion dailyAllowance accepts no target and a sane number", () => {
    assert.deepEqual(da({}), { name: "dailyAllowance", dailyTarget: null });
    assert.deepEqual(validateQuestion({ name: "dailyAllowance" }, T), { name: "dailyAllowance", dailyTarget: null });
    assert.deepEqual(da({ dailyTarget: null }), { name: "dailyAllowance", dailyTarget: null });
    assert.deepEqual(da({ dailyTarget: 200 }), { name: "dailyAllowance", dailyTarget: 200 });
    assert.deepEqual(da({ dailyTarget: 150.5 }), { name: "dailyAllowance", dailyTarget: 150.5 });
});

test("validateQuestion dailyAllowance rejects weird dailyTarget without throwing", () => {
    for (const v of ["200", -50, NaN, Infinity, 1e9, {}, [], true])
        assert.equal(da({ dailyTarget: v }), null, String(v));
    assert.equal(validateQuestion({ name: "dailyAllowance", args: "x" }, T), null);
});

test("computeAllowance: normal month", () => {
    assert.deepEqual(computeAllowance({ today: "2026-12-18", spent: 4445, budget: 13000, dailyTarget: 200 }),
        { target: 6200, daysInMonth: 31, daysLeft: 14, remaining: 1755, perDay: 125 });
    const b = computeAllowance({ today: "2026-12-18", spent: 4445, budget: 13000, dailyTarget: null });
    assert.deepEqual([b.target, b.remaining, b.perDay], [13000, 8555, 611]);
});

test("computeAllowance: day 1 and last day", () => {
    const first = computeAllowance({ today: "2026-12-01", spent: 0, budget: 0, dailyTarget: 100 });
    assert.deepEqual([first.daysLeft, first.perDay], [31, 100]);
    const last = computeAllowance({ today: "2026-12-31", spent: 3000, budget: 0, dailyTarget: 100 });
    assert.deepEqual([last.daysLeft, last.remaining, last.perDay], [1, 100, 100]);
    assert.equal(computeAllowance({ today: "2026-02-28", spent: 0, budget: 2800, dailyTarget: null }).daysInMonth, 28);
});

test("computeAllowance: overspent never gives negative perDay; no target gives null", () => {
    const o = computeAllowance({ today: "2026-12-18", spent: 4445, budget: 0, dailyTarget: 100 });
    assert.equal(o.remaining, -1345);
    assert.equal(o.perDay, 0);
    assert.equal(computeAllowance({ today: "2026-12-18", spent: 100, budget: 0, dailyTarget: null }), null);
    assert.equal(computeAllowance({ today: "2026-12-18", spent: 100, budget: undefined, dailyTarget: null }), null);
});

test("validateQuestion dailyAllowance treats dailyTarget 0 as not given", () => {
    assert.deepEqual(validateQuestion({ name: "dailyAllowance", args: { dailyTarget: 0 } }, "2026-12-18"), { name: "dailyAllowance", dailyTarget: null });
});

test("isStrongQuestion: daily allowance phrasings without เท่าไหร่", () => {
    for (const q of ["คุมวันละ 200 ใช้ได้วันละ?", "งบต่อวัน 200", "ใช้ได้วันละกี่"]) assert.equal(isStrongQuestion(q), true, q);
    assert.equal(isStrongQuestion("ค่าข้าว 50"), false);
});
