// Run only after the Worker is healthy and the Render service is suspended.
// Environment variables are read from the local process; never print the token.
const [mode,url] = process.argv.slice(2);
const token=process.env.BOT_TOKEN, secret=process.env.WEBHOOK_SECRET;
if (!token || !["info","set"].includes(mode)) {
  console.error("Usage: BOT_TOKEN in environment, node scripts/webhook.mjs info|set [https://worker.workers.dev/webhook]");
  process.exit(1);
}
async function api(method,body={}){
  let res;
  try{res=await fetch(`https://api.telegram.org/bot${token}/${method}`,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)
  });}catch{throw Error("Telegram connection failed");}
  let result;
  try{result=await res.json();}catch{throw Error("Invalid Telegram response");}
  if(!res.ok||!result.ok)throw Error(`Telegram ${method} failed (HTTP ${res.status})`);
  return result.result;
}
try{
  if(mode==="set"){
    const target=new URL(url);
    if(target.protocol!=="https:"||target.pathname!=="/webhook"||target.search||target.hash||target.username||target.password)throw Error("Use the exact HTTPS Worker URL ending in /webhook");
    if(!secret||!/^[A-Za-z0-9_-]{1,256}$/.test(secret))throw Error("WEBHOOK_SECRET is missing or invalid");
    // Check public health endpoint before altering the production webhook.
    const health=await fetch(new URL("/health",target));
    if(!health.ok||(await health.text()).trim()!=="OK")throw Error("Worker health check failed");
    const probe=await fetch(target,{method:"POST",headers:{"content-type":"application/json","X-Telegram-Bot-Api-Secret-Token":secret},body:"{}"});
    if(!probe.ok)throw Error("Webhook secret/route check failed; no webhook changes made");
    await api("setWebhook",{url:target.href,secret_token:secret,max_connections:1,drop_pending_updates:false,allowed_updates:["message","callback_query"]});
    const info=await api("getWebhookInfo");
    if(info.url!==target.href)throw Error("Webhook URL not confirmed");
    console.log("Telegram webhook successfully updated.");
  }
  const info=await api("getWebhookInfo");
  console.log(JSON.stringify({url:info.url,pending_update_count:info.pending_update_count,max_connections:info.max_connections,last_error_date:info.last_error_date,last_error_message:info.last_error_message},null,2));
}catch(error){console.error(error instanceof Error && !String(error.message).includes(token)?error.message:"Webhook action failed");process.exitCode=1;}
