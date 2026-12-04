// lineUsage/{uid} = { day, dayCount, minute, minuteCount, warnedDay, warnedMinute, aiDay, aiCount, limitPerDay?, limitPerMinute?, aiLimitPerDay? }
// เกินเกณฑ์ -> เตือนครั้งเดียวต่อช่วง แล้วเงียบ (ไม่ตอบ ไม่เขียน)
// next = null แปลว่าไม่ต้องเขียนอะไรกลับ
export function decideQuota(usage, { today, minute, limits }) {
    const next = { ...(usage || {}) };
    const perDay = next.limitPerDay ?? limits.perDay;
    const perMinute = next.limitPerMinute ?? limits.perMinute;

    if (next.day !== today) Object.assign(next, { day: today, dayCount: 0, warnedDay: false });
    if (next.minute !== minute) Object.assign(next, { minute, minuteCount: 0, warnedMinute: false });

    if (next.dayCount >= perDay) {
        if (next.warnedDay) return { decision: "silent", next: null };
        next.warnedDay = true;
        return { decision: "warnDay", next };
    }
    if (next.minuteCount >= perMinute) {
        if (next.warnedMinute) return { decision: "silent", next: null };
        next.warnedMinute = true;
        return { decision: "warnMinute", next };
    }
    next.dayCount += 1;
    next.minuteCount += 1;
    return { decision: "ok", next };
}

// โควตาเรียก AI ต่อวัน: ใช้ field aiDay/aiCount ในเอกสารเดียวกับ decideQuota (ไม่แตะ counter ของแชต)
// aiLimitPerDay ในเอกสารชนะ limit; ค่าที่ไม่ใช่จำนวนเต็มไม่ติดลบ -> ถือเป็น 0 (ปิด AI)
// next = null แปลว่าปฏิเสธและไม่ต้องเขียนอะไรกลับ
export function decideAiQuota(usage, { today, limit }) {
    const next = { ...(usage || {}) };
    const cap = next.aiLimitPerDay ?? limit;
    const max = Number.isInteger(cap) && cap >= 0 ? cap : 0;

    if (next.aiDay !== today) Object.assign(next, { aiDay: today, aiCount: 0 });
    if (next.aiCount >= max) return { ok: false, next: null };
    next.aiCount += 1;
    return { ok: true, next };
}

// โควตา AI รวมทั้งระบบต่อวัน: lineUsage/_global = { day, count }; limit ที่ไม่ใช่จำนวนเต็มไม่ติดลบ -> 0 (ปิด AI)
// next = null แปลว่าปฏิเสธและไม่ต้องเขียนอะไรกลับ
export function decideGlobalAi(global, { today, limit }) {
    const max = Number.isInteger(limit) && limit >= 0 ? limit : 0;
    const next = global && global.day === today ? { ...global } : { day: today, count: 0 };
    if (next.count >= max) return { ok: false, next: null };
    next.count += 1;
    return { ok: true, next };
}
