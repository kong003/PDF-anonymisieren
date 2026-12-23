'use strict';
const $ = id => document.getElementById(id);
const main = $('main'), pagesEl = $('pages');
const assets = JSON.parse($('assets').textContent);
const workerURL = URL.createObjectURL(new Blob([$('w').textContent], {type: 'text/javascript'}));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// Schriften und CMaps liegen in der Datei selbst, damit nichts nachgeladen werden muss.
class Fonts { async fetch({filename}) { if (!assets.fonts[filename]) throw Error('Schrift fehlt: ' + filename); return unb64(assets.fonts[filename]); } }
class CMaps { async fetch({name}) { if (!assets.cmaps[name]) throw Error('CMap fehlt: ' + name); return {cMapData: unb64(assets.cmaps[name]), compressionType: pdfjsLib.CMapCompressionType.BINARY}; } }

let bytes, doc, port, fileName = '', pages = [], zoom = 1, tool = 'pen', busy = false, dirty = false;
let done = [], undone = [];       // Verlauf: {type:'add'|'del', items:[{pg, mark, at}]}
let generation = 0;

function status(t, err) { $('status').textContent = t; $('status').classList.toggle('err', !!err); }

async function loadPdf(data) {
  const w = new Worker(workerURL);
  const task = pdfjsLib.getDocument({
    data: data.slice(), worker: new pdfjsLib.PDFWorker({port: w}),
    isEvalSupported: false,       // Pflicht: schließt CVE-2024-4367 in pdf.js 3.x
    StandardFontDataFactory: Fonts, CMapReaderFactory: CMaps, useWorkerFetch: false,
    standardFontDataUrl: 'embedded/', cMapUrl: 'embedded/', cMapPacked: true, enableXfa: false, fontExtraProperties: true,   // liefert Zeichenbreiten für die Suche
  });
  task.onPassword = (cb, reason) => {
    const p = prompt(reason === 2 ? 'Falsches Passwort. Bitte erneut eingeben:' : 'Diese PDF ist geschützt. Passwort:');
    if (p === null) task.destroy(); else cb(p);
  };
  try { return {doc: await task.promise, close: () => { task.destroy(); w.terminate(); }}; }
  catch (e) { w.terminate(); throw e; }
}

async function openFile(f) {
  if (!f || busy) return;
  if (dirty && !confirm('Nicht gespeicherte Schwärzungen verwerfen?')) return;
  busy = true; refresh(); status('Öffne ' + f.name + ' …');
  try {
    const data = new Uint8Array(await f.arrayBuffer());
    const loaded = await loadPdf(data);
    const list = [];
    for (let i = 1; i <= loaded.doc.numPages; i++) {
      const p = await loaded.doc.getPage(i), v = p.getViewport({scale: 1});
      list.push({p, w: v.width, h: v.height, marks: []});
    }
    if (port) port.close();
    port = loaded; doc = loaded.doc; bytes = data; pages = list; fileName = f.name; $('name').value = f.name.replace(/\.pdf$/i, '') + '_geschwaerzt.pdf';
    done = []; undone = []; dirty = false;
    zoom = Math.min(1.5, Math.max(.4, (main.clientWidth - 40) / pages[0].w));
    $('drop').hidden = true; layout(true); renderList();
    status(`${f.name}: ${pages.length} ${pages.length === 1 ? 'Seite' : 'Seiten'}. Umschalt wechselt beim Zeichnen zwischen Einrasten und Freihand.`);
  } catch (e) { status('Die Datei konnte nicht geöffnet werden: ' + e.message, true); }
  busy = false; refresh();
}

/* ---------- Anzeige ---------- */
const seen = new IntersectionObserver(es => es.forEach(e => {
  const pg = pages[e.target.dataset.i];
  if (!pg || pg.el !== e.target) return;
  pg.visible = e.isIntersecting; e.isIntersecting ? show(pg) : hide(pg);
}), {root: main, rootMargin: '600px'});

