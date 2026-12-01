# อ่านรูปสลิปและใบเสร็จในบอท LINE — แผนการลงมือ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ผู้ใช้ส่งรูปสลิปหรือใบเสร็จเข้าแชท LINE แล้วบอทอ่านออกมาเป็น 1 รายการผ่าน Gemini แล้วเข้าการ์ดยืนยันเดิม

**Architecture:** `lineApi.mjs` ได้ฟังก์ชันดึงรูปและแสดง loading animation, parser ใน `ai.mjs` รับ input แบบรูปได้ (ใช้ schema และ `validateAiResult` ตัวเดิม), `bot.mjs` เพิ่ม `onImage` ที่รับ `deps.getImage` / `deps.startLoading` ซึ่ง `webhookRoute.mjs` สร้างจาก access token ที่มีอยู่แล้ว

**Tech Stack:** Node 24 · `node:test` · LINE Messaging API (content, loading animation) · Gemini `generateContent` แบบ `inlineData` · ไม่เพิ่ม dependency

**Spec:** `docs/superpowers/specs/2026-12-01-line-slip-receipt-reading-design.md`

## Global Constraints

- ค่า LINE API ตรวจกับเอกสารทางการแล้ว (2026-12-01):
  - ดึงรูป: `GET https://api-data.line.me/v2/bot/message/{messageId}/content` (developers.line.biz/en/docs/messaging-api/receiving-messages/) LINE ลบเนื้อหาที่ผู้ใช้ส่งเองหลังผ่านไประยะหนึ่ง ดึงไม่ได้ให้ถือว่าอ่านไม่ออก
  - loading: `POST https://api.line.me/v2/bot/chat/loading/start` body `{ chatId, loadingSeconds }` โดย `loadingSeconds` อยู่ในช่วง 5–60, ใช้ได้เฉพาะแชท 1:1 และหายเองเมื่อบอทตอบ (developers.line.biz/en/docs/messaging-api/use-loading-indicator/)

- ไม่เพิ่ม dependency, ใช้ LINE **reply** อย่างเดียว ห้ามใช้ push
- ไม่เก็บรูปที่ไหนเลย และไม่ log รูป ข้อความในรูป หรือผลจาก AI (log ได้เฉพาะ HTTP status หรือ `err.name`)
- เพดานรูป **5 MB** (`5 * 1024 * 1024` bytes), timeout AI สำหรับรูป **15000 ms** (ฟีเจอร์ข้อความยัง 8000 ms)
- ผลจาก AI สำหรับรูปต้องมี **1 รายการพอดี** ไม่งั้นถือว่าอ่านไม่ออก
- ใช้โควตา AI ร่วมกับข้อความ: `store.consumeAiQuota(uid, { today, limit: limits.aiPerDay })`, 1 รูป = 1 ครั้ง
- ข้อความใหม่ (ใช้ตามนี้ทุกตัวอักษร):
  - `MSG.imageNoAi` = `ตอนนี้ยังอ่านรูปไม่ได้ พิมพ์ยอดแทนได้เลย เช่น ค่าข้าว 50`
  - `MSG.imageQuota` = `วันนี้ใช้ AI อ่านรูปครบแล้ว พิมพ์ยอดแทนได้เลย เช่น ค่าข้าว 50`
  - `MSG.imageUnreadable` = `อ่านยอดจากรูปนี้ไม่ออก ลองส่งรูปที่ชัดขึ้น หรือพิมพ์ยอดแทน เช่น ค่าข้าว 50`
- เทสต์: `npm run test:server` ต้องผ่าน (ยกเว้น `deps.test.mjs` บนเครื่องที่ไม่มี `node_modules`)
- commit ในชื่อ `Thanakorn Pengklin <112630087+Littlebluebies@users.noreply.github.com>` ห้ามมี trailer ของ Claude

## Review Focus

1. **รูปที่ไม่มี `Content-Length` แต่ใหญ่เกิน 5 MB:** ต้องเช็กขนาดจริงของ bytes ด้วย ไม่ใช่เชื่อแค่ header → เทสต์ใน Task 1
2. **รูปจากกลุ่ม/ห้อง หรือจากผู้ใช้ที่ยังไม่ลิงก์:** ต้องไม่ดึงรูปและไม่เรียก AI (กติกาเดิมของ `handleEvent`) → เทสต์ใน Task 3
3. **LINE ส่ง event รูปซ้ำ (message id เดิม):** ต้องไม่สร้าง draft ซ้ำ → เทสต์ใน Task 3
4. **AI อ่านได้ 1 รายการแต่ไม่มีวันที่และไม่รู้หมวด:** ต้องถามวันก่อน แล้วค่อยถามหมวดตาม flow เดิม ห้ามบันทึกทันที → เทสต์ใน Task 3
5. **loading animation หรือดึงรูปล้มเหลว (LINE ตอบ error หรือ throw):** ห้ามทำให้ทั้ง event พังเป็น "ระบบขัดข้อง" → เทสต์ใน Task 1 และ Task 3

