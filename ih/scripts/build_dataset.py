"""
Ham OSM verisinden harita icin hafif GeoJSON uretir.

Girdi : data/raw/buildings_osm.json, data/raw/pois_osm.json, data/raw/boundary_osm.json
Cikti : data/buildings.geojson, data/pois.geojson, data/boundary.geojson, data/summary.json

Yapilanlar:
- way + multipolygon binalari birlestirme
- yerel metrik projeksiyonda alan hesabi
- Douglas-Peucker sadelestirme (~0.7 m)
- cati tipi / kullanim / kritik tesis siniflandirmasi
- egimli catilar icin minimum alanli cevre dikdortgeninden yon (azimuth) tahmini
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path

RAWDIR = Path("data/raw")
OUTDIR = Path("data")

R = 6371000.0

RELEVANT_TAGS = [
    "building",
    "name",
    "amenity",
    "healthcare",
    "office",
    "shop",
    "tourism",
    "leisure",
    "landuse",
    "building:levels",
    "building:min_level",
    "height",
    "roof:shape",
    "roof:orientation",
    "roof:angle",
    "addr:street",
    "addr:housenumber",
    "operator",
    "emergency",
]

CRITICAL_AMENITIES = {
    "school",
    "kindergarten",
    "college",
    "university",
    "hospital",
    "clinic",
    "doctors",
    "place_of_worship",
    "community_centre",
    "social_facility",
    "fire_station",
    "police",
    "townhall",
    "library",
}

USE_LABELS = {
    "konut": "Konut",
    "egitim": "Eğitim",
    "saglik": "Sağlık",
    "ibadet": "İbadet",
    "kamu": "Kamu / Sosyal",
    "ticari": "Ticari",
    "diger": "Diğer",
}


# --------------------------------------------------------------------------- #
# Geometri yardimcilari
# --------------------------------------------------------------------------- #
def local_xy(lon: float, lat: float, lon0: float, lat0: float) -> tuple[float, float]:
    x = math.radians(lon - lon0) * R * math.cos(math.radians(lat0))
    y = math.radians(lat - lat0) * R
    return x, y


def unproject(x: float, y: float, lon0: float, lat0: float) -> tuple[float, float]:
    lon = lon0 + math.degrees(x / (R * math.cos(math.radians(lat0))))
    lat = lat0 + math.degrees(y / R)
    return lon, lat


def ring_centroid(ring: list[tuple[float, float]]) -> tuple[float, float]:
    """ring: (lon, lat) listesi. Alan agirlikli centroid (metrik duzlemde)."""
    if len(ring) < 3:
        return ring[0] if ring else (0.0, 0.0)
    lat0 = sum(p[1] for p in ring) / len(ring)
    lon0 = sum(p[0] for p in ring) / len(ring)
    pts = [local_xy(lon, lat, lon0, lat0) for lon, lat in ring]
    a = 0.0
    cx = cy = 0.0
    for i in range(len(pts) - 1):
        x1, y1 = pts[i]
        x2, y2 = pts[i + 1]
        cross = x1 * y2 - x2 * y1
        a += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    a *= 0.5
    if abs(a) < 1e-9:
        return lon0, lat0
    cx /= 6 * a
    cy /= 6 * a
    return unproject(cx, cy, lon0, lat0)


def ring_area_m2(ring: list[tuple[float, float]]) -> float:
    if len(ring) < 3:
        return 0.0
    lat0 = ring[0][1]
    lon0 = ring[0][0]
    pts = [local_xy(lon, lat, lon0, lat0) for lon, lat in ring]
    a = 0.0
    for i in range(len(pts) - 1):
        x1, y1 = pts[i]
        x2, y2 = pts[i + 1]
        a += x1 * y2 - x2 * y1
    return abs(a) * 0.5


def point_in_polygon(pt: tuple[float, float], poly: list[tuple[float, float]]) -> bool:
    x, y = pt
    inside = False
    n = len(poly)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-300) + xi):
            inside = not inside
        j = i
    return inside


def convex_hull(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    pts = sorted(set(points))
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower: list[tuple[float, float]] = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper: list[tuple[float, float]] = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def douglas_peucker(points: list[tuple[float, float]], tol: float) -> list[tuple[float, float]]:
    """points: metrik duzlemde (x, y)."""
    if len(points) < 3:
        return points[:]
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        if end <= start + 1:
            continue
        x1, y1 = points[start]
        x2, y2 = points[end]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy)
        best_d = -1.0
        best_i = start
        for i in range(start + 1, end):
            x, y = points[i]
            if norm < 1e-9:
                d = math.hypot(x - x1, y - y1)
            else:
                d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / norm
            if d > best_d:
                best_d = d
                best_i = i
        if best_d > tol:
            keep[best_i] = True
            stack.append((start, best_i))
            stack.append((best_i, end))
    return [p for p, k in zip(points, keep) if k]


def simplify_ring(ring: list[tuple[float, float]], tol_m: float = 0.7) -> list[tuple[float, float]]:
    if len(ring) < 4:
        return ring
    lon0, lat0 = ring[0]
    pts = [local_xy(lon, lat, lon0, lat0) for lon, lat in ring]
    # kapali halkayi ac
    closed = pts[0] == pts[-1]
    if closed:
        pts = pts[:-1]
    if len(pts) < 3:
        return ring
    # en uzak iki noktayi capraz olarak secmek yerine sabit baslangic kullan
    simp = douglas_peucker(pts + [pts[0]], tol_m)
    if simp and simp[-1] == simp[0]:
        simp = simp[:-1]
    if len(simp) < 3:
        return ring
    out = [unproject(x, y, lon0, lat0) for x, y in simp]
    out.append(out[0])
    return out


def min_area_rect_azimuth(
    ring: list[tuple[float, float]],
) -> tuple[float, float, float]:
    """Cati mahyasi yonunu tahmin eder.

    Donus: (az1, az2, rect_area) -> iki egim yuzeyinin baktigi yon (derece, kuzey=0).
    """
    if len(ring) < 4:
        return 180.0, 0.0, 0.0
    lon0, lat0 = ring_centroid(ring)
    pts = [local_xy(lon, lat, lon0, lat0) for lon, lat in ring]
    hull = convex_hull(pts)
    if len(hull) < 3:
        return 180.0, 0.0, 0.0

    best_area = float("inf")
    best_dir = 0.0
    best_w = best_h = 0.0
    n = len(hull)
    for i in range(n):
        x1, y1 = hull[i]
        x2, y2 = hull[(i + 1) % n]
        dx, dy = x2 - x1, y2 - y1
        if dx == 0 and dy == 0:
            continue
        ang = math.atan2(dy, dx)
        ca, sa = math.cos(-ang), math.sin(-ang)
        xs = [x * ca - y * sa for x, y in hull]
        ys = [x * sa + y * ca for x, y in hull]
        w = max(xs) - min(xs)
        h = max(ys) - min(ys)
        area = w * h
        if area < best_area:
            best_area = area
            best_dir = ang
            best_w, best_h = w, h

    # mahya, dikdortgenin uzun kenarina paralel kabul edilir
    ridge = best_dir if best_w >= best_h else best_dir + math.pi / 2
    az_ridge = (math.degrees(ridge) + 90.0) % 360.0  # bearing: kuzey=0, dogu=90
    az1 = (az_ridge + 90.0) % 360.0
    az2 = (az_ridge + 270.0) % 360.0
    return round(az1, 1), round(az2, 1), best_area


# --------------------------------------------------------------------------- #
# Siniflandirma
# --------------------------------------------------------------------------- #
def classify(tags: dict) -> tuple[str, bool]:
    building = (tags.get("building") or "").lower()
    amenity = (tags.get("amenity") or "").lower()
    healthcare = (tags.get("healthcare") or "").lower()
    leisure = (tags.get("leisure") or "").lower()
    tourism = (tags.get("tourism") or "").lower()
    emergency = (tags.get("emergency") or "").lower()
    shop = tags.get("shop")

    if amenity in ("school", "kindergarten", "college", "university") or building in (
        "school",
        "university",
        "college",
        "kindergarten",
    ):
        return "egitim", True
    if (
        amenity in ("hospital", "clinic", "doctors", "pharmacy")
        or building in ("hospital", "clinic")
        or healthcare
    ):
        return "saglik", True
    if amenity == "place_of_worship" or building in ("mosque", "church", "chapel"):
        return "ibadet", True
    if amenity in ("community_centre", "social_facility", "fire_station", "police", "townhall", "library"):
        return "kamu", True
    if emergency == "assembly_point" or leisure in ("sports_centre", "stadium"):
        return "kamu", True
    if building in ("apartments", "residential", "house", "detached", "terrace", "dormitory", "bungalow"):
        return "konut", False
    if building in ("commercial", "retail", "office", "hotel", "supermarket", "industrial", "warehouse"):
        return "ticari", False
    if amenity in ("marketplace", "bank", "restaurant", "cafe"):
        return "ticari", False
    if tourism == "hotel":
        return "ticari", False
    if building in ("roof", "garage", "garages", "carport", "shed", "hut"):
        return "diger", False
    if building in ("construction", "ruins"):
        return "diger", False
    # OSM'de binalarin buyuk kismi sadece building=yes: Demetevler konut agirlikli
    if building in ("yes", "public"):
        name = (tags.get("name") or "").lower()
        commercial_hints = ("iş han", "is han", "iş merkez", "is merkez", "avm", "market", "mağaza",
                            "magaza", "otel", "fabrika", "atölye", "atolye", "depo", "ticaret")
        if any(h in name for h in commercial_hints) or shop or tags.get("office") or tags.get("craft"):
            return "ticari", False
        return "konut", False
    return "diger", False


def roof_info(tags: dict, levels: float, area: float) -> dict:
    shape = (tags.get("roof:shape") or "").lower()
    pitched = shape in (
        "gabled", "hipped", "half-hipped", "side_hipped", "pyramidal", "skillion",
        "gambrel", "mansard", "saltbox", "quadruple_saltbox", "round", "dome", "shed",
    )
    if shape in ("flat", ""):
        # Bilinmiyor: Ankara'da cok katli konutlarda duz cati yaygin
        if shape == "" and (levels >= 3 or area >= 120):
            return {"roof": "flat_guess", "az1": None, "az2": None}
        if shape == "":
            return {"roof": "unknown", "az1": None, "az2": None}
        return {"roof": "flat", "az1": None, "az2": None}
    if pitched:
        return {"roof": "pitched", "az1": None, "az2": None, "shape": shape}
    return {"roof": "unknown", "az1": None, "az2": None}


def pick_levels(tags: dict) -> float:
    raw = tags.get("building:levels")
    if raw:
        try:
            return max(1.0, float(str(raw).replace(",", ".").split(";")[0]))
        except ValueError:
            pass
    raw_h = tags.get("height")
    if raw_h:
        try:
            h = float(str(raw_h).replace(",", ".").split(";")[0].replace("m", "").strip())
            if 2.0 <= h <= 300:
                return max(1.0, round(h / 3.0))
        except ValueError:
            pass
    return 0.0


def pick_height(tags: dict, levels: float) -> float:
    raw = tags.get("height")
    if raw:
        try:
            h = float(str(raw).replace(",", ".").split(";")[0].replace("m", "").strip())
            if 2.0 <= h <= 300:
                return h
        except ValueError:
            pass
    return levels * 3.0 if levels else 0.0


# --------------------------------------------------------------------------- #
# GeoJSON uretimi
# --------------------------------------------------------------------------- #
def ring_from_geometry(geom: list[dict]) -> list[tuple[float, float]]:
    pts = [(float(p["lon"]), float(p["lat"])) for p in geom if "lon" in p and "lat" in p]
    if len(pts) >= 3:
        if pts[0] != pts[-1]:
            pts.append(pts[0])
    return pts


def load_boundary() -> list[list[tuple[float, float]]]:
    path = RAWDIR / "boundary_osm.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return []
    rings: list[list[tuple[float, float]]] = []
    for el in data.get("elements", []):
        members = el.get("members", [])
        segments = []
        for m in members:
            if m.get("type") != "way" or m.get("role") not in ("outer", ""):
                continue
            seg = ring_from_geometry(m.get("geometry", []))
            if len(seg) >= 3:
                segments.append(seg)
        # segmentleri uc uca ekle
        while segments:
            cur = segments.pop(0)
            changed = True
            while changed:
                changed = False
                for i, seg in enumerate(segments):
                    if seg[0] == cur[-1]:
                        cur = cur + seg[1:]
                    elif seg[-1] == cur[-1]:
                        cur = cur + list(reversed(seg))[1:]
                    elif seg[-1] == cur[0]:
                        cur = seg[:-1] + cur
                    elif seg[0] == cur[0]:
                        cur = list(reversed(seg))[:-1] + cur
                    else:
                        continue
                    segments.pop(i)
                    changed = True
                    break
            if len(cur) >= 4:
                rings.append(cur)
    return rings


def load_named_pois() -> list[tuple[float, float, str, str]]:
    """Kritik tesis POI'lerinden (lon, lat, kullanim, ad) listesi."""
    path = RAWDIR / "pois_osm.json"
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return []
    out = []
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        name = (tags.get("name") or "").strip()
        if not name:
            continue
        use, _ = classify(tags)
        if use == "diger":
            continue
        if el.get("type") == "node":
            lon, lat = el.get("lon"), el.get("lat")
        else:
            c = el.get("center") or {}
            lon, lat = c.get("lon"), c.get("lat")
        if lon is not None and lat is not None:
            out.append((float(lon), float(lat), use, name))
    return out


