import { test } from "node:test";
import assert from "node:assert/strict";
import { createAiQuestion, buildQuestionPrompt, QUESTION_FUNCTIONS, GEMINI_URL } from "./ai.mjs";
import { CATEGORIES } from "./categories.mjs";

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
    assert.deepEqual(body.tools[0].functionDeclarations.map((f) => f.name), ["sumTransactions", "topCategories", "budgetStatus", "cannotAnswer"]);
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
