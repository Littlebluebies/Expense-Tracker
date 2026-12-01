# AI ช่วยอ่านข้อความในบอท LINE — แผนการลงมือ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** เมื่อ parser แบบกฎอ่านข้อความไม่ออกหรือมีข้อความท้ายที่ถูกตัดทิ้ง ให้ส่งข้อความนั้นให้ Gemini อ่าน แล้วใช้ผลที่ตรวจแล้วใน flow draft เดิม

**Architecture:** โมดูลใหม่ `api/_lib/ai.mjs` มีหน้าที่เรียก Gemini REST ด้วย `fetch` แล้วตรวจผล `bot.mjs` รับ AI เป็น dependency `deps.ai` ถ้าไม่มีก็ทำงานเหมือนเดิม โควตา AI ต่อวันเก็บในเอกสาร `lineUsage/{uid}` เดิม ตัดสินด้วยฟังก์ชัน pure ใน `rateLimit.mjs`

**Tech Stack:** Node 24 · `node:test` · Gemini API `generateContent` (REST, structured output) · ไม่เพิ่ม dependency

**Spec:** `docs/superpowers/specs/2026-12-01-line-ai-parser-fallback-design.md`

## Global Constraints

- ไม่เพิ่ม dependency ใช้ `fetch` และ `AbortSignal.timeout` ของ Node
- ใช้ LINE **reply** อย่างเดียว ห้ามใช้ push
- ไม่ log ข้อความของผู้ใช้หรือผลจาก AI
- ตรวจผลจาก AI ด้วยค่าเดียวกับ parser: `MAX_ITEMS` = 10, `MAX_AMOUNT` = 1,000,000,000, `MAX_NOTE` = 100 (import จาก `parse.mjs` ห้ามเขียนตัวเลขซ้ำ)
- โควตา AI เริ่มต้น **20 ครั้งต่อคนต่อวัน** (env `LINE_AI_LIMIT_PER_DAY`) และ timeout **8000 ms**
- โมเดลเริ่มต้น `gemini-3.5-flash-lite` (env `GEMINI_MODEL`) ถ้าไม่มี `GEMINI_API_KEY` ให้ปิด AI โดยไม่ throw
- "วันนี้" คิดตามเวลา Asia/Bangkok (`bangkokYmd`)
- เทสต์: `npm run test:server` ต้องผ่าน (ยกเว้น `deps.test.mjs` บนเครื่องที่ไม่มี `node_modules`) และต้องรัน `npm run build` ผ่านก่อน push เพราะ build ใช้ `CI=true`
- commit ในชื่อ `Thanakorn Pengklin <112630087+Littlebluebies@users.noreply.github.com>` ห้ามมี trailer ของ Claude

## Review Focus

1. **การเขียน `lineUsage` ทับกัน:** `consumeQuota` ใช้ `tx.set(ref, next)` แทนเอกสารทั้งก้อน ดังนั้นตัวตัดสินทั้งสองตัวต้อง spread ค่าเดิมไว้ ไม่งั้นตัวนับของอีกฝั่งจะหาย → เทสต์ใน Task 1
2. **Gemini ตอบ HTTP 200 แต่ไม่มี candidates หรือ text ไม่ใช่ JSON** (เช่น โดน safety block) → ต้องคืน `null` ไม่ throw → เทสต์ใน Task 2
3. **AI คืนรายการที่ตรวจแล้วเหลือ 0 รายการ ทั้งที่กฎมีรายการอยู่** (เช่น "ค่าข้าว 50 ครับ") → ต้องใช้ผลของกฎ ห้ามตอบวิธีใช้ → เทสต์ใน Task 3
4. **LINE ส่ง event ซ้ำ (message id เดิม):** ห้ามเรียก AI ซ้ำแล้วกินโควตา หรือถ้าเรียกซ้ำ draft ก็ต้องไม่ถูกสร้างซ้ำ → เทสต์ใน Task 3 (ยืนยันว่า `createDraft` ยังกันซ้ำได้)
5. **AI ส่ง `type: "income"` มากับหมวดรายจ่าย** → ให้ `type` ยึดตามหมวดเสมอ → เทสต์ใน Task 2

