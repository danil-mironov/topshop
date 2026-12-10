// Lets the TopShop page on this computer talk to the extension. The page and this script
// exchange window messages; the extension's background script does the actual requests.

const VERSION = chrome.runtime.getManifest().version;
const post = (message) => window.postMessage(message, location.origin);

post({ topshop: 'hello', version: VERSION });

window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const m = event.data;
  if (!m || typeof m !== 'object') return;
  if (m.topshop === 'ping') {
    post({ topshop: 'hello', version: VERSION });
    return;
  }
  if (m.topshop !== 'request' || typeof m.id !== 'string') return;
  const answer = (ok, data, error) => post({ topshop: 'response', id: m.id, ok, data, error });
  try {
    chrome.runtime.sendMessage({ op: m.op, chain: m.chain, q: m.q, lat: m.lat, lon: m.lon }, (res) => {
      const error = chrome.runtime.lastError?.message ?? (res?.ok ? null : (res?.error ?? 'расширение не ответило'));
      answer(!error, error ? null : res.data, error);
    });
  } catch {
    // the extension was updated or turned off since this page was opened
    answer(false, null, 'расширение перезапустилось — обновите страницу');
  }
});
