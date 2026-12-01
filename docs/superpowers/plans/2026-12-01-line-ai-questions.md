# ถามยอดกับบอท LINE (AI function calling) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ผู้ใช้พิมพ์คำถามเรื่องยอดเงินเป็นภาษาพูดในแชท LINE แล้วบอทตอบจากรายการใน Firestore โดย Gemini แค่เลือกฟังก์ชันและค่า

**Architecture:** กฎใน `question.mjs` แยกคำถามออกก่อนทางบันทึกรายการ → `createAiQuestion` (ai.mjs) เรียก Gemini ด้วย `tools` + `mode: "ANY"` → `validateQuestion` ตรวจ → store ดึงรายการช่วงวันที่ → ฟังก์ชันบริสุทธิ์คำนวณ → template ใน messages.mjs เขียนคำตอบ

**Tech Stack:** Node ESM, Vercel Functions, Firestore (firebase-admin), Gemini REST `generateContent`, node:test

**Spec:** `docs/superpowers/specs/2026-12-01-line-ai-questions-design.md`

## Global Constraints

- commit ในชื่อ `Thanakorn Pengklin <112630087+Littlebluebies@users.noreply.github.com>` ไม่มี trailer ใด ๆ ของ Claude
- ไม่เพิ่ม dependency
- log จาก Gemini ได้แค่ `res.status` หรือ `err?.name` ห้าม log ข้อความผู้ใช้/args/ผลลัพธ์
- โมเดลคำถาม = โมเดลข้อความ (`config.gemini().model`), timeout 8000 ms
- คำถามใช้ `store.consumeAiQuota(uid, { today, limit: limits.aiPerDay })` ร่วมกับการอ่านรายการ; "สรุป" ไม่ใช้โควตา AI
- `uid` ของ query มาจาก `ctx.uid` เสมอ ไม่รับจาก AI
- ช่วงวันที่: `from <= to <= today`, ยาว (to − from) ไม่เกิน 366 วัน
- คำตอบที่เป็นข้อความลงท้ายด้วย `\n\nตอบจากรายการที่บันทึกไว้ · AI ช่วยแปลคำถาม`
- คำสั่งเทสต์: `npm run test:server` (ในเครื่องที่ไม่มี node_modules `deps.test.mjs` fail 1 ข้อเป็นปกติ)

## Review Focus

1. ข้อความบันทึกที่บังเอิญมีคำบอกคำถาม ("ค่าข้าว 50 ไหม", "ซื้อของ 120?") ต้องยังเป็น draft บันทึกตามเดิม — เทสต์ใน Task 4
2. AI ส่ง args แปลก (ขาด field, เป็นตัวเลขแทนสตริง, หมวดไม่มีจริง, หมวดผิด type) ต้องได้ `null` ไม่ throw — Task 1
3. ขอบช่วงวันที่: รายการวัน `to` (เก็บเป็นเที่ยงวันเวลาไทย) ต้องนับ, วัน `to + 1` ต้องไม่นับ — Task 4
4. รายการของผู้ใช้อื่นต้องไม่ถูกนับ — Task 4
5. AI ตอบ `cannotAnswer` หรือ functionCall ชื่อแปลก ต้องได้ข้อความบอกขอบเขต/ข้อความ fallback ไม่ใช่ error — Task 1 และ 4

---

### Task 1: ตรรกะคำถาม (pure)

**Files:**
- Create: `api/_lib/question.mjs`
- Modify: `api/_lib/thaiDate.mjs` (เพิ่ม helper)
- Test: `api/_lib/question.test.mjs`

