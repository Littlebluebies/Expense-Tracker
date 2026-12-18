# ล้าง cache ในเครื่องตอน logout — Design (short)

วันที่: 2026-12-18 · สถานะ: อนุมัติแล้ว

เจตนา: หลัง logout/หมดเวลา ข้อมูลการเงินค้างใน IndexedDB (persistentLocalCache) คนใช้เครื่องต่ออ่านได้ (audit 2026-12-01, Medium)

ห้ามเกิด: รายการที่จดตอนออฟไลน์และยังไม่ sync หายเพราะล้าง cache

การออกแบบ: ฟังก์ชันเดียว `logout()` ใช้ทั้งปุ่มออกจากระบบ (Settings) และหมดเวลาอัตโนมัติ (AuthContext 2 จุด)
1. `waitForPendingWrites(db)` แข่งกับ timeout 5 วินาที
2. sync ครบ → `signOut(auth)` → `terminate(db)` → `clearIndexedDbPersistence(db)` → reload ไปหน้าแรก
3. ไม่ครบ (offline/timeout) → `signOut(auth)` อย่างเดียว ไม่ล้าง (รายการรอส่งรอบหน้า)
4. ล้างไม่สำเร็จ (เช่นอีกแท็บเปิดอยู่) → ยัง logout ได้ตามปกติ
5. ข้อความ "หมดเวลา" ในหน้า login ต้องยังขึ้นหลัง reload (ส่งสถานะผ่าน sessionStorage)

ไม่ทำ: aggregation query / จำกัดช่วงที่หน้าเว็บโหลด (YAGNI ที่ปริมาณข้อมูลตอนนี้)
