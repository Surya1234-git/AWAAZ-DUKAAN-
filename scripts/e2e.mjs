// End-to-end test. Needs a running dev server WITH these env vars (it starts its own mock Telegram API on :4010):
//   ADMIN_KEY=test-admin-key-123456 TELEGRAM_BOT_TOKEN=TESTTOKEN TELEGRAM_WEBHOOK_SECRET=tg-secret-abc123 \
//   TELEGRAM_BOT_USERNAME=testbot TELEGRAM_API_BASE=http://localhost:4010 npx next dev -p 3111
// then:  node scripts/e2e.mjs      (use a fresh .data/ folder; it reads and edits .data/products to test tamper detection)
import http from "node:http"; import fs from "node:fs"; import sharp from "sharp";
const B="http://localhost:3111", SECRET="tg-secret-abc123", TOKEN="TESTTOKEN";
let pass=0, fail=0; const ok=(n,c,x="")=>{c?pass++:fail++; console.log((c?"PASS":"FAIL")+"  "+n+(x?"  "+x:""))};
const J=async r=>r.json().catch(()=>({}));
const post=(p,b,h={})=>fetch(B+p,{method:"POST",headers:{"content-type":"application/json",...h},body:JSON.stringify(b)});

// ---- mock Telegram API
const sent=[]; const photoBytes=await sharp({create:{width:1600,height:1200,channels:3,background:{r:180,g:80,b:40}}}).jpeg().toBuffer();
const mock=http.createServer((req,res)=>{
  let body=""; req.on("data",d=>body+=d); req.on("end",()=>{
    if(req.method==="GET"&&req.url.startsWith(`/file/bot${TOKEN}/`)){res.writeHead(200,{"content-type":"image/jpeg"});return res.end(photoBytes)}
    const m=req.url.match(/^\/bot[^/]+\/(\w+)/); const data=body?JSON.parse(body):{};
    if(m?.[1]==="getFile"){res.writeHead(200,{"content-type":"application/json"});return res.end(JSON.stringify({ok:true,result:{file_path:"photos/"+data.file_id+".jpg",file_size:photoBytes.length}}))}
    if(m?.[1]==="sendMessage") sent.push(data);
    res.writeHead(200,{"content-type":"application/json"}); res.end(JSON.stringify({ok:true,result:{}}));
  });
}).listen(4010);
const lastTo=(chat)=>[...sent].reverse().find(s=>s.chat_id===chat);
const tg=(u)=>post("/api/telegram",u,{"x-telegram-bot-api-secret-token":SECRET});
let uid=100; const msg=(chat,extra)=>({update_id:++uid,message:{chat:{id:chat,type:"private"},...extra}});

const reg=async(n,district="Lucknow")=>{const r=await post("/api/artisans",{name:n,district,craft:"Chikankari embroidery",phone:"9822222222",upiId:""});return J(r)};
const H=a=>({"x-artisan-id":a.artisan.id,"x-artisan-token":a.token});
const owner=await reg("Bot Owner"); const CHAT=555001;