**Interfaces:**
- Produces:
  - `hasQuestionCue(text: string): boolean`
  - `validateQuestion(call: {name, args} | null, today: "YYYY-MM-DD"): {name:"sumTransactions"|"topCategories", from, to, type, category: string|null} | {name:"budgetStatus"} | {name:"cannotAnswer"} | null`
  - `sumRows(rows: {type, amount, category}[], {type, category}): {total: number, count: number}`
  - `rankCategories(rows, type, n = 3): {category: string, total: number}[]` (เรียงมากไปน้อย, total ปัด 2 ตำแหน่ง)
  - `thaiDate.mjs`: `dayStart(date: "YYYY-MM-DD"): Date` (เที่ยงคืนเวลาไทย), `daysBetween(a, b): number`

- [ ] **Step 1: เขียนเทสต์ที่ fail**

```js
// hasQuestionCue
for (const q of ["เดือนนี้ค่ากินเท่าไหร่", "อาทิตย์นี้ใช้ไปเท่าไร", "ใช้อะไรเยอะสุด", "งบเหลือเท่าไหร่", "เดือนนี้เกินงบไหม", "รายรับเดือนก่อน?", "งบเหลือกี่บาท"])
    assert.equal(hasQuestionCue(q), true, q);
for (const t of ["ค่าข้าว 50", "จ่ายค่าไฟไปพันสอง", "เหลือเงินทอน 20", "ชาบู 4 คน 1200 หารกัน"])
    assert.equal(hasQuestionCue(t), false, t);

// validateQuestion (today = "2026-12-01")
const sum = (args) => ({ name: "sumTransactions", args });
assert.deepEqual(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "food" }), T),
    { name: "sumTransactions", from: "2026-11-01", to: "2026-11-30", type: "expense", category: "food" });
assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense" }), T).category, null);
assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "" }), T).category, null);
assert.equal(validateQuestion(sum({ from: "2026-12-01", to: "2026-12-02", type: "expense" }), T), null);   // อนาคต
assert.equal(validateQuestion(sum({ from: "2026-11-30", to: "2026-11-01", type: "expense" }), T), null);   // from > to
assert.equal(validateQuestion(sum({ from: "2025-11-28", to: "2026-11-30", type: "expense" }), T), null);   // 367 วัน
assert.ok(validateQuestion(sum({ from: "2025-11-29", to: "2026-11-30", type: "expense" }), T));            // 366 วัน ผ่าน
assert.equal(validateQuestion(sum({ from: "2026-02-30", to: "2026-03-01", type: "expense" }), T), null);   // วันไม่มีจริง
assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "salary" }), T), null); // หมวดผิด type
assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "expense", category: "nope" }), T), null);
assert.equal(validateQuestion(sum({ from: 20261101, to: "2026-11-30", type: "expense" }), T), null);
assert.equal(validateQuestion(sum({ from: "2026-11-01", to: "2026-11-30", type: "loan" }), T), null);
assert.equal(validateQuestion(sum(undefined), T), null);
assert.equal(validateQuestion({ name: "topCategories", args: { from: "2026-11-01", to: "2026-11-30", type: "income" } }, T).name, "topCategories");
assert.deepEqual(validateQuestion({ name: "budgetStatus", args: {} }, T), { name: "budgetStatus" });
assert.deepEqual(validateQuestion({ name: "cannotAnswer" }, T), { name: "cannotAnswer" });
assert.equal(validateQuestion({ name: "deleteAll", args: {} }, T), null);
assert.equal(validateQuestion(null, T), null);

// sumRows / rankCategories
const rows = [
    { type: "expense", amount: 100.25, category: "food" }, { type: "expense", amount: 50, category: "food" },
    { type: "expense", amount: 300, category: "housing" }, { type: "expense", amount: 20, category: "travel" },
    { type: "expense", amount: 10, category: "other" }, { type: "income", amount: 5000, category: "salary" },
];
assert.deepEqual(sumRows(rows, { type: "expense", category: null }), { total: 480.25, count: 5 });
assert.deepEqual(sumRows(rows, { type: "expense", category: "food" }), { total: 150.25, count: 2 });
assert.deepEqual(sumRows([], { type: "income", category: null }), { total: 0, count: 0 });
assert.deepEqual(rankCategories(rows, "expense"), [
    { category: "housing", total: 300 }, { category: "food", total: 150.25 }, { category: "travel", total: 20 }]);
assert.deepEqual(rankCategories(rows, "income"), [{ category: "salary", total: 5000 }]);
// thaiDate
assert.equal(dayStart("2026-12-01").toISOString(), "2026-11-30T17:00:00.000Z");
assert.equal(daysBetween("2025-11-30", "2026-11-30"), 365);
```

