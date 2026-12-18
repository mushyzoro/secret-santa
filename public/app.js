const app = document.getElementById('app');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, reduced ? 0 : ms));

// All text goes through text nodes, never innerHTML.
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter((x) => x != null && x !== false));
  return node;
}
const show = (...nodes) => { app.replaceChildren(...nodes.filter(Boolean)); scrollTo(0, 0); };

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  } catch { throw new Error('No connection. Check your internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), data);
  return data;
}

// A button that disables itself while working and reports errors.
function button(label, action, cls = '') {
  const b = el('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await action(b); } catch (e) { toast(e.message); } finally { b.disabled = false; }
  });
  return b;
}

const niceDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
const gift = (cls) => el('div', { class: `gift ${cls}`, 'aria-hidden': 'true' }, el('div', { class: 'box' }), el('div', { class: 'lid' }, el('div', { class: 'bow' })));

/* ---------- host: setup ---------- */
function setupForm(existing, onSave) {
  let blocked = (existing?.blocked || []).map(([a, b]) => [existing.names[a], existing.names[b]]);
  const picked = new Set();
  const name = el('input', { id: 'ev', maxlength: 60, placeholder: 'Office Party 2026', value: existing?.name });
  const budget = el('input', { id: 'bud', type: 'number', inputmode: 'numeric', min: 50, placeholder: '500', value: existing?.budget });
  const date = el('input', { id: 'date', type: 'date', value: existing?.date });
  const namesBox = el('textarea', { id: 'names', rows: 6, placeholder: 'One name per line\nAsha\nRavi\nMeena' });
  namesBox.value = existing?.names.join('\n') || '';
  const names = () => namesBox.value.split(/[\n,]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const chips = el('div', { class: 'chips' });
  const rules = el('div');
  const error = el('div', { role: 'alert' });

  function paint() {
    const list = [...new Set(names())];
    for (const p of picked) if (!list.includes(p)) picked.delete(p);
    blocked = blocked.filter(([a, b]) => list.includes(a) && list.includes(b));
    chips.replaceChildren(...list.map((n) => el('button', {
      type: 'button', 'aria-pressed': String(picked.has(n)),
      onclick: () => { picked.has(n) ? picked.delete(n) : picked.add(n); paint(); },
    }, n)));
    rules.replaceChildren(...blocked.map((pair) => el('div', { class: 'row' },
      el('span', {}, `🚫 ${pair[0]} & ${pair[1]}`),
      el('button', { type: 'button', class: 'small red', 'aria-label': `Remove rule ${pair.join(' and ')}`,
        onclick: () => { blocked = blocked.filter((p) => p !== pair); paint(); } }, 'Remove'))));
  }
  // Rules follow names as typed, so repaint only once the list box is left.
  namesBox.addEventListener('change', paint);

  const keepApart = button('Keep these apart', () => {
    const group = [...picked];
    if (group.length < 2) return toast('Tap two or more names first.');
    group.forEach((a, i) => group.slice(i + 1).forEach((b) => {
      if (!blocked.some((p) => p.includes(a) && p.includes(b))) blocked.push([a, b]);
    }));
    picked.clear();
    paint();
  }, 'green');

  const save = button(existing ? 'Save changes' : 'Create event 🎄', async () => {
    paint();
    error.replaceChildren();
    const list = names();
    try {
      await onSave({ name: name.value, budget: Number(budget.value), date: date.value, names: list,
        blocked: blocked.map(([a, b]) => [list.indexOf(a), list.indexOf(b)]) });
    } catch (e) { error.replaceChildren(el('div', { class: 'error' }, e.message)); }
  }, 'red');

  paint();
  return el('div', {},
    el('div', { class: 'card' }, el('h2', {}, 'The party'),
      el('label', { for: 'ev' }, 'Event name'), name,
      el('label', { for: 'bud' }, 'Gift budget (₹)'), budget,
      el('label', { for: 'date' }, 'Gift date'), date,
      el('label', { for: 'names' }, "Who's playing?"), namesBox),
    el('div', { class: 'card' }, el('h2', {}, 'Keep apart'),
      el('p', {}, 'Couples or teammates? Tap their names, then keep them apart.'), chips, keepApart, rules),
    error, save);
}

// The public front page. Creating events lives on /admin.
function landing() {
  const list = el('div', { class: 'card', style: 'margin-top:22px', 'aria-live': 'polite', hidden: true });
  const pick = button('Join an event 🎄', async () => {
    const { events } = await api('events');
    list.replaceChildren(el('h3', {}, 'Pick your event'),
      ...(events.length
        ? events.map((e) => el('a', { class: 'button green event', href: e.path },
          el('span', {}, e.name), el('small', {}, `${niceDate(e.date)} · ${rupees(e.budget)}`)))
        : [el('p', { class: 'muted' }, 'No events are open right now. Ask your host for the join link.')]));
    list.hidden = false;
    list.querySelector('a')?.focus();
  }, 'red');
  app.classList.add('home');
  show(el('h1', {}, 'Secret Santa'), el('p', { class: 'lead' }, 'Shh… something is being wrapped.'), gift('wiggle'),
    pick, list);
  // Hosting sits in the corner as a round Christmas-tree button, outside the main column.
  document.querySelector('.hat-btn')?.remove();
  document.body.append(el('a', { class: 'hat-btn', href: '/admin', 'aria-label': 'Host an event', title: 'Host an event' }, christmasTree()));
}

// Icons are drawn in the page, as the security policy allows no image files or data URLs beyond our own.
function icon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  const shape = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.append(node);
  };
  return { svg, shape };
}

