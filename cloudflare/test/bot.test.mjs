import test from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {validUntil,makeCertificate} from "../src/certificate.mjs";
import {authorized,handleUpdate,BUTTON} from "../src/bot.mjs";
const template=await readFile(new URL("../assets/certificate.pdf",import.meta.url));
const meta=JSON.parse(await readFile(new URL("../src/template-meta.json",import.meta.url),"utf8"));
const env={TIMEZONE:"Europe/Moscow",WEBHOOK_SECRET:"test-secret"};
const update=(text,id=1)=>({update_id:id,message:{text,chat:{id:42},from:{id:42}}});
const date=new Date("2026-12-31T21:30:00Z");
test("Three calendar months, end-of-month and Moscow midnight",()=>{
  assert.equal(validUntil(new Date("2026-11-30T09:00Z")),"28.02.2027");
  assert.equal(validUntil(date),"01.04.2027");
  assert.equal(validUntil(new Date("2027-11-30T09:00Z")),"29.02.2028");
});
test("Webhook authentication",()=>{
  assert.equal(authorized(env,new Request("https://x",{headers:{"X-Telegram-Bot-Api-Secret-Token":"test-secret"}})),true);
  assert.equal(authorized(env,new Request("https://x")),false);
});
test("Conversation including validation, generated PDF, filename and cancel",async()=>{
  let state={}, sent=[];
  const send=async(_env,method,body)=>sent.push({method,body});
  const handle=async(text)=>{state=await handleUpdate(env,update(text),state,template,meta,send,date);};
  await handle("/start"); assert.equal(sent.at(-1).body.reply_markup.keyboard[0][0].text,BUTTON);
  await handle(BUTTON); assert.equal(state.stage,"sum");
  await handle("not a number"); assert.equal(state.stage,"sum");
  await handle("5000"); assert.deepEqual(state,{stage:"number",sum:"5000"});
  await handle("/ping"); assert.equal(state.stage,"number");
  await handle("01A"); assert.equal(state.stage,"number");
  await handle("0042"); assert.deepEqual(state,{});
  const file=sent.at(-1).body.get("document");
  assert.equal(sent.at(-1).method,"sendDocument");
  assert.equal(file.name,"сертификат_#0042.pdf");
  assert.equal(file.type,"application/pdf");
  assert.equal(file.size,meta.bytes);
  const pdf=new Uint8Array(await file.arrayBuffer());
  for(const [key,val] of Object.entries({sum:"5000",date:"01.04.2027",number:"#0042"})){
    const {offset,length}=meta.fields[key];
    const expected=Buffer.from(val.padEnd(length," ")).toString("hex");
    assert.equal(Buffer.from(pdf.subarray(offset,offset+length*2)).toString("ascii"),expected);
  }
  if(process.env.TEST_PDF) await writeFile(process.env.TEST_PDF,pdf);
  await handle("/cert"); await handle("/cancel"); assert.deepEqual(state,{});
});
test("Baskerville fields fit their lines and preserve PDF offsets",()=>{
  for(const sum of ["0","1111","5000","000000000000"]){
    const date="20.08.2028";
    const bytes=Buffer.from(makeCertificate(template,meta,{sum,date,number:"0123456789".repeat(2)+"0123"}));
    assert.equal(bytes.length,meta.bytes);
    for(const [key,text,left,right] of [["sum",sum,93,285],["date",date,150,285]]){
      const {xOffset,size}=meta.fields[key];
      const x=Number(bytes.toString("ascii",xOffset,xOffset+3));
      const width=[...text].reduce((w,c)=>w+meta.widths[c]*size,0);
      assert.ok(x>=left && x+width<=right);
      assert.ok(Math.abs(x+width/2-(left+right)/2)<=0.51);
      assert.equal(bytes.toString("ascii",xOffset-8,xOffset),"1 0 0 1 ");
    }
  }
});
test("Allowlist rejects external users and preserves template",async()=>{
  let messages=[];
  const state=await handleUpdate({...env,ALLOWED_USER_IDS:"7,8"},update("/cert"),{},template,meta,async(e,m,b)=>messages.push(b.text));
  assert.deepEqual(state,{}); assert.equal(messages[0],"Доступ ограничен.");
  assert.throws(()=>makeCertificate(template,meta,{sum:"x",number:"2",date:"01.01.2027"}));
});