- [ ] **Step 2: รันให้เห็นว่า fail**
Run: `node --test api/_lib/question.test.mjs`
Expected: FAIL (`question.mjs` ยังไม่มี)

- [ ] **Step 3: เขียน `question.mjs` และ helper ใน `thaiDate.mjs`**
  - คำบอกคำถาม: `เท่าไหร่|เท่าไร|กี่บาท|เยอะสุด|เยอะที่สุด|มากสุด|มากที่สุด|ไหม|มั้ย`, หรือลงท้ายด้วย `?` (ตัดช่องว่างท้าย), หรือมีทั้ง `งบ` และ `เหลือ`
  - วันที่ตรวจด้วย `isValidYmd` ที่มีอยู่; หมวดตรวจด้วย `isCategory` + `typeOf` จาก `categories.mjs`
  - ปัดยอดด้วย `Math.round(x * 100) / 100` (แบบเดียวกับ parse.mjs ถ้ามี helper ให้ใช้ซ้ำ)

- [ ] **Step 4: รันให้ผ่าน**
Run: `node --test api/_lib/question.test.mjs api/_lib/thaiDate.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit** — `Add question rules, validation and totals for the LINE bot`

---

### Task 2: เรียก Gemini แบบ function calling

**Files:**
- Modify: `api/_lib/ai.mjs`
- Test: `api/_lib/ai.question.test.mjs`

**Interfaces:**
- Consumes: `GEMINI_URL`, `CATEGORIES` (มีอยู่แล้ว)
- Produces: `createAiQuestion({ apiKey, model, fetchImpl = fetch, timeoutMs = 8000, log = console.warn }) => (text: string, today: string) => Promise<{ name: string, args: object } | null>`; export `QUESTION_FUNCTIONS` (array ของ functionDeclarations) และ `buildQuestionPrompt(today)`

- [ ] **Step 1: เขียนเทสต์ที่ fail** (ใช้ `fakeFetch` หรือ fetch ปลอมแบบใน `ai.test.mjs`)

```js
const reply = (parts) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts } }] }) });
// 1) functionCall ปกติ -> คืน { name, args } และ request ถูกรูป
//    body.tools[0].functionDeclarations.map(f => f.name) deepEqual ["sumTransactions","topCategories","budgetStatus","cannotAnswer"]
//    body.toolConfig deepEqual { functionCallingConfig: { mode: "ANY" } }
//    body.contents[0].parts[0].text === คำถาม, header x-goog-api-key === apiKey, URL มีชื่อ model
//    body.generationConfig ไม่มี responseSchema
// 2) parts มี text นำหน้าแล้วตามด้วย functionCall -> ยังหา functionCall เจอ
// 3) ไม่มี functionCall -> null
// 4) HTTP 503 -> null และ log("gemini http", 503)
// 5) res.json() throw SyntaxError -> null และ log("gemini error", "SyntaxError")
// 6) fetch reject ด้วย err.name "TimeoutError" -> null และ log("gemini error", "TimeoutError")
// 7) buildQuestionPrompt("2026-12-01") มี "2026-12-01", "วันอังคาร", "food: อาหาร/เครื่องดื่ม", "cannotAnswer", "budgetStatus"
// 8) declaration ของ sumTransactions: required deepEqual ["from","to","type"], properties.type.enum deepEqual ["expense","income"],
//    properties.category.enum มีทุก key ใน CATEGORIES
```

- [ ] **Step 2: รันให้เห็นว่า fail**
Run: `node --test api/_lib/ai.question.test.mjs`
Expected: FAIL (`createAiQuestion` is not a function)

- [ ] **Step 3: เขียน `createAiQuestion`**
  - request: `systemInstruction` = `buildQuestionPrompt(today)`, `contents: [{ role: "user", parts: [{ text }] }]`, `tools: [{ functionDeclarations: QUESTION_FUNCTIONS }]`, `toolConfig: { functionCallingConfig: { mode: "ANY" } }`, `signal: AbortSignal.timeout(timeoutMs)`
  - schema ของ parameters ใช้ type ตัวพิมพ์ใหญ่ (`OBJECT`, `STRING`) แบบเดียวกับ `RESPONSE_SCHEMA`; `budgetStatus` และ `cannotAnswer` ไม่มี parameters
  - prompt: วันนี้ + ชื่อวันภาษาไทย (คำนวณจาก `today`), รายชื่อหมวด `key: label`, กติกาช่วงเวลา (วันนี้, เมื่อวาน, อาทิตย์นี้ = จันทร์ของสัปดาห์นี้ถึงวันนี้, อาทิตย์ก่อน = จันทร์–อาทิตย์ก่อนหน้า, เดือนนี้ = วันที่ 1 ถึงวันนี้, เดือนก่อน = ทั้งเดือน, ไม่ระบุช่วง = เดือนนี้), to ต้องไม่เกินวันนี้, คำถามงบ → budgetStatus, เปรียบเทียบหรือไม่เกี่ยวกับรายรับ-รายจ่าย → cannotAnswer
  - อ่าน functionCall ตัวแรกจาก `candidates[0].content.parts`

- [ ] **Step 4: รันให้ผ่าน**
Run: `node --test api/_lib/ai.question.test.mjs api/_lib/ai.test.mjs`
Expected: PASS (เทสต์ ai เดิมไม่พัง)

- [ ] **Step 5: Commit** — `Let Gemini pick a question function for the LINE bot`

---

### Task 3: ข้อความตอบ

**Files:**
- Modify: `api/_lib/messages.mjs`
- Test: `api/_lib/messages.test.mjs`

**Interfaces:**
- Consumes: `thaiShortDate`, `dateLabel` (thaiDate.mjs), `categoryOf` (categories.mjs)
- Produces:
  - `periodLabel(from, to, today): string`
  - `sumAnswer({ from, to, today, type, category, total, count }): message`
  - `topAnswer({ from, to, today, type, ranked }): message`
  - `questionUnavailable(webUrl): message` (การ์ดลิงก์แบบ `limitMessage` ปุ่ม "เปิดเว็บ" → `${webUrl}/dashboard`)
  - `questionScope(): message`
  - บรรทัดใหม่ใน `HELP`

- [ ] **Step 1: เขียนเทสต์ที่ fail** (today = "2026-12-01"; `FOOT` = `"\n\nตอบจากรายการที่บันทึกไว้ · AI ช่วยแปลคำถาม"`)

```js
assert.equal(periodLabel("2026-12-01", "2026-12-01", T), "วันนี้ (1 ธ.ค.)");
assert.equal(periodLabel("2026-11-01", "2026-11-30", T), "1–30 พ.ย.");
assert.equal(periodLabel("2026-10-25", "2026-11-05", T), "25 ต.ค.–5 พ.ย.");
assert.equal(periodLabel("2025-12-20", "2026-01-05", T), "20 ธ.ค. 2568–5 ม.ค. 2569");
assert.equal(sumAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "expense", category: "food", total: 3250, count: 12 }).text,
    "อาหาร/เครื่องดื่ม 1–30 พ.ย.: จ่ายไป 3,250 บาท (12 รายการ)" + FOOT);
