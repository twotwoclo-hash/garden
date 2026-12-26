import {handleUpdate,telegram,userAllowed} from "./bot.mjs";

const inline=(...buttons)=>({inline_keyboard:[buttons]});
const button=(text,callback_data)=>({text,callback_data});
const revoke=(id,request)=>inline(button("Отозвать доступ",`revoke:${id}:${request}`));
const requestButton=inline(button("Запросить доступ","request"));
const key=id=>"access:"+id;

async function enableButtons(env,storage,send) {
  if(await storage.get("buttons-enabled")===env.WEBHOOK_URL && env.WEBHOOK_URL) return;
  const info=await send(env,"getWebhookInfo",{});
  if(!env.WEBHOOK_URL || info.url!==env.WEBHOOK_URL || !env.WEBHOOK_SECRET) throw Error("Check webhook configuration");
  await send(env,"setWebhook",{url:env.WEBHOOK_URL,secret_token:env.WEBHOOK_SECRET,
    allowed_updates:["message","callback_query"],max_connections:1,drop_pending_updates:false});
  const active=await send(env,"getWebhookInfo",{});
  if(!active.allowed_updates?.includes("callback_query") || active.url!==env.WEBHOOK_URL) throw Error("Webhook verification failed");
  await storage.put("buttons-enabled",env.WEBHOOK_URL);

}

export async function processUpdate(storage,env,update,template,meta,send=telegram) {
  const q=update.callback_query, m=q?.message ?? update.message, user=q?.from ?? m?.from;
  if(!user || m?.chat?.type!=="private" || user.id!==m.chat.id || user.is_bot) return;
  const recent=await storage.get("recent") || [];
  if(recent.includes(update.update_id)) return;
  const id=user.id;
  const message=(chat_id,text,reply_markup)=>send(env,"sendMessage",{chat_id,text,reply_markup});
  const reply=(text,markup)=>message(id,text,markup);
  const notify=async(...args)=>{
    try {await message(...args);return true;} catch {return false;}
  };
  const answer=async text=>{
    try {await send(env,"answerCallbackQuery",{callback_query_id:q.id,text});} catch {/* expired tap */}
  };
  const admin=Number(env.ADMIN_USER_ID);
  if(Number.isSafeInteger(admin) && admin>0) await enableButtons(env,storage,send);
  async function run(){
    if(!Number.isSafeInteger(admin) || admin<=0) return q ? answer("Бот настраивается") : reply("Бот настраивается. Попробуйте позже.");
    if(q && q.data!=="request"){
      if(id!==admin) return answer("Доступ запрещён");
      const match=/^(allow|deny|revoke):([1-9]\d{0,15}):(\d+)$/.exec(q.data);
      if(!match) return answer("Неизвестная команда");
      const [,action,target,request]=match, entry=await storage.get(key(target));
      if(entry?.request!==request || entry.status!==(action==="revoke"?"allowed":"pending"))
        return answer("Заявка уже обработана");
      const allow=action==="allow";
      const status=allow?"Доступ разрешён":action==="deny"?"Заявка отклонена":"Доступ отозван";
      await storage.put(key(target),{...entry,status:allow?"allowed":"denied",at:Date.now()});
      await storage.delete("dialog:"+target);
      await answer(status);
      const sent=await notify(Number(target),allow?"Доступ разрешён. Нажмите /start для работы.":status+".",
        allow?undefined:{remove_keyboard:true});
      const text=status+" — "+entry.label+(sent?"":"\nНе удалось уведомить сотрудника.");
      const reply_markup=allow?revoke(target,request):{inline_keyboard:[]};
      try {await send(env,"editMessageText",{chat_id:id,message_id:m.message_id,text,reply_markup});}
      catch {await notify(id,text,reply_markup);}
      return;
    }
    const entry=await storage.get(key(id));
    if(id!==admin && !userAllowed(env,id)) return q?answer("Доступ ограничен"):reply("Доступ ограничен.");
    if(id!==admin && entry?.status!=="allowed"){
      if(entry?.status==="pending") return q?answer("Заявка уже отправлена"):reply("Заявка ожидает решения администратора.");
      if(!q) return reply("Для выдачи сертификатов нужно одобрение администратора.",requestButton);
      if(entry?.at && Date.now()-entry.at<3600000) return answer("Повторить запрос можно через час после отказа или отзыва.");
      const label=[user.first_name,user.last_name,user.username && "@"+user.username].filter(Boolean).join(" ")
        .replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,160)+" · ID "+id;
      const request=String(update.update_id);
      await message(admin,"Запрос доступа к сертификатам\n"+label,inline(
        button("Разрешить",`allow:${id}:${request}`),button("Отклонить",`deny:${id}:${request}`)));
      await storage.put(key(id),{status:"pending",request,label});
      await answer("Заявка отправлена");
      await notify(id,"Заявка отправлена администратору.");
      return;
    }
    if(q) return answer("Доступ уже открыт");
    if(id===admin && /^\/start(?:\s|$)/.test(m.text||""))
      await reply("Вы администратор. Заявки будут приходить сюда. /access — управление доступом.");
    if(id===admin && m.text==="/access"){
      const entries=await storage.list({prefix:"access:"});
      let count=0;
      for(const [k,v] of entries){
        if(v.status==="denied") continue;
        const target=k.slice(7);
        await reply((v.status==="allowed"?"Доступ открыт — ":"Заявка — ")+v.label,
          v.status==="allowed"?revoke(target,v.request):inline(button("Разрешить",`allow:${target}:${v.request}`),button("Отклонить",`deny:${target}:${v.request}`)));
        count++;
      }
      if(!count) await reply("Сотрудников и заявок пока нет.");
      return;
    }
    const dialog="dialog:"+id;
    const state=await handleUpdate(id===admin?{...env,ALLOWED_USER_IDS:""}:env,update,await storage.get(dialog)||{},template,meta,send);
    await storage.put(dialog,state);
  }
  await run();
  await storage.put("recent",[...recent,update.update_id].slice(-64));
}