function christmasTree() {
  const { svg, shape } = icon();
  shape('rect', { x: 28, y: 50, width: 8, height: 9, rx: 1.5, fill: '#6b3a1f' });
  shape('path', { d: 'M32 30 L52 52 H12 Z', fill: '#0a5c3d' });
  shape('path', { d: 'M32 20 L47 39 H17 Z', fill: '#0b6b47' });
  shape('path', { d: 'M32 10 L42 26 H22 Z', fill: '#128a5d' });
  shape('circle', { cx: 25, cy: 45, r: 2.6, fill: '#e0253f' });
  shape('circle', { cx: 39, cy: 47, r: 2.6, fill: '#fff4dc' });
  shape('circle', { cx: 35, cy: 34, r: 2.3, fill: '#e0253f' });
  shape('circle', { cx: 27, cy: 23, r: 2, fill: '#fff4dc' });
  shape('path', { d: 'M32 2 L34.4 7.2 L40 7.6 L35.7 11.2 L37 16.6 L32 13.7 L27 16.6 L28.3 11.2 L24 7.6 L29.6 7.2 Z', fill: '#c8102e', stroke: '#fff4dc', 'stroke-width': 1.2, 'stroke-linejoin': 'round' });
  return svg;
}

function santaHat() {
  const { svg, shape } = icon();
  shape('path', { d: 'M12 46 C13 30 22 15 37 11 C47 8 55 13 56 24 C51 21 46 22 44 27 C41 34 44 41 52 46 Z', fill: '#c8102e' });
  shape('path', { d: 'M37 11 C47 8 55 13 56 24 C51 21 46 22 44 27 C42 21 40 16 37 11 Z', fill: '#8a0b1e' });
  shape('rect', { x: 7, y: 42, width: 50, height: 13, rx: 6.5, fill: '#fff8ec' });
  shape('circle', { cx: 55, cy: 25, r: 6.5, fill: '#fff8ec' });
  return svg;
}

