// อ่านข้อความรายรับ-รายจ่ายด้วย Gemini แล้วตรวจผลก่อนส่งต่อให้ bot
import { MAX_ITEMS, MAX_AMOUNT, MAX_NOTE } from "./parse.mjs";
import { CATEGORIES, isCategory, typeOf } from "./categories.mjs";
import { isValidYmd, addDays } from "./thaiDate.mjs";

export const GEMINI_URL = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

const RESPONSE_SCHEMA = {
    type: "OBJECT",
    properties: {
        date: { type: "STRING", nullable: true },
        items: {
            type: "ARRAY",
            items: {
                type: "OBJECT",
                properties: {
                    note: { type: "STRING" },
                    amount: { type: "NUMBER" },
                    type: { type: "STRING", enum: ["expense", "income"] },
                    category: { type: "STRING", nullable: true, enum: CATEGORIES.map((c) => c.key) },
                },
                required: ["note", "amount", "type", "category"],
            },
        },
    },
    required: ["date", "items"],
};

// ส่วนหัว prompt ที่ใช้ร่วมกันทั้งข้อความและรูป: วันนี้ + รายชื่อหมวด
const promptHead = (today) => `วันนี้คือ ${today}
หมวดที่ใช้ได้ (key: ชื่อหมวด):
${CATEGORIES.map((c) => `- ${c.key}: ${c.label}`).join("\n")}`;

const buildPrompt = (today) => `คุณคือผู้ช่วยอ่านข้อความบันทึกรายรับ-รายจ่ายภาษาไทย แล้วตอบเป็น JSON ตามโครงสร้างที่กำหนดเท่านั้น
${promptHead(today)}
กติกา:
- ถ้ามีการหารจ่ายกัน ให้ใช้เฉพาะส่วนของผู้ใช้เป็น amount และบอกการหารไว้ใน note เช่น "ชาบู (หาร 4)"
- ตัวเลขที่เขียนเป็นคำให้แปลงเป็นตัวเลข เช่น "พันสอง" = 1200
- ถ้าไม่แน่ใจหมวด ให้ใส่ category เป็น null
- ถ้าข้อความไม่ใช่รายการเงิน ให้คืน items เป็น []
- วันที่แบบ 5/11 คือ วัน/เดือน (day/month) ไม่ใช่ เดือน/วัน
- ปีพุทธศักราช (เลขปีมากกว่า 2400) ให้ลบ 543 เป็นปี ค.ศ.
- date ใส่เฉพาะเมื่อข้อความระบุวัน (รูปแบบ YYYY-MM-DD) ถ้าไม่ระบุให้เป็น null`;

const buildImagePrompt = (today) => `คุณคือผู้ช่วยอ่านรูปสลิปโอนเงินหรือใบเสร็จภาษาไทย แล้วตอบเป็น JSON ตามโครงสร้างที่กำหนดเท่านั้น
${promptHead(today)}
กติกา:
- ภาพเป็นสลิปโอนเงินหรือใบเสร็จ ให้คืน items เพียง 1 รายการ เป็นยอดรวมทั้งหมด (type เป็น "expense")
- สลิปโอนเงิน: note คือ "โอนให้ <ชื่อผู้รับ>"
- ใบเสร็จ: note คือชื่อร้าน
- ห้ามคัดลอกเลขบัญชีลงใน note
- date คือวันที่ที่ปรากฏในภาพ (รูปแบบ YYYY-MM-DD) ปีพุทธศักราช (เลขปีมากกว่า 2400) ให้ลบ 543 เป็นปี ค.ศ.
- วันที่ภาษาไทยอย่าง "1 ธ.ค. 69" คือ 2026-12-01
- ถ้าไม่เห็นวันที่ในภาพให้ date เป็น null
- ถ้าไม่แน่ใจหมวด ให้ใส่ category เป็น null
- ถ้าภาพไม่ใช่สลิปหรือใบเสร็จ ให้คืน items เป็น []`;

// ตรวจผลจาก AI: คืน null ถ้ารูปทรงผิด, ทิ้งรายการที่ใช้ไม่ได้
export function validateAiResult(raw, today) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.items) || raw.items.length > MAX_ITEMS) return null;
    const items = [];
    for (const it of raw.items) {
        if (!it || typeof it !== "object") continue;
        if (typeof it.amount !== "number" || !Number.isFinite(it.amount) || it.amount <= 0 || it.amount > MAX_AMOUNT) continue;
        const amount = Math.round(it.amount * 100) / 100; // ปัดทศนิยม 2 ตำแหน่งเหมือน rule parser
        if (amount <= 0) continue;
        const category = isCategory(it.category) ? it.category : null;
        const type = category ? typeOf(category) : it.type === "income" ? "income" : "expense";
        items.push({ note: String(it.note ?? "").trim().slice(0, MAX_NOTE), amount, type, category });
    }
    return { date: validDate(raw.date, today), items };
}