---

### Task 1: `lineApi.mjs` — ดึงรูปและ loading animation

**Files:**
- Modify: `api/_lib/lineApi.mjs`
- Test: `api/_lib/lineApi.test.mjs`

**Interfaces:**
- Produces:
  - `MAX_IMAGE_BYTES = 5 * 1024 * 1024`
  - `fetchContent(messageId, accessToken, fetchImpl = fetch) -> Promise<{ bytes: Buffer, mimeType: string } | null>` GET `https://api-data.line.me/v2/bot/message/${messageId}/content` พร้อม `Authorization: Bearer <token>` คืน `null` เมื่อ HTTP ไม่ ok, `Content-Length` > `MAX_IMAGE_BYTES`, bytes จริง > `MAX_IMAGE_BYTES` หรือ throw **ห้าม throw** และ `mimeType` มาจาก header `Content-Type` (ไม่มีให้ใช้ `image/jpeg`)
  - `startLoading(chatId, accessToken, fetchImpl = fetch) -> Promise<void>` POST `https://api.line.me/v2/bot/chat/loading/start` body `{ chatId, loadingSeconds: 20 }` **ห้าม throw** และใช้ได้เฉพาะแชท 1:1 (`chatId` = user ID ของ LINE) ซึ่งตรงกับที่บอทตอบเฉพาะแชท 1:1 อยู่แล้ว

- [ ] **Step 1: เขียนเทสต์ที่ fail** (ใช้ fetchImpl เขียนเองที่คืน `new Response(Buffer, { headers })` เพราะ `fakeFetch` คืนแต่ JSON)

```js
test("fetchContent gets the image bytes and type with the bearer token", async () => { /* URL ตรง, header Authorization ถูก, bytes deepEqual, mimeType "image/png" */ });
test("fetchContent returns null on HTTP error, thrown fetch, or a body over 5 MB", async () => {
    /* 404 → null; fetchImpl throw → null; Content-Length "6000000" → null;
       ไม่มี Content-Length แต่ body = Buffer.alloc(MAX_IMAGE_BYTES + 1) → null */
});
test("startLoading posts the chat id and never throws", async () => { /* body deepEqual { chatId: "U1", loadingSeconds: 20 }; fetchImpl ที่ throw → resolve undefined */ });
```

- [ ] **Step 2: รัน `node --test api/_lib/lineApi.test.mjs` → FAIL**
- [ ] **Step 3: เขียน `fetchContent`, `startLoading`, `MAX_IMAGE_BYTES`**
- [ ] **Step 4: รัน `npm run test:server` → PASS**
- [ ] **Step 5: Commit** `git commit -m "Add LINE image download and loading animation helpers"`

---

### Task 2: `ai.mjs` — ให้ parser อ่านรูปได้

**Files:**
- Modify: `api/_lib/ai.mjs`
- Test: `api/_lib/ai.test.mjs`

**Interfaces:**
- Consumes: ไม่มีจาก Task 1
- Produces: `createAiParser({ apiKey, model, fetchImpl, timeoutMs = 8000, imageTimeoutMs = 15000, log })` คืน `(input, today)` โดย `input` เป็น string (เหมือนเดิม) หรือ `{ image: { bytes: Buffer, mimeType: string } }` คืน `{ date, items } | null` (ไม่ throw) สำหรับรูปให้ส่ง `contents: [{ role: "user", parts: [{ inlineData: { mimeType, data: bytes.toString("base64") } }] }]` คู่กับ `systemInstruction` ของ prompt รูป ใช้ `RESPONSE_SCHEMA` และ `validateAiResult` เดิม และ `AbortSignal.timeout(imageTimeoutMs)` **ไม่บังคับ 1 รายการที่นี่** (bot เป็นคนตัดสิน)

prompt รูป (ภาษาไทย) ต้องบอก: วันนี้คือ `today`, รายชื่อหมวดเหมือน prompt ข้อความ, ภาพเป็นสลิปโอนเงินหรือใบเสร็จ ให้คืน **1 รายการ** ที่เป็นยอดรวมทั้งหมด (`type: "expense"`), note ของสลิปคือ `โอนให้ <ชื่อผู้รับ>` และของใบเสร็จคือชื่อร้าน, date คือวันที่ในภาพ (แปลง พ.ศ. ลบ 543, ภาษาไทยอย่าง "1 ธ.ค. 69" = 2026-12-01) และถ้าภาพไม่ใช่สลิปหรือใบเสร็จให้คืน `items: []` ห้ามคัดลอกเลขบัญชีลงใน note

