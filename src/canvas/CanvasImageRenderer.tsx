import { useEffect, useState } from "react";
import { Group, Image as KonvaImage, Rect } from "react-konva";
import type { Group as KonvaGroup } from "konva/lib/Group";
import type { ImageObject, Point } from "../editor/model/document";
import { AssetStore } from "../assets/assetStore";

type CanvasImageRendererProps = {
  object: ImageObject;
  assetStore: AssetStore;
  position: Point;
  rotation: number;
  selected: boolean;
  scale: number;
  onNodeChange: (node: KonvaGroup | null) => void;
};

export default function CanvasImageRenderer({ object, assetStore, position, rotation, selected, scale, onNodeChange }: CanvasImageRendererProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [maskedImage, setMaskedImage] = useState<{ image: HTMLImageElement; mask: Blob; canvas: HTMLCanvasElement } | null>(null);
  const blob = assetStore.get(object.assetId);
  const maskBlob = object.maskAssetId ? assetStore.get(object.maskAssetId) : undefined;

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

  useEffect(() => {
    if (!image || !maskBlob) return;
    let active = true;
    void createImageBitmap(maskBlob).then((mask) => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(image, 0, 0);
        context.globalCompositeOperation = "destination-in";
        context.drawImage(mask, 0, 0, canvas.width, canvas.height);
        if (active) setMaskedImage({ image, mask: maskBlob, canvas });
      }
      mask.close();
    });
    return () => { active = false; };
  }, [image, maskBlob]);

  return (
    <Group ref={onNodeChange} x={position.x + object.width / 2} y={position.y + object.height / 2} offsetX={object.width / 2} offsetY={object.height / 2} rotation={rotation} listening={false}>
      {image && (!maskBlob || (maskedImage?.image === image && maskedImage.mask === maskBlob)) && <KonvaImage image={maskBlob ? maskedImage!.canvas : image} width={object.width} height={object.height} opacity={object.opacity} imageSmoothingEnabled />}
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