function validDate(date, today) {
    const m = typeof date === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
    if (!m || !isValidYmd(Number(m[1]), Number(m[2]), Number(m[3])) || date > today) return null;
    return date;
}

// คืนฟังก์ชัน (input, today) => ผลลัพธ์ | null — input เป็นข้อความ หรือ { image: { bytes, mimeType } }
// รูปใช้ imageModel (คิดระดับ low ให้อ่านไทยแม่นขึ้น) ถ้าพัง/ช้า -> อ่านรูปเดิมซ้ำด้วย model
// ไม่ throw และไม่ log ข้อความ/รูป/ผลลัพธ์
export function createAiParser({ apiKey, model, imageModel = model, fetchImpl = fetch, timeoutMs = 8000, imageTimeoutMs = 12000, log = console.warn }) {
    const call = async (name, input, today, timeout, thinking) => {
        try {
            const image = typeof input === "string" ? null : input?.image;
            const part = image ? { inlineData: { mimeType: image.mimeType, data: image.bytes.toString("base64") } } : { text: input };
            const res = await fetchImpl(GEMINI_URL(name), {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: image ? buildImagePrompt(today) : buildPrompt(today) }] },
                    contents: [{ role: "user", parts: [part] }],
                    generationConfig: {
                        responseMimeType: "application/json",
                        responseSchema: RESPONSE_SCHEMA,
                        ...(thinking && { thinkingConfig: { thinkingLevel: thinking } }),
                    },
                }),
                signal: AbortSignal.timeout(timeout),
            });
            if (!res.ok) {
                log("gemini http", res.status); // log เฉพาะสถานะ ไม่ log ข้อความ/รูป/ผลลัพธ์
                return null;
            }
            const data = await res.json();
            const out = data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (typeof out !== "string") return null;
            return validateAiResult(JSON.parse(out), today);
        } catch (err) {
            log("gemini error", err?.name);
            return null;
        }
    };
    return async (input, today) => {
        if (typeof input === "string") return call(model, input, today, timeoutMs);
        if (imageModel === model) return call(model, input, today, imageTimeoutMs);
        // ponytail: สำรองแค่ 1 ชั้น (imageModel -> model) รวมรอไม่เกิน ~20 วินาที
        return (await call(imageModel, input, today, imageTimeoutMs, "low")) ?? call(model, input, today, timeoutMs);
    };
}

const WEEKDAYS = ["วันอาทิตย์", "วันจันทร์", "วันอังคาร", "วันพุธ", "วันพฤหัสบดี", "วันศุกร์", "วันเสาร์"];
const DATE_RANGE = {
    from: { type: "STRING", description: "วันเริ่มต้น YYYY-MM-DD" },
    to: { type: "STRING", description: "วันสิ้นสุด YYYY-MM-DD (ไม่เกินวันนี้)" },
};
const CATEGORY_PROP = { type: "STRING", nullable: true, enum: CATEGORIES.map((c) => c.key) };

export const QUESTION_FUNCTIONS = [
    {
        name: "sumTransactions",
        description: "รวมยอดรายรับหรือรายจ่ายในช่วงวันที่ (กรองตามหมวดได้)",
        parameters: {
            type: "OBJECT",
            properties: { ...DATE_RANGE, type: { type: "STRING", enum: ["expense", "income"] }, category: CATEGORY_PROP },
            required: ["from", "to", "type"],
        },
    },
    {
        name: "topCategories",
        description: "จัดอันดับหมวดที่มียอดมากที่สุดในช่วงวันที่ ของรายจ่ายหรือรายรับ",
        parameters: {
            type: "OBJECT",
            properties: { ...DATE_RANGE, type: { type: "STRING", enum: ["expense", "income"], description: "expense = รายจ่าย, income = รายรับ" } },
            required: ["from", "to", "type"],
        },
    },
    { name: "budgetStatus", description: "ดูสถานะงบประมาณของเดือนนี้" },
    {
        name: "dailyAllowance",
        description: "คำนวณว่าตั้งแต่วันนี้ถึงสิ้นเดือนใช้ได้วันละเท่าไหร่ ให้รวมทั้งเดือนไม่เกินเป้า",
        parameters: {
            type: "OBJECT",
            properties: { dailyTarget: { type: "NUMBER", description: "เป้าใช้เงินต่อวันที่ผู้ใช้พูดถึง (บาท) ต้องเป็นตัวเลขต่อวันเท่านั้น (คำว่า วันละ/ต่อวัน) ถ้าเป็นยอดทั้งเดือนให้เว้นไว้ ถ้าไม่ได้พูดให้เว้นไว้", nullable: true } },
        },
    },
    { name: "cannotAnswer", description: "ตอบไม่ได้ เช่น คำถามเปรียบเทียบ หรือไม่เกี่ยวกับรายรับ-รายจ่าย" },
];

