# Demetevler Çatı GES Planlama — MVP

Ankara / Yenimahalle / Demetevler pilot alanında çatı üstü güneş enerjisi potansiyelini
bina ölçeğinde çıkaran, CO₂ kazancını hesaplayan ve **hangi binalara önce panel
konulması gerektiğini** afet dayanıklılığı odaklı bir puanla sıralayan belediye
planlama haritası prototipi.

Tamamen statik çalışır: derleme adımı, npm veya veritabanı gerekmez. Harita ve veri
tarayıcıda çalışır; veri hazırlığı Python ile yapılır.

![özet](https://img.shields.io/badge/veri-OpenStreetMap%20%C2%B7%20ODbL-0b6b5b)
![durum](https://img.shields.io/badge/durum-MVP-e9962f)

## Ekranda neler var?

- **KPI'lar:** 5.137 uygun bina · 166,3 ha çatı · 152,2 MWp teknik potansiyel ·
  212,3 GWh/yıl üretim · 93.393 t/yıl CO₂ azaltımı · 106 kritik tesis.
- **Senaryo:** öncelik sırasına göre ilk N binayı seçer; anlık kurulu güç, üretim,
  CO₂ ve hane eşdeğerini gösterir. 100 / 250 / 500 / 1.000 / Tümü hızlı seçimleri vardır.
- **Öncelik politikası:** Dengeli · Maks. CO₂ · Afet önceliği. Ağırlıklar anında değişir.
- **Harita görünümleri:** Güneş (üretim), Öncelik (puan), Afet (kritik tesisler ve
  enerji adası adayları). Altlık olarak Harita veya Uydu seçilebilir.
- **Bina detayı:** çatı alanı, kullanılabilir alan, kWp, yıllık üretim, CO₂, hane
  eşdeğeri, puanın bileşenleri (üretim / afet kritikliği / verim).
- **CSV indir:** filtrelenmiş tüm binaların öncelik sıralaması; Excel'de açılır.

## Veri

| Katman | Kaynak | Not |
|---|---|---|
| Bina ayak izleri | OpenStreetMap / Overpass API | 5.137 bina, 2,9 × 2,9 km pilot alan |
| Kritik tesisler | OSM `amenity`, `emergency=assembly_point` | 73 harita noktası, 106 kritik bina |
| Altlık harita | Esri World Light Gray / World Imagery | İnternet gerektirir |
| Üretim katsayıları | Ankara için tipik değerler | Aşağıdaki varsayımlar |

Veri üretim tarihi arayüzün sol alt köşesinde ve `data/summary.json` içinde yazar.

### Veriyi yenileme
```powershell
python scripts/fetch_overpass.py      # OSM'den ham veri (data/raw/)
python scripts/build_dataset.py       # GeoJSON + özet (data/)
```
Farklı bir mahalle için `scripts/fetch_overpass.py` içindeki `DEFAULT_BBOX` ve
`scripts/build_dataset.py` içindeki `bbox` değerlerini değiştirin.

## Model ve varsayımlar

### Çatı güneş potansiyeli
- Kullanılabilir alan: düz çatı **%50**, eğimli çatı **%62**, bilinmeyen **%45**.
- Kurulu güç: kullanılabilir alan ÷ **5,5 m²/kWp**.
- Yıllık üretim: `kWp × 1.580 kWh/kWp × yön faktörü × 0,92`.
  - 1.580 kWh/kWp, Ankara'da optimum eğimde tipik yıllık verim.
  - Yön faktörü: güney 1,00 · doğu/batı ≈0,80 · kuzey ≈0,60; eğimli çatıda iki
    yüzeyin ortalaması. Düz çatıda paneller optimum eğimle kabul edilir.
- CO₂: `üretim × 0,44 kg CO₂/kWh` (Türkiye şebeke emisyon yoğunluğu varsayımı).
- Hane eşdeğeri: yıllık **3.000 kWh** hane tüketimi.

### Öncelik puanı (0–100)
```
puan = 100 × (w1·üretim + w2·afet kritikliği + w3·verim)
```
- Üretim ve verim (kWh/m²) değerleri pilot alan içinde **yüzdelik dilime** çevrilir.
- Afet kritikliği: okul, sağlık, ibadet, kamu/sosyal tesis ve toplanma alanı = 1.
- Ağırlıklar:
  - Dengeli: 0,60 / 0,25 / 0,15
  - Maks. CO₂: 0,85 / 0,05 / 0,10
  - Afet: 0,30 / 0,45 / 0,25

### Afet dayanıklılığı
Kritik tesisler afet sonrası toplanma, barınma ve haberleşme düğümü kabul edilir.
Bu çatılara PV + batarya kurulduğunda bina, kesinti sırasında sınırlı bir
**mahalle enerji adası** olarak çalışabilir. Haritada mor binalar bu adayları gösterir.

## Proje yapısı
```
index.html              Uygulama iskeleti
css/style.css           Arayüz ve responsive stiller
js/solar.js             Solar model sabitleri ve hesaplar
js/app.js               Harita, puanlama, senaryo, CSV
vendor/                 Leaflet 1.9.4 (yerel kopya)
data/buildings.geojson  5.137 bina + öznitelikler (~1,8 MB)
data/pois.geojson       Kritik tesis noktaları
data/summary.json       Veri özeti
scripts/                Overpass indirme + GeoJSON üretimi
baslat.bat              Windows tek tık sunucu
README.md               Bu dosya
DEMO.md                 5 dakikalık sunum akışı
```

## Bilinen sınırlar (MVP)
- OSM ayak izleri resmî parsel/imar verisi değildir; bazı binalar eksik veya birleşik olabilir.
- Çatı statiği, gerçek gölgelenme (komşu bina, ağaç), çatı üstü tesisat, yapı yaşı,
  mülkiyet ve şebeke kapasitesi modellenmemiştir.
- Üretim tahminleri ±%25 belirsizlik taşır; yatırım kararı öncesi saha ölçümü ve
  statik rapor gerekir.
- Mahalle sınırı OSM'de tanımlı olmadığı için pilot alan yaklaşık bir dikdörtgendir
  (haritada kesikli çizgi).

## Sonraki adımlar
1. Resmî belediye parsel/imar ve yapı ruhsatı verisiyle eşleştirme.
2. Ortofoto / LiDAR ile çatı düzlemi, eğim ve gölge çıkarımı.
3. Çatı statiği ve yapı yaşı ile afet risk skoru.
4. Batarya boyutlandırma ve kesinti senaryosu (enerji adası simülasyonu).
5. Şebeke kapasitesi ve trafo bazlı bağlantı uygunluğu.
6. Bütçe kısıtı altında en yüksek faydayı veren seçim (knapsack / ILP).
7. Çok mahalleli ölçek ve belediye kullanıcı yönetimi.

## Lisans
Harita verisi © OpenStreetMap katkıcıları, ODbL 1.0. Altlık haritalar Esri.
Kod, belediye içi prototip kullanımı için hazırlanmıştır.
