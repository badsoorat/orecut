{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r2 = x => Math.round(x * 100) / 100;
const r4 = x => Math.round(x * 1e4) / 1e4;
const MIN = 0.5;                       // smallest crop: half the frame, still 1920x1080 from 4K
const LST = 'orecut-thumbs-v1', LSR = 'orecut-projects-v1', LSP = 'orecut-p-', LSLAST = 'orecut-last';   // this Mac's copy (the page's storage)
const SAVE_NAME = 'orecut.json', BACKUP_NAME = 'orecut-before-';           // the save file inside each folder, and its backups
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const isMac = /Mac/.test(navigator.platform || navigator.userAgent);
const ic = (n, f) => '<svg class="ic' + (f ? ' f' : '') + '"><use href="#i-' + n + '"/></svg>';

const M = [], byName = new Map(), byKey = new Map(), idx = new Map();   // the open project's clips
const files = new Map(), urls = new Map();                             // picked files of the open project
let E = {clips: {}, order: []};
const appMode = !!(window.orecutApp && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.orecut);   // inside the OreCut app
let P = null, projects = [];
let cur = null, sel = null, inMark = null, filter = 'all', cropEdit = false, cropBefore = null, stopAt = null, story = null, pendingSeek = null;
const v = $('v'), tl = $('tl'), list = $('list'), strip = $('strip');
function setClips(arr) {                 // [{name, dur, rec, size}] sorted by recording time, then name
  const seen = new Set();
  const out = arr.filter(f => f && f.name && !seen.has(f.name) && seen.add(f.name))
    .sort((a, b) => String(a.rec || '').localeCompare(String(b.rec || '')) || a.name.localeCompare(b.name, undefined, {numeric: true}));
  M.length = 0; byName.clear(); byKey.clear(); idx.clear();
  for (const f of out) {
    const c = {name: f.name, dur: +f.dur || 0, rec: f.rec || null, size: +f.size || 0, key: f.name.replace(/\.[^.]+$/, '')};
    if (byKey.has(c.key)) continue;
    M.push(c); byName.set(c.name, c); byKey.set(c.key, c); idx.set(c.key, M.length - 1);
  }
}
const fileList = () => M.map(c => [c.name, r2(c.dur || 0), c.rec, c.size || 0]);

/* ---------- formatting ---------- */
const fmt = t => { t = Math.max(0, t || 0); const m = Math.floor(t / 60); return m + ':' + (t - m * 60).toFixed(1).padStart(4, '0'); };
const fmtLen = t => { t = t || 0; if (t < 60) return t.toFixed(1) + ' s'; const m = Math.floor(t / 60), s = Math.round(t - m * 60); return m + ':' + String(s).padStart(2, '0'); };
const fmtWhen = iso => iso ? new Date(iso).toLocaleString(undefined, {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}) : '';
const fmtAgo = iso => {                  // "Opened today" / "yesterday" / a weekday / a date
  if (!iso) return '';
  const d = new Date(iso), days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5);
  return 'Opened ' + (days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? d.toLocaleDateString(undefined, {weekday: 'long'}) : d.toLocaleDateString(undefined, {day: 'numeric', month: 'short'}));
};
const fmtH = t => { const h = Math.floor(t / 3600), m = Math.round((t - h * 3600) / 60); return h ? h + ' h ' + m + ' min' : m + ' min'; };
const tz = {};
const when = c => c.rec ? new Date(c.rec).toLocaleTimeString(undefined, {...tz, hour: 'numeric', minute: '2-digit'}) : '';
const day = c => c.rec ? new Date(c.rec).toLocaleString(undefined, {...tz, weekday: 'short'}) : '';
const grp = c => c.rec ? day(c) + ' · ' + new Date(c.rec).toLocaleString(undefined, {...tz, hour: 'numeric'}) : 'Other';
const label = c => c.key.replace(/^IMG_/, 'Clip ');

/* ---------- data helpers ---------- */
const partsOf = key => (E.clips[key] && E.clips[key].parts) || [];
const ensure = key => E.clips[key] || (E.clips[key] = {parts: [], skip: false});
const keyOf = id => id.slice(0, id.lastIndexOf(':'));
const findPart = id => id ? partsOf(keyOf(id)).find(p => p.id === id) : null;
const status = c => { const e = E.clips[c.key]; return e && e.parts.length ? 'marked' : e && e.skip ? 'skip' : 'todo'; };
const sortKey = id => { const p = findPart(id); return (idx.get(keyOf(id)) ?? 1e6) * 1e5 + (p ? p.a : 0); };
const dur = () => (isFinite(v.duration) && v.duration > 0 && v.dataset.k === cur) ? v.duration : ((byKey.get(cur) || {}).dur || 1);
function insertChrono(id) { const k = sortKey(id); const i = E.order.findIndex(o => sortKey(o) > k); i < 0 ? E.order.push(id) : E.order.splice(i, 0, id); }
function normalize() {
  const all = []; for (const c of Object.values(E.clips)) for (const p of c.parts) all.push(p.id);
  const have = new Set(all);
  E.order = E.order.filter((id, i, a) => have.has(id) && a.indexOf(id) === i);
  const inOrder = new Set(E.order);
  for (const id of all) if (!inOrder.has(id)) insertChrono(id);
}

/* ---------- undo ---------- */
const undoS = [], redoS = [];
function checkpoint() { labelSession = null; undoS.push(JSON.stringify(E)); if (undoS.length > 300) undoS.shift(); redoS.length = 0; updUndo(); }
function updUndo() { $('undoB').disabled = !undoS.length; $('redoB').disabled = !redoS.length; sendState(); }
function restore(json) {
  const old = E; E = JSON.parse(json);
  const keys = new Set([...Object.keys(old.clips), ...Object.keys(E.clips)]);
  for (const k of keys) if (JSON.stringify(old.clips[k] || null) !== JSON.stringify(E.clips[k] || null)) dirty.add('clips/' + k);
  dirty.add('story/main'); mirror(true); schedule();
  if (!findPart(sel)) sel = null; cropEdit = false; inMark = null; renderAll();
  const k = changedKey(old, E); if (k && k !== cur && byKey.has(k)) open(k, 0);   // show where the change happened
}
function changedKey(a, b) { for (const k of new Set([...Object.keys(a.clips), ...Object.keys(b.clips)])) if (JSON.stringify(a.clips[k] || null) !== JSON.stringify(b.clips[k] || null)) return k; return null; }
function undo() { if (!undoS.length) { toast('Nothing to undo'); return; } redoS.push(JSON.stringify(E)); restore(undoS.pop()); toast('Undone'); }
function redo() { if (!redoS.length) return; undoS.push(JSON.stringify(E)); restore(redoS.pop()); toast('Redone'); }
$('undoB').addEventListener('click', undo);
$('redoB').addEventListener('click', redo);

