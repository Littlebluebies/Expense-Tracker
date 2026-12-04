import { test } from "node:test";
import assert from "node:assert/strict";
import { readLimits, config } from "./config.mjs";

test("readLimits defaults to 20 per minute and 300 per day", () => {
    assert.deepEqual(readLimits({}), { perMinute: 20, perDay: 300, aiPerDay: 20, aiGlobalPerDay: 500 });
});

test("readLimits reads non-negative integers and ignores junk", () => {
    assert.deepEqual(readLimits({ LINE_LIMIT_PER_MINUTE: "5", LINE_LIMIT_PER_DAY: "0" }), { perMinute: 5, perDay: 0, aiPerDay: 20, aiGlobalPerDay: 500 });
    assert.deepEqual(readLimits({ LINE_LIMIT_PER_MINUTE: "abc", LINE_LIMIT_PER_DAY: "-1" }), { perMinute: 20, perDay: 300, aiPerDay: 20, aiGlobalPerDay: 500 });
});

test("readLimits reads the AI daily limit", () => {
    assert.equal(readLimits({}).aiPerDay, 20);
    assert.equal(readLimits({ LINE_AI_LIMIT_PER_DAY: "5" }).aiPerDay, 5);
    assert.equal(readLimits({ LINE_AI_LIMIT_PER_DAY: "0" }).aiPerDay, 0);
});

test("readLimits reads the global AI daily limit (default 500)", () => {
    assert.equal(readLimits({}).aiGlobalPerDay, 500);
    assert.equal(readLimits({ LINE_AI_LIMIT_GLOBAL_PER_DAY: "50" }).aiGlobalPerDay, 50);
    assert.equal(readLimits({ LINE_AI_LIMIT_GLOBAL_PER_DAY: "0" }).aiGlobalPerDay, 0);
    assert.equal(readLimits({ LINE_AI_LIMIT_GLOBAL_PER_DAY: "x" }).aiGlobalPerDay, 500);
});

test("config.gemini returns a null key without throwing and the default model", () => {
    const saved = { k: process.env.GEMINI_API_KEY, m: process.env.GEMINI_MODEL, i: process.env.GEMINI_IMAGE_MODEL };
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    delete process.env.GEMINI_IMAGE_MODEL;
    try {
        assert.deepEqual(config.gemini(), { apiKey: null, model: "gemini-3.5-flash-lite", imageModel: "gemini-3.8-flash" });
        process.env.GEMINI_API_KEY = "k";
        process.env.GEMINI_MODEL = "m";
        process.env.GEMINI_IMAGE_MODEL = "i";
        assert.deepEqual(config.gemini(), { apiKey: "k", model: "m", imageModel: "i" });
    } finally {
        if (saved.k === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved.k;
        if (saved.m === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = saved.m;
        if (saved.i === undefined) delete process.env.GEMINI_IMAGE_MODEL; else process.env.GEMINI_IMAGE_MODEL = saved.i;
    }
});
