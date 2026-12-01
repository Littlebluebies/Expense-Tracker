import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MAX_IMAGE_BYTES, fetchContent, replyMessage, startLoading, verifySignature } from "./lineApi.mjs";
import { fakeFetch } from "./testing/fakes.mjs";

const REPLY = "https://api.line.me/v2/bot/message/reply";
const sign = (body, secret) => createHmac("sha256", secret).update(body).digest("base64");

test("verifySignature accepts LINE's HMAC and rejects anything else", () => {
    const body = Buffer.from('{"events":[{"message":{"text":"ค่าข้าว 50"}}]}');
    assert.equal(verifySignature(body, sign(body, "sec"), "sec"), true);
    assert.equal(verifySignature(body, sign(body, "other"), "sec"), false);
    assert.equal(verifySignature(Buffer.from("{}"), sign(body, "sec"), "sec"), false);
    assert.equal(verifySignature(body, null, "sec"), false);
    assert.equal(verifySignature(body, "short", "sec"), false);
});

test("replyMessage posts JSON with the bearer token and skips empty replies", async () => {
    const f = fakeFetch({ [REPLY]: { body: {} } });
    await replyMessage("rt", [], "tok", f);
    assert.equal(f.calls.length, 0);
    await replyMessage("rt", [{ type: "text", text: "hi" }], "tok", f);
    assert.equal(f.calls[0].init.method, "POST");
    assert.equal(f.calls[0].init.headers.Authorization, "Bearer tok");
    assert.equal(f.calls[0].init.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(f.calls[0].body), { replyToken: "rt", messages: [{ type: "text", text: "hi" }] });
});

test("replyMessage throws when LINE rejects the reply", async () => {
    const f = fakeFetch({ [REPLY]: { status: 400, body: { message: "Invalid reply token" } } });
    await assert.rejects(replyMessage("rt", [{ type: "text", text: "hi" }], "tok", f), /400/);
});

test("fetchContent gets the image bytes and type with the bearer token", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const calls = [];
    const f = async (url, init) => {
        calls.push({ url, init });
        return new Response(png, { status: 200, headers: { "Content-Type": "image/png" } });
    };
    const out = await fetchContent("m1", "tok", f);
    assert.equal(calls[0].url, "https://api-data.line.me/v2/bot/message/m1/content");
    assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
    assert.deepEqual(out.bytes, png);
    assert.equal(out.mimeType, "image/png");
    const noType = await fetchContent("m1", "tok", async () => new Response(png, { status: 200 }));
    assert.equal(noType.mimeType, "image/jpeg");
});

test("fetchContent returns null on HTTP error, thrown fetch, or a body over 5 MB", async () => {
    assert.equal(await fetchContent("m", "t", async () => new Response("no", { status: 404 })), null);
    assert.equal(await fetchContent("m", "t", async () => { throw new Error("boom"); }), null);
    const big = { status: 200, headers: { "Content-Type": "image/jpeg", "Content-Length": "6000000" } };
    assert.equal(await fetchContent("m", "t", async () => new Response(Buffer.alloc(10), big)), null);
    const noLen = async () => new Response(Buffer.alloc(MAX_IMAGE_BYTES + 1), { status: 200, headers: { "Content-Type": "image/jpeg" } });
    assert.equal(await fetchContent("m", "t", noLen), null);
});

test("fetchContent passes an abort signal and returns null on timeout", async () => {
    let seen;
    const hang = (url, init) => new Promise((_, reject) => {
        seen = init.signal;
        init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
    const keepAlive = setTimeout(() => {}, 1000); // AbortSignal.timeout ไม่ค้าง event loop
    assert.equal(await fetchContent("m", "t", hang, 20), null);
    clearTimeout(keepAlive);
    assert.ok(seen instanceof AbortSignal);
});

test("fetchContent returns null on an empty body", async () => {
    assert.equal(await fetchContent("m", "t", async () => new Response(Buffer.alloc(0), { status: 200 })), null);
});

test("startLoading posts the chat id and never throws", async () => {
    const calls = [];
    await startLoading("U1", "tok", async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 202 }); });
    assert.equal(calls[0].url, "https://api.line.me/v2/bot/chat/loading/start");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
    assert.deepEqual(JSON.parse(calls[0].init.body), { chatId: "U1", loadingSeconds: 20 });
    assert.equal(await startLoading("U1", "tok", async () => { throw new Error("boom"); }), undefined);
    assert.equal(await startLoading("U1", "tok", async () => new Response("bad", { status: 400 })), undefined);
});