- [ ] **Step 1: เขียนเทสต์ที่ fail**

```js
test("an image is sent as inlineData with the slip prompt and the 15 s timeout", async () => {
    /* fetchImpl จับ init: body.contents[0].parts[0].inlineData deepEqual { mimeType: "image/jpeg", data: Buffer.from("img").toString("base64") };
       body.systemInstruction.parts[0].text match /สลิป/ และ /โอนให้/; ผลลัพธ์ผ่าน validateAiResult (คืน 1 รายการตามที่ mock ส่ง) */
});
test("an image request uses imageTimeoutMs, text keeps timeoutMs", async () => {
    /* ใส่ timeoutMs: 1, imageTimeoutMs: 10000 และ fetchImpl ที่รอ signal: ข้อความ → null (timeout), รูปที่ตอบภายใน 50ms → ไม่ null */
});
test("text input still works exactly as before", async () => { /* body.contents[0].parts[0].text === "จ่ายค่าไฟไปพันสอง" */ });
```

- [ ] **Step 2: รัน `node --test api/_lib/ai.test.mjs` → FAIL**
- [ ] **Step 3: แก้ `createAiParser` และเพิ่ม `buildImagePrompt(today)`** (ใช้ส่วนรายชื่อหมวดร่วมกับ `buildPrompt` ห้ามเขียนซ้ำ)
- [ ] **Step 4: รัน `npm run test:server` → PASS**
- [ ] **Step 5: Commit** `git commit -m "Let the Gemini parser read slip and receipt images"`

---

### Task 3: `bot.mjs` — `onImage` และข้อความใหม่

**Files:**
- Modify: `api/_lib/bot.mjs`, `api/_lib/messages.mjs`
- Test: สร้าง `api/_lib/bot.image.test.mjs`

**Interfaces:**
- Consumes: `deps.ai(input, today)` (Task 2), `store.consumeAiQuota`, `limits.aiPerDay`
- Produces:
  - `handleEvent` รับ `event.type === "message" && event.message.type === "image"` (ผ่าน `source.type === "user"`, ลิงก์บัญชี และ `consumeQuota` เหมือนข้อความ)
  - deps ใหม่ (ไม่บังคับ): `getImage(messageId) -> Promise<{bytes, mimeType} | null>` และ `startLoading(lineUserId) -> Promise<void>`
  - `MSG.imageNoAi`, `MSG.imageQuota`, `MSG.imageUnreadable` (ข้อความตาม Global Constraints)
  - helper `applyPersonal(items, personal)` ที่ใช้ร่วมกันระหว่าง `onText` และ `onImage` (ย้าย logic เดิมมา ห้ามเขียนซ้ำ)

ลำดับใน `onImage(event, ctx)`:
1. `!ai || !getImage` → `MSG.imageNoAi`
2. `consumeAiQuota` ได้ false → `MSG.imageQuota`
3. `startLoading?.(lineUserId)` แบบไม่รอผลพัง (ห่อ try/catch)
4. `getImage(event.message.id)` → null → `MSG.imageUnreadable`
5. `ai({ image }, today)` → null หรือ `items.length !== 1` → `MSG.imageUnreadable`
6. `applyPersonal` → สร้าง draft `{ ..., ignored: null, source: "ai" }` ด้วย id = `event.message.id` → flow เดิม (`dateCard` หรือ `commitDate`)

ขั้น 2–5 ห่อ try/catch: error ใด ๆ → `MSG.imageUnreadable` (ไม่ log ข้อความ) ส่วนการสร้าง draft ให้ใช้โค้ดเดียวกับ `onText` (แยกเป็น helper ถ้าจำเป็น ห้ามเขียนซ้ำ)

- [ ] **Step 1: เขียนเทสต์ที่ fail ใน `bot.image.test.mjs`** (helper แบบเดียวกับ `bot.ai.test.mjs`; `image(id)` สร้าง event รูป; `fakeImage(result)` นับ `.calls`; `fakeLoading()` นับ `.calls`)

