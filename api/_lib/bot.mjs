import { learnKey, matchCategory, parseMessage } from "./parse.mjs";
import { decodePostback } from "./postback.mjs";
import { isCategory, typeOf } from "./categories.mjs";
import { addDays, bangkokYmd, dayStart, isValidYmd, minuteIndex, monthBounds, monthKey, noonBangkok } from "./thaiDate.mjs";
import { computeAllowance, hasQuestionCue, isStrongQuestion, rankCategories, sumRows, validateQuestion } from "./question.mjs";
import {
    MSG, aiOffMessage, allowanceAnswer, categoryQuickReply, consentCard, dateCard, errorText, fixItemsQuickReply, helpMessage, limitMessage,
    monthSummaryMessage, notLinkedMessage, questionScope, questionUnavailable, statusText, sumAnswer, summaryCard, textMessage, topAnswer, welcomeMessage,
} from "./messages.mjs";

export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_WORDS = 500;
const SUMMARY_WORDS = new Set(["สรุป", "เดือนนี้", "สรุปเดือนนี้"]);
const HELP_WORDS = new Set(["วิธีใช้", "help"]);
// ถอน/ให้ความยินยอมใช้ AI ในแชทได้ง่ายเท่ากับตอนกดยอมรับ (PDPA)
const AI_WORDS = new Map([["ปิดai", false], ["เปิดai", true], ["ใช้ai", true]]);
const YMD = /^\d{4}-\d{2}-\d{2}$/;
// ท้ายข้อความที่เป็นแค่คำลงท้าย เครื่องหมาย หรืออีโมจิ ไม่ต้องส่งให้ AI
const POLITE = /ครับ|คับ|ค่ะ|คะ|ค่า|นะ|จ้า|จ้ะ|จ๊ะ|ฮะ|เลย|น้า|[\s\p{P}\p{S}\p{Extended_Pictographic}\u200d\ufe0f]/gu;
const politeOnly = (tail) => !tail || tail.replace(POLITE, "") === "";

// event หนึ่งตัวจาก webhook -> ข้อความที่จะตอบ ([] = ไม่ตอบ)
// deps = { store, now, limits, webUrl, ai, ask?, getImage?, startLoading? }
// getImage(messageId) -> { bytes, mimeType } | null, startLoading(lineUserId) -> Promise<void> (store ดู interface ใน testing/fakes.mjs และ store.mjs)
export async function handleEvent(event, deps) {
    const { store, now, limits, webUrl } = deps;
    // ตอบเฉพาะแชท 1:1 ในกลุ่ม/ห้อง ข้อความตอบกลับ (รายการ ยอดสรุป) จะโผล่ให้สมาชิกทุกคนเห็น
    if (event?.source?.type !== "user") return [];
    const lineUserId = event?.source?.userId;
    if (!lineUserId || !event.replyToken) return [];
    const isText = event.type === "message" && event.message?.type === "text";
    const isImage = event.type === "message" && event.message?.type === "image";
    if (!isText && !isImage && event.type !== "postback" && event.type !== "follow") return [];

    const link = await store.findLink(lineUserId);
    if (event.type === "follow") return [welcomeMessage(Boolean(link), webUrl)];
    if (!link) return [notLinkedMessage(webUrl)];

    const ctx = { ...deps, uid: link.userId, today: bangkokYmd(now) };
    const pb = event.type === "postback" ? decodePostback(event.postback?.data) : null;
    // เลิกทำ/ยกเลิก ต้องทำได้เสมอ (ทำได้ครั้งเดียวต่อรายการอยู่แล้ว)
    const exempt = pb?.a === "undo" || pb?.a === "cancel" || pb?.a === "consent";
    if (!exempt) {
        const decision = await store.consumeQuota(ctx.uid, { today: ctx.today, minute: minuteIndex(now), limits });
        if (decision === "silent") return [];
        if (decision !== "ok") return [limitMessage(decision, webUrl)];
    }
    if (isImage) return onImage(event, ctx);
    return isText ? onText(event, ctx) : onPostback(event, pb, ctx);
}

// ---------- ข้อความ ----------

