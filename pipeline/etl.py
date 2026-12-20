import hashlib
import json
import math
import re
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "data/usgs_geo.db"
EXPORT = ROOT / "docs/data"
URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson"

# Approximate the Missouri river borders and the Bootheel.
MISSOURI = [
    (-95.77, 40.6), (-91.72, 40.6), (-91.42, 40.38), (-91.51, 40.13),
    (-91.36, 39.73), (-90.72, 39.22), (-90.68, 38.93), (-90.19, 38.89),
    (-90.18, 38.62), (-90.36, 38.24), (-89.52, 37.68), (-89.52, 37.04),
    (-89.1, 36.98), (-89.55, 36.5), (-89.73, 36), (-90.38, 36),
    (-90.15, 36.5), (-94.62, 36.5), (-94.61, 39.12), (-95.1, 39.57),
    (-94.89, 39.79), (-95.77, 40.6),
]


def focus(place, x, y):
    if re.search(r"\b(Colorado|Missouri)\b|,\s*(CO|MO)$", place, re.I):
        return True
    if -109.05 <= x <= -102.05 and 37 <= y <= 41:
        return True
    if not (-95.77 <= x <= -89.1 and 36 <= y <= 40.6):
        return False
    # A ray from an interior point crosses the boundary an odd number of times.
    inside = False
    for (a, b), (c, d) in zip(MISSOURI, MISSOURI[1:]):
        if (b > y) != (d > y) and x < a + (y - b) * (c - a) / (d - b):
            inside = not inside
    return inside


def number(value):
    return type(value) in (float, int) and math.isfinite(value)


def clean(feature):
    try:
        key = feature["id"]
        p = feature["properties"]
        geom = feature["geometry"]
        x, y, *rest = geom["coordinates"]
        mag, epoch = p["mag"], p["time"]
        if not isinstance(key, str) or not key.strip() or geom["type"] != "Point":
            return
        if not all(map(number, (x, y, mag, epoch))) or abs(x) > 180 or abs(y) > 90:
            return
        time = datetime.fromtimestamp(epoch / 1000, UTC).isoformat(timespec="milliseconds")
    except (KeyError, TypeError, ValueError, OSError, OverflowError):
        return
    place = p.get("place")
    place = place.strip() if isinstance(place, str) and place.strip() else "Unknown location"
    coords = [x, y, rest[0]] if rest and number(rest[0]) else [x, y]
    return {
        "id": key, "type": "Feature",
        "geometry": {"type": "Point", "coordinates": coords},
        "properties": {"place": place, "mag": mag, "time": time,
                       "is_focus_region": focus(place, x, y)},
    }


def row(feature):
    p = feature["properties"]
    x, y, *depth = feature["geometry"]["coordinates"]
    return (feature["id"], p["place"], x, y, depth[0] if depth else None,
            p["mag"], p["time"], p["is_focus_region"])


def run(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS seismic_events (
            event_id TEXT PRIMARY KEY, place TEXT NOT NULL,
            longitude REAL NOT NULL, latitude REAL NOT NULL, depth_km REAL,
            magnitude REAL NOT NULL, event_time TEXT NOT NULL,
            is_focus_region INTEGER NOT NULL CHECK(is_focus_region IN (0,1))
        );
        CREATE TABLE IF NOT EXISTS pipeline_runs (
            run_id INTEGER PRIMARY KEY, run_timestamp TEXT NOT NULL,
            records_fetched INTEGER NOT NULL, records_valid INTEGER NOT NULL,
            sha256_checksum TEXT, status TEXT NOT NULL
        );
    """)
    stamp = datetime.now(UTC).isoformat(timespec="seconds")
    fetched = valid = 0
    try:
        response = requests.get(URL, timeout=(10, 60))
        response.raise_for_status()
        features = response.json()["features"]
        if not isinstance(features, list):
            raise ValueError("Expected a GeoJSON feature list")
        fetched = len(features)
        events = [event for f in features if (event := clean(f))]
        valid = len(events)
        if not valid:
            raise ValueError("No valid events, keeping previous snapshot")

        payload = json.dumps({"type": "FeatureCollection", "features": events},
                             separators=(",", ":"), ensure_ascii=False).encode()
        checksum = hashlib.sha256(payload).hexdigest()
        with db:
            db.executemany("""
                INSERT OR REPLACE INTO seismic_events
                (event_id, place, longitude, latitude, depth_km, magnitude, event_time, is_focus_region)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """, map(row, events))
            total = db.execute("SELECT COUNT(*) FROM seismic_events").fetchone()[0]
            stats = {
                "last_run": stamp, "total_records": total, "records_valid": valid,
                "focus_region_count": sum(e["properties"]["is_focus_region"] for e in events),
                "sha256_checksum": checksum,
            }
            db.execute("INSERT INTO pipeline_runs VALUES (NULL, ?, ?, ?, ?, 'success')",
                       (stamp, fetched, valid, checksum))
            for name, content in [("latest_events.geojson", payload),
                                  ("pipeline_stats.json", json.dumps(stats, indent=2).encode())]:
                temp = EXPORT / (name + ".tmp")
                temp.write_bytes(content)
                temp.replace(EXPORT / name)
    except Exception:
        with db:
            db.execute("INSERT INTO pipeline_runs VALUES (NULL, ?, ?, ?, NULL, 'failed')",
                       (stamp, fetched, valid))
        raise
    print(f"{valid}/{fetched} valid events, {total} stored. SHA-256 {checksum}")


if __name__ == "__main__":
    DB.parent.mkdir(parents=True, exist_ok=True)
    EXPORT.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB)
    try:
        run(connection)
    finally:
        connection.close()
