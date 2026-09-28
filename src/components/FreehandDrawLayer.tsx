import { useMemo, useRef, useState } from "react";
import type { PaneId } from "../types/pdf";
import {
  type DrawPoint,
  type DrawStroke,
  usePdfDrawingStore,
} from "../store/pdfDrawingStore";

type FreehandDrawLayerProps = {
  pane: PaneId;
  pageNumber: number;
  width: number;
  height: number;
};

function createStrokeId() {
  return `stroke-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function pointsToPath(points: DrawPoint[], width: number, height: number) {
  if (points.length === 0) {
    return "";
  }

  return points
    .map((point, index) => {
      const x = point.x * width;
      const y = point.y * height;

      return `${index === 0 ? "M" : "L"} ${x} ${y}`;
    })
    .join(" ");
}

function arePointsClose(a: DrawPoint, b: DrawPoint) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;

  return Math.sqrt(dx * dx + dy * dy) < 0.001;
}

export function FreehandDrawLayer({
  pane,
  pageNumber,
  width,
  height,
}: FreehandDrawLayerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activePointerIdRef = useRef<number | null>(null);
  const drawingFinishedRef = useRef(false);
  const draftPointsRef = useRef<DrawPoint[]>([]);

  const drawingMode = usePdfDrawingStore((state) => state.drawingMode);
  const tool = usePdfDrawingStore((state) => state.tool);
  const penColor = usePdfDrawingStore((state) => state.penColor);
  const penWidth = usePdfDrawingStore((state) => state.penWidth);
  const eraserWidth = usePdfDrawingStore((state) => state.eraserWidth);
  const strokes = usePdfDrawingStore((state) => state.strokes);
  const addStroke = usePdfDrawingStore((state) => state.addStroke);
  const eraseAt = usePdfDrawingStore((state) => state.eraseAt);

  const [isDrawing, setIsDrawing] = useState(false);
  const [draftPoints, setDraftPoints] = useState<DrawPoint[]>([]);
  const [eraserCursor, setEraserCursor] = useState<DrawPoint | null>(null);

  const pageStrokes = useMemo(() => {
    return strokes.filter(
      (stroke) => stroke.pane === pane && stroke.page === pageNumber
    );
  }, [strokes, pane, pageNumber]);

  const getPointFromEvent = (
    event: React.PointerEvent<SVGSVGElement>
  ): DrawPoint | null => {
    const svg = svgRef.current;

    if (!svg) {
      return null;
    }

    const rect = svg.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }

    const x = Math.min(Math.max(0, event.clientX - rect.left), rect.width);
    const y = Math.min(Math.max(0, event.clientY - rect.top), rect.height);

    return {
      x: x / rect.width,
      y: y / rect.height,
    };
  };

  const updateDraftPoints = (nextPoints: DrawPoint[]) => {
    draftPointsRef.current = nextPoints;
    setDraftPoints(nextPoints);
  };

  /*
   * The eraser radius is defined in on-screen pixels (eraserWidth is its
   * diameter) but stroke points are stored as fractions of the page. Dividing
   * the pixel radius by width/height separately - rather than by a single
   * shared scale - is what makes the resulting hit test an exact circle
   * regardless of the page's aspect ratio (see isPointErased in the store).
   */
  const eraseAtPoint = (point: DrawPoint) => {
    if (width <= 0 || height <= 0) return;

    eraseAt(pane, pageNumber, point, eraserWidth / 2 / width, eraserWidth / 2 / height);
  };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingMode) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const point = getPointFromEvent(event);

    if (!point) {
      return;
    }

    activePointerIdRef.current = event.pointerId;
    drawingFinishedRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);

    if (tool === "eraser") {
      setIsDrawing(true);
      setEraserCursor(point);
      eraseAtPoint(point);
      return;
    }

    setIsDrawing(true);
    updateDraftPoints([point]);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingMode || !isDrawing) {
      return;
    }

    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const point = getPointFromEvent(event);

    if (!point) {
      return;
    }

    if (tool === "eraser") {
      setEraserCursor(point);
      eraseAtPoint(point);
      return;
    }

    const currentPoints = draftPointsRef.current;
    const lastPoint = currentPoints[currentPoints.length - 1];

    if (lastPoint && arePointsClose(lastPoint, point)) {
      return;
    }

    updateDraftPoints([...currentPoints, point]);
  };

  const finishDrawing = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!drawingMode || !isDrawing) {
      return;
    }

    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }

    if (drawingFinishedRef.current) {
      return;
    }

    drawingFinishedRef.current = true;

    event.preventDefault();
    event.stopPropagation();

    const currentPoints = draftPointsRef.current;

    setIsDrawing(false);
    activePointerIdRef.current = null;
    setEraserCursor(null);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (tool === "eraser") {
      updateDraftPoints([]);
      return;
    }

    if (currentPoints.length >= 2) {
      const stroke: DrawStroke = {
        id: createStrokeId(),
        pane,
        page: pageNumber,
        color: penColor,
        width: penWidth,
        points: currentPoints,
      };

      addStroke(stroke);
    }

    updateDraftPoints([]);
  };

  const className = [
    "freehand-draw-layer",
    drawingMode && "active",
    drawingMode && tool === "eraser" && "is-eraser",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <svg
      ref={svgRef}
      className={className}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrawing}
      onPointerCancel={finishDrawing}
      onLostPointerCapture={(event) => {
        if (isDrawing) {
          finishDrawing(event);
        }
      }}
    >
      {pageStrokes.map((stroke) => (
        <path
          key={stroke.id}
          d={pointsToPath(stroke.points, width, height)}
          fill="none"
          stroke={stroke.color}
          strokeWidth={stroke.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {draftPoints.length > 0 && (
        <path
          d={pointsToPath(draftPoints, width, height)}
          fill="none"
          stroke={penColor}
          strokeWidth={penWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {tool === "eraser" && eraserCursor && (
        <circle
          className="freehand-eraser-cursor"
          cx={eraserCursor.x * width}
          cy={eraserCursor.y * height}
          r={eraserWidth / 2}
        />
      )}
    </svg>
  );
}