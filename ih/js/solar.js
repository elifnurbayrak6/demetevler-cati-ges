/* Çatı GES modeli — tüm katsayılar tek yerde, "Yöntem" ekranıyla uyumlu. */
(function () {
  'use strict';

  const MODEL = {
    specificYield: 1580,       // kWh / kWp / yıl (Ankara, optimum eğim)
    moduleAreaPerKwp: 5.5,     // m² / kWp
    shading: 0.92,             // gölgelenme + sistem kayıpları
    co2Factor: 0.44,           // kg CO2 / kWh (şebeke)
    householdKwh: 3000,        // kWh / hane / yıl
    treeKgPerYear: 21,         // kg CO2 / ağaç / yıl
    usable: {
      flat: 0.50,
      flat_guess: 0.50,
      pitched: 0.62,
      unknown: 0.45
    },
    orientationDerate: {
      flat: 1.0,
      flat_guess: 0.97,
      unknown: 0.90
    }
  };

  const WEIGHTS = {
    dengeli: { prod: 0.60, crit: 0.25, eff: 0.15 },
    co2:     { prod: 0.85, crit: 0.05, eff: 0.10 },
    afet:    { prod: 0.30, crit: 0.45, eff: 0.25 }
  };

  const POLICY_HINT = {
    dengeli: 'Dengeli: üretim %60 · afet kritikliği %25 · verim %15',
    co2: 'Maks. CO₂: üretim %85 · afet kritikliği %5 · verim %10',
    afet: 'Afet: üretim %30 · afet kritikliği %45 · verim %25'
  };

  const USE_LABEL = {
    konut: 'Konut',
    egitim: 'Eğitim',
    saglik: 'Sağlık',
    ibadet: 'İbadet',
    kamu: 'Kamu / Sosyal',
    ticari: 'Ticari',
    diger: 'Diğer'
  };

  const ROOF_LABEL = {
    flat: 'Düz çatı',
    flat_guess: 'Düz çatı (tahmin)',
    pitched: 'Eğimli çatı',
    unknown: 'Bilinmiyor'
  };

  /** Güney = 1.00, doğu/batı ≈ 0.80, kuzey ≈ 0.60 */
  function orientationFactor(az) {
    if (az === null || az === undefined || Number.isNaN(az)) return 0.9;
    const rad = ((az - 180) * Math.PI) / 180;
    return 0.60 + 0.40 * (1 + Math.cos(rad)) / 2;
  }

  function usableFraction(roof) {
    return MODEL.usable[roof] ?? MODEL.usable.unknown;
  }

  function solarMetrics(p) {
    const usable = p.area * usableFraction(p.roof);
    const kwp = usable / MODEL.moduleAreaPerKwp;
    let factor;
    if (p.roof === 'pitched') {
      factor = (orientationFactor(p.az1) + orientationFactor(p.az2)) / 2;
    } else {
      factor = MODEL.orientationDerate[p.roof] ?? MODEL.orientationDerate.unknown;
    }
    const kwh = kwp * MODEL.specificYield * factor * MODEL.shading;
    return {
      usable,
      kwp,
      kwh,
      co2: (kwh * MODEL.co2Factor) / 1000,
      homes: kwh / MODEL.householdKwh,
      trees: (kwh * MODEL.co2Factor) / MODEL.treeKgPerYear,
      intensity: kwh / Math.max(p.area, 1)
    };
  }

  function quantile(sortedValues, q) {
    if (!sortedValues.length) return 0;
    const pos = (sortedValues.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sortedValues[base + 1] !== undefined) {
      return sortedValues[base] + rest * (sortedValues[base + 1] - sortedValues[base]);
    }
    return sortedValues[base];
  }

  function displayName(p) {
    if (p.name) return p.name;
    const num = String(p.id || '').split('/')[1] || '—';
    return 'Bina #' + num;
  }

  function subtitle(p) {
    const parts = [USE_LABEL[p.use] || 'Diğer'];
    if (p.street) parts.push(p.street);
    parts.push(p.roof === 'pitched' ? 'eğimli çatı' : p.roof === 'unknown' ? 'çatı tipi bilinmiyor' : 'düz çatı');
    return parts.join(' · ');
  }

  const nf = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  const fmt = {
    int: (n) => nf.format(Math.round(n)),
    one: (n) => nf1.format(n),
    mwh: (kwh) => {
      if (kwh >= 1e6) return nf1.format(kwh / 1e6) + ' GWh';
      if (kwh >= 10000) return nf.format(Math.round(kwh / 1000)) + ' MWh';
      return nf1.format(kwh / 1000) + ' MWh';
    },
    co2: (t) => t >= 1000 ? nf1.format(t / 1000) + ' bin t' : nf.format(t) + ' t',
    kwp: (kwp) => kwp >= 1000 ? nf1.format(kwp / 1000) + ' MWp' : nf.format(kwp) + ' kWp',
    area: (m2) => nf.format(m2) + ' m²',
    ha: (m2) => nf1.format(m2 / 10000) + ' ha',
    pct: (x) => '%' + Math.round(x * 100),
    homes: (n) => nf.format(Math.round(n))
  };

  fmt.kwhShort = fmt.mwh;

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  window.SOLAR = {
    MODEL, WEIGHTS, POLICY_HINT, USE_LABEL, ROOF_LABEL,
    orientationFactor, usableFraction, solarMetrics, quantile,
    displayName, subtitle, fmt, escapeHtml
  };
})();