let dpr = devicePixelRatio || 1;
function layout(fresh) {
  dpr = devicePixelRatio || 1;
  generation++;
  const rel = main.scrollHeight ? main.scrollTop / main.scrollHeight : 0;
  seen.disconnect(); pagesEl.textContent = '';
  pages.forEach((pg, i) => {
    hide(pg);
    pg.el = document.createElement('div'); pg.el.className = 'page'; pg.el.dataset.i = i;
    // auf ganze Gerätepixel runden, sonst skaliert der Browser das Bild unscharf nach
    pg.el.style.width = Math.round(pg.w * zoom * dpr) / dpr + 'px'; pg.el.style.height = Math.round(pg.h * zoom * dpr) / dpr + 'px';
    pagesEl.append(pg.el); seen.observe(pg.el);
  });
  pinned = null; main.scrollTop = fresh ? 0 : rel * main.scrollHeight;
  $('zoomOut').textContent = Math.round(zoom * 100) + ' %';
  if (fresh) $('pageNo').blur();
  showPageNo();
}
function hide(pg) {
  if (pg.task) pg.task.cancel();
  if (pg.el) pg.el.textContent = '';
  pg.task = pg.ink = null;
}
async function show(pg) {
  if (pg.ink) return;
  const g = generation, W = Math.round(pg.w * zoom * dpr), H = Math.round(pg.h * zoom * dpr);
  // Unter 2 Gerätepixeln pro CSS-Pixel doppelt so fein rendern: glättet Schrift auf normalen Monitoren sichtbar besser.
  const fine = Math.min(dpr < 2 ? 2 : 1, Math.sqrt(3.2e7 / (W * H))), inkFine = Math.min(1, fine);
  const base = document.createElement('canvas'), ink = document.createElement('canvas');
  base.width = Math.round(W * fine); base.height = Math.round(H * fine); ink.width = Math.round(W * inkFine); ink.height = Math.round(H * inkFine);
  ink.className = 'ink'; pg.ink = ink; pg.k = ink.width / pg.w; pg.el.append(base, ink);
  bindInk(pg, ink); draw(pg);
  const task = pg.task = pg.p.render({canvasContext: base.getContext('2d'), viewport: pg.p.getViewport({scale: base.width / pg.w})});
  try { await task.promise; }
  catch (e) { if (e.name !== 'RenderingCancelledException' && g === generation) status('Seite konnte nicht vollständig dargestellt werden: ' + e.message, true); }
}

// Freihand mit eckiger Spitze: Quadrat, lückenlos von Punkt zu Punkt gezogen.
function paintSquare(ctx, m) {
  const h = m.width / 2;
  for (let i = 1; i < m.pts.length; i++) {
    let a = m.pts[i - 1], b = m.pts[i]; if (b[0] < a[0]) [a, b] = [b, a];
    const s = b[1] >= a[1] ? h : -h;
    ctx.beginPath();
    [[a[0] - h, a[1] - s], [a[0] + h, a[1] - s], [b[0] + h, b[1] - s], [b[0] + h, b[1] + s], [b[0] - h, b[1] + s], [a[0] - h, a[1] + s]].forEach((p, k) => k ? ctx.lineTo(...p) : ctx.moveTo(...p));
    ctx.fill();
  }
}
function paint(ctx, m) {
  ctx.fillStyle = ctx.strokeStyle = '#000';
  if (m.type === 'rect') { ctx.fillRect(m.x, m.y, m.w, m.h); return; }
  if (!m.straight) { paintSquare(ctx, m); return; }
  ctx.lineWidth = m.width; ctx.lineCap = 'butt';
  ctx.beginPath(); m.pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
}
function draw(pg, extra) {
  if (!pg.ink) return;
  const c = pg.ink.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pg.ink.width, pg.ink.height); c.setTransform(pg.k, 0, 0, pg.k, 0, 0);
  pg.marks.forEach(m => paint(c, m)); if (extra) paint(c, extra);
}

