import type { AssetName } from '../world/layout';
import type { StreetLights } from './lamps';

export const PROBE_RADIUS = 165, PROBE_STRIDE = 7;

export interface RibbonData {
  keys: Float64Array;
  data: Float32Array;
}

export interface ProbeData {
  vertices: Float32Array;
  indices: Uint32Array;
  starts: Uint32Array;
  waterfront: Uint32Array;
}

export interface SceneryData {
  layers: (RibbonData & { asset: AssetName; scale: number })[];
  lights: RibbonData;
  tunnel: RibbonData;
  origins: Float32Array;
  barrels: number[];
  street: StreetLights;
  probe: ProbeData;
}