def main() -> None:
    raw_path = RAWDIR / "buildings_osm.json"
    data = json.loads(raw_path.read_text(encoding="utf-8"))
    elements = data.get("elements", [])
    boundary_rings = load_boundary()
    named_pois = load_named_pois()
    # Pilot alan: Demetevler merkez ve cevresi (yaklasik 2.7 x 2.9 km)
    bbox = [39.9520, 32.7740, 39.9780, 32.8060]
    if boundary_rings:
        lons = [p[0] for r in boundary_rings for p in r]
        lats = [p[1] for r in boundary_rings for p in r]
        bbox = [min(lats), min(lons), max(lats), max(lons)]

    relation_way_ids: set[int] = set()
    for el in elements:
        if el.get("type") == "relation":
            for m in el.get("members", []):
                if m.get("type") == "way":
                    relation_way_ids.add(m.get("ref"))

    features = []
    skipped_small = skipped_outside = skipped_geom = 0
    stats_use: dict[str, int] = {}

    def add_building(rings: list[list[tuple[float, float]]], tags: dict, osm_id: str) -> None:
        nonlocal skipped_small, skipped_outside, skipped_geom
        if not rings:
            skipped_geom += 1
            return
        total_area = sum(ring_area_m2(r) for r in rings)
        if total_area < 20:
            skipped_small += 1
            return
        main_ring = max(rings, key=ring_area_m2)
        lon, lat = ring_centroid(main_ring)
        if boundary_rings:
            if not any(point_in_polygon((lon, lat), r) for r in boundary_rings):
                skipped_outside += 1
                return
        elif not (bbox[0] <= lat <= bbox[2] and bbox[1] <= lon <= bbox[3]):
            skipped_outside += 1
            return

        levels = pick_levels(tags)
        height = pick_height(tags, levels)
        use, critical = classify(tags)
        roof = roof_info(tags, levels, total_area)
        if roof["roof"] == "pitched":
            az1, az2, _ = min_area_rect_azimuth(main_ring)
            roof["az1"], roof["az2"] = az1, az2
            roof.pop("shape", None)

        # en fazla 3 dis halka (avlu vb. ayri parcalar)
        rings = sorted(rings, key=ring_area_m2, reverse=True)[:3]
        rings = [simplify_ring(r) for r in rings]
        rings = [r for r in rings if len(r) >= 4]
        if not rings:
            skipped_geom += 1
            return
        if len(rings) == 1:
            geometry = {"type": "Polygon", "coordinates": [[[round(x, 6), round(y, 6)] for x, y in rings[0]]]}
        else:
            geometry = {
                "type": "MultiPolygon",
                "coordinates": [[[[round(x, 6), round(y, 6)] for x, y in r]] for r in rings],
            }

        name = (tags.get("name") or "").strip()
        street = (tags.get("addr:street") or "").strip()

        # Isimsiz kritik binalar icin yakin POI adini kullan (OSM'de sik rastlanan durum)
        if not name and named_pois:
            best_d2 = 90.0 ** 2
            best_name = None
            for plon, plat, puse, pname in named_pois:
                if puse != use:
                    continue
                dx = (plon - lon) * 111320.0 * math.cos(math.radians(lat))
                dy = (plat - lat) * 110540.0
                d2 = dx * dx + dy * dy
                if d2 < best_d2:
                    best_d2 = d2
                    best_name = pname
            if best_name:
                name = best_name
        props = {
            "id": osm_id,
            "area": round(total_area, 1),
            "use": use,
            "crit": 1 if critical else 0,
            "levels": round(levels, 1) if levels else None,
            "height": round(height, 1) if height else None,
            "roof": roof["roof"],
            "az1": roof.get("az1"),
            "az2": roof.get("az2"),
            "name": name or None,
            "street": street or None,
        }
        features.append({"type": "Feature", "properties": props, "geometry": geometry})
        stats_use[use] = stats_use.get(use, 0) + 1

    for el in elements:
        el_type = el.get("type")
        tags = el.get("tags") or {}
        if not tags.get("building"):
            continue
        if el_type == "way":
            if el.get("id") in relation_way_ids:
                continue
            ring = ring_from_geometry(el.get("geometry", []))
            if len(ring) >= 4:
                add_building([ring], tags, f"way/{el.get('id')}")
        elif el_type == "relation":
            rings = []
            for m in el.get("members", []):
                if m.get("type") == "way" and m.get("role") in ("outer", ""):
                    r = ring_from_geometry(m.get("geometry", []))
                    if len(r) >= 4:
                        rings.append(r)
            if rings:
                add_building(rings, tags, f"relation/{el.get('id')}")

    # buyukten kucuge sirala (harita ciziminde kucukler ustte kalsin diye ters cevirecegiz)
    features.sort(key=lambda f: f["properties"]["area"])

    fc = {
        "type": "FeatureCollection",
        "name": "demetevler_buildings",
        "meta": {
            "source": "OpenStreetMap (Overpass API)",
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "boundary": boundary_rings != [],
            "count": len(features),
        },
        "features": features,
    }
    (OUTDIR / "buildings.geojson").write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # sinir
    if boundary_rings:
        b = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"name": "Demetevler"},
                    "geometry": {
                        "type": "Polygon" if len(boundary_rings) == 1 else "MultiPolygon",
                        "coordinates": (
                            [[[round(x, 6), round(y, 6)] for x, y in boundary_rings[0]]]
                            if len(boundary_rings) == 1
                            else [
                                [[[round(x, 6), round(y, 6)] for x, y in r]]
                                for r in boundary_rings
                            ]
                        ),
                    },
                }
            ],
        }
        (OUTDIR / "boundary.geojson").write_text(json.dumps(b, ensure_ascii=False), encoding="utf-8")

    # POI
    pois_path = RAWDIR / "pois_osm.json"
    if pois_path.exists():
        pois_raw = json.loads(pois_path.read_text(encoding="utf-8"))
        pfeatures = []
        seen_pois: list[tuple[float, float, str]] = []
        keep_amenity = {
            "school", "kindergarten", "college", "university", "hospital", "clinic",
            "community_centre", "social_facility", "fire_station", "police", "townhall",
            "library", "place_of_worship",
        }
        keep_leisure = {"sports_centre", "stadium"}
        for el in pois_raw.get("elements", []):
            tags = el.get("tags") or {}
            amenity = tags.get("amenity")
            leisure = tags.get("leisure")
            emergency = tags.get("emergency")
            if not (
                amenity in keep_amenity
                or leisure in keep_leisure
                or emergency == "assembly_point"
            ):
                continue
            if el.get("type") == "node":
                lon, lat = el.get("lon"), el.get("lat")
            else:
                c = el.get("center") or {}
                lon, lat = c.get("lon"), c.get("lat")
            if lon is None or lat is None:
                continue
            if not (bbox[0] <= lat <= bbox[2] and bbox[1] <= lon <= bbox[3]):
                continue
            use, _ = classify(tags)
            if use == "diger":
                use = "kamu"
            pname = (tags.get("name") or tags.get("operator") or "").strip()
            # ayni isimli yakin POI'leri tekrar ekleme (okul kampusu vb.)
            dup = False
            for plon, plat, pn in seen_pois:
                if pn == pname and (abs(plon - lon) < 0.0006 and abs(plat - lat) < 0.0006):
                    dup = True
                    break
            if dup:
                continue
            seen_pois.append((lon, lat, pname))
            pfeatures.append(
                {
                    "type": "Feature",
                    "properties": {
                        "id": f"{el.get('type')}/{el.get('id')}",
                        "name": pname,
                        "use": use,
                        "amenity": amenity or leisure or emergency or "",
                    },
                    "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
                }
            )
        (OUTDIR / "pois.geojson").write_text(
            json.dumps({"type": "FeatureCollection", "features": pfeatures}, ensure_ascii=False),
            encoding="utf-8",
        )

    summary = {
        "generated_at": fc["meta"]["generated_at"],
        "building_count": len(features),
        "critical_count": sum(1 for f in features if f["properties"]["crit"]),
        "total_roof_area_m2": round(sum(f["properties"]["area"] for f in features)),
        "by_use": stats_use,
        "skipped": {"small": skipped_small, "outside": skipped_outside, "geom": skipped_geom},
        "boundary_source": "osm" if boundary_rings else "bbox",
    }
    (OUTDIR / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"bina: {len(features)} | kritik: {summary['critical_count']} | alan: {summary['total_roof_area_m2']:,} m2")
    print("kullanim:", stats_use)
    print("atlanan:", summary["skipped"])
    print("sinir:", summary["boundary_source"])


if __name__ == "__main__":
    main()