/* ---------- toast ---------- */
let toastTimer = null, toastSticky = false, toastAt = 0, toastAct = null;
const hideToast = () => { $('toast').classList.remove('show'); toastSticky = false; };
function toast(text, kind, act) {       // kind: undefined = info, true = undoable, 'err' = problem
  $('toastT').textContent = text; $('toastB').hidden = kind !== true; toastAct = act || null;
  $('toast').classList.add('show'); clearTimeout(toastTimer);
  toastSticky = !!kind; toastAt = performance.now();
  if (!kind) toastTimer = setTimeout(hideToast, 2200);
}
addEventListener('pointerdown', e => { if (toastSticky && !e.target.closest('#toast') && performance.now() - toastAt > 400) hideToast(); }, true);
addEventListener('keydown', e => { if (toastSticky && performance.now() - toastAt > 400 && !['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) hideToast(); }, true);
$('toastB').addEventListener('click', () => { const a = toastAct; hideToast(); a ? a() : undo(); });
const say = t => { $('sr').textContent = ''; setTimeout(() => { $('sr').textContent = t; }, 30); };

/* ---------- projects: the list, this Mac's copy, and the save file inside each folder ---------- */
// In the OreCut app (appMode) the app picks folders, reads the clips straight from disk and writes orecut.json into
// each folder. Opened in a plain browser, the page still works from a picked folder and keeps the work in the browser.
const nowISO = () => new Date().toISOString();
const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const stamp = (secs) => { const d = new Date(), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + (secs ? p(d.getSeconds()) : ''); };
const errCode = e => String((e && (e.code || e.message)) || e || 'error').split(':')[0].slice(0, 24);
const keyOfName = n => n.replace(/\.[^.]+$/, '');
const blank = () => ({clips: {}, order: [], savedAt: null});
const mac = appMode ? window.webkit.messageHandlers.orecut : null;
const call = (cmd, args) => mac ? mac.postMessage(Object.assign({cmd}, args || {})) : Promise.reject(new Error('no-app'));
let listTimer = null, listSaving = Promise.resolve();
function loadRegistry(text) { try { const r = JSON.parse(text != null ? text : localStorage.getItem(LSR)); if (Array.isArray(r)) projects = r.filter(p => p && p.id && p.name); } catch (e) {} }
function saveRegistry() {
  try { localStorage.setItem(LSR, JSON.stringify(projects)); } catch (e) {}
  if (appMode) { clearTimeout(listTimer); listTimer = setTimeout(saveListNow, 500); }
}
function saveListNow() { clearTimeout(listTimer); listSaving = call('list.save', {text: JSON.stringify(projects)}).catch(() => {}); return listSaving; }
function cleanClips(src) {
  const out = {};
  for (const [k, c] of Object.entries(src || {})) {
    if (!c || typeof c !== 'object') continue;
    out[k] = {parts: Array.isArray(c.parts) ? c.parts.filter(p => p && p.id && isFinite(p.a) && isFinite(p.b)).map(p => ({id: String(p.id), a: +p.a, b: +p.b, crop: p.crop ? {x: +p.crop.x, y: +p.crop.y, s: +p.crop.s} : null, label: String(p.label || '').slice(0, 80)})) : [], skip: !!c.skip};
  }
  return out;
}
const fromDoc = d => ({clips: cleanClips(d.clips), order: (Array.isArray(d.order) ? d.order : []).filter(x => typeof x === 'string'), savedAt: d.savedAt || null});
const parseDoc = text => { try { const d = typeof text === 'string' ? JSON.parse(text) : null; return d && d.clips && typeof d.clips === 'object' && Array.isArray(d.order) ? d : null; } catch (e) { return null; } };
const hasWork = e => !!e && (e.order.length > 0 || Object.values(e.clips).some(c => c.parts.length || c.skip));
function readLocal(id) { try { const s = JSON.parse(localStorage.getItem(LSP + id)); if (s && s.clips && Array.isArray(s.order)) return fromDoc(s); } catch (e) {} return null; }
function writeLocal(id, e) { try { localStorage.setItem(LSP + id, JSON.stringify({clips: e.clips, order: e.order, savedAt: e.savedAt || null})); } catch (x) {} }
function summarize(p, e) {                // the numbers on the project card
  const fl = p.files || [], keys = new Set(fl.map(f => keyOfName(f[0])));
  let done = 0; for (const k of keys) { const c = e.clips[k]; if (c && (c.parts.length || c.skip)) done++; }
  p.total = keys.size; p.done = done; p.parts = e.order.filter(id => { const c = e.clips[keyOf(id)]; return c && c.parts.some(x => x.id === id); }).length;
  p.len = fl.reduce((s, f) => s + (+f[1] || 0), 0); p.savedAt = e.savedAt || p.savedAt || null;
  p.cover = [];
  const id0 = e.order[0], c0 = id0 && e.clips[keyOf(id0)], part0 = c0 && c0.parts.find(x => x.id === id0);
  if (part0) p.cover.push(tk(keyOf(id0), part0.a, false, p.id));
  if (fl[0]) p.cover.push(tk(keyOfName(fl[0][0]), defT({dur: +fl[0][1] || 0}), false, p.id));
}
function editList() {
  return {project: P ? P.name : '', folder: (P && P.path) || null,
    story: E.order.map((id, i) => { const p = findPart(id), c = byKey.get(keyOf(id)); return p && c ? {n: i + 1, file: c.name, start: p.a, end: p.b, crop: p.crop, label: p.label || ''} : null; }).filter(Boolean),
    notUsable: M.filter(c => status(c) === 'skip').map(c => c.name)};
}
function saveDoc() {
  return {app: 'OreCut', format: 1, id: P.id, name: P.name, savedAt: E.savedAt || nowISO(),
    about: 'Saved by OreCut. clips: the kept parts of each clip (a and b are seconds; crop is a fraction of the frame). order: the story order. editList: the same as a cut list.',
    files: fileList(), clips: E.clips, order: E.order, editList: editList()};
}

/* ---------- saving ---------- */
let saveTimer = null, fileState = 'idle', fileErr = '', fileBusy = false, fileDirty = false, saveAct = null, unsaved = false, editN = 0;
const dirty = new Set();
const canWrite = () => appMode && P && P.path && fileState !== 'missing';
function setSave(t, warn, act) {
  saveAct = act ? act[1] : null;
  $('save').innerHTML = (warn || act ? '' : ic('check')) + '<span class="lbl">' + esc(t) + '</span>' + (act ? '<button type="button" class="btn">' + esc(act[0]) + '</button>' : '');
  $('save').title = t; $('save').classList.toggle('warn', !!warn);
}
$('save').addEventListener('click', e => { if (e.target.closest('button') && saveAct) saveAct(); });
function showSave() {
  if (!P) return;
  if (!appMode) return setSave('Saved in this browser');
  if (fileState === 'saving') return setSave('Saving…');
  if (fileState === 'err') return setSave('Not saved in the folder (' + fileErr + ')', true, ['Try again', () => { fileDirty = false; saveFile(); }]);
  if (fileState === 'missing') return setSave('Folder not found. Saved on this Mac.', true, ['Find folder…', findFolder]);
  if (!P.path) return setSave('Saved on this Mac', false, ['Find folder…', findFolder]);
  if (noVids() && !unsaved && !hasWork(E)) { saveAct = null; $('save').innerHTML = ''; $('save').title = ''; $('save').classList.remove('warn'); return; }   // nothing to save yet
  setSave(unsaved ? 'Saving…' : 'Saved in the folder');
}
function mirror() {                       // every change: this Mac's copy now, the folder's after a pause
  if (!P) return;
  E.savedAt = nowISO(); writeLocal(P.id, E); unsaved = true; editN++;
  P.files = fileList(); summarize(P, E); saveRegistry();
}
function touch(key) { mirror(); schedule(); }
function schedule() { clearTimeout(saveTimer); if (canWrite()) setSave('Saving…'); saveTimer = setTimeout(flush, 700); }
function flush() {
  clearTimeout(saveTimer); dirty.clear();
  if (canWrite() && unsaved) saveFile(); else showSave();
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
async function saveFile() {
  const p = P;
  if (!canWrite()) { showSave(); return; }
  if (fileBusy) { fileDirty = true; return; }
  fileBusy = true; fileDirty = false; fileState = 'saving'; showSave();
  const n0 = editN, text = JSON.stringify(saveDoc(), null, 1), dest = p.path + '/' + SAVE_NAME;
  try {
    if (p.backupOld) {                    // "Start fresh" keeps the old work beside it
      if (await call('exists', {path: dest})) await call('rename', {from: dest, to: p.path + '/' + BACKUP_NAME + stamp(true) + '.json'});
      delete p.backupOld; saveRegistry();
    }
    await call('write', {path: dest, text});
    fileState = 'ok'; if (p === P && editN === n0) unsaved = false;
  } catch (e) {
    fileErr = errCode(e);
    let gone = false; try { gone = !(await call('exists', {path: p.path})); } catch (x) {}
    fileState = gone ? 'missing' : 'err';
  }
  fileBusy = false;
  if (p === P) { showSave(); if (fileState === 'missing') renderHead(); }
  if (fileDirty && P === p) saveFile();
}
window.orecutFlush = async () => {       // the app asks before it quits
  clearTimeout(saveTimer);
  for (let i = 0; i < 60 && (fileBusy || (canWrite() && unsaved)); i++) {
    if (!fileBusy) await saveFile(); else await new Promise(r => setTimeout(r, 50));
  }
  if (appMode) await saveListNow();
};
function note(text) { const n = $('appNote'); n.hidden = !text; n.textContent = text || ''; }
function renderNote() { note(appMode ? '' : 'Opened in a browser, this page keeps your work in the browser only. The OreCut app saves it inside each footage folder.'); }

/* ---------- reading the clips in a folder (browser only; the app reads them itself) ---------- */
async function movInfo(f) {               // duration and recording time from the file's own header (mvhd)
  const rd = async (a, n) => new DataView(await f.slice(a, a + n).arrayBuffer());
  const t4 = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  let off = 0;
  for (let i = 0; i < 64 && off + 8 <= f.size; i++) {
    const h = await rd(off, 16); if (h.byteLength < 8) break;
    let size = h.getUint32(0), hdr = 8; const type = t4(h, 4);
    if (size === 1 && h.byteLength >= 16) { size = Number(h.getBigUint64(8)); hdr = 16; } else if (size === 0) size = f.size - off;
    if (size < 8) break;
    if (type === 'moov') {
      const m = await rd(off + hdr, Math.min(size - hdr, 1 << 16));
      for (let p = 0; p + 8 <= m.byteLength;) {
        const s = m.getUint32(p);
        if (t4(m, p + 4) === 'mvhd' && p + 40 <= m.byteLength) {
          const ver = m.getUint8(p + 8);
          const ct = ver === 1 ? Number(m.getBigUint64(p + 12)) : m.getUint32(p + 12);
          const ts = ver === 1 ? m.getUint32(p + 28) : m.getUint32(p + 20);
          const du = ver === 1 ? Number(m.getBigUint64(p + 32)) : m.getUint32(p + 24);
          return {dur: ts ? du / ts : 0, rec: ct > 2082844800 ? new Date((ct - 2082844800) * 1000).toISOString() : null};
        }
        if (s < 8) break; p += s;
      }
      return null;
    }
    off += size;
  }
  return null;
}
async function readInfo(vids) {
  const out = new Array(vids.length); let i = 0;
  const work = async () => {
    while (i < vids.length) {
      const j = i++, f = vids[j]; let m = null;
      try { m = await movInfo(f); } catch (e) {}
      out[j] = {name: f.name, size: f.size, dur: (m && m.dur) || 0, rec: (m && m.rec) || (f.lastModified ? new Date(f.lastModified).toISOString() : null)};
    }
  };
  await Promise.all(Array.from({length: 6}, work));
  return out;
}

/* ---------- opening projects and folders ---------- */
const relMap = new WeakMap();
const relOf = f => relMap.get(f) || f.webkitRelativePath || f.name;
function urlFor(name) {                   // the app: a path, served by the app; a browser: a picked file
  if (!urls.has(name) && files.has(name)) {
    const f = files.get(name);
    urls.set(name, typeof f === 'string' ? 'orecut://app/media?p=' + encodeURIComponent(f) : URL.createObjectURL(new Blob([f], {type: 'video/mp4'})));
  }
  return urls.get(name);
}
function dropFiles() { for (const u of urls.values()) if (u.startsWith('blob:')) URL.revokeObjectURL(u); urls.clear(); files.clear(); }
function switchTo(p, e) {                 // make p the open project with edits e
  if (P && P !== p) { flush(); unsaved = false; }
  stopStory(); if (cropEdit) cancelCrop(true);
  if (P !== p) { dropFiles(); v.pause(); v.removeAttribute('src'); delete v.dataset.k; v.load(); q.length = 0; fileState = 'idle'; undoS.length = redoS.length = 0; cur = null; sel = null; inMark = null; filter = 'all'; }
  P = p; E = e; p.opened = nowISO();
  if (!p.files || !p.files.length) p.files = [];
  setClips((p.files || []).map(([name, dur, rec, size]) => ({name, dur, rec, size})));
  normalize(); summarize(p, E); saveRegistry();
  try { localStorage.setItem(LSLAST, p.id); } catch (x) {}
  hideHome();
}
const firstClip = () => (M.find(c => status(c) === 'todo') || M[0] || {}).key;
const sharesWith = (x, names) => { const fl = x.files || []; if (!fl.length) return true; let n = 0; for (const f of fl) if (names.has(f[0])) n++; return n >= Math.min(3, names.size) || n >= fl.length / 2; };
const newer = (doc, local, p) => !!doc && (doc.savedAt || '') > (local.savedAt || '') && doc.savedAt !== p.ignoreSaved && !p.backupOld;
async function resumeOrFresh(p, name, doc, count) {  // a folder new to this Mac that holds saved work
  const de = doc && fromDoc(doc);
  if (!de || !hasWork(de)) return blank();
  const n = Object.keys(de.clips).filter(k => de.clips[k].parts.length || de.clips[k].skip).length;
  const r = await ask({title: '“' + name + '” has saved work', body: (doc.savedAt ? 'Saved ' + fmtWhen(doc.savedAt) + ' · ' : '') + n + ' of ' + count + ' clips reviewed · ' + de.order.length + (de.order.length === 1 ? ' part' : ' parts') + ' in the story.', note: appMode ? 'Start fresh keeps the old work in the folder as a backup file.' : '', a: 'Start fresh', b: 'Resume', esc: 'b', focus: 'b'});
  if (r === 'b') { if (doc.id && !projects.some(x => x.id === doc.id)) p.id = String(doc.id); return de; }
  p.backupOld = true; p.ignoreSaved = doc.savedAt || ''; const e = blank(); e.savedAt = nowISO(); return e;
}
function load(p, e, s) {                  // show project p with edits e; s: the folder as the app read it (null: not found)
  const keep = P === p && cur ? {k: cur, t: v.dataset.k === cur ? v.currentTime || 0 : 0} : null;
  if (s) { p.path = s.path; p.name = s.name; p.files = s.files.map(f => [f.name, f.dur, f.rec, f.size]); }
  if (P === p && e !== E) undoS.length = redoS.length = 0;
  switchTo(p, e);
  dropFiles();
  if (s) for (const f of s.files) files.set(f.name, f.file);
  fileState = s ? 'idle' : (p.path ? 'missing' : 'idle');
  if (appMode) call('watch', {path: s ? s.path : ''}).catch(() => {});   // clips added or removed later show up by themselves
  delete v.dataset.k;
  const k = keep && byKey.has(keep.k) ? keep.k : firstClip();
  open(k, keep && k === keep.k ? keep.t : 0);
  summarize(p, E); saveRegistry();
  if (!s) { showSave(); return; }
  const doc = parseDoc(s.doc);
  if (p.backupOld || (doc ? (E.savedAt || '') > (doc.savedAt || '') : hasWork(E))) { unsaved = true; saveFile(); }
  else { unsaved = false; fileState = 'ok'; showSave(); }
}
let rereading = 0;                        // 1: reading the folder again; 2: and it changed again meanwhile
async function refreshFolder() {          // the app saw the open project's folder change: read it again, keep the screen as it is
  const p = P;
  if (!appMode || !p || !p.path) return;
  if (rereading) { rereading = 2; return; }
  rereading = 1;
  let s = null; try { s = await call('scan', {path: p.path}); } catch (e) {}
  const again = rereading === 2; rereading = 0;
  if (s && P === p && !document.body.classList.contains('home')) {
    // Same name and size: the same clip; keep a length the player found when the file's header had none.
    const had = new Map(M.map(c => [c.name, c]));
    const next = s.files.map(f => { const o = had.get(f.name); return [f.name, !+f.dur && o && o.size === f.size ? o.dur : f.dur, f.rec, f.size]; });
    const sig = fs => fs.map(([n, d, , z]) => n + '|' + z + '|' + r2(+d || 0)).sort().join('\n');
    if (sig(next) !== sig(fileList()) || s.files.some(f => files.get(f.name) !== f.file)) {
      p.files = next;
      setClips(next.map(([name, dur, rec, size]) => ({name, dur, rec, size})));
      dropFiles(); for (const f of s.files) files.set(f.name, f.file);
      normalize(); summarize(p, E); saveRegistry();
      if (hasWork(E)) { dirty.add('meta/files'); mirror(); schedule(); }   // the save file's clip list too; a folder with nothing marked gets no save file
      if (byKey.has(cur)) renderAll();
      else { v.pause(); v.removeAttribute('src'); delete v.dataset.k; v.load(); cur = null; sel = null; open(firstClip(), 0); }   // the clip on screen went away: the next to review
    }
  }
  if (again) refreshFolder();
}
async function openFolder(dir, want) {    // the app: a folder picked, dragged in, or found again for project `want`
  let s;
  try { s = await call('scan', {path: dir}); }
  catch (e) { toast(errCode(e) === 'missing' ? 'That folder isn’t there any more.' : 'Couldn’t open that folder (' + errCode(e) + ').', 'err'); return; }
  // A folder with no videos opens and shows the empty state, except when it was picked to find a project's clips.
  if (!s.files.length && want) { toast('There are no video clips in “' + s.name + '”.', 'err'); return; }
  const prev = noVids() && !hasWork(E) ? P : null;   // an empty project left behind is dropped from the list
  const doc = parseDoc(s.doc), names = new Set(s.files.map(f => f.name));
  if (want && !sharesWith(want, names)) {
    const r = await ask({title: '“' + s.name + '” doesn’t hold the clips of “' + want.name + '”', body: 'Use this folder for “' + want.name + '” anyway?', a: 'Cancel', b: 'Use it', esc: 'a', focus: 'a'});
    if (r !== 'b') return;
  }
  let p = want || projects.find(x => x.path === s.path) || (doc && projects.find(x => x.id === doc.id)) || projects.find(x => !x.path && x.name === s.name && sharesWith(x, names));
  let e;
  if (p) { const local = P === p ? E : (readLocal(p.id) || blank()); e = newer(doc, local, p) ? fromDoc(doc) : local; }
  else { p = {id: newId(), name: s.name, created: nowISO()}; e = await resumeOrFresh(p, s.name, doc, names.size); projects.unshift(p); }
  load(p, e, s);
  if (prev && prev !== p) forget(prev);
}
const noVids = () => !!(appMode && P && !M.length && fileState !== 'missing');   // the open folder has no videos
function forget(p) {                      // take a project off the list without asking (an empty one)
  projects = projects.filter(x => x !== p); saveRegistry();
  try { localStorage.removeItem(LSP + p.id); if (localStorage.getItem(LSLAST) === p.id) localStorage.removeItem(LSLAST); } catch (e) {}
}
async function rescan() {                 // "Look again": read the folder once more
  const p = P; if (!p) return;
  await openProject(p);
  if (P === p && !M.length) toast('Still no videos in “' + p.name + '”.');
}
async function openProject(p) {
  const local = P === p ? E : (readLocal(p.id) || blank());
  if (!appMode || !p.path) { switchTo(p, local); open(firstClip(), 0); showSave(); return; }
  let s = null; try { s = await call('scan', {path: p.path}); } catch (e) {}
  load(p, newer(s && parseDoc(s.doc), local, p) ? fromDoc(parseDoc(s.doc)) : local, s);
}
async function findFolder() {             // the app: where did this project's folder go?
  const p = P; if (!appMode || !p) return;
  let r = null; try { r = await call('pick', {message: 'Where is the folder “' + p.name + '”?', at: p.path ? p.path.replace(/\/[^/]*$/, '') : undefined}); } catch (e) {}
  if (r && P === p) openFolder(r.path, p);
}
async function addFiles(list) {           // a browser: the files of a picked or dropped folder
  const all = [...list];
  const vids = all.filter(f => /\.(mov|mp4|m4v)$/i.test(f.name) && !f.name.startsWith('._'));
  if (!vids.length) { toast('No video clips in that folder.', 'err'); return; }
  const root = relOf(vids[0]).includes('/') ? relOf(vids[0]).split('/')[0] : '';
  if (!root && !P) { toast('Choose a folder, not single files.', 'err'); return; }
  const name = root || P.name;
  const sf = all.find(f => relOf(f) === (root ? root + '/' : '') + SAVE_NAME);
  let doc = null; if (sf) { try { doc = parseDoc(await sf.text()); } catch (e) {} }
  const names = new Set(vids.map(f => f.name));
  let p = (!root && P) || (doc && projects.find(x => x.id === doc.id)) || projects.find(x => x.name === name && sharesWith(x, names));
  let e;
  if (p) { const local = P === p ? E : (readLocal(p.id) || blank()); e = newer(doc, local, p) ? fromDoc(doc) : local; }
  else { p = {id: newId(), name, created: nowISO()}; e = await resumeOrFresh(p, name, doc, names.size); projects.unshift(p); }
  const info = await readInfo(vids);
  const keep = P === p && cur ? {k: cur, t: v.dataset.k === cur ? v.currentTime || 0 : 0} : null;
  if (root || P !== p) p.files = info.map(f => [f.name, f.dur, f.rec, f.size]);
  else { const have = new Map(M.map(c => [c.name, [c.name, c.dur, c.rec, c.size]])); for (const f of info) have.set(f.name, [f.name, f.dur || (have.get(f.name) || [])[1] || 0, f.rec, f.size]); p.files = [...have.values()]; }
  if (P === p && e !== E) undoS.length = redoS.length = 0;
  switchTo(p, e); dropFiles();
  for (const f of vids) files.set(f.name, f);
  if (e.savedAt) writeLocal(p.id, e);
  delete v.dataset.k;
  const k = keep && byKey.has(keep.k) ? keep.k : firstClip();
  open(k, keep && k === keep.k ? keep.t : 0);
  summarize(p, E); saveRegistry(); showSave();
}
async function pickDir() {
  if (!appMode) { $('pick').click(); return; }
  let r = null; try { r = await call('pick', {message: 'Choose a folder of clips. OreCut saves your work inside it.'}); } catch (e) {}
  if (r) openFolder(r.path);
}
$('pick').addEventListener('change', e => { const fl = [...e.target.files]; e.target.value = ''; if (fl.length) addFiles(fl); });
$('pickBtn').addEventListener('click', pickDir);
$('newProj').addEventListener('click', pickDir);
$('msg').addEventListener('click', e => { if (e.target.closest('[data-pick]')) (appMode && P && !noVids() ? findFolder() : pickDir()); });
$('rescan').addEventListener('click', rescan);
async function dropped(dt) {              // a browser: a folder dragged onto the window
  const out = [], walk = (en, path) => new Promise(res => {
    if (en.isFile) en.file(f => { relMap.set(f, path + f.name); out.push(f); res(); }, () => res());
    else if (en.isDirectory) { const r = en.createReader(), got = []; const more = () => r.readEntries(async es => { if (es.length) { got.push(...es); more(); } else { for (const x of got) await walk(x, path + en.name + '/'); res(); } }, () => res()); more(); }
    else res();
  });
  const ens = [...dt.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!ens.length) return [...dt.files];
  for (const en of ens) await walk(en, '');
  return out;
}
document.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault(); if (!$('sheet').hidden) return;
  if (appMode) { toast('Drag in the whole folder of clips, not single files.', 'err'); return; }   // the app takes folders itself
  dropped(e.dataTransfer).then(fl => fl.length && addFiles(fl));
});

/* ---------- projects page ---------- */
function setInert(on) { for (const el of [$('ehead'), document.querySelector('main'), $('story')]) el.inert = on; }
function showHome() {
  flush(); stopStory(); v.pause(); setKeys(false);
  try { localStorage.removeItem(LSLAST); } catch (x) {}   // the next start opens where this one left off: here
  if (appMode) call('watch', {path: ''}).catch(() => {});
  document.body.classList.add('home'); setInert(true); renderHome(); renderNote(); sendState(); wantCover();
  const f = $('plist').querySelector('.pmain, .pnew'); if (f) f.focus({preventScroll: true});
}
function hideHome() { document.body.classList.remove('home'); setInert(false); sendState(); }
function renderHome() {
  $('plist').innerHTML = projects.map(p => {
    // The card: the picture fills it; name, length and when it was opened sit on a glass strip with a pill that says
    // how many clips are reviewed ("12/186"; a tick when all are); a line along the card's foot shows how far along.
    const big = covers.get(p.id), cov = (big && (p.cover || []).includes(big.k) ? big.src : '') || (p.cover || []).map(k => thumbs.get(k)).find(Boolean), total = p.total || 0, done = Math.min(p.done || 0, total);
    const fill = total ? r2(done / total * 100) : 0, all = total && done === total;
    const meta = [p.len ? (p.len < 60 ? fmtLen(p.len) : fmtH(p.len)) : '', fmtAgo(p.opened)].filter(Boolean).join(' · ');   // the clip count is in the pill
    return '<div class="pcard" data-id="' + esc(p.id) + '"><button type="button" class="pmain" data-open="' + esc(p.id) + '" aria-label="' + esc(p.name + ', ' + done + ' of ' + total + ' clips reviewed') + '">'
      + '<span class="th">' + (cov ? '<img alt="" src="' + cov + '">' : '<svg class="ic" viewBox="0 0 24 24"><use href="#i-folder"/></svg>') + '</span>'
      + (p.parts ? '<span class="chip">' + ic('film') + p.parts + ' in story</span>' : '')
      + '<span class="pi"><span class="pt"><b>' + esc(p.name) + '</b><small>' + esc(meta) + '</small></span>'
      + '<span class="pill' + (all ? ' all' : '') + '" title="' + done + ' of ' + total + ' reviewed">'
      + (all ? ic('check') + '<em>' + total + '</em>' : '<em>' + done + '/' + total + '</em>') + '</span></span>'
      + '<span class="bar' + (all ? ' all' : '') + '" aria-hidden="true"><i style="width:' + fill + '%"></i></span></button>'
      + '<button type="button" class="more" data-more="' + esc(p.id) + '" aria-label="More for ' + esc(p.name) + '" title="More">' + ic('more', 1) + '</button></div>';
  }).join('') + (projects.length ? '' : '<button type="button" class="pnew" data-new>' + ic('plus') + '<span>New project…</span><small>' + (appMode ? 'Choose a folder of clips, or drag one here. Your work is saved inside it.' : 'Choose a folder of clips.') + '</small></button>');
}
const reveal = path => call('reveal', {path}).catch(e => toast('Couldn’t show the folder (' + errCode(e) + ').', 'err'));
// The project's save file in its folder; a folder with nothing marked yet has none, so then the folder itself.
const revealProject = p => call('reveal', {path: p.path + '/' + SAVE_NAME}).catch(() => reveal(p.path));
const projMenu = p => [
  {label: 'Open', icon: 'open', run: () => openProject(p)},
  appMode && p.path ? {label: 'Show in Finder', icon: 'folder', run: () => reveal(p.path)} : null,
  '-',
  {label: 'Remove from list…', icon: 'remove', run: () => removeProject(p)}
].filter(Boolean);
$('plist').addEventListener('click', e => {
  const o = e.target.closest('[data-open]'), m = e.target.closest('[data-more]');
  if (m) { const p = projects.find(x => x.id === m.dataset.more); if (p) showMenu(m, projMenu(p)); return; }
  if (o) { const p = projects.find(x => x.id === o.dataset.open); if (p) openProject(p); return; }
  if (e.target.closest('[data-new]')) pickDir();
});
$('plist').addEventListener('contextmenu', e => {
  const c = e.target.closest('.pcard'); if (!c) return;
  const p = projects.find(x => x.id === c.dataset.id); if (!p) return;
  e.preventDefault(); showMenu({x: e.clientX, y: e.clientY, el: c.querySelector('.pmain')}, projMenu(p));
});
async function removeProject(p) {
  const r = await ask({title: 'Remove “' + p.name + '” from the list?', body: appMode && p.path ? 'Your work stays in the folder, in ' + SAVE_NAME + '. Open the folder again to bring it back.' : 'Its marks are saved only in this browser, so they will be gone.', a: 'Cancel', b: 'Remove', danger: true, esc: 'a', focus: 'a'});
  if (r !== 'b') return;
  projects = projects.filter(x => x !== p); saveRegistry();
  try { localStorage.removeItem(LSP + p.id); if (localStorage.getItem(LSLAST) === p.id) localStorage.removeItem(LSLAST); } catch (e) {}
  if (P === p) { P = null; dropFiles(); }
  renderHome();
}
$('pname').addEventListener('click', () => showMenu($('pname'), [
  {label: 'All projects', icon: 'grid', run: showHome},
  appMode && P && P.path ? {label: 'Show in Finder', icon: 'folder', run: () => revealProject(P)} : null,
  '-',
  {label: appMode ? 'Open another folder…' : 'Choose another folder…', icon: 'fplus', run: pickDir}
].filter(Boolean)));

/* ---------- menu and sheet ---------- */
let menuItems = [], menuFrom = null, menuShut = 0;
function showMenu(anchor, items) {
  const m = $('menu');
  if (!m.hidden && menuFrom === anchor) { hideMenu(true); return; }
  if (performance.now() - menuShut < 250 && menuFrom === anchor) return;   // the press that closed it
  menuItems = items; menuFrom = anchor;
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : '<button type="button" role="menuitem" data-i="' + i + '">' + (it.icon ? ic(it.icon) : '') + '<span>' + esc(it.label) + '</span></button>').join('');
  m.hidden = false;
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : {left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y};
  const w = m.offsetWidth, h = m.offsetHeight;
  let x = Math.min(r.left, innerWidth - 8 - w), y = r.bottom + 4; if (y + h > innerHeight - 8) y = Math.max(8, r.top - 4 - h);
  m.style.left = Math.max(8, x) + 'px'; m.style.top = y + 'px';
  if (anchor.setAttribute) anchor.setAttribute('aria-expanded', 'true');
  m.querySelector('button').focus();
}
function hideMenu(refocus) {
  const m = $('menu'); if (m.hidden) return; m.hidden = true; menuShut = performance.now();
  const a = menuFrom && (menuFrom.el || menuFrom); if (a && a.setAttribute) a.setAttribute('aria-expanded', 'false');
  if (refocus && a && a.focus) a.focus();
}
$('menu').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; const it = menuItems[+b.dataset.i]; hideMenu(true); it.run(); });
$('menu').addEventListener('keydown', e => {
  const bs = [...$('menu').querySelectorAll('button')], i = bs.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); }
  else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); hideMenu(true); }
});
document.addEventListener('pointerdown', e => { if (!$('menu').hidden && !e.target.closest('#menu')) hideMenu(); }, true);
let askDone = null, askEsc = 'a';
function ask(o) {
  hideMenu();
  return new Promise(res => {
    $('dlgT').textContent = o.title; $('dlgB').textContent = o.body || ''; $('dlgN').textContent = o.note || ''; $('dlgN').hidden = !o.note;
    const a = $('dlgA'), b = $('dlgB2'), back = document.activeElement;
    a.textContent = o.a; b.textContent = o.b; b.classList.toggle('danger', !!o.danger); b.classList.toggle('pri', !o.danger);
    $('sheet').hidden = false; askEsc = o.esc || 'a';
    askDone = val => { $('sheet').hidden = true; askDone = null; if (back && back.focus && document.contains(back)) back.focus({preventScroll: true}); res(val); };
    (o.focus === 'a' ? a : b).focus();
  });
}
$('sheet').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b && askDone) askDone(b.dataset.v); });
$('sheet').addEventListener('keydown', e => {
  if (!askDone) return;
  if (e.key === 'Escape') { e.preventDefault(); askDone(askEsc); }
  if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === $('dlgA') ? $('dlgB2') : $('dlgA')).focus(); }
});

