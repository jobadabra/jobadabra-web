// The iPhone app's locked copy of the three lists (api/phone-copy.js): the computer leaves it, an allowed phone reads it.
import {row} from './row.js';

const copy = (methods, path, cls, who, does, takes, out) => row(methods, path, cls, who, does, {file: 'api/phone-copy.js', fn: 'phoneCopy', in: takes, out, on: 'PHONE_COPY (deleting works when off)'});
const computer = (methods, sub, does, takes, out) => copy(methods, `/api/app/phone/${sub}`, 'app', 'desktop', does, takes, out);
const phone = (methods, sub, does, takes, out) => copy(methods, `/api/phone/${sub}`, 'phone', 'iphone', does, takes, out);

export const PHONE = [
  computer('POST', 'link', 'Makes the code the computer shows as a QR picture.', 'agreed', 'link, ends'),
  computer('GET PUT DELETE', 'phones', 'Which phones are connected or ask; allow or remove one.', 'id, hello | lock, key', 'copy, phones'),
  computer('PUT', 'copy', 'Replaces the locked copy of the lists.', 'n, key, copy, locks', 'at, n'),
  computer('GET POST', 'presses', 'Collects the Save / Dismiss presses the phones left.', 'done [{phone, id}]', 'presses'),
  computer('DELETE', 'all', 'Deletes the copy and every phone.', 'nothing', 'ok'),
  phone('POST', 'ask', 'A phone read the code and asks to connect.', 'link, pledge, model', 'id, phone, ends'),
  phone('GET DELETE', 'me', 'Where the request stands, or disconnect this phone.', 'nothing', 'id, state, hello, lock'),
  phone('POST', 'keys', 'The phone shows its keys so both screens show the same number.', 'keys', 'ok'),
  phone('GET', 'lists', 'The locked copy of the three lists.', 'after?', 'n, key, at, lock, copy'),
  phone('POST', 'press', 'One Save or Dismiss made on the phone.', 'id, body', 'ok'),
];
