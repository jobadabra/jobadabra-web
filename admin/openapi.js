// /admin/operations/endpoints/openapi.json: the endpoint list (admin/api-list/) as OpenAPI 3.1, made from the rows each time it is asked for, so nothing is written by hand or kept twice.
// A row's `shape` is already JSON Schema; a row without one says it is not described yet. Never in the file: how an address is protected, or its limits (this is the list's own rule, admin/api-list/row.js). Owner only.
import {isOwner} from '../shared/auth.js';
import {CALLERS, TOPICS} from './api-list/index.js';

const json = schema => ({content: {'application/json': {schema}}});

function operation(one, method, topic) {
  const shape = one.shape?.[method];
  return {
    tags: [topic], summary: one.each?.[method] || one.does,
    description: `Called by: ${one.who.map(name => CALLERS[name]).join(', ')}.${shape ? '' : ' Not described yet.'}`,
    ...(shape?.in && {requestBody: {required: true, ...json(shape.in)}}),
    responses: {200: shape ? {description: 'Done', ...json(shape.out)} : {description: 'Not described yet'}},
    'x-described': !!shape,
  };
}

/** The document. Addresses of our other Workers (no leading slash) are not this server's and stay out. */
export function openapi(topics = TOPICS) {
  const paths = {};
  for (const [, topic, rows] of topics) for (const one of rows.filter(row => row.path.startsWith('/'))) {
    const at = paths[one.path] ||= {};
    const names = [...one.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
    if (names.length) at.parameters = names.map(name => ({name, in: 'path', required: true, schema: {type: 'string'}}));
    for (const method of one.methods) at[method.toLowerCase()] = operation(one, method, topic);
  }
  return {openapi: '3.1.0', info: {title: 'Jobadabra endpoints', version: '1'}, servers: [{url: 'https://www.jobadabra.top'}], tags: topics.filter(([, , rows]) => rows.some(one => one.path.startsWith('/'))).map(([, name]) => ({name})), paths};
}

export async function view(request, env, now = new Date()) {
  if (!await isOwner(request, env, now.getTime())) return new Response('Not found', {status: 404});
  if (request.method !== 'GET') return new Response('Method not allowed', {status: 405});
  return Response.json(openapi(), {headers: {'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
