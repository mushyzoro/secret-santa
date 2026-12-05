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

function home() {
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
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied. Send it privately 🤫'); } catch {
    // Clipboard needs HTTPS; fall back to a selectable box.
    const box = el('input', { value: text, readonly: true, 'aria-label': 'Private link' });
    app.prepend(el('div', { class: 'card' }, 'Press and hold to copy:', box));
    box.select();
    scrollTo(0, 0);
  }
}

async function host(token) {
  const path = `host/${token}`;
  const ev = await api(path);
  const header = [el('h1', {}, ev.name), el('p', { class: 'lead' }, `${rupees(ev.budget)} budget · ${niceDate(ev.date)}`)];
  const keep = el('div', { class: 'card green' }, el('p', {}, 'This is your host page. Save its link, as it is the only way back.'),
    button('Copy my host link', () => copy(location.href)));

  if (!ev.drawn) {
    const error = el('div', { role: 'alert' });
    let dirty = false;
    const form = setupForm(ev, async (data) => { await api(path, 'PUT', data); toast('Saved'); await host(token); });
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
    show(...header, el('div', { class: 'card' }, el('h2', {}, 'Ready?'), el('p', {}, `${ev.names.length} people are in. Once drawn, the list is sealed.`), run, error), keep, form);
    return;
  }

  show(...header,
    el('div', { class: 'card' }, el('h2', {}, 'Private links'),
      el('p', {}, "Send each person only their own link. Opening someone else's spoils the secret!"),
      ev.links.map((l) => el('div', { class: 'row' }, el('span', {}, l.name),
        el('button', { type: 'button', class: 'small green', 'aria-label': `Copy link for ${l.name}`, onclick: () => copy(location.origin + l.path) }, 'Copy link')))),
    el('div', { class: 'card' }, el('h2', {}, 'Reveal day'),
      el('p', {}, ev.revealOpen ? 'Gather everyone round. This shows who gave to whom.' : `Locked until ${niceDate(ev.date)}. No peeking!`),
      Object.assign(button('Reveal day 🥁', () => confirmReveal(token), 'red'), { disabled: !ev.revealOpen })),
    keep);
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
const route = kind === 'host' ? () => host(token) : kind === 'p' ? () => participant(token) : home;
Promise.resolve().then(route).catch((e) => show(el('h1', {}, 'Oh no'), el('p', { class: 'lead' }, e.message), el('button', { type: 'button', onclick: () => location.reload() }, 'Try again')));
