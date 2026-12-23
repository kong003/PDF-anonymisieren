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
let done = [], undone = [];       // Verlauf: {type:'add'|'del', page, mark}
let generation = 0;

function status(t, err) { $('status').textContent = t; $('status').classList.toggle('err', !!err); }

async function loadPdf(data) {
  const w = new Worker(workerURL);
  const task = pdfjsLib.getDocument({
    data: data.slice(), worker: new pdfjsLib.PDFWorker({port: w}),
    isEvalSupported: false,       // Pflicht: schließt CVE-2024-4367 in pdf.js 3.x
    StandardFontDataFactory: Fonts, CMapReaderFactory: CMaps, useWorkerFetch: false,
    standardFontDataUrl: 'embedded/', cMapUrl: 'embedded/', cMapPacked: true, enableXfa: false,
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
    port = loaded; doc = loaded.doc; bytes = data; pages = list; fileName = f.name;
    done = []; undone = []; dirty = false;
    zoom = Math.min(1.5, Math.max(.4, (main.clientWidth - 40) / pages[0].w));
    $('drop').hidden = true; layout(true);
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

function layout(fresh) {
  generation++;
  const rel = main.scrollHeight ? main.scrollTop / main.scrollHeight : 0;
  seen.disconnect(); pagesEl.textContent = '';
  pages.forEach((pg, i) => {
    hide(pg);
    pg.el = document.createElement('div'); pg.el.className = 'page'; pg.el.dataset.i = i;
    pg.el.style.width = pg.w * zoom + 'px'; pg.el.style.height = pg.h * zoom + 'px';
    pagesEl.append(pg.el); seen.observe(pg.el);
  });
  main.scrollTop = fresh ? 0 : rel * main.scrollHeight;
  $('zoomOut').textContent = Math.round(zoom * 100) + ' %';
}
function hide(pg) {
  if (pg.task) pg.task.cancel();
  if (pg.el) pg.el.textContent = '';
  pg.task = pg.ink = null;
}
async function show(pg) {
  if (pg.ink) return;
  const r = Math.min(devicePixelRatio || 1, 2), g = generation;
  const base = document.createElement('canvas'), ink = document.createElement('canvas');
  base.width = ink.width = Math.round(pg.w * zoom * r); base.height = ink.height = Math.round(pg.h * zoom * r);
  ink.className = 'ink'; pg.ink = ink; pg.k = zoom * r; pg.el.append(base, ink);
  bindInk(pg, ink); draw(pg);
  const task = pg.task = pg.p.render({canvasContext: base.getContext('2d'), viewport: pg.p.getViewport({scale: pg.k})});
  try { await task.promise; }
  catch (e) { if (e.name !== 'RenderingCancelledException' && g === generation) status('Seite konnte nicht vollständig dargestellt werden: ' + e.message, true); }
}

function paint(ctx, m) {
  ctx.fillStyle = ctx.strokeStyle = '#000';
  if (m.type === 'rect') { ctx.fillRect(m.x, m.y, m.w, m.h); return; }
  ctx.lineWidth = m.width; ctx.lineJoin = 'round'; ctx.lineCap = m.straight ? 'butt' : 'round';
  ctx.beginPath(); m.pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
}
function draw(pg, extra, cursor) {
  if (!pg.ink) return;
  const c = pg.ink.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pg.ink.width, pg.ink.height); c.setTransform(pg.k, 0, 0, pg.k, 0, 0);
  pg.marks.forEach(m => paint(c, m)); if (extra) paint(c, extra);
  if (cursor && tool === 'pen') {   // Vorschau der Strichhöhe am Zeiger
    const w = +$('width').value; c.lineWidth = 1 / zoom; c.strokeStyle = '#d00';
    c.beginPath(); c.arc(cursor[0], cursor[1], w / 2, 0, 7); c.stroke();
  }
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
    if (tool === 'erase') { const m = pg.marks.findLast(m => hit(m, p)); if (m) act({type: 'del', pg, mark: m, at: pg.marks.indexOf(m)}); return; }
    ink.setPointerCapture(e.pointerId); start = end = p; trail = [p];
    cur = tool === 'rect' ? {type: 'rect', x: p[0], y: p[1], w: 0, h: 0} : {type: 'pen', width: +$('width').value, pts: [p]};
    addEventListener('keydown', key); addEventListener('keyup', key);
  };
  ink.onpointermove = e => {
    if (!cur) { draw(pg, null, pos(e)); return; }
    end = pos(e); (e.getCoalescedEvents?.() || [e]).forEach(x => trail.push(pos(x))); update(e.shiftKey);
  };
  ink.onpointerup = e => {
    if (!cur) return; end = pos(e); trail.push(end); update(e.shiftKey);
    const m = cur; stop();
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) > 1 || m.pts?.length > 4) act({type: 'add', pg, mark: m});
  };
  ink.onpointercancel = stop; ink.onpointerleave = () => { if (!cur) draw(pg); };
}
function apply(a, reverse) {
  if ((a.type === 'add') !== reverse) a.at === undefined ? a.pg.marks.push(a.mark) : a.pg.marks.splice(a.at, 0, a.mark);
  else a.pg.marks.splice(a.pg.marks.indexOf(a.mark), 1);
  draw(a.pg); dirty = pages.some(p => p.marks.length); refresh();
}
function act(a) { done.push(a); undone = []; apply(a, false); }
function undo() { if (busy) return; const a = done.pop(); if (a) { undone.push(a); apply(a, true); } }
function redo() { if (busy) return; const a = undone.pop(); if (a) { done.push(a); apply(a, false); } }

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
async function save() {
  if (busy || !doc) return;
  busy = true; refresh();
  try {
    const {res, note, raster} = await build(+$('dpi').value, $('keep').checked);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([res], {type: 'application/pdf'}));
    a.download = fileName.replace(/\.pdf$/i, '') + '_geschwaerzt.pdf'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    dirty = false;
    status(`Gespeichert als ${a.download}. ${raster} ${raster === 1 ? 'Seite ist' : 'Seiten sind'} jetzt Bild ohne Textebene (geprüft).${note}`);
  } catch (e) { status('Nicht gespeichert: ' + e.message, true); }
  busy = false; refresh();
}

