import { test } from "node:test";
import assert from "node:assert/strict";
import {
    MSG, allowanceAnswer, aiOffMessage, consentCard, baht, categoryQuickReply, dateCard, errorText, fixItemsQuickReply, helpMessage, limitMessage,
    monthSummaryMessage, notLinkedMessage, periodLabel, questionScope, questionUnavailable, statusText, sumAnswer,
    summaryCard, topAnswer, welcomeMessage,
} from "./messages.mjs";

const TODAY = "2026-10-14";
const ID = "123456789012345678";
const item = (over = {}) => ({ note: "ค่าข้าว", amount: 50, type: "expense", category: "food", state: "pending", txId: null, ...over });
const draft = (items, over = {}) => ({ userId: "u1", date: null, status: "awaitingDate", ignored: null, items, version: 0, ...over });
const str = (m) => JSON.stringify(m);
const findAll = (node, pred, out = []) => {
    if (node && typeof node === "object") {
        if (pred(node)) out.push(node);
        for (const v of Object.values(node)) findAll(v, pred, out);
    }
    return out;
};

test("baht formats Thai thousands and up to 2 decimals", () => {
    assert.equal(baht(1234.5), "1,234.5");
    assert.equal(baht(-1000), "-1,000");
});

test("quick replies stay within LINE limits for every kind and mode", () => {
    const long = item({ note: "ค่าอาหารแมวยี่ห้อพิเศษราคาแพงมากๆ" });
    for (const kind of ["expense", "income"]) {
        for (const mode of ["pick", "fix"]) {
            const msg = categoryQuickReply({ draftId: ID, index: 9, item: long, kind, mode });
            assert.ok(msg.quickReply.items.length <= 13);
            for (const { action } of msg.quickReply.items) {
                assert.ok(action.label.length <= 20, action.label);
                assert.ok(action.data.length <= 300);
            }
        }
    }
    assert.equal(categoryQuickReply({ draftId: ID, index: 0, item: long, kind: "expense", mode: "pick" }).quickReply.items.length, 11);
    assert.equal(categoryQuickReply({ draftId: ID, index: 0, item: long, kind: "income", mode: "pick" }).quickReply.items.length, 6);
    assert.equal(categoryQuickReply({ draftId: ID, index: 0, item: long, kind: "expense", mode: "fix" }).quickReply.items.length, 10);
});

test("pick mode sends cat and has a skip button; fix mode sends fixcat and no skip", () => {
    const pick = str(categoryQuickReply({ draftId: ID, index: 2, item: item(), kind: "expense", mode: "pick" }));
    assert.match(pick, /a=cat&d=123456789012345678&i=2&c=food/);
    assert.match(pick, /a=skip/);
    assert.match(pick, /a=types&d=123456789012345678&i=2&k=income&m=pick/);
    const fix = str(categoryQuickReply({ draftId: ID, index: 2, item: item(), kind: "income", mode: "fix" }));
    assert.match(fix, /a=fixcat&d=123456789012345678&i=2&c=salary/);
    assert.doesNotMatch(fix, /a=skip/);
    assert.match(fix, /k=expense&m=fix/);
});

test("the category question names the item and can carry a lead line", () => {
    const msg = categoryQuickReply({ draftId: ID, index: 0, item: item({ note: "ค่าแมว", amount: 300 }), kind: "expense", mode: "pick", lead: MSG.savedOne("ค่าข้าว") });
    assert.equal(msg.text, "✓ บันทึก “ค่าข้าว” แล้ว\nเลือกหมวดของ “ค่าแมว 300 บาท”");
});

test("fixItemsQuickReply lists only saved items with clipped labels", () => {
    const d = draft([item({ state: "saved", txId: "t1", note: "ค่าอาหารแมวยี่ห้อพิเศษราคาแพงมากๆ" }), item({ state: "pending" })], { status: "open", date: TODAY });
    const msg = fixItemsQuickReply(ID, d);
    assert.equal(msg.quickReply.items.length, 1);
    assert.ok(msg.quickReply.items[0].action.label.length <= 20);
    assert.match(msg.quickReply.items[0].action.data, /a=fix&d=123456789012345678&i=0/);
});