/* ---------- Zeichnen ---------- */
// Rastet den Endpunkt auf den nächsten erlaubten Winkel ein (step in Grad, 180 = nur horizontal).
function snapPoint(a, b, step) {
  const dx = b[0] - a[0], dy = b[1] - a[1], s = step * Math.PI / 180;
  const t = Math.round(Math.atan2(dy, dx) / s) * s, ux = Math.cos(t), uy = Math.sin(t), len = Math.max(0, dx * ux + dy * uy);
  if (step === 180) return [b[0], a[1]];
  const horiz = Math.abs(uy) < 1e-9, vert = Math.abs(ux) < 1e-9;
  return [vert ? a[0] : a[0] + ux * len, horiz ? a[1] : a[1] + uy * len];
}
let lastSnap = 90;
function activeSnap(shift) { const s = +$('snap').value; if (s) lastSnap = s; return shift ? (s ? 0 : lastSnap) : s; }

function hit(m, p) {
  if (m.type === 'rect') return p[0] >= m.x && p[0] <= m.x + m.w && p[1] >= m.y && p[1] <= m.y + m.h;
  const r = m.width / 2 + 2;
  return m.pts.some((b, i) => { if (!i) return false; const a = m.pts[i - 1], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) <= r; });
}
function bindInk(pg, ink) {
  const pos = e => { const b = ink.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * pg.w, (e.clientY - b.top) / b.height * pg.h]; };
  let cur = null, start, end, trail;
  const update = shift => {
    if (cur.type === 'rect') { cur.x = Math.min(start[0], end[0]); cur.y = Math.min(start[1], end[1]); cur.w = Math.abs(end[0] - start[0]); cur.h = Math.abs(end[1] - start[1]); }
    else { const s = activeSnap(shift); cur.straight = !!s; cur.pts = s ? [start, snapPoint(start, end, s)] : trail.slice(); }
    draw(pg, cur);
  };
  const key = e => { if (cur && e.key === 'Shift') update(e.type === 'keydown'); };
  const stop = () => { cur = null; removeEventListener('keydown', key); removeEventListener('keyup', key); draw(pg); };
  ink.onpointerdown = e => {
    if (e.button || busy || e.pointerType === 'touch') return;
    e.preventDefault(); const p = pos(e);
    if (tool === 'erase') { const m = pg.marks.findLast(m => hit(m, p)); if (m) remove([[pg, m]]); return; }
    ink.setPointerCapture(e.pointerId); start = end = p; trail = [p];
    cur = tool === 'rect' ? {type: 'rect', x: p[0], y: p[1], w: 0, h: 0} : {type: 'pen', width: +$('width').value, pts: [p]};
    addEventListener('keydown', key); addEventListener('keyup', key);
  };
  ink.onpointermove = e => {
    if (!cur) return;
    end = pos(e); (e.getCoalescedEvents?.() || [e]).forEach(x => trail.push(pos(x))); update(e.shiftKey);
  };
  ink.onpointerup = e => {
    if (!cur) return; end = pos(e); trail.push(end); update(e.shiftKey);
    const m = cur; stop();
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) > 1 || m.pts?.length > 4) act({type: 'add', items: [{pg, mark: m}]});
  };
  ink.onpointercancel = stop;
}
function apply(a, reverse) {
  const add = (a.type === 'add') !== reverse, items = add && a.type === 'del' ? a.items.toReversed() : a.items;
  for (const it of items) {
    if (add) it.at === undefined ? it.pg.marks.push(it.mark) : it.pg.marks.splice(it.at, 0, it.mark);
    else { it.at = it.pg.marks.indexOf(it.mark); it.pg.marks.splice(it.at, 1); if (a.type === 'add') delete it.at; }
  }
  new Set(a.items.map(i => i.pg)).forEach(pg => draw(pg));
  dirty = pages.some(p => p.marks.length); refresh(); renderList();
}
function remove(pairs) { if (pairs.length) act({type: 'del', items: pairs.map(([pg, mark]) => ({pg, mark}))}); }
function act(a) { done.push(a); undone = []; apply(a, false); }
function undo() { if (busy) return; const a = done.pop(); if (a) { undone.push(a); apply(a, true); } }
function redo() { if (busy) return; const a = undone.pop(); if (a) { done.push(a); apply(a, false); } }

