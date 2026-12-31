/**
 * TV — server TV Panel Satpol PP Kab. Sumedang (Cloudflare Worker "tv", tv.ppud.my.id).
 *
 * Terpisah dari Worker "ppud". Memakai database D1 yang sama ("ppud"), tetapi:
 *   - tabel milik sendiri berawalan tv_
 *   - tabel "salinan" dan "terkini" HANYA DIBACA (data kasus dan kalender dari dashboard)
 *
 * Panel  : masuk memakai token login dashboard (diperiksa ke Apps Script, aksi cekToken); hanya Admin & Admin Utama.
 * TV     : punya id + rahasia sendiri. Baru aktif setelah kode 6 angka di layarnya didaftarkan lewat panel.
 * Ke TV  : tidak pernah dikirim nama pelapor/pelanggar, HP/WA, NIK, uraian, ringkasan, atau alamat.
 */
const DASHBOARD_API = 'https://script.google.com/macros/s/AKfycbyqhP4Fw0-v4nlVlRn4CjpoiQLfL_rB4mW51B24AXBqShoNvH_M-rZ_8siAGlut5vsN/exec';
const ASAL_IZIN = ['https://ppud.my.id', 'https://www.ppud.my.id'];
const AKSES_MS = 3600e3, CEK_MS = 10 * 60e3, KODE_MS = 15 * 60e3;
const TUNGGU_MS = 25e3, JEDA_MS = 1700;                    // TV menunggu perintah paling lama 25 detik per permintaan
const SKEMA = [
  'CREATE TABLE IF NOT EXISTS tv_alat (id TEXT PRIMARY KEY, rahasia TEXT NOT NULL, nama TEXT, kode TEXT, kode_sampai INTEGER, aktif INTEGER NOT NULL DEFAULT 0, dibuat INTEGER NOT NULL, dilihat INTEGER, status TEXT, atur TEXT, versi INTEGER NOT NULL DEFAULT 1)',
  'CREATE TABLE IF NOT EXISTS tv_umum (kunci TEXT PRIMARY KEY, isi TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tv_perintah (id INTEGER PRIMARY KEY AUTOINCREMENT, tv TEXT NOT NULL, isi TEXT NOT NULL, waktu INTEGER NOT NULL, sampai INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS tv_perintah_tv ON tv_perintah (tv, id)',
  'CREATE TABLE IF NOT EXISTS tv_akses (kunci TEXT PRIMARY KEY, username TEXT, nama TEXT, peran TEXT, token TEXT, cek INTEGER, sampai INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tv_data (id INTEGER PRIMARY KEY, sumber INTEGER NOT NULL, hari TEXT NOT NULL, waktu INTEGER NOT NULL, dicoba INTEGER NOT NULL, isi TEXT)',
  'CREATE TABLE IF NOT EXISTS tv_catat (waktu INTEGER NOT NULL, username TEXT, aksi TEXT)'
];
export const ISI = ['ringkas', 'peta', 'foto', 'agenda'];
export const ATUR_AWAL = { isi: ISI.map(k => ({ k, on: k === 'ringkas' || k === 'peta', d: 30 })), usaha: true, titik: true, judul: 'Satuan Polisi Pamong Praja', sub: 'Kabupaten Sumedang',
  warna: 0, malam: false, logo: true, jam: true, baris: true, umum: '', auto: true, cctv: false, jad: [] };
const UMUM_AWAL = { per: [], patroli: { n: [0, 0, 0, 0], tgl: '' }, media: [], folder: '', agendaRahasia: false };
let SKEMA_OK = false; const LAJU = new Map();

