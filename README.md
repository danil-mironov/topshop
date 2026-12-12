# TopShop — where it's cheaper near home

A local web app that compares grocery prices across Russian supermarket chains around your
address. Type a product ("milk", "buckwheat", "Monster") and it asks the shops nearest to you,
then shows where it is cheaper, with the price converted per kilogram, litre or piece.

**Highlights**

- 9 chains behind one search: each chain is a small module, results stream in as each shop answers.
- Fuzzy-but-strict query matching: Latin ↔ Cyrillic brands, transliteration, wrong keyboard
  layout, shop-specific synonyms, "sugar-free" ↔ Zero / stevia.
- Unit-price normalisation parsed from product names ("900 ml", "4×80 g", "10 pcs").
- A shopping cart grouped by shop, with the shortest round trip from home opened in Yandex Maps.
- A Manifest V3 Chrome extension for the chains that only answer a real browser.
- Phone access over Wi-Fi or Tailscale with a one-time key; nothing is exposed to the internet.
- Zero runtime dependencies: Node.js 20+ and plain HTML/JS.

## Running

Requires Node.js 20+. No external dependencies.

```bash
npm start
```

Open http://localhost:3030 and, on first launch, press "Set address": the nearest shop of
every chain is picked from it.

## Supported chains

| Chain | Where prices come from |
|---|---|
| Magnit | magnit.ru API, prices and stock of a **specific store**: the nearest by default, another one can be picked in settings |
| Pyaterochka, Perekrestok | via the [Chrome extension](#pyaterochka-and-perekrestok-chrome-extension): delivery prices from the store the chain assigns to your address |
| VkusVill | vkusvill.ru search page, website prices (Moscow) |
| Yandex Lavka | lavka.yandex.ru API, prices and stock of the delivery zone your address falls into |
| Fix Price | fix-price.com API: city prices, plus, for found items, the nearest store that has the item in stock and how many are left |
| METRO | metro-cc.ru API, online-order prices of the nearest hypermarket (the in-store price is shown as a label) |
| Globus | globus.ru API, shelf prices of the nearest hypermarket (within 50 km) |
| WineLab | winelab.ru API, prices and stock of the store the website considers nearest |

There are no prices from chains that closed their websites behind anti-bot protection or do
not publish prices: Lenta, Auchan, Dixy, Samokat, Chizhik, Azbuka Vkusa, SPAR, Krasnoe&Beloe,
Bristol, O'KEY (delivery moved to Lenta), Verny (promo leaflet only). The app does not bypass
such protection and does not go there, so your IP does not get blocked. The reason for each
chain is shown under the store cards, in the "No prices" line.

None of the chains has an official public price API. The app uses the same requests the
store's website makes in your browser. Chains can change them without notice; then that
chain's card shows an error while the others keep working. Each chain appears as soon as it
answers: some answer within a second, Globus takes 5–8 s.

## Pyaterochka and Perekrestok: Chrome extension

X5 websites only answer a real browser. So they are queried not by the app but by a small
extension in your Chrome, exactly as if you opened the site yourself. It passes only the found
products to the TopShop page.

1. Open `chrome://extensions` in Chrome and turn on "Developer mode" (top right).
2. Press "Load unpacked" and select this project's `extension` folder (the full path with a
   "Copy" button is in the app settings).
3. Reload the TopShop page.

What the extension does and does not do:
- It works only with the `http://localhost:3030` or `http://127.0.0.1:3030` page. If you change
  the port, change it in `extension/manifest.json` and `extension/background.js` too.
- It makes only two requests: "which store of the chain serves this address" and "search for a
  product in it". Nothing else can be requested from the page.
- If a request without a site tab fails, the extension retries it from a 5ka.ru or
  perekrestok.ru tab: yours if it is open, or a background one that it closes after 10 minutes.
- It does not bypass checks or captchas. If the site asks for a check, open it in Chrome and
  pass it yourself.
- Pyaterochka and Perekrestok also work from a phone: the app hands the search to the extension
  in Chrome on the computer, so Chrome has to be running.

## Map and stock

