/**
 * Mezun Doğrulama ve Eşleştirme Aracı — Arayüz Kontrolcüsü (app.js)
 */
(function () {
  'use strict';

  const PAGE_SIZE = 50;

  // Uygulama Durumu (Yalnızca yerel RAM'de tutulur)
  const state = {
    maskTcMode: true,
    revealedTcIds: new Set(),

    // Ana Mezun Veritabanı
    alumniFileName: '',
    alumniWorkbook: null,       // { sheets: [{ name, rows }] }
    selectedSheetMode: '__ALL__', // '__ALL__' veya sayfa indeksi '0', '1'...
    sheetStructures: [],        // Her sayfa için { headerRowIndex, headers, mapping }
    alumniIndex: null,
    isDemoAlumni: false,

    // Tekli Sorgu Geçmişi
    queryHistory: [],

    // Toplu Başvuru Karşılaştırma
    batchFileName: '',
    batchWorkbook: null,
    batchSheetStructure: null,
    batchReport: null,
    batchFilter: 'ALL',
    batchSearch: '',
    batchPage: 1,

    // Göz Atma Sekmesi
    browseSearch: '',
    browseYear: '',
    browseDept: '',
    browsePage: 1,

    // Sütun Eşleştirme Modalı Hedefi ('alumni' | 'batch')
    mappingTarget: 'alumni'
  };

  // ============================================================================
  // YARDIMCI FONKSİYONLAR
  // ============================================================================

  function byId(id) {
    return document.getElementById(id);
  }

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function makeSyntheticTc(nineDigits) {
    const s = String(nineDigits);
    const d = [];
    for (let i = 0; i < 9; i++) d.push(s.charCodeAt(i) - 48);
    const odd = d[0] + d[2] + d[4] + d[6] + d[8];
    const even = d[1] + d[3] + d[5] + d[7];
    const d10 = (((odd * 7) - even) % 10 + 10) % 10;
    const d11 = (odd + even + d10) % 10;
    return s + String(d10) + String(d11);
  }

  function formatTcForDisplay(tc, uniqueKey) {
    if (!tc) return '<span style="color:var(--text-muted);">—</span>';
    const isRevealed = uniqueKey && state.revealedTcIds.has(uniqueKey);
    const shown = AlumniVerifier.maskTc(tc, state.maskTcMode && !isRevealed);
    let html = '<span class="tc-mono">' + escapeHtml(shown) + '</span>';
    if (state.maskTcMode && uniqueKey) {
      const btnText = isRevealed ? 'Gizle' : 'Göster';
      html += ' <button type="button" class="btn btn-secondary btn-sm" style="padding:1px 7px; font-size:0.72rem; margin-left:4px;" data-toggle-tc="' + escapeHtml(uniqueKey) + '">' + btnText + '</button>';
    }
    return html;
  }

  // ============================================================================
  // ÖRNEK SENTETİK VERİ ÜRETİCİ (Demo Modu)
  // ============================================================================

  function createDemoAlumniWorkbook() {
    const rows2018 = [
      ['T.C. Kimlik No', 'Öğrenci No', 'Adı', 'Soyadı', 'Mezuniyet Yılı', 'Bölüm / Alan'],
      [makeSyntheticTc('100000001'), '20140101', 'Ahmet', 'Yılmaz', '2018', 'Sayısal'],
      [makeSyntheticTc('135792468'), '20140108', 'Ayşe', 'Kaya', '2018', 'Eşit Ağırlık'],
      [makeSyntheticTc('246813579'), '20140115', 'Çağrı', 'Öztürk', '2018', 'Sayısal'],
      [makeSyntheticTc('314159265'), '20140122', 'Mehmet Ali', 'Demir', '2018', 'Sözel'],
      [makeSyntheticTc('421987654'), '20140139', 'Zeynep', 'Şahin', '2018', 'Yabancı Dil']
    ];

    const rows2020 = [
      ['T.C. Kimlik No', 'Öğrenci No', 'Adı', 'Soyadı', 'Mezuniyet Yılı', 'Bölüm / Alan'],
      [makeSyntheticTc('512345678'), '20160204', 'Ahmet', 'Yılmaz', '2020', 'Eşit Ağırlık'],
      [makeSyntheticTc('623456789'), '20160211', 'Elif', 'Çelik', '2020', 'Sayısal'],
      [makeSyntheticTc('734567891'), '20160219', 'Burak', 'Aydın', '2020', 'Sayısal'],
      [makeSyntheticTc('845678912'), '20160227', 'Gülşen', 'Arslan', '2020', 'Eşit Ağırlık'],
      [makeSyntheticTc('956789123'), '20160235', 'Mustafa', 'Koç', '2020', 'Sözel']
    ];

    return {
      sheets: [
        { name: '2018 Mezunları', rows: rows2018 },
        { name: '2020 Mezunları', rows: rows2020 }
      ]
    };
  }

  function createDemoBatchWorkbook() {
    const rows = [
      ['Başvuru Tarihi', 'TC Kimlik Numarası', 'Ad Soyad', 'E-Posta', 'Telefon'],
      ['01.12.2026', makeSyntheticTc('100000001'), 'Ahmet Yılmaz', 'ahmet@ornek.org', '0555 000 0001'],
      ['01.12.2026', makeSyntheticTc('135792468'), 'Ayşe Yıldırım', 'ayse@ornek.org', '0555 000 0002'],
      ['01.12.2026', '', 'Cagri Ozturk', 'cagri@ornek.org', '0555 000 0003'],
      ['01.12.2026', '', 'Ahmet Yılmaz', 'ahmet2@ornek.org', '0555 000 0004'],
      ['01.12.2026', makeSyntheticTc('623456789'), 'Kemal Başka', 'kemal@ornek.org', '0555 000 0005'],
      ['01.12.2026', '11111111111', 'Selin Aksoy', 'selin@ornek.org', '0555 000 0006']
    ];
    return { sheets: [{ name: 'Üye Başvuruları', rows: rows }] };
  }

  // ============================================================================
  // ANA MEZUN VERİTABANI YÜKLEME VE İNDEKSLEME
  // ============================================================================

  async function handleAlumniFile(file) {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const wb = await XlsxEngine.readWorkbookBuffer(buffer, file.name);
      if (!wb.sheets || wb.sheets.length === 0) {
        alert('Dosyada okunabilir veri sayfası bulunamadı.');
        return;
      }
      loadAlumniWorkbook(wb, file.name, false);
    } catch (err) {
      alert('Dosya okunurken bir hata oluştu:\n' + (err && err.message ? err.message : String(err)));
    }
  }

  function loadAlumniWorkbook(wb, fileName, isDemo) {
    state.alumniFileName = fileName;
    state.alumniWorkbook = wb;
    state.isDemoAlumni = !!isDemo;
    state.revealedTcIds.clear();

    state.sheetStructures = wb.sheets.map(function (sh) {
      return AlumniVerifier.detectSheetStructure(sh.rows);
    });

    // Birden fazla sayfa varsa varsayılan olarak tüm sayfaları birleştir
    state.selectedSheetMode = wb.sheets.length > 1 ? '__ALL__' : '0';

    populateSheetDropdown();
    rebuildAlumniIndex();

    byId('uploadSection').classList.add('hidden');
    byId('dbSummarySection').classList.remove('hidden');
    byId('workspaceMain').classList.remove('hidden');

    renderQuickExampleChips();
    byId('singleResultContainer').innerHTML = '';
    byId('singleQueryInput').value = '';
    byId('singleNameCompareInput').value = '';
    byId('singleQueryInput').focus();

    // Önceden yüklü toplu karşılaştırma varsa yeni mezun listesine göre yeniden çalıştır
    if (state.batchWorkbook && state.batchSheetStructure) {
      runBatchComparison();
    }
  }

  function populateSheetDropdown() {
    const sheets = state.alumniWorkbook.sheets;
    const wrapper = byId('sheetSelectWrapper');
    const select = byId('alumniSheetSelect');
    select.innerHTML = '';

    if (sheets.length <= 1) {
      wrapper.classList.add('hidden');
      return;
    }

    wrapper.classList.remove('hidden');
    const optAll = document.createElement('option');
    optAll.value = '__ALL__';
    optAll.textContent = 'Tüm Sekmeler Birleşik (' + sheets.length + ' Sayfa)';
    select.appendChild(optAll);

    sheets.forEach(function (sh, idx) {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = 'Sekme: ' + sh.name;
      select.appendChild(opt);
    });

    select.value = state.selectedSheetMode;
  }

  function getActiveSheetConfigs() {
    const wb = state.alumniWorkbook;
    if (!wb) return [];

    if (state.selectedSheetMode === '__ALL__') {
      return wb.sheets.map(function (sh, idx) {
        const st = state.sheetStructures[idx];
        return {
          sheetName: sh.name,
          rows: sh.rows,
          headerRowIndex: st.headerRowIndex,
          headers: st.headers,
          mapping: st.mapping
        };
      });
    }

    const idx = parseInt(state.selectedSheetMode, 10) || 0;
    const sh = wb.sheets[idx];
    const st = state.sheetStructures[idx];
    return [{
      sheetName: sh.name,
      rows: sh.rows,
      headerRowIndex: st.headerRowIndex,
      headers: st.headers,
      mapping: st.mapping
    }];
  }

  function rebuildAlumniIndex() {
    const configs = getActiveSheetConfigs();
    state.alumniIndex = AlumniVerifier.buildAlumniIndex(configs);

    // Özet Çubuğunu Güncelle
    byId('dbFileName').textContent = state.alumniFileName;
    byId('dbStatTotal').textContent = state.alumniIndex.stats.totalRecords.toLocaleString('tr-TR') + ' Mezun Kaydı';
    byId('dbStatUniqueTc').textContent = state.alumniIndex.stats.uniqueTcCount.toLocaleString('tr-TR') + ' Tekil TC';
    byId('browseCountBadge').textContent = state.alumniIndex.stats.totalRecords.toLocaleString('tr-TR');

    const primaryCfg = configs[0];
    if (primaryCfg) {
      const m = primaryCfg.mapping;
      const h = primaryCfg.headers;
      const tcLabel = m.tcCol >= 0 ? h[m.tcCol] : 'Seçilmedi';
      const nameLabel = m.nameMode === 'split'
        ? ((m.firstNameCol >= 0 ? h[m.firstNameCol] : '?') + ' + ' + (m.lastNameCol >= 0 ? h[m.lastNameCol] : '?'))
        : (m.fullNameCol >= 0 ? h[m.fullNameCol] : 'Seçilmedi');
      byId('dbMappingSummary').textContent = 'TC Sütunu: ' + tcLabel + ' • İsim Sütunu: ' + nameLabel;
    }

    populateBrowseFilters();
    state.browsePage = 1;
    renderBrowseTable();
  }

  function renderQuickExampleChips() {
    const box = byId('quickExampleChips');
    if (!state.isDemoAlumni) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const sampleTc1 = makeSyntheticTc('100000001');
    const sampleTc2 = makeSyntheticTc('135792468');
    box.classList.remove('hidden');
    box.innerHTML =
      '<span>Örnek Senaryoları Deneyin:</span>' +
      '<button type="button" class="example-chip" data-q="' + sampleTc1 + '" data-n="">TC ile Kesin Doğrulama</button>' +
      '<button type="button" class="example-chip" data-q="' + sampleTc2 + '" data-n="Ayşe Yıldırım">Soyadı Değişikliği Kontrolü</button>' +
      '<button type="button" class="example-chip" data-q="cagri ozturk" data-n="">Türkçe Karakter Toleransı</button>' +
      '<button type="button" class="example-chip" data-q="Ahmet Yılmaz" data-n="">Aynı İsimde Çoklu Mezun</button>';
  }

  // ============================================================================
  // TEKLİ SORGULAMA EKRANI
  // ============================================================================

  function executeSingleQuery(recordHistory) {
    if (!state.alumniIndex) return;
    const rawQuery = byId('singleQueryInput').value;
    const compareName = byId('singleNameCompareInput').value;

    if (!rawQuery.trim() && !compareName.trim()) {
      byId('singleResultContainer').innerHTML = '';
      return;
    }

    const res = AlumniVerifier.verifySingleQuery(state.alumniIndex, rawQuery, compareName);
    renderSingleResult(res);

    if (recordHistory && res.status !== 'EMPTY') {
      addHistoryEntry(rawQuery, compareName, res);
    }
  }

  function getBannerClassAndIcon(status) {
    if (status === 'VERIFIED') {
      return { cls: 'status-verified', icon: '✓' };
    }
    if (status === 'VERIFIED_SURNAME_CHANGE') {
      return { cls: 'status-info', icon: '✓' };
    }
    if (
      status === 'VERIFIED_BY_NAME' ||
      status === 'MULTIPLE_NAME_MATCHES' ||
      status === 'PARTIAL_NAME_MATCHES' ||
      status === 'WARNING_NAME_MISMATCH'
    ) {
      return { cls: 'status-warning', icon: '!' };
    }
    return { cls: 'status-danger', icon: '✕' };
  }

  function renderSingleResult(res) {
    const container = byId('singleResultContainer');
    if (res.status === 'EMPTY') {
      container.innerHTML = '';
      return;
    }

    const theme = getBannerClassAndIcon(res.status);
    let html =
      '<div class="result-banner ' + theme.cls + '">' +
        '<div class="result-icon">' + theme.icon + '</div>' +
        '<div>' +
          '<h3 class="result-headline">' + escapeHtml(res.headline) + '</h3>' +
          '<p class="result-subline">' + escapeHtml(res.subline) + '</p>' +
        '</div>' +
      '</div>';

    // Yakın TC yazım hatası ipucu (1 rakam farkı / rakam yer değiştirmesi)
    if (res.nearTcHints && res.nearTcHints.length > 0) {
      html += '<div class="result-banner status-warning" style="margin-top:10px; padding:12px 16px;">' +
        '<div class="result-icon">?</div>' +
        '<div>' +
          '<strong style="display:block; font-size:0.9rem;">Olası TC Rakam Kayması / Yazım Hatası İpucu:</strong>';
      res.nearTcHints.forEach(function (h) {
        const yr = h.record.gradYear ? ' (' + escapeHtml(h.record.gradYear) + ')' : '';
        html += '<div style="font-size:0.85rem; margin-top:3px;">• ' +
          escapeHtml(h.hintType) + ': <strong>' + escapeHtml(h.record.fullName) + '</strong>' + yr +
          ' — Kayıtlı TC: ' + formatTcForDisplay(h.record.tc, 'hint-' + h.record.id) +
          '</div>';
      });
      html += '</div></div>';
    }

    if (res.matches && res.matches.length > 0) {
      if (res.status === 'NOT_FOUND' && res.queryName) {
        html += '<p style="margin:14px 0 6px; font-size:0.88rem; font-weight:600; color:var(--text-secondary);">Girilen TC bulunamadı ancak isimle eşleşen mezun kayıtları aşağıdadır:</p>';
      }

      html += '<div class="matches-list">';
      res.matches.forEach(function (m) {
        const rec = m.record;
        const badgeCls = m.matchType === 'TC_EXACT' ? 'badge-green' : (m.confidence >= 90 ? '' : 'badge-amber');
        const nameCmpHtml = (m.nameComparison && m.nameComparison.label)
          ? '<div style="margin-top:6px; font-size:0.8rem; color:var(--text-secondary);">• ' + escapeHtml(m.nameComparison.label) + '</div>'
          : '';

        html += '<div class="alumni-card">' +
          '<div class="alumni-card-header">' +
            '<div>' +
              '<h4 class="alumni-name">' + escapeHtml(rec.fullName || 'İsimsiz Kayıt') + '</h4>' +
              nameCmpHtml +
            '</div>' +
            '<span class="match-badge ' + badgeCls + '">' + escapeHtml(m.badgeText) + '</span>' +
          '</div>' +
          '<div class="alumni-meta-grid">' +
            '<div>' +
              '<span class="meta-item-label">T.C. Kimlik No</span>' +
              '<span class="meta-item-val">' + formatTcForDisplay(rec.tc, 'single-' + rec.id) + '</span>' +
            '</div>' +
            '<div>' +
              '<span class="meta-item-label">Mezuniyet Yılı / Dönem</span>' +
              '<span class="meta-item-val">' + escapeHtml(rec.gradYear || '—') + '</span>' +
            '</div>' +
            '<div>' +
              '<span class="meta-item-label">Bölüm / Alan / Sınıf</span>' +
              '<span class="meta-item-val">' + escapeHtml(rec.department || '—') + '</span>' +
            '</div>';

        // Ekstra sütunları göster (Mezuniyet yılı ve bölüm dışındakiler)
        const shownExtras = (rec.details || []).filter(function (d) {
          return d.value !== rec.gradYear && d.value !== rec.department;
        }).slice(0, 5);

        shownExtras.forEach(function (d) {
          html += '<div>' +
            '<span class="meta-item-label">' + escapeHtml(d.label) + '</span>' +
            '<span class="meta-item-val">' + escapeHtml(d.value) + '</span>' +
          '</div>';
        });

        html += '</div>' +
          '<div class="alumni-footer-source">' +
            '<span>Sekme: ' + escapeHtml(rec.sheetName) + '</span>' +
            '<span>Excel Satır No: ' + rec.excelRowNumber + '</span>' +
          '</div>' +
        '</div>';
      });
      html += '</div>';
    }

    container.innerHTML = html;
  }

  function addHistoryEntry(rawQuery, compareName, res) {
    const label = [rawQuery.trim(), compareName.trim()].filter(Boolean).join(' | ');
    if (!label) return;

    // Aynı sorgu en üstte varsa tekrar ekleme
    if (state.queryHistory.length > 0 && state.queryHistory[0].label === label) return;

    const now = new Date();
    const timeStr = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');

    state.queryHistory.unshift({
      rawQuery: rawQuery,
      compareName: compareName,
      label: label,
      headline: res.headline,
      status: res.status,
      time: timeStr
    });
    if (state.queryHistory.length > 12) state.queryHistory.pop();
    renderHistoryList();
  }

  function renderHistoryList() {
    const sec = byId('queryHistorySection');
    const listEl = byId('queryHistoryList');
    if (state.queryHistory.length === 0) {
      sec.classList.add('hidden');
      listEl.innerHTML = '';
      return;
    }

    sec.classList.remove('hidden');
    listEl.innerHTML = state.queryHistory.map(function (item, idx) {
      let pillClass = 'pill-notfound';
      if (item.status === 'VERIFIED') pillClass = 'pill-verified';
      else if (item.status === 'VERIFIED_SURNAME_CHANGE') pillClass = 'pill-surname';
      else if (item.status !== 'NOT_FOUND') pillClass = 'pill-review';

      const displayQuery = /^\d{11}$/.test(item.rawQuery.trim())
        ? AlumniVerifier.maskTc(item.rawQuery.trim(), state.maskTcMode) + (item.compareName ? (' | ' + item.compareName) : '')
        : item.label;

      return '<div class="history-item" data-hist-idx="' + idx + '">' +
        '<div><strong>' + escapeHtml(displayQuery) + '</strong> <span style="color:var(--text-muted); font-size:0.76rem; margin-left:6px;">' + item.time + '</span></div>' +
        '<span class="status-pill ' + pillClass + '">' + escapeHtml(item.headline) + '</span>' +
      '</div>';
    }).join('');
  }

  // ============================================================================
  // TOPLU BAŞVURU LİSTESİ KARŞILAŞTIRMA EKRANI
  // ============================================================================

  async function handleBatchFile(file) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = await XlsxEngine.readWorkbookBuffer(buf, file.name);
      if (!wb.sheets || wb.sheets.length === 0) {
        alert('Başvuru dosyasında okunabilir veri bulunamadı.');
        return;
      }
      loadBatchWorkbook(wb, file.name);
    } catch (err) {
      alert('Başvuru dosyası okunamadı:\n' + (err && err.message ? err.message : String(err)));
    }
  }

  function loadBatchWorkbook(wb, fileName) {
    state.batchFileName = fileName;
    state.batchWorkbook = wb;
    const firstSheet = wb.sheets[0];
    state.batchSheetStructure = AlumniVerifier.detectSheetStructure(firstSheet.rows);
    state.batchFilter = 'ALL';
    state.batchSearch = '';
    state.batchPage = 1;
    byId('batchSearchInput').value = '';

    runBatchComparison();

    byId('batchUploadArea').classList.add('hidden');
    byId('batchLoadedArea').classList.remove('hidden');
  }

  function runBatchComparison() {
    if (!state.alumniIndex || !state.batchWorkbook || !state.batchSheetStructure) return;
    const sheet = state.batchWorkbook.sheets[0];
    const cfg = {
      sheetName: sheet.name,
      rows: sheet.rows,
      headerRowIndex: state.batchSheetStructure.headerRowIndex,
      headers: state.batchSheetStructure.headers,
      mapping: state.batchSheetStructure.mapping
    };

    state.batchReport = AlumniVerifier.compareBatchList(state.alumniIndex, cfg);

    byId('batchFileNameLabel').textContent = state.batchFileName;
    const m = cfg.mapping;
    const h = cfg.headers;
    const tcName = m.tcCol >= 0 ? h[m.tcCol] : 'Yok';
    const nmName = m.nameMode === 'split'
      ? ((m.firstNameCol >= 0 ? h[m.firstNameCol] : '?') + ' + ' + (m.lastNameCol >= 0 ? h[m.lastNameCol] : '?'))
      : (m.fullNameCol >= 0 ? h[m.fullNameCol] : 'Yok');
    byId('batchMappingInfo').textContent = 'Eşleştirilen Başvuru Sütunları — TC: ' + tcName + ' • İsim: ' + nmName;

    const badge = byId('batchCountBadge');
    badge.textContent = String(state.batchReport.counts.total);
    badge.classList.remove('hidden');

    renderBatchStats();
    renderBatchTable();
  }

  function renderBatchStats() {
    if (!state.batchReport) return;
    const c = state.batchReport.counts;
    const verifiedTotal = c.verifiedExact + c.verifiedSurnameDiff;

    const cards = [
      { key: 'ALL', num: c.total, label: 'Toplam Başvuru', color: 'var(--text-primary)' },
      { key: 'VERIFIED_ALL', num: verifiedTotal, label: 'Mezun Doğrulandı (TC)', color: '#059669' },
      { key: 'REVIEW', num: c.reviewNeeded, label: 'İnceleme Gereken', color: '#d97706' },
      { key: 'NOT_FOUND', num: c.notFound + c.invalidOrEmpty, label: 'Bulunamayan / Hatalı', color: '#dc2626' }
    ];

    byId('batchStatsContainer').innerHTML = cards.map(function (card) {
      const activeCls = state.batchFilter === card.key ? 'active' : '';
      return '<button type="button" class="stat-filter-card ' + activeCls + '" data-batch-filter="' + card.key + '">' +
        '<span class="stat-filter-num" style="color:' + card.color + ';">' + card.num + '</span>' +
        '<span class="stat-filter-label">' + escapeHtml(card.label) + '</span>' +
      '</button>';
    }).join('');
  }

  function getFilteredBatchRows() {
    if (!state.batchReport) return [];
    const q = AlumniVerifier.foldAscii(state.batchSearch);

    return state.batchReport.results.filter(function (r) {
      if (state.batchFilter === 'VERIFIED_ALL') {
        if (r.category !== 'VERIFIED' && r.category !== 'VERIFIED_SURNAME') return false;
      } else if (state.batchFilter === 'REVIEW') {
        if (r.category !== 'REVIEW') return false;
      } else if (state.batchFilter === 'NOT_FOUND') {
        if (r.category !== 'NOT_FOUND' && r.category !== 'INVALID') return false;
      }

      if (!q) return true;
      const hay = AlumniVerifier.foldAscii(
        [r.applicantTc, r.applicantName, r.statusLabel, r.note, r.matchedAlumni ? r.matchedAlumni.fullName : ''].join(' ')
      );
      return hay.indexOf(q) !== -1;
    });
  }

  function renderBatchTable() {
    const filtered = getFilteredBatchRows();
    byId('batchFilteredCountLabel').textContent = filtered.length + ' kayıt gösteriliyor';

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.batchPage > totalPages) state.batchPage = totalPages;
    const start = (state.batchPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    const tbody = byId('batchTableBody');
    if (pageItems.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:24px; color:var(--text-muted);">Seçili filtreye uygun başvuru kaydı yok.</td></tr>';
    } else {
      tbody.innerHTML = pageItems.map(function (item) {
        let pillCls = 'pill-notfound';
        if (item.category === 'VERIFIED') pillCls = 'pill-verified';
        else if (item.category === 'VERIFIED_SURNAME') pillCls = 'pill-surname';
        else if (item.category === 'REVIEW') pillCls = 'pill-review';

        const m = item.matchedAlumni;
        const gradDept = m ? [m.gradYear, m.department].filter(Boolean).join(' • ') : '—';

        return '<tr>' +
          '<td>' + item.rowNumber + '</td>' +
          '<td>' + formatTcForDisplay(item.applicantTc, 'batch-' + item.rowNumber) + '</td>' +
          '<td><strong>' + escapeHtml(item.applicantName || '—') + '</strong></td>' +
          '<td><span class="status-pill ' + pillCls + '">' + escapeHtml(item.statusLabel) + '</span></td>' +
          '<td>' + escapeHtml(m ? m.fullName : '—') + '</td>' +
          '<td>' + escapeHtml(gradDept || '—') + '</td>' +
          '<td style="color:var(--text-secondary); font-size:0.81rem;">' + escapeHtml(item.note) + '</td>' +
        '</tr>';
      }).join('');
    }

    renderPaginationBar('batchPaginationBar', state.batchPage, totalPages, function (newPage) {
      state.batchPage = newPage;
      renderBatchTable();
    });
  }

  function exportBatchReportXlsx() {
    if (!state.batchReport) return;
    const origHeaders = state.batchReport.headers || [];
    const headerRow = origHeaders.concat([
      'Doğrulama Sonucu',
      'Okul Kaydındaki Ad Soyad',
      'Okul Mezuniyet Yılı',
      'Okul Bölüm / Alan',
      'Detaylı Açıklama'
    ]);

    const reportRows = [headerRow];
    state.batchReport.results.forEach(function (item) {
      const base = [];
      for (let i = 0; i < origHeaders.length; i++) {
        base.push(item.rawRow[i] != null ? String(item.rawRow[i]) : '');
      }
      const m = item.matchedAlumni;
      base.push(
        item.statusLabel,
        m ? m.fullName : '',
        m ? m.gradYear : '',
        m ? m.department : '',
        item.note
      );
      reportRows.push(base);
    });

    const c = state.batchReport.counts;
    const summaryRows = [
      ['Rapor Kalemi', 'Değer'],
      ['Rapor Oluşturma Tarihi', new Date().toLocaleString('tr-TR')],
      ['Baz Alınan Mezun Listesi', state.alumniFileName],
      ['Kontrol Edilen Başvuru Dosyası', state.batchFileName],
      ['Toplam Başvuru Sayısı', String(c.total)],
      ['Kesin Doğrulanan (TC ve İsim Uyumlu)', String(c.verifiedExact)],
      ['Doğrulanan (TC Eşleşti - Soyadı Farklılığı)', String(c.verifiedSurnameDiff)],
      ['İnceleme Gereken (Sadece İsim / Uyuşmazlık)', String(c.reviewNeeded)],
      ['Mezun Listesinde Bulunamayan', String(c.notFound)],
      ['Eksik / Boş Veri', String(c.invalidOrEmpty)]
    ];

    const xlsxBytes = XlsxEngine.writeWorkbookBuffer([
      { name: 'Dogrulama Raporu', rows: reportRows },
      { name: 'Ozet Istatistik', rows: summaryRows }
    ]);

    const blob = new Blob([xlsxBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const cleanBase = state.batchFileName.replace(/\.[^.]+$/, '');
    a.href = url;
    a.download = cleanBase + '_Mezun_Dogrulama_Raporu.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  // ============================================================================
  // YÜKLÜ MEZUN LİSTESİNE GÖZ ATMA EKRANI
  // ============================================================================

  function populateBrowseFilters() {
    if (!state.alumniIndex) return;
    const years = new Set();
    const depts = new Set();

    state.alumniIndex.records.forEach(function (r) {
      if (r.gradYear) years.add(r.gradYear);
      if (r.department) depts.add(r.department);
    });

    const yearSel = byId('browseYearFilter');
    const deptSel = byId('browseDeptFilter');

    const sortedYears = Array.from(years).sort();
    yearSel.innerHTML = '<option value="">Tüm Mezuniyet Yılları</option>' +
      sortedYears.map(function (y) { return '<option value="' + escapeHtml(y) + '">' + escapeHtml(y) + '</option>'; }).join('');

    const sortedDepts = Array.from(depts).sort(function (a, b) { return a.localeCompare(b, 'tr'); });
    deptSel.innerHTML = '<option value="">Tüm Bölümler / Alanlar</option>' +
      sortedDepts.map(function (d) { return '<option value="' + escapeHtml(d) + '">' + escapeHtml(d) + '</option>'; }).join('');

    state.browseYear = '';
    state.browseDept = '';
  }

  function renderBrowseTable() {
    if (!state.alumniIndex) return;
    const q = AlumniVerifier.foldAscii(state.browseSearch);
    const digitsQ = state.browseSearch.replace(/\D/g, '');

    const filtered = state.alumniIndex.records.filter(function (rec) {
      if (state.browseYear && rec.gradYear !== state.browseYear) return false;
      if (state.browseDept && rec.department !== state.browseDept) return false;
      if (!q && !digitsQ) return true;
      if (digitsQ.length >= 3 && rec.tc.indexOf(digitsQ) !== -1) return true;
      const hay = [rec.normFullAscii, AlumniVerifier.foldAscii(rec.department), AlumniVerifier.foldAscii(rec.gradYear)].join(' ');
      return hay.indexOf(q) !== -1;
    });

    byId('browseCountInfo').textContent = filtered.length.toLocaleString('tr-TR') + ' kayıt listeleniyor';

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.browsePage > totalPages) state.browsePage = totalPages;
    const start = (state.browsePage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    const tbody = byId('browseTableBody');
    if (pageItems.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:24px; color:var(--text-muted);">Kayıt bulunamadı.</td></tr>';
    } else {
      tbody.innerHTML = pageItems.map(function (rec) {
        const extras = (rec.details || [])
          .filter(function (d) { return d.value !== rec.gradYear && d.value !== rec.department; })
          .slice(0, 3)
          .map(function (d) { return escapeHtml(d.label + ': ' + d.value); })
          .join(' • ');

        return '<tr>' +
          '<td>' + rec.id + '</td>' +
          '<td>' + formatTcForDisplay(rec.tc, 'browse-' + rec.id) + '</td>' +
          '<td><strong>' + escapeHtml(rec.fullName || '—') + '</strong></td>' +
          '<td>' + escapeHtml(rec.gradYear || '—') + '</td>' +
          '<td>' + escapeHtml(rec.department || '—') + '</td>' +
          '<td style="font-size:0.8rem; color:var(--text-secondary);">' + (extras || '—') + '</td>' +
          '<td style="font-size:0.78rem; color:var(--text-muted);">' + escapeHtml(rec.sheetName) + ' (Satır ' + rec.excelRowNumber + ')</td>' +
        '</tr>';
      }).join('');
    }

    renderPaginationBar('browsePaginationBar', state.browsePage, totalPages, function (newPage) {
      state.browsePage = newPage;
      renderBrowseTable();
    });
  }

  function renderPaginationBar(elId, currentPage, totalPages, onPageChange) {
    const bar = byId(elId);
    if (totalPages <= 1) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML =
      '<span>Sayfa ' + currentPage + ' / ' + totalPages + '</span>' +
      '<div style="display:flex; gap:6px;">' +
        '<button type="button" class="btn btn-secondary btn-sm" data-page="prev" ' + (currentPage <= 1 ? 'disabled' : '') + '>← Önceki</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-page="next" ' + (currentPage >= totalPages ? 'disabled' : '') + '>Sonraki →</button>' +
      '</div>';

    const prevBtn = bar.querySelector('[data-page="prev"]');
    const nextBtn = bar.querySelector('[data-page="next"]');
    if (prevBtn) prevBtn.addEventListener('click', function () { if (currentPage > 1) onPageChange(currentPage - 1); });
    if (nextBtn) nextBtn.addEventListener('click', function () { if (currentPage < totalPages) onPageChange(currentPage + 1); });
  }

  // ============================================================================
  // SÜTUN EŞLEŞTİRME MODALI
  // ============================================================================

  function getModalTargetSheetAndStructure() {
    if (state.mappingTarget === 'batch') {
      return {
        sheet: state.batchWorkbook.sheets[0],
        structure: state.batchSheetStructure
      };
    }
    const idx = state.selectedSheetMode === '__ALL__' ? 0 : (parseInt(state.selectedSheetMode, 10) || 0);
    return {
      sheet: state.alumniWorkbook.sheets[idx],
      structure: state.sheetStructures[idx]
    };
  }

  function openMappingModal(target) {
    state.mappingTarget = target;
    const info = getModalTargetSheetAndStructure();
    if (!info.sheet || !info.structure) return;

    byId('mappingModalTitle').textContent = target === 'batch'
      ? 'Başvuru Listesi Sütun Eşleştirmesi'
      : 'Ana Mezun Listesi Sütun Eşleştirmesi';

    byId('mapExtraGroup').classList.toggle('hidden', target === 'batch');

    const rows = info.sheet.rows || [];
    const st = info.structure;

    // Başlık satırı seçiciyi doldur
    const hdrSelect = byId('mapHeaderRowSelect');
    hdrSelect.innerHTML = '';
    const optNone = document.createElement('option');
    optNone.value = '-1';
    optNone.textContent = 'Başlık Satırı Yok (1. satırdan veriyi oku)';
    hdrSelect.appendChild(optNone);

    const maxHdrScan = Math.min(15, rows.length);
    for (let r = 0; r < maxHdrScan; r++) {
      const previewText = (rows[r] || []).slice(0, 4).filter(Boolean).join(' | ').slice(0, 55);
      const opt = document.createElement('option');
      opt.value = String(r);
      opt.textContent = (r + 1) + '. Satır: ' + (previewText || '(Boş)');
      hdrSelect.appendChild(opt);
    }
    hdrSelect.value = String(st.headerRowIndex);

    populateMappingColumnDropdowns(rows, st.headerRowIndex, st.mapping);
    byId('mappingModal').classList.remove('hidden');
  }

  function buildHeadersForRow(rows, headerRowIdx) {
    let maxCols = 0;
    const limit = Math.min(rows.length, 30);
    for (let r = 0; r < limit; r++) {
      if (rows[r] && rows[r].length > maxCols) maxCols = rows[r].length;
    }
    const hdrRow = headerRowIdx >= 0 ? (rows[headerRowIdx] || []) : [];
    const headers = [];
    for (let c = 0; c < maxCols; c++) {
      const txt = hdrRow[c] != null ? String(hdrRow[c]).trim() : '';
      headers.push(txt || ('Sütun ' + (c + 1)));
    }
    return headers;
  }

  function fillColSelect(selectId, headers, selectedVal, noneLabel) {
    const sel = byId(selectId);
    sel.innerHTML = '<option value="-1">' + escapeHtml(noneLabel || '— Yok / Seçilmedi —') + '</option>' +
      headers.map(function (h, idx) {
        return '<option value="' + idx + '">Sütun ' + (idx + 1) + ': ' + escapeHtml(h) + '</option>';
      }).join('');
    sel.value = String(selectedVal != null && selectedVal < headers.length ? selectedVal : -1);
  }

  function populateMappingColumnDropdowns(rows, headerRowIdx, mapping) {
    const headers = buildHeadersForRow(rows, headerRowIdx);
    fillColSelect('mapTcColSelect', headers, mapping.tcCol, '— TC Kimlik Sütunu Yok —');
    byId('mapNameModeSelect').value = mapping.nameMode || 'full';
    fillColSelect('mapFullNameColSelect', headers, mapping.fullNameCol, '— Ad Soyad Sütunu Seçin —');
    fillColSelect('mapFirstNameColSelect', headers, mapping.firstNameCol, '— Ad Sütunu Seçin —');
    fillColSelect('mapLastNameColSelect', headers, mapping.lastNameCol, '— Soyad Sütunu Seçin —');
    fillColSelect('mapGradYearColSelect', headers, mapping.gradYearCol, '— Mezuniyet Yılı Sütunu Yok —');
    fillColSelect('mapDeptColSelect', headers, mapping.departmentCol, '— Bölüm / Alan Sütunu Yok —');

    syncNameModeVisibility();
    renderMappingPreview();
  }

  function syncNameModeVisibility() {
    const isSplit = byId('mapNameModeSelect').value === 'split';
    byId('mapFullNameGroup').classList.toggle('hidden', isSplit);
    byId('mapSplitNameGroup').classList.toggle('hidden', !isSplit);
  }

  function readDraftMappingFromModal(headersLen) {
    const tcCol = parseInt(byId('mapTcColSelect').value, 10);
    const nameMode = byId('mapNameModeSelect').value;
    const fullNameCol = parseInt(byId('mapFullNameColSelect').value, 10);
    const firstNameCol = parseInt(byId('mapFirstNameColSelect').value, 10);
    const lastNameCol = parseInt(byId('mapLastNameColSelect').value, 10);
    const gradYearCol = parseInt(byId('mapGradYearColSelect').value, 10);
    const departmentCol = parseInt(byId('mapDeptColSelect').value, 10);

    const used = new Set([tcCol]);
    if (nameMode === 'split') {
      used.add(firstNameCol);
      used.add(lastNameCol);
    } else {
      used.add(fullNameCol);
    }

    const extraCols = [];
    for (let c = 0; c < headersLen; c++) {
      if (!used.has(c)) extraCols.push(c);
    }

    return {
      tcCol: tcCol,
      nameMode: nameMode,
      fullNameCol: fullNameCol,
      firstNameCol: firstNameCol,
      lastNameCol: lastNameCol,
      gradYearCol: gradYearCol,
      departmentCol: departmentCol,
      extraCols: extraCols
    };
  }

  function renderMappingPreview() {
    const info = getModalTargetSheetAndStructure();
    const rows = info.sheet.rows || [];
    const headerRowIdx = parseInt(byId('mapHeaderRowSelect').value, 10);
    const headers = buildHeadersForRow(rows, headerRowIdx);
    const draft = readDraftMappingFromModal(headers.length);

    const start = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
    const sampleRows = rows.slice(start, start + 4);
    const tbody = byId('mappingPreviewBody');

    if (sampleRows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">Önizlenecek veri satırı yok.</td></tr>';
      return;
    }

    tbody.innerHTML = sampleRows.map(function (r) {
      const tc = draft.tcCol >= 0 ? AlumniVerifier.cleanTc(r[draft.tcCol]) : '';
      const name = draft.nameMode === 'split'
        ? ([draft.firstNameCol >= 0 ? r[draft.firstNameCol] : '', draft.lastNameCol >= 0 ? r[draft.lastNameCol] : ''].filter(Boolean).join(' '))
        : (draft.fullNameCol >= 0 ? (r[draft.fullNameCol] || '') : '');
      const yr = draft.gradYearCol >= 0 ? (r[draft.gradYearCol] || '') : '';
      const dp = draft.departmentCol >= 0 ? (r[draft.departmentCol] || '') : '';

      return '<tr>' +
        '<td class="tc-mono">' + escapeHtml(AlumniVerifier.maskTc(tc, state.maskTcMode)) + '</td>' +
        '<td><strong>' + escapeHtml(name || '—') + '</strong></td>' +
        '<td>' + escapeHtml(yr || '—') + '</td>' +
        '<td>' + escapeHtml(dp || '—') + '</td>' +
      '</tr>';
    }).join('');
  }

  function saveMappingFromModal() {
    const info = getModalTargetSheetAndStructure();
    const rows = info.sheet.rows || [];
    const headerRowIdx = parseInt(byId('mapHeaderRowSelect').value, 10);
    const headers = buildHeadersForRow(rows, headerRowIdx);
    const newMapping = readDraftMappingFromModal(headers.length);

    if (newMapping.tcCol < 0 && newMapping.nameMode === 'full' && newMapping.fullNameCol < 0) {
      alert('Lütfen en azından TC Kimlik No veya Ad Soyad sütunlarından birini seçin.');
      return;
    }

    if (state.mappingTarget === 'batch') {
      state.batchSheetStructure = {
        headerRowIndex: headerRowIdx,
        headers: headers,
        mapping: newMapping
      };
      byId('mappingModal').classList.add('hidden');
      runBatchComparison();
      return;
    }

    if (state.selectedSheetMode === '__ALL__') {
      // Tüm sekmeler aynı şablondaysa hepsine uygula
      state.sheetStructures = state.alumniWorkbook.sheets.map(function (sh) {
        const shHeaders = buildHeadersForRow(sh.rows, headerRowIdx);
        return {
          headerRowIndex: headerRowIdx,
          headers: shHeaders,
          mapping: readDraftMappingFromModal(shHeaders.length)
        };
      });
    } else {
      const idx = parseInt(state.selectedSheetMode, 10) || 0;
      state.sheetStructures[idx] = {
        headerRowIndex: headerRowIdx,
        headers: headers,
        mapping: newMapping
      };
    }

    byId('mappingModal').classList.add('hidden');
    rebuildAlumniIndex();
    executeSingleQuery(false);
    if (state.batchWorkbook && state.batchSheetStructure) {
      runBatchComparison();
    }
  }

  // ============================================================================
  // SEKME GEÇİŞLERİ VE OLAY DİNLEYİCİLERİ
  // ============================================================================

  function switchTab(tabKey) {
    const map = {
      single: { btn: 'tabBtnSingle', panel: 'panelSingle' },
      batch: { btn: 'tabBtnBatch', panel: 'panelBatch' },
      browse: { btn: 'tabBtnBrowse', panel: 'panelBrowse' }
    };
    Object.keys(map).forEach(function (k) {
      const active = k === tabKey;
      const btn = byId(map[k].btn);
      const panel = byId(map[k].panel);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      panel.classList.toggle('hidden', !active);
    });
  }

  function wireDropzone(dropzoneEl, fileInputEl, onFileSelected) {
    dropzoneEl.addEventListener('dragover', function (e) {
      e.preventDefault();
      dropzoneEl.classList.add('dragover');
    });
    dropzoneEl.addEventListener('dragleave', function () {
      dropzoneEl.classList.remove('dragover');
    });
    dropzoneEl.addEventListener('drop', function (e) {
      e.preventDefault();
      dropzoneEl.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        onFileSelected(e.dataTransfer.files[0]);
      }
    });
    fileInputEl.addEventListener('change', function () {
      if (fileInputEl.files && fileInputEl.files[0]) {
        onFileSelected(fileInputEl.files[0]);
        fileInputEl.value = '';
      }
    });
  }

  function initEvents() {
    // TC Gizlilik Maskeleme Anahtarı
    byId('btnToggleMask').addEventListener('click', function () {
      state.maskTcMode = !state.maskTcMode;
      state.revealedTcIds.clear();
      byId('btnToggleMask').textContent = state.maskTcMode
        ? 'TC Gizlilik: Açık (123*****90)'
        : 'TC Gizlilik: Kapalı (Tam Görünüm)';
      executeSingleQuery(false);
      renderHistoryList();
      if (state.batchReport) renderBatchTable();
      if (state.alumniIndex) renderBrowseTable();
    });

    // Bireysel TC Göster/Gizle Tıklaması (Event Delegation)
    document.addEventListener('click', function (e) {
      const toggleBtn = e.target.closest('[data-toggle-tc]');
      if (toggleBtn) {
        const key = toggleBtn.getAttribute('data-toggle-tc');
        if (state.revealedTcIds.has(key)) state.revealedTcIds.delete(key);
        else state.revealedTcIds.add(key);
        executeSingleQuery(false);
        if (state.batchReport) renderBatchTable();
        if (state.alumniIndex) renderBrowseTable();
      }
    });

    // Ana Mezun Dosyası Seçme / Sürükleme
    byId('btnPickAlumniFile').addEventListener('click', function (e) {
      e.stopPropagation();
      byId('alumniFileInput').click();
    });
    byId('btnLoadDemoData').addEventListener('click', function (e) {
      e.stopPropagation();
      loadAlumniWorkbook(createDemoAlumniWorkbook(), 'Ornek_Okul_Mezun_Listesi.xlsx (Demo)', true);
    });
    byId('alumniDropzone').addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      byId('alumniFileInput').click();
    });
    wireDropzone(byId('alumniDropzone'), byId('alumniFileInput'), handleAlumniFile);

    // Üst Özet Çubuğu Kontrolleri
    byId('alumniSheetSelect').addEventListener('change', function (e) {
      state.selectedSheetMode = e.target.value;
      rebuildAlumniIndex();
      executeSingleQuery(false);
      if (state.batchWorkbook && state.batchSheetStructure) runBatchComparison();
    });
    byId('btnOpenAlumniMapping').addEventListener('click', function () {
      openMappingModal('alumni');
    });
    byId('btnReplaceAlumniFile').addEventListener('click', function () {
      byId('alumniFileInput').click();
    });
    byId('btnClearAlumniDb').addEventListener('click', function () {
      state.alumniWorkbook = null;
      state.alumniIndex = null;
      state.queryHistory = [];
      state.revealedTcIds.clear();
      byId('workspaceMain').classList.add('hidden');
      byId('dbSummarySection').classList.add('hidden');
      byId('uploadSection').classList.remove('hidden');
      renderHistoryList();
    });

    // Sekmeler
    byId('tabBtnSingle').addEventListener('click', function () { switchTab('single'); });
    byId('tabBtnBatch').addEventListener('click', function () { switchTab('batch'); });
    byId('tabBtnBrowse').addEventListener('click', function () { switchTab('browse'); });

    // Tekli Sorgulama
    let liveTimer = null;
    function scheduleLiveVerify() {
      clearTimeout(liveTimer);
      liveTimer = setTimeout(function () {
        executeSingleQuery(false);
      }, 140);
    }

    byId('singleQueryInput').addEventListener('input', scheduleLiveVerify);
    byId('singleNameCompareInput').addEventListener('input', scheduleLiveVerify);
    byId('singleVerifyForm').addEventListener('submit', function (e) {
      e.preventDefault();
      clearTimeout(liveTimer);
      executeSingleQuery(true);
    });
    byId('btnClearSingleQuery').addEventListener('click', function () {
      byId('singleQueryInput').value = '';
      byId('singleNameCompareInput').value = '';
      byId('singleResultContainer').innerHTML = '';
      byId('singleQueryInput').focus();
    });

    byId('quickExampleChips').addEventListener('click', function (e) {
      const chip = e.target.closest('.example-chip');
      if (!chip) return;
      byId('singleQueryInput').value = chip.getAttribute('data-q') || '';
      byId('singleNameCompareInput').value = chip.getAttribute('data-n') || '';
      executeSingleQuery(true);
    });

    byId('queryHistoryList').addEventListener('click', function (e) {
      const row = e.target.closest('[data-hist-idx]');
      if (!row) return;
      const item = state.queryHistory[parseInt(row.getAttribute('data-hist-idx'), 10)];
      if (!item) return;
      byId('singleQueryInput').value = item.rawQuery;
      byId('singleNameCompareInput').value = item.compareName;
      executeSingleQuery(false);
    });
    byId('btnClearHistory').addEventListener('click', function () {
      state.queryHistory = [];
      renderHistoryList();
    });

    // Toplu Başvuru Karşılaştırma
    byId('btnPickBatchFile').addEventListener('click', function (e) {
      e.stopPropagation();
      byId('batchFileInput').click();
    });
    byId('btnLoadDemoBatch').addEventListener('click', function (e) {
      e.stopPropagation();
      loadBatchWorkbook(createDemoBatchWorkbook(), 'Ornek_Dernek_Basvuru_Listesi.xlsx (Demo)');
    });
    byId('batchDropzone').addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      byId('batchFileInput').click();
    });
    wireDropzone(byId('batchDropzone'), byId('batchFileInput'), handleBatchFile);

    byId('btnOpenBatchMapping').addEventListener('click', function () {
      openMappingModal('batch');
    });
    byId('btnExportBatchXlsx').addEventListener('click', exportBatchReportXlsx);
    byId('btnResetBatch').addEventListener('click', function () {
      state.batchWorkbook = null;
      state.batchReport = null;
      byId('batchLoadedArea').classList.add('hidden');
      byId('batchUploadArea').classList.remove('hidden');
      byId('batchCountBadge').classList.add('hidden');
    });

    byId('batchStatsContainer').addEventListener('click', function (e) {
      const card = e.target.closest('[data-batch-filter]');
      if (!card) return;
      state.batchFilter = card.getAttribute('data-batch-filter');
      state.batchPage = 1;
      renderBatchStats();
      renderBatchTable();
    });

    byId('batchSearchInput').addEventListener('input', function (e) {
      state.batchSearch = e.target.value;
      state.batchPage = 1;
      renderBatchTable();
    });

    // Göz Atma Filtreleri
    byId('browseSearchInput').addEventListener('input', function (e) {
      state.browseSearch = e.target.value;
      state.browsePage = 1;
      renderBrowseTable();
    });
    byId('browseYearFilter').addEventListener('change', function (e) {
      state.browseYear = e.target.value;
      state.browsePage = 1;
      renderBrowseTable();
    });
    byId('browseDeptFilter').addEventListener('change', function (e) {
      state.browseDept = e.target.value;
      state.browsePage = 1;
      renderBrowseTable();
    });

    // Sütun Eşleştirme Modalı Kontrolleri
    byId('mapHeaderRowSelect').addEventListener('change', function () {
      const info = getModalTargetSheetAndStructure();
      const hdrIdx = parseInt(byId('mapHeaderRowSelect').value, 10);
      const currentDraft = readDraftMappingFromModal(100);
      populateMappingColumnDropdowns(info.sheet.rows || [], hdrIdx, currentDraft);
    });
    byId('mapNameModeSelect').addEventListener('change', function () {
      syncNameModeVisibility();
      renderMappingPreview();
    });
    [
      'mapTcColSelect',
      'mapFullNameColSelect',
      'mapFirstNameColSelect',
      'mapLastNameColSelect',
      'mapGradYearColSelect',
      'mapDeptColSelect'
    ].forEach(function (id) {
      byId(id).addEventListener('change', renderMappingPreview);
    });

    function closeModal() {
      byId('mappingModal').classList.add('hidden');
    }
    byId('btnCloseMappingModal').addEventListener('click', closeModal);
    byId('btnCancelMapping').addEventListener('click', closeModal);
    byId('btnSaveMapping').addEventListener('click', saveMappingFromModal);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !byId('mappingModal').classList.contains('hidden')) {
        closeModal();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', initEvents);
})();