async function onText(event, ctx) {
    const { store, uid, today, now, ai, limits } = ctx;
    const text = event.message.text.trim();
    if (SUMMARY_WORDS.has(text)) return [await monthSummary(ctx)];
    if (HELP_WORDS.has(text.toLowerCase())) return [helpMessage()];
    const aiWord = AI_WORDS.get(text.toLowerCase().replace(/\s+/g, ""));
    if (aiWord !== undefined) {
        await store.setAiConsent(uid, aiWord, now);
        return [textMessage(aiWord ? MSG.consentYes : MSG.consentNo)];
    }

    const personal = await store.getWords(uid);
    let parsed = parseMessage(text, { personal, today });
    // ถามยอด: มีคำถาม และกฎอ่านเป็นรายการไม่ได้ ("ค่าข้าว 50 ไหม" ยังเป็นรายการ)
    if (isStrongQuestion(text) || (hasQuestionCue(text) && (parsed.error || parsed.items.length === 0)))
        return [await answerQuestion(text, ctx)];
    if (parsed.error) return [textMessage(errorText(parsed.error))];
    // กฎไม่แน่ใจ (ไม่เจอยอด หรือมีท้ายข้อความที่ข้าม) -> ให้ AI อ่านแทน ถ้ายังมีโควตา
    let source = null;
    const needsAi = ai && (parsed.items.length === 0 || !politeOnly(parsed.ignored));
    if (needsAi) {
        const consent = await store.getAiConsent(uid);
        // ยังไม่ตอบ: ข้อความที่กฎอ่านไม่ได้ถามความยินยอมก่อน ส่วนที่กฎอ่านได้บันทึกตามปกติ
        if (consent === null && parsed.items.length === 0) return [consentCard()];
        if (consent === true) source = await tryAi();
    }
    if (parsed.items.length === 0) return [helpMessage(MSG.noAmount)];

    return startDraft(event.message.id, parsed, source, ctx);

    async function tryAi() {
        try {
            if (await store.consumeAiQuota(uid, { today, limit: limits.aiPerDay, globalLimit: limits.aiGlobalPerDay })) {
                const r = await ai(text, today);
                if (r && r.items.length) {
                    // วันที่นำหน้าที่กฎอ่านได้ชนะ AI; พจนานุกรมส่วนตัวชนะหมวดจาก AI
                    const items = applyPersonal(r.items, personal);
                    parsed = { date: parsed.date ?? r.date, items, ignored: null };
                    return "ai";
                }
            }
        } catch {
            // โควตา/AI พัง -> ใช้ผลจากกฎต่อ (ไม่ log ข้อความผู้ใช้)
        }
        return null;
    }
}

// ---------- คำถามเรื่องยอด ----------

async function answerQuestion(text, ctx) {
    const { store, uid, today, ask, limits, webUrl } = ctx;
    let call = null;
    if (ask) {
        const consent = await store.getAiConsent(uid);
        if (consent === null) return consentCard();
        if (consent === false) return aiOffMessage(webUrl, "question");
    }
    try {
        if (ask && (await store.consumeAiQuota(uid, { today, limit: limits.aiPerDay, globalLimit: limits.aiGlobalPerDay }))) call = await ask(text, today);
    } catch {
        call = null; // โควตา/AI พัง (ไม่ log ข้อความผู้ใช้)
    }
    const q = validateQuestion(call, today);
    if (!q) return questionUnavailable(webUrl);
    if (q.name === "budgetStatus") return monthSummary(ctx);
    if (q.name === "dailyAllowance") return dailyAllowance(ctx, q.dailyTarget);
    if (q.name === "cannotAnswer") return questionScope();
    const rows = await store.listInRange(uid, dayStart(q.from), dayStart(addDays(q.to, 1)));
    if (q.name === "topCategories") {
        return topAnswer({ from: q.from, to: q.to, today, type: q.type, ranked: rankCategories(rows, q.type) });
    }
    const { total, count } = sumRows(rows, { type: q.type, category: q.category });
    return sumAnswer({ from: q.from, to: q.to, today, type: q.type, category: q.category, total, count });
}

// พจนานุกรมส่วนตัวชนะหมวดจาก AI
function applyPersonal(items, personal) {
    return items.map((it) => {
        const m = matchCategory(it.note, personal);
        return m.source === "personal" ? { ...it, category: m.category, type: typeOf(m.category) } : it;
    });
}

// สร้าง draft แล้วถามวัน หรือบันทึกเลยถ้ารู้วัน (ใช้ร่วมกันระหว่างข้อความและรูป)
async function startDraft(id, parsed, source, ctx) {
    const { store, uid, today, now } = ctx;
    await store.deleteExpiredDrafts(uid, now);
    // LINE ส่ง event ซ้ำ -> id เดิม -> createDraft คืน false
    const draft = {
        userId: uid,
        date: null,
        status: "awaitingDate",
        ignored: politeOnly(parsed.ignored) ? null : parsed.ignored, // ซ่อนคำลงท้ายอย่าง "ครับ"
        items: parsed.items.map((it) => ({ ...it, state: "pending", txId: null })),
        createdAt: now,
        expiresAt: new Date(now.getTime() + DRAFT_TTL_MS),
        version: 0,
        ...(source && { source }),
    };
    if (!(await store.createDraft(id, draft))) return [];
    if (!parsed.date) return [dateCard(id, draft, today)];
    return commitDate(id, draft, parsed.date, ctx);
}

