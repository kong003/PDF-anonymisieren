"""End-to-End-Test: python3 test/test.py  (braucht playwright, reportlab, pypdf, pillow, pdftotext, pdftoppm)"""
import os, re, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter
R = Path(__file__).resolve().parent.parent; O = R/'test/out'; O.mkdir(exist_ok=True)
c = canvas.Canvas(str(O/'in.pdf'), pagesize=(595, 842)); c.setTitle('METAGEHEIM')
c.setFont('Helvetica', 14); c.drawString(72, 742, 'Klaeger: GEHEIMNAME wohnhaft in Hannover'); c.drawString(72, 700, 'Sichtbarer Text bleibt'); c.bookmarkPage('p1'); c.showPage()
c.setFont('Helvetica', 14); c.drawString(72, 742, 'Seite zwei oeffentlich'); c.linkRect('', 'p1', (72, 730, 200, 760)); c.showPage()
c.setPageRotation(90); c.setFont('Helvetica', 14); c.drawString(72, 500, 'GEDREHT GEHEIM3'); c.showPage(); c.save()
w = PdfWriter(clone_from=str(O/'in.pdf')); w.encrypt('abc'); w.write(str(O/'enc.pdf'))
def text(p): return subprocess.run(['pdftotext', str(p), '-'], capture_output=True, text=True).stdout
def raw(p):
    """Alle Objekte der Datei entpackt, auch solche, auf die keine sichtbare Seite verweist."""
    r = PdfReader(p); d = Path(p).read_bytes()
    for n in range(1, int(r.trailer['/Size'])):
        o = r.get_object(n)
        d += str(o).encode() + (o.get_data() if hasattr(o, 'get_data') else b'')
    return d
with sync_playwright() as pw:
    b = pw.chromium.launch(); ctx = b.new_context(accept_downloads=True, viewport={'width': 1300, 'height': 900}); pg = ctx.new_page()
    errs, net = [], []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
    pg.on('request', lambda r: net.append(r.url) if r.url.startswith('http') else None)
    pg.goto((R/'index.html').as_uri()); pg.set_input_files('#file', str(O/'in.pdf')); pg.wait_for_selector('.ink'); pg.wait_for_timeout(800)
    def ready(expr):   # wait_for_function nutzt eval und wird von der CSP blockiert
        for _ in range(150):
            if pg.evaluate(expr): return
            pg.wait_for_timeout(100)
        raise TimeoutError(expr)
    def drag(i, a, z, shift=False, up=True):
        pg.evaluate('i=>pages[i].el.scrollIntoView()', i); pg.wait_for_timeout(400)
        q = pg.locator('.ink').nth(0).evaluate('(e,i)=>{const r=pages[i].ink.getBoundingClientRect();return [r.x,r.y,zoom]}', i)
        P = lambda p: (q[0]+p[0]*q[2], q[1]+p[1]*q[2])
        if shift: pg.keyboard.down('Shift')
        pg.mouse.move(*P(a)); pg.mouse.down(); pg.mouse.move(*P(((a[0]+z[0])/2, (a[1]+z[1])/2+3))); pg.mouse.move(*P(z)); pg.mouse.up()
        if shift: pg.keyboard.up('Shift')
    last = lambda i=0: pg.evaluate('i=>pages[i].marks.at(-1)', i)
    drag(0, (120, 95), (225, 103)); m = last(); assert m['straight'] and m['pts'][0][1] == m['pts'][1][1], m
    drag(0, (300, 300), (307, 400)); m = last(); assert m['pts'][0][0] == m['pts'][1][0], m
    pg.select_option('#snap', '180'); drag(0, (300, 300), (350, 400)); m = last(); assert m['pts'][0][1] == m['pts'][1][1], m
    pg.select_option('#snap', '45'); drag(0, (300, 300), (390, 400)); m = last(); (x, y), (X, Y) = m['pts']; assert abs((X-x)-(Y-y)) < 1e-6, m
    pg.select_option('#snap', '90'); drag(0, (300, 420), (390, 440), True); assert not last()['straight'] and len(last()['pts']) > 2
    pg.click('[data-tool=rect]'); drag(0, (400, 350), (450, 400)); assert last()['type'] == 'rect'
    n = lambda: pg.evaluate('pages[0].marks.length'); assert n() == 6
    pg.click('[data-tool=erase]'); drag(0, (420, 370), (420, 370)); assert n() == 5
    pg.keyboard.press('Control+z'); assert n() == 6
    for _ in range(5): pg.keyboard.press('Control+z')
    assert n() == 1; pg.keyboard.press('Control+y'); assert n() == 2; pg.keyboard.press('Control+z')
    pg.evaluate('main.scrollTop=0'); pg.wait_for_timeout(600); pg.screenshot(path=str(O/'ui.png'))
    def save(name, keep):
        pg.click('#save'); pg.set_checked('#keep', keep)
        with pg.expect_download() as d: pg.click('#dlg button[value=ok]')
        d.value.save_as(O/name); ready('!busy'); return O/name
    p = save('all.pdf', False); assert text(p).strip() == '' and len(PdfReader(p).pages) == 3; assert b'METAGEHEIM' not in raw(p)
    p = save('keep.pdf', True); t = text(p); assert 'GEHEIMNAME' not in t and 'Seite zwei' in t and 'GEHEIM3' in t, t
    r = raw(p); assert b'GEHEIMNAME' not in r and b'Sichtbarer' not in r and b'METAGEHEIM' not in r
    assert b'Seite zwei' in r   # Gegenprobe: raw() sieht Inhalte wirklich
    pg.click('[data-tool=rect]'); drag(2, (485, 60), (515, 240)); p = save('rot.pdf', False)
    assert [round(float(v)) for v in PdfReader(p).pages[2].mediabox[2:]] == [595, 842]
    subprocess.run(['pdftoppm', '-r', '60', '-png', str(p), str(O/'rot')], check=True)
    pg.on('dialog', lambda d: d.accept('abc') if d.type == 'prompt' else d.accept())
    pg.set_input_files('#file', str(O/'enc.pdf')); ready("fileName==='enc.pdf'&&!busy"); drag(0, (120, 95), (225, 95))
    p = save('enc_out.pdf', True); assert text(p).strip() == ''; assert 'geschützt' in pg.inner_text('#status')
    pg.set_input_files('#file', str(R/'README.md')); pg.wait_for_selector('#status.err')
    print('Meldungen:', errs); assert not net, net; b.close()
print('OK')