// ===== Telegram
let r=await post("/api/telegram",msg(CHAT,{text:"hi"})); ok("webhook without secret rejected",r.status===403);
r=await fetch(B+"/api/telegram/link",{method:"POST",headers:H(owner)}); const link=await J(r); ok("link code issued with deep link",!!link.code&&link.deepLink?.includes("testbot?start="),link.deepLink);
await tg(msg(CHAT,{text:"hello"})); ok("unlinked chat told to link",/जुड़ा नहीं/.test(lastTo(CHAT).text));
await tg(msg(CHAT,{text:"/start WRONG123"})); ok("bad code rejected",/ग़लत/.test(lastTo(CHAT).text));
await tg(msg(CHAT,{text:"/start "+link.code})); ok("valid code links chat",/जुड़ गया/.test(lastTo(CHAT).text));
await tg(msg(CHAT,{text:"/start "+link.code})); ok("code is single use",/ग़लत/.test(lastTo(CHAT).text));
await tg(msg(CHAT,{photo:[{file_id:"small"},{file_id:"big"}]})); ok("photo alone asks for voice/text",/अब बोलकर/.test(lastTo(CHAT).text));
const before=sent.length; const textUpd=msg(CHAT,{text:"चिकनकारी कुर्ती, कीमत डेढ़ सौ रुपये"});
await tg(textUpd); const prompt=lastTo(CHAT); const kb=prompt.reply_markup?.inline_keyboard?.flat()??[];
const pubBtn=kb.find(b=>b.callback_data?.startsWith("pub:")); ok("listing sent back with Publish button",!!pubBtn&&/₹150/.test(prompt.text),(prompt.text||"").split("\n").slice(0,3).join(" | "));
const afterCount=sent.length; await tg(textUpd); ok("redelivered update ignored",sent.length===afterCount);
const draftId=pubBtn.callback_data.split(":")[1];
r=await fetch(B+"/shop/"+draftId); ok("draft is NOT public before publish",r.status===404);
await tg({update_id:++uid,callback_query:{id:"cb1",data:"pub:"+draftId,message:{chat:{id:999999,type:"private"}}}}); r=await fetch(B+"/shop/"+draftId); ok("publish from a different chat does nothing",r.status===404);
await tg({update_id:++uid,callback_query:{id:"cb2",data:"pub:"+draftId,message:{chat:{id:CHAT,type:"private"}}}}); ok("publish button publishes",/shop\/|\/shop\//.test(lastTo(CHAT).text)&&(await fetch(B+"/shop/"+draftId)).status===200);
await tg({update_id:++uid,callback_query:{id:"cb3",data:"pub:"+draftId,message:{chat:{id:CHAT,type:"private"}}}}); ok("double publish handled",/पहले ही/.test(lastTo(CHAT).text));
// voice without any speech service and no text
await tg(msg(CHAT,{photo:[{file_id:"p2"}]})); await tg(msg(CHAT,{voice:{file_id:"v1",duration:5}})); ok("voice with no STT configured asks to type",/आवाज़ समझ नहीं आई/.test(lastTo(CHAT).text));
// caption path
await tg(msg(CHAT,{photo:[{file_id:"p3"}],caption:"पीतल का फूलदान, कीमत सात सौ रुपये"})); ok("photo+caption processed in one message",/₹700/.test(lastTo(CHAT).text));
r=await fetch(B+"/api/telegram/link",{method:"DELETE",headers:H(owner)}); await tg(msg(CHAT,{text:"x"})); ok("disconnect unlinks chat",/जुड़ा नहीं/.test(lastTo(CHAT).text));

// ===== image / OG / tracking / hangtag
const id=draftId; let html=await (await fetch(B+"/shop/"+id)).text();
ok("og:image absolute with width",/property="og:image" content="http[^"]*\/api\/image\/[a-f0-9]+\?w=960"/.test(html));
ok("og:title and description present",/property="og:title"/.test(html)&&/property="og:description" content="₹150/.test(html));
ok("twitter large card",/summary_large_image/.test(html));
const orig=await fetch(B+"/api/image/"+id); const ob=Buffer.from(await orig.arrayBuffer());
const small=await fetch(B+"/api/image/"+id+"?w=480"); const sb=Buffer.from(await small.arrayBuffer());
const meta=await sharp(sb).metadata(); ok("resized image is 480px wide JPEG and smaller",meta.width===480&&small.headers.get("content-type")==="image/jpeg"&&sb.length<ob.length,`${ob.length}B -> ${sb.length}B`);
const etag=small.headers.get("etag"); r=await fetch(B+"/api/image/"+id+"?w=480",{headers:{"if-none-match":etag}}); ok("ETag gives 304",r.status===304);
const odd=await fetch(B+"/api/image/"+id+"?w=77"); ok("unsupported width serves original",Buffer.from(await odd.arrayBuffer()).length===ob.length);
ok("original bytes untouched (hash basis)",ob.equals(photoBytes));
r=await post("/api/track",{id,kind:"view"}); await post("/api/track",{id,kind:"tap"}); ok("track accepted",r.status===200);
r=await post("/api/track",{id:"nope",kind:"view"}); ok("track unknown product 404",r.status===404); r=await post("/api/track",{id,kind:"hack"}); ok("track bad kind 400",r.status===400);
// log in again to see dashboard data
const owner2=owner; r=await fetch(B+"/api/my/products",{headers:H(owner2)}); const dash=await J(r);
ok("dashboard lists product with 1 view + 1 tap",dash.products?.length===1&&dash.products[0].views===1&&dash.products[0].taps===1&&dash.telegram.enabled===true);
r=await fetch(B+"/api/my/products"); ok("dashboard needs auth",r.status===401);
const tag=await (await fetch(B+"/tag/"+id+"?n=6")).text(); ok("hangtag renders 6 tags with QR",(tag.match(/<svg/g)||[]).length===6&&(tag.match(/class="tag /g)||[]).length===6);
r=await fetch(B+"/tag/doesnotexist"); ok("hangtag 404 for unknown",r.status===404);

// ===== revision chain
const edit=async(price)=>fetch(B+"/api/product/"+id,{method:"PATCH",headers:{"content-type":"application/json",...H(owner)},body:JSON.stringify({listing:{...(dash.listing||{}),title_hi:"कुर्ता",title_en:"Kurta v"+price,description_hi:"हाथ से बना",description_en:"Handmade",priceInr:price}})});
ok("edit 1",(await edit(200)).status===200); ok("edit 2",(await edit(250)).status===200);
let v=await J(await fetch(B+"/api/verify/"+id)); ok("verified with 2-version history",v.status==="verified"&&v.history.length===2&&v.checks.history===true);
ok("current record links to previous (prev hash)",typeof v.record.prev==="string"&&v.record.prev.length===64);
html=await (await fetch(B+"/verify/"+id)).text(); ok("verify page shows history section",html.includes("Edit history (")&&/Version <!-- -->2/.test(html)&&html.includes("Edit history is complete"));
const file=`.data/products/${id}.json`; const prod=JSON.parse(fs.readFileSync(file,"utf8")); const keep=JSON.stringify(prod);
prod.history.shift(); fs.writeFileSync(file,JSON.stringify(prod)); v=await J(await fetch(B+"/api/verify/"+id)); ok("deleting a history version => TAMPERED",v.status==="tampered"&&v.checks.history===false);
const p2=JSON.parse(keep); p2.history=[]; fs.writeFileSync(file,JSON.stringify(p2)); v=await J(await fetch(B+"/api/verify/"+id)); ok("hiding all history => TAMPERED",v.status==="tampered");
const p3=JSON.parse(keep); p3.history[0].record.priceInr=1; fs.writeFileSync(file,JSON.stringify(p3)); v=await J(await fetch(B+"/api/verify/"+id)); ok("forging an old price => TAMPERED",v.status==="tampered");
fs.writeFileSync(file,keep); v=await J(await fetch(B+"/api/verify/"+id)); ok("restored => verified again",v.status==="verified");

// ===== reports + admin
const AK={"x-admin-key":"test-admin-key-123456"};
const rep=(ip,reason="machine_made")=>post("/api/report",{productId:id,reason,note:"looks printed"},{"x-forwarded-for":ip});
ok("report accepted",(await rep("10.0.0.1")).status===200); await rep("10.0.0.1"); 
let adm=await J(await fetch(B+"/api/admin",{headers:AK})); ok("duplicate from same IP not double counted",adm.reports.filter(x=>x.productId===id).length===1);
r=await post("/api/report",{productId:id,reason:"bogus"},{"x-forwarded-for":"10.0.0.9"}); ok("bad reason rejected",r.status===400);
r=await post("/api/report",{productId:"nope",reason:"other"},{"x-forwarded-for":"10.0.0.9"}); ok("report unknown product 404",r.status===404);
await rep("10.0.0.2"); await rep("10.0.0.3"); adm=await J(await fetch(B+"/api/admin",{headers:AK}));
ok("3 distinct reports auto-flag for review",adm.flagged.some(f=>f.id===id)&&adm.reports.filter(x=>x.productId===id).length===3);
html=await (await fetch(B+"/shop/"+id)).text(); ok("shop shows a neutral awaiting-review note after flag (not a warning)",html.includes("Awaiting cooperative review")&&!html.includes("Craft check pending"));
ok("admin reports need admin key",(await fetch(B+"/api/admin")).status===403);
const repId=adm.reports.find(x=>x.productId===id).id;
await post("/api/admin",{action:"dismiss_report",id:adm.reports.find(x=>x.productId===id&&x.id!==repId).id},AK); adm=await J(await fetch(B+"/api/admin",{headers:AK})); ok("dismiss removes from queue",adm.reports.filter(x=>x.productId===id).length===2);
await post("/api/admin",{action:"takedown",id:repId},AK); ok("takedown unpublishes listing",(await fetch(B+"/shop/"+id)).status===404);
adm=await J(await fetch(B+"/api/admin",{headers:AK})); ok("takedown closes all reports on product",adm.reports.filter(x=>x.productId===id).length===0);

// ===== browse + impact (fresh published products)
const seedP=async(a,text)=>{const fd=new FormData();fd.append("image",new Blob([photoBytes],{type:"image/jpeg"}),"p.jpg");fd.append("text",text);const d=await J(await fetch(B+"/api/draft",{method:"POST",headers:H(a),body:fd}));await post("/api/publish",{draftId:d.draftId,listing:d.listing},H(a));return d.draftId};
const a1=await reg("Seema Chikan","Lucknow"), a2=await reg("Imran Brass","Moradabad");
await post("/api/admin",{action:"verify_artisan",id:a1.artisan.id,by:"test"},AK);
const pa=await seedP(a1,"चिकनकारी कुर्ती दो हज़ार रुपये"); const pb=await seedP(a2,"पीतल का फूलदान चार सौ रुपये");
let b=await (await fetch(B+"/browse")).text(); ok("browse lists both products",b.includes(pa)&&b.includes(pb));
b=await (await fetch(B+"/browse?district=Moradabad")).text(); ok("district filter",b.includes(pb)&&!b.includes(pa));
b=await (await fetch(B+"/browse?verified=1")).text(); ok("verified-only filter",b.includes(pa)&&!b.includes(pb));
b=await (await fetch(B+"/browse?q="+encodeURIComponent("पीतल"))).text(); ok("Hindi text search",b.includes(pb)&&!b.includes(pa));
b=await (await fetch(B+"/browse?q=zzzznotfound")).text(); ok("empty result message",b.includes("Nothing found"));
b=await (await fetch(B+"/browse?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E")).text(); ok("search input is escaped",!b.includes("<script>alert(1)"));
const imp=await (await fetch(B+"/impact")).text(); ok("impact page renders aggregates",imp.includes("Artisans onboarded")&&imp.includes("Moradabad")&&!imp.includes("9822222222"));
ok("dashboard page serves",(await fetch(B+"/dashboard")).status===200);

// ===== v4: tamper endpoint is locked, stale drafts are purged
{
  const a=await reg("Purge Tester"); const fd=new FormData(); fd.append("image",new Blob([photoBytes],{type:"image/jpeg"}),"p.jpg"); fd.append("text","पुराना ड्राफ्ट, कीमत सौ रुपये");
  const d=await J(await fetch(B+"/api/draft",{method:"POST",headers:H(a),body:fd})); const dfile=`.data/products/${d.draftId}.json`;
  ok("draft exists on disk",fs.existsSync(dfile));
  const old=JSON.parse(fs.readFileSync(dfile,"utf8")); old.createdAt=new Date(Date.now()-8*86400000).toISOString(); fs.writeFileSync(dfile,JSON.stringify(old));
  const fresh=await J(await fetch(B+"/api/draft",{method:"POST",headers:H(a),body:(()=>{const f=new FormData();f.append("image",new Blob([photoBytes],{type:"image/jpeg"}),"p.jpg");f.append("text","नया ड्राफ्ट, कीमत सौ रुपये");return f})()}));
  const purged=await J(await post("/api/admin",{action:"purge_stale"},AK));
  ok("purge removes 8-day-old draft (photo too) but keeps the fresh one",purged.purged===1&&!fs.existsSync(dfile)&&!fs.existsSync(`.data/images/${d.draftId}`)&&fs.existsSync(`.data/products/${fresh.draftId}.json`),JSON.stringify(purged));
  ok("purge needs admin key",(await post("/api/admin",{action:"purge_stale"})).status===403);
  // images are checked by content, not by the browser's claim
  const up=async(bytes,type,name)=>{const f=new FormData();f.append("image",new Blob([bytes],{type}),name);f.append("text","एक चीज़ कीमत दस रुपये");return fetch(B+"/api/draft",{method:"POST",headers:H(a),body:f})};
  let r1=await up(Buffer.from("this is not an image at all"),"image/jpeg","evil.jpg"); ok("text file labelled image/jpeg is rejected",r1.status===415&&(await J(r1)).error==="image_invalid");
  r1=await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),"image/png","x.png"); ok("SVG labelled image/png is rejected",r1.status===415);
  r1=await up(Buffer.alloc(0),"image/png","empty.png"); ok("empty image rejected",r1.status===400||r1.status===415);
  r1=await up(await sharp({create:{width:50,height:40,channels:3,background:{r:9,g:9,b:9}}}).png().toBuffer(),"image/jpeg","really-a.png"); ok("a real PNG mislabelled as JPEG is accepted (judged by content)",r1.status===200);
  const hdr=await fetch(B+"/"); const csp=hdr.headers.get("content-security-policy")||"";
  ok("security headers on pages",/default-src 'self'/.test(csp)&&/frame-ancestors 'none'/.test(csp)&&/connect-src 'self'/.test(csp)&&hdr.headers.get("x-frame-options")==="DENY"&&hdr.headers.get("x-content-type-options")==="nosniff"&&/microphone=\(self\)/.test(hdr.headers.get("permissions-policy")||""),csp.slice(0,60));
  ok("no server version banner",!hdr.headers.get("x-powered-by"));
  const pid=await seedP(a,"चिकनकारी रुमाल पचास रुपये");
  const shopHtml=await (await fetch(B+"/shop/"+pid)).text();
  ok("buyer page has no developer note about AI keys",!/AI key|needs an AI/i.test(shopHtml));
  ok("fallback English text is registration facts only",shopHtml.includes("Made by Purge Tester in Lucknow. Craft: Chikankari embroidery."));
  ok("tamper endpoint refuses without admin key",(await post("/api/demo/tamper/"+pid,{mode:"price"})).status===401);
  ok("tamper endpoint refuses a wrong key",(await post("/api/demo/tamper/"+pid,{mode:"price"},{"x-admin-key":"wrong-key-wrong-key"})).status===401);
  ok("tamper endpoint works for the presenter",(await post("/api/demo/tamper/"+pid,{mode:"price"},AK)).status===200);
  const vv=await J(await fetch(B+"/api/verify/"+pid)); ok("...and the record then shows TAMPERED",vv.status==="tampered");
  await post("/api/demo/tamper/"+pid,{mode:"restore"},AK); ok("restore works",(await J(await fetch(B+"/api/verify/"+pid))).status==="verified");
  ok("permanent delete via API erases it",(await fetch(B+"/api/product/"+pid+"?permanent=1",{method:"DELETE",headers:H(a)})).status===200&&!fs.existsSync(`.data/products/${pid}.json`));
}
console.log(`\n${pass} passed, ${fail} failed`); mock.close(); process.exit(fail?1:0);
