import {describe,it,expect} from "vitest";
import {parseScaleLine,escposReceipt,BarcodeWedge} from "./devices";
import {saleJournal,depositJournal,balanced,etaStatus} from "./accounting";
import {qtyLabel} from "../format";
describe("devices+accounting",()=>{
 it("scale parse",()=>{expect(parseScaleLine("ST,GS, 0.500 kg")).toBe(500);expect(parseScaleLine("250 g")).toBe(250);});
 it("escpos drawer",()=>{const b=escposReceipt(["test"],true);expect(b[0]).toBe(0x1b);expect(b.includes(0x70)).toBe(true);});
 it("barcode wedge",()=>{const w=new BarcodeWedge();let out=null;for(const k of "6221234")out=w.feed(k,1000);expect(w.feed("Enter",1010)).toBe("6221234");});
 it("journals balanced",()=>{expect(balanced(saleJournal(10000,6000,"CASH"))).toBe(true);expect(balanced(depositJournal(5000))).toBe(true);});
 it("eta honest",()=>{expect(etaStatus({taxId:null,branchCode:null,activityCode:null,certificateReady:false}).status).toBe("غير مهيأة");});
});

describe("qtyLabel cashier quantities", () => {
  it("quarter kilo reads as a quarter, never rounded up", () => {
    expect(qtyLabel(250, "WEIGHT")).toContain("٠٫٢٥");
    expect(qtyLabel(750, "WEIGHT")).toContain("٠٫٧٥");
    expect(qtyLabel(500, "WEIGHT")).toContain("٠٫٥");
    expect(qtyLabel(2000, "WEIGHT")).toContain("٢");
  });
});
