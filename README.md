# USGS Geospatial ETL Pipeline & Live Dashboard

[Dashboard on GitHub Pages](https://glewis3.github.io/usgs-geo-pipeline/) (available after the first deployment)

The dashboard maps earthquakes from the [USGS seven-day feed](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson). Each refresh replaces the map snapshot. SQLite keeps earlier events as they age out of the feed.

![Desktop dashboard showing the earthquake list beside the global magnitude map](dashboard.jpg)

## Using the dashboard

- **Filter** updates the list and map together. Choose all events, Colorado and Missouri, or magnitude 2.5 and above.
- **Sort** orders the list by newest event, largest magnitude or shallowest depth. Events with unknown depth sort last by depth.
- **Select an event** to zoom to its marker and open the location, magnitude, depth and UTC time. Select **Map** to return to the current filter’s overview.
- **Read the map** using the distance scale and cursor coordinates. Larger circles indicate stronger earthquakes. Markers are muted yellow below magnitude 2.5, amber from 2.5, orange from 4.0 and red from 5.0.
- **Pipeline Status** shows the last successful run, SQLite total, valid and focus counts, and a shortened SHA-256 checksum. Hover over the checksum to see the full value.
- **Download GeoJSON** saves the entire seven-day snapshot regardless of the active filter.

On narrow screens the map sits above the scrollable list. The dashboard uses Leaflet and OpenStreetMap tiles. It needs an internet connection but no API key or frontend build step.

## Data flow

USGS API → Python ETL → SQLite + SHA-256 → GitHub Actions → Leaflet dashboard

1. `pipeline/etl.py` fetches GeoJSON with `requests`. It drops events without a usable ID, point, magnitude or timestamp and converts epoch milliseconds to UTC. Missing depth is allowed.
2. The script flags Colorado and Missouri using place names, state abbreviations and approximate boundaries. Events near state lines can be misclassified.
3. SQLite stores one row per USGS event ID. `INSERT OR REPLACE` applies USGS revisions without duplicating events. Each run adds a separate audit row.
4. The script writes the cleaned week to `docs/data/latest_events.geojson`. It hashes the exact file bytes and writes the digest, UTC run time, database count, valid count and focus count to `docs/data/pipeline_stats.json`.
5. GitHub Actions saves the database and exports on main and publishes only `docs/`. The browser reads both files. The SQLite database stays outside the Pages artifact.

## Database schema

`data/usgs_geo.db` contains two tables.

| Table | Columns |
| --- | --- |
| seismic_events | event_id TEXT PRIMARY KEY, place TEXT, longitude REAL, latitude REAL, depth_km REAL (nullable), magnitude REAL, event_time TEXT, is_focus_region INTEGER (0 or 1) |
| pipeline_runs | run_id INTEGER PRIMARY KEY, run_timestamp TEXT, records_fetched INTEGER, records_valid INTEGER, sha256_checksum TEXT (nullable), status TEXT (success or failed) |

The checksum covers the GeoJSON snapshot only. To check a restored copy, run `shasum -a 256 docs/data/latest_events.geojson` and compare the result with the corresponding successful run in SQLite.

## Run locally

From the project root with Python 3.11 or newer on macOS or Linux, run

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 pipeline/etl.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [the local dashboard](http://127.0.0.1:8000/). To preview the included snapshot, run only the server command. To refresh local data, rerun the ETL script and reload the page.

## Deploy to GitHub Pages

1. Use `main` as the default branch. Include the workflow, Python script, requirements, SQLite database and `docs/` directory. Keep `dashboard.jpg` beside this README.
2. Under **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**. Check that repository policies and branch rules allow the workflow to write the data updates to `main`.
3. Under **Actions → USGS pipeline and Pages**, select **Run workflow** on `main`. The workflow uses Python 3.11, refreshes the data, saves changed files in `data/` and `docs/data/`, and deploys `docs/`.
4. Open the deployment URL and check **Pipeline Status** against [the published run statistics](https://glewis3.github.io/usgs-geo-pipeline/data/pipeline_stats.json). With the default filter, the event count should match `records_valid`. The historical SQLite total may be higher.

[The workflow](.github/workflows/etl.yml) runs at 00:00, 06:00, 12:00 and 18:00 UTC. For changes between scheduled runs, trigger it manually. A failed fetch or empty result stops publication and leaves the previous site online. Failed runs are recorded in the runner’s local database, but only successful updates are saved to the repository. Pipeline Health marks the snapshot as delayed after eight hours.

See [GitHub’s Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) for deployment permissions and environment settings.