test("dateCard lists items, flags unknown categories and ignored text, and limits the picker to today", () => {
    const d = draft([item(), item({ note: "ค่าแมว", amount: 300, category: null })], { ignored: "ค่าน้ำ" });
    const card = dateCard(ID, d, TODAY);
    const s = str(card);
    assert.equal(card.type, "flex");
    assert.match(card.altText, /2 รายการ · รวม 350 บาท/);
    assert.match(s, /\? ยังไม่รู้หมวด/);
    assert.match(s, /ไม่ได้บันทึก: “ค่าน้ำ” \(ไม่มีจำนวนเงิน\)/);
    assert.match(s, /เป็นของวันไหน\?/);
    const [picker] = findAll(card, (n) => n.type === "datetimepicker");
    assert.deepEqual([picker.mode, picker.initial, picker.max], ["date", TODAY, TODAY]);
    assert.match(s, /a=date&d=123456789012345678&v=today/);
    assert.match(s, /a=date&d=123456789012345678&v=yesterday/);
    assert.match(s, /a=cancel&d=123456789012345678/);
});

test("summaryCard shows saved items, ask buttons for pending ones and fix/undo only when something is saved", () => {
    const d = draft(
        [item({ state: "saved", txId: "t1" }), item({ note: "ค่าแมว", amount: 300, category: null, state: "pending" }), item({ note: "ขนม", amount: 20, state: "skipped" })],
        { status: "open", date: TODAY }
    );
    const s = str(summaryCard(ID, d, TODAY));
    assert.match(s, /✓ บันทึกแล้ว 1 รายการ · วันนี้ \(14 ต\.ค\.\) · รวม 50 บาท/);
    assert.match(s, /a=ask&d=123456789012345678&i=1/);
    assert.match(s, /ไม่บันทึก: ขนม 20/);
    assert.match(s, /a=fix&d=123456789012345678/);
    assert.match(s, /a=undo&d=123456789012345678/);

    const none = str(summaryCard(ID, draft([item({ category: null })], { status: "open", date: TODAY }), TODAY));
    assert.match(none, /รอเลือกหมวด · วันนี้/);
    assert.doesNotMatch(none, /a=undo/);
});

test("mixed income and expense cards show the two totals separately, never one sum", () => {
    const salary = item({ note: "เงินเดือน", amount: 25000, type: "income", category: "salary" });
    const d = draft([salary, item()], { date: TODAY, status: "awaitingDate" });
    const card = dateCard(ID, d, TODAY);
    assert.match(card.altText, /2 รายการ · รายรับ 25,000 · รายจ่าย 50 บาท/);
    assert.doesNotMatch(str(card), /รวม 25,050/);

    const saved = draft([{ ...salary, state: "saved", txId: "t2" }, { ...item(), state: "saved", txId: "t1" }], { status: "open", date: TODAY });
    const summary = str(summaryCard(ID, saved, TODAY));
    assert.match(summary, /รายรับ 25,000 · รายจ่าย 50 บาท/);
    assert.doesNotMatch(summary, /รวม 25,050/);
});

test("monthSummaryMessage shows totals, budget use and a web button", () => {
    const under = str(monthSummaryMessage({ today: TODAY, income: 3000, expense: 5000, budget: 10000, webUrl: "https://app.test" }));
    assert.match(under, /สรุป ต\.ค\. 2569/);
    assert.match(under, /รายรับ 3,000 บาท/);
    assert.match(under, /รายจ่าย 5,000 บาท/);
    assert.match(under, /คงเหลือ -2,000 บาท/);
    assert.match(under, /ใช้ไป 50% ของงบ เหลือ 5,000 บาท/);
    assert.match(under, /https:\/\/app\.test\/dashboard/);
    assert.match(str(monthSummaryMessage({ today: TODAY, income: 0, expense: 12000, budget: 10000, webUrl: "w" })), /เกินงบ 2,000 บาท/);
    assert.doesNotMatch(str(monthSummaryMessage({ today: TODAY, income: 0, expense: 1, budget: 0, webUrl: "w" })), /งบ/);
});