```js
test("no ai or no getImage: replies imageNoAi and stores nothing", ...);           // str(msgs) includes MSG.imageNoAi, drafts.size === 0
test("AI quota used up: replies imageQuota and never downloads", ...);            // limits.aiPerDay 0 → getImage.calls === 0
test("download fails: replies imageUnreadable", ...);                              // getImage → null
test("AI returns nothing, null, or two items: replies imageUnreadable", ...);     // 3 กรณี, drafts.size === 0
test("one item with a date is saved right away and marked AI", ...);             // ai → {date:"2026-10-13", items:[{note:"โอนให้ ร้านป้าแดง",amount:85,type:"expense",category:"food"}]} → txs.size === 1, str(msgs) match /อ่านด้วย AI/
test("one item without date or category asks for the date first", ...);         // draft.status === "awaitingDate", txs.size === 0
test("personal category wins over the AI category", ...);                        // words { u1: { "โอนให้ ร้านป้าแดง": "entertainment" } } ใช้ key ตาม learnKey
test("loading animation is started and its failure is ignored", ...);            // startLoading throw → ยังได้ draft
test("a redelivered image event creates no second draft", ...);
test("an image from a group or an unlinked user is ignored before downloading", ...); // getImage.calls === 0, ai.calls === 0
test("a thrown AI or quota error replies imageUnreadable, not a system error", ...);
```

- [ ] **Step 2: รัน `node --test api/_lib/bot.image.test.mjs` → FAIL**
- [ ] **Step 3: เขียน `onImage`, `applyPersonal`, ข้อความใน `messages.mjs` และแก้ `handleEvent`** (อัปเดตคอมเมนต์ deps ใน `bot.mjs` ให้มี `getImage`, `startLoading`)
- [ ] **Step 4: รัน `npm run test:server` → PASS** (เทสต์เดิมทุกไฟล์ต้องผ่านโดยไม่แก้ ยกเว้นเทสต์ที่เคยยืนยันว่าบอทเงียบเมื่อได้รูป ถ้ามี ให้ปรับตามพฤติกรรมใหม่แล้วบอกในรายงาน)
- [ ] **Step 5: Commit** `git commit -m "Read slip and receipt images in the LINE bot"`

---

### Task 4: ต่อสายใน webhook และ README

**Files:**
- Modify: `api/_lib/webhookRoute.mjs`, `README.md`
- Test: `api/_lib/webhookRoute.test.mjs`

**Interfaces:**
- Consumes: `fetchContent`, `startLoading` (Task 1), `handleEvent` deps `getImage`/`startLoading` (Task 3)
- Produces: `createWebhookHandler` ส่ง `getImage: (id) => fetchContent(id, accessToken, fetchImpl)` และ `startLoading: (chatId) => startLoading(chatId, accessToken, fetchImpl)` เข้า `handleEvent` (ไม่ต้องแก้ `api/line/webhook.mjs`)

- [ ] **Step 1: เขียนเทสต์ที่ fail ใน `webhookRoute.test.mjs`:** signed request ที่มี event รูปจากผู้ใช้ที่ลิงก์แล้ว, `fetchImpl` ตอบ URL content ด้วย bytes ของรูป, ตอบ loading ด้วย 202 และตอบ reply ด้วย 200 ส่วน `ai` ปลอมคืน 1 รายการพร้อมวันที่ → ต้องมี fetch ไปที่ `https://api-data.line.me/v2/bot/message/<id>/content` และ `https://api.line.me/v2/bot/chat/loading/start` และ reply ที่มี "อ่านด้วย AI"
- [ ] **Step 2: รัน `npm run test:server` → FAIL**
- [ ] **Step 3: ส่ง `getImage` และ `startLoading` เข้า deps**
- [ ] **Step 4: รัน `npm run test:server` → PASS**
- [ ] **Step 5: แก้ README**
  - ส่วน "จดผ่านแชท LINE": ส่งรูปสลิปหรือใบเสร็จได้ บอทอ่านยอดรวมเป็น 1 รายการ และใช้โควตา AI ร่วมกับข้อความ
  - ส่วน "ข้อมูลของคุณ": รูปที่ส่งให้บอท (รวมชื่อผู้รับและเลขบัญชีบางส่วนในสลิป) จะถูกส่งให้ Google Gemini (free tier) อ่าน และ Google อาจนำไปใช้ปรับปรุงบริการ ระบบไม่เก็บรูปไว้
- [ ] **Step 6: Commit** `git commit -m "Wire image reading into the LINE webhook and document it"`

---

### หลังจบทุก Task (เจ้าของโปรเจกต์)

รัน `npm run test:server` และ `npm run build` บนเครื่อง → push → PR → merge → ทดสอบในแชทด้วยรูป 3 แบบ: สลิปโอนเงิน, บิลร้านอาหาร และรูปที่ไม่ใช่ใบเสร็จ (ต้องได้ `MSG.imageUnreadable`)
