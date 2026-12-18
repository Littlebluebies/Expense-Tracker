import { signOut } from "firebase/auth";
import { clearIndexedDbPersistence, terminate, waitForPendingWrites } from "firebase/firestore";
import { EXPIRED_FLAG, logout } from "./logout";

jest.mock("./config", () => ({ auth: {}, db: {} }));
jest.mock("firebase/auth", () => ({ signOut: jest.fn() }));
jest.mock("firebase/firestore", () => ({
    waitForPendingWrites: jest.fn(),
    terminate: jest.fn(),
    clearIndexedDbPersistence: jest.fn(),
}));

const go = jest.fn();

// CRA ตั้ง resetMocks: true ซึ่งล้าง implementation ก่อนทุกเทสต์ จึงต้องกำหนดค่าใหม่ที่นี่
beforeEach(() => {
    sessionStorage.clear();
    signOut.mockResolvedValue(undefined);
    waitForPendingWrites.mockResolvedValue(undefined);
    terminate.mockResolvedValue(undefined);
    clearIndexedDbPersistence.mockResolvedValue(undefined);
});

test("synced: signs out, clears the local cache and reloads to /", async () => {
    await logout({ go });
    expect(signOut).toHaveBeenCalled();
    expect(terminate).toHaveBeenCalled();
    expect(clearIndexedDbPersistence).toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith("/");
});

test("pending writes not synced in time: signs out but keeps the cache", async () => {
    waitForPendingWrites.mockReturnValue(new Promise(() => {}));
    await logout({ go, timeoutMs: 10 });
    expect(signOut).toHaveBeenCalled();
    expect(terminate).not.toHaveBeenCalled();
    expect(clearIndexedDbPersistence).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
});

test("a failed clear (e.g. another tab open) still signs out without throwing", async () => {
    clearIndexedDbPersistence.mockRejectedValueOnce(new Error("failed-precondition"));
    await expect(logout({ go })).resolves.toBeUndefined();
    expect(signOut).toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith("/");
});

test("expired logout leaves a flag for the login page", async () => {
    await logout({ expired: true, go });
    expect(sessionStorage.getItem(EXPIRED_FLAG)).toBe("1");
    await logout({ go });
    expect(sessionStorage.getItem(EXPIRED_FLAG)).toBe("1"); // ไม่ลบ flag เดิม หน้า login เป็นคนลบ
});
