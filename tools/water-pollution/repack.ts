/**
 * Shrink the snapshot already in public/data/water/pollution without re-downloading.
 *   npx tsx tools/water-pollution/repack.ts
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { repackExisting } from './pack.ts';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'data', 'water', 'pollution');
await repackExisting(dir);