/* ---------- the Mac app: its menus, the window's title bar, quitting ---------- */
const typingNow = () => { const a = document.activeElement; return !!(a && a.matches && a.matches('input:not([type=file]),textarea,[contenteditable]')); };
let stateQueued = false;
function sendState() {
  if (!appMode || stateQueued) return; stateQueued = true;
  queueMicrotask(() => {
    stateQueued = false;
    const home = document.body.classList.contains('home');
    call('state', {project: !!P && !home, folder: !!(P && P.path), undo: undoS.length > 0 && !home, redo: redoS.length > 0 && !home, typing: typingNow(), name: P && !home ? P.name : ''}).catch(() => {});
  });
}
addEventListener('focusin', sendState); addEventListener('focusout', sendState);
let dragQueued = false;
function sendDrag() {                     // the header's empty parts move the window, as a title bar does
  if (!appMode || dragQueued) return; dragQueued = true;
  requestAnimationFrame(() => {
    dragQueued = false;
    const head = document.body.classList.contains('home') ? document.querySelector('.phead') : $('ehead');
    const r = head.getBoundingClientRect();
    const holes = [...head.querySelectorAll('button,select,input,a,[tabindex]')].filter(el => el.getClientRects().length).map(el => { const b = el.getBoundingClientRect(); return [b.left - 2, b.top - 2, b.width + 4, b.height + 4]; });
    call('drag', {h: r.bottom, holes}).catch(() => {});
  });
}
if (appMode) {
  document.body.classList.add('app');
  $('pickBtn').title = 'Open another folder… (⌘O)'; $('pickBtn').setAttribute('aria-label', 'Open another folder');
  addEventListener('resize', sendDrag);
  const mo = new MutationObserver(sendDrag);
  for (const el of [$('ehead'), document.querySelector('.phead')]) mo.observe(el, {subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class']});
  new MutationObserver(() => { sendDrag(); sendState(); }).observe(document.body, {attributes: true, attributeFilter: ['class']});
}
window.orecutMenu = (cmd, arg) => {
  const busy = !$('sheet').hidden;
  if (cmd === 'fullscreen') { document.body.classList.toggle('fs', !!arg); sendDrag(); return; }
  if (cmd === 'folder-changed') { refreshFolder(); return; }
  if (busy) return;
  if (cmd === 'open') pickDir();
  else if (cmd === 'folder') openFolder(arg);
  else if (cmd === 'home') showHome();
  else if (cmd === 'reveal' && P && P.path) revealProject(P);
  else if (cmd === 'copy' && P && !noVids()) $('copy').click();
  else if (cmd === 'undo' || cmd === 'redo') {
    if (typingNow()) document.execCommand(cmd);
    else if (!document.body.classList.contains('home')) (cmd === 'undo' ? undo : redo)();
  }
};

async function startup() {
  loadRegistry();
  if (appMode && !projects.length) { try { const t = await call('list.load'); if (t) loadRegistry(t); } catch (e) {} }
  const lp = projects.find(p => p.id === localStorage.getItem(LSLAST));
  if (lp) openProject(lp); else showHome();
}

/* ---------- player ---------- */
let want = null;
function seek(t) { t = clamp(t, 0, dur()); want = t; if (!v.seeking) { v.currentTime = t; want = null; } }
v.addEventListener('seeked', () => { if (want != null) { const t = want; want = null; v.currentTime = t; } });
function open(key, t = 0, play = false) {
  const c = byKey.get(key);
  if (!c) { if (!M.length) { cur = null; sel = null; inMark = null; filmFor(null); renderAll(); } return; }   // no clips: show the empty state
  if (cur !== key) { inMark = null; if (cropEdit) cancelCrop(true); }
  cur = key;
  const ps = partsOf(key);
  if (!findPart(sel) || keyOf(sel) !== key) sel = (ps.find(p => p.a <= t + .01 && p.b > t) || ps[0] || {}).id || null;
  const u = urlFor(c.name);
  $('msg').hidden = !!u;
  if (!u) { v.removeAttribute('src'); v.removeAttribute('data-k'); v.load(); filmFor(key); }
  else if (v.dataset.k !== key) {
    v.dataset.k = key; pendingSeek = {t, play}; v.src = u; v.playbackRate = v.defaultPlaybackRate = +$('rate').value;
    filmFor(key);
  } else { seek(t); if (play) v.play().catch(() => {}); }
  renderAll();
  const row = list.querySelector('.row.cur'); if (row) row.scrollIntoView({block: 'nearest'});
}
v.addEventListener('loadedmetadata', () => {
  const c = byKey.get(v.dataset.k); if (c && !c.dur && isFinite(v.duration)) { c.dur = v.duration; dirty.add('meta/files'); mirror(true); schedule(); }
  if (pendingSeek) { const {t, play} = pendingSeek; pendingSeek = null; v.currentTime = clamp(t, 0, v.duration); if (play) v.play().catch(() => {}); }
  renderTL();
});
v.addEventListener('error', () => { if (v.getAttribute('src')) toast(appMode ? 'Couldn’t play this clip. Is its folder still on this Mac?' : 'This browser can’t play these iPhone clips. Open the page in Chrome or Safari on your Mac.', 'err'); });
const hasClip = () => !!v.getAttribute('src');
const toggle = () => { if (!hasClip()) return; if (v.paused) { if (stopAt != null && v.currentTime >= stopAt - .05) stopAt = null; v.play().catch(() => {}); } else { v.pause(); stopStory(); stopAt = null; } };
const ppIcon = () => { const p = v.paused; $('pp').innerHTML = ic(p ? 'play' : 'pause', 1); $('pp').setAttribute('aria-label', p ? 'Play' : 'Pause'); $('pp').title = (p ? 'Play' : 'Pause') + ' (Space)'; };
v.addEventListener('play', ppIcon); v.addEventListener('pause', ppIcon);
$('pp').addEventListener('click', toggle);
$('back').addEventListener('click', () => seek(v.currentTime - 2));
$('fwd').addEventListener('click', () => seek(v.currentTime + 2));
$('rate').addEventListener('change', e => { v.playbackRate = v.defaultPlaybackRate = +e.target.value; });
const visible = () => M.filter(c => filter === 'all' || status(c) === filter);
function step(d) {
  const vis = visible(), ci = idx.get(cur) ?? -1;
  const n = d > 0 ? vis.find(c => idx.get(c.key) > ci) : [...vis].reverse().find(c => idx.get(c.key) < ci);
  if (n) { stopStory(); open(n.key, 0); } else toast(d > 0 ? 'That was the last clip in this list' : 'This is the first clip in this list');
}
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));

