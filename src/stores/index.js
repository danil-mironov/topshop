import * as fixprice from './fixprice.js';
import * as magnit from './magnit.js';
import * as vkusvill from './vkusvill.js';

// Пятёрочка and Перекрёсток (both X5 Group) put their sites and APIs behind an
// anti-bot service (Servicepipe): any request that is not a real visitor's browser
// gets a JavaScript check instead of data. We do not try to get around that, and we
// do not send them requests at all, so your IP is not flagged by their protection.
const X5_BLOCKED =
  'Сайт закрыт антибот-защитой: на запросы не из браузера отдаёт проверку вместо цен. ' +
  'Приложение туда не ходит, чтобы ваш IP не попал под блокировку.';

export const STORES = [
  magnit,
  fixprice,
  vkusvill,
  { id: 'pyaterochka', name: 'Пятёрочка', color: '#e52322', unavailable: X5_BLOCKED },
  { id: 'perekrestok', name: 'Перекрёсток', color: '#4caf50', unavailable: X5_BLOCKED },
];
