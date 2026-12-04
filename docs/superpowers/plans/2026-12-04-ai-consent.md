# ขอความยินยอมก่อนใช้ AI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** บอทขอความยินยอมก่อนส่งข้อมูลให้ Gemini, เว็บเปิด/ปิดได้, และมีเพดาน AI รวมทั้งระบบ
**Architecture:** ค่ายินยอมใน `settings/{uid}`; store อ่าน/เขียน; bot ตรวจก่อนทุกจุดที่เรียก AI; โควตา AI ตรวจทั้งรายคนและ `lineUsage/_global` ใน transaction เดียว; เว็บมีสวิตช์ใน Settings
**Tech Stack:** Node ESM + node:test (api), React 19 CRA (web), Firestore
**Spec:** `docs/superpowers/specs/2026-12-04-ai-consent-design.md`

## Global Constraints
- commit ชื่อ `Thanakorn Pengklin <112630087+Littlebluebies@users.noreply.github.com>` ไม่มี trailer ของ Claude
- ไม่เพิ่ม dependency; ไม่ log ข้อความ/รูป/ผล AI
- `npm run test:server` (ในเครื่องนี้ `deps.test.mjs` fail 1 ข้อเพราะไม่มี node_modules — ปกติ); เทสต์เว็บ (`npm test`) รันในเครื่องนี้ไม่ได้
- ข้อความไทยตามที่ระบุ ใช้ “ ” แบบเดิมของ repo

## Review Focus
1. ผู้ใช้ที่ยังไม่ตอบ: ข้อความที่กฎอ่านยอดได้ต้องบันทึกตามปกติ ไม่เจอการ์ด
2. การ์ดยินยอมต้องไม่ใช้โควตา AI และไม่เรียก ai/ask
3. postback consent ของ LINE user ที่ยังไม่ผูก/ค่าแปลก (`v=maybe`) ต้องไม่เขียนอะไร
4. เพดานรวม: ถ้าเกินเพดานรวม ต้องไม่บวกตัวนับรายคน (และกลับกัน) — transaction เดียว
5. rules `settings/{uid}`: คนอื่นเขียนไม่ได้, key แปลกไม่ได้, `aiConsent` ต้องเป็น bool

---

### Task 1: store + โควตารวม
**Files:** `api/_lib/rateLimit.mjs`, `api/_lib/config.mjs`, `api/_lib/store.mjs`, `api/_lib/testing/fakes.mjs`, tests `rateLimit.test.mjs`, `config.test.mjs`
**Produces:**
- `readLimits()` เพิ่ม `aiGlobalPerDay` จาก `LINE_AI_LIMIT_GLOBAL_PER_DAY` ค่าเริ่มต้น 500
- `decideGlobalAi(global: {day,count}|undefined, { today, limit }) -> { ok, next }` (pure)
- `store.consumeAiQuota(uid, { today, limit, globalLimit })` : true เมื่อผ่านทั้งรายคนและรวม และบวกทั้งสองใน transaction เดียว; ไม่ผ่านอันใด = false และไม่เขียนอะไร; `globalLimit` undefined = ไม่ตรวจรวม
- `store.getAiConsent(uid) -> true|false|null`, `store.setAiConsent(uid, value: boolean, now: Date)` เขียน `settings/{uid}` `{ aiConsent, aiConsentAt: now }`
- fake: `consents` Map, `globalAi` object, เมธอดเดียวกัน
- [ ] เทสต์ decideGlobalAi: วันใหม่รีเซ็ต, ถึง limit = ok:false next:null, limit 0 = ปิด; readLimits ค่าเริ่มต้น/ค่า env; fake consumeAiQuota: เกินรวม → false และ aiCount รายคนไม่เพิ่ม, เกินรายคน → false และตัวนับรวมไม่เพิ่ม
- [ ] เห็น fail → implement → ผ่าน → commit `Add a global daily AI cap and AI consent storage`

