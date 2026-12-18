// ตรรกะคำถามของ LINE bot (pure — ไม่แตะ Firestore/เครือข่าย)
import { isValidYmd, daysBetween } from "./thaiDate.mjs";
import { isCategory, typeOf } from "./categories.mjs";

export const MAX_RANGE_DAYS = 366;

// คำถามชัด: ข้อความบันทึกไม่ใช้คำพวกนี้ จึงถือเป็นคำถามแม้มีตัวเลข (เช่น "2 อาทิตย์ที่แล้ว...เท่าไหร่")
const STRONG_CUE = /เท่าไหร่|เท่าไร|กี่บาท|เยอะสุด|เยอะที่สุด|มากสุด|มากที่สุด|ใช้ได้วันละ|งบต่อวัน/;

// ขึ้นต้นด้วย "สรุป" + ช่วงเวลา/หมวด ("สรุปค่าใช้จ่ายเมื่อวาน") ก็เป็นคำถาม — "สรุป" คำเดียวไปการ์ดเดือนนี้ก่อนถึงตรงนี้
export const isStrongQuestion = (text) => typeof text === "string" && (STRONG_CUE.test(text) || text.trim().startsWith("สรุป"));

// รวมคำถามอ่อน (ไหม/มั้ย/?/งบ+เหลือ) ที่ใช้ได้เฉพาะตอน parser หาจำนวนเงินไม่เจอ
export function hasQuestionCue(text) {
    if (typeof text !== "string") return false;
    const t = text.trim();
    return isStrongQuestion(t) || /ไหม|มั้ย/.test(t) || t.endsWith("?") || (t.includes("งบ") && t.includes("เหลือ"));
}

export const MAX_DAILY_TARGET = 1_000_000;

const round2 = (x) => Math.round(x * 100) / 100;

function validDate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split("-").map(Number);
    return isValidYmd(y, m, d);
}

// รับผลจาก AI แล้วตรวจให้เข้มก่อนใช้ — ไม่ผ่านคืน null (ห้าม throw)
export function validateQuestion(call, today) {
    try {
        if (!call || typeof call !== "object") return null;
        if (call.name === "budgetStatus") return { name: "budgetStatus" };
        if (call.name === "cannotAnswer") return { name: "cannotAnswer" };
        if (call.name === "dailyAllowance") {
            const a = call.args ?? {};
            if (typeof a !== "object" || Array.isArray(a)) return null;
            const t = a.dailyTarget;
            // Gemini บางครั้งเติม 0 ในช่องที่ไม่บังคับ = ผู้ใช้ไม่ได้พูดตัวเลข
            if (t === undefined || t === null || t === 0) return { name: "dailyAllowance", dailyTarget: null };
            if (typeof t !== "number" || !Number.isFinite(t) || t <= 0 || t > MAX_DAILY_TARGET) return null;
            return { name: "dailyAllowance", dailyTarget: t };
        }
        if (call.name !== "sumTransactions" && call.name !== "topCategories") return null;
        const a = call.args;
        if (!a || typeof a !== "object") return null;
        const { from, type } = a;
        if (!validDate(from) || !validDate(a.to)) return null;
        const to = a.to > today ? today : a.to; // to ในอนาคต -> ตัดเหลือวันนี้
        if (from > to) return null;
        if (daysBetween(from, to) > MAX_RANGE_DAYS) return null;
        if (type !== "expense" && type !== "income") return null;
        let category = null;
        if (a.category !== undefined && a.category !== null && a.category !== "") {
            if (typeof a.category !== "string" || !isCategory(a.category) || typeOf(a.category) !== type) return null;
            category = a.category;
        }
        return { name: call.name, from, to, type, category };
    } catch {
        return null;
    }
}

export function sumRows(rows, { type, category }) {
    let total = 0;
    let count = 0;
    for (const r of rows) {
        if (r.type !== type || (category && r.category !== category)) continue;
        total += r.amount;
        count++;
    }
    return { total: round2(total), count };
}

export function rankCategories(rows, type, n = 3) {
    const by = new Map();
    for (const r of rows) if (r.type === type) by.set(r.category, (by.get(r.category) || 0) + r.amount);
    return [...by]
        .map(([category, total]) => ({ category, total: round2(total) }))
        .sort((x, y) => y.total - x.total)
        .slice(0, n);
}

// คำนวณวงเงินต่อวันจากวันนี้ถึงสิ้นเดือน (today = "YYYY-MM-DD" เวลาไทย) — ไม่มีเป้าเลย (ไม่มี dailyTarget และไม่มีงบ) คืน null
export function computeAllowance({ today, spent, budget, dailyTarget }) {
    const [y, m, d] = today.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const target = dailyTarget ? round2(dailyTarget * daysInMonth) : budget > 0 ? budget : null;
    if (target === null) return null;
    const daysLeft = daysInMonth - d + 1;
    const remaining = round2(target - spent);
    return { target, daysInMonth, daysLeft, remaining, perDay: remaining > 0 ? Math.floor(remaining / daysLeft) : 0 };
}
