import test from "node:test";
import assert from "node:assert/strict";
import {processUpdate} from "../src/access.mjs";
import {readFile} from "node:fs/promises";
const pdf=await readFile("assets/certificate.pdf");
const meta=JSON.parse(await readFile("src/template-meta.json","utf8"));
function fixture(){
  const data=new Map(),calls=[];
  const storage={get:k=>data.get(k),put:(k,v)=>data.set(k,structuredClone(v)),delete:k=>data.delete(k),
    list:({prefix})=>new Map([...data].filter(([k])=>k.startsWith(prefix)))};
  let n=0;
  const env={WEBHOOK_SECRET:"test",WEBHOOK_URL:"https://example.org/webhook"};
  const send=async(_,method,body)=>{
    calls.push({method,...body});
    if(method==="getWebhookInfo")return {url:env.WEBHOOK_URL,allowed_updates:["message","callback_query"]};
  };
  const run=(id,text,tap=false,chat=id,seq=++n)=>{
    const from={id,first_name:"Test"},message={from,chat:{id:chat,type:"private"},text,message_id:1};
    const update=tap?{callback_query:{id:"tap",from,data:text,message}}:{message};
    return processUpdate({...storage},env,{update_id:seq,...update},pdf,meta,send);
  };
  return {data,calls,run,env};
}
test("Fail closed without admin, enable callbacks once, reject self-assignment",async()=>{
  const {data,calls,run,env}=fixture();
  await run(2,"/start");
  assert(!data.has("dialog:2"));
  env.ADMIN_USER_ID="1";
  await run(2,"/start "+"a".repeat(48));
  await run(1,"/start");
  assert(!data.has("dialog:2"));
  assert(data.has("dialog:1"));
  assert.deepEqual(calls.filter(c=>c.method==="setWebhook").map(c=>c.allowed_updates),[["message","callback_query"]]);
});
test("Private request, duplicate, forged decision, approval, persistent PDF access, revocation",async()=>{
  const {data,calls,run,env}=fixture();
  env.ADMIN_USER_ID="1";
  await run(2,"/cert");
  assert(!data.has("dialog:2"));
  await run(2,"request",true);
  await run(2,"request",true);
  assert.equal(calls.filter(c=>c.chat_id===1).length,1);
  const action=calls.find(c=>c.chat_id===1).reply_markup.inline_keyboard[0][0].callback_data;
  await run(2,action,true);
  await run(1,action,true,-1);
  assert.equal(data.get("access:2").status,"pending");
  await run(1,action,true);
  await run(2,"/cert");await run(2,"/cancel");await run(2,"/start");
  await run(2,"/cert");await run(2,"0");await run(2,"000000",false,2,99);
  await run(2,"000000",false,2,99);
  assert.equal(calls.filter(c=>c.method==="sendDocument").length,1);
  await run(2,"/cert");await run(2,"100");
  await run(1,"/access");
  await run(1,calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data,true);
  await run(1,action,true);
  await run(2,"123");
  assert.equal(data.get("access:2").status,"denied");
  assert(!data.has("dialog:2"));
  assert.equal(calls.filter(c=>c.method==="sendDocument").length,1);
});
test("Denial, cooldown, new request and stale button",async()=>{
  const {data,run,env}=fixture();
  env.ADMIN_USER_ID="1";
  await run(2,"request",true);
  await run(1,"deny:2:1",true);
  await run(2,"request",true);
  assert.equal(data.get("access:2").status,"denied");
  data.get("access:2").at-=3600001;
  await run(2,"request",true);
  await run(1,"allow:2:1",true);
  assert.equal(data.get("access:2").status,"pending");
});