- Under every product: the address of the store the price comes from and the distance to it.
  The address, like the one under a chain card, opens the location in Yandex Maps (the app on a
  phone). If there are no coordinates (Pyaterochka), Maps searches for the store by address.
- Fix Price items show the nearest store that has the item: an address link to the map, the
  distance, how many pieces are left and how many more stores are nearby.

## Cart

- "Add to cart" under a product's price puts it in the cart together with the store to buy it
  in: the one the price comes from, or, for Fix Price, the nearest one that has it in stock.
  "+" and "−" change the quantity; adding the same item from a new search keeps the price from
  that search.
- 🧺 in the header opens the cart. Items are grouped by store; each store shows its address, the
  distance from home and the subtotal. Lavka (delivery) and chains with website prices
  (VkusVill, Fix Price without a store) go to a separate "Not on the route" list.
- "Route from home through N stores and back" opens Yandex Maps (the app on a phone) with a
  walking, transit or driving route. The order is the shortest straight-line loop from home;
  the store closest to home comes last, so you carry the shopping less. The "Optimise" button
  in Maps reorders the stops by real roads. Without a home address the route starts where you
  are.
- A tick on an item means "picked up"; "Remove ticked" removes those items. "Clear cart" asks
  before deleting everything.
- The cart is shared between the computer and the phone: it is stored by the app
  (`data/cart.json`) and the page re-reads it when you come back to it. Cart prices are the ones
  at the moment the item was added.

## From a phone

```bash
npm run lan
```

The app prints links and a QR code; they are also in the address settings on the computer.
Point the phone camera at the code or open the link. The key from the link is saved to a cookie
once; after that the address without the key is enough.

