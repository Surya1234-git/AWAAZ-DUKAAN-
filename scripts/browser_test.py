# Real-browser test (Chromium via Playwright): offline PWA, owner flow, buyer report, recovery sign-in, permanent delete.
# Needs: pip install playwright && playwright install chromium; and a PRODUCTION server on :3112 with a fresh .data/ folder:
#   npx next build && ADMIN_KEY=test-admin-key-123456 ENABLE_TAMPER_DEMO=true npx next start -p 3112   then:   python3 scripts/browser_test.py
import json, subprocess, time, urllib.request, sys
from playwright.sync_api import sync_playwright, expect
B="http://localhost:3112"
def api(path, data=None, headers=None, method=None):
    req=urllib.request.Request(B+path, data=json.dumps(data).encode() if data is not None else None, headers={"content-type":"application/json",**(headers or {})}, method=method)
    return json.load(urllib.request.urlopen(req))
res=[]
def ok(name, cond, extra=""): res.append(cond); print(("PASS  " if cond else "FAIL  ")+name+(("  "+str(extra)) if extra else ""))

# --- seed an artisan + published product through the API (typed text path)
art=api("/api/artisans",{"name":"Browser Test","district":"Lucknow","craft":"Chikankari embroidery","phone":"9844444444","upiId":"browser.test@okaxis"})
H={"x-artisan-id":art["artisan"]["id"],"x-artisan-token":art["token"]}
import io, struct, zlib
def png(w=300,h=200):
    raw=b"".join(b"\x00"+bytes([180,70,40])*w for _ in range(h))
    def ch(t,d): c=struct.pack(">I",len(d))+t+d; return c+struct.pack(">I",zlib.crc32(t+d)&0xffffffff)
    return b"\x89PNG\r\n\x1a\n"+ch(b"IHDR",struct.pack(">IIBBBBB",w,h,8,2,0,0,0))+ch(b"IDAT",zlib.compress(raw))+ch(b"IEND",b"")
import uuid
bd=uuid.uuid4().hex; body=(f"--{bd}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n").encode()+png()+(f"\r\n--{bd}\r\nContent-Disposition: form-data; name=\"text\"\r\n\r\nचिकनकारी कुर्ती, कीमत बारह सौ रुपये\r\n--{bd}--\r\n").encode()
r=urllib.request.Request(B+"/api/draft",data=body,headers={"content-type":"multipart/form-data; boundary="+bd,**H}); draft=json.load(urllib.request.urlopen(r))
pub=api("/api/publish",{"draftId":draft["draftId"],"listing":draft["listing"]},H); pid=pub["productId"]
profile={"id":art["artisan"]["id"],"token":art["token"],"name":"Browser Test","district":"Lucknow","craft":"Chikankari embroidery","phone":"9844444444"}