/* ---------- join: people add themselves before the draw ---------- */
async function join(token) {
  const path = `join/${token}`;
  const ev = await api(path);
  const header = [el('h1', {}, ev.event), el('p', { class: 'lead' }, `${rupees(ev.budget)} budget · ${niceDate(ev.date)}`)];
  if (!ev.open) {
    show(...header, gift(''), el('div', { class: 'card' }, el('p', {}, 'The names have already been drawn, so this event is closed. If you should be in it, ask your host.')));
    return;
  }
  const name = el('input', { id: 'me', maxlength: 40, placeholder: 'Your name', autocomplete: 'name' });
  const error = el('div', { role: 'alert' });
  show(...header, gift('wiggle'),
    el('div', { class: 'card' }, el('h2', {}, 'Join in'),
      el('label', { for: 'me' }, 'Your name'), name,
      el('p', { class: 'muted' }, 'Use the name your group knows you by.'), error,
      button('Count me in 🎁', async () => {
        error.replaceChildren();
        let res;
        try { res = await api(path, 'POST', { name: name.value }); } catch (e) {
          error.replaceChildren(el('div', { class: 'error' }, e.message));
          return;
        }
        const url = location.origin + res.path;
        show(el('h1', {}, `You're in, ${res.name}!`), gift('wiggle'),
          el('div', { class: 'card green' }, el('h3', {}, 'Your secret link'),
            el('p', {}, 'This link is the only way back to your page. Save it somewhere private, and never share it.'),
            button('Copy my secret link', () => copy(url))),
          el('a', { class: 'button red', href: res.path }, 'Go to my page'));
      }, 'red')));
}

function admin() {
  let last;
  try { last = localStorage.getItem('santa-host'); } catch { /* private mode */ }
  show(el('h1', {}, 'Secret Santa'), el('p', { class: 'lead' }, 'Shh… set up a secret draw in a minute.'), gift('wiggle'),
    last && el('div', { class: 'card' }, el('a', { href: `/host/${encodeURIComponent(last)}` }, 'Open my last event')),
    setupForm(null, async (data) => {
      const { hostToken } = await api('events', 'POST', data);
      try { localStorage.setItem('santa-host', hostToken); } catch { /* private mode */ }
      location.href = `/host/${hostToken}`;
    }));
}

/* ---------- host: dashboard ---------- */
async function copy(text, done = 'Copied. Send it privately 🤫') {
  try { await navigator.clipboard.writeText(text); toast(done); } catch {
    // Clipboard needs HTTPS; fall back to a selectable box.
    const box = el('input', { value: text, readonly: true, 'aria-label': 'Private link' });
    app.prepend(el('div', { class: 'card' }, 'Press and hold to copy:', box));
    box.select();
    scrollTo(0, 0);
  }
}

// The phone's share sheet where there is one, otherwise copy.
async function share(url, text) {
  if (navigator.share) {
    try { await navigator.share({ title: 'Secret Santa', text, url }); return; } catch (e) {
      if (e.name === 'AbortError') return; // closed the share sheet
    }
  }
  await copy(url, 'Event link copied. Paste it in your group chat 🎄');
}

