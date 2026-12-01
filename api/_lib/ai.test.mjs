import { test } from "node:test";
import assert from "node:assert/strict";
import { createAiParser, validateAiResult, GEMINI_URL } from "./ai.mjs";
import { fakeFetch } from "./testing/fakes.mjs";

const TODAY = "2026-12-01";
const gemini = (obj) => ({ body: { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] } });

test("splits the bill and returns the user's share", async () => {
    const f = fakeFetch({ [GEMINI_URL("m")]: gemini({ date: null, items: [{ note: "ชาบู (หาร 4)", amount: 300, type: "expense", category: "food" }] }) });
    const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl: f, log: () => {} });
    assert.deepEqual(await ai("ชาบู 4 คน 1200 หารกัน", TODAY), { date: null, items: [{ note: "ชาบู (หาร 4)", amount: 300, type: "expense", category: "food" }] });
    assert.equal(f.calls[0].init.headers["x-goog-api-key"], "k");
    assert.equal(f.calls[0].init.method, "POST");
    assert.match(f.calls[0].body, /2026-12-01/);
    const sent = JSON.parse(f.calls[0].body);
    assert.match(sent.systemInstruction.parts[0].text, /5\/11 คือ วัน\/เดือน \(day\/month\)/);
    assert.match(sent.systemInstruction.parts[0].text, /ลบ 543/);
    assert.equal(sent.generationConfig.responseMimeType, "application/json");
    assert.equal(sent.contents[0].parts[0].text, "ชาบู 4 คน 1200 หารกัน");
});

test("returns null on HTTP error, bad JSON, and empty candidates", async () => {
    const cases = [
        { status: 500, body: "boom" },
        { body: { candidates: [{ content: { parts: [{ text: "not json" }] } }] } },
        { body: {} },
    ];
    for (const route of cases) {
        const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl: fakeFetch({ [GEMINI_URL("m")]: route }), log: () => {} });
        assert.equal(await ai("x", TODAY), null);
    }
});

test("returns null when the request times out", async () => {
    const fetchImpl = async () => { throw new DOMException("timeout", "TimeoutError"); };
    const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl, log: () => {} });
    assert.equal(await ai("x", TODAY), null);
});

test("validateAiResult drops bad items and fixes category/type/date", () => {
    const r = validateAiResult({ date: "2026-12-05", items: [
        { note: "x", amount: -5, type: "expense", category: "food" },
        { note: "y", amount: 50, type: "expense", category: "pizza" },
        { note: "z", amount: 80, type: "income", category: "food" },
    ] }, TODAY);
    assert.equal(r.date, null);
    assert.deepEqual(r.items, [
        { note: "y", amount: 50, type: "expense", category: null },
        { note: "z", amount: 80, type: "expense", category: "food" },
    ]);
});

test("validateAiResult rejects more than MAX_ITEMS items", () => {
    const items = Array.from({ length: 11 }, () => ({ note: "a", amount: 1, type: "expense", category: null }));
    assert.equal(validateAiResult({ date: null, items }, TODAY), null);
});

test("validateAiResult rejects non-objects and non-array items", () => {
    for (const raw of [null, undefined, "x", 5, [], { items: "no" }, {}]) assert.equal(validateAiResult(raw, TODAY), null);
});

test("validateAiResult keeps income without a category, trims and caps notes, and checks amounts", () => {
    const r = validateAiResult({ date: "2026-11-30", items: [
        { note: "  เงินพิเศษ  ", amount: 500, type: "income", category: null },
        { note: "a".repeat(150), amount: 10, type: "weird", category: null },
        { note: null, amount: 1e12, type: "expense", category: null },
        { note: "n", amount: "50", type: "expense", category: null },
        { note: "z", amount: 0, type: "expense", category: null },
        null,
    ] }, TODAY);
    assert.equal(r.date, "2026-11-30");
    assert.deepEqual(r.items, [
        { note: "เงินพิเศษ", amount: 500, type: "income", category: null },
        { note: "a".repeat(100), amount: 10, type: "expense", category: null },
    ]);
});

test("validateAiResult nulls malformed or impossible dates and keeps today", () => {
    for (const date of ["2026-02-30", "26-12-01", "tomorrow", 20261201]) assert.equal(validateAiResult({ date, items: [] }, TODAY).date, null);
    assert.deepEqual(validateAiResult({ date: TODAY, items: [] }, TODAY), { date: TODAY, items: [] });
});

test("validateAiResult rounds amounts to 2 decimals and drops ones that round to zero", () => {
    const r = validateAiResult({ date: null, items: [
        { note: "หาร 3", amount: 1000 / 3, type: "expense", category: null },
        { note: "จิ๋ว", amount: 0.001, type: "expense", category: null },
    ] }, TODAY);
    assert.deepEqual(r.items, [{ note: "หาร 3", amount: 333.33, type: "expense", category: null }]);
});

test("logs only status or error name, never text", async () => {
    const logs = [];
    const log = (...a) => logs.push(a);
    const ai500 = createAiParser({ apiKey: "k", model: "m", fetchImpl: fakeFetch({ [GEMINI_URL("m")]: { status: 500, body: "secret" } }), log });
    await ai500("ลับ", TODAY);
    const aiErr = createAiParser({ apiKey: "k", model: "m", fetchImpl: async () => { throw new DOMException("ลับ", "TimeoutError"); }, log });
    await aiErr("ลับ", TODAY);
    assert.deepEqual(logs, [["gemini http", 500], ["gemini error", "TimeoutError"]]);
});

