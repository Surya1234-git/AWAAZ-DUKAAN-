// Self-test for the evaluation kit and harness. It does NOT need real keys or real data: it builds synthetic recordings and
// photos in a temp folder, runs `eval-kit.mjs` and `eval.mjs` against a LOCAL app instance whose speech and Claude calls are
// pointed at mocks started by this script, and checks the printed statistics against numbers it engineered in advance.
//
//   REGISTER_LIMIT_PER_HOUR=200 SARVAM_API_KEY=mock SARVAM_API_BASE=http://localhost:4020 \
//   ANTHROPIC_API_KEY=mock ANTHROPIC_API_BASE=http://localhost:4020 ADMIN_KEY=any-long-admin-key npx next dev -p 3113
//   node scripts/eval-selftest.mjs        (use a fresh .data/ folder)
//
// Needs the app running (it registers artisans). Never run it against a deployed or real-data server.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import os from "node:os";
import { fileURLToPath } from "node:url";
const PROJ=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."); const require=createRequire(PROJ+"/package.json"); const BASE=process.env.SELFTEST_BASE||"http://localhost:3113"; const sharp=require("sharp");
const W=path.join(os.tmpdir(),"awaaz-evalrun"); fs.rmSync(W,{recursive:true,force:true}); fs.mkdirSync(W+"/eval",{recursive:true}); fs.cpSync(PROJ+"/eval/kit",W+"/eval/kit",{recursive:true});
let pass=0,fail=0; const ok=(n,c,x="")=>{c?pass++:fail++; console.log((c?"PASS":"FAIL")+"  "+n+(x?"  "+x:""))};
const run=(script,args=[])=>spawnSync("node",[PROJ+"/scripts/"+script,...args],{cwd:W,encoding:"utf8"});
// The mock servers run in THIS process, so the harness must be spawned asynchronously (spawnSync would block the mocks).
const arun=(args,envx={})=>new Promise((resolve)=>{ const c=spawn("node",[PROJ+"/scripts/"+args[0],...args.slice(1)],{cwd:W,env:{...process.env,...envx}}); let o="",e=""; c.stdout.on("data",d=>o+=d); c.stderr.on("data",d=>e+=d); const t=setTimeout(()=>c.kill(),240000); c.on("close",(status)=>{clearTimeout(t);resolve({status,stdout:o,stderr:e})}); });
const kit=JSON.parse(fs.readFileSync(W+"/eval/kit/sentences.json","utf8"));

// ---------- kit: init + check on an empty kit
let r=run("eval-kit.mjs",["init","--natural","10"]); ok("init succeeds",r.status===0,r.stdout.split("\n")[0]);
const ds0=JSON.parse(fs.readFileSync(W+"/eval/dataset.json","utf8")); ok("dataset has 30 scripted + 10 natural slots",ds0.voice.length===40&&ds0.voice.filter(v=>v.set==="natural").length===10);
ok("recording script generated with all sentences",fs.readFileSync(W+"/eval/kit/RECORDING_SCRIPT.md","utf8").includes("पीतल की घंटी"));
ok("natural no-price slot has price null",ds0.voice.filter(v=>v.set==="natural"&&v.price===null).length===1);
r=run("eval-kit.mjs",["check"]); ok("check on empty kit: NOT READY (exit 1)",r.status===1&&/NOT READY/.test(r.stdout)&&/consent/.test(r.stdout));
r=run("eval-kit.mjs",["init","--natural","10"]); ok("re-running init does not overwrite dataset",/left untouched/.test(r.stdout));
const fresh=JSON.stringify(ds0);

// ---------- synthetic data
const img=async(file,rgb)=>sharp({create:{width:96,height:72,channels:3,background:{r:rgb[0],g:rgb[1],b:rgb[2]}}}).jpeg().toFile(file);
let gi=0; const uniq=()=>10+(gi++)*3; // distinct green channel so no two images are identical
const scoreRGB=(score)=>[Math.round(score*2.55),uniq(),100];
fs.mkdirSync(W+"/eval/voice",{recursive:true});
const transcripts={}; const SC=kit.scripted;
for(const s of SC){ let t=s.text; 
  if(s.id==="n01") t=t.replace("अठारह सौ","1800");          // digits instead of words: raw WER up, masked WER unaffected
  if(s.id==="n05") t=t.replace("पीतल","पित्तल");              // one real word error
  if(s.id==="n12") t=t.replace("अठारह सौ पचास","अठारह सौ पंद्रह"); // wrong price heard
  transcripts[s.id]=t; }
