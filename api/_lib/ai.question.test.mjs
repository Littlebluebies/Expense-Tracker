import { test } from "node:test";
import assert from "node:assert/strict";
import { createAiQuestion, buildQuestionPrompt, QUESTION_FUNCTIONS, GEMINI_URL } from "./ai.mjs";
import { CATEGORIES } from "./categories.mjs";
import { validateQuestion } from "./question.mjs";

const TODAY = "2026-12-01";
const reply = (parts) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts } }] }) });
const mk = (res, calls = []) => {
    const fetchImpl = async (url, init) => {
        calls.push({ url, init });
        if (res instanceof Error) throw res;
        return res;
    };
    return fetchImpl;
};

test("returns the functionCall and sends a well-formed request", async () => {
    const calls = [];
    const logs = [];
    const args = { from: "2026-12-01", to: "2026-12-01", type: "expense" };
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk(reply([{ functionCall: { name: "sumTransactions", args } }]), calls), log: (...a) => logs.push(a) });
    assert.deepEqual(await ask("วันนี้ใช้เท่าไหร่", TODAY), { name: "sumTransactions", args });
    const body = JSON.parse(calls[0].init.body);
    assert.equal(calls[0].url, GEMINI_URL("m"));
    assert.ok(calls[0].url.includes("m"));
    assert.equal(calls[0].init.headers["x-goog-api-key"], "k");
    assert.deepEqual(body.tools[0].functionDeclarations.map((f) => f.name), ["sumTransactions", "topCategories", "budgetStatus", "dailyAllowance", "cannotAnswer"]);
    assert.deepEqual(body.toolConfig, { functionCallingConfig: { mode: "ANY" } });
    assert.equal(body.contents[0].parts[0].text, "วันนี้ใช้เท่าไหร่");
    assert.equal(body.generationConfig?.responseSchema, undefined);
    assert.deepEqual(logs, []);
});

test("finds a functionCall after a text part", async () => {
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk(reply([{ text: "hi" }, { functionCall: { name: "budgetStatus", args: {} }, thoughtSignature: "x" }])), log: () => {} });
    assert.deepEqual(await ask("งบ", TODAY), { name: "budgetStatus", args: {} });
});

test("defaults args to {} when absent", async () => {
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk(reply([{ functionCall: { name: "cannotAnswer" } }])), log: () => {} });
    assert.deepEqual(await ask("x", TODAY), { name: "cannotAnswer", args: {} });
});

test("returns null without a functionCall", async () => {
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk(reply([{ text: "no" }])), log: () => {} });
    assert.equal(await ask("x", TODAY), null);
});

test("HTTP error -> null and logs status", async () => {
    const logs = [];
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk({ ok: false, status: 503 }), log: (...a) => logs.push(a) });
    assert.equal(await ask("x", TODAY), null);
    assert.deepEqual(logs, [["gemini http", 503]]);
});

test("bad JSON -> null and logs error name", async () => {
    const logs = [];
    const res = { ok: true, status: 200, json: async () => { throw new SyntaxError("bad"); } };
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk(res), log: (...a) => logs.push(a) });
    assert.equal(await ask("x", TODAY), null);
    assert.deepEqual(logs, [["gemini error", "SyntaxError"]]);
});

test("timeout -> null and logs TimeoutError", async () => {
    const logs = [];
    const ask = createAiQuestion({ apiKey: "k", model: "m", fetchImpl: mk(new DOMException("t", "TimeoutError")), log: (...a) => logs.push(a) });
    assert.equal(await ask("x", TODAY), null);
    assert.deepEqual(logs, [["gemini error", "TimeoutError"]]);
});

test("buildQuestionPrompt contains date, weekday, categories and function names", () => {
    const p = buildQuestionPrompt(TODAY);
    for (const s of ["2026-12-01", "วันอังคาร", "food: อาหาร/เครื่องดื่ม", "cannotAnswer", "budgetStatus"]) assert.ok(p.includes(s), s);
});

test("sumTransactions declaration schema", () => {
    const d = QUESTION_FUNCTIONS.find((f) => f.name === "sumTransactions");
    assert.deepEqual(d.parameters.required, ["from", "to", "type"]);
    assert.deepEqual(d.parameters.properties.type.enum, ["expense", "income"]);
    assert.deepEqual(d.parameters.properties.category.enum, CATEGORIES.map((c) => c.key));
});

const decl = (name) => QUESTION_FUNCTIONS.find((f) => f.name === name);

test("topCategories declares type (expense/income) as required", () => {
    const p = decl("topCategories").parameters;
    assert.deepEqual(p.required, ["from", "to", "type"]);
    assert.deepEqual(p.properties.type.enum, ["expense", "income"]);
});

