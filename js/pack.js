// Pack check: photograph everything from a booster pack (laid out on a table) and find out straight away
// which cards you need — a Pokémon you haven't got, a better card than yours, or one of your upgrade picks —
// and which are spares for your swaps.

import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { pad } from './data.js';
import { priceKey, peekPrices } from './api.js';
import { usePriceMap, valueOf, useRates, money, sumCurrency } from './price.js';
import { verdictFor } from './verdict.js';
import { rarityLabel } from './rarity.js';
import * as store from './store.js';
import { toast, CardImage, LangBadge, setLine, Icon, askOldToSwaps } from './app.js';
import { Candidates, matchDetection, langOf } from './scan.js';
import { binderText } from './binder.js';

const NEED = new Set(['missing', 'upgrade', 'listed']);
const CHECK = new Set(['unpicked']);
const SPARE = new Set(['have', 'not-upgrade', 'similar']);

// The verdict in a few words, for a list row.
function shortVerdict(v, r) {
  if (!r.p) return "Couldn't tell which Pokémon";
  if (!r.chosen) return 'Pick the exact card';
  if (!v) return 'Checking…';
  return {
    missing: `New! You haven't got a ${r.p.name}`,
    upgrade: `Upgrade! ${v.detail}`,
    listed: v.title,
    unpicked: `You've got a ${r.p.name} – pick which card to compare`,
    have: "You've already got this card",
    'not-upgrade': `Not an upgrade – ${v.detail.charAt(0).toLowerCase()}${v.detail.slice(1)}`,
    similar: 'About the same as yours',
  }[v.kind] || v.title;
}

function PackRow({ r, v, price, cur, onChoose, onCollect, onSwap }) {
  const [open, setOpen] = useState(r.p && (!r.chosen || r.level === 'guess'));
  const need = v && NEED.has(v.kind);
  return html`<div class=${`pack-row ${need ? 'need' : ''} ${r.done ? 'done' : ''}`}>
    <div class="pack-main">
      ${r.chosen ? html`<${CardImage} card=${r.chosen} className="thumb" />` : html`<div class="thumb card-img placeholder"><div>?</div></div>`}
      <div class="grow">
        <div>${r.p ? html`<span class="muted">${pad(r.p.dex)}</span> <b>${r.p.name}</b>` : html`<b>${r.det.card_name || r.det.pokemon || 'Unknown card'}</b>`}</div>
        ${r.chosen && html`<div class="small">${r.chosen.name}</div><div class="muted small">${setLine(r.chosen)}${r.chosen.rarity ? ` · ${rarityLabel(r.chosen.rarity)}` : ''}</div>`}
        <div class="row-wrap">
          ${!r.done && v && r.chosen && html`<span class=${`verdict-chip v-${v.kind}`}>${shortVerdict(v, r)}</span>`}
          ${!r.done && (!v || !r.chosen) && html`<span class="muted small">${shortVerdict(v, r)}</span>`}
          ${r.lang !== 'EN' && html`<${LangBadge} lang=${r.lang} />`}
          ${r.chosen && r.level === 'guess' && !r.picked && html`<span class="badge guess-badge">Best guess – check the picture</span>`}
        </div>
      </div>
      <div class="pack-price">${price == null ? html`<span class="muted small">${r.chosen ? '…' : ''}</span>` : html`<b>${money(price, cur)}</b>`}</div>
    </div>
    ${r.done
      ? html`<div class="pack-done small">${r.done === 'collection' ? `✓ Added to your collection${r.spot ? ` – goes in ${r.spot}` : ''}` : '✓ Added to your swaps'}</div>`
      : r.chosen && v && html`<div class="row-wrap pack-actions">
          ${(NEED.has(v.kind) || v.kind === 'unpicked') && html`<button class=${`btn small ${need ? 'primary' : ''}`} onClick=${onCollect}>${v.kind === 'unpicked' ? 'Use as my card' : 'Put in my collection'}</button>`}
          <button class=${`btn small ${SPARE.has(v.kind) ? 'primary' : ''}`} onClick=${onSwap}>🔁 Add to swaps</button>
          ${r.p && html`<button class="btn small" onClick=${() => setOpen(!open)}>${open ? 'Hide cards' : 'Wrong card?'}</button>`}
        </div>`}
    ${r.p && !r.done && open && html`<div class="pack-cands">
      ${r.loadError ? html`<p class="small error">${r.loadError}</p>` : html`<${Candidates} m=${r} chosen=${r.chosen} onChoose=${(c) => { onChoose(c); setOpen(false); }} />`}
    </div>`}
  </div>`;
}

