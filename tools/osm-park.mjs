// Regenerates src/zoopark.js, the real Zoopark Düsseldorf at 1:4, from OpenStreetMap.
// Usage: node tools/osm-park.mjs [--in overpass.json]   (without --in it queries the Overpass API)
import { readFileSync, writeFileSync } from 'node:fs';

const SCALE = 4; // real metres per game metre
const PARK = 146883266, POND = 2117872; // OSM way and relation
const CENTRE = { lat: 51.241598, lon: 6.804391 }; // inside the pond, sees its whole shore; becomes (0, 0)
const SPOKES = 96; // pond outline samples
const STEP = 1.6; // path sample distance, game metres
const MAIN_LENGTH = 90; // real metres: a gravel path this long still counts as a main path
const JOIN_LENGTH = 60; // real metres: a shorter path is only kept to close a gap between main paths
const CLEAR = 2.2; // paths are drawn wider than 1:4, so keep their centre line this far from shore and border
const GATE = 3.5; // a dead end this close to the border leads out through a gate

const at = process.argv.indexOf('--in');
const query = `[out:json][timeout:60];(way(${PARK});relation(${POND});way[highway=path](51.2385,6.8018,51.2441,6.8092););out geom;`;
const load = async () => {
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'osm-import/1.0' },
  });
  if (!res.ok) throw new Error(`Overpass answered ${res.status}`);
  return res.json();
};
const { elements } = at > 0 ? JSON.parse(readFileSync(process.argv[at + 1], 'utf8')) : await load();
const find = (type, id) => elements.find(e => e.type === type && e.id === id) ?? (() => { throw new Error(`OSM ${type} ${id} is missing`); })();

// east = +x, south = +z
const kx = 111320 * Math.cos(CENTRE.lat * Math.PI / 180) / SCALE, kz = 111132 / SCALE;
const project = ({ lat, lon }) => [(lon - CENTRE.lon) * kx, (CENTRE.lat - lat) * kz];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nearestOn = (p, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return [a[0] + dx * t, a[1] + dz * t];
};
// Douglas-Peucker
function simplify(pts, tol) {
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = dist(pts[i], nearestOn(pts[i], pts[0], pts.at(-1)));
    if (d > far) { far = d; at = i; }
  }
  return far <= tol ? [pts[0], pts.at(-1)] : [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}
const length = pts => pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);
function resample(pts, step) {
  const n = Math.max(1, Math.round(length(pts) / step)), each = length(pts) / n, out = [pts[0]];
  let left = each;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1], d = dist(a, pts[i]);
    while (d >= left - 1e-9 && out.length < n) {
      a = [a[0] + (pts[i][0] - a[0]) * left / d, a[1] + (pts[i][1] - a[1]) * left / d];
      out.push(a); d = dist(a, pts[i]); left = each;
    }
    left -= d;
  }
  return [...out, pts.at(-1)];
}
const area = poly => poly.reduce((s, a, i) => { const b = poly.at(i - 1); return s + b[0] * a[1] - a[0] * b[1]; }, 0);
const nearest = (poly, p) => poly.map((a, i) => nearestOn(p, a, poly.at(i - 1))).reduce((a, b) => (dist(p, b) < dist(p, a) ? b : a));
function inside(poly, [x, z]) {
  let c = false;
  poly.forEach((a, i) => { const b = poly.at(i - 1); if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; });
  return c;
}

// move p until it is CLEAR metres away from the polygon's edge, on the wanted side
function keepClear(poly, p, wantInside) {
  const q = nearest(poly, p), d = dist(p, q), right = inside(poly, p) === wantInside;
  if (right && d >= CLEAR) return p;
  const k = CLEAR / (d || 1) * (right ? 1 : -1);
  return [q[0] + (p[0] - q[0]) * k, q[1] + (p[1] - q[1]) * k];
}

const border = find('way', PARK).geometry.map(project);
const half = border.length >> 1; // a closed ring has no end points, so simplify its two halves
const outline = [...simplify(border.slice(0, half + 1), 1).slice(0, -1), ...simplify(border.slice(half), 1).slice(0, -1)];
if (area(outline) < 0) outline.reverse(); // same turning direction as the pond's spokes

