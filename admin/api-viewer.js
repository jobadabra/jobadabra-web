// /admin/operations/endpoints/swagger: the endpoint list in Swagger UI, read from openapi.json (admin/openapi.js). Read only: nothing can be sent from it. Owner only (the usual 404 for anyone else).
// Why (24 Dec 2026, owner: "ok, so can we have swaggerAPI doc ?"). Swagger UI is our own copy at an exact version (website/public/vendor/; test/unit/admin/api-viewer.test.js pins its bytes),
// and the page's content policy lets it reach no other host. To move to a newer version: new folder, new VERSION, new hashes in the test.
import {isOwner} from '../shared/auth.js';

export const VERSION = '5.36.0';
const ASSETS = `/vendor/swagger-ui-${VERSION}`, SPEC = '/admin/operations/endpoints/openapi.json';
// 'unsafe-inline': the page's own setup and the admin menu's scripts are inline. Nothing from anywhere else runs or is fetched.
export const POLICY = ["default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:",
  "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');

// The box above the list searches path, method, purpose and group (Swagger's own only knows group names).
const SETUP = `const search = () => ({fn: {opsFilter: (groups, typed) => {
  const wanted = String(typed).toLowerCase();
  return groups.map((group, name) => group.set('operations', group.get('operations').filter(one => [name, one.get('method'), one.get('path'), one.getIn(['operation', 'summary'])].join(' ').toLowerCase().includes(wanted))))
    .filter(group => group.get('operations').size);
}}});
SwaggerUIBundle({url: '${SPEC}', dom_id: '#doc', plugins: [search], filter: true, docExpansion: 'list', deepLinking: true, defaultModelsExpandDepth: -1,
  supportedSubmitMethods: [], tryItOutEnabled: false, validatorUrl: null, queryConfigEnabled: false, persistAuthorization: false,
  onComplete: () => { const box = document.querySelector('.operation-filter-input'); if (box) box.placeholder = 'Search path, purpose or group'; }});`;

export function viewerPage() {
  return `<!doctype html><html lang="en" class="dark-mode"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Swagger · Endpoints · Admin</title><link rel="icon" href="/favicon-32.png">
<link rel="stylesheet" href="${ASSETS}/swagger-ui.css">
<style>/* one column with the menu above it: main is the admin's own, so Swagger's inner columns add no margin of their own */
html.dark-mode .swagger-ui{background:transparent}.swagger-ui main{max-width:none;margin:0;padding:0}.swagger-ui .wrapper,.swagger-ui .filter-container .filter{max-width:none;margin:0;padding:0}
.swagger-ui .info .title small,.swagger-ui .scheme-container{display:none}.swagger-ui .info{margin:8px 0 16px}.swagger-ui .opblock-tag{padding-left:0}
.swagger-ui .filter-container,.swagger-ui .filter-container div,.swagger-ui .filter-container section{margin:0;padding:0;border:0;border-radius:0;background:none;box-shadow:none}.swagger-ui .filter-container section{width:100%}.swagger-ui .filter-container .operation-filter-input{display:block;max-width:none;box-sizing:border-box;width:100%;border-width:1px;margin:0 0 8px}
.back{color:inherit}header{margin-bottom:14px}</style></head><body>
<main><header><a class="back" href="/admin/operations/endpoints">‹ Endpoints list</a></header><div id="doc"></div>
<script src="${ASSETS}/swagger-ui-bundle.js"></script><script>${SETUP}</script></main></body></html>`;
}

export async function view(request, env, now = new Date()) {
  if (!await isOwner(request, env, now.getTime())) return new Response('Not found', {status: 404});
  if (request.method !== 'GET') return new Response('Method not allowed', {status: 405});
  return new Response(viewerPage(), {headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': POLICY}});
}
