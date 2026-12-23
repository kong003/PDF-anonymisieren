// Baut aus src/ und den npm-Bibliotheken die eine, eigenständige index.html.
const fs = require('fs'), path = require('path');
const m = p => path.join(__dirname, 'node_modules', p), read = p => fs.readFileSync(p, 'utf8');
const pack = (dir, ext) => Object.fromEntries(fs.readdirSync(m(dir)).filter(f => !f.startsWith('LICENSE')).map(f => [ext ? f.replace(ext, '') : f, fs.readFileSync(path.join(m(dir), f)).toString('base64')]));
const js = s => s.replace(/\/\/# sourceMappingURL=.*/g, '').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const parts = {
  VERSION: JSON.parse(read('package.json')).version,
  WORKER: js(read(m('pdfjs-dist/legacy/build/pdf.worker.min.js'))), PDFJS: js(read(m('pdfjs-dist/legacy/build/pdf.min.js'))),
  PDFLIB: js(read(m('pdf-lib/dist/pdf-lib.min.js'))), APP: js(read('src/app.js')),
  ASSETS: JSON.stringify({fonts: pack('pdfjs-dist/standard_fonts'), cmaps: pack('pdfjs-dist/cmaps', '.bcmap')}),
};
const html = read('src/index.html').replace(/__(VERSION|WORKER|PDFJS|PDFLIB|APP|ASSETS)__/g, (_, k) => parts[k]);
fs.writeFileSync('index.html', html); console.log('index.html', (html.length / 1e6).toFixed(1) + ' MB');
