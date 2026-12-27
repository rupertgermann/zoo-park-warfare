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
const HEDGE = 3.6; // the border hedge is this thick; buildings start behind it
const RUN_ON = 30; // a street that leaves the map goes straight on this far, out of sight
const VERGE = 5.4; // hedge and sidewalk between the border and the nearest road

// The streets along the border. ways: OSM ways from one end to the other; w: drawn width in game metres;
// from, to: the street it starts and ends at, otherwise it runs on.
const STREETS = {
  'Brehmstraße': { w: 13, ways: [163595047, 40699015, 306578588, 40698979] }, // the northbound tram track in its middle
  'Grunerstraße': { w: 7, ways: [26389815, 269858781, 5888436, 38698661, 200946319, 1304717380, 419979864] },
  'Graf-Recke-Straße': { w: 7, ways: [145337115, 145338809, 1256900090, 23404215, 33524908], from: 'Brehmstraße' },
  'Mathildenstraße': { w: 7, ways: [42218999, 1256900091], from: 'Grunerstraße', to: 'Graf-Recke-Straße' },
  'Faunastraße': { w: 7, ways: [146789852, 369241293, 369241294, 42218997, 41971710], from: 'Mathildenstraße', to: 'Graf-Recke-Straße' },
};
const STADIUM = [146786343], ANNEX = [146786351, 146786452]; // Eisstadion an der Brehmstraße and its smaller halls

const at = process.argv.indexOf('--in');
const query = `[out:json][timeout:60];(way(${PARK});relation(${POND});way[highway=path](51.2385,6.8018,51.2441,6.8092);way(id:${[...Object.values(STREETS).flatMap(s => s.ways), ...STADIUM, ...ANNEX]}););out geom;`;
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

