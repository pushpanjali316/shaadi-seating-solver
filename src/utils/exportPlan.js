/**
 * Client-side Export & Print utilities:
 * - High-res Floorplan PNG
 * - Guest Assignment & Meal Count Sheet CSV
 * - Printable "Find Your Seat" Poster & Table Cards (Save as PDF)
 */

const SIDE_COLORS = {
  bride: '#d6336c',
  groom: '#2d6cdf',
  friends: '#2b8a3e',
  late: '#ff922b',
};

export function downloadFloorplanPNG({ hall, tables, guests, assignments, rules }) {
  const size = 2000;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Cream floor background
  ctx.fillStyle = '#f6ebd8';
  ctx.fillRect(0, 0, size, size);

  const scale = (size - 220) / Math.max(hall.width, hall.depth);
  const cx = size / 2;
  const cy = size / 2;
  const tx = (x) => cx + x * scale;
  const ty = (z) => cy + z * scale;

  // Title header
  ctx.fillStyle = '#1d1233';
  ctx.font = 'bold 46px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Shaadi Seating — Winter Wedding Floorplan', cx, 66);

  // Hall border
  const hw = (hall.width / 2) * scale;
  const hd = (hall.depth / 2) * scale;
  ctx.strokeStyle = '#1d1233';
  ctx.lineWidth = 8;
  ctx.strokeRect(cx - hw, cy - hd, hw * 2, hd * 2);

  // Mandap Stage
  ctx.fillStyle = '#d49d35';
  ctx.fillRect(cx - 2.3 * scale, ty(-hall.depth / 2 + 0.7), 4.6 * scale, 2.2 * scale);
  ctx.fillStyle = '#1d1233';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText('MANDAP (GROOM & BRIDE)', cx, ty(-hall.depth / 2 + 2.0));

  // Crimson Aisle
  ctx.fillStyle = 'rgba(163, 18, 63, 0.85)';
  ctx.fillRect(cx - 0.85 * scale, ty(-hall.depth / 2 + 3.0), 1.7 * scale, (hall.depth - 3.6) * scale);

  // Group guests per table
  const byTable = new Map(tables.map((t) => [t.id, []]));
  guests.forEach((g) => {
    const tId = assignments[g.id];
    if (tId && byTable.has(tId)) byTable.get(tId).push(g);
  });

  const guestSpots = new Map();

  // Tables
  tables.forEach((t) => {
    const occ = byTable.get(t.id) || [];
    const active = occ.length > 0;
    const x = tx(t.x);
    const y = ty(t.z);

    ctx.beginPath();
    ctx.arc(x, y, 1.65 * scale, 0, Math.PI * 2);
    ctx.fillStyle = !active
      ? 'rgba(140,130,165,0.2)'
      : t.accessible
      ? 'rgba(79,179,165,0.45)'
      : t.warm
      ? 'rgba(245,183,107,0.5)'
      : t.nearDraught
      ? 'rgba(116,192,252,0.45)'
      : 'rgba(213,198,238,0.45)';
    ctx.fill();
    if (!active) ctx.setLineDash([10, 8]);
    ctx.lineWidth = active ? 4 : 3;
    ctx.strokeStyle = active ? '#1d1233' : '#7b7191';
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(x, y, 0.92 * scale, 0, Math.PI * 2);
    ctx.fillStyle = active ? '#fffdf8' : '#e6e0ef';
    ctx.fill();
    ctx.strokeStyle = active ? '#a3123f' : '#7b7191';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = active ? '#1d1233' : '#5e5273';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(`${t.id} (${occ.length}/${t.capacity})`, x, y + 7);

    if (!active) return;

    occ.forEach((g, idx) => {
      const q = (idx / Math.max(1, t.capacity)) * Math.PI * 2 + Math.PI / 4;
      const gx = x + Math.cos(q) * 1.38 * scale;
      const gy = y + Math.sin(q) * 1.38 * scale;
      guestSpots.set(g.id, [gx, gy]);

      ctx.beginPath();
      ctx.arc(gx, gy, 0.24 * scale, 0, Math.PI * 2);
      ctx.fillStyle = SIDE_COLORS[g.side] || SIDE_COLORS.friends;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = g.wheelchair ? '#0ca678' : '#1d1233';
      ctx.stroke();
    });
  });

  // Feuds (supports [a, b] or { a, b, level })
  ctx.setLineDash([14, 10]);
  ctx.strokeStyle = '#e03131';
  ctx.lineWidth = 4;
  (rules?.feuds || []).slice(0, 15).forEach((f) => {
    const a = Array.isArray(f) ? f[0] : f.a;
    const b = Array.isArray(f) ? f[1] : f.b;
    const pa = guestSpots.get(a);
    const pb = guestSpots.get(b);
    if (!pa || !pb) return;
    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  const url = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = url;
  link.download = 'shaadi-seating-floorplan.png';
  link.click();
}

export function downloadGuestMealCSV({ tables, guests, assignments }) {
  const tableMap = new Map(tables.map((t) => [t.id, t]));
  const rows = [['Table ID', 'Table Label', 'Zone', 'Guest Name', 'Side', 'Meal / Care Tag', 'Wheelchair']];

  const sortedGuests = [...guests].sort((a, b) =>
    (assignments[a.id] || 'ZZZ').localeCompare(assignments[b.id] || 'ZZZ')
  );

  const mealSummary = new Map();

  sortedGuests.forEach((g) => {
    const tId = assignments[g.id] || 'UNSEATED';
    const t = tableMap.get(tId);
    const zone = !t ? 'N/A' : t.accessible ? 'Wheelchair Ramp' : t.warm ? 'Warm Heater' : t.nearDraught ? 'Near Draught' : 'Standard';
    const meal = g.elder ? 'Elder Soft / Warm Meal' : 'Standard Vegetarian Banquet';
    rows.push([
      tId,
      t?.label || 'Unseated',
      zone,
      g.name,
      g.side,
      meal,
      g.wheelchair ? 'Yes' : 'No',
    ]);

    if (!mealSummary.has(tId)) mealSummary.set(tId, { label: t?.label || tId, standard: 0, elderSoft: 0, wheelchair: 0 });
    const entry = mealSummary.get(tId);
    if (g.elder) entry.elderSoft++;
    else entry.standard++;
    if (g.wheelchair) entry.wheelchair++;
  });

  rows.push([]);
  rows.push(['--- MEAL & ACCESSIBILITY COUNT SHEET ---']);
  rows.push(['Table ID', 'Table Label', 'Standard Meals', 'Elder Soft Meals', 'Wheelchair Seats']);
  for (const [tId, s] of mealSummary.entries()) {
    rows.push([tId, s.label, s.standard, s.elderSoft, s.wheelchair]);
  }

  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'shaadi-guests-and-meals.csv';
  link.click();
}

export function openFindYourSeatPoster({ tables, guests, assignments }) {
  const byTable = new Map(tables.map((t) => [t.id, []]));
  guests.forEach((g) => {
    const tId = assignments[g.id];
    if (tId && byTable.has(tId)) byTable.get(tId).push(g);
  });

  const activeTables = tables.filter((t) => (byTable.get(t.id)?.length || 0) > 0);
  // Public poster deliberately omits dietary/care/wheelchair tags for guest privacy
  const cardsHtml = activeTables
    .map((t) => {
      const list = byTable.get(t.id) || [];
      return `<div class="card">
        <h3>${t.label.replace(/\s*\([^)]*\)/g, '')} (${list.length}/${t.capacity})</h3>
        <ul>${list.map((g) => `<li>${g.name}</li>`).join('')}</ul>
      </div>`;
    })
    .join('');

  const alphaList = [...guests]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((g) => {
      const t = tables.find((tb) => tb.id === assignments[g.id]);
      const publicLabel = t ? t.label.replace(/\s*\([^)]*\)/g, '') : 'Unseated';
      return `<div><b>${g.name}</b> → ${publicLabel}</div>`;
    })
    .join('');

  const win = window.open('', '_blank', 'width=980,height=780');
  if (!win) return;
  win.document.write(`<!doctype html><html><head><title>Find Your Seat — Shaadi Seating</title>
    <style>
      body{font-family:system-ui,sans-serif;padding:24px;color:#1d1233;background:#fffdf8}
      h1{margin:0 0 4px} .sub{color:#555;margin-bottom:18px}
      .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;margin-bottom:28px}
      .card{border:2px solid #1d1233;padding:10px;border-radius:8px;break-inside:avoid}
      .card h3{margin:0 0 2px;font-size:14px} .zone{font-size:11px;color:#a3123f;font-weight:700;margin-bottom:6px}
      ul{margin:0;padding-left:16px;font-size:12px}
      .alpha{columns:3;font-size:12px;gap:16px;border-top:2px solid #1d1233;padding-top:14px}
      @media print{button{display:none}}
    </style></head><body>
    <button onclick="window.print()" style="padding:8px 14px;font-weight:700;margin-bottom:14px">Print / Save as PDF</button>
    <h1>Find Your Seat — Winter Wedding Reception</h1>
    <div class="sub">Active Tables: ${activeTables.length} · Seated Guests: ${guests.length} · Groom &amp; Bride at Mandap Stage</div>
    <div class="grid">${cardsHtml}</div>
    <h2>Alphabetical Guest Directory</h2>
    <div class="alpha">${alphaList}</div>
    </body></html>`);
  win.document.close();
}
