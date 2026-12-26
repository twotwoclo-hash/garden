export const DIGITS = /^[0-9]+$/;

export function validUntil(now = new Date()) {
  // Saint Petersburg / Moscow local date (UTC+3).
  // Avoid a costly Intl formatter initialization on the free Worker.
  const local = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const year=local.getUTCFullYear(), month=local.getUTCMonth(), day=local.getUTCDate();
  const target = new Date(Date.UTC(year, month + 3, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const pad = (v) => String(v).padStart(2, "0");
  return `${pad(Math.min(day,last))}.${pad(target.getUTCMonth()+1)}.${target.getUTCFullYear()}`;
}

function hex(value) {
  return Array.from(value, c => c.charCodeAt(0).toString(16).padStart(2,"0")).join("");
}

// The offline preparation step creates fixed-width, uncompressed PDF fields.
// Keep each byte position and xref intact; no PDF parser on the Worker.
export function makeCertificate(template, meta, {sum, number, date}) {
  if (!DIGITS.test(sum) || sum.length > meta.fields.sum.length ||
      !DIGITS.test(number) || number.length + 1 > meta.fields.number.length ||
      !/^\d{2}\.\d{2}\.\d{4}$/.test(date)) throw new Error("Invalid certificate data");
  if (template.byteLength !== meta.bytes) throw new Error("PDF template size mismatch");
  const bytes = new Uint8Array(template.slice(0));
  const encoder = new TextEncoder();
  for (const [name,value] of Object.entries({sum,date,number: "#" + number})) {
    const {offset,length,marker,xOffset,center,size} = meta.fields[name];
    const expected = encoder.encode(hex(marker));
    if (!expected.every((byte,i)=>bytes[offset+i]===byte)) throw new Error("PDF template field mismatch");
    if (xOffset !== undefined) {
      let width=0;
      for (const ch of value) width+=meta.widths[ch]*size;
      const x=Math.round(center-width/2);
      if (!(x>=100 && x<=999)) throw new Error("Invalid field position");
      bytes.set(encoder.encode(String(x)),xOffset);
    }
    bytes.set(encoder.encode(hex(value.padEnd(length," "))), offset);
  }
  return bytes;
}
