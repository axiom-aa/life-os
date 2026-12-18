// Minimal JSON Schema checker for the contract tests (dependency-free). Supports the subset the files in
// schemas/v1 use: type (incl. integer/null/arrays), required, properties, items, enum, minimum, maximum,
// exclusiveMinimum, minLength, maxLength, pattern, oneOf, not.required and $ref "file.json#/$defs/name".
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../../schemas/v1/', import.meta.url));
const cache = new Map();
export function load(name) {
  if (!cache.has(name)) cache.set(name, JSON.parse(readFileSync(DIR + name, 'utf8')));
  return cache.get(name);
}

function resolveRef(ref, current) {
  const [file, frag] = ref.split('#');
  let node = file ? load(file) : current;
  if (frag) for (const part of frag.split('/').filter(Boolean)) node = node[part];
  return { node, root: file ? load(file) : current };
}

const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
function typeOk(v, t) {
  if (t === 'integer') return Number.isInteger(v);
  if (t === 'number') return typeof v === 'number' && Number.isFinite(v);
  return typeOf(v) === t;
}

export function check(value, schema, root = schema, path = '$', errors = []) {
  if (schema.$ref) { const r = resolveRef(schema.$ref, root); return check(value, r.node, r.root, path, errors); }
  if (schema.oneOf) {
    const ok = schema.oneOf.filter(s => check(value, s, root, path, []).length === 0).length;
    if (ok !== 1) errors.push(`${path}: matches ${ok} of oneOf`);
    return errors;
  }
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some(t => typeOk(value, t))) { errors.push(`${path}: expected ${types.join('|')}, got ${typeOf(value)}`); return errors; }
  }
  if (schema.enum && !schema.enum.some(e => e === value)) errors.push(`${path}: ${JSON.stringify(value)} not in ${JSON.stringify(schema.enum)}`);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: ${value} < ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: ${value} > ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errors.push(`${path}: ${value} <= ${schema.exclusiveMinimum}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: too short`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: too long`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: "${value}" does not match ${schema.pattern}`);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) if (!(k in value)) errors.push(`${path}: missing ${k}`);
    for (const [k, s] of Object.entries(schema.properties || {})) if (k in value) check(value[k], s, root, `${path}.${k}`, errors);
    if (schema.not?.required && schema.not.required.every(k => k in value)) errors.push(`${path}: must not have ${schema.not.required.join(', ')}`);
  }
  if (Array.isArray(value) && schema.items) value.forEach((x, i) => check(x, schema.items, root, `${path}[${i}]`, errors));
  return errors;
}

export const validate = (value, file) => check(value, load(file), load(file));
