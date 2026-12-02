# -*- coding: utf-8 -*-
"""합짐 동네 목록용 데이터 만들기.

입력 (읽기 전용):
  C:\\quick-map\\data\\raw\\HangJeongDong_ver20261001.geojson  (vuski/admdongkor, 통계청 원자료)
  C:\\quick-map\\data\\raw\\south-korea-latest.osm.pbf          (Geofabrik, © OpenStreetMap contributors)
출력:
  C:\\quick-call\\web\\data\\places.json, roads.json, pois.json

실행:
  C:\\quick-call\\.venv\\Scripts\\python.exe -I C:\\quick-call\\tools\\build_data.py
"""
import gzip
import json
import os
import re
import sys
import time
from collections import defaultdict

import numpy as np
import osmium
import osmium.filter as F
import shapely
from shapely.geometry import shape

ADM = r"C:\quick-map\data\raw\HangJeongDong_ver20261001.geojson"
PBF = r"C:\quick-map\data\raw\south-korea-latest.osm.pbf"
OUT = r"C:\quick-call\web\data"

# 서울, 인천, 경기, 강원, 충북, 충남, 세종, 대전
SIDO_KEEP = {"11": "서울", "28": "인천", "41": "경기", "51": "강원", "42": "강원",
             "43": "충북", "44": "충남", "36": "세종", "30": "대전"}

PLACE_TYPES = {"suburb": 1, "quarter": 2, "neighbourhood": 3, "village": 4, "hamlet": 5}
HW_TYPES = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential",
            "unclassified", "living_street"}
POI_WORDS = ("물류", "산단", "산업단지", "유통", "시장", "창고")
HANGUL = re.compile(r"[가-힣]")
# '군포로123번길', '테헤란로7길' 같은 번호 붙은 작은 길은 뺀다 (용량 때문)
NUMBERED_ROAD = re.compile(r"\d+(번)?(길|가길)$")
ROAD_END = re.compile(r"(로|길|대로)$")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def r4(x):
    return round(float(x), 4)


def ko_name(tags):
    for k in ("name:ko", "name"):
        v = tags.get(k)
        if v and HANGUL.search(v):
            return v.strip()
    return None


def split_sgg(sggnm):
    """'수원시장안구' -> ('수원시', '장안구'), '성북구' -> (None, '성북구')"""
    m = re.match(r"^(.+?시)(.+구)$", sggnm)
    if m:
        return m.group(1), m.group(2)
    return None, sggnm