/* ---------- marking ---------- */
function markIn() { if (!cur || !hasClip()) return; inMark = r2(v.currentTime); renderTL(); renderMarks(); say('Start set at ' + fmt(inMark)); }
function markOut() {
  if (!cur || !hasClip()) return;
  const t = v.currentTime, a = inMark ?? 0;
  if (t - a < 0.3) { toast('End has to come after the start. Move the playhead later, then press End.', 'err'); return; }
  checkpoint(); addPart(a, t); inMark = null; renderMarks(); say('Part added');
}
function addPart(a, b) {
  const c = ensure(cur);
  const n = c.parts.reduce((m, p) => Math.max(m, +p.id.slice(p.id.lastIndexOf(':') + 1) || 0), 0) + 1;
  const p = {id: cur + ':' + n, a: r2(a), b: r2(b), crop: null, label: ''};
  c.parts.push(p); c.parts.sort((x, y) => x.a - y.a); c.skip = false; sel = p.id;
  insertChrono(p.id); touch(cur); renderAll();
}
function delPart(id) {
  const key = keyOf(id), c = E.clips[key]; if (!c) return;
  checkpoint();
  c.parts = c.parts.filter(p => p.id !== id); E.order = E.order.filter(o => o !== id);
  if (sel === id) { sel = null; cropEdit = false; }
  touch(key); renderAll(); toast('Part deleted', true);
}
function skipClip() {
  if (!cur) return;
  const c = ensure(cur);
  if (c.parts.length) { toast('This clip has kept parts. Delete them first if nothing here is usable.', 'err'); return; }
  checkpoint(); c.skip = !c.skip; touch(cur);
  renderAll(); if (c.skip) { say(label(byKey.get(cur)) + ' marked not usable'); step(1); }
}
function renderMarks() {
  const on = inMark != null, b = $('in');
  b.classList.toggle('on', on); b.classList.toggle('pri', !on); $('out').classList.toggle('pri', on);
  b.setAttribute('aria-pressed', on); b.innerHTML = 'Start' + (on ? ' ' + fmt(inMark) : '') + ' <kbd>I</kbd>';
}
function setEdge(side) {                 // Shift+I / Shift+O: move the selected part's edge to the playhead
  const p = findPart(sel); if (!p || keyOf(p.id) !== cur || !hasClip()) { toast('Select a part of this clip first', 'err'); return; }
  const t = r2(v.currentTime);
  if (side === 'a' ? t > p.b - .3 : t < p.a + .3) { toast(side === 'a' ? 'The start has to come before the part’s end' : 'The end has to come after the part’s start', 'err'); return; }
  checkpoint(); p[side] = t; ensure(cur).parts.sort((x, y) => x.a - y.a); touch(cur); renderAll();
  say((side === 'a' ? 'Start' : 'End') + ' moved to ' + fmt(t));
}
$('in').addEventListener('click', markIn);
$('out').addEventListener('click', markOut);
$('whole').addEventListener('click', () => { if (cur && hasClip()) { checkpoint(); addPart(0, dur()); inMark = null; renderMarks(); say('Whole clip added'); } });
$('skip').addEventListener('click', skipClip);