export function PackResult({ matches, preview, onMore, onDone }) {
  const entries = store.useCollection();
  const settings = store.useSettings();
  const rates = useRates('GBP');
  const cur = sumCurrency(settings);
  const [rows, setRows] = useState(() => matches.map((m, i) => ({ ...m, key: i, chosen: m.best || null, lang: langOf(m.det) })));
  const [verdicts, setVerdicts] = useState({});

  // New photos (e.g. "scan more cards") are added to the list.
  useEffect(() => {
    setRows((rs) => (matches.length > rs.length ? [...rs, ...matches.slice(rs.length).map((m, i) => ({ ...m, key: rs.length + i, chosen: m.best || null, lang: langOf(m.det) }))] : rs));
  }, [matches]);

  // Work out "do I need this?" for every card, again whenever the collection changes.
  const sig = rows.map((r) => `${r.p?.dex}:${r.chosen?.id || ''}:${r.lang}`).join('|');
  useEffect(() => {
    let live = true;
    Promise.all(rows.map((r) => (r.p && r.chosen ? verdictFor(r.p.dex, r.chosen, r.lang, settings, rates).catch(() => null) : null)))
      .then((vs) => live && setVerdicts(Object.fromEntries(rows.map((r, i) => [r.key, vs[i]]))));
    return () => { live = false; };
  }, [sig, entries, settings.priceSource, rates]);

  const priceState = usePriceMap(rows.map((r) => priceKey(r.chosen)));
  const priceOf = (r) => (r.chosen ? valueOf(priceState.prices.get(priceKey(r.chosen)), settings, rates) : null);
  const update = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const collect = (r) => {
    const dex = r.p.dex;
    const before = store.getEntry(dex);
    const old = before.owned && !before.owned.unknown && before.owned.id && !store.sameCard(before.owned, r.chosen) ? before.owned : null;
    store.updateEntry(dex, (x) => {
      x.owned = store.slotFromCard(r.chosen, r.lang, { rarity: peekPrices(priceKey(r.chosen))?.rarity || '' });
      x.ups = x.ups.filter((u) => !store.sameCard(u, r.chosen));
      return x;
    });
    update(r.key, { done: 'collection', spot: binderText(dex, settings) });
    toast({ msg: `Saved as your ${r.p.name} 🎉`, undo: () => { store.setEntry(dex, before); update(r.key, { done: null }); } });
    if (old) askOldToSwaps([{ dex, old }]);
  };
  const swap = (r) => {
    const before = store.getEntry(r.p.dex);
    const n = store.addSwap(r.p.dex, r.chosen, r.lang, 1, { rarity: peekPrices(priceKey(r.chosen))?.rarity || '' });
    update(r.key, { done: 'swap' });
    toast({ msg: `Added to your swaps${n > 1 ? ` (you've got ${n} now)` : ''}`, undo: () => { store.setEntry(r.p.dex, before); update(r.key, { done: null }); } });
  };

  const kindOf = (r) => (r.done ? 'done' : !r.p || !r.chosen ? 'check' : verdicts[r.key]?.kind || 'loading');
  const need = rows.filter((r) => NEED.has(kindOf(r)));
  const check = rows.filter((r) => CHECK.has(kindOf(r)) || kindOf(r) === 'check' || kindOf(r) === 'loading');
  const spare = rows.filter((r) => SPARE.has(kindOf(r)));
  const done = rows.filter((r) => r.done);
  const checking = rows.some((r) => kindOf(r) === 'loading');
  const total = rows.reduce((n, r) => n + (priceOf(r) || 0), 0);

  const swapAllSpares = () => {
    const list = spare.filter((r) => !r.done);
    const before = new Map(list.map((r) => [r.p.dex, store.getEntry(r.p.dex)]));
    for (const r of list) store.addSwap(r.p.dex, r.chosen, r.lang, 1, { rarity: peekPrices(priceKey(r.chosen))?.rarity || '' });
    const keys = new Set(list.map((r) => r.key));
    setRows((rs) => rs.map((r) => (keys.has(r.key) ? { ...r, done: 'swap' } : r)));
    toast({ msg: `${list.length} cards added to your swaps`, undo: () => { for (const [dex, e] of before) store.setEntry(dex, e); setRows((rs) => rs.map((r) => (keys.has(r.key) ? { ...r, done: null } : r))); } });
  };

  const row = (r) => html`<${PackRow} key=${r.key} r=${r} v=${verdicts[r.key]} price=${priceOf(r)} cur=${cur}
    onChoose=${(c) => update(r.key, { chosen: c, picked: true })} onCollect=${() => collect(r)} onSwap=${() => swap(r)} />`;

  if (!rows.length) {
    return html`<div class="scan-result">
      <p>No cards found in that photo. Lay the cards out flat, side by side, and try again.</p>
      <div class="row-wrap"><button class="btn primary" onClick=${onMore}>Try again</button><button class="btn" onClick=${onDone}>Back</button></div>
    </div>`;
  }

  const headline = checking ? 'Checking your cards…'
    : need.length ? `🎉 ${need.length} card${need.length === 1 ? '' : 's'} you need!`
    : done.length === rows.length ? 'All sorted!'
    : 'Nothing new for your collection this time';
  return html`<div class="scan-result pack-result">
    <div class="pack-hero">
      <img class="scan-preview" src=${preview} alt="Your photo" />
      <div>
        <div class="pack-headline">${headline}</div>
        <div class="muted small">${rows.length} card${rows.length === 1 ? '' : 's'} found${total ? ` · worth about ${money(total, cur)}` : ''}</div>
      </div>
    </div>

    ${need.length > 0 && html`<h2>⭐ You need these</h2>${need.map(row)}`}
    ${check.length > 0 && html`<h2>🔍 Check these</h2>
      <p class="muted small">The app isn't sure about these yet – check the card, or pick which ${check.length === 1 ? 'one' : 'ones'} you've already got.</p>${check.map(row)}`}
    ${spare.length > 0 && html`<h2>🔁 Spares</h2>
      <p class="muted small">You've already got these, or something better. Good for swapping!</p>
      ${spare.filter((r) => !r.done).length > 1 && html`<p><button class="btn" onClick=${swapAllSpares}>🔁 Add all ${spare.filter((r) => !r.done).length} spares to swaps</button></p>`}
      ${spare.map(row)}`}
    ${done.length > 0 && html`<h2>✓ Done</h2>${done.map(row)}`}

    <div class="row-wrap actions">
      <button class="btn" onClick=${onMore}><${Icon} name="camera" /> Scan more cards</button>
      <button class="btn primary" onClick=${onDone}>Finished</button>
    </div>
    <p class="muted small">Missed a card? Tap “Scan more cards” and photograph the rest – they're added to this list.</p>
  </div>`;
}