test("args built from each declaration's required props pass validateQuestion", () => {
    const sample = { from: "2026-11-01", to: "2026-11-30", type: "expense" };
    for (const name of ["sumTransactions", "topCategories"]) {
        const args = Object.fromEntries(decl(name).parameters.required.map((k) => [k, sample[k]]));
        assert.notEqual(validateQuestion({ name, args }, "2026-12-01"), null, name);
    }
    for (const name of ["budgetStatus", "dailyAllowance", "cannotAnswer"]) assert.notEqual(validateQuestion({ name, args: {} }, "2026-12-01"), null, name);
});

test("question prompt has a rule for named months without a year", () => {
    assert.match(buildQuestionPrompt("2026-12-01"), /ครั้งล่าสุดที่ไม่เกินวันนี้/);
});

test("question prompt gives concrete computed ranges", () => {
    const p = buildQuestionPrompt("2026-12-01");
    for (const l of ["- วันนี้ = 2026-12-01", "- เมื่อวาน = 2026-11-30", "- อาทิตย์นี้ = 2026-11-30 ถึง 2026-12-01",
        "- อาทิตย์ก่อน / อาทิตย์ที่แล้ว / สัปดาห์ที่แล้ว (ไม่มีตัวเลข) = 2026-11-23 ถึง 2026-11-29", "- เดือนนี้ = 2026-12-01 ถึง 2026-12-01", "- เดือนก่อน = 2026-11-01 ถึง 2026-11-30",
        "- ไม่ระบุช่วงเวลา = เดือนนี้", "- to ต้องไม่เกินวันนี้"]) assert.ok(p.includes(l), l);
    const sun = buildQuestionPrompt("2026-12-06");
    assert.ok(sun.includes("อาทิตย์นี้ = 2026-11-30 ถึง 2026-12-06"));
    assert.ok(sun.includes("สัปดาห์ที่แล้ว (ไม่มีตัวเลข) = 2026-11-23 ถึง 2026-11-29"));
    assert.ok(buildQuestionPrompt("2027-01-15").includes("เดือนก่อน = 2026-12-01 ถึง 2026-12-31"));
    assert.ok(buildQuestionPrompt("2026-03-02").includes("เดือนก่อน = 2026-02-01 ถึง 2026-02-28"));
});

test("prompt gives code-computed rolling ranges for N days/weeks back", () => {
    const p = buildQuestionPrompt("2026-12-01");
    assert.ok(p.includes("7 วันที่ผ่านมา = 2026-11-25 ถึง 2026-12-01"));
    assert.ok(p.includes("2 อาทิตย์ที่ผ่านมา = 2026-11-18 ถึง 2026-12-01"));
});

test("prompt maps อาทิตย์ที่แล้ว and เมื่อวานซืน to concrete ranges", () => {
    const p = buildQuestionPrompt("2026-12-04");
    assert.ok(p.includes("อาทิตย์ก่อน / อาทิตย์ที่แล้ว / สัปดาห์ที่แล้ว (ไม่มีตัวเลข) = 2026-11-23 ถึง 2026-11-29"));
    assert.ok(p.includes("เมื่อวานซืน = 2026-12-02"));
    assert.ok(p.includes("สรุป"));
});

test("dailyAllowance declaration: optional nullable NUMBER dailyTarget, rule in prompt", () => {
    const d = QUESTION_FUNCTIONS.find((f) => f.name === "dailyAllowance");
    assert.deepEqual(d.parameters.properties.dailyTarget.type, "NUMBER");
    assert.equal(d.parameters.properties.dailyTarget.nullable, true);
    assert.ok(!d.parameters.required);
    assert.ok(buildQuestionPrompt("2026-12-01").includes("dailyAllowance"));
});

test("prompt separates per-day questions from budgetStatus and guides dailyTarget", () => {
    const p = buildQuestionPrompt("2026-12-18");
    assert.ok(p.includes("วันละ หรือ ต่อวัน -> dailyAllowance แม้มีคำว่างบ"));
    assert.ok(p.includes("งบเหลือเท่าไหร่ / ใช้ไปกี่ % ของเดือน (ไม่ใช่ต่อวัน) -> budgetStatus"));
    assert.ok(p.includes("ไม่เกินวันละ 200 -> dailyTarget 200"));
    const d = QUESTION_FUNCTIONS.find((f) => f.name === "dailyAllowance");
    assert.match(d.parameters.properties.dailyTarget.description, /ยอดทั้งเดือนให้เว้นไว้/);
});
