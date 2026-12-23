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
c = canvas.Canvas(str(O/'find.pdf'), pagesize=(595, 842)); c.setFont('Times-Roman', 14)
c.drawString(72, 742, 'WWWWiiii Max Mustermann, geb. Mustermannsen'); c.drawString(72, 700, 'Herr Max Muster-'); c.drawString(72, 684, 'mann wohnt hier')
c.saveState(); c.translate(400, 300); c.rotate(90); c.drawString(0, 0, 'quer Mustermann quer'); c.restoreState(); c.showPage()
c.rect(100, 100, 200, 200, fill=1); c.showPage(); c.save()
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
    # Freihand ist eckig: Ecken der Spitze am Anfang und Ende sind schwarz, knapp außerhalb nicht
    assert pg.evaluate('''()=>{const m=pages[0].marks.at(-1),c=pages[0].ink.getContext('2d'),k=pages[0].k,a=m.pts[0],b=m.pts.at(-1),h=m.width/2;
      const A=(x,y)=>c.getImageData(Math.round(x*k),Math.round(y*k),1,1).data[3];
      return [A(a[0]-h+1,a[1]-h+1),A(a[0]-h+1,a[1]+h-1),A(b[0]+h-1,b[1]+h-1),A(b[0]+h-1,b[1]-h+1),A(a[0]-h-2,a[1])]}''') == [255, 255, 255, 255, 0]
    pg.screenshot(path=str(O/'pen.png'))
    # Eigener Cursor mit festen Farben: Bild lädt trotz CSP und hat die erwartete Größe
    assert pg.evaluate('''async()=>{const u=getComputedStyle(pages[0].ink).cursor.match(/url\\("(.*)"\\) 12 12/)[1],i=new Image();i.src=u;await i.decode();
      const c=document.createElement('canvas');c.width=c.height=25;const x=c.getContext('2d');x.drawImage(i,0,0);const p=(a,b)=>[...x.getImageData(a,b,1,1).data];
      return [i.width,p(12,5),p(11,5)[3],p(5,5)[3]]}''') == [25, [0, 0, 0, 255], 0, 0]
    # Seitenzahl: Anzeige, Direktsprung, Grenzen, Scrollen, verkleinerte Ansicht
    no = lambda: (pg.wait_for_timeout(100), pg.input_value('#pageNo'))[1]
    top = pg.evaluate('main.scrollTop'); assert pg.inner_text('#pageCount') == 'von 3'
    pg.fill('#pageNo', '3'); pg.press('#pageNo', 'Enter'); assert no() == '3' and pg.is_disabled('#next')
    b3 = pg.evaluate('pages[2].el.getBoundingClientRect().top-main.getBoundingClientRect().top'); assert abs(b3 - 16) < 2, b3
    pg.click('#prev'); assert no() == '2'
    pg.fill('#pageNo', '99'); pg.press('#pageNo', 'Enter'); assert no() == '3'
    pg.fill('#pageNo', 'abc'); pg.press('#pageNo', 'Enter'); assert no() == '3'
    pg.evaluate('main.scrollTop=0'); assert no() == '1' and pg.is_disabled('#prev')
    pg.evaluate('setZoom(.3)')
    for n in '123': pg.fill('#pageNo', n); pg.press('#pageNo', 'Enter'); assert no() == n
    pg.evaluate('setZoom(1.5)'); pg.evaluate('t=>main.scrollTop=t', top); pg.wait_for_timeout(600); pg.screenshot(path=str(O/'page.png'))
    # Bloßes Bewegen der Maus zeichnet nichts (keine Vorschau am Zeiger)
    ink = 'pages[0].ink.toDataURL()'; before = pg.evaluate(ink); pg.mouse.move(700, 450); pg.mouse.move(720, 460); assert pg.evaluate(ink) == before
    pg.click('[data-tool=rect]'); drag(0, (400, 350), (450, 400)); assert last()['type'] == 'rect'
    n = lambda: pg.evaluate('pages[0].marks.length'); assert n() == 6
    pg.click('[data-tool=erase]'); drag(0, (420, 370), (420, 370)); assert n() == 5
    pg.keyboard.press('Control+z'); assert n() == 6
    for _ in range(5): pg.keyboard.press('Control+z')
    assert n() == 1; pg.keyboard.press('Control+y'); assert n() == 2; pg.keyboard.press('Control+z')
    pg.evaluate('main.scrollTop=0'); pg.wait_for_timeout(600); pg.screenshot(path=str(O/'ui.png'))
    def save(name, keep):
        pg.click('#save'); pg.set_checked('#keep', keep)
        with pg.expect_download() as d: pg.click('#dl')
        d.value.save_as(O/name); ready('!busy'); return O/name
    assert pg.evaluate('canPick && isSecureContext')      # echter Dialog steht auch unter file:// bereit
    pg.evaluate('''()=>{window.saved=null;window.asked=null;window.showSaveFilePicker=async o=>{
      if(!navigator.userActivation.isActive)throw Error('kein Klick'); asked=o.suggestedName; if(window.deny)throw new DOMException('x','AbortError');
      return {name:'Ziel.pdf',createWritable:async()=>({write:async d=>{saved=d},close:async()=>{}})}}}''')
    pg.keyboard.press('Control+s'); pg.fill('#name', 'Akte: 1/2'); pg.screenshot(path=str(O/'dlg.png')); pg.press('#name', 'Enter'); pg.wait_for_timeout(200); ready('!busy')
    assert pg.evaluate('asked') == 'Akte_ 1_2.pdf' and 'Ziel.pdf' in pg.inner_text('#status'), pg.inner_text('#status')
    (O/'as.pdf').write_bytes(bytes(pg.evaluate('Array.from(saved)'))); assert text(O/'as.pdf').strip() == '' and len(PdfReader(O/'as.pdf').pages) == 3
    pg.evaluate('()=>{saved=null;deny=true;dirty=true}'); pg.click('#save'); pg.click('#as'); pg.wait_for_timeout(200); ready('!busy')
    assert pg.evaluate('saved===null&&dirty') and 'abgebrochen' in pg.inner_text('#status')
    pg.click('#save'); pg.click('#cancel'); assert not pg.evaluate('busy')
    p = save('all.pdf', False); assert PdfReader(p).pages[0].images[0].image.width == round(595*300/72 + .5); assert text(p).strip() == '' and len(PdfReader(p).pages) == 3; assert b'METAGEHEIM' not in raw(p)
    p = save('keep.pdf', True); t = text(p); assert 'GEHEIMNAME' not in t and 'Seite zwei' in t and 'GEHEIM3' in t, t
    r = raw(p); assert b'GEHEIMNAME' not in r and b'Sichtbarer' not in r and b'METAGEHEIM' not in r
    assert b'Seite zwei' in r   # Gegenprobe: raw() sieht Inhalte wirklich
    pg.click('[data-tool=rect]'); drag(2, (485, 60), (515, 240)); p = save('rot.pdf', False)
    assert [round(float(v)) for v in PdfReader(p).pages[2].mediabox[2:]] == [595, 842]
    subprocess.run(['pdftoppm', '-r', '60', '-png', str(p), str(O/'rot')], check=True)
    pg.on('dialog', lambda d: d.accept('abc') if d.type == 'prompt' else d.accept())
    pg.set_input_files('#file', str(O/'enc.pdf')); ready("fileName==='enc.pdf'&&!busy"); drag(0, (120, 95), (225, 95))
    p = save('enc_out.pdf', True); assert text(p).strip() == ''; assert 'geschützt' in pg.inner_text('#status')
    pg.set_input_files('#file', str(O/'find.pdf')); ready("fileName==='find.pdf'&&!busy")
    def find(q): pg.fill('#q', q); pg.press('#q', 'Enter'); ready('!busy'); return pg.evaluate('pages[0].marks.length'), pg.inner_text('#status')
    pg.check('#whole'); k, st = find('mustermann'); assert k == 4 and '3 Treffer' in st and '1 Seite hat keinen' in st, (k, st)
    from reportlab.pdfbase.pdfmetrics import stringWidth as sw
    m = pg.evaluate('pages[0].marks[0]'); x = 72 + sw('WWWWiiii Max ', 'Times-Roman', 14); assert abs(m['x'] - x) < 1.5 and abs(m['w'] - sw('Mustermann', 'Times-Roman', 14)) < 3, (m, x)
    assert find('mustermann')[0] == 4          # keine doppelten Balken
    pg.uncheck('#whole'); assert find('mustermann')[0] == 5; assert 'Kein Treffer' in find('a.b*(')[1]
    pg.evaluate('main.scrollTop=0'); pg.wait_for_timeout(500); pg.screenshot(path=str(O/'find.png'))
    assert pg.locator('#list li').count() == 5; pg.locator('#list li button').nth(1).click(); assert pg.locator('#list li').count() == 4
    pg.click('#clear'); assert pg.locator('#list li').count() == 0; pg.click('#undo'); pg.click('#undo'); assert pg.locator('#list li').count() == 5
    order = pg.evaluate('pages[0].marks.map(m=>m.x)'); pg.click('#clear'); pg.click('#undo'); assert order == pg.evaluate('pages[0].marks.map(m=>m.x)')
    p = save('find_out.pdf', True); assert b'ustermann' not in raw(p)
    pg.set_input_files('#file', str(R/'README.md')); pg.wait_for_selector('#status.err')
    print('Meldungen:', errs); assert not net, net; b.close()
print('OK')
