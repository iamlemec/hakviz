"""Pack one verified Hakluyt build into a static index and on-demand pages."""

from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path

SOURCE = Path(os.environ.get("HAKLUYT_BUILD", "../hakluyt/build/hakluyt"))
OUT = Path("public/data")
PAGE = 128
FIELDS = """title record_scope ship_name start_min start_max end_min end_max
            first_key last_key time_basis date_conflict call_count""".split()
AFFILIATIONS = ("nationality", "service")
EVENTS = "arrival_min arrival_max departure_min departure_max".split()


def rows(db, sql, args=()):
    result = db.execute(sql, args)
    fields = [col[0] for col in result.description]
    return [dict(zip(fields, row)) for row in result.fetchall()]


def require(condition, message):
    if not condition:
        raise ValueError(f"{SOURCE}: {message}")


def mapped_calls(stops):
    """Skip unmapped calls, carrying any gap or uncertain order to the next point."""
    start_line = True
    for call in stops:
        if call["from_previous"] != "ordered":
            start_line = True
        if call["longitude"] is not None:
            yield call, start_line
            start_line = False


def extract(db, coverage):
    calls = defaultdict(list)
    for call in rows(db, """
        SELECT c.* EXCLUDE (suggestion), p.name, p.place_type, p.longitude, p.latitude,
               nullif(concat_ws(' | ', p.location_source, a.location_source), '') AS location_source,
               a.longitude AS area_lon, a.latitude AS area_lat, a.notes AS area_notes
        FROM calls c LEFT JOIN places p USING (place_id)
        LEFT JOIN areas a USING (place_id)
        ORDER BY c.voyage_id, c.call_no
    """):
        calls[call.pop("voyage_id")].append(call)

    details = {row["voyage_id"]: row for row in rows(db, "SELECT * FROM voyages")}
    legs = set(db.execute("SELECT voyage_id, to_no FROM legs").fetchall())
    flat = rows(db, """SELECT * FROM read_parquet(?)
                       ORDER BY first_key NULLS LAST, voyage_id""", [str(SOURCE / "voyages.parquet")])
    index, records = [], {}
    for row in flat:
        key = row["voyage_id"]
        voyage = details.pop(key, None)
        points = row.pop("route")
        require(voyage and all(k in voyage and voyage[k] == val for k, val in row.items()),
                f"voyage {key} differs")
        stops = calls.pop(key, [])
        mapped = list(mapped_calls(stops))
        require(len(stops) == row["call_count"] and len(mapped) == len(points) == row["mapped_count"],
                f"wrong call counts on {key}")
        for point, (call, start_line) in zip(points, mapped):
            n = call["call_no"]
            require(point["lon"] == call["longitude"] and point["lat"] == call["latitude"]
                    and point["approximate"] is True
                    and point["break_before"] == ((key, n) not in legs), f"wrong point at {key}.{n}")
            # Validate the source leg above before applying the map's continuity rule.
            point["break_before"] = start_line
            point.update({k: call[k] for k in ["call_no", "name", *EVENTS]})
        entry = dict(voyage_id=str(key), route=points, **{k: row[k] for k in FIELDS})
        # Earlier schema 2 builds predate these columns.
        for field in AFFILIATIONS:
            require((field in row) == (field in voyage), f"voyage {key} differs on {field}")
            entry[field] = voyage.setdefault(field, None)
        # The map merges centers with points by call number after source validation.
        for call in stops:
            lon, lat = call.pop("area_lon"), call.pop("area_lat")
            if lon is not None:
                require(call["place_type"] == "area" and call["longitude"] is None and lat is not None,
                        f"invalid area at {key}.{call['call_no']}")
                area = {k: call[k] for k in ["call_no", "name", "place_type", *EVENTS]}
                entry.setdefault("areas", []).append(dict(area, lon=lon, lat=lat))
            if not call["area_notes"]:
                del call["area_notes"]
        index.append(entry)
        records[str(key)] = dict(voyage, voyage_id=str(key), calls=stops)

    require(not details and not calls, "unpaired records")
    counts = voyage_counts(index)
    counts.update(legs=len(legs),
                  areas=db.execute("SELECT count(*) FROM areas").fetchone()[0],
                  places=db.execute("SELECT count(*) FROM places").fetchone()[0])
    require(all(coverage.get(k, 0) == val for k, val in counts.items()), "coverage differs from build.json")
    return index, records


def voyage_counts(index):
    counts = dict(voyages=len(index), calls=sum(v["call_count"] for v in index),
                  with_points=sum(bool(v["route"]) for v in index),
                  mapped_calls=sum(len(v["route"]) for v in index),
                  date_conflicts=sum(v["date_conflict"] for v in index))
    for basis in ("partial", "endpoints", "undated"):
        counts[basis] = sum(v["time_basis"] == basis for v in index)
    for field in AFFILIATIONS:
        counts[field] = sum(v.get(field) is not None for v in index)
    return counts


def eligible(v):
    lo, hi = v["first_key"], v["last_key"]
    if v["time_basis"] == "undated" or lo is None or hi is None or lo > hi:
        return False
    # Match Hakviz's mapped-call minimum, including area centers and return visits.
    return sum(p["lon"] is not None and p["lat"] is not None
               for group in (v["route"], v.get("areas", [])) for p in group) >= 2


def encode(data):
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def write_catalogue(build, voyages, records):
    """Apply the same selection before paging local exports and older releases."""
    index = [v for v in voyages if eligible(v)]
    coverage = voyage_counts(index)
    # The atlas counts centered areas as mapped calls alongside points.
    coverage["mapped_calls"] += sum(len(v.get("areas", [])) for v in index)
    build = dict(build, coverage=coverage)

    OUT.mkdir(parents=True, exist_ok=True)
    pages = []
    for i in range(0, len(index), PAGE):
        data = encode({v["voyage_id"]: records[v["voyage_id"]] for v in index[i:i + PAGE]})
        name = f"details-{hashlib.sha256(data).hexdigest()[:16]}.json"
        (OUT / name).write_bytes(data)
        pages.append(name)
    payload = encode(dict(format=1, build=build, pageSize=PAGE, pages=pages, voyages=index))
    temp = OUT / "index.tmp"
    temp.write_bytes(payload)
    temp.replace(OUT / "index.json")
    for old in OUT.glob("details-????????????????.json"):
        if old.name not in pages:
            old.unlink()
    print(f"{len(index):,} voyages · {len(pages)} detail pages · {len(payload)/1024:.0f} KiB index")


def main():
    import duckdb

    build = json.loads((SOURCE / "build.json").read_text())
    require(build["schema_version"] == 2, "expected schema version 2")
    with duckdb.connect(str(SOURCE / "voyages.duckdb"), read_only=True) as db:
        index, records = extract(db, build["coverage"])
    write_catalogue(build, index, records)


if __name__ == "__main__":
    main()
