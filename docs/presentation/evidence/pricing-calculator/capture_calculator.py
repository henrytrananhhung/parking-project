"""Build the cost estimates in the public Google Cloud Pricing Calculator.

Run with the Playwright install of the demo recorder (git-ignored venv):
  docs/presentation/demo/.work/venv/Scripts/python.exe -I capture_calculator.py <out-dir> [A B C]

No sign-in, no billing account. Only resource sizes are entered. For each estimate
it saves the share link, screenshots, the calculator CSV and the line-item costs in
calculator-results.json, then reopens every link in a clean browser to check the total.
"""
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = "https://cloud.google.com/products/calculator?hl=en"
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
OUT.mkdir(parents=True, exist_ok=True)

# Identical assumptions in every estimate: Singapore, 730 h, list prices, no CUD, no HA,
# 10 GiB SSD, backup size 0, Redis Basic 1 GiB, Cloud Run request-based billing,
# 0 requests (idle minimum instances only), min 3 = one line at min 2 + one at min 1.
ESTIMATES = {
    "A": {"title": "A original", "sql": (2, 7.5), "run": ("2 vCPU", "2 GiB")},
    "B": {"title": "B current (adopted)", "sql": (1, 3.75), "run": ("2 vCPU", "2 GiB")},
    "C": {"title": "C Cloud Run 1 GiB pricing reference (not a candidate)", "sql": (1, 3.75), "run": ("2 vCPU", "1 GiB")},
}
RUN_LINES = [2, 1]  # min instances per Cloud Run line: 2 + 1 = 3


def log(*a):
    print(*a, flush=True)


def settle(pg, ms=2500):
    pg.wait_for_timeout(ms)


def total(pg):
    t = pg.locator("body").inner_text()
    k = t.find("ESTIMATED COST")
    m = re.search(r"\$([\d,]+\.\d\d)", t[k:k + 80])
    return float(m.group(1).replace(",", "")) if m else None


def pick(pg, label, rx):
    pg.locator("[role=combobox]:visible", has_text=label).first.click()
    settle(pg, 900)
    pg.locator("[role=option]:visible").filter(has_text=re.compile(rx)).first.click()
    settle(pg, 1500)


def set_number(pg, label_rx, value):
    """Fill the visible number input whose aria-labelledby text matches label_rx."""
    for inp in pg.locator("input[type=number]:visible").all():
        ids = (inp.get_attribute("aria-labelledby") or "").split()
        text = " ".join(pg.locator(f"[id='{i}']").first.inner_text() for i in ids
                        if pg.locator(f"[id='{i}']").count())
        if re.search(label_rx, text, re.I):
            inp.fill(str(value))
            inp.press("Tab")
            settle(pg, 1500)
            return
    raise RuntimeError(f"no number input for {label_rx}")


def add_service(pg, name):
    pg.locator("button:visible", has_text="Add to estimate").first.click()
    settle(pg)
    pg.locator("[role=dialog] input:visible[placeholder='Search by product name']").last.fill(name)
    settle(pg)
    pg.locator("[role=dialog] h2:visible", has_text=name).first.click()
    settle(pg, 6000)


def cloud_sql(pg, vcpu, mem):
    add_service(pg, "Cloud SQL")
    pick(pg, "Service type", r"^\s*PostgreSQL")
    pick(pg, "Region", r"Singapore \(asia-southeast1\)")
    pg.get_by_role("switch", name="Advanced settings").click()
    settle(pg)
    pick(pg, "SQL instance type", r"Custom machine type")
    set_number(pg, r"Number of instances", 1)
    set_number(pg, r"Total instance usage", 730)
    set_number(pg, r"Number of vCPUs", vcpu)
    set_number(pg, r"Amount of memory", mem)
    set_number(pg, r"Storage \(Provisioned", 10)
    set_number(pg, r"Backup size", 0)


def redis(pg):
    add_service(pg, "Memorystore")
    pick(pg, "Service type", r"^\s*Memorystore for Redis\s*$")
    pick(pg, "Region", r"Singapore \(asia-southeast1\)")
    pick(pg, "Service tier", r"^\s*Basic")
    set_number(pg, r"Storage amount", 1)
    set_number(pg, r"Average hours per month", 730)


def cloud_run(pg, cpu, mem, min_inst):
    add_service(pg, "Cloud Run")
    pick(pg, "Use case", r"^\s*Custom")
    pick(pg, "Region", r"asia-southeast1 \(Singapore\)")
    sw = pg.get_by_role("switch", name="Advanced options")
    if sw.get_attribute("aria-checked") != "true":
        sw.click()
        settle(pg)
    pick(pg, "Number of requests per month", r"^\s*0\s*$")
    pick(pg, "Number of resources", r"^\s*1\s*$")
    pick(pg, "CPU amount per instance", rf"^\s*{re.escape(cpu)}\s*$")
    pick(pg, "Memory amount per instance", rf"^\s*{re.escape(mem)}\s*$")
    pick(pg, "Minimum number of instances", rf"^\s*{min_inst}\s*$")
    pick(pg, "Network internet data transfer", r"^\s*0 Bytes")
    pick(pg, "Committed use discounts", r"^\s*None")
    # Billing: the default is request-based ("Charged only when processing requests").
    # Record the checked radio of each visible radio group for the evidence file.
    return pg.locator("[role=radio]:visible, input[type=radio]:visible").evaluate_all(
        "els => els.map(e => [e.getAttribute('aria-label') || (e.closest('label')||e.parentElement).innerText.slice(0,80),"
        " e.checked === true || e.getAttribute('aria-checked') === 'true'])")