/* ---------- Seitenzahl ---------- */
let pinned = null;   // nach einem Sprung gilt die Zielseite, bis gescrollt wird (kurze Seiten am Ende erreichen den oberen Rand nicht)
function currentPage() {
  if (pinned && Math.abs(main.scrollTop - pinned.top) < 2) return pinned.n;
  pinned = null;
  const mid = main.scrollTop + main.clientHeight / 2;
  let n = 1; pages.forEach((p, i) => { if (p.el.offsetTop <= mid) n = i + 1; });
  return n;
}
function showPageNo() {
  if (!pages.length) return;
  const n = currentPage();
  if (document.activeElement !== $('pageNo')) $('pageNo').value = n;
  $('pageCount').textContent = 'von ' + pages.length;
  $('pageNo').disabled = false; $('prev').disabled = n <= 1; $('next').disabled = n >= pages.length;
}
function goPage(n) {
  if (!pages.length) return;
  n = Math.max(1, Math.min(pages.length, n)); main.scrollTop = pages[n - 1].el.offsetTop - 16;
  pinned = {n, top: main.scrollTop}; $('pageNo').value = n; showPageNo();
}

/* ---------- Seitenleiste ---------- */
function renderList() {
  const ul = $('list'), n = pages.reduce((s, p) => s + p.marks.length, 0);
  $('count').textContent = n ? `Markierungen (${n})` : 'Markierungen'; $('clear').disabled = busy || !n;
  ul.textContent = '';
  if (!n) { const p = document.createElement('p'); p.textContent = 'Noch nichts geschwärzt.'; ul.append(p); return; }
  pages.forEach((pg, i) => pg.marks.forEach(m => {
    const li = document.createElement('li'), go = document.createElement('button'), x = document.createElement('button');
    const name = m.label ? `„${m.label}“` : m.type === 'rect' ? 'Rechteck' : m.straight ? 'Gerader Strich' : 'Freihand';
    go.textContent = `S. ${i + 1}: ${name}`; go.title = name; x.textContent = '×'; x.setAttribute('aria-label', `${name} auf Seite ${i + 1} entfernen`);
    go.onclick = () => { const y = m.type === 'rect' ? m.y : m.pts[0][1]; main.scrollTop = pg.el.offsetTop + y * zoom - main.clientHeight / 2; };
    x.onclick = () => { if (!busy) remove([[pg, m]]); };
    li.append(go, x); ul.append(li);
  }));
}