const natural=ds0.voice.filter(v=>v.set==="natural");
const nat=[ ["आज मैंने चिकन का कुर्ता बनाया है इसमें तीन दिन लगे कीमत दो हज़ार रुपये है",2000,"आज मैंने चिकन का कुर्ता बनाया है इसमें तीन दिन लगे कीमत दो हज़ार रुपये है"],
 ["यह पीतल की मूर्ति है कीमत साढ़े चार सौ रुपये",450,"यह पीतल मूर्ति है कीमत साढ़े चार सौ रुपये"],
 ["ये सुराही हाथ से बनाई है पाँच सौ रुपये की",500,"ये सुराही हाथ से बनाई है पांच सौ रुपये की"],
 ["हमारा काम शादी के लिए है एक हज़ार रुपये में",1000,"हमारा काम शादी के लिए है"],  // price dropped by the speech model
 ["यह ताला बहुत मज़बूत है तीन सौ रुपये",300,"यह ताला बहुत मज़बूत है तीन सौ रुपये"],
 ["छोटा सा रुमाल है तीस रुपये का",30,"छोटा सा रुमाल है तीस रुपये का"],
 ["यह कालीन मेरे दादा के डिज़ाइन का है दस हज़ार रुपये",10000,"यह कालीन मेरे दादा के डिज़ाइन का दस हज़ार रुपये"],
 ["सबसे महँगा यह झूमर है सात हज़ार रुपये",7000,"सबसे महँगा यह झूमर है सात हज़ार रुपये"],
 ["यह मिट्टी का घोड़ा है गोरखपुर का हाथ से बना",null,"यह मिट्टी का घोड़ा है गोरखपुर का हाथ से बना"],
 ["भैया हमरे इहां के कपड़ा पर काम बा चार सौ रुपया",400,"भैया हमारे यहां के कपड़ा पर काम है चार सौ रुपया"] ];
// scripted files: n01..n30 .webm; natural n31.. : first 5 as .ogg
const ds=JSON.parse(fresh); const speakers=["S1","S2","S3"]; const envs=["quiet","workshop"];
ds.voice.forEach((v,i)=>{ v.speaker=speakers[i%3]; v.environment=envs[i%2]; });
let k=0; for(const v of ds.voice){ if(v.set==="natural"){ const [ref,price,heard]=nat[k]; v.reference=ref; if(v.price!==null||price!==null) v.price=price; if(price===null) v.price=null; v.craft="Brassware"; v.district="Moradabad"; v.dialect=k===9?"Bhojpuri":""; transcripts[v.id]=heard; if(k<5) v.audio=v.audio.replace(".webm",".ogg"); k++; } }
for(const v of ds.voice){ fs.writeFileSync(W+"/eval/"+v.audio,Buffer.from("fake-audio-"+v.id)); await img(W+"/eval/"+v.image,[200,uniq(),50]); }
fs.writeFileSync(W+"/eval/dataset.json",JSON.stringify(ds,null,2));

// craft folders
const plan={ chikankari:{hand:[90,88,85,92,80,86,55,52,58,84,91,87],mach:[20,25,18,22,30,28,15,19,75,72,21,24]},
  brassware:{hand:[85,82,88,90,84,86,83,87,89,81],mach:[30,28,25,35,22,31,27,33,29,26]},
  leather:{hand:[85,80,50,45,88,82,84,86],mach:[]} };
