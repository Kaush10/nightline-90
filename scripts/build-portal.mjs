import { buildPortal } from './portals.mjs';

const mb = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;
const { zip, files, size, packed } = await buildPortal(process.argv[2]);
console.log(`${zip}  ${files} files, ${mb(size)} unpacked, ${mb(packed)} zipped, no outside links and no sign-in`);