// ---------- รูปสลิป/ใบเสร็จ ----------

async function onImage(event, ctx) {
    const { store, uid, today, ai, getImage, limits, startLoading } = ctx;
    if (!ai || !getImage) return [textMessage(MSG.imageNoAi)];
    const consent = await store.getAiConsent(uid);
    if (consent === null) return [consentCard()];
    if (consent === false) return [aiOffMessage(ctx.webUrl, "image")];
    let r;
    try {
        if (!(await store.consumeAiQuota(uid, { today, limit: limits.aiPerDay, globalLimit: limits.aiGlobalPerDay }))) return [textMessage(MSG.imageQuota)];
        try {
            await startLoading?.(event.source.userId);
        } catch {
            // แอนิเมชันรอพัง ไม่กระทบการอ่านรูป
        }
        const image = await getImage(event.message.id);
        r = image ? await ai({ image }, today) : null;
    } catch {
        r = null; // ไม่ log รูป/ผลจาก AI
    }
    if (!r || r.items?.length !== 1) return [textMessage(MSG.imageUnreadable)];
    const personal = await store.getWords(uid);
    return startDraft(event.message.id, { date: r.date, items: applyPersonal(r.items, personal), ignored: null }, "ai", ctx);
}

async function dailyAllowance({ store, uid, today }, dailyTarget) {
    const { start, end } = monthBounds(today);
    const [totals, budget] = await Promise.all([store.monthTotals(uid, start, end), store.getBudget(uid, monthKey(today))]);
    const spent = totals.expense;
    const a = computeAllowance({ today, spent, budget, dailyTarget });
    return a ? allowanceAnswer({ ...a, spent, dailyTarget }) : textMessage(MSG.allowanceNoTarget);
}

async function monthSummary({ store, uid, today, webUrl }) {
    const { start, end } = monthBounds(today);
    const [totals, budget] = await Promise.all([store.monthTotals(uid, start, end), store.getBudget(uid, monthKey(today))]);
    return monthSummaryMessage({ today, ...totals, budget, webUrl });
}

// ---------- บันทึก ----------

const txData = (uid, item, date) => ({
    userId: uid,
    amount: item.amount,
    type: item.type,
    category: item.category,
    note: item.note,
    date: noonBangkok(date),
});

function learnOp(uid, note, category, words) {
    const word = learnKey(note);
    if (!word) return null;
    if (!(word in words) && Object.keys(words).length >= MAX_WORDS) return null;
    return { uid, word, category };
}

async function apply(ctx, id, draft, next, ops, reply) {
    const res = await ctx.store.applyDraft(id, draft.version, {
        draft: next,
        creates: [],
        updates: [],
        deletes: [],
        learn: null,
        ...ops,
    });
    if (!res.ok) return [textMessage(MSG.conflict)];
    return reply(res);
}

const firstPending = (draft) => draft.items.findIndex((it) => it.state === "pending");

const question = (id, draft, k, lead) =>
    categoryQuickReply({ draftId: id, index: k, item: draft.items[k], kind: draft.items[k].type, mode: "pick", lead });

// หลังเลือกวัน: การ์ดสรุป + (ถ้ามี) คำถามหมวดของรายการแรกที่ยังไม่รู้หมวด
function afterSave(id, draft, today) {
    const k = firstPending(draft);
    const card = summaryCard(id, draft, today);
    return k === -1 ? [card] : [card, question(id, draft, k)];
}

// หลังเลือกหมวด/ข้าม: ถามรายการถัดไป หรือจบด้วยการ์ดสรุป
function nextQuestion(id, draft, today, lead) {
    const k = firstPending(draft);
    return k === -1 ? [summaryCard(id, draft, today)] : [question(id, draft, k, lead)];
}

function commitDate(id, draft, date, ctx) {
    const { store, uid, today } = ctx;
    const next = structuredClone(draft);
    next.date = date;
    next.status = "open";
    const creates = [];
    for (const it of next.items) {
        if (it.state !== "pending" || !it.category) continue;
        it.txId = store.newTxId();
        it.state = "saved";
        creates.push({ id: it.txId, data: txData(uid, it, date) });
    }
    return apply(ctx, id, draft, next, { creates }, () => afterSave(id, next, today));
}

// ---------- ปุ่ม ----------