export default {
  async fetch(req, env, ctx) {
    const asal = req.headers.get('Origin') || '', cors = corsUntuk(asal);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method === 'GET') return json({ ok: true, app: 'TV Satpol PP' }, 200, cors);
    if (req.method !== 'POST') return json({ ok: false, error: 'Metode tidak didukung.' }, 405, cors);
    let d;
    try { const t = await req.text(); if (t.length > 300000) throw 0; d = JSON.parse(t || '{}'); } catch (e) { return json({ ok: false, error: 'Data tidak valid.' }, 400, cors); }
    try {
      if (!SKEMA_OK) { await env.DB.batch(SKEMA.map(q => env.DB.prepare(q))); SKEMA_OK = true; }
      const A = AKSI[d.action];
      if (!A) throw galat('Aksi tidak dikenal.', 400);
      if (d.action.charAt(0) === 'p' && asal && !cors['Access-Control-Allow-Origin']) throw galat('Asal permintaan tidak diizinkan.', 403);
      return json(await A(env, d, req, ctx), 200, cors);
    } catch (e) { return json({ ok: false, error: e.status ? e.message : 'Server TV sedang bermasalah.', ...(e.lain || {}) }, e.status || 500, cors); }
  }
};
function corsUntuk(asal) {
  const h = { 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
  if (ASAL_IZIN.includes(asal) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(asal)) h['Access-Control-Allow-Origin'] = asal;
  return h;
}
function json(o, s, h) { return new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h } }); }
function galat(m, status = 400, lain) { const e = new Error(m); e.status = status; e.lain = lain; return e; }
function laju(req, jenis, maks) {
  const k = jenis + (req.headers.get('CF-Connecting-IP') || 'lokal'), now = Date.now(), l = (LAJU.get(k) || []).filter(t => now - t < 60e3);
  if (l.length >= maks) throw galat('Terlalu banyak permintaan. Coba lagi sebentar.', 429);
  l.push(now); LAJU.set(k, l); if (LAJU.size > 5000) LAJU.clear();
}
const acak = (n, h = 'abcdefghijkmnpqrstuvwxyz23456789') => { const a = crypto.getRandomValues(new Uint8Array(n)); return Array.from(a, x => h[x % h.length]).join(''); };
const sidik = async t => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), x => x.toString(16).padStart(2, '0')).join('');
const teks = (x, n) => String(x ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const angka = (x, a, b, bawaan) => { const n = Math.round(Number(x)); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : bawaan; };
const hariIni = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

/* ===================== PANEL ===================== */
async function cekToken(env, token, aktif) {
  const r = await fetch(env.DASHBOARD_API || DASHBOARD_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'cekToken', token: String(token || ''), aktif: aktif !== false }), redirect: 'follow' });
  try { return await r.json(); } catch (e) { return null; }
}
const boleh = p => p === 'Admin' || p === 'Admin Utama';
async function pMasuk(env, d, req) {
  laju(req, 'm', 20);
  const j = await cekToken(env, d.token);
  if (!j || !j.ok || !j.me) throw galat((j && j.error) || 'Tidak bisa memastikan akun dashboard.', 403, { masuk: true });
  if (j.me.wajibGanti) throw galat('Ganti password dulu di dashboard.', 403, { masuk: true });
  if (!boleh(j.me.peran)) throw galat('Panel TV hanya untuk Admin dan Admin Utama.', 403, { peran: true });
  const kunci = acak(32), now = Date.now();
  await env.DB.batch([env.DB.prepare('DELETE FROM tv_akses WHERE sampai < ?1').bind(now),
    env.DB.prepare('INSERT INTO tv_akses (kunci, username, nama, peran, token, cek, sampai) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(await sidik(kunci), teks(j.me.username, 60), teks(j.me.nama, 80), j.me.peran, '', now, now + AKSES_MS)]);
  return { ok: true, kunci, saya: { nama: j.me.nama, peran: j.me.peran } };
}
/** Izin panel. Token dashboard diperiksa ulang tiap 10 menit, jadi akun yang keluar atau dicabut perannya ikut berhenti. */
async function saya(env, d) {
  const habis = () => galat('Sesi panel berakhir. Masuk lagi lewat dashboard.', 403, { masuk: true });
  if (!/^[a-z2-9]{32}$/.test(String(d.kunci || ''))) throw habis();
  const h = await sidik(d.kunci), now = Date.now(), r = await env.DB.prepare('SELECT username, nama, peran, cek, sampai FROM tv_akses WHERE kunci = ?1').bind(h).first();
  if (!r || r.sampai < now) throw habis();
  if (now - r.cek > CEK_MS) {
    const j = await cekToken(env, d.token, d.aktif).catch(() => null);
    if (j && (!j.ok || !j.me || !boleh(j.me.peran))) { await env.DB.prepare('DELETE FROM tv_akses WHERE kunci = ?1').bind(h).run(); throw habis(); }
    if (j) await env.DB.prepare('UPDATE tv_akses SET cek = ?2, sampai = ?3 WHERE kunci = ?1').bind(h, now, now + AKSES_MS).run();
  }
  return r;
}
const catat = (env, s, aksi) => env.DB.prepare('INSERT INTO tv_catat (waktu, username, aksi) VALUES (?1, ?2, ?3)').bind(Date.now(), s.username, aksi.slice(0, 200));
async function umum(env) {
  const r = await env.DB.prepare('SELECT kunci, isi FROM tv_umum').all(), o = { ...UMUM_AWAL };
  for (const x of r.results || []) if (x.kunci in o) o[x.kunci] = JSON.parse(x.isi);
  return o;
}
const aturDari = r => ({ ...ATUR_AWAL, ...JSON.parse(r.atur || '{}') });
async function pBaca(env, d) {
  const s = await saya(env, d);
  const r = await env.DB.prepare('SELECT id, nama, dilihat, status, atur, versi FROM tv_alat WHERE aktif = 1 ORDER BY dibuat').all();
  const now = Date.now(), data = await dataTv(env);
  return { ok: true, saya: { nama: s.nama, peran: s.peran }, umum: await umum(env), data,
    tv: (r.results || []).map(x => ({ id: x.id, nama: x.nama, on: now - (x.dilihat || 0) < 75e3, dilihat: x.dilihat || 0, status: JSON.parse(x.status || '{}'), atur: aturDari(x), versi: x.versi })) };
}
async function pDaftar(env, d) {
  const s = await saya(env, d), kode = String(d.kode || '').replace(/\D/g, ''), nama = teks(d.nama, 40);
  if (kode.length !== 6) throw galat('Kode di layar TV terdiri dari 6 angka.');
  if (nama.length < 2) throw galat('Isi nama TV, misalnya TV Ruang Humas.');
  const r = await env.DB.prepare('SELECT id FROM tv_alat WHERE kode = ?1 AND aktif = 0 AND kode_sampai > ?2').bind(kode, Date.now()).first();
  if (!r) throw galat('Kode tidak ditemukan atau sudah kedaluwarsa. Lihat lagi kode di layar TV.');
  await env.DB.batch([env.DB.prepare('UPDATE tv_alat SET aktif = 1, nama = ?2, kode = NULL, versi = versi + 1 WHERE id = ?1').bind(r.id, nama), catat(env, s, 'Mendaftarkan ' + nama)]);
  return { ok: true, id: r.id };
}
export function rapikanAtur(a) {
  a = a && typeof a === 'object' ? a : {};
  const lihat = new Set(), isi = (Array.isArray(a.isi) ? a.isi : []).filter(x => x && ISI.includes(x.k) && !lihat.has(x.k) && lihat.add(x.k)).map(x => ({ k: x.k, on: !!x.on, d: angka(x.d, 5, 3600, 30) }));
  ISI.forEach(k => { if (!lihat.has(k)) isi.push({ k, on: false, d: 30 }); });
  const b = k => a[k] === undefined ? ATUR_AWAL[k] : !!a[k];
  return { isi, usaha: b('usaha'), titik: b('titik'), judul: teks(a.judul, 36) || ATUR_AWAL.judul, sub: teks(a.sub, 52), warna: angka(a.warna, 0, 2, 0), malam: b('malam'), logo: b('logo'), jam: b('jam'), baris: b('baris'),
    umum: teks(a.umum, 160), auto: b('auto'), cctv: b('cctv'),
    jad: (Array.isArray(a.jad) ? a.jad : []).slice(0, 60).filter(x => x && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.j)).map(x => ({ id: teks(x.id, 20) || acak(8), j: x.j, h: /^(kerja|tiap|[0-6])$/.test(String(x.h)) ? String(x.h) : 'kerja', a: rapikanPerintah(x.a, true), n: teks(x.n, 60), on: x.on !== false })) };
}
async function pTv(env, d) {
  const s = await saya(env, d), r = await env.DB.prepare('SELECT nama, atur FROM tv_alat WHERE id = ?1 AND aktif = 1').bind(String(d.id || '')).first();
  if (!r) throw galat('TV tidak ditemukan.');
  const atur = rapikanAtur({ ...aturDari(r), ...(d.atur || {}) }), nama = d.nama === undefined ? r.nama : teks(d.nama, 40) || r.nama;
  await env.DB.batch([env.DB.prepare('UPDATE tv_alat SET atur = ?2, nama = ?3, versi = versi + 1 WHERE id = ?1').bind(d.id, JSON.stringify(atur), nama), catat(env, s, 'Mengubah ' + nama + ': ' + Object.keys(d.atur || { nama: 1 }).join(', '))]);
  return { ok: true, atur };
}
async function pHapus(env, d) {
  const s = await saya(env, d), r = await env.DB.prepare('SELECT nama FROM tv_alat WHERE id = ?1 AND aktif = 1').bind(String(d.id || '')).first();
  if (!r) throw galat('TV tidak ditemukan.');
  await env.DB.batch([env.DB.prepare('DELETE FROM tv_alat WHERE id = ?1').bind(d.id), env.DB.prepare('DELETE FROM tv_perintah WHERE tv = ?1').bind(d.id), catat(env, s, 'Melepas ' + r.nama)]);
  return { ok: true };
}
const SUARA = ['tanpa', 'bel', 'baca', 'belbaca', 'sirene', 'file'], ID_DRIVE = /^[\w-]{20,90}$/;
const rapikanPer = p => ({ id: teks(p.id, 20) || acak(8), nama: teks(p.nama, 28), teks: teks(p.teks, 160), ke: teks(p.ke, 40) || 'semua', penuh: angka(p.penuh, 0, 2, 1), warna: angka(p.warna, 0, 2, 0),
  suara: SUARA.includes(p.suara) ? p.suara : 'bel', vol: angka(p.vol, 0, 100, 50), lama: angka(p.lama, 0, 3600, 30), ulang: angka(p.ulang, 1, 5, 1), audio: ID_DRIVE.test(p.audio || '') ? p.audio : '', video: ID_DRIVE.test(p.video || '') ? p.video : '' });
const rapikanMedia = m => {
  const jenis = ['audio', 'video', 'foto', 'radio'].includes(m.jenis) ? m.jenis : ''; if (!jenis) return null;
  if (jenis === 'radio') { if (!/^https:\/\/[^\s"'<>]{4,400}$/.test(m.url || '')) return null; return { id: teks(m.id, 20) || 'r' + acak(8), nama: teks(m.nama, 80) || 'Radio', jenis, url: m.url }; }
  return ID_DRIVE.test(m.id || '') ? { id: m.id, nama: teks(m.nama, 120) || 'Tanpa nama', jenis } : null;
};
async function pUmum(env, d) {
  const s = await saya(env, d); let v; const x = d.isi, b = String(d.bagian || '');
  if (b === 'per') v = (Array.isArray(x) ? x : []).slice(0, 60).map(rapikanPer).filter(p => p.nama && (p.teks || p.penuh === 2));
  else if (b === 'patroli') v = { n: [0, 1, 2, 3].map(i => angka(x && x.n && x.n[i], 0, 99999, 0)), tgl: hariIni() };
  else if (b === 'media') { const l = new Set(); v = (Array.isArray(x) ? x : []).slice(0, 300).map(rapikanMedia).filter(m => m && !l.has(m.id) && l.add(m.id)); }
  else if (b === 'folder') { v = (String(x || '').match(/[\w-]{20,90}/) || [''])[0]; if (x && !v) throw galat('Tautan folder Drive tidak dikenali.'); }
  else if (b === 'agendaRahasia') v = !!x;
  else throw galat('Bagian tidak dikenal.');
  await simpanUmum(env, b, v, catat(env, s, 'Mengubah ' + b));
  if (b === 'agendaRahasia') await env.DB.prepare("UPDATE tv_data SET hari = ''").run();
  return { ok: true, isi: v };
}
const simpanUmum = (env, kunci, v, ...lain) => env.DB.batch([env.DB.prepare('INSERT INTO tv_umum (kunci, isi) VALUES (?1, ?2) ON CONFLICT (kunci) DO UPDATE SET isi = excluded.isi').bind(kunci, JSON.stringify(v)),
  env.DB.prepare('UPDATE tv_alat SET versi = versi + 1'), ...lain]);

/* Perintah ke TV. Nilai = lama berlaku (ms) bila TV sedang offline. Pengumuman tidak ditunda supaya tidak muncul terlambat. */
const BERLAKU = { siar: 45e3, henti: 45e3, cctv: 45e3, lewat: 45e3, tautan: 45e3, main: 45e3, jeda: 12 * 3600e3, putar: 12 * 3600e3, gelap: 12 * 3600e3, vol: 12 * 3600e3, ulang: 12 * 3600e3 };
export function rapikanPerintah(p, jadwal) {
  const j = String(p && p.jenis || ''); if (!BERLAKU[j]) throw galat('Perintah tidak dikenal.');
  const o = { jenis: j };
  if (j === 'siar') { if (jadwal || p.per) { o.per = teks(p.per, 20); if (!o.per) throw galat('Pilih perintahnya dulu.'); } else { o.p = rapikanPer({ ...p.p, nama: (p.p && p.p.nama) || 'Pengumuman' }); if (!o.p.teks && !o.p.video) throw galat('Isi pengumumannya kosong.'); } }
  if (j === 'vol') o.n = angka(p.n, 0, 100, 30);
  if (j === 'main') o.lagu = teks(p.lagu, 90);
  if (j === 'cctv') o.lama = angka(p.lama, 10, 3600, 120);
  if (j === 'lewat') o.k = ISI.includes(p.k) ? p.k : '';
  if (j === 'tautan') { let u; try { u = new URL(String(p.url)); } catch (e) {} if (!u || u.protocol !== 'https:' || !/^((www|m)\.youtube\.com|youtube\.com|youtu\.be|open\.spotify\.com)$/.test(u.hostname)) throw galat('Hanya tautan YouTube atau Spotify yang bisa dibuka.'); o.url = u.href.slice(0, 500); }
  return o;
}
async function pKirim(env, d) {
  const s = await saya(env, d), p = rapikanPerintah(d.perintah), now = Date.now();
  const r = await env.DB.prepare('SELECT id, nama, dilihat, atur FROM tv_alat WHERE aktif = 1').all();
  const l = (r.results || []).filter(t => d.ke === 'semua' || (Array.isArray(d.ke) ? d.ke.includes(t.id) : d.ke === t.id));
  if (!l.length) throw galat('TV tujuan tidak ditemukan.');
  if (p.jenis === 'cctv' && !l.some(t => aturDari(t).cctv)) throw galat('TV ini belum ditandai tersambung kabel CCTV.');
  const kirim = l.filter(t => p.jenis !== 'cctv' || aturDari(t).cctv);
  await env.DB.batch([env.DB.prepare('DELETE FROM tv_perintah WHERE sampai < ?1').bind(now - 3600e3),
    ...kirim.map(t => env.DB.prepare('INSERT INTO tv_perintah (tv, isi, waktu, sampai) VALUES (?1, ?2, ?3, ?4)').bind(t.id, JSON.stringify(p), now, now + BERLAKU[p.jenis])),
    catat(env, s, 'Perintah ' + p.jenis + ' ke ' + kirim.map(t => t.nama).join(', '))]);
  const on = kirim.filter(t => now - (t.dilihat || 0) < 75e3).length;
  return { ok: true, online: on, offline: kirim.length - on, menunggu: BERLAKU[p.jenis] > 60e3 };
}
/** Baca daftar berkas dari folder Drive yang dibuka lewat tautan. */
export function uraiFolder(html) {
  const out = [], re = /id="entry-([\w-]{20,90})"[\s\S]*?class="flip-entry-title"[^>]*>([^<]*)</g; let m;
  const buka = t => t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  while ((m = re.exec(html))) {
    const nama = buka(m[2]), e = (nama.match(/\.(\w+)$/) || [])[1], x = String(e || '').toLowerCase();
    const jenis = ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac'].includes(x) ? 'audio' : ['mp4', 'webm', 'mkv', 'mov'].includes(x) ? 'video' : ['jpg', 'jpeg', 'png', 'webp'].includes(x) ? 'foto' : '';
    if (jenis) out.push({ id: m[1], nama: nama.replace(/\.\w+$/, ''), jenis });
  }
  return out;
}
async function pFolder(env, d, req) {
  const s = await saya(env, d); laju(req, 'f', 10);
  const u = await umum(env); if (!u.folder) throw galat('Isi tautan folder Drive dulu.');
  const r = await fetch('https://drive.google.com/embeddedfolderview?id=' + u.folder, { redirect: 'follow' }), h = r.ok ? await r.text() : '';
  if (!r.ok || !/flip-|folder/i.test(h)) throw galat('Folder Drive tidak bisa dibaca. Pastikan aksesnya "Siapa saja yang memiliki link".');
  const baru = uraiFolder(h).map(rapikanMedia).filter(Boolean).sort((a, b) => a.nama.localeCompare(b.nama, 'id')), v = [...baru, ...u.media.filter(m => m.jenis === 'radio')].slice(0, 300);
  await simpanUmum(env, 'media', v, catat(env, s, 'Menyegarkan folder Drive, ' + baru.length + ' berkas'));
  return { ok: true, media: v, jumlah: baru.length };
}

/* ===================== DATA UNTUK TV ===================== */
/** Ambil satu larik dari JSON salinan tanpa mengurai seluruhnya (hemat waktu CPU Worker). */
export function potong(isi, kunci, berikut) {
  const a = isi.indexOf('"' + kunci + '":['); if (a < 0) return [];
  const b = isi.indexOf('],"' + berikut + '":', a);
  try { return b > 0 ? JSON.parse(isi.slice(a + kunci.length + 3, b + 1)) : JSON.parse(isi)[kunci] || []; } catch (e) { return JSON.parse(isi)[kunci] || []; }
}
export function ringkasData(isi, hari, rahasia) {
  const bulan = hari.slice(0, 7), kasus = potong(isi, 'kasus', 'riwayat').filter(k => !k.arsip), jalan = kasus.filter(k => k.status !== 'Selesai');
  const kec = {}; jalan.forEach(k => { const n = k.kecamatan || 'Lainnya'; kec[n] = (kec[n] || 0) + 1; });
  const ang = x => { const n = Number(x); return x === '' || x == null || !Number.isFinite(n) ? null : n; };
  return { berjalan: jalan.length, selesai: kasus.filter(k => k.status === 'Selesai' && String(k.tanggalSelesai).slice(0, 7) === bulan).length,
    aduan: potong(isi, 'aduan', 'kasus').filter(a => String(a.waktu).slice(0, 7) === bulan).length,
    kec: Object.entries(kec).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id')),
    kasus: jalan.sort((a, b) => String(b.tanggalDibuka).localeCompare(String(a.tanggalDibuka)) || String(b.no).localeCompare(String(a.no))).slice(0, 200)
      .map(k => ({ no: k.no, kat: k.kategori || 'Lainnya', obj: teks(k.objek, 60), kec: k.kecamatan || '', desa: k.desa || '', tahap: k.tahap || 'Belum ada tahap', lat: ang(k.lat), lng: ang(k.lng) })),
    agenda: potong(isi, 'kegiatan', 'jenisKegiatan').filter(g => g.mulai <= hari && g.selesai >= hari && (rahasia || !/penertiban|patroli|razia|operasi/i.test(g.jenis + ' ' + g.nama)))
      .sort((a, b) => (a.seharian ? '' : a.jamMulai).localeCompare(b.seharian ? '' : b.jamMulai)).slice(0, 6).map(g => ({ j: g.seharian ? '' : g.jamMulai, n: teks(g.nama, 90), l: teks(g.lokasi, 70) })) };
}
async function dataTv(env) {
  const now = Date.now(), hari = hariIni(); let t = null;
  try { t = await env.DB.prepare("SELECT versi, jumlah, waktu FROM terkini WHERE jenis = 'data' AND varian = 'A'").first(); } catch (e) {}
  const lama = await env.DB.prepare('SELECT sumber, hari, waktu, dicoba, isi FROM tv_data WHERE id = 1').first();
  const kini = lama && lama.isi ? { ...JSON.parse(lama.isi), v: lama.sumber + lama.hari, waktu: lama.waktu } : null;
  if (!t || (lama && lama.sumber === t.versi && lama.hari === hari) || (lama && lama.hari === hari && now - lama.dicoba < 20e3)) return kini;
  await env.DB.prepare("INSERT INTO tv_data (id, sumber, hari, waktu, dicoba) VALUES (1, 0, '', 0, ?1) ON CONFLICT (id) DO UPDATE SET dicoba = excluded.dicoba").bind(now).run();
  const r = await env.DB.prepare("SELECT isi FROM salinan WHERE jenis = 'data' AND varian = 'A' AND versi = ?1 ORDER BY potong").bind(t.versi).all(), p = r.results || [];
  if (p.length !== t.jumlah) return kini;
  const a = await env.DB.prepare("SELECT isi FROM tv_umum WHERE kunci = 'agendaRahasia'").first();
  const o = ringkasData(p.map(x => x.isi).join(''), hari, !!(a && JSON.parse(a.isi)));
  await env.DB.prepare('UPDATE tv_data SET sumber = ?1, hari = ?2, waktu = ?3, isi = ?4 WHERE id = 1').bind(t.versi, hari, t.waktu, JSON.stringify(o)).run();
  return { ...o, v: t.versi + hari, waktu: t.waktu };
}
/** Sesuaikan dengan pilihan TV itu: yang dimatikan tidak ikut dikirim, bukan sekadar disembunyikan. */
export function saringData(d, a) {
  if (!d) return null;
  return { ...d, agenda: a.isi.some(x => x.on && x.k === 'agenda') ? d.agenda : [], kasus: d.kasus.map(k => { const o = { ...k }; if (!a.usaha) delete o.obj; if (!a.titik) { delete o.lat; delete o.lng; } return o; }) };
}

/* ===================== TV ===================== */
const kodeBaru = async env => { for (let i = 0; i < 6; i++) { const k = acak(6, '0123456789'); if (!await env.DB.prepare('SELECT 1 AS x FROM tv_alat WHERE kode = ?1').bind(k).first()) return k; } throw galat('Coba lagi.', 503); };
async function tvBaru(env, d, req) {
  laju(req, 'b', 6);
  const id = acak(16), rahasia = acak(40), kode = await kodeBaru(env), now = Date.now();
  await env.DB.batch([env.DB.prepare('DELETE FROM tv_alat WHERE aktif = 0 AND dibuat < ?1').bind(now - 86400e3 * 2),
    env.DB.prepare('INSERT INTO tv_alat (id, rahasia, kode, kode_sampai, dibuat, dilihat) VALUES (?1, ?2, ?3, ?4, ?5, ?5)').bind(id, await sidik(rahasia), kode, now + KODE_MS, now)]);
  return { ok: true, id, rahasia, kode };
}
async function tvTanya(env, d) {
  const id = String(d.id || ''), r = await env.DB.prepare('SELECT rahasia, nama, kode, kode_sampai, aktif, atur, versi, dilihat, status FROM tv_alat WHERE id = ?1').bind(id).first();
  if (!r || r.rahasia !== await sidik(String(d.rahasia || ''))) throw galat('TV belum terdaftar.', 403, { lepas: true });
  const now = Date.now();
  if (!r.aktif) {
    let kode = r.kode;
    if (r.kode_sampai < now + 30e3) { kode = await kodeBaru(env); await env.DB.prepare('UPDATE tv_alat SET kode = ?2, kode_sampai = ?3, dibuat = ?4 WHERE id = ?1').bind(id, kode, now + KODE_MS, now).run(); }
    if (d.kode === kode) for (let t = 0; t < 12; t++) { await tidur(env, JEDA_MS); const x = await env.DB.prepare('SELECT aktif FROM tv_alat WHERE id = ?1').bind(id).first(); if (!x || x.aktif) break; }
    return { ok: true, aktif: false, kode };
  }
  const st = JSON.stringify(d.status || {}).slice(0, 3000);
  if (st !== r.status || now - (r.dilihat || 0) > 40e3) await env.DB.prepare('UPDATE tv_alat SET dilihat = ?2, status = ?3 WHERE id = ?1').bind(id, now, st).run();
  const akhir = angka(d.akhir, 0, 1e15, 0), batas = now + (d.cepat ? 0 : TUNGGU_MS); let data = await dataTv(env), x = r, p = [], n = 0;
  for (;;) {
    const q = await env.DB.prepare('SELECT id, isi FROM tv_perintah WHERE tv = ?1 AND id > ?2 AND sampai > ?3 ORDER BY id LIMIT 20').bind(id, akhir, Date.now()).all();
    p = (q.results || []).map(y => ({ id: y.id, ...JSON.parse(y.isi) }));
    if (p.length || x.versi !== d.versi || (data && data.v !== d.dv) || Date.now() + JEDA_MS >= batas || n >= 13) break;
    await tidur(env, JEDA_MS); n++;
    x = await env.DB.prepare('SELECT atur, versi, nama, aktif FROM tv_alat WHERE id = ?1').bind(id).first();
    if (!x || !x.aktif) throw galat('TV sudah dilepas dari panel.', 403, { lepas: true });
    if (n === 6 || n === 12) data = await dataTv(env);
  }
  const o = { ok: true, aktif: true, jam: Date.now(), perintah: p }, ubah = x.versi !== d.versi, a = aturDari(x);
  if (ubah) { const u = await umum(env); Object.assign(o, { versi: x.versi, nama: x.nama, atur: a, umum: { per: u.per, patroli: u.patroli, media: u.media } }); }
  if (data && (ubah || data.v !== d.dv)) { o.dv = data.v; o.data = saringData(data, a); }
  return o;
}
const tidur = (env, ms) => new Promise(r => setTimeout(r, env.UJI_CEPAT ? 5 : ms));
const AKSI = { pMasuk, pBaca, pDaftar, pTv, pHapus, pUmum, pKirim, pFolder, tvBaru, tvTanya };
