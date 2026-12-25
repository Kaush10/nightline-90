import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

export function tile(data: Uint8Array, mipmaps = true): DataTexture {
  const size = Math.sqrt(data.length / 4);
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = mipmaps ? LinearMipmapLinearFilter : LinearFilter;
  texture.generateMipmaps = mipmaps;
  texture.anisotropy = mipmaps ? 4 : 1;
  texture.onUpdate = () => { (data.buffer as ArrayBuffer).transfer(0); };
  texture.needsUpdate = true;
  return texture;
}
