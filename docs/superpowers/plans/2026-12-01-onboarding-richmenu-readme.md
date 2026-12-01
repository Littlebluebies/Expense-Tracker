# Rich menu + README สำหรับคนที่ไม่ใช่สาย dev + วิดีโอสั้น — แผนการลงมือ

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ผู้ใช้แชท LINE เข้าเว็บและใช้คำสั่งหลักได้ในแตะเดียว และ HR ที่เปิด repo ดูแล้วเข้าใจในหนึ่งนาทีและลองใช้เองได้

**Architecture:** rich menu สร้างใน LINE OA Manager (ไม่มีโค้ด) ใช้รูปที่เรนเดอร์จาก HTML ด้วย Chrome headless, README เพิ่มส่วนบนสุดพร้อมรูปใน `docs/images/`, วิดีโอแนวตั้งเรนเดอร์จาก HTML scene → ffmpeg

**Tech Stack:** HTML/CSS + Chrome headless (รูปและเฟรม) · ffmpeg libx264 · PIL (เบลอข้อมูลส่วนตัว) · Markdown

**Spec:** `docs/superpowers/specs/2026-12-01-onboarding-richmenu-readme-design.md`

## Global Constraints

- ห้ามมีชื่อจริง เลขบัญชี หรือเลขพร้อมเพย์ที่อ่านออก ในรูปหรือวิดีโอที่ commit หรือส่งออก (เบลอก่อนใช้ทุกครั้ง)
- rich menu: 2500×843 px, 3 ช่องเท่ากัน: `เปิดเว็บแอป` → `https://expense-tracker-seven-red-52.vercel.app/dashboard`, `สรุปเดือนนี้` → ข้อความ `สรุป`, `วิธีใช้` → ข้อความ `วิธีใช้`; PNG หรือ JPEG ไม่เกิน 1 MB
- วิดีโอ: 1080×1920, 30 fps, 40–60 วินาที, H.264 MP4 ≤ 10 MB, ไม่มีเสียงพากย์
- README: เนื้อหาเดิมทั้งหมดคงอยู่ เพิ่มส่วนใหม่ไว้ก่อน `## เริ่มใช้`
- commit ในชื่อ `Thanakorn Pengklin <112630087+Littlebluebies@users.noreply.github.com>` ไม่มี trailer ของ Claude
- เอกสารเตรียมสัมภาษณ์ไม่อยู่ใน repo

## Review Focus

1. **ข้อความไทยในรูป rich menu และวิดีโอ:** สระหรือวรรณยุกต์ซ้อนเพี้ยนกับฟอนต์ที่มี → เปิดดูรูปจริงทุกรูปก่อนส่ง
2. **รูป rich menu อ่านไม่ออกบนมือถือจอเล็ก:** ป้ายต้องใหญ่พอเมื่อย่อเหลือกว้างประมาณ 375 px → ย่อรูปตรวจดู
3. **ข้อมูลส่วนตัวหลุด:** เช่นชื่อจริงของผู้รับและผู้โอนในสลิป และเลขพร้อมเพย์ → ตรวจทุกเฟรมตัวอย่างและทุกรูปใน `docs/images/`
4. **วิดีโอเกิน 10 MB:** GitHub จะไม่รับ → เช็กขนาดไฟล์หลังเรนเดอร์
5. **ลิงก์ใน README เสีย:** ทั้งลิงก์เว็บ ลิงก์เพิ่มเพื่อน และพาธรูป → ตรวจทุกลิงก์และทุกพาธ

---

### Task 1: rich menu และข้อความวิธีใช้ของบอท

**Files:** Create `docs/images/richmenu.png` และ scratch HTML นอก repo · Modify `api/_lib/messages.mjs` (`HELP`) · Test `api/_lib/messages.test.mjs`

- [ ] เขียนเทสต์ที่ fail: `HELP` มีบรรทัดที่ match `/ส่งรูปสลิป/` และ `MSG`/ปุ่มยังอยู่ใน 20 ตัวอักษร (เทสต์เดิม)
- [ ] เพิ่มบรรทัด `• ส่งรูปสลิปหรือใบเสร็จได้เลย` ใน `HELP` → `npm run test:server` ผ่าน
- [ ] เรนเดอร์ `richmenu.png` 2500×843 (สีจากธีมเว็บ) ด้วย Chrome headless → เปิดดูรูปเต็มขนาดและรูปที่ย่อเหลือกว้าง 375 px
- [ ] เขียนขั้นตอนสร้าง rich menu ใน OA Manager ส่งให้เจ้าของโปรเจกต์ (ไม่อยู่ใน repo)
- [ ] Commit `Mention slip photos in the bot help and add the rich menu image`

### Task 2: README ส่วนบนสำหรับคนที่ไม่ใช่สาย dev

**Files:** Modify `README.md` · Create `docs/images/*` (รูปที่เบลอแล้ว + แผนภาพ)

- [ ] ส่งรายการภาพหน้าจอที่ต้องการให้เจ้าของโปรเจกต์ (เฉพาะที่ยังไม่มีในแชท) และขอลิงก์ `lin.ee/...` หรือรูป QR เพิ่มเพื่อน
- [ ] ทำแผนภาพการทำงาน (ข้อความ/รูป → กฎ → AI → ตรวจผล → การ์ดยืนยัน) เป็น PNG
- [ ] ปิดข้อมูลส่วนตัวในทุกรูปด้วย PIL (pixelate หรือทึบ) แล้วเปิดดูทีละรูป
- [ ] เขียนส่วนใหม่ก่อน `## เริ่มใช้`: ประโยคเดียว + รูปหลัก, ปุ่มเว็บ + QR, ลองใช้ 3 ขั้นตอน (ขั้นละรูป), ฟีเจอร์ AI 3 ภาพ, ที่วางวิดีโอ
- [ ] ตรวจทุกลิงก์และพาธรูป (`test -f` ทุกพาธ)
- [ ] Commit `Add a quick visual guide to the top of the README`

### Task 3: วิดีโอสั้นแนวตั้ง

**Files:** scratch นอก repo · Output `onboarding-short.mp4` (ส่งให้เจ้าของโปรเจกต์ อัปโหลดเองผ่านหน้าแก้ README บน GitHub)

- [ ] เขียน storyboard 6–8 ซีน (ปัญหา → พิมพ์ในแชท → AI ภาษาพูด → สลิป → เว็บและกราฟ → ลองใช้)
- [ ] ทำ HTML ต่อซีน แล้วส่งภาพตัวอย่าง 3–4 เฟรมให้เจ้าของโปรเจกต์ดูก่อน
- [ ] เรนเดอร์ทีละซีน (ไฟล์ละซีน, crossfade อยู่ในไฟล์) → concat `-c copy` → เช็กความยาว 40–60 วินาที และขนาด ≤ 10 MB
- [ ] ส่ง MP4 และวิธีอัปโหลดเข้า README

### Task 4: เอกสารเตรียมสัมภาษณ์ (ไม่อยู่ใน repo)

- [ ] เขียนตามสเปกข้อ 6 แล้วส่งเป็นเอกสารส่วนตัว