const { members } = find('relation', POND);
const ring = role => members.find(m => m.role === role).geometry.map(project);
const shore = ring('outer');
const pond = Array.from({ length: SPOKES }, (_, i) => {
  const th = i / SPOKES * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), hits = [];
  shore.slice(1).forEach((b, k) => {
    const a = shore[k], ex = b[0] - a[0], ez = b[1] - a[1], det = ex * s - ez * c;
    const u = (a[1] * c - a[0] * s) / det;
    if (u >= 0 && u < 1) { const r = (a[0] + ex * u) * c + (a[1] + ez * u) * s; if (r > 0) hits.push(r); }
  });
  if (hits.length !== 1) throw new Error(`the pond folds back at spoke ${i}: move CENTRE`);
  return hits[0];
});
const isle = ring('inner').slice(1);
const island = isle.reduce((s, p) => [s[0] + p[0] / isle.length, s[1] + p[1] / isle.length], [0, 0]);

const shoreline = pond.map((r, i) => [r * Math.cos(i / SPOKES * Math.PI * 2), r * Math.sin(i / SPOKES * Math.PI * 2)]);
const clear = p => keepClear(outline, keepClear(shoreline, p, false), true);
const all = elements
  .filter(e => e.type === 'way' && e.tags?.highway === 'path')
  .map(e => ({ ...e, pts: e.geometry.map(project) }))
  .filter(e => e.pts.filter(p => inside(border, p)).length > e.pts.length / 2)
  .sort((a, b) => a.id - b.id);
const isMain = e => e.tags.surface === 'asphalt' || (e.tags.surface !== 'dirt' && length(e.pts) * SCALE >= MAIN_LENGTH);
const uses = new Map(); // how many main paths share a point
for (const key of all.filter(isMain).flatMap(e => e.pts.map(String))) uses.set(key, (uses.get(key) || 0) + 1);
// short pieces and bridges that join a main path's dead end to another main path
const joins = all.filter(e => {
  const ends = [e.pts[0], e.pts.at(-1)].map(p => uses.get(String(p)) || 0);
  return !isMain(e) && (e.tags.bridge || (length(e.pts) * SCALE < JOIN_LENGTH && Math.min(...ends) === 1 && ends[0] + ends[1] > 1));
});
for (const p of joins.flatMap(e => e.pts)) uses.set(String(p), (uses.get(String(p)) || 0) + 1);
const main = [...all.filter(isMain), ...joins];
const paths = main.map(({ pts }) => {
  const line = resample(pts.map(clear), STEP).map(clear);
  const exit = end => { const q = nearest(outline, end); return uses.get(String(end)) === 1 && dist(q, end) < GATE ? [q] : []; };
  return [...exit(pts[0]), ...line, ...exit(pts.at(-1))];
});

const r2 = v => +v.toFixed(2);
const list = pts => `[${pts.map(p => `[${p.map(r2)}]`).join(', ')}]`;
writeFileSync(new URL('../src/zoopark.js', import.meta.url), `// Generated by tools/osm-park.mjs. Do not edit by hand.
// The Zoopark in Düsseldorf at 1:${SCALE}: game metres, east = +x, south = +z, origin inside the pond.
// Map data © OpenStreetMap contributors, available under the Open Database License (ODbL) 1.0:
// https://www.openstreetmap.org/copyright

// park border, closed polygon
export const OUTLINE = ${list(outline)};
// pond shore: distance from the origin at ${SPOKES} evenly spaced angles
export const POND = [${pond.map(r2).join(', ')}];
export const ISLAND = { x: ${r2(island[0])}, z: ${r2(island[1])} };
// main paths; one that ends on the border leaves the park through a gate
export const PATHS = [
${paths.map(p => `  ${list(p)},`).join('\n')}
];
`);
console.log(`outline ${outline.length} points, pond ${r2(Math.min(...pond))}-${r2(Math.max(...pond))} m, ${paths.length} paths, ${Math.round(paths.reduce((s, p) => s + length(p), 0))} m`);
