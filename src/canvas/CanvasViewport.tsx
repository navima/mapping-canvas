import { useEffect, useState } from "react";
import { Layer, Line, Stage } from "react-konva";

const gridSpacing = 48;

export default function CanvasViewport() {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const container = document.querySelector<HTMLElement>("[data-canvas-host]");
    if (!container) return;

    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const verticalLines = Array.from({ length: Math.ceil(size.width / gridSpacing) + 2 }, (_, index) => {
    const x = index * gridSpacing;
    return <Line key={`v-${index}`} points={[x, 0, x, size.height]} stroke="#e7ebe5" strokeWidth={1} />;
  });
  const horizontalLines = Array.from({ length: Math.ceil(size.height / gridSpacing) + 2 }, (_, index) => {
    const y = index * gridSpacing;
    return <Line key={`h-${index}`} points={[0, y, size.width, y]} stroke="#e7ebe5" strokeWidth={1} />;
  });

  return (
    <div className="canvas-host" data-canvas-host aria-label="Map canvas">
      {size.width > 0 && size.height > 0 && (
        <Stage width={size.width} height={size.height} listening={false}>
          <Layer>{verticalLines}{horizontalLines}</Layer>
        </Stage>
      )}
      <div className="canvas-welcome" aria-hidden="true">
        <span className="welcome-mark">+</span>
        <span>Your map starts here</span>
      </div>
      <span className="canvas-coordinate">0, 0</span>
    </div>
  );
}