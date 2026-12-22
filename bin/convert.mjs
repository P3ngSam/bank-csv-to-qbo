#!/usr/bin/env node
/**
 * bank-csv-to-qbo — Zero-dependency local CLI.
 * Cleans messy bank CSVs, merges overlapping monthly exports, flags/removes duplicates,
 * fixes DD/MM vs MM/DD dates, flips credit-card signs, neutralizes Excel formula injection,
 * and outputs QuickBooks Online (3-col / 4-col CSV), Xero CSV, or OFX 1.02 / .qbo files.
 */

import fs from 'node:fs';
import path from 'node:path';

const MONTH_MAP = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function parseAmountCents(raw) {
  if (raw == null) return null;
  let s = String(raw).replace(/\u00a0/g, ' ').trim();
  if (!s || s === '-' || s === '--') return null;
  let neg = false;
  if (/\bDR\b/i.test(s)) neg = true;
  if (/\bCR\b/i.test(s)) neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/\u2212/g, '-');
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1); }
  if (s.startsWith('-')) { neg = true; s = s.slice(1); } else if (s.startsWith('+')) { s = s.slice(1); }
  s = s.replace(/(?:USD|GBP|EUR|CAD|AUD|C\$|A\$|US\$|[$£€¥]|\bCR\b|\bDR\b|\s)/gi, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,4})?$/.test(s)) return null;
  const val = Number(s);
  if (!Number.isFinite(val)) return null;
  const cents = Math.round(val * 100);
  return neg && cents !== 0 ? -cents : cents;
}

