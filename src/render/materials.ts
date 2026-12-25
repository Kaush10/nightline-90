import registry from '../../assets/materials.json';

export const materialIndex: ReadonlyMap<string, number> = new Map(registry.map((m, i) => [m.name, i]));
