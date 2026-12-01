import { createHmac, timingSafeEqual } from "node:crypto";

// ตรวจว่า request มาจาก LINE จริง: x-line-signature = base64(HMAC-SHA256(channel secret, raw body))
export function verifySignature(rawBody, signature, secret) {
    if (!signature || !secret) return false;
    const expected = createHmac("sha256", secret).update(rawBody).digest();
    const given = Buffer.from(signature, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
}

// reply message ไม่นับโควตาข้อความของ LINE (push นับ) -> ใช้แค่ reply
export async function replyMessage(replyToken, messages, accessToken, fetchImpl = fetch) {
    if (!messages.length) return;
    const res = await fetchImpl("https://api.line.me/v2/bot/message/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ replyToken, messages }),
    });
    if (!res.ok) throw new Error(`LINE reply failed (${res.status}): ${await res.text()}`);
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// ดึงรูปที่ผู้ใช้ส่งมา: คืน null ทุกกรณีที่อ่านไม่ได้หรือใหญ่เกิน ห้าม throw และห้าม log ข้อมูลรูป
export async function fetchContent(messageId, accessToken, fetchImpl = fetch, timeoutMs = 5000) {
    try {
        const res = await fetchImpl(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(timeoutMs), // ค้างเกินกำหนด -> abort แล้ว catch คืน null
        });
        if (!res.ok) return null;
        if (Number(res.headers.get("content-length")) > MAX_IMAGE_BYTES) return null;
        const bytes = Buffer.from(await res.arrayBuffer());
        // header อาจไม่มี/ไม่จริง -> เช็กขนาดจริงอีกครั้ง
        if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
        return { bytes, mimeType: res.headers.get("content-type") || "image/jpeg" };
    } catch {
        return null;
    }
}

// loading animation ใช้ได้เฉพาะแชท 1:1 และหายเองเมื่อบอทตอบ; พลาดไม่เป็นไร
export async function startLoading(chatId, accessToken, fetchImpl = fetch) {
    try {
        await fetchImpl("https://api.line.me/v2/bot/chat/loading/start", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({ chatId, loadingSeconds: 20 }),
        });
    } catch {
        // ไม่ต้องทำอะไร
    }
}
