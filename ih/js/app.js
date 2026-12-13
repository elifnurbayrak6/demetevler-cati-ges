/* Demetevler Çatı GES Planlama — harita + senaryo motoru */
(function () {
  'use strict';

  const S = window.SOLAR;
  const { fmt, WEIGHTS, POLICY_HINT, USE_LABEL, ROOF_LABEL, escapeHtml } = S;

  const state = {
    features: [],
    buildings: [],
    byId: new Map(),
    scoreById: new Map(),
    filtered: [],
    selected: new Set(),
    visible: new Set(),
    policy: 'dengeli',
    mode: 'solar',
    base: 'map',
    scenarioN: 250,
    minArea: 0,
    onlyCritical: false,
    selectedId: null,
    layers: new Map(),
    geoLayer: null,
    poiLayer: null,
    bubbleLayer: null,
    labelLayer: null,
    solarThresholds: [10, 25, 50, 100],
    poiFeatures: [],
    ready: false
  };

  const $ = (id) => document.getElementById(id);
  const els = {};
  let map = null;
  let baseLayers = {};
  let updateQueued = false;

  /* ------------------------------------------------------------ yardımcılar */

  function passesFilter(b) {
    if (b.p.area < state.minArea) return false;
    if (state.onlyCritical && !b.p.crit) return false;
    return true;
  }

  function scoreFor(b) {
    return state.scoreById.get(b.p.id) ?? 0;
  }

  function colorScale(thresholds, colors) {
    return (value) => {
      for (let i = 0; i < thresholds.length; i++) {
        if (value < thresholds[i]) return colors[i];
      }
      return colors[colors.length - 1];
    };
  }

  const priorityColor = colorScale(
    [20, 40, 60, 80],
    ['#e6f1ed', '#bfe0d3', '#82c7ae', '#3d9e80', '#0b6b5b']
  );

  function solarFill(b) {
    const t = state.solarThresholds;
    const v = b.m.kwh;
    if (v < t[0]) return '#fff6e2';
    if (v < t[1]) return '#fbe1ad';
    if (v < t[2]) return '#f4c274';
    if (v < t[3]) return '#e99a3f';
    return '#c86a12';
  }

  function fillFor(b) {
    if (state.mode === 'afet') {
      return b.p.crit ? (scoreFor(b) >= 55 ? '#5b49c9' : '#8b7ce6') : '#d9e3df';
    }
    if (state.mode === 'priority') return priorityColor(scoreFor(b));
    return solarFill(b);
  }

  function styleFor(feature) {
    const b = state.byId.get(feature.properties.id);
    if (!b) return { fillColor: '#d9e3df', fillOpacity: 0.2, color: 'transparent', weight: 0 };

    const visible = state.visible.has(b.p.id);
    if (!visible) {
      return { color: 'transparent', weight: 0, fillColor: '#d8e2de', fillOpacity: 0.16 };
    }

    const selected = state.selected.has(b.p.id);
    const active = b.p.id === state.selectedId;
    const inScenario = state.scenarioN > 0;
    const dim = inScenario && !selected;

    let opacity = dim ? 0.46 : 0.92;
    if (state.mode === 'afet' && !b.p.crit) opacity = dim ? 0.22 : 0.5;

    return {
      color: active ? '#0a3d34' : (selected ? '#0a3d34' : (b.p.crit && state.mode !== 'solar' ? '#5b49c9' : 'transparent')),
      weight: active ? 2.4 : (selected ? 1.1 : 0),
      opacity: active ? 1 : (selected ? 0.95 : 0),
      fillColor: fillFor(b),
      fillOpacity: opacity
    };
  }

  /* ------------------------------------------------------------ harita */

  function initMap() {
    map = L.map('map', {
      center: [39.965, 32.79],
      zoom: 15,
      zoomControl: false,
      preferCanvas: true,
      attributionControl: true
    });

    baseLayers.map = L.layerGroup([
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          maxNativeZoom: 16,
          attribution: 'Altlık: &copy; Esri, HERE, Garmin &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> katkıcıları'
        }
      ),
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, maxNativeZoom: 16 }
      )
    ]).addTo(map);
    state.labelLayer = baseLayers.map.getLayers()[1];

    baseLayers.sat = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution: 'Uydu: &copy; Esri, Maxar, Earthstar Geographics'
      }
    );
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ position: 'bottomright', imperial: false, maxWidth: 110 }).addTo(map);

    map.on('click', () => closeDetail());
    map.on('zoomend', () => {
      updateBubbleVisibility();
      // Derin yakınlaşmada z16'dan büyütülen sokak etiketleri çok irileşiyor;
      // bina detayını temiz tutmak için etiket katmanını gizle.
      if (state.labelLayer) state.labelLayer.setOpacity(map.getZoom() >= 17 ? 0 : 1);
    });
    window.__map = map;
  }

  function switchBase(base) {
    if (base === state.base) return;
    map.removeLayer(baseLayers[state.base]);
    baseLayers[base].addTo(map);
    state.base = base;
  }

  function buildLayer() {
    if (state.geoLayer) map.removeLayer(state.geoLayer);
    state.layers.clear();

    state.geoLayer = L.geoJSON(
      { type: 'FeatureCollection', features: state.features },
      {
        style: styleFor,
        onEachFeature: (feature, layer) => {
          const b = state.byId.get(feature.properties.id);
          if (!b) return;
          state.layers.set(b.p.id, layer);

          layer.bindTooltip(() => {
            const bb = state.byId.get(feature.properties.id);
            const sel = state.selected.has(bb.p.id);
            return `<b>${escapeHtml(S.displayName(bb.p))}</b><br>
              <span class="tip-muted">${escapeHtml(USE_LABEL[bb.p.use] || 'Diğer')} · ${fmt.int(bb.p.area)} m²</span><br>
              ${fmt.mwh(bb.m.kwh)}/yıl · ${fmt.int(bb.m.co2)} t CO₂<br>
              Öncelik ${fmt.int(scoreFor(bb))}${sel ? ' · <b>senaryoda</b>' : ''}`;
          }, { sticky: true, direction: 'top', className: 'building-tip', opacity: 1 });

          layer.on({
            click: (e) => {
              L.DomEvent.stopPropagation(e);
              selectBuilding(b.p.id, false);
            },
            mouseover: (e) => {
              e.target.setStyle({ weight: 2, color: '#0a3d34', opacity: 1 });
            },
            mouseout: (e) => {
              if (state.byId.get(feature.properties.id)?.p.id === state.selectedId) return;
              e.target.setStyle(styleFor(feature));
            }
          });
        }
      }
    ).addTo(map);

    map.fitBounds(state.geoLayer.getBounds(), { padding: [24, 24], maxZoom: 16 });

    // pilot alan çerçevesi
    const bounds = state.geoLayer.getBounds();
    L.rectangle(bounds, {
      color: '#0b6b5b',
      weight: 1.4,
      opacity: 0.5,
      dashArray: '7 7',
      fill: false,
      interactive: false
    }).addTo(map);
  }

  /* ------------------------------------------------------------ balon katmanı */

  function featureCentroid(feature) {
    const g = feature.geometry;
    if (!g) return null;
    let ring;
    if (g.type === 'Polygon') ring = g.coordinates[0];
    else if (g.type === 'MultiPolygon') ring = g.coordinates[0]?.[0];
    if (!ring || !ring.length) return null;
    let sx = 0, sy = 0;
    for (const pt of ring) { sx += pt[0]; sy += pt[1]; }
    return [sy / ring.length, sx / ring.length];
  }

  function bubbleRadius(b) {
    return Math.max(2, Math.min(11, 1.8 + Math.sqrt(b.m.kwp) * 0.45));
  }

  function bubbleStyle(b) {
    const visible = state.visible.has(b.p.id);
    const selected = state.selected.has(b.p.id);
    const afet = state.mode === 'afet';

    if (!visible || (afet ? !b.p.crit : !selected)) {
      return { opacity: 0, fillOpacity: 0, weight: 0, radius: 0 };
    }

    let fill;
    if (afet) fill = selected ? '#4431b8' : '#7a68e0';
    else if (state.mode === 'priority') fill = priorityColor(scoreFor(b));
    else fill = solarFill(b);

    return {
      radius: bubbleRadius(b) + (selected ? 0.8 : 0),
      fillColor: fill,
      fillOpacity: 0.88,
      color: '#ffffff',
      weight: 1,
      opacity: 0.9
    };
  }

  function buildBubbles() {
    const points = [];
    for (const f of state.features) {
      const c = featureCentroid(f);
      if (!c) continue;
      points.push({
        type: 'Feature',
        properties: { id: f.properties.id },
        geometry: { type: 'Point', coordinates: [c[1], c[0]] }
      });
    }

    state.bubbleLayer = L.geoJSON(
      { type: 'FeatureCollection', features: points },
      {
        pointToLayer: (feature, latlng) => {
          const b = state.byId.get(feature.properties.id);
          if (!b) return L.circleMarker(latlng, { radius: 0, opacity: 0, fillOpacity: 0 });
          const marker = L.circleMarker(latlng, bubbleStyle(b));
          marker.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            selectBuilding(b.p.id, true);
          });
          marker.bindTooltip(() => {
            const bb = state.byId.get(feature.properties.id);
            const sel = state.selected.has(bb.p.id);
            return `<b>${escapeHtml(S.displayName(bb.p))}</b><br>
              <span class="tip-muted">${escapeHtml(USE_LABEL[bb.p.use] || 'Diğer')} · ${fmt.int(bb.p.area)} m²</span><br>
              ${fmt.mwh(bb.m.kwh)}/yıl · ${fmt.int(bb.m.co2)} t CO₂<br>
              Öncelik ${fmt.int(scoreFor(bb))}${sel ? ' · <b>senaryoda</b>' : ''}`;
          }, { sticky: true, direction: 'top', className: 'building-tip', opacity: 1 });
          return marker;
        }
      }
    );

    updateBubbleVisibility();
  }

  function updateBubbles() {
    if (!state.bubbleLayer) return;
    state.bubbleLayer.eachLayer((layer) => {
      const b = state.byId.get(layer.feature.properties.id);
      if (b) layer.setStyle(bubbleStyle(b));
    });
    updateBubbleVisibility();
  }

  function updateBubbleVisibility() {
    if (!state.bubbleLayer) return;
    const zoomOk = map.getZoom() <= 15;
    const countOk = state.mode === 'afet' ? true : state.selected.size <= 1600;
    const show = zoomOk && countOk;
    if (show && !map.hasLayer(state.bubbleLayer)) state.bubbleLayer.addTo(map);
    if (!show && map.hasLayer(state.bubbleLayer)) map.removeLayer(state.bubbleLayer);
  }

  function buildPoiLayer() {    if (state.poiLayer) {
      map.removeLayer(state.poiLayer);
      state.poiLayer = null;
    }
    if (state.mode !== 'afet' || !state.poiFeatures.length) return;

    const colorClass = { egitim: 'poi-school', saglik: 'poi-health', ibadet: 'poi-worship' };
    state.poiLayer = L.geoJSON(
      { type: 'FeatureCollection', features: state.poiFeatures },
      {
        pointToLayer: (feature, latlng) => {
          const use = feature.properties.use;
          const cls = colorClass[use] || 'poi-other';
          return L.marker(latlng, {
            icon: L.divIcon({
              className: '',
              html: `<span class="poi-dot ${cls}" style="display:block;width:10px;height:10px"></span>`,
              iconSize: [10, 10],
              iconAnchor: [5, 5]
            }),
            keyboard: false
          });
        },
        onEachFeature: (feature, layer) => {
          const p = feature.properties;
          const label = p.name || USE_LABEL[p.use] || 'Tesis';
          layer.bindTooltip(`${escapeHtml(label)} · ${escapeHtml(USE_LABEL[p.use] || 'Tesis')}`, {
            direction: 'top',
            className: 'building-tip',
            opacity: 1
          });
        }
      }
    ).addTo(map);
  }

  /* ------------------------------------------------------------ puanlama */

  function computeScores() {
    const w = WEIGHTS[state.policy];
    state.scoreById = new Map();

    for (const b of state.buildings) {
      const score = 100 * (
        w.prod * b.prodRank +
        w.crit * (b.p.crit ? 1 : 0) +
        w.eff * b.effRank
      );
      b.score = score;
      state.scoreById.set(b.p.id, score);
    }

    state.buildings.sort((a, b) => (b.score - a.score) || (b.m.kwh - a.m.kwh));
  }

  function applyFilters() {
    state.filtered = state.buildings.filter(passesFilter);

    const range = els.scenarioRange;
    const max = Math.max(0, state.filtered.length);
    range.max = String(max);
    range.step = '1';
    if (state.scenarioN > max) state.scenarioN = max;
    range.value = String(state.scenarioN);

    const rightLabel = els.rangeLabels?.lastElementChild;
    if (rightLabel) rightLabel.textContent = fmt.int(max) + ' bina';

    state.visible = new Set(state.filtered.map((b) => b.p.id));

    state.selected = new Set(
      state.filtered.slice(0, state.scenarioN).map((b) => b.p.id)
    );
  }

  /* ------------------------------------------------------------ arayüz */

  function updateScenarioStats() {
    let kwp = 0, kwh = 0, co2 = 0, homes = 0;
    for (const id of state.selected) {
      const b = state.byId.get(id);
      if (!b) continue;
      kwp += b.m.kwp;
      kwh += b.m.kwh;
      co2 += b.m.co2;
      homes += b.m.homes;
    }

    els.scKwp.textContent = fmt.kwp(kwp);
    els.scMwh.textContent = fmt.mwh(kwh);
    els.scCo2.textContent = fmt.int(co2) + ' t';
    els.scHomes.textContent = fmt.int(homes);
    els.scenarioPill.textContent = fmt.int(state.selected.size) + ' bina';

    const share = state.totalKwh ? kwh / state.totalKwh : 0;
    if (els.scShare) {
      els.scShare.textContent = state.scenarioN > 0
        ? `Pilot alan teknik potansiyelinin %${(share * 100).toFixed(1).replace('.', ',')} kadarı · ${fmt.int(state.selected.size)} / ${fmt.int(state.filtered.length)} uygun bina`
        : 'Senaryo için bina seçilmedi.';
    }
  }

  function updateKpis() {
    els.kpiBuildings.textContent = fmt.int(state.features.length);
    els.kpiArea.textContent = fmt.one(state.totalArea / 10000);
    els.kpiKwp.textContent = fmt.one(state.totalKwp / 1000);
    els.kpiMwh.textContent = fmt.one(state.totalKwh / 1e6);
    els.kpiCo2.textContent = fmt.int(state.totalCo2);
    els.kpiCritical.textContent = fmt.int(state.criticalCount);
    els.dataChip.textContent = `${fmt.int(state.features.length)} bina · OSM`;
    if (els.genDate) {
      const d = state.generatedAt ? new Date(state.generatedAt) : null;
      els.genDate.textContent = d
        ? d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : '—';
    }
  }

  function renderList() {
    const list = els.priorityList;
    const top = state.filtered.slice(0, 12);
    els.listCount.textContent = state.filtered.length
      ? `ilk ${Math.min(12, state.filtered.length)} / ${fmt.int(state.filtered.length)}`
      : '0 bina';

    if (!top.length) {
      list.innerHTML = '<li class="list-empty">Filtrelere uyan bina yok.</li>';
      return;
    }

    const frag = document.createDocumentFragment();
    top.forEach((b, i) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'p-item' + (b.p.id === state.selectedId ? ' active' : '');
      btn.dataset.id = b.p.id;

      const rankCls = i === 0 ? ' top1' : i === 1 ? ' top2' : i === 2 ? ' top3' : '';
      const critCls = b.p.crit ? ' crit' : '';
      const meta = `${USE_LABEL[b.p.use] || 'Diğer'} · ${fmt.int(b.p.area)} m²${b.p.crit ? ' · kritik' : ''}`;

      btn.innerHTML = `
        <span class="p-rank${rankCls}${critCls}">${i + 1}</span>
        <span class="p-main">
          <span class="p-name">${escapeHtml(S.displayName(b.p))}</span>
          <span class="p-meta">${escapeHtml(meta)}</span>
        </span>
        <span class="p-value">
          <b>${fmt.kwhShort(b.m.kwh)}</b>
          <span>${fmt.int(b.score)} puan</span>
        </span>`;

      btn.addEventListener('click', () => selectBuilding(b.p.id, true));
      li.appendChild(btn);
      frag.appendChild(li);
    });
    list.replaceChildren(frag);
  }

  function renderLegend() {
    if (!els.legend) return;
    if (state.mode === 'afet') {
      els.legend.innerHTML = `
        <div class="legend-title">Afet dayanıklılığı</div>
        <div class="legend-rows">
          <span><i style="background:#5b49c9"></i>Kritik tesis · enerji adası adayı</span>
          <span><i style="background:#8b7ce6"></i>Kritik tesis · destek adayı</span>
          <span><i style="background:#d9e3df"></i>Diğer binalar</span>
        </div>
        <div class="legend-note">Kritik tesislerde PV + batarya, kesintide sınırlı hizmet kapasitesi sağlar. Balonlar kritik tesisleri, noktalar okul, sağlık ve ibadet tesislerini gösterir.</div>`;
      return;
    }

    if (state.mode === 'priority') {
      els.legend.innerHTML = `
        <div class="legend-title">Öncelik puanı (0–100)</div>
        <div class="legend-bar">
          ${['#e6f1ed', '#bfe0d3', '#82c7ae', '#3d9e80', '#0b6b5b'].map((c) => `<span style="background:${c}"></span>`).join('')}
        </div>
        <div class="legend-labels"><span>0</span><span>20</span><span>40</span><span>60</span><span>80+</span></div>
        <div class="legend-note">Renk öncelik puanını, balon boyutu kurulu gücü gösterir. Balonlar senaryodaki binalardır; koyu çatılar önce panelize edilmeli.</div>`;
      return;
    }

    const t = state.solarThresholds;
    els.legend.innerHTML = `
      <div class="legend-title">Yıllık üretim (MWh)</div>
      <div class="legend-bar">
        ${['#fff6e2', '#fbe1ad', '#f4c274', '#e99a3f', '#c86a12'].map((c) => `<span style="background:${c}"></span>`).join('')}
      </div>
      <div class="legend-labels">
        <span>&lt;${fmt.int(t[0] / 1000)}</span>
        <span>${fmt.int(t[0] / 1000)}–${fmt.int(t[1] / 1000)}</span>
        <span>${fmt.int(t[1] / 1000)}–${fmt.int(t[2] / 1000)}</span>
        <span>${fmt.int(t[2] / 1000)}–${fmt.int(t[3] / 1000)}</span>
        <span>${fmt.int(t[3] / 1000)}+</span>
      </div>
      <div class="legend-note">Bina başına tahmini üretim. Balonlar senaryodaki binaları, boyutları kurulu gücü gösterir.</div>`;
  }

  function updateMapBadge() {
    const sel = state.selected.size;
    els.mapBadge.textContent = `Senaryo ${fmt.int(sel)} / ${fmt.int(state.filtered.length)} bina`;
  }

  function updateAll() {
    applyFilters();
    syncScenarioPicks();
    updateScenarioStats();
    renderList();
    updateMapBadge();
    if (state.geoLayer) state.geoLayer.setStyle(styleFor);
    updateBubbles();
    renderDetail();
  }

  function syncScenarioPicks() {
    if (!els.scenarioPicks) return;
    els.scenarioPicks.querySelectorAll('button[data-n]').forEach((btn) => {
      const n = btn.dataset.n === 'all' ? state.filtered.length : Number(btn.dataset.n);
      btn.classList.toggle('active', state.scenarioN > 0 && n === state.scenarioN);
    });
  }

  function scheduleUpdate() {
    if (updateQueued) return;
    updateQueued = true;
    requestAnimationFrame(() => {
      updateQueued = false;
      updateAll();
    });
  }

  /* ------------------------------------------------------------ detay */

  function closeDetail() {
    const prevId = state.selectedId;
    state.selectedId = null;
    if (prevId) {
      const layer = state.layers.get(prevId);
      if (layer) layer.setStyle(styleFor(layer.feature));
    }
    els.detailCard.hidden = true;
    document.querySelectorAll('.p-item.active').forEach((el) => el.classList.remove('active'));
  }

  function selectBuilding(id, fly) {
    const b = state.byId.get(id);
    if (!b) return;

    const prevId = state.selectedId;
    state.selectedId = id;
    if (prevId && prevId !== id) {
      const prev = state.layers.get(prevId);
      if (prev) prev.setStyle(styleFor(prev.feature));
    }

    const layer = state.layers.get(id);
    if (layer) {
      layer.setStyle({ weight: 2.4, color: '#0a3d34', opacity: 1 });
      layer.bringToFront();
      if (fly) {
        const wide = window.innerWidth > 880;
        map.flyToBounds(layer.getBounds(), wide
          ? { paddingTopLeft: [40, 70], paddingBottomRight: [360, 60], maxZoom: 17, duration: 0.7 }
          : { paddingTopLeft: [20, 70], paddingBottomRight: [20, 330], maxZoom: 17, duration: 0.7 });
      }
    }

    renderDetail();
    renderListActive();
    els.detailCard.hidden = false;

    if (window.innerWidth <= 880) {
      els.sidebar.classList.remove('open');
    }
  }

  function renderListActive() {
    document.querySelectorAll('.p-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.id === state.selectedId);
    });
  }

  function renderDetail() {
    if (!state.selectedId) return;
    const b = state.byId.get(state.selectedId);
    if (!b) return;

    const p = b.p;
    const m = b.m;
    const score = scoreFor(b);
    const filteredIndex = state.filtered.findIndex((x) => x.p.id === p.id);
    const inScenario = state.selected.has(p.id);

    els.dUse.textContent = USE_LABEL[p.use] || 'Diğer';
    els.dCrit.hidden = !p.crit;
    els.dTitle.textContent = S.displayName(p);
    els.dSub.textContent = S.subtitle(p);
    els.dScore.textContent = fmt.int(score);
    els.dScoreBar.style.width = Math.max(2, Math.min(100, score)) + '%';

    if (els.dParts) {
      const w = WEIGHTS[state.policy];
      const parts = [
        { label: 'Üretim', weight: w.prod, value: b.prodRank, cls: 'sp-prod' },
        { label: 'Afet kritikliği', weight: w.crit, value: p.crit ? 1 : 0, cls: 'sp-crit' },
        { label: 'Verim', weight: w.eff, value: b.effRank, cls: 'sp-eff' }
      ];
      els.dParts.innerHTML = parts.map((pt) => `
        <div class="score-part">
          <span>${pt.label} · %${Math.round(pt.weight * 100)}</span>
          <span class="sp-track"><span class="sp-fill ${pt.cls}" style="width:${(pt.value * 100).toFixed(1)}%"></span></span>
          <b>${Math.round(pt.weight * pt.value * 100)}</b>
        </div>`).join('');
    }
    els.dArea.textContent = fmt.area(p.area);
    els.dUsable.textContent = fmt.area(m.usable);
    els.dKwp.textContent = fmt.kwp(m.kwp);
    els.dMwh.textContent = fmt.mwh(m.kwh) + '/yıl';
    els.dCo2.textContent = fmt.int(m.co2) + ' t/yıl';
    els.dHomes.textContent = fmt.int(m.homes) + ' hane';
    els.dFoot.textContent = p.crit
      ? 'Afet enerji adası adayı. PV + batarya ile kesintide sınırlı hizmet verebilir; kritiklik bonusu puanın içindedir.'
      : (filteredIndex >= 0
        ? `Filtrelenmiş listede ${filteredIndex + 1}. sırada${inScenario ? ' ve senaryo kapsamında' : ' ancak senaryo dışında'}. Komşu çatılarla küme ve şebeke kapasitesi kontrol edilmeli.`
        : 'Bu bina mevcut filtrelere uymuyor.');
  }

  /* ------------------------------------------------------------ CSV */

  function exportCsv() {
    const header = [
      'sira', 'osm_id', 'bina', 'kullanim', 'kritik_tesis', 'cati_alani_m2',
      'cati_tipi', 'kurulu_guc_kwp', 'yillik_uretim_kwh', 'yillik_co2_ton',
      'oncelik_puani', 'senaryoda'
    ];
    const rows = state.filtered.map((b, i) => [
      i + 1,
      b.p.id,
      b.p.name || '',
      USE_LABEL[b.p.use] || 'Diğer',
      b.p.crit ? 1 : 0,
      Math.round(b.p.area),
      ROOF_LABEL[b.p.roof] || b.p.roof || '',
      b.m.kwp.toFixed(1),
      Math.round(b.m.kwh),
      b.m.co2.toFixed(1),
      b.score.toFixed(1),
      state.selected.has(b.p.id) ? 1 : 0
    ]);

    const csv = '\uFEFF' + [header, ...rows]
      .map((r) => r.map((v) => {
        const s = String(v ?? '');
        return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(';'))
      .join('\r\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `demetevler_cati_ges_oncelik_${state.policy}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  /* ------------------------------------------------------------ olaylar */

  function bindUi() {
    els.scenarioRange.addEventListener('input', () => {
      state.scenarioN = Number(els.scenarioRange.value);
      scheduleUpdate();
    });

    els.scenarioPicks.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-n]');
      if (!btn) return;
      const target = btn.dataset.n === 'all' ? state.filtered.length : Number(btn.dataset.n);
      state.scenarioN = Math.max(0, Math.min(target, state.filtered.length));
      els.scenarioRange.value = String(state.scenarioN);
      scheduleUpdate();
    });

    els.policySeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-policy]');
      if (!btn) return;
      state.policy = btn.dataset.policy;
      els.policySeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      els.policyHint.textContent = POLICY_HINT[state.policy];
      computeScores();
      scheduleUpdate();
      renderLegend();
    });

    els.modeSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.mode = btn.dataset.mode;
      els.modeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.geoLayer) state.geoLayer.setStyle(styleFor);
      buildPoiLayer();
      updateBubbles();
      renderLegend();
    });

    els.baseSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-base]');
      if (!btn) return;
      switchBase(btn.dataset.base);
      els.baseSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    });

    els.minArea.addEventListener('change', () => {
      state.minArea = Number(els.minArea.value);
      scheduleUpdate();
    });

    els.onlyCritical.addEventListener('change', () => {
      state.onlyCritical = els.onlyCritical.checked;
      scheduleUpdate();
    });

    els.detailClose.addEventListener('click', closeDetail);
    els.btnReset.addEventListener('click', () => {
      if (state.geoLayer) map.fitBounds(state.geoLayer.getBounds(), { padding: [24, 24], maxZoom: 16 });
      closeDetail();
    });
    els.btnExport.addEventListener('click', exportCsv);
    els.btnMethod.addEventListener('click', () => { els.methodModal.hidden = false; });
    els.methodModal.querySelectorAll('[data-close="method"]').forEach((el) => {
      el.addEventListener('click', () => { els.methodModal.hidden = true; });
    });

    els.btnMenu.addEventListener('click', () => els.sidebar.classList.toggle('open'));
    map.on('movestart', () => els.sidebar.classList.remove('open'));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        els.methodModal.hidden = true;
        closeDetail();
        els.sidebar.classList.remove('open');
      }
    });
  }

  /* ------------------------------------------------------------ veri */

  async function loadData() {
    if (location.protocol === 'file:') {
      throw new Error('file-protocol');
    }
    const [bRes, pRes] = await Promise.all([
      fetch('data/buildings.geojson'),
      fetch('data/pois.geojson').catch(() => null)
    ]);
    if (!bRes.ok) throw new Error('HTTP ' + bRes.status);
    const geo = await bRes.json();
    const pois = pRes && pRes.ok ? await pRes.json() : { features: [] };
    return { geo, pois };
  }

  function prepare(geo, pois) {
    state.features = geo.features || [];
    state.generatedAt = geo.meta?.generated_at;

    state.totalArea = 0;
    state.totalKwp = 0;
    state.totalKwh = 0;
    state.totalCo2 = 0;
    state.criticalCount = 0;

    state.buildings = state.features.map((f) => {
      const p = f.properties;
      const m = S.solarMetrics(p);
      state.totalArea += p.area;
      state.totalKwp += m.kwp;
      state.totalKwh += m.kwh;
      state.totalCo2 += m.co2;
      if (p.crit) state.criticalCount++;
      const b = { p, m, score: 0 };
      state.byId.set(p.id, b);
      return b;
    });

    const sortedKwh = state.buildings.map((b) => b.m.kwh).sort((a, b) => a - b);

    // Öncelik puanı için yüzdelik dilimler (0–1)
    const n = Math.max(1, state.buildings.length - 1);
    state.buildings
      .slice()
      .sort((a, b) => a.m.kwh - b.m.kwh)
      .forEach((b, i) => { b.prodRank = i / n; });
    state.buildings
      .slice()
      .sort((a, b) => a.m.intensity - b.m.intensity)
      .forEach((b, i) => { b.effRank = i / n; });

    const q = [0.2, 0.45, 0.65, 0.8].map((x) => S.quantile(sortedKwh, x));
    state.solarThresholds = q;

    state.poiFeatures = (pois.features || []).filter((f) => f.geometry && f.geometry.type === 'Point');

    computeScores();
    state.scenarioN = Math.min(250, state.buildings.length);
  }

  /* ------------------------------------------------------------ başlat */

  function showBootError(msg) {
    els.bootError.hidden = false;
    els.bootErrorMsg.textContent = msg;
  }

  function cacheDom() {
    const ids = [
      'dataChip', 'kpiBuildings', 'kpiArea', 'kpiKwp', 'kpiMwh', 'kpiCo2', 'kpiCritical',
      'scenarioRange', 'scenarioPill', 'scKwp', 'scMwh', 'scCo2', 'scHomes', 'scShare', 'scenarioPicks', 'scShare',
      'policySeg', 'policyHint', 'minArea', 'onlyCritical', 'priorityList', 'listCount',
      'modeSeg', 'baseSeg', 'btnReset', 'legend', 'mapBadge', 'detailCard', 'detailClose',
      'dUse', 'dCrit', 'dTitle', 'dSub', 'dScore', 'dScoreBar', 'dArea', 'dUsable',
      'dKwp', 'dMwh', 'dCo2', 'dHomes', 'dFoot', 'dParts', 'btnExport', 'btnMethod',
      'methodModal', 'sidebar', 'btnMenu', 'bootError', 'bootErrorMsg', 'genDate'
    ];
    ids.forEach((id) => { els[id] = $(id); });
    els.rangeLabels = document.querySelector('.range-labels');
    els.legend = $('legend');
  }

  async function init() {
    cacheDom();
    initMap();

    let data;
    try {
      data = await loadData();
    } catch (err) {
      showBootError(
        err.message === 'file-protocol'
          ? 'Dosyayı doğrudan açtınız. Harita verisi tarayıcı güvenliği nedeniyle yüklenemiyor. Proje klasöründe şu komutu çalıştırın:'
          : 'Bina verisi okunamadı. Yerel sunucunun çalıştığını ve data/buildings.geojson dosyasının yerinde olduğunu kontrol edin.'
      );
      return;
    }

    prepare(data.geo, data.pois);

    updateKpis();
    buildLayer();
    buildBubbles();
    buildPoiLayer();
    bindUi();
    applyFilters();
    els.scenarioRange.value = String(state.scenarioN);
    els.policyHint.textContent = POLICY_HINT[state.policy];
    updateAll();
    renderLegend();
    window.__state = state;
  }
  document.addEventListener('DOMContentLoaded', init);
})();
