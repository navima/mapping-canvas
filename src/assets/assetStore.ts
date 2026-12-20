export class AssetStore {
  private readonly assets = new Map<string, Blob>();
  private readonly masks = new Map<string, HTMLCanvasElement>();

  set(id: string, data: Blob): void {
    this.masks.delete(id);
    this.assets.set(id, data);
  }

  get(id: string): Blob | undefined {
    return this.assets.get(id);
  }

  setMask(id: string, canvas: HTMLCanvasElement): void {
    this.assets.delete(id);
    this.masks.set(id, canvas);
  }

  getMask(id: string): HTMLCanvasElement | undefined {
    return this.masks.get(id);
  }

  retainMasks(ids: ReadonlySet<string>): void {
    for (const id of this.masks.keys()) {
      if (!ids.has(id)) this.masks.delete(id);
    }
  }

  delete(id: string): boolean {
    const removed = this.assets.delete(id);
    return this.masks.delete(id) || removed;
  }

  replaceWith(source: AssetStore): void {
    this.assets.clear();
    this.masks.clear();
    for (const [id, data] of source.assets) this.assets.set(id, data);
    for (const [id, canvas] of source.masks) this.masks.set(id, canvas);
  }
}