/* ---------- pointer helper ---------- */
function drag(e, move, end) {
  const el = e.currentTarget, id = e.pointerId;
  try { el.setPointerCapture(id); } catch (x) {}
  const mv = ev => { if (ev.pointerId === id) move(ev.clientX, ev.clientY, ev); };
  const up = ev => { if (ev.pointerId !== id) return; el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); if (end) end(ev); };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}

/* ---------- timeline ---------- */
function renderTL() {
  tl.querySelectorAll('.seg').forEach(n => n.remove());
  const d = dur();
  for (const p of partsOf(cur)) {
    const s = document.createElement('div');
    s.className = 'seg' + (p.id === sel ? ' sel' : ''); s.dataset.id = p.id;
    s.style.left = (p.a / d * 100) + '%'; s.style.width = ((p.b - p.a) / d * 100) + '%';
    const i = partsOf(cur).indexOf(p), wide = (p.b - p.a) / d * tl.clientWidth > 46;
    s.innerHTML = '<i class="a" title="Drag to change the start (or ⇧I)"></i><i class="b" title="Drag to change the end (or ⇧O)"></i>' + (wide ? '<span class="sn">' + (i + 1) + '</span>' : '');
    tl.insertBefore(s, $('pend'));
  }
}
tl.addEventListener('pointerdown', e => {
  if (!cur || !hasClip() || e.button > 0) return;
  e.preventDefault(); stopStory(); $('hov').hidden = true;
  const r = tl.getBoundingClientRect(), T = x => clamp((x - r.left) / r.width, 0, 1) * dur();
  const h = e.target.closest('i'), s = e.target.closest('.seg');
  if (h && s) {
    const p = findPart(s.dataset.id), side = h.classList.contains('a') ? 'a' : 'b';
    const off = T(e.clientX) - p[side];          // keep the grab offset
    checkpoint(); sel = p.id; v.pause(); const before = p.a + ',' + p.b;
    drag(e, x => {
      const t = T(x) - off;
      if (side === 'a') p.a = r2(clamp(t, 0, p.b - .3)); else p.b = r2(clamp(t, p.a + .3, dur()));
      seek(p[side]); renderTL(); renderParts();
    }, () => { if (p.a + ',' + p.b === before) undoS.pop(); else touch(cur); renderAll(); });
    return;
  }
  if (s && sel !== s.dataset.id) { sel = s.dataset.id; renderTL(); renderParts(); renderStory(); }
  seek(T(e.clientX));
  drag(e, x => seek(T(x)));
});
tl.addEventListener('pointermove', e => {
  if (e.buttons || !cur || !hasClip()) return;
  const r = tl.getBoundingClientRect(), f = clamp((e.clientX - r.left) / r.width, 0, 1);
  const h = $('hov'); h.hidden = false; h.style.left = f * 100 + '%'; h.firstChild.textContent = fmt(f * dur());
});
tl.addEventListener('pointerleave', () => { $('hov').hidden = true; });

/* filmstrip: 12 frames of the current clip */
const films = new Map();
function filmFor(key) {
  const c = byKey.get(key), fl = $('film'); fl.innerHTML = '';
  if (!c || !files.has(c.name)) return;
  const n = 12, d = c.dur || 10;
  fl.innerHTML = Array.from({length: n}, (_, i) => { const at = r2((i + .5) / n * d); const s = thumbs.get(tk(key, at, true)); return '<img alt="" data-t="' + esc(key) + '" data-at="' + at + '" data-fine="1"' + (s ? ' src="' + s + '"' : '') + '>'; }).join('');
  for (let i = q.length - 1; i >= 0; i--) if (q[i].fine && q[i].key !== key) q.splice(i, 1);
  const jobs = [...fl.querySelectorAll('img:not([src])')].map(img => ({key, at: +img.dataset.at, fine: true, pid: P && P.id}));
  q.unshift(...jobs); runThumbs();
}

