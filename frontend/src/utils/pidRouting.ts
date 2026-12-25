/**
 * Pure-geometry orthogonal pipe routing with automatic ISA/AutoCAD semicircular
 * line-jumps (arcs) whenever horizontal pipe segments cross vertical pipe segments.
 */

export interface Point2D {
  x: number;
  y: number;
}

export type PortSide = 'left' | 'right' | 'top' | 'bottom';

export function buildOrthogonalPolyline(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  sourceSide: PortSide = 'right',
  targetSide: PortSide = 'left',
  stub = 22
): Point2D[] {
  const sOut: Point2D = {
    x: sx + (sourceSide === 'right' ? stub : sourceSide === 'left' ? -stub : 0),
    y: sy + (sourceSide === 'bottom' ? stub : sourceSide === 'top' ? -stub : 0),
  };
  const tIn: Point2D = {
    x: tx + (targetSide === 'right' ? stub : targetSide === 'left' ? -stub : 0),
    y: ty + (targetSide === 'bottom' ? stub : targetSide === 'top' ? -stub : 0),
  };

  const pts: Point2D[] = [{ x: sx, y: sy }, sOut];

  const srcHoriz = sourceSide === 'left' || sourceSide === 'right';
  const tgtHoriz = targetSide === 'left' || targetSide === 'right';

  if (srcHoriz && tgtHoriz) {
    const forward =
      (sourceSide === 'right' && targetSide === 'left' && tIn.x >= sOut.x) ||
      (sourceSide === 'left' && targetSide === 'right' && tIn.x <= sOut.x);
    if (forward) {
      const midX = (sOut.x + tIn.x) / 2;
      pts.push({ x: midX, y: sOut.y }, { x: midX, y: tIn.y });
    } else {
      const midY = (sOut.y + tIn.y) / 2;
      const detourY = Math.abs(sOut.y - tIn.y) < 36 ? Math.min(sOut.y, tIn.y) - 42 : midY;
      pts.push({ x: sOut.x, y: detourY }, { x: tIn.x, y: detourY });
    }
  } else if (!srcHoriz && !tgtHoriz) {
    const midY = (sOut.y + tIn.y) / 2;
    pts.push({ x: sOut.x, y: midY }, { x: tIn.x, y: midY });
  } else if (srcHoriz && !tgtHoriz) {
    pts.push({ x: tIn.x, y: sOut.y });
  } else {
    pts.push({ x: sOut.x, y: tIn.y });
  }

  pts.push(tIn, { x: tx, y: ty });

  // Deduplicate consecutive coincident points
  const dedup: Point2D[] = [];
  for (const p of pts) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5) {
      dedup.push(p);
    }
  }

  // Merge redundant collinear intermediate vertices (same x or same y)
  const clean: Point2D[] = [];
  for (const p of dedup) {
    while (clean.length >= 2) {
      const a = clean[clean.length - 2];
      const b = clean[clean.length - 1];
      const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5;
      const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5;
      if (sameX || sameY) {
        clean.pop();
      } else {
        break;
      }
    }
    clean.push(p);
  }
  return clean;
}

export interface VerticalSegment {
  x: number;
  yMin: number;
  yMax: number;
}

export function extractVerticalSegments(polylines: Point2D[][]): VerticalSegment[] {
  const segs: VerticalSegment[] = [];
  for (const poly of polylines) {
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i];
      const b = poly[i + 1];
      if (Math.abs(a.x - b.x) < 1.0 && Math.abs(a.y - b.y) > 4) {
        segs.push({
          x: (a.x + b.x) / 2,
          yMin: Math.min(a.y, b.y),
          yMax: Math.max(a.y, b.y),
        });
      }
    }
  }
  return segs;
}

/**
 * Converts an orthogonal polyline into an SVG path string, inserting semicircular
 * jump arcs (radius `jumpRadius`) wherever horizontal segments cross vertical
 * segments of other pipes.
 */
export function polylineToSvgPathWithJumps(
  points: Point2D[],
  otherVerticalSegments: VerticalSegment[],
  jumpRadius = 6
): { path: string; labelX: number; labelY: number; jumpCount: number } {
  if (points.length === 0) {
    return { path: '', labelX: 0, labelY: 0, jumpCount: 0 };
  }
  if (points.length === 1) {
    return { path: `M ${points[0].x} ${points[0].y}`, labelX: points[0].x, labelY: points[0].y, jumpCount: 0 };
  }

  const cmds: string[] = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`];
  let jumpCount = 0;
  const r = Math.max(3, Math.min(12, jumpRadius));
  const margin = r + 3;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const isHorizontal = Math.abs(a.y - b.y) < 1.0 && Math.abs(a.x - b.x) > margin * 2;

    if (!isHorizontal || otherVerticalSegments.length === 0) {
      cmds.push(`L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
      continue;
    }

    const y = a.y;
    const xMin = Math.min(a.x, b.x);
    const xMax = Math.max(a.x, b.x);
    const goingRight = b.x > a.x;

    // Find all interior vertical crossings
    const crossings: number[] = [];
    for (const v of otherVerticalSegments) {
      if (v.x > xMin + margin && v.x < xMax - margin && y > v.yMin + 3 && y < v.yMax - 3) {
        crossings.push(v.x);
      }
    }

    if (crossings.length === 0) {
      cmds.push(`L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
      continue;
    }

    crossings.sort((u, v) => (goingRight ? u - v : v - u));

    // Merge crossings closer than 2*r + 2 to prevent overlapping arcs
    const filtered: number[] = [];
    for (const cx of crossings) {
      if (filtered.length === 0 || Math.abs(cx - filtered[filtered.length - 1]) >= 2 * r + 2) {
        filtered.push(cx);
      }
    }

    for (const cx of filtered) {
      const startX = goingRight ? cx - r : cx + r;
      const endX = goingRight ? cx + r : cx - r;
      // Semicircular arc arching upward (above the line)
      const sweep = goingRight ? 1 : 0;
      cmds.push(`L ${startX.toFixed(1)} ${y.toFixed(1)}`);
      cmds.push(`A ${r} ${r} 0 0 ${sweep} ${endX.toFixed(1)} ${y.toFixed(1)}`);
      jumpCount++;
    }
    cmds.push(`L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
  }

  // Label position at midpoint of the longest segment
  let bestLen = -1;
  let labelX = (points[0].x + points[points.length - 1].x) / 2;
  let labelY = (points[0].y + points[points.length - 1].y) / 2;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > bestLen) {
      bestLen = len;
      labelX = (a.x + b.x) / 2;
      labelY = (a.y + b.y) / 2;
    }
  }

  return { path: cmds.join(' '), labelX, labelY, jumpCount };
}
