import { describe,it,expect } from "vitest";
import { parseVoice, parseMasriNumber, customerSafe } from "./voice";
describe("voice",()=>{
 it("masri numbers",()=>{expect(parseMasriNumber("اتناشر ونص")).toBe(12.5);expect(parseMasriNumber("مية وخمسين")).toBe(150);});
 it("pos add weight",()=>{const v=parseVoice("ضيف نص كيلو كنافة بالفسدق");expect(v.kind).toBe("pos-add");if(v.kind==="pos-add")expect(v.qtyMilli).toBe(500);});
 it("queries",()=>{expect(parseVoice("بيعنا كام النهاردة").kind).toBe("query");expect(parseVoice("إيه اللي قربت صلاحيته تخلص").kind).toBe("query");});
 it("money needs pin",()=>{const v=parseVoice("اعتمد التحويل اللي مستني");expect(v.kind).toBe("transfer-approve");});
 it("customer safe",()=>{expect(customerSafe("margin")).toBe(false);expect(customerSafe("sales")).toBe(true);});
 it("unknown guides",()=>{expect(parseVoice("الجو حلو").kind).toBe("unknown");});
});