export function normalizeDate(raw, dateOrder = 'mdy') {
  const s = String(raw || '').trim().replace(/,/g, '');
  let m;
  if ((m = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/))) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  if ((m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/))) {
    const a = Number(m[1]); const b = Number(m[2]);
    let yr = m[3]; if (yr.length === 2) yr = Number(yr) > 70 ? `19${yr}` : `20${yr}`;
    if (a > 12 && b <= 12) return `${yr}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`;
    if (b > 12 && a <= 12) return `${yr}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
    return dateOrder === 'dmy'
      ? `${yr}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`
      : `${yr}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`;
  }
  if ((m = s.match(/^([A-Za-z]{3,})\s+(\d{1,2})\s+(\d{4})$/))) {
    const mo = MONTH_MAP[m[1].slice(0, 3).toLowerCase()];
    if (mo) return `${m[3]}-${mo}-${m[2].padStart(2, '0')}`;
  }
  if ((m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/))) {
    const mo = MONTH_MAP[m[2].slice(0, 3).toLowerCase()];
    if (mo) return `${m[3]}-${mo}-${m[1].padStart(2, '0')}`;
  }
  return s;
}

export function detectDelimiter(text) {
  const sample = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 8);
  let best = ','; let bestScore = -1;
  for (const d of [',', ';', '\t']) {
    const counts = sample.map((l) => {
      let c = 0; let q = false;
      for (const ch of l) { if (ch === '"') q = !q; else if (!q && ch === d) c++; }
      return c;
    });
    const nz = counts.filter((c) => c > 0);
    if (!nz.length) continue;
    const score = nz.reduce((a, b) => a + b, 0) / nz.length + (counts.every((c) => c === counts[0]) ? 2 : 0);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const delim = detectDelimiter(clean);
  const rows = []; let row = []; let field = ''; let inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQ) {
      if (ch === '"') { if (clean[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(field.trim()); field = ''; }
    else if (ch === '\r') { /* ignore */ }
    else if (ch === '\n') { row.push(field.trim()); if (row.some((c) => c !== '')) rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function colIdx(headers, res) {
  const norm = headers.map((h) => String(h || '').toLowerCase().trim());
  for (const re of res) { const i = norm.findIndex((h) => re.test(h)); if (i !== -1) return i; }
  return -1;
}

export function convertCsvInputs(files, opts = {}) {
  const dateOrder = opts.dateOrder || 'mdy';
  const flipSign = Boolean(opts.flipSign);
  const dedup = opts.dedup !== false;
  const all = [];
  for (const f of files) {
    const rows = parseCsv(f.text);
    if (rows.length < 2) continue;
    let hi = 0;
    for (let i = 0; i < Math.min(10, rows.length); i++) {
      const d = colIdx(rows[i], [/^posting\s*date$/, /^transaction\s*date$/, /\bdate\b/]);
      const a = colIdx(rows[i], [/^amount$/, /^debit$/, /^credit$/, /withdrawal|deposit|money\s*out|money\s*in/]);
      if (d !== -1 && a !== -1) { hi = i; break; }
    }
    const h = rows[hi];
    const mDate = colIdx(h, [/^posting\s*date$/, /^transaction\s*date$/, /\bdate\b/]);
    const mDesc = colIdx(h, [/^description$/, /^payee$/, /^memo$/, /merchant|narrative|details|name/]);
    const mDeb = colIdx(h, [/^debit$/, /withdrawal|money\s*out|paid\s*out|outflow/]);
    const mCre = colIdx(h, [/^credit$/, /deposit|money\s*in|paid\s*in|inflow/]);
    const mAmt = colIdx(h, [/^amount$/, /^value$/, /net\s*amount/]);
    const mBal = colIdx(h, [/^balance$/, /running\s*balance/]);
    if (mDate === -1 || (mAmt === -1 && mDeb === -1 && mCre === -1)) continue;

    for (let r = hi + 1; r < rows.length; r++) {
      const cells = rows[r];
      const date = normalizeDate(cells[mDate] || '', dateOrder);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const desc = (mDesc !== -1 ? cells[mDesc] || '' : '').replace(/\s+/g, ' ').trim();
      let debitCents = null; let creditCents = null; let amountCents = null;
      if (mDeb !== -1 || mCre !== -1) {
        const d = mDeb !== -1 ? parseAmountCents(cells[mDeb]) : null;
        const c = mCre !== -1 ? parseAmountCents(cells[mCre]) : null;
        if (d != null && d !== 0) debitCents = Math.abs(d);
        if (c != null && c !== 0) creditCents = Math.abs(c);
        if (debitCents != null || creditCents != null) amountCents = (creditCents || 0) - (debitCents || 0);
      }
      if (amountCents == null && mAmt !== -1) {
        amountCents = parseAmountCents(cells[mAmt]);
        if (amountCents != null) { if (amountCents < 0) debitCents = Math.abs(amountCents); else if (amountCents > 0) creditCents = amountCents; }
      }
      if (amountCents == null) continue;
      if (flipSign) { amountCents = -amountCents; const t = debitCents; debitCents = creditCents; creditCents = t; }
      const balCents = mBal !== -1 ? parseAmountCents(cells[mBal]) : null;
      all.push({ date, description: desc, debitCents, creditCents, amountCents, balanceCents: balCents });
    }
  }
  all.sort((a, b) => a.date.localeCompare(b.date));
  const seen = new Set(); let dupCount = 0; const out = [];
  for (const tx of all) {
    const fp = `${tx.date}|${tx.amountCents}|${tx.description.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80)}`;
    if (seen.has(fp)) { dupCount++; if (!dedup) out.push(tx); }
    else { seen.add(fp); out.push(tx); }
  }
  return { transactions: out, totalRaw: all.length, dupCount };
}

const fmtCents = (c) => (c == null ? '' : (c / 100).toFixed(2));
const safeCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const usDate = (iso) => { const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[2]}/${m[3]}/${m[1]}` : iso; };
const ofxEsc = (s) => String(s || '').replace(/[<>&]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 255);