// move p until it is room metres away from the polygon's edge, on the wanted side
function keepClear(poly, p, wantInside, room = CLEAR) {
  const q = nearest(poly, p), d = dist(p, q), right = inside(poly, p) === wantInside;
  if (right && d >= room) return p;
  const k = room / (d || 1) * (right ? 1 : -1);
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

const wayPts = id => find('way', id).geometry.map(project);
const touch = (a, b) => dist(a, b) < 0.01;
const chain = ids => ids.map(wayPts).reduce((line, next) => {
  if (!touch(line.at(-1), next[0]) && !touch(line.at(-1), next.at(-1))) line.reverse(); // only ever the first way
  if (touch(line.at(-1), next.at(-1))) next.reverse();
  if (!touch(line.at(-1), next[0])) throw new Error('street ways do not connect');
  return [...line, ...next.slice(1)];
});
const unit = (a, b) => [(b[0] - a[0]) / dist(a, b), (b[1] - a[1]) / dist(a, b)];
// parallel line, d metres to the left of the walking direction (north when walking east)
const parallel = (pts, d) => pts.map((p, i) => {
  const [ax, az] = unit(pts[Math.max(0, i - 1)], pts[Math.max(1, i)]), [bx, bz] = unit(pts[Math.min(i, pts.length - 2)], pts[Math.min(i + 1, pts.length - 1)]);
  const k = d / (1 + ax * bx + az * bz);
  return [p[0] + (az + bz) * k, p[1] - (ax + bx) * k];
});
// the street, cut or extended so that it ends on the other one
function endOn(line, other) {
  const a = line.at(-2), [ux, uz] = unit(a, line.at(-1)), long = [...line.slice(0, -1), [a[0] + ux * 200, a[1] + uz * 200]];
  for (let i = 1; i < long.length; i++) {
    const [p, q] = [long[i - 1], long[i]], ex = q[0] - p[0], ez = q[1] - p[1];
    for (let k = 1; k < other.length; k++) {
      const [c, d] = [other[k - 1], other[k]], fx = d[0] - c[0], fz = d[1] - c[1], det = ex * fz - ez * fx;
      const t = ((c[0] - p[0]) * fz - (c[1] - p[1]) * fx) / det, u = ((c[0] - p[0]) * ez - (c[1] - p[1]) * ex) / det;
      if (t > 0 && t <= 1 && u >= 0 && u <= 1) return [...long.slice(0, i), [p[0] + ex * t, p[1] + ez * t]];
    }
  }
  throw new Error('streets do not meet');
}
// drawn wider than 1:4, so every street moves away from the park until its edge clears the verge
const lines = {};
for (const [name, { w, ways, from, to }] of Object.entries(STREETS)) {
  const real = simplify(chain(ways), 1.2);
  const gaps = resample(real, 1).map((p, i, all) => {
    const q = nearest(outline, p), [tx, tz] = unit(all[Math.max(0, i - 1)], all[Math.max(1, i)]);
    return { d: dist(p, q), side: Math.sign((p[0] - q[0]) * tz - (p[1] - q[1]) * tx) };
  });
  const closest = gaps.reduce((a, b) => (b.d < a.d ? b : a));
  const room = VERGE + w / 2;
  let line = simplify(resample(parallel(real, closest.side * (room - closest.d)), 1).map(p => keepClear(outline, p, false, room)), 0.3);
  const finish = other => {
    const [ux, uz] = unit(line.at(-2), line.at(-1)), [x, z] = line.at(-1);
    line = (other ? endOn(line, lines[other]) : [...line, [x + ux * RUN_ON, z + uz * RUN_ON]]).reverse();
  };
  finish(to); finish(from); // turns the line around twice
  const gap = Math.min(...resample(line, 1).map(p => dist(p, nearest(outline, p))));
  if (gap < room - 0.5) throw new Error(`${name} runs into the park: ${gap}`);
  lines[name] = line;
}

// Rectangle around the buildings, its sides pulled in where the border hedge needs the room. w runs west to east.
function hall(ids) {
  const pts = ids.flatMap(wayPts), first = wayPts(ids[0]);
  let [ux, uz] = first.slice(1).map((b, i) => ({ u: unit(first[i], b), l: dist(first[i], b) })).reduce((a, b) => (b.l > a.l ? b : a)).u;
  if (Math.abs(ux) < Math.abs(uz)) [ux, uz] = [-uz, ux];
  if (ux < 0) [ux, uz] = [-ux, -uz];
  const at = (a, b) => [a * ux - b * uz, a * uz + b * ux];
  const A = pts.map(p => p[0] * ux + p[1] * uz), B = pts.map(p => p[1] * ux - p[0] * uz);
  const box = { a0: Math.min(...A), a1: Math.max(...A), b0: Math.min(...B), b1: Math.max(...B) };
  const mid = (lo, hi) => [0.1, 0.3, 0.5, 0.7, 0.9].map(k => lo + (hi - lo) * k);
  const sides = { a0: b => at(box.a0, b), a1: b => at(box.a1, b), b0: a => at(a, box.b0), b1: a => at(a, box.b1) };
  for (;;) { // always pull in the side that is in the way the most
    const [key, hits] = Object.entries(sides).map(([key, point]) => [key, (key[0] === 'a' ? mid(box.b0, box.b1) : mid(box.a0, box.a1))
      .map(point).filter(p => inside(outline, p) || dist(p, nearest(outline, p)) < HEDGE).length]).reduce((a, b) => (b[1] > a[1] ? b : a));
    if (!hits) break;
    box[key] += key[1] === '0' ? 0.1 : -0.1;
  }
  box.a0 = Math.min(box.a0, box.a1 - (Math.max(...A) - Math.min(...A))); // the street moved west, so the hall can keep its width
  const [x, z] = at((box.a0 + box.a1) / 2, (box.b0 + box.b1) / 2);
  return `{ x: ${r2(x)}, z: ${r2(z)}, w: ${r2(box.a1 - box.a0)}, d: ${r2(box.b1 - box.b0)}, ry: ${r2(Math.atan2(-uz, ux))} }`;
}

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
// centre lines of the streets along the border; w = width. Moved outward to leave room for hedge and sidewalk.
export const STREETS = [
${Object.entries(lines).map(([name, pts]) => `  { name: '${name}', w: ${STREETS[name].w}, pts: ${list(pts)} },`).join('\n')}
];
// Eisstadion an der Brehmstraße and its smaller halls: centre, size and rotation
export const STADIUM = ${hall(STADIUM)};
export const ANNEX = ${hall(ANNEX)};
`);
console.log(`outline ${outline.length} points, pond ${r2(Math.min(...pond))}-${r2(Math.max(...pond))} m, ${paths.length} paths, ${Math.round(paths.reduce((s, p) => s + length(p), 0))} m`);