def page_text(pg):
    return re.sub(r"\n\s*\n+", "\n", pg.locator("body").inner_text())


def share_link(pg, key):
    pg.locator("button:visible", has_text="Share").first.click()
    settle(pg, 5000)
    pg.screenshot(path=str(OUT / f"estimate-{key}-share-dialog.png"))
    vals = pg.locator("input:visible, textarea:visible").evaluate_all("els => els.map(e => e.value)")
    hrefs = pg.locator("a:visible").evaluate_all("els => els.map(e => e.href)")
    links = [v for v in vals + hrefs if v and "calculator" in v and ("estimate" in v or "dl=" in v)]
    dialog = page_text(pg)
    pg.keyboard.press("Escape")
    settle(pg, 1500)
    return list(dict.fromkeys(links)), dialog[:1500]


def capture(b, key, spec):
    ctx = b.new_context(viewport={"width": 1440, "height": 1100}, accept_downloads=True, locale="en-US")
    pg = ctx.new_page()
    pg.goto(URL, wait_until="networkidle", timeout=90000)
    running = {}
    cloud_sql(pg, *spec["sql"])
    running["Cloud SQL"] = total(pg)
    redis(pg)
    running["+ Redis"] = total(pg)
    radios = {}
    for n in RUN_LINES:
        radios[n] = cloud_run(pg, *spec["run"], n)
        running[f"+ Cloud Run min {n}"] = total(pg)
    settle(pg, 4000)
    t = page_text(pg)
    r = {"key": key, "title": spec["title"], "inputs": spec, "running_totals": running,
         "total": total(pg), "cost_panel": t[t.find("Cost details"):t.find("ESTIMATED COST") + 60],
         "deep_link": pg.url, "cloud_run_radios": radios}
    pg.screenshot(path=str(OUT / f"estimate-{key}-editor.png"))
    links, r["share_dialog"] = share_link(pg, key)
    r["share_link"] = next((l for l in links if "estimate-preview" in l), None)
    ctx.close()
    return r


def reopen(b, key, link):
    """Open the share link in a clean context (no cookies, no sign-in); save breakdown + CSV."""
    ctx = b.new_context(viewport={"width": 1440, "height": 1100}, locale="en-US", accept_downloads=True)
    pg = ctx.new_page()
    pg.goto(link, wait_until="networkidle", timeout=90000)
    settle(pg, 7000)
    t = page_text(pg)
    shot = f"estimate-{key}-breakdown.png"
    main = pg.locator("text=Total estimated cost").last
    pg.screenshot(path=str(OUT / shot), full_page=True,
                  clip={"x": 0, "y": 0, "width": 1440, "height": main.bounding_box()["y"] + 160})
    res = {"final_url": pg.url, "signin_redirect": "accounts.google.com" in pg.url,
           "screenshot": shot, "text": t[t.find("Cost Estimate Summary"):t.find("This annual cost")]}
    m = re.search(r"Total estimated cost\s*\n\$([\d,]+\.\d\d)", t)
    res["total"] = float(m.group(1).replace(",", "")) if m else None
    try:
        with pg.expect_download(timeout=30000) as dl:
            pg.get_by_text("Download .csv").first.click()
        dl.value.save_as(str(OUT / f"estimate-{key}.csv"))
        res["csv"] = f"estimate-{key}.csv"
    except Exception as e:  # noqa: BLE001
        res["csv_error"] = str(e)[:300]
    ctx.close()
    return res


def main():
    keys = sys.argv[2:] or list(ESTIMATES)
    out_json = OUT / "calculator-results.json"
    results = json.loads(out_json.read_text(encoding="utf-8")) if out_json.exists() else {"estimates": {}}
    results["captured_utc"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True)
        for key in keys:
            log("building", key)
            r = capture(b, key, ESTIMATES[key])
            log(key, r["running_totals"], "total", r["total"], "share", r["share_link"])
            r["reopen"] = reopen(b, key, r["share_link"] or r["deep_link"])
            log("reopen", key, r["reopen"]["final_url"][:110], "signin:", r["reopen"]["signin_redirect"],
                "total:", r["reopen"]["total"], "csv:", r["reopen"].get("csv", r["reopen"].get("csv_error")))
            results["estimates"][key] = r
            out_json.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        b.close()
    log("wrote", out_json)


if __name__ == "__main__":
    main()
