import { useEffect, useState } from "react";
import { Group, Image as KonvaImage, Rect } from "react-konva";
import type { ImageObject, Point } from "../editor/model/document";
import { AssetStore } from "../assets/assetStore";

type CanvasImageRendererProps = {
  object: ImageObject;
  assetStore: AssetStore;
  position: Point;
  selected: boolean;
  scale: number;
};

export default function CanvasImageRenderer({ object, assetStore, position, selected, scale }: CanvasImageRendererProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const blob = assetStore.get(object.assetId);

  useEffect(() => {
    if (!blob) {
      setImage(null);
      return;
    }

    let active = true;
    const url = URL.createObjectURL(blob);
    const loadedImage = new window.Image();
    loadedImage.onload = () => {
      if (active) setImage(loadedImage);
    };
    loadedImage.src = url;

    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [blob, object.assetId]);

  return (
    <Group x={position.x} y={position.y} rotation={object.rotation} listening={false}>
      {image && <KonvaImage image={image} width={object.width} height={object.height} opacity={object.opacity} imageSmoothingEnabled />}
      {selected && (
        <Rect
          width={object.width}
          height={object.height}
          fillEnabled={false}
          stroke="#789b50"
          strokeWidth={1 / scale}
          dash={[4 / scale, 3 / scale]}
        />
      )}
    </Group>
  );
}