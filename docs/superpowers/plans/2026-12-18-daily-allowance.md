# dailyAllowance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** บอทตอบว่าตั้งแต่วันนี้ใช้ได้วันละเท่าไหร่ให้ไม่เกินเป้ารายเดือน
**Architecture:** เพิ่มฟังก์ชันที่ 5 ในระบบถามยอด: declaration+prompt (ai.mjs), validate+คำนวณ (question.mjs), ข้อความ (messages.mjs), ต่อสายใน answerQuestion (bot.mjs)
**Spec:** `docs/superpowers/specs/2026-12-18-daily-allowance-design.md`

## Global Constraints
- commit ชื่อ `Thanakorn Pengklin <112630087+Littlebluebies@users.noreply.github.com>` ไม่มี trailer ของ Claude
- ไม่เพิ่ม dependency; ไม่ log ข้อความผู้ใช้/args
- `npm run test:server` (`deps.test.mjs` fail 1 ข้อในเครื่องนี้ — ปกติ)

## Review Focus
1. dailyTarget แปลก (string "200", 0, ติดลบ, NaN, 1e9) → validate ไม่ผ่าน ไม่ throw
2. ไม่มีงบและไม่มี dailyTarget → ข้อความแนะนำ ไม่ใช่หาร 0
3. วันสุดท้ายของเดือน (วันที่เหลือ = 1) และวันที่ 1
4. ใช้เกินเป้าแล้ว → ไม่มีตัวเลขติดลบในคำตอบ
5. dailyAllowance ใช้โควตา/consent เหมือนคำถามอื่น (ผ่าน answerQuestion เดิม)

---

### Task 1: logic + declaration + messages
**Files:** `api/_lib/question.mjs`, `api/_lib/ai.mjs`, `api/_lib/messages.mjs`, `api/_lib/thaiDate.mjs` (ถ้าต้องมี helper จำนวนวันของเดือน), tests `question.test.mjs`, `ai.question.test.mjs`, `messages.test.mjs`
**Produces:**
- `validateQuestion({name:"dailyAllowance", args}, today)` → `{ name: "dailyAllowance", dailyTarget: number|null }` หรือ null
- `computeAllowance({ today, spent, budget, dailyTarget })` → `{ target, daysInMonth, daysLeft, remaining, perDay }` (pure; target = dailyTarget ? dailyTarget×daysInMonth : budget; daysLeft = daysInMonth − day + 1; remaining = target − spent ปัด 2 ตำแหน่ง; perDay = remaining > 0 ? Math.floor(remaining / daysLeft) : 0)
- `QUESTION_FUNCTIONS` เพิ่ม `{ name: "dailyAllowance", description: "คำนวณว่าตั้งแต่วันนี้ถึงสิ้นเดือนใช้ได้วันละเท่าไหร่ ให้รวมทั้งเดือนไม่เกินเป้า", parameters: { type: "OBJECT", properties: { dailyTarget: { type: "NUMBER", description: "เป้าใช้เงินต่อวันที่ผู้ใช้พูดถึง (บาท) ถ้าไม่ได้พูดให้เว้นไว้", nullable: true } } } }` วางก่อน cannotAnswer
- prompt เพิ่มกติกา: `- ถามว่าใช้ได้วันละเท่าไหร่ / งบต่อวัน / ถ้าคุมวันละ X -> dailyAllowance (ใส่ X ใน dailyTarget ถ้ามี)`
- `allowanceAnswer({ today, target, daysInMonth, daysLeft, spent, remaining, perDay, dailyTarget })` textMessage + FOOTER:
  - ปกติ: `เป้าเดือนนี้ 6,200 บาท (วันละ 200 × 31 วัน) ใช้ไปแล้ว 4,445 บาท เหลือ 1,755 บาท อีก 14 วัน (รวมวันนี้) ใช้ได้วันละ 125 บาท`
  - ไม่มี dailyTarget: ส่วนวงเล็บเป็น `(งบที่ตั้งไว้ในเว็บ)` → `เป้าเดือนนี้ 13,000 บาท (งบที่ตั้งไว้ในเว็บ) ใช้ไปแล้ว 4,445 บาท เหลือ 8,555 บาท อีก 14 วัน (รวมวันนี้) ใช้ได้วันละ 611 บาท`
  - เกิน: `เป้าเดือนนี้ 3,100 บาท (วันละ 100 × 31 วัน) ใช้ไปแล้ว 4,445 บาท เกินเป้าไปแล้ว 1,345 บาท ถ้าจะให้ทั้งเดือนใกล้เป้าที่สุด ควรงดใช้เพิ่มถึงสิ้นเดือน`
- `MSG.allowanceNoTarget` = `ยังไม่ได้ตั้งงบเดือนนี้ ตั้งได้ในเว็บ หรือถามพร้อมตัวเลข เช่น “ถ้าคุมวันละ 200 ใช้ได้วันละเท่าไหร่”`
- [ ] เทสต์ (รวม Review Focus 1–4 และ drift test เดิมที่ครอบทุกฟังก์ชันใน QUESTION_FUNCTIONS) → fail → implement → ผ่าน → commit `Add the daily allowance question logic and messages`

### Task 2: bot
**Files:** `api/_lib/bot.mjs`, test `bot.question.test.mjs`
- ใน answerQuestion: `dailyAllowance` → `monthTotals` (เดือนนี้) + `getBudget(uid, monthKey(today))` → `computeAllowance` → target 0 ไม่มี dailyTarget → `textMessage(MSG.allowanceNoTarget)`; ไม่งั้น `allowanceAnswer`
- [ ] เทสต์ด้วย fake store (มีงบ/ไม่มีงบ/มี dailyTarget/เกิน, ผู้ใช้อื่นไม่ถูกนับ) → fail → implement → `npm run test:server` → commit `Answer daily allowance questions in the LINE bot`