---

### Task 1: โควตา AI ต่อวัน

**Files:**
- Modify: `api/_lib/rateLimit.mjs`, `api/_lib/store.mjs` (เพิ่มเมธอดถัดจาก `consumeQuota`), `api/_lib/testing/fakes.mjs`, `api/_lib/config.mjs`
- Test: `api/_lib/rateLimit.test.mjs`, `api/_lib/config.test.mjs`

**Interfaces:**
- Produces:
  - `decideAiQuota(usage, { today, limit }) -> { ok: boolean, next: object|null }` ใช้ field `aiDay`, `aiCount` และค่า `aiLimitPerDay` ในเอกสาร (ถ้ามี) จะชนะ `limit`
  - `store.consumeAiQuota(uid, { today, limit }) -> Promise<boolean>` (ใช้ transaction แบบเดียวกับ `consumeQuota`)
  - `readLimits()` คืนเพิ่ม `aiPerDay` (ค่าเริ่มต้น 20 จาก `LINE_AI_LIMIT_PER_DAY`)

- [ ] **Step 1: เขียนเทสต์ที่ fail ใน `rateLimit.test.mjs`**

```js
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
});
```

ใน `config.test.mjs` เพิ่ม assert ว่า `readLimits({}).aiPerDay === 20` และ `readLimits({ LINE_AI_LIMIT_PER_DAY: "5" }).aiPerDay === 5`

- [ ] **Step 2: รัน `npm run test:server` → FAIL (`decideAiQuota` is not exported)**
- [ ] **Step 3: เขียน `decideAiQuota` ใน `rateLimit.mjs`, เพิ่ม `consumeAiQuota` ใน `store.mjs` และ `createFakeStore` (ฝั่ง fake ให้นับ `s.aiQuotaCalls` ด้วย) และเพิ่ม `aiPerDay` ใน `readLimits`**
- [ ] **Step 4: รัน `npm run test:server` → PASS**
- [ ] **Step 5: Commit** `git commit -m "Add a daily AI call quota per LINE user"`

---

### Task 2: `ai.mjs` — เรียก Gemini และตรวจผล

**Files:**
- Create: `api/_lib/ai.mjs`
- Test: `api/_lib/ai.test.mjs`

**Interfaces:**
- Consumes: `MAX_ITEMS`, `MAX_AMOUNT`, `MAX_NOTE` จาก `parse.mjs`; `CATEGORIES`, `isCategory`, `typeOf` จาก `categories.mjs`; `isValidYmd` จาก `thaiDate.mjs`
- Produces:
  - `validateAiResult(raw, today) -> { date: string|null, items: Array<{note, amount, type, category}> } | null` คืน `null` เมื่อ `raw` ไม่ใช่ object, `items` ไม่ใช่ array หรือมีเกิน `MAX_ITEMS` ถ้าเหลือ 0 รายการให้คืน object ที่ `items: []` (ฝั่ง bot จะเป็นคนตัดสินต่อ)
  - `createAiParser({ apiKey, model, fetchImpl = fetch, timeoutMs = 8000 }) -> (text, today) => Promise<result | null>` คืน `null` เมื่อเกิด error ใด ๆ (HTTP ไม่ ok, timeout, JSON เสีย, ไม่มี candidates) **ห้าม throw**
  - `GEMINI_URL(model)` = `` `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent` ``

กติกาการตรวจผลแต่ละรายการ (ตาม spec ข้อ 5):
- ทิ้งรายการที่ `amount` ไม่ใช่ finite number, ≤ 0 หรือ > `MAX_AMOUNT`
- `category` ไม่ผ่าน `isCategory` ให้เป็น `null`
- `type` = `typeOf(category)` ถ้ามีหมวด ถ้าไม่มีหมวดให้ใช้ `"income"` เฉพาะตอน AI ส่ง `"income"` มา นอกนั้นเป็น `"expense"`
- `note` = `String(note ?? "").trim().slice(0, MAX_NOTE)`
- `date` ต้องตรงรูปแบบ `YYYY-MM-DD`, ผ่าน `isValidYmd` และ ≤ `today` ไม่งั้นเป็น `null`