async function host(token) {
  const path = `host/${token}`;
  const ev = await api(path);
  const header = [el('h1', {}, ev.name), el('p', { class: 'lead' }, `${rupees(ev.budget)} budget · ${niceDate(ev.date)}`)];
  const keep = el('div', { class: 'card green' }, el('p', {}, 'This is your host page. Save its link, as it is the only way back.'),
    button('Copy my host link', () => copy(location.href)));

  // Event controls, near the top: show or hide on the home page (until the draw), and remove.
  // Show/hide updates in place, so unsaved edits in the form below are kept.
  let listed = ev.listed;
  const listedText = el('span', {});
  const listedBtn = el('button', { type: 'button', class: 'small green' });
  const paintListed = () => {
    listedText.textContent = listed ? '👀 Shown on the home page' : '🙈 Hidden from the home page';
    listedBtn.textContent = listed ? 'Hide event' : 'Show event';
    listedBtn.setAttribute('aria-label', listed ? 'Hide this event from the home page' : 'Show this event on the home page');
  };
  listedBtn.addEventListener('click', async () => {
    listedBtn.disabled = true;
    try {
      ({ listed } = await api(`${path}/listed`, 'PUT', { listed: !listed }));
      paintListed();
      toast(listed ? 'Anyone on the home page can now join' : 'Hidden. Only people with the link can join');
    } catch (e) { toast(e.message); } finally { listedBtn.disabled = false; }
  });
  paintListed();
  const controls = el('div', { class: 'card' }, el('h2', {}, 'Event controls'),
    !ev.drawn && ev.joinPath && el('div', { class: 'row' }, listedText, listedBtn),
    el('div', { class: 'row' }, el('span', {}, '🗑️ Remove this event for everyone'),
      el('button', { type: 'button', class: 'small red', onclick: () => confirmRemove(token, ev) }, 'Remove event')));

  if (!ev.drawn) {
    const error = el('div', { role: 'alert' });
    let dirty = false;
    const form = setupForm(ev, async (data) => { await api(path, 'PUT', { ...data, base: ev.names }); toast('Saved'); await host(token); });
    const joinUrl = ev.joinPath && location.origin + ev.joinPath;
    const joinCard = joinUrl && el('div', { class: 'card' }, el('h2', {}, 'Share event link'),
      el('p', {}, 'Send this to the group so everyone can add their own name. It works until you run the draw.'),
      el('input', { value: joinUrl, readonly: true, 'aria-label': 'Event link', onfocus: (e) => e.target.select() }),
      button('Share event link 📣', () => share(joinUrl, `Join our Secret Santa, ${ev.name}! Add your name here:`), 'green'),
      button('Check who joined', () => host(token)));
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('click', (e) => { if (e.target.closest('.chips, .row, .green')) dirty = true; });
    const run = button('Run the draw 🎲', async () => {
      if (dirty) return toast('Save your changes first.');
      error.replaceChildren();
      let result;
      try { result = await api(`${path}/draw`, 'POST', {}); } catch (e) {
        error.replaceChildren(el('div', { class: 'error' }, el('p', {}, `No fair draw is possible. ${e.message}`), e.ask && el('p', {}, e.ask)));
        if (!e.ask) throw e;
        return;
      }
      show(el('h1', {}, 'Mixing the names…'), el('div', { class: 'shuffle', 'aria-hidden': 'true' },
        result.names.slice(0, 6).map((n, i) => el('div', { style: `animation-delay:${-i * 0.15}s` }, n))));
      await wait(3200);
      show(el('h1', {}, 'Sealed! 🎁'), gift('wiggle'));
      await wait(1400);
      await host(token);
    }, 'red');
    show(...header, controls, el('div', { class: 'card' }, el('h2', {}, 'Ready?'), el('p', {}, `${ev.names.length} people are in. Once drawn, the list is sealed.`), run, error), joinCard, keep, form);
    return;
  }

  show(...header, controls,
    el('div', { class: 'card' }, el('h2', {}, 'Private links'),
      el('p', {}, "Send each person only their own link. Opening someone else's spoils the secret!"),
      ev.links.map((l) => el('div', { class: 'row' }, el('span', {}, l.name),
        el('button', { type: 'button', class: 'small green', 'aria-label': `Copy link for ${l.name}`, onclick: () => copy(location.origin + l.path) }, 'Copy link')))),
    el('div', { class: 'card' }, el('h2', {}, 'Reveal day'),
      el('p', {}, ev.revealOpen ? 'Gather everyone round. This shows who gave to whom.' : `Locked until ${niceDate(ev.date)}. No peeking!`),
      Object.assign(button('Reveal day 🥁', () => confirmReveal(token), 'red'), { disabled: !ev.revealOpen })),
    keep);
}