const geminiOk = (obj) => ({ ok: true, status: 200, json: async () => gemini(obj).body });

test("an image is sent as inlineData with the slip prompt and a timeout signal", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init }); return geminiOk({ date: "2026-12-01", items: [{ note: "โอนให้ สมชาย", amount: 250, type: "expense", category: null }] }); };
    const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl, log: () => {} });
    const r = await ai({ image: { bytes: Buffer.from("img"), mimeType: "image/jpeg" } }, TODAY);
    assert.deepEqual(r, { date: "2026-12-01", items: [{ note: "โอนให้ สมชาย", amount: 250, type: "expense", category: null }] });
    const sent = JSON.parse(calls[0].init.body);
    assert.deepEqual(sent.contents[0].parts[0].inlineData, { mimeType: "image/jpeg", data: Buffer.from("img").toString("base64") });
    assert.equal(sent.contents[0].parts.length, 1);
    assert.match(sent.systemInstruction.parts[0].text, /สลิป/);
    assert.match(sent.systemInstruction.parts[0].text, /โอนให้/);
    assert.match(sent.systemInstruction.parts[0].text, /2026-12-01/);
    assert.equal(sent.generationConfig.responseMimeType, "application/json");
    assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("an image request uses imageTimeoutMs, text keeps timeoutMs", async () => {
    const fetchImpl = (url, init) => new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve(geminiOk({ date: null, items: [{ note: "ร้าน", amount: 10, type: "expense", category: null }] })), 20);
        init.signal.addEventListener("abort", () => { clearTimeout(t); reject(init.signal.reason); });
    });
    const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl, timeoutMs: 1, imageTimeoutMs: 10000, log: () => {} });
    assert.equal(await ai("ค่าข้าว 50", TODAY), null);
    assert.notEqual(await ai({ image: { bytes: Buffer.from("img"), mimeType: "image/png" } }, TODAY), null);
});

test("text input still works exactly as before", async () => {
    const f = fakeFetch({ [GEMINI_URL("m")]: gemini({ date: null, items: [] }) });
    const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl: f, log: () => {} });
    await ai("จ่ายค่าไฟไปพันสอง", TODAY);
    const sent = JSON.parse(f.calls[0].body);
    assert.equal(sent.contents[0].parts[0].text, "จ่ายค่าไฟไปพันสอง");
    assert.equal(sent.contents[0].parts[0].inlineData, undefined);
    assert.doesNotMatch(sent.systemInstruction.parts[0].text, /สลิป/);
});

// ---------- โมเดลสำหรับรูป + สำรองด้วยโมเดลข้อความ ----------
const IMG = { image: { bytes: Buffer.from("img"), mimeType: "image/jpeg" } };
const SLIP = { date: "2026-12-01", items: [{ note: "โอนให้ สมชาย", amount: 75, type: "expense", category: null }] };

test("an image goes to imageModel with low thinking; text stays on model without it", async () => {
    const f = fakeFetch({ [GEMINI_URL("img")]: gemini(SLIP), [GEMINI_URL("txt")]: gemini({ date: null, items: [] }) });
    const ai = createAiParser({ apiKey: "k", model: "txt", imageModel: "img", fetchImpl: f, log: () => {} });
    assert.deepEqual(await ai(IMG, TODAY), SLIP);
    await ai("ค่าข้าว 50", TODAY);
    assert.deepEqual(f.calls.map((c) => c.url), [GEMINI_URL("img"), GEMINI_URL("txt")]);
    assert.deepEqual(JSON.parse(f.calls[0].body).generationConfig.thinkingConfig, { thinkingLevel: "low" });
    assert.equal(JSON.parse(f.calls[1].body).generationConfig.thinkingConfig, undefined);
});

test("an image falls back to model when imageModel fails (503, 400, timeout)", async () => {
    for (const fail of [{ status: 503, body: "busy" }, { status: 400, body: "bad" }, "timeout"]) {
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push({ url, body: JSON.parse(init.body) });
            if (url === GEMINI_URL("img")) {
                if (fail === "timeout") throw new DOMException("t", "TimeoutError");
                return new Response(fail.body, { status: fail.status });
            }
            return geminiOk(SLIP);
        };
        const ai = createAiParser({ apiKey: "k", model: "txt", imageModel: "img", fetchImpl, log: () => {} });
        assert.deepEqual(await ai(IMG, TODAY), SLIP, String(fail.status ?? fail));
        assert.deepEqual(calls.map((c) => c.url), [GEMINI_URL("img"), GEMINI_URL("txt")]);
        assert.ok(calls[1].body.contents[0].parts[0].inlineData, "fallback still sends the image");
        assert.equal(calls[1].body.generationConfig.thinkingConfig, undefined);
    }
});

test("an image the imageModel reads as not-a-slip (items []) does not fall back", async () => {
    const f = fakeFetch({ [GEMINI_URL("img")]: gemini({ date: null, items: [] }), [GEMINI_URL("txt")]: gemini(SLIP) });
    const ai = createAiParser({ apiKey: "k", model: "txt", imageModel: "img", fetchImpl: f, log: () => {} });
    assert.deepEqual(await ai(IMG, TODAY), { date: null, items: [] });
    assert.equal(f.calls.length, 1);
});
