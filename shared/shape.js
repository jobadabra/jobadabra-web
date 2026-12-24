// The few JSON Schema words the endpoint list uses to say what goes in and comes out, and a checker for exactly those. It names WHERE a value does not fit, never the value.
// No size or pattern words on purpose: this repo is public and the list carries no limits; handlers check those. A word not listed here is refused (test/unit/shared/shape.test.js), so no shape is silently unchecked.
export const WORDS = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'anyOf', 'description']; // const and enum: plain values only

const is = (type, value) => type === 'null' ? value === null : type === 'array' ? Array.isArray(value) : type === 'integer' ? Number.isInteger(value)
  : type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : typeof value === type;
const at = (path, key) => (path ? `${path}.${key}` : key);

/** The first place `value` does not fit `shape` ('' = the whole value), or null when it fits. A map's keys are the caller's data: they read as '*'. */
export function misfit(shape, value, path = '') {
  if (shape.anyOf) return shape.anyOf.some(one => misfit(one, value, path) === null) ? null : path;
  if (shape.type && ![shape.type].flat().some(type => is(type, value))) return path;
  if ('const' in shape && value !== shape.const) return path;
  if (shape.enum && !shape.enum.includes(value)) return path;
  if (Array.isArray(value)) {
    if (shape.items) for (const item of value) { const bad = misfit(shape.items, item, at(path, '*')); if (bad !== null) return bad; }
    return null;
  }
  if (!is('object', value)) return null;
  const known = shape.properties || {};
  for (const name of shape.required || []) if (!Object.hasOwn(value, name)) return at(path, name);
  for (const [name, inside] of Object.entries(value)) {
    const own = Object.hasOwn(known, name), rule = own ? known[name] : shape.additionalProperties;
    if (rule === false) return at(path, '*');
    if (rule && rule !== true) { const bad = misfit(rule, inside, at(path, own ? name : '*')); if (bad !== null) return bad; }
  }
  return null;
}

// Short ways to write the common shapes.
export const text = {type: 'string'}, number = {type: 'integer'}, maybe = {type: ['string', 'null']};
/** An object; `need` are the fields that must be there. */
export const object = (properties, need = Object.keys(properties)) => ({type: 'object', properties, required: need});
/** An answer of ours: nothing outside what is named, so a new field cannot go out undescribed. */
export const answer = (properties, need = Object.keys(properties)) => ({...object({ok: {const: true}, ...properties}, ['ok', ...need]), additionalProperties: false});
export const list = items => ({type: 'array', items});
