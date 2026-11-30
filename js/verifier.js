/**
 * Mezun Doğrulama Aracı — Doğrulama, Türkçe Normalizasyon ve Eşleştirme Motoru (verifier.js)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AlumniVerifier = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ============================================================================
  // 1. TÜRKÇE METİN NORMALİZASYONU VE BENZERLİK HESAPLAMA
  // ============================================================================

  function trLower(str) {
    if (!str) return '';
    return String(str)
      .replace(/İ/g, 'i')
      .replace(/I\u0307/g, 'i')
      .replace(/I/g, 'ı')
      .replace(/Ş/g, 'ş')
      .replace(/Ğ/g, 'ğ')
      .replace(/Ü/g, 'ü')
      .replace(/Ö/g, 'ö')
      .replace(/Ç/g, 'ç')
      .toLowerCase()
      .replace(/\u0307/g, '');
  }

  function trUpper(str) {
    if (!str) return '';
    return String(str)
      .replace(/i/g, 'İ')
      .replace(/ı/g, 'I')
      .replace(/ş/g, 'Ş')
      .replace(/ğ/g, 'Ğ')
      .replace(/ü/g, 'Ü')
      .replace(/ö/g, 'Ö')
      .replace(/ç/g, 'Ç')
      .toUpperCase();
  }

  function normalizeTr(str) {
    if (!str) return '';
    return trLower(str)
      .replace(/[\u00A0\t\r\n]+/g, ' ')
      .replace(/[.,;:!?"'()[\]{}\-_/\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function foldAscii(str) {
    if (!str) return '';
    return normalizeTr(str)
      .replace(/ı/g, 'i')
      .replace(/ş/g, 's')
      .replace(/ğ/g, 'g')
      .replace(/ü/g, 'u')
      .replace(/ö/g, 'o')
      .replace(/ç/g, 'c')
      .replace(/[âäàá]/g, 'a')
      .replace(/[îïìí]/g, 'i')
      .replace(/[ûùú]/g, 'u')
      .replace(/[êëèé]/g, 'e')
      .replace(/[ôòó]/g, 'o');
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const al = a.length;
    const bl = b.length;
    if (al === 0) return bl;
    if (bl === 0) return al;
    if (Math.abs(al - bl) > 3) return Math.abs(al - bl);

    let prev = new Array(bl + 1);
    let curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;

    for (let i = 1; i <= al; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= bl; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + cost
        );
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[bl];
  }

  // ============================================================================
  // 2. T.C. KİMLİK NUMARASI TEMİZLEME, MASKELEME VE ALGORİTMA KONTROLÜ
  // ============================================================================

  function cleanTc(raw) {
    if (raw === null || raw === undefined) return '';
    let s = String(raw).trim();
    if (!s) return '';
    // Excel'in metin belirteci tek tırnağı ve.0 ondalık uzantısını temizle
    s = s.replace(/^'+/, '').replace(/\.0+$/, '').replace(/[\s\u00A0\-]/g, '');
    // Bilimsel gösterim (örn. 1.2345678902E+10) kontrolü
    if (/^\d+\.\d+e\+\d+$/i.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n) && n < Number.MAX_SAFE_INTEGER) {
        s = String(Math.round(n));
      }
    }
    return s;
  }

  function validateTcAlgorithm(rawTc) {
    const tc = cleanTc(rawTc);
    if (!tc) {
      return { tc: '', isElevenDigits: false, checksumValid: false, isValid: false, reason: 'TC Kimlik No boş.' };
    }
    if (!/^\d+$/.test(tc)) {
      return { tc: tc, isElevenDigits: false, checksumValid: false, isValid: false, reason: 'TC Kimlik No yalnızca rakamlardan oluşmalıdır.' };
    }
    if (tc.length !== 11) {
      return {
        tc: tc,
        isElevenDigits: false,
        checksumValid: false,
        isValid: false,
        reason: 'TC Kimlik No 11 haneli olmalıdır (Girilen: ' + tc.length + ' hane).'
      };
    }
    if (tc[0] === '0') {
      return { tc: tc, isElevenDigits: true, checksumValid: false, isValid: false, reason: 'TC Kimlik No 0 ile başlayamaz.' };
    }

    const d = new Array(11);
    for (let i = 0; i < 11; i++) d[i] = tc.charCodeAt(i) - 48;

    const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
    const evenSum = d[1] + d[3] + d[5] + d[7];
    const check10 = (((oddSum * 7) - evenSum) % 10 + 10) % 10;
    const sum10 = oddSum + evenSum + d[9];
    const check11 = sum10 % 10;

    if (d[9] !== check10 || d[10] !== check11) {
      return {
        tc: tc,
        isElevenDigits: true,
        checksumValid: false,
        isValid: false,
        reason: 'Resmi TC Kimlik No doğrulama algoritmasına uymuyor (rakam hatası olabilir).'
      };
    }

    return { tc: tc, isElevenDigits: true, checksumValid: true, isValid: true, reason: 'Geçerli TC Kimlik No.' };
  }

  function maskTc(tc, shouldMask) {
    const cleaned = cleanTc(tc);
    if (!cleaned) return '—';
    if (!shouldMask) return cleaned;
    if (cleaned.length === 11) {
      return cleaned.slice(0, 3) + '*****' + cleaned.slice(8);
    }
    if (cleaned.length > 4) {
      return cleaned.slice(0, 2) + '***' + cleaned.slice(-2);
    }
    return '****';
  }

  // ============================================================================
  // 3. AKILLI BAŞLIK SATIRI VE SÜTUN ALGILAMA
  // ============================================================================

  const HEADER_PATTERNS = {
    tc: [
      /^t\.?\s*c\.?$/i,
      /t\.?\s*c\.?\s*(kimlik|no|numara)/i,
      /kimlik\s*(no|numara)/i,
      /^tc\s*(no|kimlik)?$/i,
      /vatandaslik/i
    ],
    fullName: [
      /^ad[ıi]?\s*soyad[ıi]?$/i,
      /^isim\s*soyisim$/i,
      /(ogrenci|mezun|uye|basvuran)\s*ad[ıi]?\s*soyad[ıi]?/i,
      /^ad\s*-\s*soyad$/i,
      /^tam\s*ad[ıi]?$/i
    ],
    firstName: [
      /^ad[ıi]?$/i,
      /^isim$/i,
      /^(ogrenci|mezun|uye)\s*ad[ıi]?$/i,
      /^ilk\s*ad[ıi]?$/i
    ],
    lastName: [
      /^soyad[ıi]?$/i,
      /^soyisim$/i,
      /^(ogrenci|mezun|kizlik)\s*soyad[ıi]?$/i
    ],
    gradYear: [
      /mezuniyet\s*(yil[ıi]?|tarih[i]?|donem[i]?)/i,
      /^mezun\s*yil[ıi]?$/i,
      /^mezuniyet$/i,
      /^donem[i]?$/i,
      /^yil[ıi]?$/i
    ],
    department: [
      /^bolum[u]?$/i,
      /^alan[ıi]?$/i,
      /^sinif[ıi]?$/i,
      /^sube(si)?$/i,
      /^fakulte(si)?$/i,
      /^program[ıi]?$/i,
      /^dal[ıi]?$/i,
      /bolum\s*\/\s*alan/i
    ],
    studentNo: [
      /^(ogrenci|okul|diploma)\s*(no|numarasi|numara)$/i,
      /^okul\s*no$/i,
      /^diploma\s*no$/i
    ]
  };

  function matchHeaderCategory(cellText) {
    const folded = foldAscii(cellText);
    if (!folded || folded.length > 45) return null;
    const keys = Object.keys(HEADER_PATTERNS);
    for (let k = 0; k < keys.length; k++) {
      const cat = keys[k];
      const list = HEADER_PATTERNS[cat];
      for (let i = 0; i < list.length; i++) {
        if (list[i].test(folded)) return cat;
      }
    }
    return null;
  }

  function detectSheetStructure(rows) {
    if (!rows || rows.length === 0) {
      return {
        headerRowIndex: 0,
        headers: [],
        mapping: {
          tcCol: -1,
          nameMode: 'full',
          fullNameCol: -1,
          firstNameCol: -1,
          lastNameCol: -1,
          gradYearCol: -1,
          departmentCol: -1,
          extraCols: []
        }
      };
    }

    // İlk 15 satır içinde en yüksek başlık puanına sahip satırı bul
    const scanLimit = Math.min(15, rows.length);
    let bestRowIdx = 0;
    let bestScore = -1;

    for (let r = 0; r < scanLimit; r++) {
      const row = rows[r] || [];
      let score = 0;
      let nonEmpty = 0;
      let elevenDigitCells = 0;

      for (let c = 0; c < row.length; c++) {
        const val = String(row[c] == null ? '' : row[c]).trim();
        if (!val) continue;
        nonEmpty++;
        if (/^\d{11}$/.test(cleanTc(val))) {
          elevenDigitCells++;
        }
        const cat = matchHeaderCategory(val);
        if (cat === 'tc' || cat === 'fullName') score += 10;
        else if (cat === 'firstName' || cat === 'lastName') score += 8;
        else if (cat) score += 4;
      }

      // Gerçek veri satırı (içinde 11 haneli TC no olan) başlık satırı olamaz
      if (elevenDigitCells > 0) {
        score -= 25;
      } else if (nonEmpty >= 2) {
        score += Math.min(nonEmpty, 6);
      }

      if (score > bestScore) {
        bestScore = score;
        bestRowIdx = r;
      }
    }

    // İlk satırda doğrudan 11 haneli TC Kimlik No varsa tabloda başlık satırı yoktur!
    const firstRowHasTc = (rows[0] || []).some(function (cell) {
      return /^\d{11}$/.test(cleanTc(cell));
    });
    const headerRowIndex = (bestScore <= 3 && firstRowHasTc) ? -1 : bestRowIdx;

    // Maksimum sütun sayısını bul
    let maxCols = 0;
    const sampleCheckEnd = Math.min(rows.length, Math.max(headerRowIndex + 30, 30));
    for (let r = 0; r < sampleCheckEnd; r++) {
      if (rows[r] && rows[r].length > maxCols) maxCols = rows[r].length;
    }

    const rawHeaderRow = headerRowIndex >= 0 ? (rows[headerRowIndex] || []) : [];
    const headers = [];
    for (let c = 0; c < maxCols; c++) {
      const h = rawHeaderRow[c] != null ? String(rawHeaderRow[c]).trim() : '';
      headers.push(h || ('Sütun ' + (c + 1)));
    }

    // Başlık isimlerinden sütunları eşleştir
    let tcCol = -1;
    let fullNameCol = -1;
    let firstNameCol = -1;
    let lastNameCol = -1;
    let gradYearCol = -1;
    let departmentCol = -1;

    if (headerRowIndex >= 0) {
      for (let c = 0; c < headers.length; c++) {
        const cat = matchHeaderCategory(headers[c]);
        if (cat === 'tc' && tcCol === -1) tcCol = c;
        else if (cat === 'fullName' && fullNameCol === -1) fullNameCol = c;
        else if (cat === 'firstName' && firstNameCol === -1) firstNameCol = c;
        else if (cat === 'lastName' && lastNameCol === -1) lastNameCol = c;
        else if (cat === 'gradYear' && gradYearCol === -1) gradYearCol = c;
        else if (cat === 'department' && departmentCol === -1) departmentCol = c;
      }
    }

    // Veri içeriğine bakarak eksik sütunları (özellikle 11 haneli TC ve Ad Soyad) akıllıca tamamla
    const dataStart = headerRowIndex + 1;
    const dataSampleEnd = Math.min(rows.length, dataStart + 40);

    if (tcCol === -1 && dataSampleEnd > dataStart) {
      let bestTcCol = -1;
      let bestTcRatio = 0;
      for (let c = 0; c < maxCols; c++) {
        let nonEmpty = 0;
        let elevenDigits = 0;
        for (let r = dataStart; r < dataSampleEnd; r++) {
          const v = cleanTc((rows[r] || [])[c]);
          if (!v) continue;
          nonEmpty++;
          if (/^\d{11}$/.test(v)) elevenDigits++;
        }
        if (nonEmpty > 0) {
          const ratio = elevenDigits / nonEmpty;
          if (ratio >= 0.5 && ratio > bestTcRatio) {
            bestTcRatio = ratio;
            bestTcCol = c;
          }
        }
      }
      tcCol = bestTcCol;
    }

    // Ad / Soyad modu belirleme
    let nameMode = 'full';
    if (firstNameCol !== -1 && lastNameCol !== -1) {
      nameMode = 'split';
    } else if (fullNameCol === -1 && firstNameCol !== -1) {
      // Sadece "Ad" veya "İsim" başlığı varsa ve içinde boşluklu tam isimler geçiyorsa tam ad kabul et
      fullNameCol = firstNameCol;
      nameMode = 'full';
    } else if (fullNameCol === -1 && dataSampleEnd > dataStart) {
      // İçeriğinde harf ve boşluk geçen (2+ kelimeli Türkçe isim) sütunu otomatik bul
      let bestNameCol = -1;
      let bestNameScore = 0;
      for (let c = 0; c < maxCols; c++) {
        if (c === tcCol || c === gradYearCol) continue;
        let nonEmpty = 0;
        let multiWordAlpha = 0;
        for (let r = dataStart; r < dataSampleEnd; r++) {
          const v = normalizeTr((rows[r] || [])[c]);
          if (!v) continue;
          nonEmpty++;
          const parts = v.split(' ');
          if (parts.length >= 2 && /^[a-zçğıöşü\s]+$/.test(v) && v.length >= 5) {
            multiWordAlpha++;
          }
        }
        if (nonEmpty > 0) {
          const ratio = multiWordAlpha / nonEmpty;
          if (ratio >= 0.5 && ratio > bestNameScore) {
            bestNameScore = ratio;
            bestNameCol = c;
          }
        }
      }
      if (bestNameCol !== -1) {
        fullNameCol = bestNameCol;
        nameMode = 'full';
      }
    }

    // Diğer tüm bilgi sütunlarını extraCols olarak ekle
    const usedSet = new Set([tcCol]);
    if (nameMode === 'split') {
      usedSet.add(firstNameCol);
      usedSet.add(lastNameCol);
    } else {
      usedSet.add(fullNameCol);
    }

    const extraCols = [];
    for (let c = 0; c < maxCols; c++) {
      if (!usedSet.has(c)) {
        extraCols.push(c);
      }
    }

    return {
      headerRowIndex: headerRowIndex,
      headers: headers,
      mapping: {
        tcCol: tcCol,
        nameMode: nameMode,
        fullNameCol: fullNameCol,
        firstNameCol: firstNameCol,
        lastNameCol: lastNameCol,
        gradYearCol: gradYearCol,
        departmentCol: departmentCol,
        extraCols: extraCols
      }
    };
  }

  // ============================================================================
  // 4. MEZUN LİSTESİ İNDEKSLEME (Tek veya Çoklu Sekme Birleştirme Destekli)
  // ============================================================================

  function extractNameParts(fullNameRaw, firstNameRaw, lastNameRaw, nameMode) {
    let fullDisplay = '';
    let firstTr = '';
    let lastTr = '';

    if (nameMode === 'split') {
      const f = String(firstNameRaw == null ? '' : firstNameRaw).trim();
      const l = String(lastNameRaw == null ? '' : lastNameRaw).trim();
      fullDisplay = (f + ' ' + l).replace(/\s+/g, ' ').trim();
      firstTr = normalizeTr(f);
      lastTr = normalizeTr(l);
    } else {
      fullDisplay = String(fullNameRaw == null ? '' : fullNameRaw).replace(/\s+/g, ' ').trim();
      // "SOYAD, AD" formatı varsa düzelt
      if (fullDisplay.indexOf(',') !== -1) {
        const commaParts = fullDisplay.split(',');
        if (commaParts.length === 2 && commaParts[0].trim() && commaParts[1].trim()) {
          fullDisplay = commaParts[1].trim() + ' ' + commaParts[0].trim();
        }
      }
      const norm = normalizeTr(fullDisplay);
      const tokens = norm ? norm.split(' ') : [];
      if (tokens.length >= 2) {
        lastTr = tokens[tokens.length - 1];
        firstTr = tokens.slice(0, -1).join(' ');
      } else if (tokens.length === 1) {
        firstTr = tokens[0];
      }
    }

    const normFullTr = normalizeTr(fullDisplay);
    const normFullAscii = foldAscii(fullDisplay);
    const firstAscii = foldAscii(firstTr);
    const lastAscii = foldAscii(lastTr);

    return {
      fullDisplay: fullDisplay,
      normFullTr: normFullTr,
      normFullAscii: normFullAscii,
      firstTr: firstTr,
      lastTr: lastTr,
      firstAscii: firstAscii,
      lastAscii: lastAscii,
      tokensTr: normFullTr ? normFullTr.split(' ') : [],
      tokensAscii: normFullAscii ? normFullAscii.split(' ') : []
    };
  }

  /**
   * sheetConfigs: [{ sheetName, rows, headerRowIndex, headers, mapping }]
   */
  function buildAlumniIndex(sheetConfigs) {
    const records = [];
    const byTc = new Map();
    const byExactName = new Map();
    const byAsciiName = new Map();

    let validTcCount = 0;
    let invalidTcFormatCount = 0;
    let duplicateTcCount = 0;

    for (let s = 0; s < sheetConfigs.length; s++) {
      const cfg = sheetConfigs[s];
      const rows = cfg.rows || [];
      const headers = cfg.headers || [];
      const map = cfg.mapping;
      const startRow = (cfg.headerRowIndex >= 0) ? (cfg.headerRowIndex + 1) : 0;

      for (let r = startRow; r < rows.length; r++) {
        const row = rows[r] || [];
        const rawTc = map.tcCol >= 0 ? row[map.tcCol] : '';
        const tc = cleanTc(rawTc);

        const fullRaw = map.fullNameCol >= 0 ? row[map.fullNameCol] : '';
        const firstRaw = map.firstNameCol >= 0 ? row[map.firstNameCol] : '';
        const lastRaw = map.lastNameCol >= 0 ? row[map.lastNameCol] : '';
        const nameInfo = extractNameParts(fullRaw, firstRaw, lastRaw, map.nameMode);

        if (!tc && !nameInfo.normFullTr) continue;

        const tcCheck = tc ? validateTcAlgorithm(tc) : null;
        if (tc) {
          if (tcCheck.isValid) validTcCount++;
          else invalidTcFormatCount++;
        }

        const gradYear = map.gradYearCol >= 0 && row[map.gradYearCol] != null
          ? String(row[map.gradYearCol]).trim()
          : '';
        const department = map.departmentCol >= 0 && row[map.departmentCol] != null
          ? String(row[map.departmentCol]).trim()
          : '';

        const details = [];
        const extraCols = map.extraCols || [];
        for (let e = 0; e < extraCols.length; e++) {
          const cIdx = extraCols[e];
          const val = row[cIdx] != null ? String(row[cIdx]).trim() : '';
          if (val) {
            details.push({
              label: headers[cIdx] || ('Sütun ' + (cIdx + 1)),
              value: val
            });
          }
        }

        const rec = {
          id: records.length + 1,
          sheetName: cfg.sheetName || 'Sayfa 1',
          excelRowNumber: r + 1,
          tc: tc,
          tcValid: tcCheck ? tcCheck.isValid : false,
          tcCheckReason: tcCheck ? tcCheck.reason : '',
          fullName: nameInfo.fullDisplay,
          normFullTr: nameInfo.normFullTr,
          normFullAscii: nameInfo.normFullAscii,
          firstTr: nameInfo.firstTr,
          lastTr: nameInfo.lastTr,
          firstAscii: nameInfo.firstAscii,
          lastAscii: nameInfo.lastAscii,
          tokensTr: nameInfo.tokensTr,
          tokensAscii: nameInfo.tokensAscii,
          gradYear: gradYear,
          department: department,
          details: details
        };

        records.push(rec);

        if (tc) {
          if (byTc.has(tc)) {
            duplicateTcCount++;
            byTc.get(tc).push(rec);
          } else {
            byTc.set(tc, [rec]);
          }
        }

        if (rec.normFullTr) {
          if (!byExactName.has(rec.normFullTr)) byExactName.set(rec.normFullTr, []);
          byExactName.get(rec.normFullTr).push(rec);
        }

        if (rec.normFullAscii) {
          if (!byAsciiName.has(rec.normFullAscii)) byAsciiName.set(rec.normFullAscii, []);
          byAsciiName.get(rec.normFullAscii).push(rec);
        }
      }
    }

    return {
      records: records,
      byTc: byTc,
      byExactName: byExactName,
      byAsciiName: byAsciiName,
      stats: {
        totalRecords: records.length,
        uniqueTcCount: byTc.size,
        validTcCount: validTcCount,
        invalidTcFormatCount: invalidTcFormatCount,
        duplicateTcCount: duplicateTcCount,
        sheetCount: sheetConfigs.length
      }
    };
  }

  // ============================================================================
  // 5. İSİM UYUMU DEĞERLENDİRİCİ (Soyadı Değişikliği & İkinci İsim Tespiti)
  // ============================================================================

  function comparePersonNames(queryNameStr, record) {
    const qInfo = extractNameParts(queryNameStr, '', '', 'full');
    if (!qInfo.normFullAscii || !record.normFullAscii) {
      return { status: 'NO_QUERY_NAME', label: '' };
    }

    if (qInfo.normFullTr === record.normFullTr) {
      return { status: 'EXACT', label: 'Ad ve Soyad birebir uyumlu' };
    }
    if (qInfo.normFullAscii === record.normFullAscii) {
      return { status: 'ASCII_EXACT', label: 'Ad ve Soyad uyumlu (Türkçe karakter farkı)' };
    }

    // İlk isim uyumlu ama soyisim farklı (Evlilik / soyadı değişikliği veya çift soyadı durumu)
    const qFirstParts = qInfo.firstAscii ? qInfo.firstAscii.split(' ') : [];
    const rFirstParts = record.firstAscii ? record.firstAscii.split(' ') : [];
    const firstNameMatches =
      (qInfo.firstAscii && record.firstAscii && qInfo.firstAscii === record.firstAscii) ||
      (qFirstParts.length > 0 && rFirstParts.length > 0 && qFirstParts[0] === rFirstParts[0]);

    if (firstNameMatches && qInfo.lastAscii && record.lastAscii && qInfo.lastAscii !== record.lastAscii) {
      // Çift soyadı kontrolü: Örn. kayıt "Ayşe Yılmaz", başvuru "Ayşe Yılmaz Demir"
      if (qInfo.tokensAscii.indexOf(record.lastAscii) !== -1 || record.tokensAscii.indexOf(qInfo.lastAscii) !== -1) {
        return {
          status: 'SURNAME_CHANGE',
          label: 'Çift soyadı / soyadı değişikliği uyumu (Kayıt: ' + record.fullName + ')'
        };
      }
      return {
        status: 'SURNAME_CHANGE',
        label: 'Ad uyumlu, soyadı farklı — soyadı değişikliği olabilir (Kayıt: ' + record.fullName + ')'
      };
    }

    // İkinci isim eklenmesi/çıkarılması: Örn. "Mehmet Demir" <-> "Mehmet Ali Demir"
    if (qInfo.lastAscii && qInfo.lastAscii === record.lastAscii && firstNameMatches) {
      return {
        status: 'PARTIAL_MIDDLE_NAME',
        label: 'İkinci ad farkıyla uyumlu (Kayıt: ' + record.fullName + ')'
      };
    }

    // Küçük yazım hatası (1-2 harf farkı)
    const dist = levenshtein(qInfo.normFullAscii, record.normFullAscii);
    if (dist <= 2) {
      return {
        status: 'TYPO_MATCH',
        label: 'Küçük yazım farkıyla uyumlu (Kayıt: ' + record.fullName + ')'
      };
    }

    return {
      status: 'MISMATCH',
      label: 'DİKKAT: TC eşleşti ancak kayıtlı isim farklı (' + record.fullName + ')'
    };
  }

  // ============================================================================
  // 6. TEKLİ SORGULAMA VE DOĞRULAMA (TC Kimlik No, İsim veya İkisi Birden)
  // ============================================================================

  function parseSmartQuery(rawInput, explicitNameInput) {
    const combined = String(rawInput == null ? '' : rawInput).trim();
    const extraName = String(explicitNameInput == null ? '' : explicitNameInput).trim();

    // Giriş metni içinde hem rakam dizisi hem harfler olabilir (Örn: "10000000146 Ahmet Yılmaz")
    const digitGroups = combined.match(/\d{7,15}/g);
    let tcPart = '';
    let namePart = '';

    if (/^\d+$/.test(combined.replace(/[\s\-]/g, ''))) {
      tcPart = cleanTc(combined);
      namePart = extraName;
    } else if (digitGroups && digitGroups.length > 0) {
      tcPart = cleanTc(digitGroups[0]);
      const leftover = combined.replace(digitGroups[0], ' ').replace(/[-–—,:;|]/g, ' ').trim();
      namePart = extraName || leftover;
    } else {
      namePart = extraName ? (combined + ' ' + extraName).trim() : combined;
    }

    return { tc: tcPart, name: namePart };
  }

  function findNameCandidates(index, nameQuery, limit) {
    const maxResults = limit || 25;
    const normTr = normalizeTr(nameQuery);
    const normAscii = foldAscii(nameQuery);
    if (!normAscii) return [];

    const qTokens = normAscii.split(' ').filter(Boolean);
    const seenIds = new Set();
    const results = [];

    function addCandidate(rec, matchType, badgeText, confidence) {
      if (seenIds.has(rec.id)) return;
      seenIds.add(rec.id);
      results.push({
        record: rec,
        matchType: matchType,
        badgeText: badgeText,
        confidence: confidence
      });
    }

    // 1. Tam Türkçe Eşleşme
    const exactList = index.byExactName.get(normTr) || [];
    for (let i = 0; i < exactList.length; i++) {
      addCandidate(exactList[i], 'NAME_EXACT', 'Tam İsim Eşleşmesi', 95);
    }

    // 2. Türkçe Karakter Toleranslı Tam Eşleşme (örn. "cagri ozturk" -> "Çağrı Öztürk")
    const asciiList = index.byAsciiName.get(normAscii) || [];
    for (let i = 0; i < asciiList.length; i++) {
      addCandidate(asciiList[i], 'NAME_ASCII', 'Tam İsim Eşleşmesi (Türkçe Karakter Toleranslı)', 92);
    }

    // 3. Kelime Bazlı / İkinci İsim / Kısmi ve Yazım Hatası Taraması
    const all = index.records;
    for (let i = 0; i < all.length && results.length < maxResults * 2; i++) {
      const rec = all[i];
      if (seenIds.has(rec.id) || !rec.normFullAscii) continue;

      // Tüm aranan kelimeler kayıtta tam kelime olarak geçiyor mu? (Örn. "Mehmet Demir" -> "Mehmet Ali Demir")
      let allTokensExact = qTokens.length >= 2;
      for (let t = 0; t < qTokens.length && allTokensExact; t++) {
        if (rec.tokensAscii.indexOf(qTokens[t]) === -1) {
          allTokensExact = false;
        }
      }
      if (allTokensExact) {
        addCandidate(rec, 'NAME_TOKEN', 'Tam Kelime Eşleşmesi (İkinci Ad / Çift Soyad)', 85);
        continue;
      }

      // Tek kelime araması (sadece soyad veya sadece ad) veya alt dizgi içerme
      if (qTokens.length === 1 && qTokens[0].length >= 2) {
        if (rec.tokensAscii.indexOf(qTokens[0]) !== -1) {
          addCandidate(rec, 'NAME_PARTIAL', 'Ad veya Soyad Eşleşmesi', 72);
          continue;
        }
        if (qTokens[0].length >= 3 && rec.normFullAscii.indexOf(qTokens[0]) !== -1) {
          addCandidate(rec, 'NAME_SUBSTRING', 'Kısmi İsim Benzerliği', 60);
          continue;
        }
      } else if (qTokens.length >= 2) {
        // Tüm aranan kelimeler ön-ek olarak başlıyor mu? (Örn. "Ahm Yıl")
        let allPrefix = true;
        for (let t = 0; t < qTokens.length; t++) {
          const qt = qTokens[t];
          const hasPref = rec.tokensAscii.some(function (rt) { return rt.startsWith(qt); });
          if (!hasPref) {
            allPrefix = false;
            break;
          }
        }
        if (allPrefix) {
          addCandidate(rec, 'NAME_PREFIX', 'Kısmi İsim Eşleşmesi', 74);
          continue;
        }

        // Yazım hatası toleransı (Levenshtein <= 2)
        if (normAscii.length >= 6 && Math.abs(normAscii.length - rec.normFullAscii.length) <= 2) {
          const dist = levenshtein(normAscii, rec.normFullAscii);
          if (dist <= 2) {
            addCandidate(rec, 'NAME_FUZZY', 'Yazım Benzerliği (' + dist + ' harf farkı)', 68 - dist * 5);
          }
        }
      }
    }

    results.sort(function (a, b) {
      return b.confidence - a.confidence;
    });
    return results.slice(0, maxResults);
  }

  function verifySingleQuery(index, rawQuery, optionalName) {
    const parsed = parseSmartQuery(rawQuery, optionalName);
    const tc = parsed.tc;
    const name = parsed.name;

    if (!tc && !name) {
      return {
        status: 'EMPTY',
        headline: 'Sorgulamak için TC Kimlik No veya Ad Soyad girin.',
        subline: '',
        tcCheck: null,
        matches: [],
        nearTcHints: []
      };
    }

    // SENARYO 1: TC Kimlik No girilmiş
    if (tc) {
      const tcCheck = validateTcAlgorithm(tc);
      const exactTcRecords = index.byTc.get(tc) || [];

      if (exactTcRecords.length > 0) {
        const matches = exactTcRecords.map(function (rec) {
          const nameCmp = name ? comparePersonNames(name, rec) : { status: 'NO_QUERY_NAME', label: '' };
          return {
            record: rec,
            matchType: 'TC_EXACT',
            badgeText: 'TC Kimlik No Doğrulandı',
            nameComparison: nameCmp,
            confidence: 100
          };
        });

        const hasMismatch = matches.some(function (m) { return m.nameComparison.status === 'MISMATCH'; });
        const hasSurnameDiff = matches.some(function (m) { return m.nameComparison.status === 'SURNAME_CHANGE'; });

        if (hasMismatch) {
          return {
            status: 'WARNING_NAME_MISMATCH',
            headline: 'TC Kimlik No Mezun Listesinde Var, Ancak İsim Farklı!',
            subline: 'Girilen TC Kimlik No okul kayıtlarında başka bir isme ait görünüyor. Lütfen aşağıdan kontrol edin.',
            tcCheck: tcCheck,
            queryTc: tc,
            queryName: name,
            matches: matches,
            nearTcHints: []
          };
        }

        if (hasSurnameDiff) {
          return {
            status: 'VERIFIED_SURNAME_CHANGE',
            headline: 'Mezun Doğrulandı (TC Kimlik No Eşleşti — Soyadı Farklılığı)',
            subline: matches[0].nameComparison.label,
            tcCheck: tcCheck,
            queryTc: tc,
            queryName: name,
            matches: matches,
            nearTcHints: []
          };
        }

        return {
          status: 'VERIFIED',
          headline: 'Mezun Doğrulandı (TC Kimlik No Eşleşti)',
          subline: name
            ? 'Girilen TC Kimlik No ve isim bilgileri okul mezun kaydıyla uyumludur.'
            : 'Girilen TC Kimlik No okul mezun listesinde kayıtlıdır.',
          tcCheck: tcCheck,
          queryTc: tc,
          queryName: name,
          matches: matches,
          nearTcHints: []
        };
      }

      // TC listede bulunamadı!
      // 1) İsim de girildiyse isim üzerinden adayları kontrol et
      const fallbackNameMatches = name ? findNameCandidates(index, name, 10) : [];

      // 2) 11 haneli TC girildiyse 1 rakam yazım hatası / yer değiştirme (transposition) ipucu ara
      const nearTcHints = [];
      if (tc.length === 11) {
        index.byTc.forEach(function (recs, candidateTc) {
          if (candidateTc.length !== 11 || nearTcHints.length >= 3) return;
          let diffCount = 0;
          const diffPositions = [];
          for (let k = 0; k < 11; k++) {
            if (tc[k] !== candidateTc[k]) {
              diffCount++;
              diffPositions.push(k);
              if (diffCount > 2) break;
            }
          }
          const isSingleDigitTypo = diffCount === 1;
          const isAdjacentSwap =
            diffCount === 2 &&
            diffPositions[1] - diffPositions[0] === 1 &&
            tc[diffPositions[0]] === candidateTc[diffPositions[1]] &&
            tc[diffPositions[1]] === candidateTc[diffPositions[0]];

          if (isSingleDigitTypo || isAdjacentSwap) {
            nearTcHints.push({
              record: recs[0],
              hintType: isAdjacentSwap ? 'Yan yana iki rakam yer değiştirmiş olabilir' : '1 rakam hatalı tuşlanmış olabilir'
            });
          }
        });
      }

      let subMsg = 'Bu TC Kimlik Numarası yüklü mezun listesinde yer almıyor.';
      if (!tcCheck.isValid) {
        subMsg += ' Ayrıca dikkat: ' + tcCheck.reason;
      }

      return {
        status: 'NOT_FOUND',
        headline: 'TC Kimlik No Mezun Listesinde Bulunamadı',
        subline: subMsg,
        tcCheck: tcCheck,
        queryTc: tc,
        queryName: name,
        matches: fallbackNameMatches,
        nearTcHints: nearTcHints
      };
    }

    // SENARYO 2: Sadece İsim girilmiş
    const candidates = findNameCandidates(index, name, 30);
    if (candidates.length === 0) {
      return {
        status: 'NOT_FOUND',
        headline: 'Mezun Listesinde Eşleşen İsim Bulunamadı',
        subline: '"' + name + '" aramasıyla eşleşen bir mezun kaydı bulunamadı.',
        tcCheck: null,
        queryTc: '',
        queryName: name,
        matches: [],
        nearTcHints: []
      };
    }

    const exactOrAscii = candidates.filter(function (c) {
      return c.matchType === 'NAME_EXACT' || c.matchType === 'NAME_ASCII';
    });

    if (exactOrAscii.length === 1) {
      return {
        status: 'VERIFIED_BY_NAME',
        headline: 'İsim Mezun Listesinde Bulundu (1 Kayıt)',
        subline: 'İsim benzerliği ihtimaline karşı kesin teyit için TC Kimlik No veya mezuniyet yılını kontrol etmeniz önerilir.',
        tcCheck: null,
        queryTc: '',
        queryName: name,
        matches: candidates,
        nearTcHints: []
      };
    }

    if (exactOrAscii.length > 1) {
      return {
        status: 'MULTIPLE_NAME_MATCHES',
        headline: 'Aynı İsimde ' + exactOrAscii.length + ' Farklı Mezun Bulundu!',
        subline: 'Okul kayıtlarında aynı ad-soyada sahip birden fazla mezun var. Doğru kişiyi ayırt etmek için TC Kimlik No veya mezuniyet yılını kontrol edin.',
        tcCheck: null,
        queryTc: '',
        queryName: name,
        matches: candidates,
        nearTcHints: []
      };
    }

    return {
      status: 'PARTIAL_NAME_MATCHES',
      headline: 'Tam Eşleşme Yok — ' + candidates.length + ' Yakın / Kısmi Kayıt Bulundu',
      subline: 'Kısmi isim veya yazım benzerliği bulunan mezun adayları aşağıda listelenmiştir.',
      tcCheck: null,
      queryTc: '',
      queryName: name,
      matches: candidates,
      nearTcHints: []
    };
  }

  // ============================================================================
  // 7. TOPLU BAŞVURU LİSTESİ KARŞILAŞTIRMA (Batch Verification)
  // ============================================================================

  function compareBatchList(alumniIndex, applicantSheetConfig) {
    const rows = applicantSheetConfig.rows || [];
    const headers = applicantSheetConfig.headers || [];
    const map = applicantSheetConfig.mapping;
    const startRow = (applicantSheetConfig.headerRowIndex >= 0) ? (applicantSheetConfig.headerRowIndex + 1) : 0;

    const results = [];
    const counts = {
      total: 0,
      verifiedExact: 0,
      verifiedSurnameDiff: 0,
      reviewNeeded: 0,
      notFound: 0,
      invalidOrEmpty: 0
    };

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r] || [];
      const hasAnyValue = row.some(function (cell) {
        return cell !== null && cell !== undefined && String(cell).trim() !== '';
      });
      if (!hasAnyValue) continue;

      const rawTc = map.tcCol >= 0 ? row[map.tcCol] : '';
      const tc = cleanTc(rawTc);
      const fullRaw = map.fullNameCol >= 0 ? row[map.fullNameCol] : '';
      const firstRaw = map.firstNameCol >= 0 ? row[map.firstNameCol] : '';
      const lastRaw = map.lastNameCol >= 0 ? row[map.lastNameCol] : '';
      const nameInfo = extractNameParts(fullRaw, firstRaw, lastRaw, map.nameMode);
      const applicantName = nameInfo.fullDisplay;

      counts.total++;

      if (!tc && !applicantName) {
        counts.invalidOrEmpty++;
        results.push({
          rowNumber: r + 1,
          rawRow: row,
          applicantTc: '',
          applicantName: '',
          category: 'INVALID',
          statusLabel: 'Eksik Veri',
          note: 'TC Kimlik No ve Ad Soyad alanları boş.',
          matchedAlumni: null,
          candidateCount: 0
        });
        continue;
      }

      // 1) TC ile kontrol
      if (tc) {
        const tcCheck = validateTcAlgorithm(tc);
        const tcMatches = alumniIndex.byTc.get(tc) || [];

        if (tcMatches.length > 0) {
          const matched = tcMatches[0];
          const nameCmp = applicantName
            ? comparePersonNames(applicantName, matched)
            : { status: 'NO_QUERY_NAME', label: 'TC Kimlik No tam eşleşti' };

          if (nameCmp.status === 'MISMATCH') {
            counts.reviewNeeded++;
            results.push({
              rowNumber: r + 1,
              rawRow: row,
              applicantTc: tc,
              applicantName: applicantName,
              category: 'REVIEW',
              statusLabel: 'İnceleme Gerekli (İsim Farklı)',
              note: nameCmp.label,
              matchedAlumni: matched,
              candidateCount: tcMatches.length
            });
          } else if (nameCmp.status === 'SURNAME_CHANGE') {
            counts.verifiedSurnameDiff++;
            results.push({
              rowNumber: r + 1,
              rawRow: row,
              applicantTc: tc,
              applicantName: applicantName,
              category: 'VERIFIED_SURNAME',
              statusLabel: 'Doğrulandı (Soyadı Farkı)',
              note: nameCmp.label,
              matchedAlumni: matched,
              candidateCount: tcMatches.length
            });
          } else {
            counts.verifiedExact++;
            results.push({
              rowNumber: r + 1,
              rawRow: row,
              applicantTc: tc,
              applicantName: applicantName,
              category: 'VERIFIED',
              statusLabel: 'Mezun Doğrulandı',
              note: nameCmp.label || 'TC Kimlik No tam eşleşti',
              matchedAlumni: matched,
              candidateCount: tcMatches.length
            });
          }
          continue;
        }

        // TC eşleşmedi ama isim mezun listesinde var mı?
        if (applicantName) {
          const nameCands = findNameCandidates(alumniIndex, applicantName, 5).filter(function (c) {
            return c.confidence >= 85;
          });
          if (nameCands.length > 0) {
            counts.reviewNeeded++;
            const tcNote = !tcCheck.isValid ? ' (Girilen TC algoritmik olarak hatalı)' : ' (Girilen TC listede yok)';
            results.push({
              rowNumber: r + 1,
              rawRow: row,
              applicantTc: tc,
              applicantName: applicantName,
              category: 'REVIEW',
              statusLabel: 'İnceleme Gerekli (Sadece İsim Eşleşti)',
              note: 'TC eşleşmedi' + tcNote + ', ancak isim listede bulundu (' + nameCands.length + ' kayıt).',
              matchedAlumni: nameCands[0].record,
              candidateCount: nameCands.length
            });
            continue;
          }
        }

        counts.notFound++;
        results.push({
          rowNumber: r + 1,
          rawRow: row,
          applicantTc: tc,
          applicantName: applicantName,
          category: 'NOT_FOUND',
          statusLabel: 'Mezun Bulunamadı',
          note: !tcCheck.isValid
            ? 'Listede yok — Ayrıca TC Kimlik No hatalı (' + tcCheck.reason + ')'
            : 'TC Kimlik No ve isim mezun listesinde bulunamadı.',
          matchedAlumni: null,
          candidateCount: 0
        });
        continue;
      }

      // 2) Sadece İsim ile başvuru satırı kontrolü (Başvuruda TC boş bırakılmışsa)
      const cands = findNameCandidates(alumniIndex, applicantName, 5).filter(function (c) {
        return c.confidence >= 85;
      });
      if (cands.length === 1) {
        counts.reviewNeeded++;
        results.push({
          rowNumber: r + 1,
          rawRow: row,
          applicantTc: '',
          applicantName: applicantName,
          category: 'REVIEW',
          statusLabel: 'İsim Eşleşti (TC Eksik)',
          note: 'Başvuruda TC yok; isim mezun listesinde 1 kayıtla eşleşti. TC teyidi önerilir.',
          matchedAlumni: cands[0].record,
          candidateCount: 1
        });
      } else if (cands.length > 1) {
        counts.reviewNeeded++;
        results.push({
          rowNumber: r + 1,
          rawRow: row,
          applicantTc: '',
          applicantName: applicantName,
          category: 'REVIEW',
          statusLabel: 'Çoklu İsim Eşleşmesi (' + cands.length + ' Kişi)',
          note: 'Başvuruda TC yok; aynı isimde ' + cands.length + ' mezun bulundu. TC No ile teyit edilmeli.',
          matchedAlumni: cands[0].record,
          candidateCount: cands.length
        });
      } else {
        counts.notFound++;
        results.push({
          rowNumber: r + 1,
          rawRow: row,
          applicantTc: '',
          applicantName: applicantName,
          category: 'NOT_FOUND',
          statusLabel: 'Mezun Bulunamadı',
          note: 'Başvuruda TC yok ve isim mezun listesinde bulunamadı.',
          matchedAlumni: null,
          candidateCount: 0
        });
      }
    }

    return {
      headers: headers,
      results: results,
      counts: counts
    };
  }

  return {
    trLower: trLower,
    trUpper: trUpper,
    normalizeTr: normalizeTr,
    foldAscii: foldAscii,
    cleanTc: cleanTc,
    validateTcAlgorithm: validateTcAlgorithm,
    maskTc: maskTc,
    detectSheetStructure: detectSheetStructure,
    buildAlumniIndex: buildAlumniIndex,
    verifySingleQuery: verifySingleQuery,
    compareBatchList: compareBatchList
  };
});