/* ---------- parts panel ---------- */
const zoomTxt = c => { const W = v.videoWidth || 3840, H = v.videoHeight || 2160; return (1 / c.s).toFixed(2) + '× · ' + Math.round(W * c.s) + '×' + Math.round(H * c.s); };
function fixSel() {                     // keep a part of this clip selected when it has any
  const ps = partsOf(cur), p = findPart(sel);
  if (ps.length && (!p || keyOf(p.id) !== cur)) sel = ps[0].id;
}
function renderParts() {
  const ps = partsOf(cur), el = $('parts');
  if (!cur) { el.innerHTML = ''; return; }
  fixSel();
  const i = ps.findIndex(p => p.id === sel), p = ps[i];
  if (!p) { el.innerHTML = '<p class="empty">' + (status(byKey.get(cur)) === 'skip' ? 'Marked as not usable. Press X again to undo that.' : 'Play the clip. Press <b>Start</b> where a good part begins and <b>End</b> where it stops, or keep the <b>Whole clip</b>.') + '</p>'; return; }
  const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('#parts input');
  if (focused && el.firstChild && el.firstChild.dataset.id === p.id) {   // don't rebuild under the cursor while typing
    el.querySelector('.tm').textContent = fmt(p.a) + ' – ' + fmt(p.b) + ' · ' + fmtLen(p.b - p.a) + (p.crop ? ' · ' + zoomTxt(p.crop) : '');
    return;
  }
  el.innerHTML = '<div class="p" data-id="' + esc(p.id) + '">'
    + '<span class="nav"><button type="button" class="btn icon" data-act="prevp" aria-label="Previous part" title="Previous part ([)"' + (i <= 0 ? ' disabled' : '') + '>' + ic('prev') + '</button>'
    + '<button type="button" class="btn icon" data-act="nextp" aria-label="Next part" title="Next part (])"' + (i >= ps.length - 1 ? ' disabled' : '') + '>' + ic('next') + '</button></span>'
    + '<span class="n">' + (i + 1) + '</span><span class="pn">Part ' + (i + 1) + ' of ' + ps.length + '</span>'
    + '<span class="tm">' + fmt(p.a) + ' – ' + fmt(p.b) + ' · ' + fmtLen(p.b - p.a) + (p.crop ? ' · ' + zoomTxt(p.crop) : '') + '</span>'
    + '<span class="lab"><input value="' + esc(p.label || '') + '" placeholder="Add a label, e.g. hike in" aria-label="Label for part ' + (i + 1) + '"></span>'
    + '<span class="pa"><button type="button" class="btn icon" data-act="play" aria-label="Play part ' + (i + 1) + '" title="Play this part">' + ic('play', 1) + '</button>'
    + '<button type="button" class="btn icon' + (p.crop ? ' on' : '') + '" data-act="crop" aria-label="Crop part ' + (i + 1) + '" title="Crop (C)">' + ic('crop') + '</button>'
    + '<button type="button" class="btn icon" data-act="del" aria-label="Delete part ' + (i + 1) + '" title="Delete part">' + ic('trash') + '</button></span></div>';
}
function selPart(d) {
  const ps = partsOf(cur); if (!ps.length) return;
  const i = ps.findIndex(p => p.id === sel), j = clamp((i < 0 ? 0 : i) + d, 0, ps.length - 1);
  sel = ps[j].id; seek(ps[j].a); renderTL(); renderParts(); renderStory();
}
$('parts').addEventListener('click', e => {
  const row = e.target.closest('.p'); if (!row) return;
  const p = findPart(row.dataset.id); if (!p) return;
  const act = (e.target.closest('[data-act]') || {dataset: {}}).dataset.act;
  if (e.target.tagName === 'INPUT') return;
  if (act === 'prevp' || act === 'nextp') { selPart(act === 'prevp' ? -1 : 1); return; }
  sel = p.id;
  if (act === 'del') { delPart(p.id); return; }
  if (act === 'crop') { startCrop(); return; }
  if (act === 'play') { stopStory(); stopAt = p.b; seek(p.a); v.play().catch(() => {}); }
  else seek(p.a);
  renderTL(); renderParts(); renderStory();
});
let labelSession = null;               // one undo step per label-typing session
$('parts').addEventListener('focusout', () => { labelSession = null; });
$('parts').addEventListener('input', e => {
  const row = e.target.closest('.p'); const p = row && findPart(row.dataset.id); if (!p) return;
  if (labelSession !== p.id) { checkpoint(); labelSession = p.id; }
  p.label = e.target.value.slice(0, 80); touch(cur); renderStory();
});
$('parts').addEventListener('keydown', e => { if (e.target.tagName === 'INPUT' && e.key === 'Enter') e.target.blur(); });

/* ---------- crop ---------- */
const cropBox = $('crop');
let shown = '', cropAnim = 0;
function placeCrop(c) {
  const p = findPart(sel); c = c || (p && p.crop); if (!c) return;
  Object.assign(cropBox.style, {left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.s * 100 + '%', height: c.s * 100 + '%'});
  $('cropinfo').textContent = 'Part ' + (partsOf(cur).indexOf(p) + 1) + ' · ' + zoomTxt(p.crop);
}
function applyView() {
  cropBox.hidden = !cropEdit; $('cropbar').hidden = !cropEdit;
  if (cropEdit) { placeCrop(); setTransform(null); }
}
function setTransform(c) {
  const s = c ? 'scale(' + (1 / c.s) + ') translate(' + (-c.x * 100) + '%,' + (-c.y * 100) + '%)' : '';
  if (s !== shown) { v.style.transform = s; shown = s; }
}
function startCrop() {
  const p = findPart(sel); if (!p || keyOf(p.id) !== cur) { toast('Select a part of this clip first, then crop it', 'err'); return; }
  if (cropEdit) { doneCrop(); return; }
  v.pause(); stopStory(); checkpoint(); cropBefore = p.crop ? {...p.crop} : null;
  if (!p.crop) p.crop = {x: .1, y: .1, s: .8};
  if (v.currentTime < p.a || v.currentTime > p.b) seek(p.a);
  cropEdit = true; applyView(); renderParts();
}
function doneCrop() {
  if (!cropEdit) return; cropEdit = false;
  const p = findPart(sel); if (p && JSON.stringify(p.crop) === JSON.stringify(cropBefore)) { undoS.pop(); updUndo(); } else touch(cur);
  applyView(); renderParts(); renderStory();
}
function cancelCrop(silent) {
  if (!cropEdit) return;
  const p = findPart(sel); if (p) p.crop = cropBefore; undoS.pop(); updUndo();
  cropEdit = false; applyView(); renderParts(); if (!silent) renderStory();
}
$('cropDone').addEventListener('click', doneCrop);
$('cropCancel').addEventListener('click', () => cancelCrop());
$('cropReset').addEventListener('click', () => { const p = findPart(sel); if (p) p.crop = null; cropEdit = false; touch(cur); applyView(); renderParts(); renderStory(); });
const rubber = (o, dim) => (o * dim * .55) / (dim + .55 * Math.abs(o));   // soft edge past the frame
cropBox.addEventListener('pointerdown', e => {
  const p = findPart(sel); if (!p || !p.crop || e.button > 0) return;
  e.preventDefault(); cancelAnimationFrame(cropAnim);
  const r = $('stage').getBoundingClientRect(), c = p.crop, c0 = {...c}, sx = e.clientX, sy = e.clientY;
  const hd = e.target.closest('.hd');
  if (hd) {
    const k = hd.dataset.c, right = k[1] === 'r', bottom = k[0] === 'b';
    const ax = right ? c0.x : c0.x + c0.s, ay = bottom ? c0.y : c0.y + c0.s;
    const cx = right ? c0.x + c0.s : c0.x, cy = bottom ? c0.y + c0.s : c0.y;          // corner being dragged
    const ox = (sx - r.left) / r.width - cx, oy = (sy - r.top) / r.height - cy;        // grab offset
    drag(e, (x, y) => {
      const px = (x - r.left) / r.width - ox, py = (y - r.top) / r.height - oy;
      const max = Math.min(right ? 1 - ax : ax, bottom ? 1 - ay : ay);
      const s = clamp(Math.max(Math.abs(px - ax), Math.abs(py - ay)), MIN, max);
      c.s = r4(s); c.x = r4(clamp(right ? ax : ax - c.s, 0, 1 - c.s)); c.y = r4(clamp(bottom ? ay : ay - c.s, 0, 1 - c.s)); placeCrop();
    });
    return;
  }
  drag(e, (x, y) => {
    const rx = c0.x + (x - sx) / r.width, ry = c0.y + (y - sy) / r.height, mx = 1 - c.s;
    const dx = rx < 0 ? -rubber(-rx, 1) : rx > mx ? mx + rubber(rx - mx, 1) : rx;
    const dy = ry < 0 ? -rubber(-ry, 1) : ry > mx ? mx + rubber(ry - mx, 1) : ry;
    c.x = r4(clamp(rx, 0, mx)); c.y = r4(clamp(ry, 0, mx));
    placeCrop({x: dx, y: dy, s: c.s});
  }, () => {                                   // spring back inside the frame
    const box = cropBox, fx = parseFloat(box.style.left) / 100, fy = parseFloat(box.style.top) / 100;
    springTo([fx, fy], [c.x, c.y], ([x, y]) => placeCrop({x, y, s: c.s}), a => { cropAnim = a; });
  });
});

/* ---------- critically damped spring (response .35 s) ---------- */
function springTo(from, to, update, handle, v0, eps = .0005) {
  if (reduce.matches) { update(to); return; }
  const w = 2 * Math.PI / .35; let x = from.map((f, i) => f - to[i]), vel = (v0 || from.map(() => 0)).slice(), lt = performance.now();
  const f = now => {
    const dt = Math.min(.032, (now - lt) / 1000); lt = now;
    for (let s = 0; s < 4; s++) { const h = dt / 4; for (let i = 0; i < x.length; i++) { const a = -w * w * x[i] - 2 * w * vel[i]; vel[i] += a * h; x[i] += vel[i] * h; } }
    update(to.map((t, i) => t + x[i]));
    if (x.every((d, i) => Math.abs(d) < eps && Math.abs(vel[i]) < eps * 20)) { update(to); return; }
    handle(requestAnimationFrame(f));
  };
  handle(requestAnimationFrame(f));
}