assert.equal(sumAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "income", category: null, total: 15000, count: 1 }).text,
    "รายรับ 1–30 พ.ย.: ได้รับ 15,000 บาท (1 รายการ)" + FOOT);
assert.equal(sumAnswer({ from: "2026-11-24", to: "2026-11-30", today: T, type: "expense", category: "travel", total: 0, count: 0 }).text,
    "ยังไม่มีรายจ่ายหมวดเดินทางช่วง 24–30 พ.ย." + FOOT);
assert.equal(topAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "expense",
    ranked: [{ category: "food", total: 3250 }, { category: "housing", total: 3000 }] }).text,
    "1–30 พ.ย. ใช้เยอะสุด\n1) อาหาร/เครื่องดื่ม 3,250 บาท\n2) ค่าที่พัก 3,000 บาท" + FOOT);
assert.equal(topAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "income", ranked: [] }).text,
    "ยังไม่มีรายรับช่วง 1–30 พ.ย." + FOOT);
assert.match(str(questionUnavailable(WEB)), /ตอนนี้ยังตอบคำถามนี้ไม่ได้ ลองพิมพ์ “สรุป” หรือดูในเว็บ/);
assert.match(str(questionUnavailable(WEB)), /https:\/\/app\.test\/dashboard/);
assert.equal(questionScope().text,
    "ตอนนี้ถามได้แค่ยอดรวมตามช่วงเวลาหรือหมวด หมวดที่ใช้เยอะสุด และงบเดือนนี้ เช่น “เดือนนี้ค่ากินเท่าไหร่”");