// The remove page: the host types the event name, so it can't happen by a slip of the finger.
function confirmRemove(token, ev) {
  const typed = el('input', { id: 'confirm-name', autocomplete: 'off', placeholder: ev.name });
  const error = el('div', { role: 'alert' });
  const remove = button('Remove forever', async () => {
    if (typed.value.trim() !== ev.name) return toast('Type the event name exactly to confirm.');
    error.replaceChildren();
    try { await api(`host/${token}`, 'DELETE'); } catch (e) {
      error.replaceChildren(el('div', { class: 'error' }, e.message));
      return;
    }
    try { if (localStorage.getItem('santa-host') === token) localStorage.removeItem('santa-host'); } catch { /* private mode */ }
    show(el('h1', {}, 'Event removed'), el('p', { class: 'lead' }, `${ev.name} and everything in it are gone.`), gift(''),
      el('a', { class: 'button green', href: '/admin' }, 'Host a new event'),
      el('a', { class: 'button', href: '/' }, 'Back to the home page'));
  }, 'red');
  remove.disabled = true;
  typed.addEventListener('input', () => { remove.disabled = typed.value.trim() !== ev.name; });
  show(el('h1', {}, 'Remove this event?'), el('p', { class: 'lead' }, ev.name),
    el('div', { class: 'card' }, el('h2', {}, 'This cannot be undone'),
      el('ul', {},
        el('li', {}, `All ${ev.names.length} people lose their page, their match, wishlists and notes.`),
        el('li', {}, 'Your host link, the event link and every secret link stop working.'),
        el('li', {}, 'The event leaves the home page list.')),
      el('label', { for: 'confirm-name' }, `Type “${ev.name}” to confirm`), typed, error, remove),
    button('Keep it, go back', () => host(token), 'green'));
  typed.focus();
}

function confirmReveal(token) {
  show(el('h1', {}, 'Is everyone here?'), el('p', { class: 'lead' }, 'Once you see a pair, you cannot unsee it.'), gift('wiggle'),
    button('Yes, start the reveal', async () => {
      const { pairs } = await api(`host/${token}/reveal`);
      let i = 0;
      const next = async () => {
        const { giver, receiver } = pairs[i];
        show(el('h1', {}, 'Reveal day'), el('div', { class: 'card stage' }, el('div', { class: 'bigname' }, giver), el('p', {}, 'was Secret Santa to…'), el('div', { class: 'drum', 'aria-hidden': 'true' }, '🥁')));
        drumroll();
        await wait(2400);
        i += 1;
        show(el('h1', {}, 'Reveal day'), el('div', { class: 'card stage' }, el('p', {}, `${giver} was Secret Santa to…`), el('div', { class: 'bigname pop' }, `🎁 ${receiver}`)),
          i < pairs.length ? button('Next pair', next, 'red') : button("That's everyone! 🎉", () => host(token), 'green'),
          el('p', { class: 'lead' }, `${i} of ${pairs.length}`));
      };
      await next();
    }, 'red'),
    button('Not yet', () => host(token), 'green'));
}

function drumroll() {
  try {
    const ctx = new AudioContext();
    const noise = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
    noise.getChannelData(0).forEach((_, i, d) => { d[i] = (Math.random() * 2 - 1) * (1 - i / d.length); });
    for (let t = 0, k = 0; t < 2.2; t += 0.07 - Math.min(t, 2) * 0.018, k++) {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = noise;
      gain.gain.value = 0.05 + t * 0.09;
      src.connect(gain).connect(ctx.destination);
      src.start(ctx.currentTime + t);
    }
    setTimeout(() => ctx.close(), 3000);
  } catch { /* sound is optional */ }
}