Request ที่ส่ง: `POST GEMINI_URL(model)` header `x-goog-api-key: apiKey` และ `Content-Type: application/json` body ประกอบด้วย `systemInstruction` (prompt), `contents: [{ role: "user", parts: [{ text }] }]` และ `generationConfig: { responseMimeType: "application/json", responseSchema }` ใส่ `signal: AbortSignal.timeout(timeoutMs)` อ่านผลจาก `candidates[0].content.parts[0].text` แล้ว `JSON.parse` (ตรวจรูปแบบ request กับเอกสาร Gemini ปัจจุบันก่อนเขียน)

prompt (ภาษาไทย) ต้องบอก: วันนี้คือ `today`, รายชื่อ key หมวดพร้อม label จาก `CATEGORIES`, ถ้าหารกันให้ใช้ส่วนของผู้ใช้, ตัวเลขที่เขียนเป็นคำให้แปลงเป็นตัวเลข ("พันสอง" = 1200), ไม่แน่ใจหมวดให้ใส่ null, ข้อความที่ไม่ใช่รายการเงินให้คืน `items: []`, และ date ใส่เฉพาะเมื่อข้อความระบุวัน

- [ ] **Step 1: เขียนเทสต์ที่ fail ใน `ai.test.mjs`** (ใช้ `fakeFetch` จาก `testing/fakes.mjs` โดย route = `GEMINI_URL("m")`)

```js
const TODAY = "2026-12-01";
const gemini = (obj) => ({ body: { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] } });

test("splits the bill and returns the user's share", async () => {
    const f = fakeFetch({ [GEMINI_URL("m")]: gemini({ date: null, items: [{ note: "ชาบู (หาร 4)", amount: 300, type: "expense", category: "food" }] }) });
    const ai = createAiParser({ apiKey: "k", model: "m", fetchImpl: f });
    assert.deepEqual(await ai("ชาบู 4 คน 1200 หารกัน", TODAY), { date: null, items: [{ note: "ชาบู (หาร 4)", amount: 300, type: "expense", category: "food" }] });
    assert.equal(f.calls[0].init.headers["x-goog-api-key"], "k");
    assert.match(f.calls[0].body, /2026-12-01/);
});

test("returns null on HTTP error, bad JSON, and empty candidates", async () => { /* 3 กรณี: status 500, text "not json", body {} → null ทุกกรณี */ });
test("returns null when the request times out", async () => { /* fetchImpl ที่ reject ด้วย DOMException("TimeoutError") → null */ });

test("validateAiResult drops bad items and fixes category/type/date", () => {
    const r = validateAiResult({ date: "2026-12-05", items: [
        { note: "x", amount: -5, type: "expense", category: "food" },
        { note: "y", amount: 50, type: "expense", category: "pizza" },
        { note: "z", amount: 80, type: "income", category: "food" },
    ] }, TODAY);
    assert.equal(r.date, null);                       // วันในอนาคต
    assert.deepEqual(r.items, [
        { note: "y", amount: 50, type: "expense", category: null },
        { note: "z", amount: 80, type: "expense", category: "food" }, // type ยึดตามหมวด
    ]);
});
test("validateAiResult rejects more than MAX_ITEMS items", () => { /* 11 รายการ → null */ });
```

- [ ] **Step 2: รัน `npm run test:server` → FAIL (module not found)**
- [ ] **Step 3: เขียน `ai.mjs` ตาม Interfaces**
- [ ] **Step 4: รัน `npm run test:server` → PASS**
- [ ] **Step 5: Commit** `git commit -m "Add Gemini parser with result validation"`

---