assert.match(helpMessage().text, /ถามได้ เช่น “เดือนนี้ค่ากินเท่าไหร่”/);
```

- [ ] **Step 2: รันให้เห็นว่า fail**
Run: `node --test api/_lib/messages.test.mjs`
Expected: FAIL

- [ ] **Step 3: เขียน template** — รายรับใช้คำว่า "รายรับ/ได้รับ", รายจ่าย "รายจ่าย/จ่ายไป"; `periodLabel`: from = to → `dateLabel`; เดือนและปีเดียวกัน → `d1–d2 เดือน`; ปีเดียวกัน → `thaiShortDate` ทั้งสองข้าง; คนละปี → ใส่ปีทั้งสองข้าง; เพิ่ม `"ถามได้ เช่น “เดือนนี้ค่ากินเท่าไหร่”"` ใน `HELP` ต่อจากบรรทัด "พิมพ์ “สรุป” ..."

- [ ] **Step 4: รันให้ผ่าน**
Run: `node --test api/_lib/messages.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit** — `Add answer messages for questions in the LINE bot`

---

### Task 4: ต่อเข้า bot, store และ webhook

**Files:**
- Modify: `api/_lib/bot.mjs`, `api/_lib/store.mjs`, `api/_lib/testing/fakes.mjs`, `api/_lib/webhookRoute.mjs`, `api/line/webhook.mjs`, `README.md`
- Test: `api/_lib/bot.question.test.mjs`, `api/_lib/webhookRoute.test.mjs` (ถ้ามีเทสต์ที่ตรวจ deps)

**Interfaces:**
- Consumes: ทุกอย่างจาก Task 1–3
- Produces:
  - store: `listInRange(uid, start: Date, end: Date): Promise<{type, amount, category}[]>` (query เดียวกับ `monthTotals`, `end` ไม่รวม) — ทั้งของจริงและ fake
  - deps ของ `handleEvent` เพิ่ม `ask` (ผลของ `createAiQuestion` หรือ `null`); `createWebhookHandler({ ..., ask = null })` ส่งต่อ; `api/line/webhook.mjs` สร้าง `ask` เมื่อมี apiKey

