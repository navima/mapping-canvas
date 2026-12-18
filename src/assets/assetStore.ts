export class AssetStore {
  private readonly assets = new Map<string, Blob>();

  set(id: string, data: Blob): void {
    this.assets.set(id, data);
  }

  get(id: string): Blob | undefined {
    return this.assets.get(id);
  }

  delete(id: string): boolean {
    return this.assets.delete(id);
  }
}