- At home, on the same Wi-Fi, nothing else is needed.
- From anywhere, via [Tailscale](https://tailscale.com): install it on the computer and the phone
  under one account and turn it on. A link like `http://100.x.y.z:3030/?key=…` appears in
  settings. It works both at home and away while Tailscale is on on the phone. The phone talks
  to the computer directly and encrypted; the app is not exposed to the internet.
- The computer has to be on and awake. While the phone app is running and the Mac is charging,
  it does not go to sleep by itself (the screen turns off as usual). A closed lid is different:
  a MacBook sleeps anyway unless an external display is connected.
- Shops see requests from your home address, the same as without the phone, so every chain
  works. Pyaterochka and Perekrestok are searched by the extension in Chrome on the computer.

Without the key the app does not open on any other device. The key is stored in
`data/access-key`; to make a new one, delete the file and restart the app. The computer itself
never needs the key. A plain `npm start` listens on `127.0.0.1` only, so the app is not visible
from other devices at all.

### Keeping the app always on

```bash
npm run background
```

The app starts in the background, without a terminal window, and from then on starts by itself:
at login and again if it stops. On first launch macOS shows a notification about a "node"
background item — that is it.

- After updating the app or moving its folder, run `npm run background` again.
- The phone link and QR code are in settings on the computer; the log is `data/topshop.log`.
- To stop it and remove it from autostart: `npm run background:stop`.
- Pyaterochka and Perekrestok need Chrome running on the computer; a phone away from home needs
  Tailscale on.

## How a query is understood

Shops search fuzzily, so the app keeps only products whose name contains every word of the
query. A word also counts when spelled differently:

- in Latin and Cyrillic: "кола" finds Coca-Cola and "Добрый Cola", "лейс" finds Lay's, "монстр"
  finds Monster, and "cola" finds "Черноголовка Кола". A Latin brand counts as what you searched
  for wherever it appears in the name;
- the way shops write it: "fizzy drink" covers carbonated drinks and lemonades, "mineral" covers
  mineral water, "chicken" covers broiler chicken, "bread" covers loaves and baguettes, "gum"
  covers chewing gum;
- "sugar-free" means Zero, "with stevia" and "with sweetener" too, and "cola zero" also finds
  "sugar-free cola". "Lactose-free", "gluten-free", "caffeine-free" and "non-alcoholic" work the
  same way.

If a query is typed in Latin and the shop found nothing, the app asks again in Russian:
"moloko" as «молоко», and "vjkjrj" (typed in the English layout) as «молоко» too. A note above
the product list says so.

## How "best value" is chosen

- The pack size is taken from the name ("900 ml", "4×80 g", "10 pcs") and the price is
  converted per 1 kg / 1 l / 1 pc. Kilograms and litres are compared with each other, pieces
  separately.
- The pack price is shown large, the price per kilogram or litre next to it.
- The list is sorted by pack price by default and can be switched to price per kg / l / pc. The
  "cheapest" card at the top and the "cheapest of all" label on chains follow the chosen sort.
- "Distance: up to 1 / 2 / 5 / 10 km" keeps stores within that straight-line distance from home.
  For Fix Price it is the nearest store that has the item. Delivery (Lavka, Pyaterochka,
  Perekrestok) and city-wide prices (VkusVill) stay in the list.
- "Exact matches only": the product is called what you search for. For "milk" that is
  "Milk …", but not "Milkshake" or "Milk chocolate". Latin words count as a brand: "Monster"
  finds every Monster product. If there are no exact matches at all, every matching product
  takes part in the comparison.
- Special kinds (quail eggs, baby food, lactose-free, plant-based) stay in the list marked "not
  compared", but do not "win" over a regular product unless you searched for them yourself.
- Loyalty-card prices are counted (the cards are free) and marked. "From 2 pcs", "3 for 2" and
  METRO bulk tiers are shown as labels; the comparison uses the price of a single pack.
- Tapping a chain card leaves only its products in the list; tapping again (or "all stores"
  above the list) brings all chains back.

## Data and privacy

- The address and selected stores are stored only in `data/settings.json` on this computer.
- To find the address coordinates, the typed text is sent to OpenStreetMap (Nominatim). The
  coordinates go to the chains to find the nearest store, as on their websites.
- The cart is stored in `data/cart.json` on this computer. For the route, Pyaterochka and
  Perekrestok name their store only by address, so that address (the store's, not yours) is
  looked up in OpenStreetMap once. The route link carries your home coordinates to Yandex Maps —
  only when you open it.
- Requests to shops go from your computer, and the User-Agent honestly names the app. Results
  are cached for 10 minutes.
- If WineLab answers with an anti-bot check or Yandex shows a captcha, the app stops contacting
  that site for 1–3 hours instead of retrying.

## Structure

```
server.js            HTTP server and API (/api/search, /api/search/store, /api/settings, /api/cart, …)
src/stores/*.js      one module per chain; index.js lists the chains and those without prices
src/stores/x5.js     Pyaterochka and Perekrestok: parsing what the extension sent
src/search.js        querying the chains, relevance filter, unit price
src/units.js         parsing "900 ml", "4×80 g", "10 pcs"
src/match.js         "exact match", brands and special product kinds
src/context.js       address → nearest store of every chain
src/access.js        phone access by key (Wi-Fi and Tailscale)
src/spelling.js      Latin and Cyrillic: brands, transliteration, English keyboard layout
src/relay.js         phone searches in Pyaterochka and Perekrestok via the extension
src/cart.js          cart: data/cart.json, shared by the computer and the phone
src/geo.js           address ↔ coordinates (OpenStreetMap), store by its address
scripts/background.js  background app (launchd): at login and after a crash
extension/           Chrome extension (Manifest V3)
public/              UI (HTML + JS, no build step)
public/qr.js         QR code for the phone link
public/trip.js       cart by store, visiting order and the Yandex Maps route
test/                npm test
```

A new chain is a file in `src/stores/` that exports `id`, `name`, `color` and
`search(query, ctx)`. The function returns products shaped like
`{ id, name, price, oldPrice, url, image, inStock, size }`. Optionally the module exports:
- `resolve(location, current)` — pick a store by address; the result is saved to
  `ctx.stores[id]`, and its `address`, `lat`, `lon` fields give a map link;
- `isStale(current, location)` — whether it is time to pick the store again;
- `shopLabel(ctx)` — the caption under the chain card;
- `cacheKey(ctx)` — what the prices depend on (for example, the store number);
- `annotate(items, ctx)` — enrich the found products (this is how Fix Price checks stock).

Then add the file to `src/stores/index.js`.
