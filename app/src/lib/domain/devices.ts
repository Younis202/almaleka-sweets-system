/** أجهزة جاهزة على التوصيل: واجهات موحدة، تنفيذات Web Serial/USB/HID،
 *  وبديل يدوي دايمًا. لا جهاز = الشغل ما يقفش. */
export type DeviceKind="scale"|"printer"|"drawer"|"barcode";
export interface DeviceConfig{kind:DeviceKind;label:string;transport:"web-serial"|"web-usb"|"hid-keyboard"|"manual";baudRate?:number;paperMm?:80|58;enabled:boolean}
export const DEFAULT_DEVICES:DeviceConfig[]=[
 {kind:"scale",label:"ميزان الوزن",transport:"web-serial",baudRate:9600,enabled:false},
 {kind:"printer",label:"طابعة الفواتير",transport:"web-usb",paperMm:80,enabled:false},
 {kind:"drawer",label:"درج النقدية",transport:"web-usb",enabled:false},
 {kind:"barcode",label:"قارئ الباركود",transport:"hid-keyboard",enabled:true},
];
/** قراءة وزن من سطر ميزان تسلسلي شائع: "ST,GS,  0.500 kg" أو "0.500". */
export function parseScaleLine(line:string):number|null{
 if(/\bUS\b/.test(line)) return null; // وزن غير مستقر — ما يتسجلش بيع عليه
 const m=line.match(/(-?\d+(?:[.,]\d+)?)\s*(kg|g|كجم|جم)?/i); if(!m) return null;
 let v=Number(m[1].replace(",",".")); if(/^(g|جم)$/i.test(m[2]??"")) v/=1000;
 return v>=0&&v<100?Math.round(v*1000):null; // qtyMilli
}
/** أوامر ESC/POS: تهيئة، نص، قص، فتح درج (نبضة). النص العربي يحتاج
 *  صفحة أكواد/رسم على الجهاز الحقيقي — لا ندعي دعمًا قبل اختبار جهاز. */
export function escposReceipt(lines:string[],openDrawer=false):Uint8Array{
 const enc=new TextEncoder(); const parts:number[]=[0x1b,0x40];
 for(const l of lines) parts.push(...enc.encode(l+"\n"));
 parts.push(0x1b,0x64,3,0x1d,0x56,0x42,0);
 if(openDrawer) parts.push(0x1b,0x70,0,25,250);
 return new Uint8Array(parts);
}
export const drawerKick=()=>new Uint8Array([0x1b,0x70,0,25,250]);
/** باركود HID: دفعات مفاتيح سريعة تنتهي بـEnter. */
export class BarcodeWedge{private buf="";private last=0;
 feed(key:string,now=Date.now()):string|null{
  if(now-this.last>80) this.buf=""; this.last=now;
  if(key==="Enter"){const code=this.buf;this.buf="";return code.length>=4?code:null;}
  if(key.length===1) this.buf+=key; return null;
 }}
export async function connectSerialScale(onQtyMilli:(q:number)=>void):Promise<()=>Promise<void>>{
 const nav=navigator as unknown as {serial?:{requestPort():Promise<{open(o:object):Promise<void>;readable:ReadableStream<Uint8Array>;close():Promise<void>}>}};
 if(!nav.serial) throw new Error("المتصفح ده ما بيدعمش Web Serial — استخدم Chrome أو Edge على جهاز الكاشير");
 const port=await nav.serial.requestPort(); await port.open({baudRate:9600});
 const reader=port.readable.getReader(); const dec=new TextDecoder(); let buf=""; let stop=false;
 void (async()=>{while(!stop){const {value,done}=await reader.read();if(done)break;buf+=dec.decode(value);
   const lines=buf.split(/\r?\n/);buf=lines.pop()??"";
   for(const l of lines){const q=parseScaleLine(l);if(q!=null)onQtyMilli(q);}}})();
 return async()=>{stop=true;await reader.cancel().catch(()=>{});await port.close().catch(()=>{});};
}
