# Mezun Doğrulama ve Eşleştirme Aracı

Mezunlar derneği yönetim kurulu için geliştirilmiş, **%100 çevrimdışı (sunucusuz) çalışan** TC Kimlik Numarası ve Ad-Soyad tabanlı mezun doğrulama aracı.

**Canlı Önizleme (Demo):** https://batuhanyilmaz2814.github.io/mezun-izleme-araci/
*(Açılan sayfada **"Örnek Mezun Verisiyle Hemen Dene"** butonuna tıklayarak tüm özellikleri anında test edebilirsiniz.)*

## Öne Çıkan Özellikler

- **%100 Çevrimdışı & KVKK Güvenli:** Kurulum, sunucu veya internet bağlantısı gerektirmez. Tarayıcı güvenlik politikası (`Content-Security-Policy: connect-src 'none'`) ile dış ağ erişimi kilitlenmiştir; TC Kimlik verileri bilgisayardan dışarı çıkmaz.
- **Geniş Dosya Formatı Desteği:**
  - Modern Excel (`.xlsx`)
  - Klasik Excel ve e-Okul / ÖBS tablo çıktıları (`.xls`)
  - Türkçe karakter uyumlu CSV / TSV (`.csv`, UTF-8 ve Windows-1254 otomatik algılama)
  - Çoklu sayfa (sekme) birleştirme desteği (örn. `2018 Mezunları`, `2019 Mezunları` sekmelerini tek seferde birleştirerek arama)
- **Akıllı Sütun & Başlık Tanıma:** Üst satırlarda okul başlığı bulunsa bile tablo başlık satırını otomatik tespit eder; `Ad Soyad` tek sütun veya `Ad` + `Soyad` ayrı sütun yapılarını tanır ve istendiğinde arayüzden değiştirilebilir.
- **Tekli Mezun Sorgulama:**
  - TC Kimlik No ile anında kesin doğrulama ve resmi **T.C. Kimlik No algoritma (checksum)** kontrolü
  - TC doğrulandığında **evlilik / soyadı değişikliği** durumlarını otomatik fark edip bilgilendirme
  - **Türkçe karakter toleranslı arama** (`cagri ozturk` yazıldığında `Çağrı Öztürk` kaydını bulma)
  - Aynı isimde birden fazla mezun olduğunda tüm kayıtları mezuniyet yılı ve bölümüyle listeleme
  - Yanlış tuşlanan 11 haneli TC numaralarında 1 rakam hatası / rakam yer değiştirmesi ipucu
- **Toplu Başvuru Listesi Karşılaştırma:**
  - Dernek üyelik başvuru formundan alınan Excel/CSV listesini ana mezun listesiyle saniyeler içinde topluca karşılaştırır ve tek tıkla detaylı **`.xlsx` doğrulama raporu** üretir.
- **TC Gizlilik Modu (Maskeleme):** Ekran paylaşımı veya ortak çalışma sırasında TC numaralarını `123*****90` biçiminde maskeler.

## Kullanım (Kurulum Gerektirmez)

1. Proje klasöründeki **`index.html`** dosyasına çift tıklayarak herhangi bir güncel tarayıcıda (Chrome, Edge, Firefox, Brave) açın.
2. Okulun ana mezun Excel dosyasını ekrana sürükleyip bırakın (veya test etmek için `ornek_veriler/` klasöründeki örnek dosyaları ya da ekrandaki **"Örnek Mezun Verisiyle Hemen Dene"** butonunu kullanın).
3. **Tekli Mezun Sorgulama** sekmesinden isim veya TC Kimlik No ile arama yapın ya da **Toplu Başvuru Listesi Karşılaştır** sekmesinden başvuru Excel'inizi yükleyip doğrulama raporunu indirin.

## Klasör Yapısı

```text
├── index.html                  # Çift tıklayıp çalıştırılan ana uygulama arayüzü
├── css/
│   └── styles.css              # Çevrimdışı kurumsal arayüz stilleri
├── js/
│   ├── xlsx-engine.js          # Saf JS .xlsx/.xls/.csv okuma ve .xlsx rapor yazma motoru
│   ├── verifier.js             # TC algoritma kontrolü, Türkçe normalizasyon ve eşleştirme motoru
│   └── app.js                  # Arayüz ve durum yönetimi
└── ornek_veriler/
    ├── Ornek_Okul_Mezun_Listesi.xlsx
    └── Ornek_Dernek_Basvuru_Listesi.xlsx
```

> **KVKK Notu:** `.gitignore` dosyası gerçek `.xlsx`, `.xls` ve `.csv` dosyalarının yanlışlıkla Git deposuna eklenmesini engelleyecek şekilde yapılandırılmıştır (yalnızca `ornek_veriler/` altındaki sentetik şablonlara izin verilir).

## Lisans

Bu proje **MIT Lisansı** altında lisanslanmıştır. Ayrıntılar için [LICENSE](./LICENSE) dosyasına göz atabilirsiniz. Uygulama açık kaynaklı bir doğrulama aracı olarak "olduğu gibi" sunulmakta olup, işlenen gerçek mezun/üye verilerinin 6698 sayılı KVKK kapsamındaki güvenliği ve hukuka uygun kullanımı ilgili dernek/kurum yönetiminin sorumluluğundadır.

