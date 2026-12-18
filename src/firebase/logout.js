import { signOut } from "firebase/auth";
import { clearIndexedDbPersistence, terminate, waitForPendingWrites } from "firebase/firestore";
import { auth, db } from "./config";

// หน้า login อ่าน flag นี้หลัง reload เพื่อแสดงว่า "หมดเวลา"
export const EXPIRED_FLAG = "logoutExpired";

const synced = (timeoutMs) => {
    let timer;
    return Promise.race([
        waitForPendingWrites(db).then(() => true),
        new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), timeoutMs);
        }),
    ])
        .catch(() => false)
        .finally(() => clearTimeout(timer));
};

// ออกจากระบบแล้วล้างข้อมูลการเงินที่ cache ไว้ใน IndexedDB (คนใช้เครื่องต่อจะอ่านไม่ได้)
// ถ้ายังมีรายการที่จดตอนออฟไลน์ค้างส่ง -> ไม่ล้าง เพื่อไม่ให้รายการหาย (ส่งขึ้นรอบหน้าที่ login เครื่องนี้)
export async function logout({ expired = false, go = (url) => window.location.assign(url), timeoutMs = 5000 } = {}) {
    if (expired) {
        try {
            sessionStorage.setItem(EXPIRED_FLAG, "1");
        } catch {
            // sessionStorage ใช้ไม่ได้ -> แค่ไม่มีข้อความหมดเวลา
        }
    }
    const canClear = await synced(timeoutMs);
    await signOut(auth).catch(() => {});
    if (!canClear) return;
    try {
        await terminate(db);
        await clearIndexedDbPersistence(db);
    } catch {
        // เช่นเปิดแอปอีกแท็บอยู่ -> ล้างไม่ได้ แต่ออกจากระบบแล้ว
    }
    go("/"); // db ถูก terminate แล้ว ต้องโหลดหน้าใหม่
}