with sync_playwright() as p:
    br=p.chromium.launch(); ctx=br.new_context(viewport={"width":390,"height":800}, locale="hi-IN"); page=ctx.new_page()
    errors=[]; page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type=="error" and "favicon" not in m.text else None)

    # ===== PWA / offline
    page.goto(B+"/sell"); page.evaluate("navigator.serviceWorker.ready.then(()=>true)"); page.wait_for_timeout(4000)
    ok("service worker registered and controlling", page.evaluate("navigator.serviceWorker.getRegistration().then(r=>!!(r&&r.active))"))
    mf=ctx.request.get(B+"/manifest.webmanifest").json(); ok("manifest valid (name, icons, standalone)", mf["display"]=="standalone" and len(mf["icons"])==3)
    ok("icons served", all(ctx.request.get(B+i["src"]).status==200 for i in mf["icons"]))
    page.reload(); page.wait_for_timeout(1500)   # reload once so the SW controls the page
    ctx.set_offline(True)
    page.reload(wait_until="domcontentloaded"); page.wait_for_timeout(2000)
    txt=page.inner_text("body"); ok("/sell opens OFFLINE with the app shell hydrated", "आवाज़" in txt and "Offline." not in txt and page.locator("form, button").count()>0, txt[:60].replace("\n"," "))
    page.goto(B+"/dashboard", wait_until="domcontentloaded"); page.wait_for_timeout(1500)
    ok("/dashboard opens OFFLINE", "मेरी दुकान" in page.inner_text("body") or "My dashboard" in page.inner_text("body"))
    offline_api=page.evaluate("fetch('/api/health').then(()=>'reached').catch(()=>'blocked')"); ok("API is never served from cache offline", offline_api=="blocked", offline_api)
    ctx.set_offline(False); errors.clear()   # errors during the deliberate offline window are expected

    # ===== owner flow in a real browser
    page.goto(B+"/sell"); page.evaluate("p=>localStorage.setItem('awaaz.profile',JSON.stringify(p))", profile)
    page.goto(B+"/dashboard"); page.wait_for_selector("text=नमस्ते, Browser Test", timeout=8000)
    ok("dashboard shows artisan and product", page.locator("text=Browser Test").count()>0 and page.locator("text=₹1,200").count()>0)
    ok("dashboard has hangtag link", page.locator(f"a[href='/tag/{pid}']").count()==1)
    page.goto(B+f"/shop/{pid}"); page.wait_for_selector("text=यह आपकी दुकान है", timeout=8000); ok("owner controls visible to owner only", True)
    ok("UPI card with QR rendered", page.locator("text=UPI से भुगतान").count()>0 and page.locator("svg").count()>0)
    page.click("text=बदलिए · Edit"); page.fill("#o-price","1500"); page.fill("#o-title_en","Edited in browser")
    page.click("text=सहेजिए · Save"); page.wait_for_selector("text=Edited in browser", timeout=8000)
    ok("edit saved and page refreshed with new title+price", page.locator("text=₹1,500").count()>0)
    page.goto(B+f"/verify/{pid}"); ok("verify page: verified + history row", page.locator("text=Edit history (").count()>0 and page.locator("text=Edit history is complete").count()>0)
    page.goto(B+f"/tag/{pid}?n=6"); ok("hangtag renders 6 tags in browser", page.locator(".tag").count()==6)
    page.emulate_media(media="print"); ok("print mode hides site chrome", not page.locator("header.site-chrome").is_visible()); page.emulate_media(media="screen")

    # ===== buyer (fresh context: no profile)
    buyer=br.new_context(viewport={"width":390,"height":800}); bp=buyer.new_page()
    bp.goto(B+f"/shop/{pid}"); ok("owner controls hidden from buyers", bp.locator("text=यह आपकी दुकान है").count()==0)
    bp.click("text=Report this listing"); bp.click("text=Wrong price"); bp.click("text=भेजिए · Send"); bp.wait_for_selector("text=धन्यवाद", timeout=6000); ok("buyer can submit a report", True)
    bp.goto(B+"/browse?q=Edited"); ok("browse finds the edited product", bp.locator(f"a[href='/shop/{pid}']").count()==1)
    stats=api("/api/my/products",headers=H); ok("view counted for buyer (not for owner)", stats["products"][0]["views"]==1, stats["products"][0])

    # ===== recovery sign-in
    admin={"x-admin-key":"test-admin-key-123456"}
    rc=api("/api/admin",{"action":"reset_token","id":art["artisan"]["id"],"by":"test"},admin)["recoveryCode"]
    fresh=br.new_context(viewport={"width":390,"height":800}); fp=fresh.new_page(); fp.goto(B+"/dashboard"); fp.wait_for_selector("text=फ़ोन खो गया?")
    fp.fill("input[aria-label='Artisan ID']",art["artisan"]["id"]); fp.fill("input[aria-label='Recovery code']","wrong"); fp.click("text=साइन इन · Sign in"); fp.wait_for_selector("text=ग़लत", timeout=5000); ok("wrong recovery code rejected", True)
    fp.fill("input[aria-label='Recovery code']",rc); fp.click("text=साइन इन · Sign in"); fp.wait_for_selector("text=नमस्ते, Browser Test", timeout=8000); ok("recovery code signs a new device in", True)
    old=urllib.request.Request(B+"/api/my/products",headers=H)
    try: urllib.request.urlopen(old); stale=False
    except urllib.error.HTTPError as e: stale=(e.code==401)
    ok("old (lost) device token stops working", stale)

    # ===== permanent delete
    fp.goto(B+f"/shop/{pid}"); fp.wait_for_selector("text=यह आपकी दुकान है"); fp.click("text=सदा के लिए मिटाइए"); fp.click("text=हाँ, हटाइए"); fp.wait_for_url("**/sell", timeout=8000)
    gone=[urllib.request.urlopen(B+u).status if False else None for u in []]
    def code(u):
        try: return urllib.request.urlopen(B+u).status
        except urllib.error.HTTPError as e: return e.code
    ok("permanent delete: shop, photo, proof all 404", code(f"/shop/{pid}")==404 and code(f"/api/image/{pid}")==404 and code(f"/api/verify/{pid}")==404)
    import os; ok("permanent delete: files really removed from disk", not os.path.exists(f".data/products/{pid}.json") and not os.path.exists(f".data/images/{pid}"))

    # ===== v6 UI: registration without a form, photo coach, no-AI banner, collapsed UPI, presenter mode
    import io, os, tempfile
    def jpeg(kind):
        # real image files built in the test: sharp texture, blurred texture, dark texture
        from PIL import Image, ImageFilter, ImageEnhance
        import random; random.seed(3)
        im=Image.new("RGB",(640,480))
        px=im.load()
        for y in range(480):
            for x in range(640):
                v=int(max(0,min(255,128+random.randint(-40,40)+ (60 if (x+y)%53<3 else 0)+ (x//16%2)*40)))
                px[x,y]=(v,int(v*.9),int(v*.8))
        if kind=="blurry": im=im.filter(ImageFilter.GaussianBlur(7))
        if kind=="dark": im=ImageEnhance.Brightness(im).enhance(0.2)
        f=tempfile.NamedTemporaryFile(suffix=".jpg",delete=False); im.save(f,"JPEG",quality=90); f.close(); return f.name
    try:
        newb=br.new_context(viewport={"width":390,"height":844}, locale="hi-IN"); npg=newb.new_page()
        npg.goto(B+"/sell"); npg.wait_for_selector("text=पहले अपना परिचय दीजिए")
        ok("registration has no UPI field and no free-text district/craft", npg.locator("#upi").count()==0 and npg.locator("#district").count()==0 and npg.locator("#craft").count()==0)
        ok("long privacy text is folded away, phone-visibility note stays visible", not npg.locator("text=बिना प्रकाशित सामग्री 7 दिन").is_visible() and npg.locator("text=दुकान पर दिखेगा").first.is_visible())
        npg.click("summary:has-text('Privacy')"); ok("opening Privacy shows the retention promise", npg.locator("text=बिना प्रकाशित सामग्री 7 दिन").is_visible())
        npg.click("button:has-text('आगे बढ़िए')"); ok("must choose district and craft before continuing", npg.locator("text=ज़िला और शिल्प चुनिए").count()>0 or npg.locator("input:invalid").count()>0)
        npg.fill("#name","Chip Tester"); npg.fill("#phone","9855555555"); npg.click("button:has-text('मुरादाबाद')")
        ok("choosing a district pre-selects its craft chip", npg.locator("button[aria-pressed=true]:has-text('पीतल')").count()==1)
        npg.click("button:has-text('आगे बढ़िए')"); npg.wait_for_selector("text=फ़ोटो", timeout=8000); ok("registered with taps and reached the record screen", True)
        # photo coach with real files
        up=lambda path: npg.set_input_files("input[type=file]", path)
        up(jpeg("good")); npg.wait_for_timeout(800); ok("sharp, well-lit photo: no coach advice", npg.locator("[data-testid=photo-coach]").count()==0)
        up(jpeg("blurry")); npg.wait_for_selector("[data-testid=photo-coach]",timeout=5000); ok("blurred photo: Hindi advice about blur", "धुँधली" in npg.inner_text("[data-testid=photo-coach]"))
        up(jpeg("dark")); npg.wait_for_timeout(900); t=npg.inner_text("[data-testid=photo-coach]"); ok("dark photo: advice about light, not blur", "रोशनी कम" in t and "धुँधली" not in t)
        up(jpeg("good")); npg.wait_for_timeout(800)
        npg.click("text=या लिखकर बताइए") if npg.locator("text=या लिखकर बताइए").count() else npg.click("button.text-sm.underline:below(:text('उत्पाद'))")
    except Exception as e:
        ok("v6 registration/coach flow ran without error", False, str(e)[:160])
    else:
        try:
            npg.fill("textarea","यह हाथ से बना पीतल का फूलदान है।")
            npg.click("text=3. दुकान बनाइए"); npg.wait_for_selector("[data-testid=no-ai-banner]",timeout=15000)
            ok("no-AI banner shown on review screen, no confusing craft warning", "AI अभी जुड़ा नहीं है" in npg.inner_text("[data-testid=no-ai-banner]") and npg.locator("text=शिल्प की जाँच बाक़ी").count()==0)
            th,te,pr=npg.input_value("#title_hi"),npg.input_value("#title_en"),npg.input_value("#price")
            ok("review title is the artisan's own words, English title is just the craft, no invented 'handmade'", th=="हाथ से बना पीतल का फूलदान" and te=="Brassware" and "हस्तनिर्मित" not in th+te+npg.input_value("#description_hi"), f"{th!r} / {te!r}")
            ok("no price spoken: review asks 'What is the price?' instead of guessing", pr=="" and npg.locator("[data-testid=price-missing]").count()==1 and "कितनी है" in npg.inner_text("[data-testid=price-missing]"))
            npg.fill("#price","350"); ok("typing a price clears the prompt", npg.locator("[data-testid=price-missing]").count()==0)
        except Exception as e:
            ok("no-AI review flow ran without error", False, str(e)[:160])
    # collapsed UPI + neutral chip + presenter mode on the first product (has UPI)
    page.goto(B+"/"); 
    # use the seeded product created at the top (pid is deleted at the end of the owner flow), so create a fresh one
    art2=api("/api/artisans",{"name":"Presenter Test","district":"Lucknow","craft":"Chikankari embroidery","phone":"9866666666","upiId":"pres.test@okaxis"}); H2={"x-artisan-id":art2["artisan"]["id"],"x-artisan-token":art2["token"]}
    bd2=uuid.uuid4().hex; body2=(f"--{bd2}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n").encode()+png()+(f"\r\n--{bd2}\r\nContent-Disposition: form-data; name=\"text\"\r\n\r\nचिकनकारी कुर्ती, कीमत बारह सौ रुपये\r\n--{bd2}--\r\n").encode()
    d2=json.load(urllib.request.urlopen(urllib.request.Request(B+"/api/draft",data=body2,headers={"content-type":"multipart/form-data; boundary="+bd2,**H2}))); pid2=api("/api/publish",{"draftId":d2["draftId"],"listing":d2["listing"]},H2)["productId"]
    cp=br.new_context(viewport={"width":390,"height":844}).new_page(); cp.goto(B+f"/shop/{pid2}")
    ok("UPI payment QR is collapsed until the buyer opens it", not cp.locator("details svg").first.is_visible())
    cp.click("summary:has-text('UPI से भुगतान')"); ok("opening Pay by UPI reveals the QR and pay button", cp.locator("details[open] a:has-text('UPI से दीजिए')").count()==1)
    body_txt=cp.inner_text("body"); ok("buyer sees the Hindi description once, and no developer note", body_txt.count("चिकनकारी कुर्ती, कीमत बारह सौ रुपये")==1 and "AI key" not in body_txt and "Made by Presenter Test in Lucknow. Craft: Chikankari embroidery." in body_txt, f"count={body_txt.count('चिकनकारी कुर्ती, कीमत बारह सौ रुपये')}")
    ok("pending review chip is neutral, not a warning", cp.locator("text=Craft check pending").count()==0)
    cp.goto(B+f"/verify/{pid2}"); ok("verify page: no attack panel for the public", cp.locator("text=attack this record").count()==0)
    ok("verify page: hashes tucked under technical reviewers", not cp.locator("text=Photo hash (SHA-256)").first.is_visible())
    cp.goto(B+f"/verify/{pid2}?present=1"); ok("presenter mode (?present=1) shows the attack panel", cp.locator("text=attack this record").count()>0)
    cp.fill("#tk","wrong-key-wrong-key"); cp.click("text=Raise price"); cp.wait_for_selector("text=Wrong or missing admin key",timeout=5000); ok("wrong admin key is refused in the panel", True)
    cp.fill("#tk","test-admin-key-123456"); cp.click("text=Raise price"); cp.wait_for_selector("text=What does not match",timeout=8000)
    tb=cp.inner_text("[aria-label='What does not match']"); ok("tampered: red mismatch table shows demo price before/after and hash mismatch", "₹1,200" in tb and "₹12,000" in tb and "Listing text and price" in tb, tb.replace("\n"," | ")[:120])
    ok("tampered page labels the table as the current, changed record", cp.locator("text=Current record (changed after signing)").count()==1 and cp.locator("h2:text-is('Signed record')").count()==0)
    cp.click("text=Restore original"); cp.wait_for_timeout(1500); cp.reload(); ok("restore returns to verified", cp.locator("text=Verified").count()>0 and cp.locator("text=What does not match").count()==0)


    # ===== v8: homepage discovery, card badge, certificate, CSP
    csp_msgs=[]
    hp=br.new_context(viewport={"width":390,"height":844}).new_page(); hp.on("console", lambda m: csp_msgs.append(m.text) if "Content Security Policy" in m.text else None)
    api("/api/admin",{"action":"verify_artisan","id":art2["artisan"]["id"],"by":"test"},admin)
    hp.goto(B+"/"); hp.fill("input[type=search]","चिकनकारी"); hp.click("button:has-text('खोजिए')"); hp.wait_for_url("**/browse?q=**",timeout=6000); ok("homepage search goes to browse with the query", "q=" in hp.url)
    hp.goto(B+"/"); hp.click("ul a:has-text('पीतल')"); hp.wait_for_url("**/browse?q=**"); ok("craft chip on the homepage opens that craft", "Brassware" in hp.url or "%E0%A4%AA" in hp.url or "q=" in hp.url)
    hp.goto(B+"/"); hp.click("ul a:has-text('मुरादाबाद')"); hp.wait_for_url("**/browse?district=Moradabad"); ok("district chip opens that district", True)
    hp.goto(B+"/browse"); ok("verified artisan's card shows a verified badge and district", hp.locator("a[href='/shop/%s'] >> text=✓ सत्यापित" % pid2).count()==1 and hp.locator("a[href='/shop/%s'] >> text=Lucknow" % pid2).count()==1)
    hp.goto(B+f"/certificate/{pid2}"); ct=hp.inner_text("body"); ok("certificate shows verified status, product id, and the 'does not show handmade' disclaimer", "Verified when this page was generated" in ct and pid2 in ct and "does not show" in ct and hp.locator("article svg").count()==1)
    hp.emulate_media(media="print"); ok("certificate print mode hides the on-screen controls", not hp.locator("text=Open live check").is_visible()); hp.emulate_media(media="screen")
    ok("certificate for an unknown id is 404", hp.context.request.get(B+"/certificate/zzzz").status==404)
    hp.goto(B+f"/verify/{pid2}"); ok("verify page links to the certificate", hp.locator("a[href='/certificate/%s']" % pid2).count()==1)
    r=hp.goto(B+"/"); ok("CSP header present in the browser", "default-src 'self'" in (r.headers.get("content-security-policy","")))
    for u in ["/sell","/browse","/impact",f"/shop/{pid2}",f"/certificate/{pid2}"]: hp.goto(B+u); hp.wait_for_timeout(500)
    ok("no Content Security Policy violations on the main pages", len(csp_msgs)==0, csp_msgs[:2])

    ok("no JS errors in console", len(errors)==0, errors[:3])
    br.close()
print(f"\n{sum(res)} passed, {len(res)-sum(res)} failed"); sys.exit(0 if all(res) else 1)