/* ---------- Suche ---------- */
// Breite jedes Zeichens laut eingebetteter Schrift, sonst geschätzt. Nur das Verhältnis zählt.
const measure = document.createElement('canvas').getContext('2d');
function charWidths(str, font, family) {
  const known = new Map(), map = font?.toUnicode?._map;
  if (map && font.widths) for (const code in map) { const u = map[code], w = font.widths[code] ?? font.defaultWidth; if (typeof u === 'string' && w > 0) known.set(u.normalize('NFKC'), w); }
  measure.font = '1000px ' + (family || 'sans-serif');
  return Array.from({length: str.length}, (_, i) => known.get(str[i]) ?? measure.measureText(str[i]).width);
}
function searchRegex(q, whole, exact) {
  const body = q.trim().split(/\s+/).map(w => [...w].map(c => c.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&')).join('(?:[-\u00ad\u2010]\\n)?')).join('\\s+');
  return new RegExp(whole ? `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])` : body, exact ? 'gu' : 'giu');
}
async function findMarks(pg, re, label) {
  const tc = await pg.p.getTextContent(), chars = [];
  let text = '';
  tc.items.forEach((it, n) => { for (let i = 0; i < it.str.length; i++) { text += it.str[i]; chars.push([n, i]); } if (it.hasEOL) { text += '\n'; chars.push(null); } });
  const hits = [...text.matchAll(re)].filter(m => m[0]);
  if (!hits.length) return {hits: 0, marks: [], text: !!text.trim()};
  await pg.p.getOperatorList();               // lädt die Schriften mit ihren Zeichenbreiten
  const v = pg.p.getViewport({scale: 1}), marks = [];
  for (const h of hits) {
    const spans = new Map();
    for (let i = h.index; i < h.index + h[0].length; i++) if (chars[i]) { const [n, o] = chars[i], s = spans.get(n); s ? s[1] = o : spans.set(n, [o, o]); }
    let prev = null;
    for (const [n, [from, to]] of spans) {
      const it = tc.items[n]; if (!it.str.slice(from, to + 1).trim()) continue;
      const [a, b, c, d, e, f] = it.transform, lu = Math.hypot(a, b) || 1, lv = Math.hypot(c, d) || 1, size = lv;
      const style = tc.styles[it.fontName] || {};
      let font = null; try { if (pg.p.commonObjs.has(it.fontName)) font = pg.p.commonObjs.get(it.fontName); } catch {}
      let x0 = 0, x1 = it.width;
      if (!style.vertical) {
        const w = charWidths(it.str, font, style.fontFamily), all = w.reduce((s, x) => s + x, 0) || 1, at = k => w.slice(0, k).reduce((s, x) => s + x, 0) / all * it.width;
        x0 = at(from) - size * .06; x1 = at(to + 1) + size * .06;
      }
      const lo = style.vertical ? -it.height : -size * .27, hi = style.vertical ? 0 : size * .95;
      const P = (x, y) => v.convertToViewportPoint(e + a / lu * x + c / lv * y, f + b / lu * x + d / lv * y);
      const q = [P(x0, lo), P(x1, lo), P(x0, hi), P(x1, hi)], xs = q.map(p => p[0]), ys = q.map(p => p[1]);
      const r = {type: 'rect', label, x: Math.min(...xs), y: Math.min(...ys)}; r.w = Math.max(...xs) - r.x; r.h = Math.max(...ys) - r.y;
      if (prev && Math.abs(prev.y - r.y) < 1 && Math.abs(prev.h - r.h) < 1 && r.x - prev.x - prev.w < size && r.x >= prev.x) prev.w = r.x + r.w - prev.x;
      else marks.push(prev = r);
    }
  }
  return {hits: hits.length, marks, text: true};
}
async function searchAll() {
  const q = $('q').value.trim(); if (busy || !doc || !q) return;
  busy = true; refresh();
  const items = []; let hits = 0, scans = 0;
  try {
    const re = searchRegex(q, $('whole').checked, $('case').checked);
    for (let i = 0; i < pages.length; i++) {
      status(`Durchsuche Seite ${i + 1} von ${pages.length} …`);
      const pg = pages[i], r = await findMarks(pg, re, q); hits += r.hits; if (!r.text) scans++;
      r.marks.forEach(mark => { if (!pg.marks.some(o => o.type === 'rect' && o.x <= mark.x + .1 && o.y <= mark.y + .1 && o.x + o.w >= mark.x + mark.w - .1 && o.y + o.h >= mark.y + mark.h - .1)) items.push({pg, mark}); });
    }
    busy = false; if (items.length) act({type: 'add', items});
    const miss = scans ? ` Achtung: ${scans} ${scans === 1 ? 'Seite hat' : 'Seiten haben'} keinen lesbaren Text (z. B. Scan) und ${scans === 1 ? 'wurde' : 'wurden'} nicht durchsucht.` : '';
    status((hits ? `${hits} Treffer für „${q}“ geschwärzt. Bitte in der Liste prüfen.` : `Kein Treffer für „${q}“.`) + miss, !!scans);
  } catch (e) { status('Suche fehlgeschlagen: ' + e.message, true); }
  busy = false; refresh(); renderList();
}

/* ---------- Speichern ---------- */
async function rasterPage(pg, dpi) {
  const s = Math.min(dpi / 72, Math.sqrt(4e7 / (pg.w * pg.h)));
  const c = document.createElement('canvas'); c.width = Math.ceil(pg.w * s); c.height = Math.ceil(pg.h * s);
  const x = c.getContext('2d', {alpha: false}); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  await pg.p.render({canvasContext: x, viewport: pg.p.getViewport({scale: s})}).promise;
  x.setTransform(s, 0, 0, s, 0, 0); pg.marks.forEach(m => paint(x, m));   // schwarz VOR dem Komprimieren
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .92)); c.width = c.height = 0;
  if (!blob) throw Error('Seite ist zu groß für den Browser.');
  return new Uint8Array(await blob.arrayBuffer());
}
// Entfernt Verweise, über die pdf-lib sonst andere (geschwärzte) Originalseiten mitkopieren würde.
function isolate(page) {
  const {PDFName: N, PDFDict, PDFArray} = PDFLib, node = page.node, ctx = node.context;
  ['B', 'AA', 'Metadata', 'PieceInfo', 'StructParents', 'Thumb'].forEach(k => node.delete(N.of(k)));
  const an = node.lookup(N.of('Annots'));
  if (!(an instanceof PDFArray)) return;
  for (let i = 0; i < an.size(); i++) {
    const d = an.lookup(i); if (!(d instanceof PDFDict)) continue;
    ['P', 'Parent', 'Popup', 'IRT', 'Dest', 'AA', 'StructParent', 'Kids'].forEach(k => d.delete(N.of(k)));
    const a = d.lookup(N.of('A')); 
    if (a instanceof PDFDict && a.lookup(N.of('S')) === N.of('URI')) a.delete(N.of('Next')); else d.delete(N.of('A'));
  }
}
async function build(dpi, keep) {
  const {PDFDocument} = PDFLib, out = await PDFDocument.create(); let src = null, note = '';
  if (keep) {
    try { src = await PDFDocument.load(bytes, {updateMetadata: false}); src.getPages().forEach(isolate); }
    catch { src = null; note = ' Das Original ist geschützt oder ungewöhnlich aufgebaut, daher wurden alle Seiten zu Bildern.'; }
  }
  const raster = [];
  for (let i = 0; i < pages.length; i++) {
    status(`Speichere Seite ${i + 1} von ${pages.length} …`);
    const pg = pages[i];
    if (src && !pg.marks.length) { out.addPage((await out.copyPages(src, [i]))[0]); continue; }
    const img = await out.embedJpg(await rasterPage(pg, dpi));
    out.addPage([pg.w, pg.h]).drawImage(img, {x: 0, y: 0, width: pg.w, height: pg.h}); raster.push(i + 1);
  }
  out.setProducer('PDF anonymisieren'); out.setCreator('PDF anonymisieren');
  const res = await out.save();
  status('Prüfe das Ergebnis …');
  const chk = await loadPdf(res);
  try {
    if (chk.doc.numPages !== pages.length) throw Error('Prüfung fehlgeschlagen: Seitenzahl stimmt nicht.');
    for (const n of raster) if ((await (await chk.doc.getPage(n)).getTextContent()).items.length) throw Error('Prüfung fehlgeschlagen: Seite ' + n + ' enthält noch Text.');
  } finally { chk.close(); }
  return {res, note, raster: raster.length};
}
const canPick = 'showSaveFilePicker' in window;    // Chrome, Edge. Sonst bleibt der normale Download.
function cleanName(n) {
  n = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.pdf$/i, '').replace(/[. ]+$/, '').trim();
  return (n || 'geschwaerzt') + '.pdf';
}
async function save(as) {
  if (busy || !doc) return;
  const name = cleanName($('name').value);
  let handle = null;
  busy = true; refresh();
  try {
    if (as && canPick) {   // muss vor dem Erzeugen kommen, der Browser verlangt einen frischen Klick
      handle = await showSaveFilePicker({suggestedName: name, types: [{description: 'PDF-Datei', accept: {'application/pdf': ['.pdf']}}]});
    }
    const {res, note, raster} = await build(+$('dpi').value, $('keep').checked);
    if (handle) { const w = await handle.createWritable(); await w.write(res); await w.close(); }
    else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([res], {type: 'application/pdf'}));
      a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    dirty = false;
    status(`Gespeichert als ${handle ? handle.name : name}. ${raster} ${raster === 1 ? 'Seite ist' : 'Seiten sind'} jetzt Bild ohne Textebene (geprüft).${note}`);
  } catch (e) {
    if (e.name === 'AbortError' && !handle) status('Speichern abgebrochen.');
    else {
      status('Nicht gespeichert: ' + e.message, true);
      try { if (handle && !(await handle.getFile()).size) await handle.remove?.(); } catch {}   // leere Datei des Dialogs aufräumen
    }
  }
  busy = false; refresh();
}
function openSave() {
  if ($('save').disabled || $('dlg').open) return;
  $('dlg').returnValue = ''; $('dlg').showModal(); $('name').select();
}

