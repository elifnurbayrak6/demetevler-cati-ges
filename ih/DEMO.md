# 5 dakikalık demo akışı

Sunum için önerilen sıra. Sayılar mevcut veri setine aittir; veri yenilenirse
`data/summary.json` ve arayüzdeki KPI'lardan güncel değerleri alın.

## 0. Açılış (20 sn)
`baslat.bat` → <http://localhost:8000>

> "Demetevler'in 5.137 binasını taradık. Çatıların teknik güneş potansiyeli
> 152 MWp; bu, yılda 212 GWh üretim ve 93 bin ton CO₂ azaltımı demek.
> Ama asıl soru şu: **hangi çatıya önce panel koyacağız?**"

## 1. Varsayılan senaryo (60 sn)
Ekran açılışta **Dengeli** politika ve **ilk 250 bina** ile gelir.

- 250 bina → **26,3 MWp**, **36,5 GWh/yıl**, **16.048 t CO₂/yıl**
- Bu, pilot alan teknik potansiyelinin **%17,2**'si.
- Haritadaki turuncu balonlar senaryodaki çatılar; boyut kurulu güce göre.
- Sol listede ilk sırada onkoloji hastanesi var: 3.539 m² çatı, 322 kWp,
  yılda 454 MWh, 200 t CO₂.

Vurgu: *"Tek bir hastanenin çatısı 151 hanenin yıllık elektriğine eşdeğer."*

## 2. Politikayı değiştir (60 sn)
**Maks. CO₂** → sıralama büyük ve verimli çatılara kayar; toplam üretim artar.
**Afet önceliği** → okul, hastane, cami ve kamu binaları listenin başına çıkar.

- Sağdaki senaryo sayısını **100**'e çekin: hızlı kazanım paketi.
- **Tümü**'ne basın: teorik üst sınır; harita tüm çatıları gösterir.

Vurgu: *"Aynı bütçeyle hangi politikayı seçtiğiniz, kimin kazandığını değiştiriyor."*

## 3. Afet görünümü (60 sn)
Üstteki **Afet** sekmesine geçin.

- Mor binalar kritik tesisler: 56 eğitim, 24 sağlık, 25 ibadet, 1 kamu.
- Noktalar okul, sağlık ve ibadet tesisleri.
- Bu çatılara PV + batarya kurulursa, kesintide mahallenin **enerji adası**
  olabilirler: aydınlatma, telefon şarjı, ilaç soğuk zinciri, haberleşme.

Vurgu: *"Güneş paneli bir enerji yatırımı; doğru çatıda aynı zamanda bir afet
altyapısı."*

## 4. Bina detayı (40 sn)
Listeden veya haritadan bir bina seçin (ör. Sami Efendi Camii veya bir okul).

- Puanın bileşenleri görünür: üretim, afet kritikliği, verim.
- Çatı alanı → kullanılabilir alan → kWp → MWh → CO₂ zinciri şeffaf.

Vurgu: *"Kararın nedenini gösteriyoruz; kara kutu değil."*

## 5. Çıktı (30 sn)
**CSV indir** → filtrelenmiş tüm binalar, sıra numarası ve senaryo bayrağıyla.
**Yöntem** → tüm formüller, katsayılar ve sınırlar.

Kapanış:
> "Bu bir fizibilite prototipi. Bir sonraki adım belediyenin parsel verisi,
> çatı statiği ve şebeke kapasitesiyle eşleştirmek. Bugün elimizde
> mahalle ölçeğinde bir öncelik haritası var."

## Olası sorulara kısa cevaplar

- **Veri nereden?** OpenStreetMap bina ayak izleri ve tesis noktaları; resmî parsel değil.
- **Üretim nasıl hesaplanıyor?** kWp × 1.580 kWh/kWp × yön × 0,92; ayrıntı "Yöntem"de.
- **Neden 250 bina?** Örnek senaryo; kaydırıcı ve hızlı seçimlerle değişiyor.
- **CO₂ katsayısı?** 0,44 kg CO₂/kWh şebeke ortalaması varsayımı.
- **Afet dayanıklılığı nerede?** Kritik tesis bonusu, enerji adası katmanı ve
  Afet politikası; batarya simülasyonu sonraki sürümde.
- **Ne kadar güvenilir?** ±%25; saha ölçümü, statik ve gölge analizi gerekir.

## Sunum öncesi kontrol listesi
- [ ] `baslat.bat` çalışıyor, tarayıcıda harita açılıyor.
- [ ] İnternet var (altlık harita karoları için). Yoksa harita gri kalır; binalar yine görünür.
- [ ] Ekran 1440 px ve üzeri; sol panel tam görünüyor.
- [ ] Tarayıcı zoom'u %100.
- [ ] CSV indirme klasörü erişilebilir.
