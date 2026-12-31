# Accessibility audit with axe-core in real Chromium at phone size (WCAG 2.1 A/AA rules).
# Needs: npm install (axe-core is a dev dependency), pip install playwright && playwright install chromium,
# and a PRODUCTION server on :3112 with demo data:
#   npx next build && ADMIN_KEY=test-admin-key-123456 npx next start -p 3112 &  BASE=http://localhost:3112 node scripts/seed.mjs
#   python3 scripts/a11y_audit.py
# It reports violations per page. Automated checks find roughly a third of real problems: a screen-reader and keyboard pass by a
# person is still needed. Exit code 1 if any violation of impact serious/critical remains.
import json, re, sys, urllib.request
from playwright.sync_api import sync_playwright
B = "http://localhost:3112"
AXE = open("node_modules/axe-core/axe.min.js", encoding="utf8").read()
home = urllib.request.urlopen(B + "/").read().decode()
ids = re.findall(r"/shop/([a-f0-9]+)", home)
if not ids: sys.exit("no products: run scripts/seed.mjs first")
pid = ids[0]
profile = None
def api(path, data=None, headers=None):
    req = urllib.request.Request(B + path, data=json.dumps(data).encode() if data is not None else None, headers={"content-type": "application/json", **(headers or {})})
    return json.load(urllib.request.urlopen(req))
art = api("/api/artisans", {"name": "A11y Tester", "district": "Lucknow", "craft": "Chikankari embroidery", "phone": "9877777777"})
profile = {"id": art["artisan"]["id"], "token": art["token"], "name": "A11y Tester", "district": "Lucknow", "craft": "Chikankari embroidery", "phone": "9877777777"}

PAGES = [("home", "/"), ("browse", "/browse"), ("browse-filtered", "/browse?q=%E0%A4%95&verified=1"), ("sell-register", "/sell"), ("sell-record", "/sell#signed-in"),
         ("shop", f"/shop/{pid}"), ("verify", f"/verify/{pid}"), ("hangtag", f"/tag/{pid}"), ("dashboard", "/dashboard"), ("impact", "/impact"), ("certificate", f"/certificate/{pid}")]
total = {"serious": 0, "critical": 0, "moderate": 0, "minor": 0}
with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={"width": 390, "height": 844}, locale="hi-IN")
    pg = ctx.new_page()
    pg.goto(B + "/sell"); pg.evaluate("p => localStorage.setItem('awaaz.profile', JSON.stringify(p))", profile)
    for name, url in PAGES:
        r = pg.goto(B + url); pg.wait_for_timeout(900)
        if r and r.status == 404: print(f"-- {name}: page not found, skipped"); continue
        pg.evaluate(AXE)
        res = pg.evaluate("axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']}})")
        v = res["violations"]
        print(f"== {name}: {len(v)} violation type(s)")
        for x in v:
            total[x["impact"]] = total.get(x["impact"], 0) + 1
            first = x["nodes"][0]
            print(f"   [{x['impact']}] {x['id']} ({len(x['nodes'])} element(s)): {x['help']}")
            print(f"        e.g. {first['target'][0][:90]}  | {first['html'][:110]}")
            if x["id"] == "color-contrast":
                d = first["any"][0]["data"] if first.get("any") else {}
                print(f"        contrast {d.get('contrastRatio')} (needs {d.get('expectedContrastRatio')}), fg {d.get('fgColor')} on {d.get('bgColor')}")
    # Tampered state (red banners and mismatch table), if the demo switch and admin key are available.
    import os
    key = os.environ.get("ADMIN_KEY")
    if key:
        req = urllib.request.Request(B + f"/api/demo/tamper/{pid}", data=json.dumps({"mode": "photo"}).encode(), headers={"content-type": "application/json", "x-admin-key": key})
        try:
            urllib.request.urlopen(req)
            for name, url in [("verify-tampered", f"/verify/{pid}"), ("certificate-tampered", f"/certificate/{pid}")]:
                pg.goto(B + url); pg.wait_for_timeout(900); pg.evaluate(AXE)
                v = pg.evaluate("axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa']}})")["violations"]
                print(f"== {name}: {len(v)} violation type(s)")
                for x in v:
                    total[x["impact"]] = total.get(x["impact"], 0) + 1
                    print(f"   [{x['impact']}] {x['id']}: {x['help']}  e.g. {x['nodes'][0]['html'][:100]}")
        finally:
            urllib.request.urlopen(urllib.request.Request(B + f"/api/demo/tamper/{pid}", data=json.dumps({"mode": "restore"}).encode(), headers={"content-type": "application/json", "x-admin-key": key}))
    br.close()
print("\nTotals by impact:", total)
sys.exit(1 if total["serious"] or total["critical"] else 0)