/* ---------- participant ---------- */
async function participant(token) {
  const path = `p/${token}`;
  let data = await api(path);
  const seen = new Set();

  function wishCard() {
    const inputs = [0, 1, 2].map((i) => el('input', { maxlength: 100, 'aria-label': `Wish ${i + 1}`, value: data.wishlist[i], placeholder: ['A cosy mug', 'A good book', 'Dark chocolate'][i] }));
    return el('div', { class: 'card' }, el('h3', {}, 'Your wishlist'), el('p', {}, 'Up to three wishes for your Santa.'),
      inputs.map((i) => el('div', { style: 'margin-top:8px' }, i)),
      button('Save my wishes ✨', async () => { data = await api(`${path}/wishlist`, 'PUT', { items: inputs.map((i) => i.value) }); toast('Wishes saved'); }, 'green'));
  }

  const header = () => [el('h1', {}, `Psst, ${data.me}…`), el('p', { class: 'lead' }, `${data.event} · ${niceDate(data.date)}`)];

  if (!data.drawn) {
    show(...header(), gift('wiggle'), el('p', { class: 'lead' }, "The names aren't drawn yet. Add your wishes, then come back."), wishCard(),
      button('Check again', () => participant(token)));
    return;
  }

  function reveal() {
    const box = gift('wiggle');
    const open = button('Open my gift 🎁', async () => {
      box.className = 'gift open';
      await wait(900);
      data = await api(path);
      page(true);
    }, 'red');
    show(...header(), el('p', { class: 'lead' }, 'Make sure nobody is looking over your shoulder.'), box, open);
  }

  function page(justOpened) {
    const matchCard = el('div', { class: 'card' });
    const toBox = el('div', { class: 'door', 'aria-live': 'polite' });
    const santaBox = el('div', { class: 'door', 'aria-live': 'polite' });
    const santaCard = el('div', { class: 'card green' });

    const paintMatch = () => matchCard.replaceChildren(
      el('p', { class: 'lead' }, 'You are Secret Santa to'),
      el('div', { class: `bigname ${justOpened ? 'pop' : ''}` }, data.match.name),
      el('p', { class: 'lead' }, `Budget: ${rupees(data.budget)}`),
      el('h3', {}, 'Their wishlist'),
      data.match.wishlist.length ? el('ul', {}, data.match.wishlist.map((w) => el('li', {}, w))) : el('p', { class: 'lead' }, 'No wishes yet.'));

    const noteNode = (n, theirs, mine) => {
      const node = el('div', { class: `note ${n.mine ? 'mine' : ''} ${seen.has(n.id) ? '' : 'new'}` }, el('b', {}, n.mine ? mine : theirs), n.text);
      seen.add(n.id);
      return node;
    };
    let painted = '';
    const paintNotes = () => {
      const now = JSON.stringify([data.toMatch, data.fromSanta]);
      if (now === painted) return;
      painted = now;
      toBox.replaceChildren(...(data.toMatch.length ? data.toMatch.map((n) => noteNode(n, `${data.match.name} replies…`, 'You slipped…')) : [el('p', { class: 'empty' }, 'No notes yet.')]));
      santaBox.replaceChildren(...(data.fromSanta.length ? data.fromSanta.map((n) => noteNode(n, 'Your Secret Santa says…', 'You replied…')) : [el('p', { class: 'empty' }, 'Nothing under your door yet.')]));
      replyArea.hidden = !data.fromSanta.length;
    };

    const composer = (to, label, send, extra) => {
      const box = el('textarea', { rows: 3, maxlength: 300, 'aria-label': label, placeholder: label });
      return el('div', {}, box, extra?.(box), button(send, async () => {
        if (!box.value.trim()) return toast('Write something first.');
        data = await api(`${path}/note`, 'POST', { to, text: box.value });
        box.value = '';
        box.dispatchEvent(new Event('sent'));
        paintNotes();
        toast('Slipped under the door 💌');
      }, 'red'));
    };

    const helper = (box) => {
      let before;
      const undo = el('button', { type: 'button', onclick: () => { box.value = before; undo.hidden = true; } }, 'Undo, use my words');
      undo.hidden = true;
      box.addEventListener('sent', () => { undo.hidden = true; });
      return el('div', {}, button('Help me word this ✨', async (b) => {
        if (!box.value.trim()) return toast('Write a rough hint first.');
        b.textContent = 'Wrapping your words…';
        try {
          const draft = box.value;
          const { text } = await api(`${path}/reword`, 'POST', { text: draft });
          before = draft;
          box.value = text;
          undo.hidden = false;
          toast('Check it gives nothing away, then send.');
        } finally { b.textContent = 'Help me word this ✨'; }
      }, 'green'), undo);
    };

    const ideas = el('div', { 'aria-live': 'polite' });
    const ideasCard = el('div', { class: 'card green' }, el('h3', {}, 'Stuck?'), button('Gift ideas 💡', async (b) => {
      b.textContent = 'Asking the elves…';
      try {
        const res = await api(`${path}/ideas`, 'POST', {});
        ideas.replaceChildren(...res.ideas.map((i) => el('div', { class: 'note pop' }, el('b', {}, `${i.title} · about ${rupees(i.price)}`), i.why)),
          el('p', { class: 'muted' }, 'Prices are AI estimates. Check before you buy.'));
      } finally { b.textContent = 'Gift ideas 💡'; }
    }), ideas);

    const replyArea = composer('santa', 'Write back to your Santa', 'Send reply');
    santaCard.append(el('h3', {}, 'Your own Secret Santa'), santaBox, replyArea);
    paintMatch();
    paintNotes();

    show(...header(), justOpened && gift('open'), matchCard, data.ai && ideasCard,
      el('div', { class: 'card' }, el('h3', {}, `Notes to ${data.match.name}`), el('p', {}, "They'll never know it's you."), toBox,
        composer('match', 'A hint or a question…', 'Slip it under the door 💌', data.ai ? helper : null)),
      santaCard, wishCard(),
      button('Hide my match 🙈', () => reveal(), 'green'));

    clearInterval(participant.timer);
    participant.timer = setInterval(async () => {
      if (document.hidden || !matchCard.isConnected) return;
      try { data = await api(path); paintMatch(); justOpened = false; paintNotes(); } catch { /* try again next time */ }
    }, 12000);
  }

  // The box starts closed on every visit, so a glance at the screen gives nothing away.
  reveal();
}

