// Try one form: keep the fill's decisions and the page-kind answers with the result (never in the public run log).
import fs from 'node:fs';
const file = 'desktop/ready-fill/stand-in.mjs';
let text = fs.readFileSync(file, 'utf8');
const swap = (from, to) => { if (!text.includes(from)) throw new Error('stand-in changed: ' + from); text = text.replace(from, to); };
swap('asked.push(route);', "asked.push(route); if (process.env.JP_NIGHT_DEBUG && route === '/extension/log') { try { for (const e of JSON.parse(body).entries || []) console.log('decide', String(e.text).slice(0, 120), JSON.stringify(e.fields || {}).slice(0, 12000)); } catch { console.log('decide: unreadable'); } }");
swap("response.writeHead(found?.httpStatus || 200, HEADERS); response.end(JSON.stringify(found));", "if (process.env.JP_NIGHT_DEBUG && route === '/extension/page-kind') console.log('page-kind', JSON.stringify(found).slice(0, 600)); response.writeHead(found?.httpStatus || 200, HEADERS); response.end(JSON.stringify(found));");
fs.writeFileSync(file, text);