test("fixed messages", () => {
    assert.match(helpMessage().text, /ค่าข้าว 50/);
    assert.match(helpMessage().text, /ส่งรูปสลิป/);
    assert.match(helpMessage(MSG.noAmount).text, /^ไม่พบจำนวนเงินในข้อความ\n\n/);
    assert.match(str(notLinkedMessage("https://app.test")), /https:\/\/app\.test\//);
    assert.equal(welcomeMessage(true, "w").type, "text");
    assert.match(str(welcomeMessage(false, "https://app.test")), /เชื่อมบัญชี/);
    assert.equal(limitMessage("warnMinute", "w").text, "ส่งเร็วเกินไป รอสักครู่แล้วลองใหม่");
    assert.match(str(limitMessage("warnDay", "https://app.test")), /วันนี้ใช้ครบแล้ว.*https:\/\/app\.test\/dashboard/);
    for (const code of ["invalid_date", "future_date", "too_many_items", "amount_too_large"]) assert.ok(errorText(code).length > 0);
    assert.equal(statusText("open"), "บันทึกไปแล้ว");
    assert.equal(statusText("undone"), "เลิกทำไปแล้ว");
    assert.equal(statusText("cancelled"), "ยกเลิกไปแล้ว");
    assert.equal(MSG.undone(2), "เลิกทำแล้ว ลบ 2 รายการ");
});

test("the not-linked and unlinked-welcome cards steer email users to link from Settings", () => {
    const WEB = "https://app.test";
    for (const msg of [notLinkedMessage(WEB), welcomeMessage(false, WEB)]) {
        const uris = findAll(msg, (n) => n.type === "uri");
        assert.deepEqual(
            uris.map((a) => [a.label, a.uri]),
            [
                ["เชื่อมกับบัญชีอีเมลเดิม", `${WEB}/settings`],
                ["เริ่มใช้ด้วย LINE", `${WEB}/`],
            ]
        );
        for (const a of uris) assert.ok(a.label.length <= 40, a.label);
        const body = findAll(msg, (n) => n.type === "text").map((n) => n.text).join("\n");
        assert.match(body, /ตั้งค่า › LINE › เชื่อมบัญชี LINE/);
        assert.match(body, /ยังไม่มีบัญชี: กด “เข้าสู่ระบบด้วย LINE” ที่หน้าเว็บ/);
    }
    assert.match(str(welcomeMessage(false, WEB)), /สวัสดี!/);
    assert.doesNotMatch(str(notLinkedMessage(WEB)), /สวัสดี!/);
});

test("question answer messages", () => {
    const T = "2026-12-01";
    const WEB = "https://app.test";
    const FOOT = "\n\nตอบจากรายการที่บันทึกไว้ · AI ช่วยแปลคำถาม";
    assert.equal(periodLabel("2026-12-01", "2026-12-01", T), "วันนี้ (1 ธ.ค.)");
    assert.equal(periodLabel("2026-11-01", "2026-11-30", T), "1–30 พ.ย.");
    assert.equal(periodLabel("2026-10-25", "2026-11-05", T), "25 ต.ค.–5 พ.ย.");
    assert.equal(periodLabel("2025-12-20", "2026-01-05", T), "20 ธ.ค. 2568–5 ม.ค. 2569");
    assert.equal(periodLabel("2025-11-01", "2025-11-30", T), "1–30 พ.ย. 2568");
    assert.equal(periodLabel("2025-10-25", "2025-11-05", T), "25 ต.ค. 2568–5 พ.ย. 2568");
    assert.equal(sumAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "expense", category: "food", total: 3250, count: 12 }).text,
        "อาหาร/เครื่องดื่ม 1–30 พ.ย.: จ่ายไป 3,250 บาท (12 รายการ)" + FOOT);
    assert.equal(sumAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "income", category: null, total: 15000, count: 1 }).text,
        "รายรับ 1–30 พ.ย.: ได้รับ 15,000 บาท (1 รายการ)" + FOOT);
    assert.equal(sumAnswer({ from: "2026-11-24", to: "2026-11-30", today: T, type: "expense", category: "travel", total: 0, count: 0 }).text,
        "ยังไม่มีรายจ่ายหมวดเดินทางช่วง 24–30 พ.ย." + FOOT);
    assert.equal(topAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "expense",
        ranked: [{ category: "food", total: 3250 }, { category: "housing", total: 3000 }] }).text,
        "1–30 พ.ย. ใช้เยอะสุด\n1) อาหาร/เครื่องดื่ม 3,250 บาท\n2) ค่าที่พัก 3,000 บาท" + FOOT);
    assert.equal(topAnswer({ from: "2026-11-01", to: "2026-11-30", today: T, type: "income", ranked: [] }).text,
        "ยังไม่มีรายรับช่วง 1–30 พ.ย." + FOOT);
    assert.match(str(questionUnavailable(WEB)), /ตอนนี้ยังตอบคำถามนี้ไม่ได้ ลองพิมพ์ “สรุป” หรือดูในเว็บ/);
    assert.match(str(questionUnavailable(WEB)), /https:\/\/app\.test\/dashboard/);
    assert.equal(questionScope().text,
        "ตอนนี้ถามได้แค่ยอดรวมตามช่วงเวลาหรือหมวด หมวดที่ใช้เยอะสุด งบเดือนนี้ และใช้ได้วันละเท่าไหร่ เช่น “เดือนนี้ค่ากินเท่าไหร่”");
    assert.match(helpMessage().text, /ถามได้ เช่น “เดือนนี้ค่ากินเท่าไหร่”/);
    assert.match(helpMessage().text, /พิมพ์ “ปิด AI” หรือ “เปิด AI”/);
});