### Task 3: ต่อ AI เข้ากับ `onText` และบรรทัด "อ่านด้วย AI" บนการ์ด

**Files:**
- Modify: `api/_lib/bot.mjs` (`onText`), `api/_lib/messages.mjs` (`dateCard`, `summaryCard`)
- Test: สร้าง `api/_lib/bot.ai.test.mjs` (ใช้ helper แบบเดียวกับ `bot.test.mjs`)

**Interfaces:**
- Consumes: `deps.ai: (text, today) => Promise<{date, items} | null>` (จาก Task 2), `store.consumeAiQuota` และ `limits.aiPerDay` (จาก Task 1)
- Produces: draft มี field `source: "ai"` เมื่อใช้ผลจาก AI (ถ้าไม่ได้ใช้ AI ให้ไม่มี field นี้), ข้อความ `MSG.readByAi` = `"อ่านด้วย AI · ตรวจยอดก่อนนะ"`

ตรรกะใน `onText` หลัง `parseMessage` และหลังเช็ก `parsed.error`:

```
needsAi = deps.ai && (parsed.items.length === 0 || parsed.ignored)
if needsAi && await store.consumeAiQuota(uid, { today, limit: limits.aiPerDay }):
    r = await deps.ai(text, today)
    if r && r.items.length: parsed = { date: r.date, items: r.items, ignored: null }; source = "ai"
```

จากนั้นใช้ `parsed` ต่อเหมือนเดิม (ไม่มีรายการ → วิธีใช้, ไม่มีวัน → `dateCard`) รายการจาก AI ที่ `category: null` จะเข้า flow ถามหมวดเดิมเอง ให้ย้าย `deleteExpiredDrafts` และ `createDraft` ไว้เหมือนเดิม

- [ ] **Step 1: เขียนเทสต์ที่ fail ใน `bot.ai.test.mjs`**

```js
// fakeAi(result) คืนฟังก์ชันที่นับจำนวนครั้งที่ถูกเรียกใน .calls
test("rules-confident text never calls AI", async () => { /* "ค่าข้าว 50" → ai.calls === 0, store.aiQuotaCalls === 0 */ });
test("no amount found → AI items go into a draft marked source ai, with the AI line on the date card", async () => {
    /* "จ่ายค่าไฟไปพันสอง", ai คืน {date:null, items:[{note:"ค่าไฟ",amount:1200,type:"expense",category:"bills"}]}
       → draft.source === "ai", draft.items[0].amount === 1200, str(msgs) match /อ่านด้วย AI/ */
});
test("ignored tail calls AI and replaces the rule result", async () => { /* "ชาบู 1200 หารกัน" + ai คืน 300 → draft.items[0].amount === 300, draft.ignored === null */ });
test("AI null or empty falls back to the rule result", async () => {
    /* "ค่าข้าว 50 ครับ" + ai คืน null → draft.items[0].amount === 50, ไม่มี source; ทำซ้ำกับ ai คืน {date:null, items:[]} */
});
test("AI quota exhausted: AI is not called and rules are used", async () => { /* limits.aiPerDay = 0 → ai.calls === 0 */ });
test("AI date is used without asking", async () => { /* ai คืน date "2026-11-30" → บันทึกเลย ได้ summaryCard ที่มี /อ่านด้วย AI/ และ txs.size === 1 */ });
test("no deps.ai: behaves exactly as before", async () => { /* "จ่ายค่าไฟไปพันสอง" → help message */ });
test("redelivered event with the same message id creates no second draft", async () => { /* run ซ้ำ id เดิม → ครั้งที่สองคืน [] และ drafts.size === 1 */ });
```

- [ ] **Step 2: รัน `npm run test:server` → FAIL**
- [ ] **Step 3: แก้ `onText` ตาม pseudo-code และให้ `dateCard`/`summaryCard` เพิ่ม `text(MSG.readByAi, { size: "xs", color: MUTED })` ต่อจาก `ignoredLine` เมื่อ `draft.source === "ai"`**
- [ ] **Step 4: รัน `npm run test:server` → PASS (เทสต์เดิมใน `bot.test.mjs` และ `bot.postback.test.mjs` ต้องผ่านโดยไม่แก้)**
- [ ] **Step 5: Commit** `git commit -m "Use AI when the rule parser is unsure about a LINE message"`

