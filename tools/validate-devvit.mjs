// Validates devvit.json against the schema shipped with @devvit/shared-types.
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const Ajv = require('ajv/dist/2020').default;
const dir = path.dirname(require.resolve('@devvit/shared-types/schemas/config-file.v1.json'));
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  const s = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  if (!s.$id?.endsWith('config-file.v1.json')) ajv.addSchema(s, s.$id ?? `https://developers.reddit.com/schema/${f}`);
}
const schema = JSON.parse(readFileSync(path.join(dir, 'config-file.v1.json'), 'utf8'));
const config = JSON.parse(readFileSync(new URL('../devvit.json', import.meta.url), 'utf8'));
const validate = ajv.compile(schema);
if (!validate(config)) {
  console.error(validate.errors);
  process.exit(1);
}
console.log('devvit.json is valid');
