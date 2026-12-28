import {DIGITS, validUntil, makeCertificate} from "./certificate.mjs";

export const BUTTON = "🧾 Получить сертификат";
const keyboard = {keyboard:[[{"text":BUTTON}]], resize_keyboard:true};
export const ok = () => new Response("OK");
function safeEqual(a,b) {
  if (typeof a !== "string" || typeof b !== "string" || !b || a.length !== b.length) return false;
  let difference=0;
  for (let i=0;i<a.length;i++) difference |= a.charCodeAt(i)^b.charCodeAt(i);
  return difference===0;
}
export function authorized(env, req) {
  return safeEqual(req.headers.get("X-Telegram-Bot-Api-Secret-Token"), env.WEBHOOK_SECRET);
}
export function userAllowed(env, id) {
  if (!env.ALLOWED_USER_IDS?.trim()) return true;
  const allowed = env.ALLOWED_USER_IDS.split(/[\s,]+/).filter(Boolean);
  return allowed.includes(String(id));
}
function command(text, name) {
  return new RegExp("^/" + name + "(?:@[A-Za-z0-9_]+)?(?:\\s|$)").test(text);
}
export async function telegram(env, method, body) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured");
  const isForm = body instanceof FormData;
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method:"POST", body:isForm ? body : JSON.stringify(body),
      headers:isForm ? undefined : {"content-type":"application/json"}
    });
  } catch {
    // Never print the token or request URL.
    throw new Error(`Telegram ${method} network error`);
  }
  let result;
  try { result = await response.json(); } catch { throw new Error(`Telegram ${method} invalid response`); }
  if (!response.ok || !result.ok) throw new Error(`Telegram ${method} failed (HTTP ${response.status})`);
  return result.result;
}

// Handle a single user/chat conversation. The caller persists the returned state.
export async function handleUpdate(env, update, previous, template, meta, send=telegram, now=new Date()) {
  const m = update.message;
  if (!m || typeof m.text !== "string") return previous;
  const text = m.text.trim(), chat_id = m.chat.id;
  const reply = (text,extra={}) => send(env,"sendMessage",{chat_id,text,...extra});
  if (!userAllowed(env, m.from.id)) {
    if (text===BUTTON || command(text,"start") || command(text,"cert")) await reply("Доступ ограничен.");
    return {};
  }
  if (command(text,"start")) {
    await reply("Нажмите кнопку ниже:", {reply_markup:keyboard});
    return {};
  }
  if (command(text,"ping")) {
    await reply("✅ Бот жив и на связи!");
    return previous;
  }
  if (command(text,"cancel")) {
    await reply("Операция отменена.");
    return {};
  }
  if (text===BUTTON || command(text,"cert")) {
    await reply("Введите номинал:");
    return {stage:"sum"};
  }
  if (text.startsWith("/")) return previous;
  if (previous.stage==="sum") {
    if (!DIGITS.test(text)) {await reply("Ошибка: введите только цифры для номинала."); return previous;}
    if (text.length>meta.fields.sum.length) {await reply(`Номинал не должен превышать ${meta.fields.sum.length} цифр.`); return previous;}
    await reply("Введите номер сертификата:");
    return {stage:"number",sum:text};
  }
  if (previous.stage==="number") {
    if (!DIGITS.test(text)) {await reply("Ошибка: введите только цифры для номера сертификата."); return previous;}
    if (text.length>=meta.fields.number.length) {await reply(`Номер не должен превышать ${meta.fields.number.length-1} цифр.`); return previous;}
    let pdf;
    try { pdf=makeCertificate(template,meta,{sum:previous.sum,number:text,date:validUntil(now)}); }
    catch { await reply("Не удалось сформировать сертификат. Проверьте шаблон PDF."); return {}; }
    const form=new FormData();
    form.append("chat_id",String(chat_id));
    form.append("document",new Blob([pdf],{type:"application/pdf"}),`сертификат_#${text}.pdf`);
    // An unsuccessful Telegram call propagates and causes webhook retry.
    await send(env,"sendDocument",form);
    return {};
  }
  return previous;
}