/* ---------- Bedienung ---------- */
function refresh() {
  $('save').disabled = busy || !pages.some(p => p.marks.length); $('undo').disabled = busy || !done.length; $('redo').disabled = busy || !undone.length;
  $('open').disabled = $('open2').disabled = $('zin').disabled = $('zout').disabled = busy;
}
function setTool(t) { tool = t; document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t)); main.classList.toggle('erase', t === 'erase'); }
function setZoom(z) { if (busy || !doc) return; zoom = Math.max(.3, Math.min(4, z)); layout(); }
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
$('open').onclick = $('open2').onclick = () => $('file').click();
$('file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
$('width').oninput = e => $('widthOut').textContent = e.target.value + ' pt';
$('snap').onchange = e => { activeSnap(false); e.target.blur(); };
$('undo').onclick = undo; $('redo').onclick = redo; $('zin').onclick = () => setZoom(zoom * 1.25); $('zout').onclick = () => setZoom(zoom / 1.25);
$('save').onclick = () => { $('dlg').returnValue = ''; $('dlg').showModal(); };
$('dlg').onclose = () => { if ($('dlg').returnValue === 'ok') save(); };
main.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, {passive: false});
addEventListener('dragover', e => { e.preventDefault(); main.classList.add('over'); });
addEventListener('dragleave', () => main.classList.remove('over'));
addEventListener('drop', e => { e.preventDefault(); main.classList.remove('over'); openFile(e.dataTransfer.files[0]); });
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
addEventListener('keydown', e => {
  if ($('dlg').open || e.target.tagName === 'SELECT') return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) { if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (k === 'y') { e.preventDefault(); redo(); } return; }
  if (k === 'b') setTool('pen'); if (k === 'r') setTool('rect'); if (k === 'e') setTool('erase');
});