for(const [slug,p] of Object.entries(plan)){ for(const [kind,arr] of [["handmade",p.hand],["machine",p.mach]]){ fs.mkdirSync(`${W}/eval/craft/${slug}/${kind}`,{recursive:true}); for(const [i,s] of arr.entries()) await img(`${W}/eval/craft/${slug}/${kind}/${String(i+1).padStart(2,"0")}.jpg`,scoreRGB(s)); } }
fs.mkdirSync(W+"/eval/craft/chikankari/borderline",{recursive:true}); await img(W+"/eval/craft/chikankari/borderline/01.jpg",scoreRGB(62)); await img(W+"/eval/craft/chikankari/borderline/02.jpg",scoreRGB(40));
fs.mkdirSync(W+"/eval/craft/chikankari/unusable",{recursive:true}); await img(W+"/eval/craft/chikankari/unusable/01.jpg",[5,5,5]); await img(W+"/eval/craft/chikankari/unusable/02.jpg",[8,4,6]);
fs.writeFileSync(W+"/eval/craft/chikankari/labelled-by.txt","Test Labeller, Test Cooperative, 2026-12-12\n");
fs.writeFileSync(W+"/eval/craft/brassware/labelled-by.txt","Test Labeller, Test Cooperative, 2026-12-12\n");
// leather: deliberately NO labelled-by.txt
r=run("eval-kit.mjs",["scan"]); ok("scan builds craft list from folders",/craft section rebuilt: 56 photos/.test(r.stdout),r.stdout.split("\n").filter(Boolean).slice(-1)[0]);
ok("scan warns about missing labeller",/leather|Leather/.test(r.stdout)&&/no labelled-by/.test(r.stdout));
r=run("eval-kit.mjs",["check"]); ok("check flags unlabelled photos as a blocker",r.status===1&&/8 handmade\/machine photos have no labelledBy/.test(r.stdout),(r.stdout.match(/✗ .*labelledBy.*/)||[""])[0].slice(0,80));
ok("check warns about missing OGG? (5 present => no warning)",!/only \d+ \.ogg/.test(r.stdout));
ok("check requires consent log entries",/CONSENT_LOG\.csv has no entries/.test(r.stdout));
fs.appendFileSync(W+"/eval/CONSENT_LOG.csv","S1,artisan,2026-12-12,yes,yes,form-01\n");
fs.writeFileSync(W+"/eval/dup.txt","x"); await img(W+"/eval/voice/dupcheck.jpg",[200,uniq(),50]);

// ---------- mocks
const mock=http.createServer((req,res)=>{ const chunks=[]; req.on("data",d=>chunks.push(d)); req.on("end",async()=>{ const buf=Buffer.concat(chunks);
  if(req.url==="/speech-to-text"){ const m=buf.toString("latin1").match(/filename="(n\d+)\.\w+"/); const t=m&&transcripts[m[1]]; res.writeHead(200,{"content-type":"application/json"}); return res.end(JSON.stringify({transcript:t??""})); }
  if(req.url==="/v1/messages"){ const body=JSON.parse(buf.toString()); const b64=body.messages[0].content[0].source.data; const st=await sharp(Buffer.from(b64,"base64")).stats(); const [R,G,B]=st.channels.map(c=>c.mean);
    const dark=R+G+B<60; const score=dark?10:Math.round(R/2.55);
    const txt=JSON.stringify({listing:{title_hi:"उत्पाद",title_en:"Product",description_hi:"हाथ से बना",description_en:"Handmade item",priceInr:0},craft_check:{score,photo_usable:!dark,reason:"mock"}});
    res.writeHead(200,{"content-type":"application/json"}); return res.end(JSON.stringify({content:[{type:"text",text:txt}],usage:{input_tokens:1500,output_tokens:400}})); }
  res.writeHead(404); res.end(); }); }).listen(4020);