test("consentCard asks for AI consent with yes/no postbacks", () => {
    const card = consentCard();
    assert.equal(card.altText, "ใช้ AI ช่วยอ่านไหม?");
    const texts = findAll(card, (n) => n.type === "text").map((n) => n.text);
    assert.deepEqual(texts, [
        "ใช้ AI ช่วยอ่านไหม?",
        "ข้อความหรือรูปที่บอทอ่านเองไม่ได้ จะถูกส่งให้ Google Gemini อ่าน บริการแบบฟรีอาจนำข้อมูลไปใช้ปรับปรุงบริการ บอทไม่เก็บรูป เปลี่ยนใจได้ทุกเมื่อ พิมพ์ “ปิด AI” หรือที่หน้าตั้งค่าของเว็บ",
    ]);
    const buttons = findAll(card, (n) => n.type === "button");
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].style, "primary");
    assert.equal(buttons[0].action.label, "ใช้ AI");
    assert.equal(buttons[0].action.data, "a=consent&v=yes");
    assert.equal(buttons[1].style, "secondary");
    assert.equal(buttons[1].action.label, "ไม่ใช้ AI");
    assert.equal(buttons[1].action.data, "a=consent&v=no");
});

test("consent replies", () => {
    assert.equal(MSG.consentYes, "เปิดใช้ AI แล้ว ส่งข้อความหรือรูปเดิมอีกครั้งได้เลย (พิมพ์ “ปิด AI” เพื่อปิดได้ทุกเมื่อ)");
    assert.equal(MSG.consentNo, "ปิด AI แล้ว บอทจะอ่านด้วยกฎอย่างเดียว (พิมพ์ “เปิด AI” หรือเปิดที่หน้าตั้งค่าในเว็บ)");
});

test("aiOffMessage links to settings with kind-specific text", () => {
    const web = "https://example.test";
    const image = aiOffMessage(web, "image");
    const question = aiOffMessage(web, "question");
    assert.equal(image.altText, "ปิด AI อยู่ เลยอ่านรูปไม่ได้ เปิดได้ที่หน้าตั้งค่า หรือพิมพ์ยอดแทน เช่น ค่าข้าว 50");
    assert.equal(question.altText, "ต้องเปิด AI ก่อนถึงจะถามยอดได้ เปิดได้ที่หน้าตั้งค่า หรือพิมพ์ “สรุป” ดูยอดเดือนนี้");
    for (const m of [image, question]) {
        const [b] = findAll(m, (n) => n.type === "button");
        assert.equal(b.action.label, "เปิดเว็บ");
        assert.equal(b.action.uri, "https://example.test/settings");
    }
});

test("allowanceAnswer: normal, budget-based and overspent", () => {
    const foot = "\n\nตอบจากรายการที่บันทึกไว้ · AI ช่วยแปลคำถาม";
    assert.equal(allowanceAnswer({ target: 6200, daysInMonth: 31, daysLeft: 14, spent: 4445, remaining: 1755, perDay: 125, dailyTarget: 200 }).text,
        `เป้าเดือนนี้ 6,200 บาท (วันละ 200 × 31 วัน) ใช้ไปแล้ว 4,445 บาท เหลือ 1,755 บาท อีก 14 วัน (รวมวันนี้)\nใช้ได้วันละ 125 บาท${foot}`);
    assert.equal(allowanceAnswer({ target: 13000, daysInMonth: 31, daysLeft: 14, spent: 4445, remaining: 8555, perDay: 611, dailyTarget: null }).text,
        `เป้าเดือนนี้ 13,000 บาท (งบที่ตั้งไว้ในเว็บ) ใช้ไปแล้ว 4,445 บาท เหลือ 8,555 บาท อีก 14 วัน (รวมวันนี้)\nใช้ได้วันละ 611 บาท${foot}`);
    const over = allowanceAnswer({ target: 3100, daysInMonth: 31, daysLeft: 14, spent: 4445, remaining: -1345, perDay: 0, dailyTarget: 100 }).text;
    assert.equal(over, `เป้าเดือนนี้ 3,100 บาท (วันละ 100 × 31 วัน) ใช้ไปแล้ว 4,445 บาท\nเกินเป้าไปแล้ว 1,345 บาท ถ้าจะให้ทั้งเดือนใกล้เป้าที่สุด ควรงดใช้เพิ่มถึงสิ้นเดือน${foot}`);
    assert.ok(!over.includes("-"));
});

test("MSG.allowanceNoTarget", () => {
    assert.equal(MSG.allowanceNoTarget, "ยังไม่ได้ตั้งงบเดือนนี้ ตั้งได้ในเว็บ หรือถามพร้อมตัวเลข เช่น “ถ้าคุมวันละ 200 ใช้ได้วันละเท่าไหร่”");
});
