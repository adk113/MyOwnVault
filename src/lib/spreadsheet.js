/**
 * 100% offline spreadsheet parser supporting CSV, TSV, and Excel (.xlsx).
 * Runs entirely in the browser with zero external libraries or network calls.
 */

const textDec = new TextDecoder('utf-8');

/** Detect the most likely delimiter in a CSV/TSV file from its first few non-empty lines. */
function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 6);
  const candidates = [',', '\t', ';'];
  let best = ',';
  let bestScore = -1;
  for (const delim of candidates) {
    let cols = 0;
    for (const line of sample) {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === delim && !inQuotes) count++;
      }
      cols += count;
    }
    if (cols > bestScore) {
      bestScore = cols;
      best = delim;
    }
  }
  return bestScore > 0 ? best : ',';
}

/** RFC-4180 compliant CSV/TSV parser -> 2D array of trimmed strings. */
export function parseCsv(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return [];
  const delim = detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

/** Inflate raw DEFLATE bytes using native Web Streams DecompressionStream. */
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support built-in .xlsx decompression. Please save your sheet as .csv and upload.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

/** Minimal ZIP reader using the Central Directory (handles data descriptors safely). */
async function readZipEntries(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (PK\x05\x06) scanning backwards
  let eocd = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid .xlsx file (not a valid ZIP archive).');

  const entryCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const files = new Map();

  let pos = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = textDec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    // Only decompress XML files we actually need for xlsx parsing
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lhNameLen = view.getUint16(localOffset + 26, true);
    const lhExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const compData = bytes.subarray(dataStart, dataStart + compSize);

    let out;
    if (method === 0) out = compData;
    else if (method === 8) out = await inflateRaw(compData);
    else continue;
    files.set(name, textDec.decode(out));
  }
  return files;
}

const decodeXmlEntities = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));

function parseSharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = siRe.exec(xml))) {
    let combined = '';
    let tm;
    tRe.lastIndex = 0;
    while ((tm = tRe.exec(m[1]))) combined += decodeXmlEntities(tm[1]);
    out.push(combined);
  }
  return out;
}

const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function parseDateStyleIndices(stylesXml) {
  const dateStyles = new Set();
  if (!stylesXml) return dateStyles;
  const customDateFmts = new Set();
  const numFmtRe = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]+)"/g;
  let m;
  while ((m = numFmtRe.exec(stylesXml))) {
    const id = Number(m[1]);
    const code = m[2].toLowerCase().replace(/"[^"]*"/g, '');
    if (/[ymd]/.test(code) && !/0\./.test(code)) customDateFmts.add(id);
  }
  const cellXfsMatch = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (cellXfsMatch) {
    const xfRe = /<xf\b([^>]*)\/?>/g;
    let idx = 0;
    let xm;
    while ((xm = xfRe.exec(cellXfsMatch[1]))) {
      const fmtMatch = xm[1].match(/numFmtId="(\d+)"/);
      if (fmtMatch) {
        const fmtId = Number(fmtMatch[1]);
        if (BUILTIN_DATE_FMTS.has(fmtId) || customDateFmts.has(fmtId)) dateStyles.add(idx);
      }
      idx++;
    }
  }
  return dateStyles;
}

function excelSerialToIso(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n < 1 || n > 100000) return String(serial);
  // Excel epoch: 1899-12-30 (accounts for Excel's 1900 leap-year bug)
  const ms = Date.UTC(1899, 11, 30) + Math.round(n) * 86400000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function colRefToIndex(ref) {
  const letters = ref.replace(/\d+$/, '').toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, n - 1);
}

function parseSheetXml(xml, sharedStrings, dateStyles) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const row = [];
    let cm;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const body = cm[2];
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : row.length;
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const styleMatch = attrs.match(/\bs="(\d+)"/);
      const type = typeMatch ? typeMatch[1] : '';
      const styleIdx = styleMatch ? Number(styleMatch[1]) : -1;

      let val = '';
      if (type === 'inlineStr') {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRe.exec(body))) val += decodeXmlEntities(tm[1]);
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        if (vMatch) {
          const raw = decodeXmlEntities(vMatch[1]);
          if (type === 's') val = sharedStrings[Number(raw)] ?? '';
          else if (type === 'b') val = raw === '1' ? 'true' : 'false';
          else if (!type && dateStyles.has(styleIdx) && /^\d+(\.\d+)?$/.test(raw)) val = excelSerialToIso(raw);
          else val = raw;
        }
      }
      row[colIdx] = String(val).trim();
    }
    if (row.some((v) => v !== undefined && v !== '')) {
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      rows.push(row);
    }
  }
  return rows;
}

/** Parse an .xlsx ArrayBuffer -> array of { name, rows } sheets. */
export async function parseXlsx(arrayBuffer) {
  const files = await readZipEntries(arrayBuffer);
  const sharedStrings = parseSharedStrings(files.get('xl/sharedStrings.xml'));
  const dateStyles = parseDateStyleIndices(files.get('xl/styles.xml'));

  // Map relationship IDs -> worksheet file paths
  const relsXml = files.get('xl/_rels/workbook.xml.rels') || '';
  const relMap = new Map();
  const relRe = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g;
  let m;
  while ((m = relRe.exec(relsXml))) {
    const target = m[2].replace(/^\/+/, '');
    relMap.set(m[1], target.startsWith('xl/') ? target : `xl/${target}`);
  }

  const wbXml = files.get('xl/workbook.xml') || '';
  const sheets = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  while ((m = sheetRe.exec(wbXml))) {
    const attrs = m[1];
    const nameMatch = attrs.match(/\bname="([^"]+)"/);
    const ridMatch = attrs.match(/\br:id="([^"]+)"/) || attrs.match(/\bid="([^"]+)"/);
    const path = ridMatch ? relMap.get(ridMatch[1]) : null;
    const xml = path ? files.get(path) : null;
    if (xml) {
      sheets.push({ name: decodeXmlEntities(nameMatch?.[1] || `Sheet ${sheets.length + 1}`), rows: parseSheetXml(xml, sharedStrings, dateStyles) });
    }
  }

  // Fallback if workbook.xml didn't map cleanly
  if (sheets.length === 0) {
    const fallback = files.get('xl/worksheets/sheet1.xml');
    if (!fallback) throw new Error('No worksheet found inside this .xlsx file.');
    sheets.push({ name: 'Sheet1', rows: parseSheetXml(fallback, sharedStrings, dateStyles) });
  }
  return sheets;
}

/** Parse an uploaded File (or { name, buffer/text }) into sheets [{ name, rows }]. */
export async function parseSpreadsheetFile(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xlsx')) {
    const buf = file.arrayBuffer ? await file.arrayBuffer() : file.buffer;
    return parseXlsx(buf);
  }
  if (name.endsWith('.xls')) {
    throw new Error('Legacy .xls format is not supported offline. Please re-save the file as .xlsx or .csv and upload again.');
  }
  const text = file.text ? await file.text() : file.textContent;
  return [{ name: file.name || 'Sheet1', rows: parseCsv(text) }];
}

/** Format a 2D array as an RFC-4180 CSV string (with UTF-8 BOM for clean Excel opening). */
export function buildCsv(rows) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}