// ---------- harness run 1 (leather unlabelled)
const env={...process.env};
r=await arun(["eval.mjs","--base",BASE],{PRICE_IN_PER_MTOK_INR:"250",PRICE_OUT_PER_MTOK_INR:"1250"});
const out=r.stdout; fs.writeFileSync(W+"/last-run1.txt",out+"\n--STDERR--\n"+r.stderr);
ok("harness exits cleanly",r.status===0,(r.stderr||"").slice(0,150));
ok("no real-keys warning (mock keys configured)",!/missing AI keys/.test(out));
ok("scripted and natural reported separately",/\[scripted \(read aloud: an UPPER BOUND[^\]]*\]\s+n=30/.test(out)&&/\[natural \(unscripted speech: the number to quote\)\]\s+n=10/.test(out));
const scr=out.split("[natural")[0];
ok("scripted price accuracy 29/30 (n12 misheard)",/Price accuracy:\s+29\/30/.test(scr),(scr.match(/Price accuracy:.*/)||[""])[0]);
ok("digits-vs-words: masked WER lower than raw for scripted",(()=>{const raw=Number((scr.match(/WER raw:\s+mean ([\d.]+)%/)||[])[1]);const m=Number((scr.match(/numbers masked:\s+mean ([\d.]+)%/)||[])[1]);return raw>0&&m>=0&&m<raw})(),(scr.match(/WER raw:.*/)||[""])[0]+" | "+(scr.match(/numbers masked:.*/)||[""])[0]);
const nt=out.split("[natural")[1].split("Median time")[0];
ok("natural WER is higher than scripted (as expected for harder speech)",Number((nt.match(/WER raw:\s+mean ([\d.]+)%/)||[])[1])>Number((scr.match(/WER raw:\s+mean ([\d.]+)%/)||[])[1]));
ok("natural price accuracy counts the dropped price as a miss (9/10)",/Price accuracy:\s+9\/10/.test(nt),(nt.match(/Price accuracy:.*/)||[""])[0]);
ok("price misses are listed with what was heard",/Price misses/.test(out)&&/expected 1850, got 1815/.test(out)&&/expected 1000, got 0/.test(out));
ok("breakdown by audio format (webm vs ogg)",/By audio format.*ogg.*webm|By audio format.*webm.*ogg/.test(out));
ok("breakdown by environment",/By environment/.test(out));
ok("cost per listing computed from tokens (1500*250+400*1250)/1e6 = 0.875",/Median AI cost per listing: ₹0\.88|₹0\.87/.test(out),(out.match(/Median AI cost.*/)||[""])[0]);
// craft run 1: leather skipped
ok("unlabelled leather photos skipped, not scored",/no labelledBy/.test(out)&&/8 craft photo\(s\) were skipped/.test(out));
ok("false-flag rate: 3/22 handmade (chikankari 3 below 60), with CI",/wrongly flagged:\s+3\/22 = 13\.6% \(95% CI/.test(out),(out.match(/wrongly flagged:.*/)||[""])[0]);
ok("machine-made catch: 20/22",/correctly flagged:\s+20\/22 = 90\.9%/.test(out),(out.match(/correctly flagged:.*/)||[""])[0]);
ok("borderline reported separately (1/2) and unusable flagged 2/2",/Borderline photos flagged:\s+1\/2/.test(out)&&/Unusable photos[^\n]*2\/2/.test(out));
ok("threshold sweep printed",/Flag-threshold sweep/.test(out)&&/\n\s+60\s+/.test(out));
ok("labeller named in report",/labels by: Test Labeller, Test Cooperative/.test(out));
ok("results JSON saved",fs.readdirSync(W+"/eval").some(f=>/^results-.*\.json$/.test(f)));

// ---------- harness run 2: add leather label
fs.writeFileSync(W+"/eval/craft/leather/labelled-by.txt","Test Labeller, Test Cooperative, 2026-12-12\n"); run("eval-kit.mjs",["scan"]);
r=run("eval-kit.mjs",["check"]); 
r=await arun(["eval.mjs","--base",BASE]); const out2=r.stdout; fs.writeFileSync(W+"/last-run2.txt",out2);
ok("with leather labelled: 5/30 false flags",/wrongly flagged:\s+5\/30 = 16\.7%/.test(out2),(out2.match(/wrongly flagged:.*/)||[""])[0]);
ok("per-craft false-flag rates listed",/Chikankari embroidery 3\/12/.test(out2)&&/Brassware 0\/10/.test(out2)&&/Leather footwear 2\/8/.test(out2),(out2.match(/False-flag rate per craft:.*/)||[""])[0]);
ok("overall accuracy uses all 52 labelled photos",/Overall accuracy:\s+45\/52/.test(out2),(out2.match(/Overall accuracy:.*/)||[""])[0]);

// ---------- photo coach report on the same labelled photos
const pc=spawnSync("node",["--experimental-strip-types",PROJ+"/scripts/photo-coach-report.mjs"],{cwd:W,encoding:"utf8"});
ok("photo coach report runs on the labelled photos",pc.status===0&&/Photo coach advice on 56 labelled photos/.test(pc.stdout),(pc.stderr||"").split("\n").filter(l=>/rror/.test(l))[0]||"");
ok("coach report: both unusable (dark) photos got advice",/Unusable photos that got advice:\s+2\/2/.test(pc.stdout),(pc.stdout.match(/Unusable photos that got advice:.*/)||[""])[0]);
ok("coach report prints the blur threshold sweep and caveats",/Blur threshold sweep/.test(pc.stdout)&&/white-backdrop/.test(pc.stdout));

// ---------- harness refuses to crash on missing files / TODO refs
const d3=JSON.parse(fs.readFileSync(W+"/eval/dataset.json","utf8")); d3.voice.push({id:"n99",set:"natural",audio:"voice/n99.webm",image:"voice/n99.jpg",reference:"TODO",price:"TODO",craft:"Brassware"}); fs.writeFileSync(W+"/eval/dataset.json",JSON.stringify(d3));
r=await arun(["eval.mjs","--base",BASE]); ok("missing files are skipped, run still completes",r.status===0&&/voice\/n99\.webm \(file missing\)/.test(r.stdout));
console.log(`\n${pass} passed, ${fail} failed`); mock.close(); process.exit(fail?1:0);