- [ ] **Step 1: เขียนเทสต์ที่ fail** ใน `bot.question.test.mjs` (รูปแบบเดียวกับ `bot.ai.test.mjs`; NOW = 2026-12-01 เที่ยงวันไทย; fake store ใส่รายการเองผ่าน `store.txs.set(id, { userId, type, amount, category, note, date: noonBangkok(d) })`)

```js
// ask ปลอมนับจำนวนครั้งและคืนค่าที่กำหนด; run = handleEvent(event, { store, now, limits, webUrl, ai, ask })
// 1) "เดือนนี้ค่ากินเท่าไหร่" + ask คืน sumTransactions food 2026-11-01..2026-11-30
//    store: u1 food 100 (2026-11-01), u1 food 50 (2026-11-30), u1 food 999 (2026-12-01), u2 food 777 (2026-11-15)
//    -> 1 ข้อความ text === "อาหาร/เครื่องดื่ม 1–30 พ.ย.: จ่ายไป 150 บาท (2 รายการ)" + FOOT
//    store.drafts.size === 0, store.aiQuotaCalls === 1, ai (ตัวอ่านรายการ) ไม่ถูกเรียก
// 2) topCategories expense -> ข้อความขึ้นต้น "1–30 พ.ย. ใช้เยอะสุด"
// 3) budgetStatus -> ได้การ์ดเดียวกับพิมพ์ "สรุป" (str ตรงกัน)
// 4) cannotAnswer -> questionScope()
// 5) ask คืน null / args ไม่ผ่าน validate / ask = null / โควตา AI หมด (limits.aiPerDay = 0) -> questionUnavailable(WEB); ไม่สร้าง draft
// 6) ask throw -> questionUnavailable(WEB)
// 7) "ค่าข้าว 50 ไหม" และ "ซื้อของ 120?" -> สร้าง draft ตามปกติ, ask ไม่ถูกเรียก
// 8) "สรุป" -> ask ไม่ถูกเรียก, aiQuotaCalls === 0
// 9) "จ่ายค่าไฟไปพันสอง" -> ไปทาง ai อ่านรายการเหมือนเดิม, ask ไม่ถูกเรียก
```

- [ ] **Step 2: รันให้เห็นว่า fail**
Run: `node --test api/_lib/bot.question.test.mjs`
Expected: FAIL

- [ ] **Step 3: ต่อสาย**
  - `onText`: หลัง `getWords` + `parseMessage` และก่อน `if (parsed.error)` → ถ้า `hasQuestionCue(text) && (parsed.error || parsed.items.length === 0)` ให้ `return [await answerQuestion(text, ctx)]`
  - `answerQuestion`: ไม่มี `ask` → unavailable; `consumeAiQuota` ใน try แบบเดียวกับทางอ่านรายการ, ไม่ได้ → unavailable; `validateQuestion(await ask(text, today), today)` เป็น null → unavailable; `budgetStatus` → `monthSummary(ctx)`; `cannotAnswer` → `questionScope()`; อื่น ๆ → `listInRange(uid, dayStart(from), dayStart(addDays(to, 1)))` แล้ว `sumRows`/`rankCategories` → `sumAnswer`/`topAnswer`; error จาก ask/quota ให้จับเป็น unavailable แต่ error จาก `listInRange` ปล่อยให้ webhookRoute ตอบ systemError
  - `webhookRoute.mjs` รับและส่ง `ask`; `api/line/webhook.mjs`: `const ask = apiKey ? createAiQuestion({ apiKey, model }) : null`
  - README ส่วน AI: เพิ่มหนึ่งประโยคว่าถามยอดเป็นภาษาพูดได้ AI แค่แปลคำถาม ตัวเลขมาจากรายการที่บันทึกไว้

- [ ] **Step 4: รันเทสต์ทั้งหมด**
Run: `npm run test:server`
Expected: PASS ทั้งหมด ยกเว้น `deps.test.mjs` ในเครื่องที่ไม่มี node_modules

- [ ] **Step 5: Commit** — `Answer spending questions in the LINE bot`