async function onPostback(event, pb, ctx) {
    const { store, uid, today, now } = ctx;
    if (pb.a === "consent") {
        if (pb.v !== "yes" && pb.v !== "no") return [];
        await store.setAiConsent(uid, pb.v === "yes", now);
        return [textMessage(pb.v === "yes" ? MSG.consentYes : MSG.consentNo)];
    }
    const id = pb.d;
    const draft = id ? await store.getDraft(id) : null;
    if (!draft || draft.userId !== uid) return [textMessage(MSG.notFound)];
    if (draft.expiresAt <= now) return [textMessage(MSG.expired)];
    const i = pb.i === undefined ? null : Number(pb.i);
    const item = i === null ? null : draft.items[i];

    if (pb.a === "date") {
        if (draft.status !== "awaitingDate") return [textMessage(statusText(draft.status))];
        const date = pb.v === "today" ? today : pb.v === "yesterday" ? addDays(today, -1) : event.postback?.params?.date;
        // max ของ datetimepicker บังคับได้แค่ในแอป LINE -> ตรวจซ้ำที่นี่ (รวมวันที่ไม่มีจริง เช่น 2026-02-30)
        const [y, m, d] = (date || "").split("-").map(Number);
        if (!YMD.test(date || "") || !isValidYmd(y, m, d) || date > today) return [textMessage(MSG.badDate)];
        return commitDate(id, draft, date, ctx);
    }
    if (pb.a === "cancel") {
        if (draft.status !== "awaitingDate") return [textMessage(statusText(draft.status))];
        return apply(ctx, id, draft, { ...draft, status: "cancelled" }, {}, () => [textMessage(MSG.cancelled)]);
    }
    if (pb.a === "undo") {
        if (draft.status !== "open") return [textMessage(statusText(draft.status))];
        const saved = draft.items.filter((it) => it.state === "saved");
        return apply(ctx, id, draft, { ...draft, status: "undone" }, { deletes: saved.map((it) => it.txId) }, () => [
            textMessage(MSG.undone(saved.length)),
        ]);
    }

    if (draft.status !== "open") return [textMessage(statusText(draft.status))];

    switch (pb.a) {
        case "ask":
            if (item?.state !== "pending") return [textMessage(MSG.alreadyDone)];
            return [question(id, draft, i)];

        case "types": {
            const mode = pb.m === "fix" ? "fix" : "pick";
            if (item?.state !== (mode === "fix" ? "saved" : "pending")) return [textMessage(MSG.alreadyDone)];
            const kind = pb.k === "income" ? "income" : "expense";
            return [categoryQuickReply({ draftId: id, index: i, item, kind, mode })];
        }

        case "cat": {
            if (item?.state !== "pending") return [textMessage(MSG.alreadyDone)];
            if (!isCategory(pb.c)) return [textMessage(MSG.badCategory)];
            const next = structuredClone(draft);
            const it = next.items[i];
            Object.assign(it, { category: pb.c, type: typeOf(pb.c), state: "saved", txId: store.newTxId() });
            const learn = learnOp(uid, it.note, pb.c, await store.getWords(uid));
            return apply(ctx, id, draft, next, { creates: [{ id: it.txId, data: txData(uid, it, next.date) }], learn }, () =>
                nextQuestion(id, next, today, MSG.savedOne(it.note))
            );
        }

        case "skip": {
            if (item?.state !== "pending") return [textMessage(MSG.alreadyDone)];
            const next = structuredClone(draft);
            next.items[i].state = "skipped";
            return apply(ctx, id, draft, next, {}, () => nextQuestion(id, next, today));
        }

        case "fix":
            if (i === null) {
                return draft.items.some((it) => it.state === "saved")
                    ? [fixItemsQuickReply(id, draft)]
                    : [textMessage(MSG.nothingSaved)];
            }
            if (item?.state !== "saved") return [textMessage(MSG.alreadyDone)];
            return [categoryQuickReply({ draftId: id, index: i, item, kind: item.type, mode: "fix" })];

        case "fixcat": {
            if (item?.state !== "saved") return [textMessage(MSG.alreadyDone)];
            if (!isCategory(pb.c)) return [textMessage(MSG.badCategory)];
            const next = structuredClone(draft);
            const it = next.items[i];
            Object.assign(it, { category: pb.c, type: typeOf(pb.c) });
            const learn = learnOp(uid, it.note, pb.c, await store.getWords(uid));
            const updates = [{ id: it.txId, data: { category: it.category, type: it.type } }];
            return apply(ctx, id, draft, next, { updates, learn }, (res) =>
                res.missing.length ? [textMessage(MSG.txGone)] : [summaryCard(id, next, today)]
            );
        }

        default:
            return [];
    }
}
