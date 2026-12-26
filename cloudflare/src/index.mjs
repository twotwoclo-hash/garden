import template from "../assets/certificate.pdf";
import meta from "./template-meta.json";
import {authorized,handleUpdate,ok} from "./bot.mjs";

export default {
  async fetch(request,env) {
    const {pathname}=new URL(request.url);
    if (request.method==="GET" && (pathname==="/" || pathname==="/health")) return ok();
    if (pathname!=="/webhook") return new Response("Not found",{status:404});
    if (request.method!=="POST") return new Response("Method not allowed",{status:405});
    if (!authorized(env,request)) return new Response("Unauthorized",{status:401});
    try {
      const update=await request.json(), m=update.message;
      if (!m || !m.chat || !m.from || !Number.isSafeInteger(update.update_id)) return ok();
      const id=env.CONVERSATIONS.idFromName(`${m.chat.id}:${m.from.id}`);
      return await env.CONVERSATIONS.get(id).fetch("https://conversation.internal/update",{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(update)
      });
    } catch {
      console.error("Webhook processing failed");
      return new Response("Retry",{status:503});
    }
  }
};

export class Conversation {
  constructor(ctx,env) {
    this.ctx=ctx;
    this.env=env;
    this.queue=Promise.resolve();
  }
  async fetch(request) {
    let update;
    try {update=await request.json();}
    catch {return new Response("Bad request",{status:400});}
    // Durable Object storage survives restarts; serialize updates per conversation.
    const task=this.queue.then(()=>this.process(update));
    this.queue=task.catch(()=>{});
    try {return await task;}
    catch {
      console.error("Conversation processing failed");
      return new Response("Retry",{status:503});
    }
  }
  async process(update) {
    const record=(await this.ctx.storage.get("conversation")) || {state:{},recent:[]};
    if (record.recent.includes(update.update_id)) return ok();
    const state=await handleUpdate(this.env,update,record.state,template,meta);
    await this.ctx.storage.put("conversation",{
      state,recent:[...record.recent,update.update_id].slice(-64)
    });
    return ok();
  }
}