### Task 2: ข้อความ
**Files:** `api/_lib/messages.mjs`, test `messages.test.mjs`
**Produces:** `consentCard()` (bubble: หัว "ใช้ AI ช่วยอ่านไหม?" เนื้อ "ข้อความหรือรูปที่บอทอ่านเองไม่ได้ จะถูกส่งให้ Google Gemini อ่าน บริการแบบฟรีอาจนำข้อมูลไปใช้ปรับปรุงบริการ บอทไม่เก็บรูป เปลี่ยนใจได้ทุกเมื่อในหน้าตั้งค่าของเว็บ" ปุ่ม primary "ใช้ AI" postback `encodePostback({a:"consent",v:"yes"})`, ปุ่ม secondary "ไม่ใช้ AI" `{a:"consent",v:"no"}`), `MSG.consentYes` = "เปิดใช้ AI แล้ว ส่งข้อความหรือรูปเดิมอีกครั้งได้เลย", `MSG.consentNo` = "ปิด AI แล้ว บอทจะอ่านด้วยกฎอย่างเดียว เปิดได้ที่หน้าตั้งค่าในเว็บ", `aiOffMessage(webUrl, kind: "image"|"question")` การ์ดลิงก์ "เปิดเว็บ" → `${webUrl}/settings` ข้อความ image: "ปิด AI อยู่ เลยอ่านรูปไม่ได้ เปิดได้ที่หน้าตั้งค่า หรือพิมพ์ยอดแทน เช่น ค่าข้าว 50", question: "ต้องเปิด AI ก่อนถึงจะถามยอดได้ เปิดได้ที่หน้าตั้งค่า หรือพิมพ์ “สรุป” ดูยอดเดือนนี้"
- [ ] เทสต์ข้อความ/postback data ตรงตามนี้ → fail → implement → ผ่าน → commit `Add AI consent messages`

### Task 3: bot
**Files:** `api/_lib/bot.mjs`, `api/line/webhook.mjs` (ส่ง limits ที่มี aiGlobalPerDay อยู่แล้วผ่าน config), test `bot.consent.test.mjs` (+ปรับเทสต์ bot เดิมที่ต้องตั้ง consent = true ให้ fake)
**Behavior:** helper ตรวจ consent ก่อนเรียก AI ทุกจุด (`onText` ทาง AI, `onImage`, `answerQuestion`) และส่ง `globalLimit: limits.aiGlobalPerDay` ให้ `consumeAiQuota`
- null: ข้อความที่กฎได้ items → ใช้กฎ (ไม่การ์ด); ข้อความที่กฎไม่ได้ items / รูป / คำถาม → `[consentCard()]` ไม่เรียก ai/ask ไม่ใช้โควตา
- false: ข้อความ → กฎอย่างเดียว (ไม่ได้ items → help เดิม); รูป → `aiOffMessage(webUrl,"image")`; คำถาม → `aiOffMessage(webUrl,"question")`
- postback `a=consent`: ตรวจก่อนหา draft; `v` ต้องเป็น yes|no ไม่งั้น `[]`; `setAiConsent(uid, v==="yes", now)` → MSG.consentYes/No; ไม่ใช้โควตาแชท (exempt เหมือน undo)
- [ ] เทสต์ครบ Review Focus 1–3 + ข้อ 4 ผ่าน fake → fail → implement → `npm run test:server` → commit `Ask for consent before the LINE bot uses AI`

### Task 4: เว็บ + rules + README
**Files:** `firestore.rules`, `src/components/AiSection.js` (ใหม่), `src/pages/Settings.js`, `README.md`
- rules: `match /settings/{uid}` read/delete: owner; create/update: owner && keys hasOnly ['aiConsent','aiConsentAt'] && aiConsent is bool && aiConsentAt == request.time
- AiSection: `onSnapshot(doc(db,"settings",uid))`, แสดงสถานะ (ยังไม่ตั้ง/เปิด/ปิด) + คำอธิบายเดียวกับการ์ด + ปุ่มสลับ `setDoc(..., { aiConsent, aiConsentAt: serverTimestamp() })`, error → notify(errorMessage(err),"danger") ตามแบบ LineSection; วาง `<Section title="AI ในแชท LINE">` ต่อจาก Section LINE
- ลบบัญชี: เพิ่ม `batch.delete(doc(db, "settings", current.uid))`
- README ส่วน AI: หนึ่งประโยคว่าบอทขอความยินยอมก่อนใช้ AI และปิดได้ในหน้าตั้งค่า; ส่วนตั้งค่า Firestore: ต้อง Publish rules ใหม่
- [ ] (ไม่มีเทสต์เว็บที่รันได้ที่นี่) ตรวจด้วย `node -e` parse JSX ไม่ได้ → ให้ controller ตรวจด้วยตาและ validate rules ด้วยเครื่องมือ Firebase → commit `Add AI consent switch to settings`