---

### Task 4: ต่อสาย env, เอกสาร README และตรวจ build

**Files:**
- Modify: `api/_lib/config.mjs`, `api/_lib/webhookRoute.mjs`, `api/line/webhook.mjs`, `README.md`
- Test: `api/_lib/webhookRoute.test.mjs`, `api/_lib/config.test.mjs`

**Interfaces:**
- Consumes: `createAiParser` (Task 2)
- Produces:
  - `config.gemini() -> { apiKey: string|null, model: string }` (ไม่ throw ถ้าไม่มี key)
  - `createWebhookHandler({ ..., ai = null })` ส่ง `ai` เข้า `handleEvent` deps
  - `webhook.mjs` สร้าง `ai = apiKey ? createAiParser({ apiKey, model }) : null`

- [ ] **Step 1: เขียนเทสต์ที่ fail:** `config.test.mjs` ตรวจว่า `GEMINI_API_KEY` ว่าง → `apiKey === null` และ `model === "gemini-3.5-flash-lite"` ส่วน `webhookRoute.test.mjs` ส่ง `ai` ปลอมเข้า handler แล้วส่งข้อความ "จ่ายค่าไฟไปพันสอง" แบบ signed request (ทำแบบเดียวกับเทสต์ที่มีอยู่) → ai ถูกเรียก 1 ครั้ง
- [ ] **Step 2: รัน `npm run test:server` → FAIL**
- [ ] **Step 3: เขียนโค้ดตาม Interfaces** (`config.gemini` อ่าน `GEMINI_API_KEY`, `GEMINI_MODEL`)
- [ ] **Step 4: รัน `npm run test:server` → PASS**
- [ ] **Step 5: แก้ README**
  - ตาราง env: เพิ่มแถว `GEMINI_API_KEY` (จาก Google AI Studio ถ้าไม่ใส่ บอทไม่ใช้ AI), `GEMINI_MODEL` (ไม่ใส่ก็ได้ ค่าเริ่มต้น `gemini-3.5-flash-lite`) และ `LINE_AI_LIMIT_PER_DAY` (ไม่ใส่ก็ได้ ค่าเริ่มต้น 20) พร้อมบรรทัดเรื่อง field `aiLimitPerDay` ใน `lineUsage/{uid}`
  - "ข้อมูลของคุณ": ข้อความที่บอทอ่านไม่ออกจะถูกส่งให้ Google Gemini (free tier) อ่าน และ Google อาจนำข้อความนั้นไปใช้ปรับปรุงบริการ
  - ส่วน "จดผ่านแชท LINE": เพิ่มตัวอย่าง `กินชาบูกับเพื่อน 4 คน 1200 หารกัน` และ `จ่ายค่าไฟไปพันสอง` และอธิบายบรรทัด "อ่านด้วย AI"
- [ ] **Step 6: รัน `npm run build`** (บนเครื่องที่มี `node_modules`) → ต้องจบด้วย `Compiled successfully` ไม่มี warning
- [ ] **Step 7: Commit** `git commit -m "Wire Gemini into the LINE webhook and document it"`

---

### หลังจบทุก Task (ทำบนเครื่องของเจ้าของโปรเจกต์)

1. สร้าง API key ที่ Google AI Studio
2. ใส่ `GEMINI_API_KEY` ใน Vercel → Settings → Environment Variables แล้ว redeploy
3. ทดสอบจริงในแชท LINE ด้วย 3 ข้อความ: `ค่าข้าว 50` (ต้องไม่มีบรรทัด AI), `จ่ายค่าไฟไปพันสอง` และ `กินชาบูกับเพื่อน 4 คน 1200 หารกัน`
