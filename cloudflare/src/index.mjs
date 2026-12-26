import template from "../assets/certificate.pdf";
import meta from "./template-meta.json";
import {authorized,ok} from "./bot.mjs";
import {processUpdate} from "./access.mjs";

export default {
  async fetch(request,env) {
    const {pathname}=new URL(request.url);
    if (request.method==="GET" && (pathname==="/" || pathname==="/health")) return ok();
    if (pathname!=="/webhook") return new Response("Not found",{status:404});
    if (request.method!=="POST") return new Response("Method not allowed",{status:405});
    if (!authorized(env,request)) return new Response("Unauthorized",{status:401});
    try {
      const update=await request.json(), q=update.callback_query;
      const m=q ? q.message : update.message, user=q ? q.from : m?.from;
      if (m?.chat?.type!=="private" || !Number.isSafeInteger(user?.id) ||
          user.id!==m.chat.id || !Number.isSafeInteger(update.update_id)) return ok();
      // Serialize approval and certificate operations in one restaurant registry.
      const id=env.CONVERSATIONS.idFromName("garden-access-v1");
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
    await processUpdate(this.ctx.storage,this.env,update,template,meta);
    return ok();
  }
}
