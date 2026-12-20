const el = id => document.getElementById(id);
const utc = date => new Date(date).toISOString().slice(0, 16).replace("T", " ");

async function load(file) {
  const response = await fetch("data/" + file, { cache: "no-cache" });
  if (!response.ok) throw new Error(file + " HTTP " + response.status);
  return response.json();
}

load("pipeline_stats.json").then(stats => {
  el("time").textContent = utc(stats.last_run);
  el("total").textContent = stats.total_records.toLocaleString();
  el("valid").textContent = stats.records_valid.toLocaleString();
  el("focus").textContent = stats.focus_region_count.toLocaleString();
  el("hash").textContent = stats.sha256_checksum.slice(0, 12) + "…";
  el("hash").title = stats.sha256_checksum;
  const fresh = Date.now() - Date.parse(stats.last_run) < 8 * 3600000;
  el("status").textContent = fresh ? "● Recent" : "● Delayed";
  el("status").classList.toggle("fresh", fresh);
}).catch(() => { el("status").textContent = "Unavailable"; });

function popup(event) {
  const { place, mag, time } = event.properties;
  const depth = event.geometry.coordinates[2];
  const box = document.createElement("div");
  const title = document.createElement("b");
  title.textContent = place;
  box.append(title, document.createElement("br"),
    "Magnitude " + mag + " · Depth " + (depth == null ? "unknown" : depth + " km"),
    document.createElement("br"), utc(time) + " UTC");
  return box;
}

el("health").onclick = () => el("panel").showModal();

if (matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) {
  for (const surface of document.querySelectorAll(".reactive")) {
    let frame;
    surface.onpointermove = e => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = surface.getBoundingClientRect();
        surface.style.setProperty("--x", e.clientX - rect.left + "px");
        surface.style.setProperty("--y", e.clientY - rect.top + "px");
      });
    };
  }
}

function eventRow(event) {
  const { place, mag, time } = event.properties;
  const depth = event.geometry.coordinates[2];
  const row = document.createElement("button");
  row.className = "event";
  row.innerHTML = '<b></b><span class="details"><span></span><time></time></span><span class="depth"></span>';
  row.querySelector("b").textContent = mag.toFixed(1);
  row.querySelector(".details span").textContent = place;
  const date = row.querySelector("time");
  date.dateTime = time;
  date.textContent = utc(time) + " UTC";
  row.querySelector(".depth").textContent = depth == null ? "—" : depth.toFixed(1) + " km";
  return row;
}

function plot({ features }) {
  const map = L.map("map", { preferCanvas: true, zoomSnap: 0.25, worldCopyJump: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19
  }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);
  const coords = L.control({ position: "bottomright" });
  const readout = L.DomUtil.create("div", "coordinates");
  coords.onAdd = () => readout;
  coords.addTo(map);
  function resetCoords() {
    readout.textContent = "Lat —  Lon —";
  }
  resetCoords();
  map.on("mouseout", resetCoords);
  map.on("mousemove click", e => {
    const { lat, lng } = e.latlng.wrap();
    readout.textContent = "Lat " + lat.toFixed(4) + "  Lon " + lng.toFixed(4);
  });

  const layers = L.layerGroup().addTo(map);
  const list = el("events");
  const entries = features.map(event => {
    const [lon, lat, depth] = event.geometry.coordinates;
    const { mag, time, is_focus_region } = event.properties;
    const marker = L.circleMarker([lat, lon], {
      radius: Math.max(3, 3 + mag * 1.15), color: "#0a0c0f", weight: 1,
      fillColor: mag >= 5 ? "#d93025" : mag >= 4 ? "#e67e22" : mag >= 2.5 ? "#f59e0b" : "#bcb68a",
      fillOpacity: 1
    }).bindPopup(() => popup(event));
    const row = eventRow(event);
    row.onclick = () => {
      map.setView(marker.getLatLng(), Math.max(9, map.getZoom()), { animate: false });
      marker.bringToFront().openPopup();
    };
    marker.on("popupopen", () => row.setAttribute("aria-current", "true"));
    marker.on("popupclose", () => row.removeAttribute("aria-current"));
    return { marker, row, mag, depth: depth ?? Infinity, time: Date.parse(time), focus: is_focus_region };
  });

  let visible;
  function sortList() {
    const order = el("sort").value;
    visible.sort((a, b) => {
      if (order === "mag" && a.mag !== b.mag) return b.mag - a.mag;
      if (order === "depth" && a.depth !== b.depth) return a.depth - b.depth;
      return b.time - a.time;
    });
    list.replaceChildren(...visible.map(entry => entry.row));
    list.scrollTop = 0;
  }

  function overview() {
    map.closePopup();
    if (el("filter").value === "focus") map.fitBounds([[36, -109.1], [41, -89]], { padding: [16, 16] });
    else map.fitBounds([[-56, -180], [75, 180]]);
  }

  function render() {
    layers.clearLayers();
    const mode = el("filter").value;
    visible = entries.filter(item => mode === "focus" ? item.focus : mode === "large" ? item.mag >= 2.5 : true);
    // Draw larger events last so they stay visible in dense clusters.
    visible.sort((a, b) => a.mag - b.mag);
    for (const item of visible) layers.addLayer(item.marker);
    el("count").textContent = visible.length.toLocaleString();
    el("notice").textContent = visible.length ? "" : "No matching events this week.";
    sortList();
    overview();
  }

  el("overview").onclick = e => {
    e.preventDefault();
    overview();
    el("map").focus();
  };
  el("filter").onchange = render;
  el("sort").onchange = sortList;
  render();
}

load("latest_events.geojson").then(plot).catch(error => {
  el("notice").textContent = "Map unavailable. Check your connection and reload.";
  console.error(error);
});
