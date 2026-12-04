import { useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { CircleCheck } from "lucide-react";
import { db } from "../firebase/config";
import { errorMessage } from "../firebase/errors";

// ส่วน "AI ในแชท LINE" ในหน้าตั้งค่า: เปิด/ปิดการส่งข้อความหรือรูปให้ Gemini อ่าน
export default function AiSection({ user, notify }) {
    const [settings, setSettings] = useState(undefined); // undefined = กำลังโหลด, "error" = โหลดไม่ได้
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        return onSnapshot(
            doc(db, "settings", user.uid),
            (snap) => setSettings({ aiConsent: snap.exists() ? snap.data().aiConsent ?? null : null }),
            () => setSettings("error")
        );
    }, [user.uid]);

    const choose = async (value) => {
        try {
            setBusy(true);
            await setDoc(doc(db, "settings", user.uid), { aiConsent: value, aiConsentAt: serverTimestamp() });
            notify(value ? "เปิดใช้ AI แล้ว" : "ปิด AI แล้ว");
        } catch (err) {
            notify(errorMessage(err), "danger");
        } finally {
            setBusy(false);
        }
    };

    if (settings === undefined) return <p className="muted mb-0">กำลังโหลด...</p>;

    if (settings === "error") {
        return <p className="muted mb-0">โหลดการตั้งค่า AI ไม่ได้ ลองใหม่อีกครั้งภายหลัง</p>;
    }

    const { aiConsent } = settings;

    return (
        <>
            <p className="muted mb-3">
                ข้อความหรือรูปที่บอทอ่านเองไม่ได้ จะถูกส่งให้ Google Gemini อ่าน บริการแบบฟรีอาจนำข้อมูลไปใช้ปรับปรุงบริการ
                บอทไม่เก็บรูป เปลี่ยนใจได้ทุกเมื่อ
            </p>
            <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                {aiConsent === true && (
                    <span className="badge-state is-ok">
                        <CircleCheck size={15} aria-hidden="true" />
                        เปิดใช้ AI
                    </span>
                )}
                {aiConsent === false && <span className="muted">ปิด AI อยู่ บอทอ่านด้วยกฎอย่างเดียว</span>}
                {aiConsent === null && (
                    <span className="muted">ยังไม่ได้เลือก (บอทจะถามในแชทครั้งแรกที่ต้องใช้ AI)</span>
                )}
            </div>
            <div className="d-flex flex-wrap gap-2">
                {aiConsent !== true && (
                    <button type="button" className="btn btn-ghost" onClick={() => choose(true)} disabled={busy}>
                        เปิดใช้ AI
                    </button>
                )}
                {aiConsent !== false && (
                    <button type="button" className="btn btn-quiet" onClick={() => choose(false)} disabled={busy}>
                        ปิด AI
                    </button>
                )}
            </div>
        </>
    );
}