// ช่วงเวลาที่คำนวณในโค้ด (สัปดาห์เริ่มวันจันทร์) เพื่อไม่ให้โมเดลคิดวันเอง
function questionRanges(today) {
    const monthStart = `${today.slice(0, 7)}-01`;
    const prevEnd = addDays(monthStart, -1);
    const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    const monday = addDays(today, -sinceMonday);
    return { yesterday: addDays(today, -1), monday, prevMonday: addDays(monday, -7), prevSunday: addDays(monday, -1), monthStart, prevStart: `${prevEnd.slice(0, 8)}01`, prevEnd };
}

export const buildQuestionPrompt = (today) => {
    const r = questionRanges(today);
    return `คุณคือผู้ช่วยตอบคำถามเกี่ยวกับรายรับ-รายจ่ายของผู้ใช้ เลือกเรียกฟังก์ชันที่เหมาะสมเพียงหนึ่งฟังก์ชัน
วันนี้คือ ${WEEKDAYS[new Date(`${today}T12:00:00+07:00`).getUTCDay()]}ที่ ${today}
หมวดที่ใช้ได้ (key: ชื่อหมวด):
${CATEGORIES.map((c) => `- ${c.key}: ${c.label}`).join("\n")}
กติกาช่วงเวลา (รูปแบบ YYYY-MM-DD):
- วันนี้ = ${today}
- เมื่อวาน = ${r.yesterday}
- เมื่อวานซืน = ${addDays(today, -2)}
- อาทิตย์นี้ = ${r.monday} ถึง ${today}
- N วัน/อาทิตย์ที่ผ่านมา หรือที่แล้ว (มีตัวเลข) = ย้อนหลังนับรวมวันนี้ เช่น 7 วันที่ผ่านมา = ${addDays(today, -6)} ถึง ${today}, 2 อาทิตย์ที่ผ่านมา = ${addDays(today, -13)} ถึง ${today}
- อาทิตย์ก่อน / อาทิตย์ที่แล้ว / สัปดาห์ที่แล้ว (ไม่มีตัวเลข) = ${r.prevMonday} ถึง ${r.prevSunday}
- เดือนนี้ = ${r.monthStart} ถึง ${today}
- เดือนก่อน = ${r.prevStart} ถึง ${r.prevEnd}
- เดือน X ที่ไม่ระบุปี = เดือน X ครั้งล่าสุดที่ไม่เกินวันนี้ (ถ้าเป็นเดือนนี้ ให้ถึงวันนี้)
- ไม่ระบุช่วงเวลา = เดือนนี้
- to ต้องไม่เกินวันนี้
กติกาเลือกฟังก์ชัน:
- "สรุป" หรือ "ค่าใช้จ่าย" ของช่วงเวลา = ยอดรวมรายจ่ายของช่วงนั้น (sumTransactions ไม่ระบุหมวด) ยกเว้นถามรายรับ
- คำถามที่มีคำว่า วันละ หรือ ต่อวัน -> dailyAllowance แม้มีคำว่างบ (ใส่ตัวเลขต่อวันใน dailyTarget ถ้ามี) เช่น ไม่เกินวันละ 200 -> dailyTarget 200, ใช้ได้วันละเท่าไหร่ -> dailyTarget เว้นไว้
- งบเหลือเท่าไหร่ / ใช้ไปกี่ % ของเดือน (ไม่ใช่ต่อวัน) -> budgetStatus
- คำถามเปรียบเทียบ หรือไม่เกี่ยวกับรายรับ-รายจ่าย -> cannotAnswer`;
};

// คืนฟังก์ชัน (text, today) => { name, args } | null — คืน functionCall ตัวแรกตามที่ Gemini เลือก (ไม่ตรวจ args)
// ไม่ throw และไม่ log ข้อความ/args/ผลลัพธ์
export function createAiQuestion({ apiKey, model, fetchImpl = fetch, timeoutMs = 8000, log = console.warn }) {
    return async (text, today) => {
        try {
            const res = await fetchImpl(GEMINI_URL(model), {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: buildQuestionPrompt(today) }] },
                    contents: [{ role: "user", parts: [{ text }] }],
                    tools: [{ functionDeclarations: QUESTION_FUNCTIONS }],
                    toolConfig: { functionCallingConfig: { mode: "ANY" } },
                }),
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (!res.ok) {
                log("gemini http", res.status);
                return null;
            }
            const data = await res.json();
            const parts = data?.candidates?.[0]?.content?.parts;
            const call = Array.isArray(parts) ? parts.find((p) => p?.functionCall)?.functionCall : null;
            if (!call || typeof call.name !== "string") return null;
            return { name: call.name, args: call.args ?? {} };
        } catch (err) {
            log("gemini error", err?.name);
            return null;
        }
    };
}
