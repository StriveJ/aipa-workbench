// Minimal protocol check: schemas parse, examples carry every required field, enums are known.
// Not a full JSON Schema validator; the point is to keep the examples honest until a real
// validator is wired into CI.
import { readFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const workItemSchema = read('../protocol/work-item.schema.json');
const ledgerSchema = read('../protocol/ledger.schema.json');
const workItem = read('../protocol/examples/work-item.example.json');
const ledger = read('../protocol/examples/ledger.example.json');

const missing = (object, schema) => schema.required.filter(key => object[key] === undefined);
const assert = (condition, message) => { if (!condition) { console.error('FAIL ' + message); process.exitCode = 1; } };

const itemMissing = missing(workItem, workItemSchema);
const ledgerMissing = missing(ledger, ledgerSchema);
assert(itemMissing.length === 0, 'work item missing: ' + itemMissing.join(', '));
assert(ledgerMissing.length === 0, 'ledger missing: ' + ledgerMissing.join(', '));
assert(workItemSchema.properties.state.enum.includes(workItem.state), 'unknown work item state ' + workItem.state);
assert(workItemSchema.properties.gate.enum.includes(workItem.gate), 'unknown gate ' + workItem.gate);
assert(ledgerSchema.properties.action.enum.includes(ledger.action), 'unknown ledger action ' + ledger.action);
assert(/^wb-\d{8}-[a-z0-9]{4}$/.test(workItem.id), 'bad work item id');
assert(/^v\d+\.\d+-\d{8}-\d{6}$/.test(ledger.version), 'bad app version');
assert(/^0\.\d+$/.test(workItem.version), 'bad protocol version');

if (!process.exitCode) console.log('protocol ok: 2 schemas, 2 examples');