/* ---------- story ---------- */
function renderStory() {
  const ids = E.order;
  $('playStory').disabled = !ids.length;
  if (!ids.length) { strip.innerHTML = '<p id="storyEmpty">Kept parts appear here, in story order.</p>'; stripEdges(); return; }
  const ti = Math.max(0, ids.indexOf(sel));
  strip.innerHTML = ids.map((id, i) => {
    const p = findPart(id), c = byKey.get(keyOf(id)); if (!p || !c) return '';
    const t = tk(c.key, p.a), src = thumbs.get(t), name = (i + 1) + '. ' + (p.label || label(c)) + ' · ' + fmtLen(p.b - p.a);
    return '<div class="card' + (story && story.i === i ? ' play' : '') + (id === sel ? ' sel' : '') + '" role="listitem" tabindex="' + (i === ti ? 0 : -1) + '" data-id="' + esc(id) + '" aria-label="' + esc(name) + '" title="' + esc(name) + '"><img alt="" data-t="' + esc(c.key) + '" data-at="' + p.a + '"' + (src ? ' src="' + src + '"' : '') + '><span class="n">' + (i + 1) + '</span>' + (p.crop ? '<span class="cr" title="Cropped">' + ic('crop') + '</span>' : '') + '<span class="mv"><button type="button" tabindex="-1" data-mv="-1" aria-label="Move earlier" title="Move earlier"' + (i === 0 ? ' disabled' : '') + '>' + ic('prev') + '</button><button type="button" tabindex="-1" data-mv="1" aria-label="Move later" title="Move later"' + (i === ids.length - 1 ? ' disabled' : '') + '>' + ic('next') + '</button></span></div>';
  }).join('');
  observeThumbs(strip);
  stripEdges();
}
/* the strip as a carousel: an arrow and a fade show on each side that has more cards to scroll to */
function stripEdges() {
  const max = strip.scrollWidth - strip.clientWidth, x = strip.scrollLeft, l = max > 1 && x > 1, r = max > 1 && x < max - 1;
  strip.classList.toggle('fl', l); strip.classList.toggle('fr', r);
  $('stripL').hidden = !l; $('stripR').hidden = !r;
}
strip.addEventListener('scroll', stripEdges, {passive: true});
new ResizeObserver(stripEdges).observe(strip);
const stripBy = d => strip.scrollBy({left: d * Math.max(120, strip.clientWidth * .8), behavior: reduce.matches ? 'auto' : 'smooth'});
$('stripL').addEventListener('click', () => stripBy(-1));
$('stripR').addEventListener('click', () => stripBy(1));
function moveOrder(from, to) {
  if (from === to || from < 0) return;
  checkpoint(); const [id] = E.order.splice(from, 1); E.order.splice(to, 0, id);
  dirty.add('story/main'); mirror(true); schedule(); renderStory(); say('Moved to position ' + (to + 1)); flash(to);
}
function flash(j) { const n = strip.querySelectorAll('.card')[j]; if (!n) return; n.classList.add('moved'); setTimeout(() => n.classList.remove('moved'), 700); }
strip.addEventListener('click', e => {
  const b = e.target.closest('[data-mv]'); if (!b || b.disabled) return;
  const id = b.closest('.card').dataset.id, i = E.order.indexOf(id), j = clamp(i + +b.dataset.mv, 0, E.order.length - 1);
  if (j !== i) moveOrder(i, j);
});
strip.addEventListener('focusin', e => { const c = e.target.closest('.card'); if (c && e.target === c) strip.querySelectorAll('.card').forEach(n => n.tabIndex = n === c ? 0 : -1); });
/* live reorder: the card follows the pointer 1:1, the others make room, then it springs into its slot */
let reorder = null, scrollRAF = 0;
strip.addEventListener('pointerdown', e => {
  const card = e.target.closest('.card'); if (!card || e.button > 0 || e.target.closest('.mv')) return;
  const id = card.dataset.id, sx = e.clientX, sy = e.clientY, sl0 = strip.scrollLeft;
  const cards = [...strip.querySelectorAll('.card')], from = cards.indexOf(card);
  const pitch = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft : card.offsetWidth + 10;
  let on = false, to = from, lastX = sx, lastT = performance.now(), vx = 0, px = sx;
  const pos = () => (px - sx) + (strip.scrollLeft - sl0);
  const layout = () => {
    const centre = card.offsetLeft + pos() + card.offsetWidth / 2;
    to = clamp(Math.round((centre - cards[0].offsetLeft - card.offsetWidth / 2) / pitch), 0, cards.length - 1);
    cards.forEach((c, i) => { if (c === card) return; let s = 0; if (from < to && i > from && i <= to) s = -pitch; if (from > to && i >= to && i < from) s = pitch; c.style.transform = s ? 'translateX(' + s + 'px)' : ''; });
    card.style.transform = 'translate(' + pos() + 'px,' + 0 + 'px) scale(1.05)';
  };
  const edge = () => {
    const r = strip.getBoundingClientRect(); let d = 0;
    if (px < r.left + 60) d = -Math.ceil((r.left + 60 - px) / 6); else if (px > r.right - 60) d = Math.ceil((px - r.right + 60) / 6);
    if (d) { strip.scrollLeft += d; layout(); }
    scrollRAF = requestAnimationFrame(edge);
  };
  drag(e, (x, y) => {
    px = x;
    if (!on) { if (Math.hypot(x - sx, y - sy) < 6) return; on = true; stopStory(); card.classList.add('lift'); reorder = {card}; scrollRAF = requestAnimationFrame(edge); }
    const now = performance.now(), dt = now - lastT; if (dt > 0) { vx = .8 * ((x - lastX) / dt * 1000) + .2 * vx; lastX = x; lastT = now; }
    layout();
  }, () => {
    cancelAnimationFrame(scrollRAF);
    if (!on) { const p = findPart(id); stopStory(); sel = id; open(keyOf(id), p.a); return; }
    const target = (to - from) * pitch, start = pos();
    springTo([start], [target], ([x]) => { card.style.transform = 'translate(' + x + 'px,0) scale(' + (1 + .05 * clamp(Math.abs(x - target) / 40, 0, 1)) + ')'; }, () => {}, [vx], .3);
    setTimeout(() => { reorder = null; cards.forEach(c => { c.classList.add('settle'); c.style.transform = ''; }); card.classList.remove('lift'); if (to !== from) moveOrder(from, to); else renderStory(); }, reduce.matches ? 0 : 450);
  });
});
strip.addEventListener('keydown', e => {
  const card = e.target.closest('.card'); if (!card || e.target !== card) return;
  const i = E.order.indexOf(card.dataset.id), cards = [...strip.querySelectorAll('.card')];
  const focusAt = j => { const n = strip.querySelectorAll('.card')[j]; if (n) n.focus(); };
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); const p = findPart(card.dataset.id); sel = card.dataset.id; open(keyOf(sel), p.a); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault(); e.stopPropagation();
    const d = e.key === 'ArrowLeft' ? -1 : 1;
    if (e.altKey) { const j = clamp(i + d, 0, E.order.length - 1); if (j !== i) { moveOrder(i, j); focusAt(j); } }
    else focusAt(clamp(cards.indexOf(card) + d, 0, cards.length - 1));
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); delPart(card.dataset.id); focusAt(Math.min(i, E.order.length - 1)); }
});
function playStory(from = 0) {
  if (!E.order.length) return;
  if (cropEdit) doneCrop();
  story = {i: from}; $('playStory').hidden = true; $('stopStory').hidden = false; stepStory();
}
function stepStory() {
  if (!story) return;
  while (story.i < E.order.length) {
    const id = E.order[story.i], p = findPart(id), c = byKey.get(keyOf(id));
    if (p && c && files.has(c.name)) { sel = id; stopAt = p.b; open(c.key, p.a, true); const card = strip.querySelector('.card.play'); if (card) card.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: reduce.matches ? 'auto' : 'smooth'}); return; }
    story.i++;
  }
  stopStory(); v.pause();
}
function stopStory() { if (!story) return; story = null; stopAt = null; $('playStory').hidden = false; $('stopStory').hidden = true; renderStory(); }
$('playStory').addEventListener('click', () => { if (!files.size) { toast('Choose the footage folder first'); return; } playStory(Math.max(0, E.order.indexOf(sel))); });
$('stopStory').addEventListener('click', () => { stopStory(); v.pause(); });

/* ---------- sidebar ---------- */
const FN = {all: 'All', todo: 'To review', marked: 'Kept', skip: 'Not usable'};
function renderFilters() {
  $('filters').innerHTML = Object.keys(FN).map(k => '<button type="button" data-f="' + k + '" aria-pressed="' + (filter === k) + '" title="' + FN[k] + ' (' + (k === 'all' ? M.length : M.filter(c => status(c) === k).length) + ')">' + FN[k] + '</button>').join('');
}
$('filters').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; filter = b.dataset.f; renderFilters(); renderList(); });
function renderList() {
  let h = '', lg = '';
  for (const c of visible()) {
    const g = grp(c); if (g !== lg) { h += '<div class="grp">' + esc(g) + '</div>'; lg = g; }
    const st = status(c), n = partsOf(c.key).length, src = thumbs.get(tk(c.key, defT(c)));
    h += '<div class="row' + (c.key === cur ? ' cur' : '') + (st === 'skip' ? ' skip' : '') + '" data-k="' + esc(c.key) + '" tabindex="' + (c.key === cur ? 0 : -1) + '" role="button" aria-current="' + (c.key === cur) + '"><img alt="" data-t="' + esc(c.key) + '"' + (src ? ' src="' + src + '"' : '') + '><div><b>' + esc(label(c)) + '</b><small>' + esc(when(c)) + ' · ' + fmtLen(c.dur) + '</small></div>' + (n ? '<span class="dot" title="' + n + ' kept">' + n + '</span>' : st === 'skip' ? '<span class="no" title="Not usable">' + ic('slash') + '</span>' : '') + '</div>';
  }
  list.innerHTML = h || '<p style="padding:12px 8px;margin:0;color:var(--ink2)">' + (M.length ? 'No clips here.' : 'No videos in this folder.') + '</p>';
  if (!list.querySelector('.row[tabindex="0"]')) { const f = list.querySelector('.row'); if (f) f.tabIndex = 0; }
  observeThumbs(list);
}
list.addEventListener('click', e => { const r = e.target.closest('.row'); if (r) { stopStory(); open(r.dataset.k, 0); } });
list.addEventListener('keydown', e => {
  const r = e.target.closest('.row'); if (!r) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); stopStory(); open(r.dataset.k, 0); }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); step(e.key === 'ArrowUp' ? -1 : 1); const n = list.querySelector('.row.cur'); if (n) n.focus(); }
});
function renderHead() {
  const done = M.filter(c => status(c) !== 'todo').length;
  $('pnameT').textContent = P ? P.name : 'OreCut';
  $('progb').style.width = (M.length ? done / M.length * 100 : 0) + '%'; $('progt').textContent = done + ' of ' + M.length;
  const lost = appMode && P && fileState === 'missing', none = noVids();
  $('msgT').textContent = !P ? 'Choose a folder' : lost ? 'Can’t find the folder “' + P.name + '”' : none ? 'No videos in “' + P.name + '”' : appMode ? 'Opening “' + P.name + '”…' : 'Choose the “' + P.name + '” folder';
  $('msgP').textContent = lost ? 'It may have moved, been renamed, or be on a drive that isn’t plugged in.' : none ? 'OreCut looks for .mov, .mp4 and .m4v files in this folder and the folders inside it. Add clips, then look again.' : appMode ? '' : 'The clips play straight from your Mac. Nothing is uploaded.';
  $('msg').querySelector('[data-pick]').textContent = none ? 'Choose another folder…' : appMode ? 'Find folder…' : 'Choose folder…';
  $('rescan').hidden = !none; $('msgI').setAttribute('href', none ? '#i-novid' : '#i-folder'); document.body.classList.toggle('novids', none);
  document.querySelector('#ehead .prog').hidden = !M.length;
  const c = byKey.get(cur);
  if (!c) $('msg').hidden = false;
  $('clipbar').hidden = !c;
  if (c) {
    $('clipTitle').textContent = label(c);
    const st = status(c), n = partsOf(c.key).length, pill = $('clipPill');
    pill.textContent = st === 'marked' ? n + ' kept' : st === 'skip' ? 'Not usable' : 'To review'; pill.className = 'pill' + (st === 'marked' ? ' m' : '');
  }
  const sk = !!(c && E.clips[c.key] && E.clips[c.key].skip);
  $('skip').classList.toggle('on', sk); $('skip').setAttribute('aria-pressed', sk); $('skip').innerHTML = ic(sk ? 'check' : 'slash') + '<span class="lbl">Not usable</span>';
}
function renderAll() { if (!P) return; fixSel(); renderFilters(); renderList(); renderTL(); renderParts(); renderStory(); renderHead(); renderMarks(); applyView(); updUndo(); }