/* ---------- Bedienung ---------- */
function refresh() {
  $('save').disabled = busy || !pages.some(p => p.marks.length); $('undo').disabled = busy || !done.length; $('redo').disabled = busy || !undone.length;
  $('open').disabled = $('open2').disabled = $('zin').disabled = $('zout').disabled = busy;
  $('go').disabled = busy || !doc; $('clear').disabled = busy || !pages.some(p => p.marks.length);
}
function setTool(t) { tool = t; document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t)); main.classList.toggle('erase', t === 'erase'); }
function setZoom(z) { if (busy || !doc) return; zoom = Math.max(.3, Math.min(4, z)); layout(); }
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
$('open').onclick = $('open2').onclick = () => $('file').click();
$('file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
$('width').oninput = e => $('widthOut').textContent = e.target.value + ' pt';
$('snap').onchange = e => { activeSnap(false); e.target.blur(); };
$('undo').onclick = undo; $('redo').onclick = redo; $('zin').onclick = () => setZoom(zoom * 1.25); $('zout').onclick = () => setZoom(zoom / 1.25);
$('find').onsubmit = e => { e.preventDefault(); searchAll(); };
$('clear').onclick = () => remove(pages.flatMap(pg => pg.marks.map(m => [pg, m])));
$('side').onclick = () => { const h = $('aside').hidden = !$('aside').hidden; $('side').setAttribute('aria-pressed', !h); };
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
document.addEventListener('fullscreenchange', () => $('full').setAttribute('aria-pressed', !!document.fullscreenElement));
main.addEventListener('scroll', showPageNo, {passive: true});
$('prev').onclick = () => goPage(currentPage() - 1); $('next').onclick = () => goPage(currentPage() + 1);
$('pageNo').onfocus = e => e.target.select(); $('pageNo').onblur = showPageNo;
$('pageNo').onkeydown = e => {
  if (e.key === 'Enter') { const n = parseInt(e.target.value, 10); if (n || n === 0) goPage(n); e.target.blur(); }
  if (e.key === 'Escape') e.target.blur();
};
$('save').onclick = openSave;
$('cancel').onclick = () => $('dlg').close('');
$('name').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('as').click(); } };
$('dlg').onclose = () => { const v = $('dlg').returnValue; if (v === 'as' || v === 'download') save(v === 'as'); };
if (!canPick) { $('dl').hidden = true; $('as').textContent = 'Speichern'; }   // ohne Dialog-API gäbe es zweimal denselben Weg
main.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, {passive: false});
addEventListener('resize', () => { if (doc && !busy && devicePixelRatio !== dpr) layout(); });   // Browserzoom oder anderer Monitor
addEventListener('dragover', e => { e.preventDefault(); main.classList.add('over'); });
addEventListener('dragleave', () => main.classList.remove('over'));
addEventListener('drop', e => { e.preventDefault(); main.classList.remove('over'); openFile(e.dataTransfer.files[0]); });
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
addEventListener('keydown', e => {
  if ($('dlg').open || e.target.tagName === 'SELECT') return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); openSave(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'f') { e.preventDefault(); if ($('aside').hidden) $('side').click(); $('q').select(); return; }
  if (e.target.type === 'text') return;
  if (e.ctrlKey || e.metaKey) { if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (k === 'y') { e.preventDefault(); redo(); } return; }
  if (k === 'b') setTool('pen'); if (k === 'r') setTool('rect'); if (k === 'e') setTool('erase');
});
renderList();