export function formatOutput(txs, format = 'qbo', currency = 'USD') {
  if (format === 'qbo3') {
    return '\uFEFFDate,Description,Amount\r\n' + txs.map((t) => `${usDate(t.date)},${safeCell(t.description)},${fmtCents(t.amountCents)}`).join('\r\n');
  }
  if (format === 'qbo4') {
    return '\uFEFFDate,Description,Credit,Debit\r\n' + txs.map((t) => `${usDate(t.date)},${safeCell(t.description)},${fmtCents(t.creditCents)},${fmtCents(t.debitCents)}`).join('\r\n');
  }
  if (format === 'xero') {
    return '\uFEFF*Date,*Amount,Payee,Description,Reference\r\n' + txs.map((t) => `${t.date},${fmtCents(t.amountCents)},${safeCell(t.description.slice(0, 50))},${safeCell(t.description)},`).join('\r\n');
  }
  const startDt = txs.length ? txs[0].date.replace(/-/g, '') : '20261101';
  const endDt = txs.length ? txs[txs.length - 1].date.replace(/-/g, '') : '20261130';
  const endBal = txs.length ? (txs[txs.length - 1].balanceCents ?? 0) : 0;
  const blocks = txs.map((t, i) => [
    '<STMTTRN>',
    `<TRNTYPE>${t.amountCents < 0 ? 'DEBIT' : 'CREDIT'}`,
    `<DTPOSTED>${t.date.replace(/-/g, '')}120000`,
    `<TRNAMT>${fmtCents(t.amountCents)}`,
    `<FITID>${t.date.replace(/-/g, '')}-${i + 1}-${Math.abs(t.amountCents)}`,
    `<NAME>${ofxEsc(t.description).slice(0, 32)}`,
    `<MEMO>${ofxEsc(t.description)}`,
    '</STMTTRN>',
  ].join('\n')).join('\n');
  return [
    'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252',
    'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
    '<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS>',
    `<DTSERVER>${endDt}120000<LANGUAGE>ENG<INTU.BID>3000</SONRS></SIGNONMSGSRSV1>`,
    '<BANKMSGSRSV1><STMTTRNRS><TRNUID>1001<STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS>',
    `<CURDEF>${currency}<BANKACCTFROM><BANKID>000000000<ACCTID>CHECKING01<ACCTTYPE>CHECKING</BANKACCTFROM>`,
    `<BANKTRANLIST><DTSTART>${startDt}120000<DTEND>${endDt}120000`, blocks, '</BANKTRANLIST>',
    `<LEDGERBAL><BALAMT>${fmtCents(endBal)}<DTASOF>${endDt}120000</LEDGERBAL>`,
    '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
  ].join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const flag = (name, def = null) => { const i = args.indexOf(name); return i !== -1 && args[i + 1] ? args[i + 1] : def; };
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (['--format', '--date', '--currency', '--out'].includes(args[i])) { i++; continue; }
    if (args[i].startsWith('--')) continue;
    files.push(args[i]);
  }
  if (!files.length) {
    console.log('Usage: bank-csv-to-qbo [--format qbo|qbo3|qbo4|xero] [--date mdy|dmy] [--currency USD] [--flip-sign] [--keep-dups] [--out file] <csv1> [csv2 ...]');
    console.log('Browser GUI (0 uploads): https://localstatement.p3ngsam.com/csv-to-qbo/');
    process.exit(2);
  }
  const format = flag('--format', 'qbo');
  const dateOrder = flag('--date', 'mdy');
  const currency = flag('--currency', 'USD').toUpperCase();
  const outFile = flag('--out', null);
  const flipSign = args.includes('--flip-sign');
  const dedup = !args.includes('--keep-dups');

  const inputs = files.map((f) => ({ name: path.basename(f), text: fs.readFileSync(path.resolve(f), 'utf8') }));
  const res = convertCsvInputs(inputs, { dateOrder, flipSign, dedup });
  const payload = formatOutput(res.transactions, format, currency);
  if (outFile) {
    fs.writeFileSync(path.resolve(outFile), payload, 'utf8');
    console.log(`Wrote ${res.transactions.length} row(s) (${res.dupCount} duplicate(s) ${dedup ? 'removed' : 'kept'}) -> ${outFile}`);
  } else {
    process.stdout.write(payload + '\n');
  }
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirect) main();
