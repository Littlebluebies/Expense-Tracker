// อ่านข้อความรายรับ-รายจ่ายด้วย Gemini แล้วตรวจผลก่อนส่งต่อให้ bot
import { MAX_ITEMS, MAX_AMOUNT, MAX_NOTE } from "./parse.mjs";
import { CATEGORIES, isCategory, typeOf } from "./categories.mjs";
import { isValidYmd } from "./thaiDate.mjs";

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

const buildPrompt = (today) => `คุณคือผู้ช่วยอ่านข้อความบันทึกรายรับ-รายจ่ายภาษาไทย แล้วตอบเป็น JSON ตามโครงสร้างที่กำหนดเท่านั้น
วันนี้คือ ${today}
หมวดที่ใช้ได้ (key: ชื่อหมวด):
${CATEGORIES.map((c) => `- ${c.key}: ${c.label}`).join("\n")}
กติกา:
- ถ้ามีการหารจ่ายกัน ให้ใช้เฉพาะส่วนของผู้ใช้เป็น amount และบอกการหารไว้ใน note เช่น "ชาบู (หาร 4)"
- ตัวเลขที่เขียนเป็นคำให้แปลงเป็นตัวเลข เช่น "พันสอง" = 1200
- ถ้าไม่แน่ใจหมวด ให้ใส่ category เป็น null
- ถ้าข้อความไม่ใช่รายการเงิน ให้คืน items เป็น []
- วันที่แบบ 5/11 คือ วัน/เดือน (day/month) ไม่ใช่ เดือน/วัน
- ปีพุทธศักราช (เลขปีมากกว่า 2400) ให้ลบ 543 เป็นปี ค.ศ.
- date ใส่เฉพาะเมื่อข้อความระบุวัน (รูปแบบ YYYY-MM-DD) ถ้าไม่ระบุให้เป็น null`;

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

// คืนฟังก์ชัน (text, today) => ผลลัพธ์ | null — ไม่ throw และไม่ log ข้อความผู้ใช้
export function createAiParser({ apiKey, model, fetchImpl = fetch, timeoutMs = 8000, log = console.warn }) {
    return async (text, today) => {
        try {
            const res = await fetchImpl(GEMINI_URL(model), {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
                body: JSON.stringify({
                    systemInstruction: { parts: [{ text: buildPrompt(today) }] },
                    contents: [{ role: "user", parts: [{ text }] }],
                    generationConfig: { responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA },
                }),
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (!res.ok) {
                log("gemini http", res.status); // log เฉพาะสถานะ ไม่ log ข้อความ/ผลลัพธ์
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
}
