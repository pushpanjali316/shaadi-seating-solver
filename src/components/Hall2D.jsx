import React, { useMemo } from 'react';

const SIDE_HEX = {
  bride: '#d6336c',
  groom: '#2d6cdf',
  friends: '#2b8a3e',
  late: '#ff922b',
};

export default function Hall2D({
  hall,
  tables,
  guests,
  assignments,
  rules,
  movedIds,
  movedDetails = [],
  spotlightActive = false,
  selectedGuestId,
  selectedTableId,
  zoom = 1,
  onSelectGuest,
  onSelectTable,
  onInspectArea,
}) {
  const pad = 2.2;
  const z = Math.max(0.5, Math.min(4, zoom || 1));
  const vbW = (hall.width + pad * 2) / z;
  const vbH = (hall.depth + pad * 2) / z;
  const vbX = -vbW / 2;
  const vbY = -vbH / 2;

  const { guestSpots, byTable, changedTableIds } = useMemo(() => {
    const map = new Map(tables.map((t) => [t.id, []]));
    for (const g of guests) {
      const tId = assignments[g.id];
      if (tId && map.has(tId)) map.get(tId).push(g);
    }

    const spots = new Map();
    for (const t of tables) {
      const list = map.get(t.id) || [];
      list.forEach((g, idx) => {
        const q = (idx / Math.max(1, t.capacity)) * Math.PI * 2 + Math.PI / 4;
        const r = t.seatRadius || (hall.width > 20 ? 1.35 : 1.3);
        spots.set(g.id, { x: t.x + Math.cos(q) * r, y: t.z + Math.sin(q) * r });
      });
    }

    const changed = new Set();
    movedDetails.forEach((m) => {
      if (m.fromTableId) changed.add(m.fromTableId);
      if (m.toTableId) changed.add(m.toTableId);
    });
    return { guestSpots: spots, byTable: map, changedTableIds: changed };
  }, [tables, guests, assignments, hall.width, movedDetails]);

  const movedSet = useMemo(() => new Set(movedIds || []), [movedIds]);
  const feuds = (rules?.feuds || []).slice(0, guests.length <= 25 ? 20 : 12);

  return (
    <div className="hall2d" role="region" aria-label="2D Wedding Hall Floorplan">
      <svg
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        preserveAspectRatio="xMidYMid meet"
        onDoubleClick={(e) => {
          if (!onInspectArea) return;
          const svg = e.currentTarget;
          const pt = svg.createSVGPoint();
          pt.x = e.clientX;
          pt.y = e.clientY;
          const svgPt = pt.matrixTransform(svg.getScreenCTM().inverse());
          onInspectArea({ x: svgPt.x, z: svgPt.y, table: null });
        }}
      >
        <defs>
          <marker id="moveArrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="#f59f00" />
          </marker>
        </defs>

        <rect
          x={-hall.width / 2}
          y={-hall.depth / 2}
          width={hall.width}
          height={hall.depth}
          fill="#f6ebd8"
          stroke="#1d1233"
          strokeWidth={0.28}
        />

        <rect
          x={hall.width > 20 ? -4.8 : -2.2}
          y={-hall.depth / 2 + (hall.width > 20 ? 1.2 : 0.5)}
          width={hall.width > 20 ? 9.6 : 4.4}
          height={hall.width > 20 ? 3.2 : 1.8}
          fill="#c9962c"
          stroke="#1d1233"
          strokeWidth={0.14}
        />
        <text x={0} y={-hall.depth / 2 + (hall.width > 20 ? 3.1 : 1.65)} textAnchor="middle" fontSize={hall.width > 20 ? 1.05 : 0.65} fontWeight="800" fill="#1d1233">
          MANDAP (GROOM &amp; BRIDE)
        </text>

        <rect
          x={hall.width > 20 ? -1.8 : -0.9}
          y={-hall.depth / 2 + (hall.width > 20 ? 4.6 : 2.4)}
          width={hall.width > 20 ? 3.6 : 1.8}
          height={hall.depth - (hall.width > 20 ? 5.6 : 3.0)}
          fill="#b3163c"
          opacity={0.85}
        />

        {/* All Tables Kept — Empty Reserve Tables Styled Differently (Dashed Bare Slate) */}
        {tables.map((t) => {
          const occ = byTable.get(t.id) || [];
          const active = occ.length > 0;
          const isSelected = selectedTableId === t.id;
          const isHighlighted = spotlightActive && changedTableIds.has(t.id);
          const glbRatio = hall.width >= 18 ? hall.width / 22 / 1.75 : 1;
          const fill = !active
            ? '#ded6eb'
            : t.accessible
            ? '#8fd0c4'
            : t.warm
            ? '#f5b76b'
            : t.nearDraught
            ? '#a5d8ff'
            : '#d5c6ee';
          return (
            <g
              key={t.id}
              style={{ cursor: 'pointer', opacity: spotlightActive && !isHighlighted ? 0.55 : 1 }}
              onClick={() => onSelectTable && onSelectTable(t)}
            >
              <circle
                cx={t.x}
                cy={t.z}
                r={t.builtInGlb ? 2.2 * glbRatio : 1.55}
                fill={fill}
                fillOpacity={active ? 0.52 : 0.35}
                stroke={isHighlighted ? '#f59f00' : isSelected ? '#ff6b3d' : t.nearDraught ? '#1971c2' : '#1d1233'}
                strokeDasharray={!active || t.nearDraught ? '0.28 0.16' : undefined}
                strokeWidth={isHighlighted ? 0.24 : isSelected ? 0.2 : 0.1}
              />
              <circle
                cx={t.x}
                cy={t.z}
                r={t.builtInGlb ? 1.35 * glbRatio : 0.85}
                fill={active ? '#fffdf8' : '#eae4f2'}
                stroke={active ? '#c2255c' : '#7b7191'}
                strokeDasharray={!active ? '0.18 0.12' : undefined}
                strokeWidth={0.14}
              />
              <text
                x={t.x}
                y={t.z + 0.18}
                textAnchor="middle"
                fontSize={0.42}
                fontWeight="800"
                fill={active ? '#1d1233' : '#5e5273'}
              >
                {t.id} ({occ.length}/{t.capacity})
              </text>
            </g>
          );
        })}

        {/* Feud Red Dashed Lines */}
        {feuds.map((f, idx) => {
          const a = Array.isArray(f) ? f[0] : f.a;
          const b = Array.isArray(f) ? f[1] : f.b;
          const pa = guestSpots.get(a);
          const pb = guestSpots.get(b);
          if (!pa || !pb) return null;
          return (
            <line
              key={`${a}-${b}-${idx}`}
              x1={pa.x}
              y1={pa.y}
              x2={pb.x}
              y2={pb.y}
              stroke="#e03131"
              strokeWidth={0.12}
              strokeDasharray="0.28 0.18"
            />
          );
        })}

        {/* Guests */}
        {guests.map((g) => {
          const pos = guestSpots.get(g.id);
          if (!pos) return null;
          const isMoved = movedSet.has(g.id);
          const isSel = selectedGuestId === g.id;
          return (
            <g
              key={g.id}
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                e.stopPropagation();
                if (onSelectGuest) onSelectGuest(g, assignments[g.id]);
              }}
            >
              <circle
                cx={pos.x}
                cy={pos.y}
                r={isSel ? 0.36 : 0.26}
                fill={SIDE_HEX[g.side] || SIDE_HEX.friends}
                stroke={isMoved ? '#ffc83d' : g.wheelchair ? '#0c8599' : '#1d1233'}
                strokeWidth={isMoved || isSel ? 0.14 : 0.08}
              />
              {guests.length <= 20 && (
                <text x={pos.x} y={pos.y - 0.35} textAnchor="middle" fontSize={0.38} fontWeight="700" fill="#1d1233">
                  {g.name}
                </text>
              )}
            </g>
          );
        })}

        {/* 5.5s Spotlight Move Arrows */}
        {spotlightActive &&
          movedDetails.slice(0, 12).map((mv, idx) => {
            const tFrom = tables.find((t) => t.id === mv.fromTableId);
            const tTo = tables.find((t) => t.id === mv.toTableId);
            if (!tFrom || !tTo) return null;
            return (
              <line
                key={`mv-${idx}`}
                x1={tFrom.x}
                y1={tFrom.z}
                x2={tTo.x}
                y2={tTo.z}
                stroke="#f59f00"
                strokeWidth={0.22}
                strokeDasharray="0.4 0.2"
                markerEnd="url(#moveArrow)"
              />
            );
          })}
      </svg>
    </div>
  );
}