/* ---------- snow and lights ---------- */
function decorate() {
  // Company logo in the top-left corner, with a Santa hat on the middle figure.
  const hat = santaHat();
  hat.classList.add('brand-hat');
  document.body.append(el('a', { class: 'brand', href: '/', 'aria-label': 'Connect and Heal, home' },
    el('img', { src: '/logo.png', alt: '', width: 1821, height: 381 }), hat));
  const lights = document.getElementById('lights');
  const colours = ['#ff4d5e', '#38d996', '#ffd35c', '#fff4dc'];
  for (let i = 0; i < 14; i++) lights.append(el('i', { style: `--c:${colours[i % 4]};animation-delay:${(i % 5) * 0.33}s` }));
  const canvas = document.getElementById('snow');
  const ctx = canvas.getContext('2d');
  const flakes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.5, s: 0.0005 + Math.random() * 0.0012 }));
  const frame = (t) => {
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) { canvas.width = innerWidth; canvas.height = innerHeight; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    for (const f of flakes) {
      f.y = (f.y + f.s) % 1;
      ctx.beginPath();
      ctx.arc(f.x * canvas.width + Math.sin(t / 900 + f.r * 5) * 12, f.y * canvas.height, f.r, 0, 7);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  };
  if (!reduced) requestAnimationFrame(frame);
}

decorate();
const [, kind, token] = location.pathname.split('/');
const route = kind === 'host' ? () => host(token) : kind === 'p' ? () => participant(token) : kind === 'join' ? () => join(token) : kind === 'admin' ? admin : landing;
Promise.resolve().then(route).catch((e) => show(el('h1', {}, 'Oh no'), el('p', { class: 'lead' }, e.message), el('button', { type: 'button', onclick: () => location.reload() }, 'Try again')));
