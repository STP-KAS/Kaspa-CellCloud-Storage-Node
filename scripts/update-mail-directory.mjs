import { writeFile } from 'node:fs/promises';
import { createMailStatus } from './mail-directory.mjs';
import { createMailRegistrationCache } from './mail-operator-registry.mjs';

const load = createMailRegistrationCache({
  fetcher: (url, options) => {
    const headers = new Headers(options.headers);
    if (process.env.GH_TOKEN) headers.set('Authorization', 'Bearer ' + process.env.GH_TOKEN);
    return fetch(url, { ...options, headers });
  },
});
const directory = await createMailStatus({ load })();
if (!directory.registryFresh) throw Error('Could not refresh the mail registration list');
await writeFile(process.argv[2], JSON.stringify({ ...directory, checkedAt: Date.now() }) + '\n');