/* ---------- thumbnails ---------- */
const thumbs = new Map();
try { const t = JSON.parse(localStorage.getItem(LST)); if (t) for (const k in t) thumbs.set(k, t[k]); } catch (e) {}
const tk = (key, t, fine, pid) => (pid || (P ? P.id : '')) + '|' + key + '@' + (fine ? 'f' + r2(t) : Math.round(t * 2) / 2);
const defT = c => (c.dur || 0) > 6 ? 2 : (c.dur || 1) / 2;
const tv = document.createElement('video'); tv.muted = true; tv.playsInline = true; tv.preload = 'auto';
const q = []; let busy = false, thTimer = null;
const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); wantThumb(e.target); } }, {rootMargin: '200px'});
function observeThumbs(root) { root.querySelectorAll('img[data-t]:not([src])').forEach(i => io.observe(i)); }
function wantThumb(img) {
  const c = byKey.get(img.dataset.t); if (!c || !files.has(c.name)) return;
  q.push({key: c.key, at: img.dataset.at != null ? +img.dataset.at : defT(c), pid: P && P.id}); runThumbs();
}
function grab(key, at, w = 160) {        // a frame as a JPEG, w px wide (16:9)
  return new Promise((res, rej) => {
    const c = byKey.get(key), u = urlFor(c.name);
    const to = setTimeout(() => rej('timeout'), 12000);
    const draw = () => { try { const cv = document.createElement('canvas'); const h = Math.round(w * 9 / 16); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(tv, 0, 0, w, h); clearTimeout(to); res(cv.toDataURL('image/jpeg', w > 160 ? .74 : .6)); } catch (e) { clearTimeout(to); rej(e); } };
    const go = () => { tv.onseeked = draw; tv.currentTime = clamp(at + .05, 0, Math.max(0, (tv.duration || at + 1) - .1)); };
    tv.onerror = () => { clearTimeout(to); rej('error'); };
    const tid = (P ? P.id : '') + '|' + key; if (!u) { clearTimeout(to); rej('nofile'); return; }
    if (tv.dataset.k !== tid) { tv.dataset.k = tid; tv.onloadeddata = go; tv.src = u; } else go();
  });
}
async function runThumbs() {
  if (busy) return; busy = true;
  while (q.length) {
    const j = q.shift(); if (!P || j.pid !== P.id) continue;
    if (j.cover) { try { covers.set(j.pid, {k: j.cover, src: await grab(j.key, j.at, 560)}); saveCovers(); if (document.body.classList.contains('home')) renderHome(); } catch (e) {} continue; }
    const k = tk(j.key, j.at, j.fine);
    if (!thumbs.has(k)) { try { thumbs.set(k, await grab(j.key, j.at)); } catch (e) { continue; } }
    const src = thumbs.get(k);
    document.querySelectorAll('img[data-t="' + CSS.escape(j.key) + '"]').forEach(i => { const c = byKey.get(j.key); if (tk(j.key, i.dataset.at != null ? +i.dataset.at : defT(c), !!i.dataset.fine) === k) i.src = src; });
  }
  busy = false;
  clearTimeout(thTimer); thTimer = setTimeout(() => { try { localStorage.setItem(LST, JSON.stringify(Object.fromEntries([...thumbs].filter(([k]) => !k.includes('@f')).slice(-700)))); } catch (e) {} }, 1500);
}

/* a sharper picture for each project card (the list thumbnails are only 160 × 90) */
const LSC = 'orecut-covers-v1', covers = new Map();
try { const t = JSON.parse(localStorage.getItem(LSC)); if (t) for (const k in t) covers.set(k, t[k]); } catch (e) {}
function saveCovers() { try { localStorage.setItem(LSC, JSON.stringify(Object.fromEntries([...covers].filter(([id]) => projects.some(p => p.id === id))))); } catch (e) {} }
function wantCover() {                    // the open project's card picture: its first story part, else its first clip
  if (!P || !files.size) return;
  const id0 = E.order[0], c0 = id0 && E.clips[keyOf(id0)], p0 = c0 && c0.parts.find(x => x.id === id0);
  const key = p0 ? keyOf(id0) : M[0] && M[0].key; if (!key || !byKey.has(key)) return;
  const at = p0 ? p0.a : defT(byKey.get(key)), k = tk(key, at, false, P.id), have = covers.get(P.id);
  if (have && have.k === k) return;
  q.unshift({key, at, pid: P.id, cover: k}); runThumbs();
}

/* ---------- copy ---------- */
$('copy').addEventListener('click', async () => {
  const text = JSON.stringify(editList(), null, 1);
  try { if (appMode) await call('copy', {text}); else await navigator.clipboard.writeText(text); toast('Edit list copied'); } catch (e) { toast('Copying was blocked. Click anywhere on the page, then try again.', 'err'); }
});

/* ---------- shortcuts popover ---------- */
const keysPop = $('keys');
function setKeys(open) {
  keysPop.hidden = !open; $('keysBtn').setAttribute('aria-expanded', open); $('keysBtn').classList.toggle('on', open);
  if (open) { const b = $('keysBtn').getBoundingClientRect(); keysPop.style.right = Math.max(12, innerWidth - b.right) + 'px'; keysPop.style.bottom = (innerHeight - b.top + 8) + 'px'; keysPop.style.top = 'auto'; }
}
addEventListener('resize', () => { if (!keysPop.hidden) setKeys(false); });
$('keysBtn').addEventListener('click', () => setKeys(keysPop.hidden));
document.addEventListener('pointerdown', e => { if (!keysPop.hidden && !e.target.closest('#keys,#keysBtn')) setKeys(false); });

/* ---------- keys + loop ---------- */
addEventListener('keydown', e => {
  if (document.body.classList.contains('home') || document.body.classList.contains('novids') || !$('sheet').hidden || !$('menu').hidden) return;
  const typing = e.target.closest && e.target.closest('input,textarea,select');
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod && (e.key === 'z' || e.key === 'Z') && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key === 'y' && !typing) { e.preventDefault(); redo(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (e.shiftKey && (k === 'I' || k === 'O')) { e.preventDefault(); setEdge(k === 'I' ? 'a' : 'b'); return; }
  if (cropEdit) {
    const p = findPart(sel), c = p && p.crop;
    if (c && /^Arrow/.test(k)) {
      e.preventDefault(); const d = e.shiftKey ? .05 : .01;
      if (k === 'ArrowLeft') c.x -= d; if (k === 'ArrowRight') c.x += d; if (k === 'ArrowUp') c.y -= d; if (k === 'ArrowDown') c.y += d;
      c.x = r4(clamp(c.x, 0, 1 - c.s)); c.y = r4(clamp(c.y, 0, 1 - c.s)); placeCrop(); return;
    }
    if (c && (k === '-' || k === '=' || k === '+')) {
      e.preventDefault(); const cx = c.x + c.s / 2, cy = c.y + c.s / 2;
      c.s = r4(clamp(c.s + (k === '-' ? -.02 : .02), MIN, 1)); c.x = r4(clamp(cx - c.s / 2, 0, 1 - c.s)); c.y = r4(clamp(cy - c.s / 2, 0, 1 - c.s)); placeCrop(); return;
    }
  }
  const map = {
    ' ': toggle, i: markIn, I: markIn, o: markOut, O: markOut, x: skipClip, X: skipClip, c: startCrop, C: startCrop,
    ArrowLeft: () => seek(v.currentTime - (e.shiftKey ? 10 : 2)), ArrowRight: () => seek(v.currentTime + (e.shiftKey ? 10 : 2)),
    ',': () => { v.pause(); seek(v.currentTime - 1 / 30); }, '.': () => { v.pause(); seek(v.currentTime + 1 / 30); },
    ArrowUp: () => step(-1), ArrowDown: () => step(1), '[': () => selPart(-1), ']': () => selPart(1),
    Enter: () => { if (cropEdit) doneCrop(); },
    Escape: () => { if (!keysPop.hidden) setKeys(false); else if (cropEdit) cancelCrop(); else if (story) { stopStory(); v.pause(); } else if (inMark != null) { inMark = null; renderTL(); renderMarks(); say('Start mark cleared'); } },
    '?': () => setKeys(keysPop.hidden)
  };
  if (k === 'Enter' && !cropEdit) return;
  if (map[k]) { e.preventDefault(); map[k](); }
});
const ph = $('ph'), pend = $('pend');
function loop() {
  const t = want ?? v.currentTime, d = dur();
  ph.style.left = (clamp(t / d, 0, 1) * 100) + '%';
  $('time').innerHTML = '<b>' + fmt(t) + '</b> / ' + fmt(d);
  if (inMark != null && hasClip()) { const a = Math.min(inMark, t), b = Math.max(inMark, t); pend.hidden = false; pend.style.left = (a / d * 100) + '%'; pend.style.width = (Math.max(b - a, .001) / d * 100) + '%'; } else pend.hidden = true;
  if (stopAt != null && !v.paused && v.currentTime >= stopAt - .04) {
    if (story) { story.i++; stepStory(); } else { v.pause(); stopAt = null; }
  }
  if (!cropEdit) {
    const ps = partsOf(cur), sp = findPart(sel);
    const p = (sp && keyOf(sp.id) === cur && t >= sp.a - .02 && t <= sp.b + .02) ? sp : ps.find(x => t >= x.a && t <= x.b);
    setTransform(p && p.crop ? p.crop : null);
  }
  requestAnimationFrame(loop);
}

startup();
ppIcon();
requestAnimationFrame(loop);
}
