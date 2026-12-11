import {cp, readFile, readdir, rm, writeFile} from 'node:fs/promises';

const source = new URL('../website/', import.meta.url);
const output = new URL('../dist/', import.meta.url);
const setting = 'PUBLIC_FIREBASE_WEB_CONFIG';
const customerOnly = process.env.EDS_CUSTOMER_ONLY === 'true';
const staffRoutes = new Set(['admin', 'driver', 'merchant', 'merchant-admin', 'payments-admin', 'project-files', 'operations.js', 'admin.js']);
const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
const allowed = new Set([...required, 'storageBucket', 'messagingSenderId', 'measurementId', 'databaseURL']);
const hostname = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

function publicConfig(raw) {
  if (!raw) {
    if (process.env.REQUIRE_FIREBASE_WEB_CONFIG === 'true') throw Error(`Set ${setting} in this deploy context.`);
    return null;
  }
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw Error(`${setting} must contain a JSON object.`);
  }
  if (!config || Array.isArray(config) || typeof config !== 'object' ||
      required.some(key => !Object.hasOwn(config, key)) ||
      Object.entries(config).some(([key, value]) => !allowed.has(key) || typeof value !== 'string' || !value.trim())) {
    throw Error(`${setting} must contain only Firebase Web SDK fields and include ${required.join(', ')}.`);
  }
  if (!hostname.test(config.authDomain) || !/^[a-z0-9][a-z0-9-]+$/i.test(config.projectId) ||
      !/^1:\d+:web:[a-f0-9]+$/i.test(config.appId) || !/^[A-Za-z0-9_-]+$/.test(config.apiKey)) {
    throw Error(`${setting} contains invalid Firebase Web SDK fields.`);
  }
  return config;
}

let config;
try {
  config = publicConfig(process.env[setting]);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

await rm(output, {recursive: true, force: true});
await cp(source, output, {
  recursive: true,
  filter: path => !customerOnly || !staffRoutes.has(path.split('/').at(-1))
});
await writeFile(new URL('config.js', output),
  `export const firebaseConfig = ${JSON.stringify(config)};\nexport const customerOnly = ${customerOnly};\n`);

if (customerOnly) {
  for (const path of await readdir(output, {recursive: true})) {
    if (!path.endsWith('.html')) continue;
    const file = new URL(path, output);
    const page = await readFile(file, 'utf8');
    const customerPage = page.replace('<a href="/driver/">Drive with ED’S</a>', '');
    if (customerPage !== page) await writeFile(file, customerPage);
  }
}

if (config && !config.authDomain.endsWith('.firebaseapp.com')) {
  const file = new URL('_headers', output);
  const origin = 'https://' + config.authDomain;
  const headers = (await readFile(file, 'utf8')).replace(/((?:connect|frame)-src [^;\n]+)/g, '$1 ' + origin);
  await writeFile(file, headers);
}

console.log(config ? 'Built the website with Firebase client configuration.' : 'Built the browse-only website.');
