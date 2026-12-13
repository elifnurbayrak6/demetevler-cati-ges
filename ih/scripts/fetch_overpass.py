"""
Demetevler (Yenimahalle / Ankara) bina ayak izleri + kritik tesis noktalarini
OpenStreetMap Overpass API'den indirir.

Kullanim:
    python scripts/fetch_overpass.py
    python scripts/fetch_overpass.py --bbox 39.943,32.760,39.978,32.820

Cikti:
    data/raw/buildings_osm.json
    data/raw/pois_osm.json
    data/raw/boundary_osm.json  (varsa)
"""

from __future__ import annotations

import argparse
import json
import ssl
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

# Demetevler semti / mahallesi cevresi (guney,bati,kuzey,dogu)
DEFAULT_BBOX = "39.9430,32.7600,39.9780,32.8200"
BOUNDARY_REL = 11736304  # OSM relation: Demetevler

ENDPOINTS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

UA = "demetevler-solar-mvp/0.1 (municipal planning prototype)"


def overpass(query: str, retries: int = 5) -> dict:
    body = ("data=" + urllib.parse.quote(query)).encode()
    last: Exception | None = None
    for attempt in range(retries):
        for ep in ENDPOINTS:
            try:
                req = urllib.request.Request(
                    ep,
                    data=body,
                    headers={
                        "User-Agent": UA,
                        "Content-Type": "application/x-www-form-urlencoded",
                        "Accept": "application/json",
                    },
                )
                with urllib.request.urlopen(req, timeout=240, context=CTX) as resp:
                    raw = resp.read()
                if raw.lstrip().startswith(b"{"):
                    return json.loads(raw)
                last = RuntimeError(f"{ep}: gecersiz yanit ({len(raw)} bayt)")
                print(f"  ! {last}", file=sys.stderr)
            except Exception as exc:  # noqa: BLE001
                last = exc
                print(f"  ! {ep} -> {type(exc).__name__}: {str(exc)[:100]}", file=sys.stderr)
        wait = 5 * (attempt + 1)
        print(f"  ... {wait}s bekleyip yeniden denenecek", file=sys.stderr)
        time.sleep(wait)
    raise RuntimeError(f"Overpass sorgusu basarisiz: {last}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bbox", default=DEFAULT_BBOX)
    ap.add_argument("--outdir", default="data/raw")
    args = ap.parse_args()

    outdir = Path(args.outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    bbox = args.bbox

    print("[1/3] Bina ayak izleri indiriliyor ...")
    buildings_q = f"""
[out:json][timeout:240];
(
  way["building"]({bbox});
  relation["building"]({bbox});
);
out geom tags;
"""
    data = overpass(buildings_q)
    n = len(data.get("elements", []))
    (outdir / "buildings_osm.json").write_text(
        json.dumps(data, ensure_ascii=False), encoding="utf-8"
    )
    print(f"    {n} bina elemani -> data/raw/buildings_osm.json")

    print("[2/3] Kritik tesis / POI indiriliyor ...")
    pois_q = f"""
[out:json][timeout:120];
(
  node["amenity"~"^(school|kindergarten|hospital|clinic|community_centre|fire_station|police|townhall|place_of_worship|social_facility|library)$"]({bbox});
  way["amenity"~"^(school|kindergarten|hospital|clinic|community_centre|fire_station|police|townhall|place_of_worship|social_facility|library)$"]({bbox});
  node["emergency"="assembly_point"]({bbox});
  way["emergency"="assembly_point"]({bbox});
  node["leisure"~"^(sports_centre|stadium)$"]({bbox});
  way["leisure"~"^(sports_centre|stadium)$"]({bbox});
);
out center tags;
"""
    pois = overpass(pois_q)
    (outdir / "pois_osm.json").write_text(
        json.dumps(pois, ensure_ascii=False), encoding="utf-8"
    )
    print(f"    {len(pois.get('elements', []))} POI -> data/raw/pois_osm.json")

    print("[3/3] Demetevler sinir geometrisi deneniyor ...")
    try:
        bq = f"[out:json][timeout:60];rel({BOUNDARY_REL});out geom tags;"
        boundary = overpass(bq, retries=2)
        (outdir / "boundary_osm.json").write_text(
            json.dumps(boundary, ensure_ascii=False), encoding="utf-8"
        )
        print("    sinir geometrisi kaydedildi")
    except Exception as exc:  # noqa: BLE001
        print(f"    sinir alinamadi (bbox kullanilacak): {exc}", file=sys.stderr)


if __name__ == "__main__":
    main()
