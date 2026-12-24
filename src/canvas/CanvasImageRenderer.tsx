import { useEffect, useState } from "react";
import { Group, Image as KonvaImage } from "react-konva";
import type { Group as KonvaGroup } from "konva/lib/Group";
import type { ImageObject, Point } from "../editor/model/document";
import { AssetStore } from "../assets/assetStore";
import type { CameraTransform } from "./camera";
import SelectionOutline from "./SelectionOutline";

type CanvasImageRendererProps = {
  object: ImageObject;
  assetStore: AssetStore;
  position: Point;
  rotation: number;
  selected: boolean;
  visible: boolean;
  camera: CameraTransform;
  viewport: { width: number; height: number };
  interfaceScale: number;
  onNodeChange: (node: KonvaGroup | null) => void;
};

export default function CanvasImageRenderer({ object, assetStore, position, rotation, selected, visible, camera, viewport, interfaceScale, onNodeChange }: CanvasImageRendererProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [maskedImage, setMaskedImage] = useState<{ image: HTMLImageElement; mask: Blob | HTMLCanvasElement; canvas: HTMLCanvasElement } | null>(null);
  const blob = assetStore.get(object.assetId);
  const maskSource = object.maskAssetId ? assetStore.getMask(object.maskAssetId) ?? assetStore.get(object.maskAssetId) : undefined;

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
    if (!image || !maskSource) return;
    let active = true;
    const composite = (mask: CanvasImageSource) => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(image, 0, 0);
        context.globalCompositeOperation = "destination-in";
        context.drawImage(mask, 0, 0, canvas.width, canvas.height);
        if (active) setMaskedImage({ image, mask: maskSource, canvas });
      }
    };
    if (maskSource instanceof Blob) void createImageBitmap(maskSource).then((mask) => { composite(mask); mask.close(); });
    else composite(maskSource);
    return () => { active = false; };
  }, [image, maskSource]);

  return (
    <Group ref={onNodeChange} x={position.x + object.width / 2} y={position.y + object.height / 2} offsetX={object.width / 2} offsetY={object.height / 2} rotation={rotation} visible={visible} listening={false}>
      {image && (!maskSource || (maskedImage?.image === image && maskedImage.mask === maskSource)) && <KonvaImage image={maskSource ? maskedImage!.canvas : image} width={object.width} height={object.height} opacity={object.opacity} imageSmoothingEnabled />}
      {selected && <SelectionOutline
        points={[{ x: 0, y: 0 }, { x: object.width, y: 0 }, { x: object.width, y: object.height }, { x: 0, y: object.height }]}
        closed
        position={{
          x: position.x + object.width / 2 - object.width / 2 * Math.cos(rotation * Math.PI / 180) + object.height / 2 * Math.sin(rotation * Math.PI / 180),
          y: position.y + object.height / 2 - object.width / 2 * Math.sin(rotation * Math.PI / 180) - object.height / 2 * Math.cos(rotation * Math.PI / 180),
        }}
        rotation={rotation}
        camera={camera}
        viewport={viewport}
        interfaceScale={interfaceScale}
      />}
    </Group>
  );
}