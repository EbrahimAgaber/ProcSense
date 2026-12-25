import React, { useMemo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  useEdges,
  useNodes,
  type EdgeProps,
} from '@xyflow/react';
import type { PIDEdge } from '../../types';
import {
  buildOrthogonalPolyline,
  extractVerticalSegments,
  polylineToSvgPathWithJumps,
  type PortSide,
} from '../../utils/pidRouting';

function positionToSide(pos: Position | undefined): PortSide {
  switch (pos) {
    case Position.Left:
      return 'left';
    case Position.Right:
      return 'right';
    case Position.Top:
      return 'top';
    case Position.Bottom:
      return 'bottom';
    default:
      return 'right';
  }
}

export const OrthogonalJumpEdge: React.FC<EdgeProps<PIDEdge>> = React.memo(
  ({
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    style,
    markerEnd,
    label,
  }) => {
    const allEdges = useEdges();
    const allNodes = useNodes();

    const { path, labelX, labelY } = useMemo(() => {
      const myPoly = buildOrthogonalPolyline(
        sourceX,
        sourceY,
        targetX,
        targetY,
        positionToSide(sourcePosition),
        positionToSide(targetPosition)
      );

      // Approximate other edges' polylines from node centers so horizontal pipes jump over vertical pipes
      const nodeCenterMap = new Map<string, { x: number; y: number }>();
      for (const n of allNodes) {
        const w = n.measured?.width ?? 90;
        const h = n.measured?.height ?? 70;
        nodeCenterMap.set(n.id, { x: n.position.x + w / 2, y: n.position.y + h / 2 });
      }

      const otherPolys = [];
      for (const e of allEdges) {
        if (e.id === id || e.hidden) continue;
        const s = nodeCenterMap.get(e.source);
        const t = nodeCenterMap.get(e.target);
        if (!s || !t) continue;
        otherPolys.push(buildOrthogonalPolyline(s.x, s.y, t.x, t.y, 'right', 'left', 16));
      }

      const verticalSegs = extractVerticalSegments(otherPolys);
      return polylineToSvgPathWithJumps(myPoly, verticalSegs, 6);
    }, [id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, allEdges, allNodes]);

    return (
      <>
        <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
        {label && (
          <EdgeLabelRenderer>
            <div
              style={{
                position: 'absolute',
                transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
                pointerEvents: 'none',
              }}
              className="rounded border border-slate-200/90 bg-white/95 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-slate-800 shadow-2xs"
            >
              {label}
            </div>
          </EdgeLabelRenderer>
        )}
      </>
    );
  }
);

export const PID_EDGE_TYPES = {
  orthogonalJump: OrthogonalJumpEdge,
};
