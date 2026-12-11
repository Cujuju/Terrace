import { loadRigAsset, type RigAsset } from './rigAsset.ts';
import { flattenAssetParts, type AssetPart } from './staticAsset.ts';
import { uvAttributeName, uvChannelsUsed } from './materialMaps.ts';

export interface BuildingAssetKit {
  parts(id: string): AssetPart[];
  dispose(): void;
}

export async function loadBuildingAssetKit(
  urls: Readonly<Record<string, string>>,
  multipartIds: readonly string[] = [],
  materialSource: (id: string) => string = (id) => id,
): Promise<BuildingAssetKit> {
  const assets: RigAsset[] = [];
  const templates = new Map<string, AssetPart[]>();
  const results = await Promise.allSettled(Object.entries(urls).map(async ([id, url]) => {
    const asset = await loadRigAsset(url, null);
    assets.push(asset);
    const parts = flattenAssetParts(asset);
    if (!multipartIds.includes(id) && (parts.length !== 1 || parts[0].localMatrices.length !== 1)) {
      throw new Error(`building ${id}: expected one mesh and material`);
    }
    templates.set(id, parts);
  }));
  const dispose = (): void => {
    for (const asset of assets) asset.dispose();
    assets.length = 0;
    templates.clear();
  };
  try {
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    for (const [id, parts] of templates) {
      const source = materialSource(id);
      if (source === id) continue;
      const base = templates.get(source);
      if (base?.length !== 1 || parts.length !== 1 || materialSource(source) !== source) {
        throw new Error(`building ${id}: expected one base material from ${source}`);
      }
      const { material } = base[0];
      for (const channel of uvChannelsUsed(material)) {
        if (!parts[0].geometry.hasAttribute(uvAttributeName(channel))) {
          throw new Error(`building ${id}: missing UV channel ${channel} for ${source}`);
        }
      }
      templates.set(id, [{ ...parts[0], material }]);
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    parts(id) {
      const parts = templates.get(id);
      if (parts === undefined) throw new Error(`building asset not loaded: ${id}`);
      return parts.map((part) => ({
        geometry: part.geometry.clone(),
        material: part.material.clone(),
        localMatrices: part.localMatrices.map((matrix) => matrix.clone()),
      }));
    },
    dispose,
  };
}
