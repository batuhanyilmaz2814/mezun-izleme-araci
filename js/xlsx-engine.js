/**
 * Mezun Doğrulama Aracı — Çevrimdışı Excel & CSV Motoru (xlsx-engine.js)
 * İnternet bağlantısı veya harici sunucu gerektirmeden tarayıcıda (ve Node.js'de):
 * - .xlsx (OpenXML ZIP + XML) okuma ve yazma
 * - .xls (Binary OLE2 BIFF8, e-Okul HTML Tablo ve XML Spreadsheet 2003) okuma
 * - .csv / .tsv / .txt (UTF-8 ve Türkçe Windows-1254 otomatik algılama, ; / , / Tab ayırıcı) okuma
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XlsxEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ============================================================================
  // 1. YARDIMCI KOD ÇÖZÜCÜLER (UTF-8, Windows-1254, XML Entity)
  // ============================================================================

  const utf8DecoderFatal = new TextDecoder('utf-8', { fatal: true });
  const utf8Decoder = new TextDecoder('utf-8');
  const utf8Encoder = new TextEncoder();

  function decodeSmartText(uint8) {
    if (!uint8 || uint8.length === 0) return '';
    // UTF-8 BOM
    if (uint8.length >= 3 && uint8[0] === 0xEF && uint8[1] === 0xBB && uint8[2] === 0xBF) {
      return utf8Decoder.decode(uint8.subarray(3));
    }
    // UTF-16LE BOM
    if (uint8.length >= 2 && uint8[0] === 0xFF && uint8[1] === 0xFE) {
      return new TextDecoder('utf-16le').decode(uint8.subarray(2));
    }
    // UTF-16BE BOM
    if (uint8.length >= 2 && uint8[0] === 0xFE && uint8[1] === 0xFF) {
      return new TextDecoder('utf-16be').decode(uint8.subarray(2));
    }
    try {
      return utf8DecoderFatal.decode(uint8);
    } catch (_) {
      try {
        return new TextDecoder('windows-1254').decode(uint8);
      } catch (__) {
        return utf8Decoder.decode(uint8);
      }
    }
  }

  function decodeXmlEntities(str) {
    if (!str) return '';
    let out = str;
    if (out.indexOf('&') !== -1) {
      out = out
        .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
          return String.fromCodePoint(parseInt(hex, 16));
        })
        .replace(/&#(\d+);/g, function (_, dec) {
          return String.fromCodePoint(parseInt(dec, 10));
        })
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
    }
    // OpenXML kaçış dizileri (_x000D_ vb.)
    if (out.indexOf('_x') !== -1) {
      out = out.replace(/_x([0-9a-fA-F]{4})_/g, function (_, hex) {
        const code = parseInt(hex, 16);
        return code === 0x000D ? '' : String.fromCharCode(code);
      });
    }
    return out;
  }

  function escapeXml(val) {
    const s = String(val == null ? '' : val);
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }

  function colLettersToIndex(letters) {
    let col = 0;
    for (let i = 0; i < letters.length; i++) {
      col = col * 26 + (letters.charCodeAt(i) - 64);
    }
    return col - 1;
  }

  function indexToColLetters(index) {
    let n = index + 1;
    let s = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function getAttr(tagStr, attrName) {
    const re = new RegExp('(?:^|\\s)(?:[a-zA-Z0-9_]+:)?' + attrName + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')');
    const m = re.exec(tagStr);
    if (!m) return null;
    return decodeXmlEntities(m[2] !== undefined ? m[2] : m[3]);
  }

  // ============================================================================
  // 2. ZIP OKUYUCU & DEFLATE ÇÖZÜCÜ (.xlsx için)
  // ============================================================================

  async function inflateRaw(compressed, expectedSize) {
    if (typeof DecompressionStream === 'undefined') {
      // Node.js fallback (eski ortamlar için)
      if (typeof require === 'function') {
        const zlib = require('zlib');
        return new Uint8Array(zlib.inflateRawSync(Buffer.from(compressed)));
      }
      throw new Error('Tarayıcınız DecompressionStream API desteklemiyor. Güncel Chrome, Edge veya Firefox kullanın.');
    }

    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    const chunks = [];
    let totalLen = 0;

    const writePromise = writer.write(compressed).then(function () {
      return writer.close();
    }).catch(function () {
      // Bazı ZIP üreticileri deflate bloğu sonrasına fazladan padding byte koyabilir
    });

    try {
      while (true) {
        const res = await reader.read();
        if (res.done) break;
        chunks.push(res.value);
        totalLen += res.value.byteLength;
      }
    } catch (err) {
      if (!expectedSize || totalLen < expectedSize) {
        throw err;
      }
    }
    await writePromise;

    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return out;
  }

  async function unzipEntries(uint8) {
    const view = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
    // End of Central Directory (EOCD: 0x06054b50) imzasını sondan ara
    let eocdPos = -1;
    const minSearch = Math.max(0, uint8.length - 65558);
    for (let i = uint8.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) {
      throw new Error('Geçersiz .xlsx (ZIP) dosya yapısı.');
    }

    const totalEntries = view.getUint16(eocdPos + 10, true);
    const cdOffset = view.getUint32(eocdPos + 16, true);

    const files = Object.create(null);
    let ptr = cdOffset;

    for (let i = 0; i < totalEntries && ptr + 46 <= uint8.length; i++) {
      const sig = view.getUint32(ptr, true);
      if (sig !== 0x02014b50) break;

      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const uncompSize = view.getUint32(ptr + 24, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const rawName = utf8Decoder.decode(uint8.subarray(ptr + 46, ptr + 46 + nameLen));
      const cleanName = rawName.replace(/^\/+/, '');
      ptr += 46 + nameLen + extraLen + commentLen;

      if (cleanName.endsWith('/')) continue;

      if (localHeaderOffset + 30 > uint8.length) continue;
      const localSig = view.getUint32(localHeaderOffset, true);
      if (localSig !== 0x04034b50) continue;

      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = uint8.subarray(dataStart, dataStart + compSize);

      if (method === 0) {
        files[cleanName] = slice;
      } else if (method === 8) {
        files[cleanName] = await inflateRaw(slice, uncompSize);
      } else {
        throw new Error('Desteklenmeyen ZIP sıkıştırma yöntemi: ' + method);
      }
    }

    return files;
  }

  // ============================================================================
  // 3. .XLSX PARSER (Paylaşımlı Dizgiler, Stiller, Çalışma Sayfaları)
  // ============================================================================

  function parseSharedStrings(xml) {
    const strings = [];
    if (!xml) return strings;
    const siRegex = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g;
    let m;
    while ((m = siRegex.exec(xml)) !== null) {
      // Fonetik <rPh> bloklarını çıkar
      const body = m[1].replace(/<(?:\w+:)?rPh\b[^>]*>[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
      const tRegex = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g;
      let tm;
      let text = '';
      while ((tm = tRegex.exec(body)) !== null) {
        text += decodeXmlEntities(tm[1]);
      }
      strings.push(text);
    }
    return strings;
  }

  function parseDateStyleIndices(stylesXml) {
    const dateXfSet = new Set();
    if (!stylesXml) return dateXfSet;

    const customDateNumFmts = new Set();
    const numFmtRegex = /<(?:\w+:)?numFmt\b([^>]*)\/?>/g;
    let m;
    while ((m = numFmtRegex.exec(stylesXml)) !== null) {
      const idStr = getAttr(m[1], 'numFmtId');
      const code = getAttr(m[1], 'formatCode') || '';
      if (!idStr) continue;
      const id = parseInt(idStr, 10);
      // Tırnak içi ve köşeli parantez ifadelerini temizleyip tarih belirteçlerini kontrol et
      const stripped = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').toLowerCase();
      if (/[dmy]/.test(stripped) && !/[#0]/.test(stripped)) {
        customDateNumFmts.add(id);
      }
    }

    const cellXfsMatch = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(stylesXml);
    if (!cellXfsMatch) return dateXfSet;

    const xfRegex = /<(?:\w+:)?xf\b([^>]*)(?:\/>|>[\s\S]*?<\/(?:\w+:)?xf>)/g;
    let idx = 0;
    let xm;
    while ((xm = xfRegex.exec(cellXfsMatch[1])) !== null) {
      const numFmtStr = getAttr(xm[1], 'numFmtId');
      if (numFmtStr !== null) {
        const fmtId = parseInt(numFmtStr, 10);
        const isBuiltInDate =
          (fmtId >= 14 && fmtId <= 22) ||
          (fmtId >= 27 && fmtId <= 36) ||
          (fmtId >= 45 && fmtId <= 47);
        if (isBuiltInDate || customDateNumFmts.has(fmtId)) {
          dateXfSet.add(idx);
        }
      }
      idx++;
    }
    return dateXfSet;
  }

  function excelSerialToDateStr(serial) {
    // 1900 artık yıl hatası düzeltmesi (serial >= 60)
    const days = Math.floor(serial);
    const utcDays = days > 59 ? days - 25569 : days - 25568;
    const d = new Date(utcDays * 86400 * 1000);
    if (isNaN(d.getTime())) return String(serial);
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    return dd + '.' + mm + '.' + yyyy;
  }

  function formatNumericXmlValue(rawV, isDateCell) {
    const trimmed = rawV.trim();
    if (!trimmed) return '';
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return trimmed;

    // Tarih hücresi ise ve makul tarih aralığındaysa (1900 - 2150 -> 1..91313)
    // 11 haneli TC Kimlik numaraları (~10^10) bu aralığın çok dışındadır, asla tarihe dönüşmez!
    if (isDateCell && num >= 1 && num <= 95000) {
      return excelSerialToDateStr(num);
    }

    // Bilimsel gösterim veya.0 uzantılı tam sayıları (örn. TC No: 1.2345678902E10 veya 12345678902.0) tam sayı dizgesine çevir
    if (/^[+-]?\d+$/.test(trimmed)) {
      return trimmed.replace(/^\+/, '');
    }
    if (Number.isInteger(num) && Math.abs(num) < Number.MAX_SAFE_INTEGER) {
      return String(num);
    }
    return String(num);
  }

  function parseWorksheetXml(xml, sharedStrings, dateXfSet) {
    const rows = [];
    const rowRegex = /<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g;
    let rm;
    let currentRowIdx = 0;

    while ((rm = rowRegex.exec(xml)) !== null) {
      const rowAttrs = rm[1];
      const rowBody = rm[2];
      const rAttr = getAttr(rowAttrs, 'r');
      if (rAttr) {
        const parsedRow = parseInt(rAttr, 10) - 1;
        if (parsedRow >= 0) currentRowIdx = parsedRow;
      }

      while (rows.length < currentRowIdx) {
        rows.push([]);
      }

      const rowArr = [];
      let nextColIdx = 0;

      // Hem kendi kendine kapanan <c .../> hem de içerikli <c ...>...</c> hücrelerini yakala
      const cellRegex = /<(?:\w+:)?c\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
      let cm;
      while ((cm = cellRegex.exec(rowBody)) !== null) {
        const cAttrs = cm[1];
        const cBody = cm[2] || '';

        const cellRef = getAttr(cAttrs, 'r');
        let colIdx = nextColIdx;
        if (cellRef) {
          const colMatch = /^([A-Za-z]+)/.exec(cellRef);
          if (colMatch) {
            colIdx = colLettersToIndex(colMatch[1].toUpperCase());
          }
        }
        while (rowArr.length < colIdx) {
          rowArr.push('');
        }

        const cType = getAttr(cAttrs, 't') || '';
        const sAttr = getAttr(cAttrs, 's');
        const styleIdx = sAttr !== null ? parseInt(sAttr, 10) : -1;
        let val = '';

        if (cBody) {
          if (cType === 'inlineStr') {
            const tRegex = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g;
            let tm;
            while ((tm = tRegex.exec(cBody)) !== null) {
              val += decodeXmlEntities(tm[1]);
            }
          } else {
            const vMatch = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(cBody);
            const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
            if (cType === 's') {
              const sIdx = parseInt(rawV, 10);
              val = (sIdx >= 0 && sIdx < sharedStrings.length) ? sharedStrings[sIdx] : '';
            } else if (cType === 'str') {
              val = rawV;
            } else if (cType === 'b') {
              val = rawV === '1' || rawV.toLowerCase() === 'true' ? 'Evet' : 'Hayır';
            } else if (cType === 'e') {
              val = '';
            } else {
              val = formatNumericXmlValue(rawV, dateXfSet.has(styleIdx));
            }
          }
        }

        rowArr[colIdx] = val;
        nextColIdx = colIdx + 1;
      }

      rows[currentRowIdx] = rowArr;
      currentRowIdx++;
    }

    return trimEmptyTrailingRows(rows);
  }

  function findZipFileCaseInsensitive(files, targetPath) {
    if (files[targetPath]) return files[targetPath];
    const lower = targetPath.toLowerCase();
    const keys = Object.keys(files);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return files[keys[i]];
    }
    return null;
  }

  async function readXlsxBuffer(uint8) {
    const files = await unzipEntries(uint8);

    const wbRaw = findZipFileCaseInsensitive(files, 'xl/workbook.xml');
    if (!wbRaw) {
      throw new Error('Excel çalışma kitabı (xl/workbook.xml) bulunamadı.');
    }
    const wbXml = utf8Decoder.decode(wbRaw);

    const relsRaw = findZipFileCaseInsensitive(files, 'xl/_rels/workbook.xml.rels');
    const relsXml = relsRaw ? utf8Decoder.decode(relsRaw) : '';
    const relMap = Object.create(null);

    const relRegex = /<(?:\w+:)?Relationship\b([^>]*)\/?>/g;
    let rm;
    while ((rm = relRegex.exec(relsXml)) !== null) {
      const id = getAttr(rm[1], 'Id');
      const target = getAttr(rm[1], 'Target');
      if (id && target) {
        let normTarget = target.replace(/^\/+/, '');
        if (!normTarget.toLowerCase().startsWith('xl/')) {
          normTarget = 'xl/' + normTarget.replace(/^\.\//, '');
        }
        relMap[id] = normTarget;
      }
    }

    const ssRaw = findZipFileCaseInsensitive(files, 'xl/sharedStrings.xml');
    const sharedStrings = ssRaw ? parseSharedStrings(utf8Decoder.decode(ssRaw)) : [];

    const stylesRaw = findZipFileCaseInsensitive(files, 'xl/styles.xml');
    const dateXfSet = stylesRaw ? parseDateStyleIndices(utf8Decoder.decode(stylesRaw)) : new Set();

    const sheets = [];
    const sheetTagRegex = /<(?:\w+:)?sheet\b([^>]*)\/?>/g;
    let sm;
    let fallbackIndex = 1;
    while ((sm = sheetTagRegex.exec(wbXml)) !== null) {
      const attrs = sm[1];
      const state = getAttr(attrs, 'state');
      if (state === 'veryHidden') continue;

      const name = getAttr(attrs, 'name') || ('Sayfa ' + fallbackIndex);
      const rId = getAttr(attrs, 'id');
      let targetPath = (rId && relMap[rId]) ? relMap[rId] : ('xl/worksheets/sheet' + fallbackIndex + '.xml');
      const sheetBytes = findZipFileCaseInsensitive(files, targetPath);
      fallbackIndex++;

      if (!sheetBytes) continue;
      const sheetXml = utf8Decoder.decode(sheetBytes);
      const rows = parseWorksheetXml(sheetXml, sharedStrings, dateXfSet);
      sheets.push({ name: name, rows: rows });
    }

    return { sheets: sheets };
  }

  // ============================================================================
  // 4. .XLS OKUYUCU (e-Okul HTML Tablosu, XML 2003 ve Binary OLE2 BIFF8)
  // ============================================================================

  function parseHtmlTableToSheets(htmlText) {
    const sheets = [];
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(htmlText, 'text/html');
      const tables = doc.querySelectorAll('table');
      tables.forEach(function (tbl, idx) {
        const grid = [];
        const trs = tbl.querySelectorAll('tr');
        trs.forEach(function (tr, rIdx) {
          if (!grid[rIdx]) grid[rIdx] = [];
          let cIdx = 0;
          const cells = tr.querySelectorAll('th, td');
          cells.forEach(function (cell) {
            while (grid[rIdx][cIdx] !== undefined) cIdx++;
            const val = (cell.textContent || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
            const rowspan = Math.max(1, parseInt(cell.getAttribute('rowspan') || '1', 10));
            const colspan = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10));
            for (let dr = 0; dr < rowspan; dr++) {
              for (let dc = 0; dc < colspan; dc++) {
                if (!grid[rIdx + dr]) grid[rIdx + dr] = [];
                grid[rIdx + dr][cIdx + dc] = (dr === 0 && dc === 0) ? val : '';
              }
            }
            cIdx += colspan;
          });
        });
        const cleaned = trimEmptyTrailingRows(grid);
        if (cleaned.length > 0) {
          sheets.push({ name: 'Tablo ' + (idx + 1), rows: cleaned });
        }
      });
    } else {
      // Node.js ortamı için hafif tablo ayrıştırıcı
      const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
      let tm;
      let idx = 1;
      while ((tm = tableRegex.exec(htmlText)) !== null) {
        const rows = [];
        const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
        let trm;
        while ((trm = trRegex.exec(tm[1])) !== null) {
          const row = [];
          const tdRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
          let tdm;
          while ((tdm = tdRegex.exec(trm[1])) !== null) {
            const stripped = decodeXmlEntities(tdm[1].replace(/<[^>]+>/g, ' '))
              .replace(/\u00A0/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            row.push(stripped);
          }
          rows.push(row);
        }
        const cleaned = trimEmptyTrailingRows(rows);
        if (cleaned.length > 0) {
          sheets.push({ name: 'Tablo ' + idx++, rows: cleaned });
        }
      }
    }
    return { sheets: sheets };
  }

  function parseXmlSpreadsheet2003(xmlText) {
    const sheets = [];
    const wsRegex = /<(?:\w+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Worksheet>/g;
    let wm;
    let idx = 1;
    while ((wm = wsRegex.exec(xmlText)) !== null) {
      const name = getAttr(wm[1], 'Name') || ('Sayfa ' + idx++);
      const rows = [];
      const rowRegex = /<(?:\w+:)?Row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Row>/g;
      let rm;
      let rIdx = 0;
      while ((rm = rowRegex.exec(wm[2])) !== null) {
        const rIndexAttr = getAttr(rm[1], 'Index');
        if (rIndexAttr) rIdx = Math.max(0, parseInt(rIndexAttr, 10) - 1);
        while (rows.length < rIdx) rows.push([]);

        const row = [];
        let cIdx = 0;
        const cellRegex = /<(?:\w+:)?Cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/g;
        let cm;
        while ((cm = cellRegex.exec(rm[2])) !== null) {
          const cIndexAttr = getAttr(cm[1], 'Index');
          if (cIndexAttr) cIdx = Math.max(0, parseInt(cIndexAttr, 10) - 1);
          while (row.length < cIdx) row.push('');
          const body = cm[2] || '';
          const dataMatch = /<(?:\w+:)?Data\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/.exec(body);
          const val = dataMatch ? decodeXmlEntities(dataMatch[1].replace(/<[^>]+>/g, '')) : '';
          row[cIdx] = val.trim();
          cIdx++;
        }
        rows[rIdx] = row;
        rIdx++;
      }
      sheets.push({ name: name, rows: trimEmptyTrailingRows(rows) });
    }
    return { sheets: sheets };
  }

  // Binary OLE2 + BIFF8 (.xls Excel 97-2003) okuyucu
  function readOle2WorkbookStream(uint8) {
    const view = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
    const sectorShift = view.getUint16(30, true);
    const miniSectorShift = view.getUint16(32, true);
    const sectorSize = 1 << sectorShift;
    const miniSectorSize = 1 << miniSectorShift;

    const numFatSectors = view.getUint32(44, true);
    const firstDirSector = view.getUint32(48, true);
    const miniStreamCutoff = view.getUint32(56, true);
    const firstMiniFatSector = view.getUint32(60, true);
    const numMiniFatSectors = view.getUint32(64, true);
    let difatSector = view.getUint32(68, true);
    const numDifatSectors = view.getUint32(72, true);

    function sectorOffset(secId) {
      return (secId + 1) * sectorSize;
    }

    const fatSectors = [];
    for (let i = 0; i < 109 && fatSectors.length < numFatSectors; i++) {
      const s = view.getUint32(76 + i * 4, true);
      if (s < 0xFFFFFFFC) fatSectors.push(s);
    }
    const entriesPerSector = (sectorSize >> 2) - 1;
    for (let d = 0; d < numDifatSectors && difatSector < 0xFFFFFFFC; d++) {
      const base = sectorOffset(difatSector);
      for (let i = 0; i < entriesPerSector && fatSectors.length < numFatSectors; i++) {
        const s = view.getUint32(base + i * 4, true);
        if (s < 0xFFFFFFFC) fatSectors.push(s);
      }
      difatSector = view.getUint32(base + entriesPerSector * 4, true);
    }

    const fat = new Uint32Array(fatSectors.length * (sectorSize >> 2));
    let fatIdx = 0;
    for (let i = 0; i < fatSectors.length; i++) {
      const base = sectorOffset(fatSectors[i]);
      for (let j = 0; j < (sectorSize >> 2); j++) {
        fat[fatIdx++] = (base + j * 4 + 4 <= uint8.length) ? view.getUint32(base + j * 4, true) : 0xFFFFFFFE;
      }
    }

    function readChain(startSec, totalByteLen) {
      const chunks = [];
      let sec = startSec;
      let guard = 0;
      while (sec < 0xFFFFFFFC && guard++ < fat.length + 10) {
        const off = sectorOffset(sec);
        if (off >= uint8.length) break;
        chunks.push(uint8.subarray(off, Math.min(uint8.length, off + sectorSize)));
        sec = fat[sec];
      }
      const total = totalByteLen != null ? totalByteLen : chunks.length * sectorSize;
      const out = new Uint8Array(total);
      let pos = 0;
      for (let i = 0; i < chunks.length && pos < total; i++) {
        const copyLen = Math.min(chunks[i].length, total - pos);
        out.set(chunks[i].subarray(0, copyLen), pos);
        pos += copyLen;
      }
      return out;
    }

    const dirBytes = readChain(firstDirSector, null);
    const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

    let rootStartSec = 0xFFFFFFFE;
    let rootSize = 0;
    let wbEntry = null;

    for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
      const nameByteLen = dirView.getUint16(off + 64, true);
      const objType = dirBytes[off + 66];
      if (objType === 0 || nameByteLen < 2) continue;
      let name = '';
      for (let k = 0; k < nameByteLen - 2; k += 2) {
        name += String.fromCharCode(dirView.getUint16(off + k, true));
      }
      const startSec = dirView.getUint32(off + 116, true);
      const streamSize = dirView.getUint32(off + 120, true);

      if (objType === 5) {
        rootStartSec = startSec;
        rootSize = streamSize;
      } else if (objType === 2) {
        const lower = name.toLowerCase();
        if (lower === 'workbook' || lower === 'book') {
          wbEntry = { startSec: startSec, size: streamSize };
        }
      }
    }

    if (!wbEntry) {
      throw new Error('OLE2 dosyasında Workbook akışı bulunamadı.');
    }

    if (wbEntry.size >= miniStreamCutoff || rootStartSec >= 0xFFFFFFFC) {
      return readChain(wbEntry.startSec, wbEntry.size);
    }

    // MiniStream okuma (küçük .xls dosyaları için)
    const miniStream = readChain(rootStartSec, rootSize);
    const miniFatBytes = readChain(firstMiniFatSector, numMiniFatSectors * sectorSize);
    const miniFatView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    const miniFat = new Uint32Array(miniFatBytes.length >> 2);
    for (let i = 0; i < miniFat.length; i++) {
      miniFat[i] = miniFatView.getUint32(i * 4, true);
    }

    const out = new Uint8Array(wbEntry.size);
    let sec = wbEntry.startSec;
    let pos = 0;
    let guard = 0;
    while (sec < 0xFFFFFFFC && pos < wbEntry.size && guard++ < miniFat.length + 10) {
      const mOff = sec * miniSectorSize;
      const copyLen = Math.min(miniSectorSize, wbEntry.size - pos);
      out.set(miniStream.subarray(mOff, mOff + copyLen), pos);
      pos += copyLen;
      sec = miniFat[sec];
    }
    return out;
  }

  function decodeRkNumber(rk) {
    const isMul100 = (rk & 1) !== 0;
    const isInt = (rk & 2) !== 0;
    let val;
    if (isInt) {
      val = rk >> 2;
    } else {
      const buf = new ArrayBuffer(8);
      const dv = new DataView(buf);
      dv.setUint32(0, 0, true);
      dv.setUint32(4, rk & 0xFFFFFFFC, true);
      val = dv.getFloat64(0, true);
    }
    if (isMul100) val = val / 100;
    return val;
  }

  function parseBiff8Workbook(stream) {
    const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    const records = [];
    let pos = 0;
    while (pos + 4 <= stream.length) {
      const recId = view.getUint16(pos, true);
      const recLen = view.getUint16(pos + 2, true);
      pos += 4;
      if (pos + recLen > stream.length) break;
      records.push({ id: recId, data: stream.subarray(pos, pos + recLen) });
      pos += recLen;
    }

    // SST (Shared String Table: 0x00FC) ve CONTINUE (0x003C) kayıtlarını çöz
    const sst = [];
    for (let i = 0; i < records.length; i++) {
      if (records[i].id !== 0x00FC) continue;
      const blocks = [records[i].data];
      while (i + 1 < records.length && records[i + 1].id === 0x003C) {
        i++;
        blocks.push(records[i].data);
      }

      if (blocks[0].length < 8) break;
      const dv0 = new DataView(blocks[0].buffer, blocks[0].byteOffset, blocks[0].byteLength);
      const uniqueCount = dv0.getUint32(4, true);

      let bIdx = 0;
      let bPos = 8;

      function ensureBytes(n) {
        while (bIdx < blocks.length && bPos >= blocks[bIdx].length) {
          bIdx++;
          bPos = 0;
        }
        return bIdx < blocks.length && (blocks[bIdx].length - bPos) >= n;
      }

      function readU8() {
        ensureBytes(1);
        return blocks[bIdx][bPos++];
      }

      function readU16() {
        if (ensureBytes(2)) {
          const v = blocks[bIdx][bPos] | (blocks[bIdx][bPos + 1] << 8);
          bPos += 2;
          return v;
        }
        const lo = readU8();
        const hi = readU8();
        return lo | (hi << 8);
      }

      function readU32() {
        const lo = readU16();
        const hi = readU16();
        return (lo + hi * 65536) >>> 0;
      }

      function skipBytes(count) {
        let rem = count;
        while (rem > 0 && bIdx < blocks.length) {
          const avail = blocks[bIdx].length - bPos;
          if (avail <= 0) {
            bIdx++;
            bPos = 0;
            continue;
          }
          const step = Math.min(rem, avail);
          bPos += step;
          rem -= step;
        }
      }

      for (let s = 0; s < uniqueCount && bIdx < blocks.length; s++) {
        if (!ensureBytes(3)) break;
        const charCount = readU16();
        const flags = readU8();
        let is16Bit = (flags & 0x01) !== 0;
        const hasExt = (flags & 0x04) !== 0;
        const hasRich = (flags & 0x08) !== 0;

        const richRuns = hasRich ? readU16() : 0;
        const extSize = hasExt ? readU32() : 0;

        let str = '';
        let charsLeft = charCount;
        while (charsLeft > 0 && bIdx < blocks.length) {
          if (bPos >= blocks[bIdx].length) {
            bIdx++;
            if (bIdx >= blocks.length) break;
            // CONTINUE bloğunun ilk byte'ı yeni sıkıştırma bayrağıdır
            const contFlag = blocks[bIdx][0];
            is16Bit = (contFlag & 0x01) !== 0;
            bPos = 1;
          }
          const availBytes = blocks[bIdx].length - bPos;
          const availChars = is16Bit ? Math.floor(availBytes / 2) : availBytes;
          if (availChars <= 0) {
            bIdx++;
            bPos = 0;
            continue;
          }
          const take = Math.min(charsLeft, availChars);
          const blk = blocks[bIdx];
          if (is16Bit) {
            for (let c = 0; c < take; c++) {
              const code = blk[bPos] | (blk[bPos + 1] << 8);
              str += String.fromCharCode(code);
              bPos += 2;
            }
          } else {
            for (let c = 0; c < take; c++) {
              str += String.fromCharCode(blk[bPos++]);
            }
          }
          charsLeft -= take;
        }

        skipBytes(richRuns * 4 + extSize);
        sst.push(str);
      }
    }

    // BOUNDSHEET (0x0085) kayıtlarından sayfa adlarını topla
    const sheetDefs = [];
    for (let i = 0; i < records.length; i++) {
      if (records[i].id !== 0x0085) continue;
      const d = records[i].data;
      if (d.length < 8) continue;
      const sheetType = d[5];
      if (sheetType !== 0) continue; // Sadece çalışma sayfaları (chart/makro hariç)
      const nameLen = d[6];
      const is16 = (d[7] & 0x01) !== 0;
      let name = '';
      if (is16) {
        for (let k = 0; k < nameLen && 8 + k * 2 + 1 < d.length; k++) {
          name += String.fromCharCode(d[8 + k * 2] | (d[8 + k * 2 + 1] << 8));
        }
      } else {
        for (let k = 0; k < nameLen && 8 + k < d.length; k++) {
          name += String.fromCharCode(d[8 + k]);
        }
      }
      sheetDefs.push(name || ('Sayfa ' + (sheetDefs.length + 1)));
    }

    // BOF (0x0809) bloklarını gezerek çalışma sayfalarındaki hücreleri çıkar
    const sheets = [];
    let currentRows = null;
    let sheetCounter = 0;

    function putCell(r, c, val) {
      if (!currentRows || r < 0 || c < 0) return;
      while (currentRows.length <= r) currentRows.push([]);
      while (currentRows[r].length <= c) currentRows[r].push('');
      currentRows[r][c] = val;
    }

    function readShortUnicodeString(d, offset) {
      if (offset + 3 > d.length) return '';
      const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const len = dv.getUint16(offset, true);
      const is16 = (d[offset + 2] & 0x01) !== 0;
      let p = offset + 3;
      let s = '';
      for (let k = 0; k < len && p < d.length; k++) {
        if (is16) {
          if (p + 1 >= d.length) break;
          s += String.fromCharCode(d[p] | (d[p + 1] << 8));
          p += 2;
        } else {
          s += String.fromCharCode(d[p++]);
        }
      }
      return s;
    }

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const d = rec.data;
      if (rec.id === 0x0809 && d.length >= 4) {
        const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
        const substreamType = dv.getUint16(2, true);
        if (substreamType === 0x0010) {
          currentRows = [];
          const sName = sheetDefs[sheetCounter] || ('Sayfa ' + (sheetCounter + 1));
          sheets.push({ name: sName, rows: currentRows });
          sheetCounter++;
        } else {
          currentRows = null;
        }
      } else if (rec.id === 0x000A) {
        currentRows = null;
      } else if (currentRows) {
        const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
        if (rec.id === 0x00FD && d.length >= 10) {
          // LABELSST
          const r = dv.getUint16(0, true);
          const c = dv.getUint16(2, true);
          const sstIdx = dv.getUint32(6, true);
          putCell(r, c, sst[sstIdx] !== undefined ? sst[sstIdx] : '');
        } else if (rec.id === 0x0204 && d.length >= 8) {
          // LABEL
          const r = dv.getUint16(0, true);
          const c = dv.getUint16(2, true);
          putCell(r, c, readShortUnicodeString(d, 6));
        } else if (rec.id === 0x0203 && d.length >= 14) {
          // NUMBER
          const r = dv.getUint16(0, true);
          const c = dv.getUint16(2, true);
          const num = dv.getFloat64(6, true);
          putCell(r, c, Number.isInteger(num) ? String(num) : String(num));
        } else if (rec.id === 0x027E && d.length >= 10) {
          // RK
          const r = dv.getUint16(0, true);
          const c = dv.getUint16(2, true);
          const num = decodeRkNumber(dv.getInt32(6, true));
          putCell(r, c, Number.isInteger(num) ? String(num) : String(num));
        } else if (rec.id === 0x00BD && d.length >= 6) {
          // MULRK
          const r = dv.getUint16(0, true);
          const firstCol = dv.getUint16(2, true);
          const lastCol = dv.getUint16(d.length - 2, true);
          let off = 4;
          for (let c = firstCol; c <= lastCol && off + 6 <= d.length - 2; c++) {
            const num = decodeRkNumber(dv.getInt32(off + 2, true));
            putCell(r, c, Number.isInteger(num) ? String(num) : String(num));
            off += 6;
          }
        } else if (rec.id === 0x0006 && d.length >= 20) {
          // FORMULA
          const r = dv.getUint16(0, true);
          const c = dv.getUint16(2, true);
          if (d[12] === 0xFF && d[13] === 0xFF) {
            if (d[6] === 0x00 && i + 1 < records.length && records[i + 1].id === 0x0207) {
              // STRING (0x0207) kaydı hemen ardından gelir
              i++;
              putCell(r, c, readShortUnicodeString(records[i].data, 0));
            }
          } else {
            const num = dv.getFloat64(6, true);
            if (Number.isFinite(num)) {
              putCell(r, c, Number.isInteger(num) ? String(num) : String(num));
            }
          }
        }
      }
    }

    for (let s = 0; s < sheets.length; s++) {
      sheets[s].rows = trimEmptyTrailingRows(sheets[s].rows);
    }
    return { sheets: sheets };
  }

  // ============================================================================
  // 5. CSV / TSV OKUYUCU
  // ============================================================================

  function detectCsvDelimiter(text) {
    const candidates = [';', ',', '\t', '|'];
    const sampleLines = text.split(/\r?\n/).slice(0, 15).filter(function (l) {
      return l.trim().length > 0;
    });
    if (sampleLines.length === 0) return ';';

    let bestDelim = ';';
    let bestScore = -1;

    for (let d = 0; d < candidates.length; d++) {
      const delim = candidates[d];
      const counts = sampleLines.map(function (line) {
        let inQuotes = false;
        let cnt = 0;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') inQuotes = !inQuotes;
          else if (!inQuotes && ch === delim) cnt++;
        }
        return cnt;
      });
      const minC = Math.min.apply(null, counts);
      const maxC = Math.max.apply(null, counts);
      const sumC = counts.reduce(function (a, b) { return a + b; }, 0);
      if (sumC === 0) continue;
      // Tutarlı sütun sayısı olan ayırıcıya yüksek puan ver
      const consistencyBonus = (minC > 0 && minC === maxC) ? 1000 : (minC > 0 ? 200 : 0);
      const score = consistencyBonus + sumC;
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }
    return bestDelim;
  }

  function parseCsvText(text) {
    const delim = detectCsvDelimiter(text);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < text.length && text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"' && field.length === 0) {
          inQuotes = true;
        } else if (ch === delim) {
          row.push(field.trim());
          field = '';
        } else if (ch === '\r') {
          if (i + 1 < text.length && text[i + 1] === '\n') i++;
          row.push(field.trim());
          rows.push(row);
          row = [];
          field = '';
        } else if (ch === '\n') {
          row.push(field.trim());
          rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      rows.push(row);
    }

    return {
      sheets: [{ name: 'CSV Verisi', rows: trimEmptyTrailingRows(rows) }]
    };
  }

  function trimEmptyTrailingRows(rows) {
    let lastNonEmpty = rows.length - 1;
    while (lastNonEmpty >= 0) {
      const r = rows[lastNonEmpty];
      const hasData = r && r.some(function (c) {
        return c !== null && c !== undefined && String(c).trim() !== '';
      });
      if (hasData) break;
      lastNonEmpty--;
    }
    return rows.slice(0, lastNonEmpty + 1);
  }

  // ============================================================================
  // 6. EVRENSEL DOSYA OKUYUCU GİRİŞ NOKTASI
  // ============================================================================

  async function readWorkbookBuffer(arrayBuffer, fileName) {
    const uint8 = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (uint8.length === 0) {
      throw new Error('Seçilen dosya boş.');
    }

    // 1) ZIP imzası (PK\x03\x04) -> .xlsx
    if (uint8.length >= 4 && uint8[0] === 0x50 && uint8[1] === 0x4B && uint8[2] === 0x03 && uint8[3] === 0x04) {
      return await readXlsxBuffer(uint8);
    }

    // 2) OLE2 Compound Document imzası (D0 CF 11 E0) -> Binary .xls
    if (
      uint8.length >= 8 &&
      uint8[0] === 0xD0 && uint8[1] === 0xCF && uint8[2] === 0x11 && uint8[3] === 0xE0
    ) {
      const wbStream = readOle2WorkbookStream(uint8);
      return parseBiff8Workbook(wbStream);
    }

    // 3) Metin tabanlı içerik (e-Okul HTML .xls, XML Spreadsheet 2003 veya CSV/TSV)
    const text = decodeSmartText(uint8);
    const head = text.slice(0, 2000).trimStart();

    if (/<Worksheet\b/i.test(head) && /<Workbook\b/i.test(head)) {
      return parseXmlSpreadsheet2003(text);
    }
    if (/<table\b/i.test(text) && (/^<!doctype/i.test(head) || /^<html/i.test(head) || /^<meta/i.test(head) || /^<table/i.test(head))) {
      return parseHtmlTableToSheets(text);
    }

    const ext = (fileName || '').toLowerCase();
    if (ext.endsWith('.xls') && /<table\b/i.test(text)) {
      return parseHtmlTableToSheets(text);
    }

    return parseCsvText(text);
  }

  // ============================================================================
  // 7. GERÇEK .XLSX YAZICI (Rapor & Şablon Dışa Aktarımı)
  // ============================================================================

  const CRC32_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZipStore(entryList) {
    // entryList: [{ name: string, data: Uint8Array }]
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (let i = 0; i < entryList.length; i++) {
      const nameBytes = utf8Encoder.encode(entryList[i].name);
      const dataBytes = entryList[i].data;
      const sum = crc32(dataBytes);

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 dosya adı bayrağı
      lv.setUint16(8, 0, true);      // Store (sıkıştırmasız — %100 senkron ve hızlı)
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x21, true);
      lv.setUint32(14, sum, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localChunks.push(localHeader, dataBytes);

      const cdHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, sum, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cdHeader.set(nameBytes, 46);

      centralChunks.push(cdHeader);
      offset += localHeader.length + dataBytes.length;
    }

    let cdSize = 0;
    for (let i = 0; i < centralChunks.length; i++) cdSize += centralChunks[i].length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entryList.length, true);
    ev.setUint16(10, entryList.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + cdSize + 22;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < localChunks.length; i++) {
      out.set(localChunks[i], pos);
      pos += localChunks[i].length;
    }
    for (let i = 0; i < centralChunks.length; i++) {
      out.set(centralChunks[i], pos);
      pos += centralChunks[i].length;
    }
    out.set(eocd, pos);
    return out;
  }

  /**
   * sheets: [{ name: 'Rapor', rows: [[...], [...]], headerRows?: 1 }]
   * Stiller:
   *   s="0": Normal metin (@ formatı, TC No gibi verilerin bozulmasını önler)
   *   s="1": Başlık satırı (Koyu lacivert arka plan, beyaz kalın yazı)
   */
  function writeWorkbookBuffer(sheets) {
    const safeSheets = (sheets && sheets.length > 0) ? sheets : [{ name: 'Sayfa1', rows: [[]] }];

    const contentTypesParts = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    ];

    const wbSheetsXml = [];
    const wbRelsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    ];

    const zipFiles = [];

    for (let idx = 0; idx < safeSheets.length; idx++) {
      const sh = safeSheets[idx];
      const sheetNum = idx + 1;
      const rId = 'rId' + sheetNum;
      const cleanSheetName = String(sh.name || ('Sayfa' + sheetNum))
        .replace(/[\\/?*[\]:]/g, ' ')
        .trim()
        .slice(0, 31) || ('Sayfa' + sheetNum);

      contentTypesParts.push(
        '<Override PartName="/xl/worksheets/sheet' + sheetNum + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      );
      wbSheetsXml.push(
        '<sheet name="' + escapeXml(cleanSheetName) + '" sheetId="' + sheetNum + '" r:id="' + rId + '"/>'
      );
      wbRelsXml.push(
        '<Relationship Id="' + rId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + sheetNum + '.xml"/>'
      );

      const rows = sh.rows || [];
      const headerRowIdx = sh.headerRowIndex !== undefined ? sh.headerRowIndex : 0;

      // Sütun genişliklerini otomatik hesapla
      let maxCols = 0;
      const colWidths = [];
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        if (row.length > maxCols) maxCols = row.length;
        for (let c = 0; c < row.length; c++) {
          const len = String(row[c] == null ? '' : row[c]).length;
          if (!colWidths[c] || len > colWidths[c]) colWidths[c] = len;
        }
      }

      const sheetXmlParts = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      ];

      if (maxCols > 0) {
        sheetXmlParts.push('<cols>');
        for (let c = 0; c < maxCols; c++) {
          const w = Math.min(55, Math.max(12, (colWidths[c] || 10) + 4));
          const colNum = c + 1;
          sheetXmlParts.push('<col min="' + colNum + '" max="' + colNum + '" width="' + w + '" customWidth="1"/>');
        }
        sheetXmlParts.push('</cols>');
      }

      sheetXmlParts.push('<sheetData>');
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r] || [];
        const rNum = r + 1;
        sheetXmlParts.push('<row r="' + rNum + '">');
        for (let c = 0; c < row.length; c++) {
          const val = row[c];
          if (val === null || val === undefined || val === '') continue;
          const ref = indexToColLetters(c) + rNum;
          const styleAttr = (r === headerRowIdx) ? ' s="1"' : ' s="0"';
          // 11 haneli TC Kimlik numaralarının Excel'de bozulmaması için her zaman inlineStr + @ metin stili kullan
          if (typeof val === 'number' && Number.isFinite(val) && String(val).length < 11 && r !== headerRowIdx) {
            sheetXmlParts.push('<c r="' + ref + '"><v>' + val + '</v></c>');
          } else {
            sheetXmlParts.push(
              '<c r="' + ref + '" t="inlineStr"' + styleAttr + '><is><t xml:space="preserve">' +
              escapeXml(val) +
              '</t></is></c>'
            );
          }
        }
        sheetXmlParts.push('</row>');
      }
      sheetXmlParts.push('</sheetData></worksheet>');

      zipFiles.push({
        name: 'xl/worksheets/sheet' + sheetNum + '.xml',
        data: utf8Encoder.encode(sheetXmlParts.join(''))
      });
    }

    contentTypesParts.push('</Types>');
    wbRelsXml.push('</Relationships>');

    const rootRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
      '</Relationships>'
    ].join('');

    const workbookXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      '<sheets>',
      wbSheetsXml.join(''),
      '</sheets>',
      '</workbook>'
    ].join('');

    const stylesXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<fonts count="2">',
      '<font><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>',
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
      '</fonts>',
      '<fills count="3">',
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/><bgColor indexed="64"/></patternFill></fill>',
      '</fills>',
      '<borders count="2">',
      '<border><left/><right/><top/><bottom/><diagonal/></border>',
      '<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>',
      '</borders>',
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
      '<cellXfs count="2">',
      '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>',
      '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>',
      '</cellXfs>',
      '</styleSheet>'
    ].join('');

    zipFiles.unshift(
      { name: '[Content_Types].xml', data: utf8Encoder.encode(contentTypesParts.join('')) },
      { name: '_rels/.rels', data: utf8Encoder.encode(rootRels) },
      { name: 'xl/workbook.xml', data: utf8Encoder.encode(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', data: utf8Encoder.encode(wbRelsXml.join('')) },
      { name: 'xl/styles.xml', data: utf8Encoder.encode(stylesXml) }
    );

    return buildZipStore(zipFiles);
  }

  return {
    readWorkbookBuffer: readWorkbookBuffer,
    writeWorkbookBuffer: writeWorkbookBuffer,
    parseCsvText: parseCsvText
  };
});
