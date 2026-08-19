export type GeometryRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type GeometryPoint = {
  x: number;
  y: number;
};

/*
 * Rotating a page 90 degrees clockwise maps its old top-left/top-right/
 * bottom-right/bottom-left corners to the new top-right/bottom-right/
 * bottom-left/top-left corners respectively. For a point (x, y) in the old
 * (width x height) space, the equivalent point in the new (height x width)
 * space is (containerHeight - y, x). Deriving the bounding box of a rect's
 * four corners under that mapping gives the formulas below.
 */
export function rotatePointClockwise(
  point: GeometryPoint,
  containerHeight: number
): GeometryPoint {
  return {
    x: containerHeight - point.y,
    y: point.x,
  };
}

export function rotateRectClockwise(
  rect: GeometryRect,
  containerHeight: number
): GeometryRect {
  return {
    x: containerHeight - (rect.y + rect.height),
    y: rect.x,
    width: rect.height,
    height: rect.width,
  };
}
