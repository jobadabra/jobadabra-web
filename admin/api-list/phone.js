// The iPhone app's locked copy of the three lists (api/phone-copy.js): the computer leaves it, an allowed phone reads it.
import {row} from './row.js';
import {answer, list, maybe, number, object, text} from '../../shared/shape.js';

const copy = (methods, path, cls, who, does, takes, out, shape) => row(methods, path, cls, who, does, {file: 'api/phone-copy.js', fn: 'phoneCopy', in: takes, out, shape, on: 'PHONE_COPY (deleting works when off)'});
const computer = (methods, sub, does, takes, out, shape) => copy(methods, `/api/app/phone/${sub}`, 'app', 'desktop', does, takes, out, shape);
const phone = (methods, sub, does, takes, out, shape) => copy(methods, `/api/phone/${sub}`, 'phone', 'iphone', does, takes, out, shape);

const done = {out: answer({})};
const phoneRow = object({id: text, model: text, pledge: text, hello: maybe, keys: maybe, key: maybe, asked: text, ends: maybe, allowed: maybe, seen: text});
const copyNow = {anyOf: [{type: 'null'}, object({n: number, key: text, at: text})]};

export const PHONE = [
  computer('POST', 'link', 'Makes the code the computer shows as a QR picture.', 'agreed', 'link, ends',
    {POST: {in: object({agreed: number}), out: answer({link: text, ends: text})}}),
  computer('GET PUT DELETE', 'phones', ['Which phones are connected or ask; allow or remove one.', {GET: 'Lists the phones connected or asking.', PUT: 'Answers a phone that asks, or allows it.', DELETE: 'Removes one phone.'}], 'id, hello | lock, key', 'copy, phones',
    {GET: {out: answer({copy: copyNow, phones: list(phoneRow)})}, PUT: {in: {anyOf: [object({id: text, hello: text}), object({id: text, lock: text, key: text})]}, out: answer({})}, DELETE: done}),
  computer('PUT', 'copy', 'Replaces the locked copy of the lists.', 'n, key, copy, locks', 'at, n',
    {PUT: {in: object({n: number, key: text, copy: text, locks: {type: 'object', additionalProperties: text}}, ['n', 'key', 'copy']), out: answer({at: text})}}),
  computer('GET POST', 'presses', ['Collects the Save / Dismiss presses the phones left.', {GET: 'Collects the Save / Dismiss presses the phones left.', POST: 'Says which presses the computer has applied, so they are removed.'}], 'done [{phone, id}]', 'presses',
    {GET: {out: answer({presses: list(object({phone: text, id: text, body: text, at: text}))})}, POST: {in: object({done: list(object({phone: text, id: text}))}), out: answer({})}}),
  computer('DELETE', 'all', 'Deletes the copy and every phone.', 'nothing', 'ok', {DELETE: done}),
  phone('POST', 'ask', 'A phone read the code and asks to connect.', 'link, pledge, model', 'id, phone, ends',
    {POST: {in: object({link: text, pledge: text, model: text}, ['link', 'pledge']), out: answer({id: text, phone: text, ends: text})}}),
  phone('GET DELETE', 'me', ['Where the request stands, or disconnect this phone.', {GET: 'Where the request to connect stands.', DELETE: 'Disconnects this phone.'}], 'nothing', 'id, state, hello, lock',
    {GET: {out: answer({id: text, state: {enum: ['asked', 'answered', 'shown', 'allowed']}, hello: maybe, lock: maybe, key: maybe, ends: text}, ['id', 'state', 'hello'])}, DELETE: done}),
  phone('POST', 'keys', 'The phone shows its keys so both screens show the same number.', 'keys', 'ok', {POST: {in: object({keys: text}), out: answer({})}}),
  phone('GET', 'lists', 'The locked copy of the three lists.', 'after?', 'n, key, at, lock, copy',
    {GET: {out: answer({n: number, same: {const: true}, key: text, at: text, lock: maybe, copy: text}, ['n'])}}),
  phone('GET', 'live', 'The new jobs and e-mail meanings Always on holds, for while the computer is away.', 'nothing', 'on, at, searched, seen, paused, jobs, mail',
    {GET: {out: answer({on: {type: 'boolean'}, at: text, searched: maybe, seen: text, paused: {type: 'boolean'}, jobs: list(object({id: text, title: text, company: text, place: text, mode: text, fit: {anyOf: [{type: 'null'}, number]}, link: text, at: text})),
      mail: {anyOf: [{type: 'null'}, list(object({id: text, kind: text, company: text, role: text, line: text, interview: text, zone: text, date: text}))]}}, ['on'])}}),
  phone('POST', 'press', 'One Save or Dismiss made on the phone.', 'id, body', 'ok', {POST: {in: object({id: text, body: text}), out: answer({})}}),
];