def main():
    os.makedirs(OUT, exist_ok=True)
    # ---------- 1. 행정동 ----------
    log("행정동 경계 읽기")
    with open(ADM, encoding="utf-8") as f:
        adm = json.load(f)
    sido_names = []
    sido_idx = {}
    sgg_list = []  # [sidoIdx, sggFullName, city(or ""), lat, lon]
    sgg_idx = {}
    emd = []  # [sggIdx, name, lat, lon]
    polys = []
    poly_emd = []
    for ft in adm["features"]:
        p = ft["properties"]
        sd = SIDO_KEEP.get(p["sido"])
        if not sd:
            continue
        if sd not in sido_idx:
            sido_idx[sd] = len(sido_names)
            sido_names.append(sd)
        city, gu = split_sgg(p["sggnm"])
        full = f"{city} {gu}" if city else gu
        key = (sd, full)
        if key not in sgg_idx:
            sgg_idx[key] = len(sgg_list)
            sgg_list.append([sido_idx[sd], full, city or "", None, None])
        geom = shape(ft["geometry"])
        if not geom.is_valid:
            geom = geom.buffer(0)
        rp = geom.representative_point()
        name = p["adm_nm"].split()[-1]
        poly_emd.append(len(emd))
        emd.append([sgg_idx[key], name, r4(rp.y), r4(rp.x)])
        polys.append(geom)
    log(f"행정 읍면동 {len(emd)}개, 시군구 {len(sgg_list)}개")

    # 시군구 대표점: 소속 읍면동 경계 합집합의 대표점
    by_sgg = defaultdict(list)
    for i, e in enumerate(emd):
        by_sgg[e[0]].append(polys[i])
    for si, gs in by_sgg.items():
        u = shapely.union_all(gs)
        rp = u.representative_point()
        sgg_list[si][3], sgg_list[si][4] = r4(rp.y), r4(rp.x)

    tree = shapely.STRtree(polys)

    def locate(lons, lats):
        """점 배열 -> 읍면동 인덱스 배열 (-1 = 범위 밖)"""
        pts = shapely.points(np.asarray(lons), np.asarray(lats))
        res = np.full(len(pts), -1, dtype=np.int64)
        if len(pts) == 0:
            return res
        pi, ti = tree.query(pts, predicate="within")
        res[pi] = np.asarray(poly_emd)[ti]
        return res

    # ---------- 2. OSM 1차: 도로·지점 way ----------
    log("OSM 1차: 이름 있는 도로·지점 way")
    road_ways = []  # (name, mid_node_id)
    poi_ways = []  # (name, [node ids])
    need = set()
    fp = osmium.FileProcessor(PBF, osmium.osm.WAY).with_filter(F.KeyFilter("name", "name:ko"))
    for w in fp:
        t = w.tags
        nm = ko_name(t)
        if not nm:
            continue
        hw = t.get("highway")
        nodes = [n.ref for n in w.nodes]
        if not nodes:
            continue
        if hw in HW_TYPES:
            if ROAD_END.search(nm) and not NUMBERED_ROAD.search(nm):
                mid = nodes[len(nodes) // 2]
                road_ways.append((nm, mid))
                need.add(mid)
        elif hw is None and "railway" not in t and any(k in nm for k in POI_WORDS):
            sample = nodes[:: max(1, len(nodes) // 8)][:8]
            poi_ways.append((nm, sample))
            need.update(sample)
    log(f"도로 way {len(road_ways)}, 지점 way {len(poi_ways)}, 필요한 노드 {len(need)}")

    # ---------- 3. OSM 2차: 노드 (좌표 + place + 지점 노드) ----------
    log("OSM 2차: 노드")
    coords = {}
    places_raw = []  # (name, type, lon, lat)
    poi_nodes = []  # (name, lon, lat)
    fp = osmium.FileProcessor(PBF, osmium.osm.NODE)
    for n in fp:
        if n.id in need:
            coords[n.id] = (n.location.lon, n.location.lat)
        if not n.tags:
            continue
        t = n.tags
        pl = t.get("place")
        if pl in PLACE_TYPES:
            nm = ko_name(t)
            if nm:
                places_raw.append((nm, PLACE_TYPES[pl], n.location.lon, n.location.lat))
            continue
        nm = ko_name(t)
        if nm and any(k in nm for k in POI_WORDS) and "highway" not in t \
                and "public_transport" not in t and "railway" not in t:
            poi_nodes.append((nm, n.location.lon, n.location.lat))
    log(f"place {len(places_raw)}, 지점 노드 {len(poi_nodes)}, 좌표 {len(coords)}")

    # ---------- 4. 법정동·리·마을 ----------
    lons = [p[2] for p in places_raw]
    lats = [p[3] for p in places_raw]
    loc = locate(lons, lats)
    places = []  # [emdIdx, name, lat, lon, type]
    seen = set()
    for (nm, ty, lo, la), ei in zip(places_raw, loc):
        if ei < 0:
            continue
        k = (nm, int(ei))
        if k in seen:
            continue
        seen.add(k)
        places.append([int(ei), nm, r4(la), r4(lo), ty])
    log(f"범위 안 법정동·리·마을 {len(places)}")

    # ---------- 5. 도로명 ----------
    pts = [(nm, coords[mid]) for nm, mid in road_ways if mid in coords]
    loc = locate([p[1][0] for p in pts], [p[1][1] for p in pts])
    groups = defaultdict(list)
    for (nm, (lo, la)), ei in zip(pts, loc):
        if ei < 0:
            continue
        groups[(nm, emd[ei][0])].append((la, lo))
    roads_by_name = defaultdict(list)
    for (nm, si), ll in groups.items():
        ll.sort()
        la, lo = ll[len(ll) // 2]  # 가운데 지점
        roads_by_name[nm].append([si, r4(la), r4(lo), len(ll)])
    roads = []
    for nm, lst in roads_by_name.items():
        lst.sort(key=lambda x: -x[3])
        roads.append([nm] + [[a, b, c] for a, b, c, _ in lst])
    roads.sort(key=lambda r: r[0])
    log(f"도로명 {len(roads)} (시군구 조각 {len(groups)})")

    # ---------- 6. 지점 ----------
    poi_all = list(poi_nodes)
    for nm, sample in poi_ways:
        cs = [coords[i] for i in sample if i in coords]
        if cs:
            poi_all.append((nm, sum(c[0] for c in cs) / len(cs), sum(c[1] for c in cs) / len(cs)))
    loc = locate([p[1] for p in poi_all], [p[2] for p in poi_all])
    pois = []
    seen = set()
    for (nm, lo, la), ei in zip(poi_all, loc):
        if ei < 0:
            continue
        k = (nm, round(la, 2), round(lo, 2))
        if k in seen:
            continue
        seen.add(k)
        pois.append([nm, int(ei), r4(la), r4(lo)])
    log(f"지점 {len(pois)}")

    # ---------- 7. 저장 ----------
    meta = {
        "built": time.strftime("%Y-%m-%d"),
        "attribution": ["© OpenStreetMap contributors (ODbL)",
                        "행정동 경계: vuski/admdongkor (통계청 원자료) ver20261001"],
    }
    try:
        with open(r"C:\quick-map\data\osm_meta.json", encoding="utf-8") as f:
            meta["osm_date"] = json.load(f).get("osm_date")
    except OSError:
        pass
    out = {
        "places.json": {"meta": meta, "sido": sido_names, "sgg": sgg_list, "emd": emd, "pl": places},
        "roads.json": {"roads": roads},
        "pois.json": {"pois": pois},
    }
    total_raw = total_gz = 0
    for fn, obj in out.items():
        s = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        with open(os.path.join(OUT, fn), "wb") as f:
            f.write(s)
        gz = len(gzip.compress(s, 9))
        total_raw += len(s)
        total_gz += gz
        log(f"{fn}: {len(s)/1e6:.2f} MB, gzip {gz/1e6:.2f} MB")
    log(f"합계 {total_raw/1e6:.2f} MB, gzip {total_gz/1e6:.2f} MB")
    stats = {"행정읍면동": len(emd), "시군구": len(sgg_list), "법정동리마을": len(places),
             "도로명": len(roads), "지점": len(pois),
             "원본MB": round(total_raw / 1e6, 2), "gzipMB": round(total_gz / 1e6, 2)}
    with open(r"C:\quick-call\tools\data_stats.json", "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=1)
    log(stats)


if __name__ == "__main__":
    sys.exit(main())
