import * as fixprice from './fixprice.js';
import * as globus from './globus.js';
import * as lavka from './lavka.js';
import * as magnit from './magnit.js';
import * as metro from './metro.js';
import * as vkusvill from './vkusvill.js';
import * as winelab from './winelab.js';
import { perekrestok, pyaterochka } from './x5.js';

// Chains whose prices we cannot get. Most put their sites behind an anti-bot service:
// a request that is not a real visitor's browser gets a JavaScript check or a captcha
// instead of data. We do not try to get around that and do not keep asking, so your IP
// is not flagged. (Пятёрочка and Перекрёсток have the same protection; they work through
// the TopShop extension for Chrome, which asks them from your own browser.)
const antibot = (vendor) => `сайт закрыт антибот-защитой (${vendor}): на запросы не из браузера отвечает проверкой вместо цен`;
const blocked = (id, name, why) => ({ id, name, color: '#9ca3af', unavailable: why });

export const STORES = [
  magnit,
  pyaterochka,
  perekrestok,
  vkusvill,
  lavka,
  fixprice,
  metro,
  globus,
  winelab,
  blocked('lenta', 'Лента', antibot('Qrator')),
  blocked('auchan', 'Ашан', antibot('Qrator')),
  blocked('dixy', 'Дикси', 'сайт не отдаёт цены на запросы не из браузера (ошибка 403)'),
  blocked('samokat', 'Самокат', antibot('Servicepipe')),
  blocked('chizhik', 'Чижик', antibot('Servicepipe')),
  blocked('azbuka', 'Азбука вкуса', antibot('Servicepipe')),
  blocked('spar', 'SPAR', antibot('Variti')),
  blocked('kb', 'Красное&Белое', 'сайт требует проверку безопасности и капчу'),
  blocked('bristol', 'Бристоль', antibot('Qrator')),
  blocked('okey', 'О’КЕЙ', 'интернет-магазин закрыт, доставка теперь через Ленту'),
  blocked('verny', 'Верный', 'на сайте нет цен, только листовка с акциями'),
];
