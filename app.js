/* =============================================================================
   CampusGrid · app.js
   All behaviour for the College Asset Management System. Plain ES2019, no
   framework, no build step, no network calls (works from file://).
================================================================================

   (a) WHAT THIS FILE DOES
       Holds the data model, renders every view into index.html, and wires up
       every interaction: navigation, search, inline editing, check-out/in,
       validation, undo/redo, roles and the Usability Inspector overlay.

   (b) KEY SECTIONS (search for the "§" markers)
       §1  Utilities ............ DOM helpers, escaping, date maths
       §2  Domain constants ..... principles, locations, categories, roles
       §3  Seed data ............ 8 realistic college assets + activity log
       §4  State & storage ...... single state object, localStorage wrapper
       §5  Undo engine .......... snapshot-based multi-level undo / redo
       §6  Domain actions ....... check out/in, move, edit, add, decommission
       §7  Derived data ......... overdue / due-soon logic, tag partitioning
       §8  Validation ........... NOT NULL / UNIQUE / CHECK / REFERENCES rules
       §9  Navigation ........... views, breadcrumb, recent trail
       §10 View: Overview ....... KPIs, persona tasks, attention, audit, log
       §11 View: Spatial Map .... floor plan of CS Lab 2 + drag-to-move
       §12 View: Inventory ...... filter chips, inline-editable table
       §13 View: Quick Checkout . smart-default form + check-in list
       §14 Drawer ............... modeless detail / check-out / add panels
       §15 Seatbelt dialog ...... the one modal, for decommissioning
       §16 Feedback ............. toasts + undo dock
       §17 Global search ........ "/" forward-navigation bypass
       §18 Inspector mode ....... floating principle callouts
       §18b Sign-in ............. demo accounts, session, sign out
       §19 Events & boot ........ delegated listeners, keyboard shortcuts

   (c) USABILITY PRINCIPLES DEMONSTRATED HERE
       - Multi-level undo (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z) for EVERY data change,
         including decommissioning and "Reset demo data".
       - Memory auto-customisation: last department + loan length persisted.
       - Zero GUI excise: auto-focus first field; Enter submits; after a
         check-out the form resets with focus back in the tag field.
       - Real-time integrity checks with one-click recovery suggestions.
       - Secure by default: Faculty role cannot see destructive controls at
         all (they are not rendered), rather than seeing them and being nagged.
       - Natural mapping: the Spatial Lab Map mirrors the physical room, and
         dragging a tile records a physical move.
       - Modeless drawer that survives navigation; modal only for deletion.
============================================================================= */
(function () {
  'use strict';

  /* §1 UTILITIES ─────────────────────────────────────────────────────────── */
  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, cls) => `<svg class="ico ${cls || ''}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  // Only touch the DOM when markup really changed, so a click that starts on a
  // button isn't lost because a blur handler re-rendered it mid-click.
  const setHTML = (el, html) => { if (el && el._html !== html) { el.innerHTML = html; el._html = html; } };
  const uid = () => Math.random().toString(36).slice(2, 9);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const MOD = IS_MAC ? '⌘' : 'Ctrl';

  const pad = (n) => String(n).padStart(2, '0');
  const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  const today = () => toISO(new Date());
  const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d); };
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
  const fmtDate = (iso) => (iso ? parseISO(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—');
  const fmtStamp = (ts) => {
    const d = new Date(ts);
    return toISO(d) === today()
      ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })
      : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  };
  const relDay = (iso) => {
    const n = daysBetween(today(), iso);
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    if (n === -1) return 'yesterday';
    return n > 0 ? `in ${n} days` : `${-n} days ago`;
  };
  const ago = (days, hour = 10, min = 0) => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(hour, min, 0, 0); return d.getTime(); };


  /* §2 DOMAIN CONSTANTS ─────────────────────────────────────────────────── */
  // Every principle that Inspector Mode can annotate. `short` is the badge text.
  const PRINCIPLES = {
    signpost:        { short: 'Signpost · Where am I?', unit: 'Unit 3 · Navigation', name: 'Signposts — "Where am I?"', text: 'The breadcrumb and the dark "You are here" badge always state the current place, so nobody has to reconstruct it from memory.' },
    trail:           { short: 'Where have I been?', unit: 'Unit 3 · Navigation', name: 'Recent trail — "Where have I been?"', text: 'Places and assets you visited recently. One click takes you back: recognition instead of recall.' },
    lateral:         { short: 'Where else can I go?', unit: 'Unit 3 · Flat hierarchy', name: 'Lateral navigation — "Where else can I go?"', text: 'Four peer destinations, always visible. No nested menus: every task is one or two clicks away.' },
    bypass:          { short: 'Forward Nav Bypass', unit: 'Unit 4 · Navigation', name: 'Forward Navigation Bypass', text: 'Press "/" and type any name, tag, person or room. Enter opens the record directly, skipping Building → Floor → Lab.' },
    'natural-mapping': { short: 'Natural Mapping', unit: 'Unit 1 · Don Norman', name: 'Natural Mapping', text: 'Assets sit where they physically are: projector on the podium, switch in the rack, benches A–C front to back, door at the back where you walk in.' },
    affordance:      { short: 'Affordance & Signifiers', unit: 'Unit 1 · Don Norman', name: 'High Affordance & Signifiers', text: 'Raised borders and pressed shadows signal "press me"; pill shapes signal "toggle me". Colour always comes with a text label.' },
    autofocus:       { short: 'Zero GUI Excise', unit: 'Unit 3 · Excise', name: 'Zero GUI Excise — auto-focus', text: 'The cursor is already in the first field when this opens. No extra click and no hand moving from mouse to keyboard.' },
    'inline-edit':   { short: 'Input = Output', unit: 'Unit 3 · Excise', name: "Don't Separate Input from Output", text: 'Change status, location and quantity right where they are displayed. The view is the editor; there is no separate edit page.' },
    memory:          { short: 'Memory Auto-Customization', unit: 'Unit 3 · Smart defaults', name: 'Memory Auto-Customization', text: 'Your last department and loan length are remembered in this browser (localStorage) and pre-filled next time.' },
    modeless:        { short: 'Modeless Drawer', unit: 'Unit 1 & 5 · Dialogs', name: 'Modeless Drawer', text: 'This panel never blocks the page. Everything behind it stays visible and clickable, and it stays open as you move between views. Esc closes it.' },
    seatbelt:        { short: 'Software Seatbelt', unit: 'Unit 5 · Hesitation', name: 'Software Seatbelt', text: 'The only modal in the app. An irreversible action asks for a deliberate pause: you type the asset tag to confirm, and the safe button is the default.' },
    undo:            { short: 'Multi-level Undo', unit: 'Unit 1 & 4 · Error recovery', name: 'Multi-level Undo', text: `Every change can be reversed, one step at a time (${MOD}+Z), and re-applied (${MOD}+Shift+Z). The counter shows how many steps you can go back.` },
    partition:       { short: 'Partitioned IDs', unit: 'Unit 4 · Data entry', name: 'Partition Long Data Items', text: 'Long IDs are chunked as DEPT-ROOM-TYPE-NUM, so they are easier to read aloud, scan and type correctly.' },
    integrity:       { short: 'Integrity Constraints', unit: 'Unit 4 · Database', name: 'Real-time Data Integrity', text: 'NOT NULL, UNIQUE, CHECK and REFERENCES rules are checked live, before you submit, with a one-click fix where one exists.' },
    probable:        { short: 'Design for the Probable', unit: 'Unit 2 · Task-centred design', name: 'Design for the Probable, Provide for the Possible', text: "Each persona's most frequent tasks are one click away. Rarer tasks are still there, but quieter (dashed)." },
    'sign-in':       { short: 'Forgiving Sign-in', unit: 'Unit 5 · Usable security', name: 'Usable Security — Sign In Once', text: 'One sign-in per session, then no more password prompts. Demo accounts are one tap away, and a wrong entry says exactly what to fix.' },
    'secure-default':{ short: 'Secure by Default', unit: 'Unit 5 · Usable security', name: 'Usable Security — Secure by Default', text: 'Switch to Faculty and destructive controls are not rendered at all. No password pop-ups on every click.' },
    'rule-of-thumb': { short: 'Rule of Thumb', unit: 'Unit 5 · Mobile', name: 'Rule of Thumb', text: 'On phones, primary navigation sits in the thumb zone, targets are at least 44px tall and the layout is one column with no sideways scrolling.' },
    overview:        { short: 'Glanceable Overview', unit: 'Unit 2 · Admin persona', name: 'Glanceable Overview', text: "Four numbers answer the admin's first question. Each tile is also a shortcut into the filtered inventory." },
    closure:         { short: 'Feedback & Closure', unit: 'Unit 4 · Feedback', name: 'Feedback & Closure', text: 'Every action ends with a clear confirmation and a way back. The log is the audit trail.' },
  };

  // Physical locations. `map: true` = shown on the Spatial Lab Map floor plan.
  const LOCATIONS = {
    'lab2-podium':  { building: 'CSE Block', floor: '3rd Floor', room: 'CS Lab 2', spot: 'Podium',          code: 'CS-LAB2', map: true },
    'lab2-rack':    { building: 'CSE Block', floor: '3rd Floor', room: 'CS Lab 2', spot: 'Server Rack',     code: 'CS-LAB2', map: true },
    'lab2-bench-a': { building: 'CSE Block', floor: '3rd Floor', room: 'CS Lab 2', spot: 'Bench A',         code: 'CS-LAB2', map: true },
    'lab2-bench-b': { building: 'CSE Block', floor: '3rd Floor', room: 'CS Lab 2', spot: 'Bench B',         code: 'CS-LAB2', map: true },
    'lab2-bench-c': { building: 'CSE Block', floor: '3rd Floor', room: 'CS Lab 2', spot: 'Bench C',         code: 'CS-LAB2', map: true },
    'lab2-store':   { building: 'CSE Block', floor: '3rd Floor', room: 'CS Lab 2', spot: 'Storage Cabinet', code: 'CS-LAB2', map: true },
    'ece-lab1':     { building: 'ECE Block', floor: '2nd Floor', room: 'Electronics Lab 1', spot: 'Instrument Shelf', code: 'EC-LAB1' },
    'media-studio': { building: 'Main Block', floor: 'Ground Floor', room: 'Media Studio', spot: 'Equipment Locker', code: 'MD-STD1' },
    'maint-bay':    { building: 'Tech Park', floor: 'Basement', room: 'Maintenance Bay', spot: 'Repair Desk', code: 'TP-MNT1' },
  };
  const locShort = (id) => { const l = LOCATIONS[id]; return l ? `${l.room} · ${l.spot}` : 'Unknown location'; };
  const locPath  = (id) => { const l = LOCATIONS[id]; return l ? [l.building, l.floor, l.room, l.spot] : ['Unknown']; };

  // Category → TYPE segment of the asset tag
  const CATEGORIES = {
    'Projector': 'PRJ', 'Laptop Kit': 'MAC', 'IoT Kit': 'IOT', 'Networking': 'NET',
    'Test Equipment': 'OSC', 'Furniture': 'CHR', 'Camera': 'CAM', 'Server': 'SRV', 'Other': 'GEN',
  };

  const DEPARTMENTS = [
    'CSE Block – 3rd Floor', 'ECE Block – 2nd Floor', 'Mechanical Block – Ground Floor',
    'Media & Design Studio', 'Admin Block – 1st Floor',
  ];
  const DURATIONS = [1, 3, 7, 14];

  const ROLES = {
    admin:   { key: 'admin',   label: 'Lab Admin — Full Access', user: 'R. Lakshmi',     homeDept: 'CSE Block – 3rd Floor', canEdit: true,  canDelete: true,  canAdd: true },
    faculty: { key: 'faculty', label: 'Faculty — Borrow Only',   user: 'Dr. Ananya Iyer', homeDept: 'CSE Block – 3rd Floor', canEdit: false, canDelete: false, canAdd: false },
  };

  // Demo accounts for the sign-in screen. No server: this is a teaching build.
  const ACCOUNTS = {
    lakshmi: { role: 'admin',   password: 'admin123' },
    ananya:  { role: 'faculty', password: 'faculty123' },
  };
  const accountFor = (roleKey) => Object.keys(ACCOUNTS).find((u) => ACCOUNTS[u].role === roleKey);

  const STATE_META = {
    available: { label: 'Available' },
    out:       { label: 'Checked out' },
    due:       { label: 'Due soon' },
    overdue:   { label: 'Overdue' },
    maint:     { label: 'Maintenance' },
  };

  const VIEWS = {
    overview:  { n: '01', title: 'Overview' },
    map:       { n: '02', title: 'Spatial Lab Map' },
    inventory: { n: '03', title: 'Asset Inventory' },
    checkout:  { n: '04', title: 'Quick Checkout' },
  };


  /* §3 SEED DATA — dates are relative to "today" so the demo always has an
        overdue item, a due-soon item and one under maintenance. ─────────── */
  function seedAssets() {
    const t = today();
    const A = (o) => Object.assign({ qty: 1, status: 'available', borrower: '', dept: '', issueDate: '', dueDate: '', serial: '', notes: '', history: [] }, o);
    return [
      A({ id: 'a1', tag: 'CS-LAB2-PRJ-01', name: 'Sony Laser Projector VPL-PHZ61', category: 'Projector', location: 'lab2-podium',
          serial: 'PHZ61-88214', notes: 'Ceiling mounted. HDMI and USB-C inputs at the podium.',
          history: [{ t: ago(9, 15), text: 'Filter cleaned, colour calibrated — K. Murugan' }] }),
      A({ id: 'a2', tag: 'CS-LAB2-MAC-04', name: 'MacBook Pro M3 Lab Kit', category: 'Laptop Kit', location: 'lab2-bench-a', qty: 6,
          status: 'out', borrower: 'Dr. Priya Raman', dept: 'CSE Block – 3rd Floor', issueDate: addDays(t, -6), dueDate: addDays(t, -1),
          serial: 'KIT-M3-0004', notes: '6 × 14" M3 Pro, chargers in the grey case.',
          history: [{ t: ago(6, 9, 40), text: `Checked out to Dr. Priya Raman, due ${fmtDate(addDays(t, -1))} — R. Lakshmi` }] }),
      A({ id: 'a3', tag: 'CS-LAB2-IOT-07', name: 'Arduino IoT Sensor Kit', category: 'IoT Kit', location: 'lab2-bench-b', qty: 12,
          status: 'out', borrower: 'Prof. S. Venkatesh', dept: 'ECE Block – 2nd Floor', issueDate: addDays(t, -2), dueDate: addDays(t, 1),
          serial: 'ARD-IOT-2207', notes: 'Each kit: Uno R4 WiFi, DHT22, PIR, ultrasonic, relay.',
          history: [{ t: ago(2, 11, 5), text: `Checked out to Prof. S. Venkatesh, due ${fmtDate(addDays(t, 1))} — K. Murugan` }] }),
      A({ id: 'a4', tag: 'CS-LAB2-NET-02', name: 'Cisco Catalyst 9200 Network Switch', category: 'Networking', location: 'lab2-rack',
          status: 'maint', serial: 'C9200-48T-1182', notes: 'Ports 14–24 flapping. Firmware rollback scheduled.',
          history: [{ t: ago(1, 16, 20), text: 'Logged maintenance: ports 14–24 flapping — K. Murugan' }] }),
      A({ id: 'a5', tag: 'EC-LAB1-OSC-03', name: 'Keysight Digital Oscilloscope DSOX1204G', category: 'Test Equipment', location: 'ece-lab1', qty: 2,
          serial: 'MY6142-0193', notes: '4-channel, 70 MHz. Probes in the drawer below.' }),
      A({ id: 'a6', tag: 'CS-LAB2-CHR-01', name: 'Ergonomic Lab Chairs', category: 'Furniture', location: 'lab2-bench-c', qty: 24,
          serial: 'FEATHER-ERG-24', notes: 'Height-adjustable mesh chairs.' }),
      A({ id: 'a7', tag: 'MD-STD1-CAM-02', name: 'Canon EOS R6 DSLR Kit', category: 'Camera', location: 'media-studio',
          status: 'out', borrower: 'Meera Krishnan (Media Club)', dept: 'Media & Design Studio', issueDate: addDays(t, -1), dueDate: addDays(t, 4),
          serial: 'R6-0331207', notes: 'Body + RF 24-105mm f/4L, 2 batteries, 128 GB card.',
          history: [{ t: ago(1, 10, 30), text: `Checked out to Meera Krishnan (Media Club), due ${fmtDate(addDays(t, 4))} — R. Lakshmi` }] }),
      A({ id: 'a8', tag: 'CS-LAB2-SRV-01', name: 'Dell PowerEdge R650 Server', category: 'Server', location: 'lab2-rack',
          serial: 'R650-7HQK2', notes: 'Hosts the lab GitLab and Jupyter hub.' }),
    ];
  }
  function seedActivity() {
    return [
      { id: uid(), t: ago(1, 16, 20), who: 'K. Murugan', text: 'logged maintenance on Cisco Catalyst 9200 Network Switch' },
      { id: uid(), t: ago(1, 10, 30), who: 'R. Lakshmi', text: 'checked out Canon EOS R6 DSLR Kit to Meera Krishnan (Media Club)' },
      { id: uid(), t: ago(2, 11, 5),  who: 'K. Murugan', text: 'checked out Arduino IoT Sensor Kit to Prof. S. Venkatesh' },
      { id: uid(), t: ago(6, 9, 40),  who: 'R. Lakshmi', text: 'checked out MacBook Pro M3 Lab Kit to Dr. Priya Raman' },
    ];
  }


  /* §4 STATE & STORAGE ──────────────────────────────────────────────────── */
  const KEYS = { assets: 'campusgrid.assets.v1', activity: 'campusgrid.activity.v1', prefs: 'campusgrid.prefs.v1', session: 'campusgrid.session.v1' };
  const store = {
    get(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: run in memory */ } },
  };
  const DEFAULT_PREFS = { dept: '', loanDays: 3, role: 'admin', inspector: false };

  const state = {
    assets:   store.get(KEYS.assets, null) || seedAssets(),
    activity: store.get(KEYS.activity, null) || seedActivity(),
    prefs:    Object.assign({}, DEFAULT_PREFS, store.get(KEYS.prefs, {})),
    view: 'overview',
    trail: [],                  // recently visited: { type: 'view'|'asset', id }
    drawer: null,               // { mode: 'detail'|'checkout'|'add', id, sub }
    filter: { status: 'all', category: 'all', q: '' },
    coMode: 'out',              // Quick Checkout tab: 'out' | 'in'
    co: null,                   // draft for the Quick Checkout form
    dco: null,                  // draft for the drawer check-out form
    add: null,                  // draft for the Add Asset form
    undo: [], redo: [],
  };
  if (!ROLES[state.prefs.role]) state.prefs.role = 'admin';

  const role = () => ROLES[state.prefs.role];
  const getAsset = (id) => state.assets.find((a) => a.id === id);
  const persist = () => { store.set(KEYS.assets, state.assets); store.set(KEYS.activity, state.activity); };
  const savePrefs = () => store.set(KEYS.prefs, state.prefs);
  const canReturn = (a) => role().canEdit || a.borrower === role().user;


  /* §5 UNDO ENGINE ──────────────────────────────────────────────────────────
     Every data change goes through commit(). It snapshots the data before and
     after the change, so undo/redo are just "restore that snapshot". This is
     simple, can't drift out of sync, and covers deletes as well as edits.   */
  const MAX_UNDO = 50;
  let pointerIsDown = false;
  let renderPending = false;
  const flushRender = () => { if (renderPending) { renderPending = false; renderAll(); } };
  const snapshot = () => ({ assets: clone(state.assets), activity: clone(state.activity) });
  const restore = (s) => { state.assets = clone(s.assets); state.activity = clone(s.activity); };

  function commit(label, mutate, toastHTML, kind) {
    const before = snapshot();
    if (mutate() === false) return false;
    state.undo.push({ label, before, after: snapshot() });
    if (state.undo.length > MAX_UNDO) state.undo.shift();
    state.redo = [];
    persist();
    // A blur-triggered save (e.g. editing a name, then clicking a button) must
    // not re-render the button out from under the click, so wait for pointerup.
    if (pointerIsDown) { renderPending = true; setTimeout(flushRender, 450); } else renderAll();
    toast(toastHTML || esc(label), { undo: true, kind: kind || 'success' });
    bumpDock();
    return true;
  }
  function undo() {
    const step = state.undo.pop();
    if (!step) { toast('Nothing left to undo.', { kind: 'undo', ms: 2500 }); return; }
    restore(step.before);
    state.redo.push(step);
    persist();
    if (state.drawer && state.drawer.id && !getAsset(state.drawer.id)) closeDrawer(true);
    renderAll();
    toast(`<strong>Undone:</strong> ${esc(step.label)}<small>${plural(state.undo.length, 'more step')} available</small>`, { kind: 'undo', redo: true });
    bumpDock();
  }
  function redo() {
    const step = state.redo.pop();
    if (!step) { toast('Nothing to redo.', { kind: 'undo', ms: 2500 }); return; }
    restore(step.after);
    state.undo.push(step);
    persist();
    if (state.drawer && state.drawer.id && !getAsset(state.drawer.id)) closeDrawer(true);
    renderAll();
    toast(`<strong>Redone:</strong> ${esc(step.label)}`, { undo: true });
    bumpDock();
  }


  /* §6 DOMAIN ACTIONS — each one is a single undoable step ─────────────── */
  function log(text) {
    state.activity.unshift({ id: uid(), t: Date.now(), who: role().user, text });
    state.activity = state.activity.slice(0, 60);
  }
  function hist(a, text) { a.history.unshift({ t: Date.now(), text: `${text} — ${role().user}` }); }

  function rememberDefaults(dept, loanDays) {
    // Memory auto-customisation: the next form starts where this one ended.
    state.prefs.dept = dept;
    if (loanDays) state.prefs.loanDays = loanDays;
    savePrefs();
  }

  function doCheckout(id, d, verb) {
    const a = getAsset(id);
    if (!a || a.status !== 'available') return false;
    verb = verb || 'Checked out';
    return commit(`${verb} ${a.name}`, () => {
      Object.assign(a, { status: 'out', borrower: d.borrower.trim(), dept: d.dept, issueDate: d.issueDate, dueDate: d.dueDate });
      const self = a.borrower === role().user;
      hist(a, `${verb} ${self ? '' : `to ${a.borrower}, `}due ${fmtDate(a.dueDate)}`);
      log(`${verb.toLowerCase()} ${a.name}${self ? ` until ${fmtDate(a.dueDate)}` : ` to ${a.borrower}`}`);
    }, `${verb} <strong>${esc(a.name)}</strong> to ${esc(d.borrower)}<small>Due back ${fmtDate(d.dueDate)} (${relDay(d.dueDate)})</small>`);
  }

  function doReserve(id) {
    // Faculty 1-click: borrower = you, department + duration = remembered defaults
    const r = role();
    const days = state.prefs.loanDays || 3;
    const dept = state.prefs.dept || r.homeDept;
    const ok = doCheckout(id, { borrower: r.user, dept, issueDate: today(), dueDate: addDays(today(), days) }, 'Reserved');
    if (ok) rememberDefaults(dept, days);
    return ok;
  }

  function doCheckin(id) {
    const a = getAsset(id);
    if (!a || a.status !== 'out' || !canReturn(a)) return false;
    const late = daysBetween(a.dueDate, today());
    return commit(`Checked in ${a.name}`, () => {
      hist(a, `Checked in from ${a.borrower}${late > 0 ? ` (${plural(late, 'day')} late)` : ''}`);
      log(`checked in ${a.name} from ${a.borrower}`);
      Object.assign(a, { status: 'available', borrower: '', dept: '', issueDate: '', dueDate: '' });
    }, `Checked in <strong>${esc(a.name)}</strong><small>${late > 0 ? `Returned ${plural(late, 'day')} late` : 'Returned on time'} · now available</small>`);
  }

  function doExtend(id, days) {
    const a = getAsset(id);
    if (!a || a.status !== 'out' || !role().canEdit) return false;
    const base = a.dueDate < today() ? today() : a.dueDate;
    const next = addDays(base, days);
    return commit(`Extended ${a.name}`, () => {
      a.dueDate = next;
      hist(a, `Loan extended to ${fmtDate(next)}`);
      log(`extended ${a.name} to ${fmtDate(next)}`);
    }, `Extended <strong>${esc(a.name)}</strong><small>Now due ${fmtDate(next)}</small>`);
  }

  function doSetStatus(id, status) {
    const a = getAsset(id);
    if (!a || !role().canEdit || a.status === status) return false;
    if (status === 'out') { openDrawer('checkout', id); return false; }   // needs a borrower first
    const from = STATE_META[a.status].label;
    const to = STATE_META[status].label;
    return commit(`Status of ${a.name} → ${to}`, () => {
      if (a.status === 'out') hist(a, `Checked in from ${a.borrower}`);
      Object.assign(a, { status, borrower: '', dept: '', issueDate: '', dueDate: '' });
      hist(a, `Status changed ${from} → ${to}`);
      log(`set ${a.name} to ${to.toLowerCase()}`);
    }, `<strong>${esc(a.name)}</strong> is now ${esc(to.toLowerCase())}`);
  }

  function doMove(id, loc) {
    const a = getAsset(id);
    if (!a || !role().canEdit || a.location === loc || !LOCATIONS[loc]) return false;
    const from = locShort(a.location);
    return commit(`Moved ${a.name} to ${locShort(loc)}`, () => {
      a.location = loc;
      hist(a, `Moved from ${from} to ${locShort(loc)}`);
      log(`moved ${a.name} to ${locShort(loc)}`);
    }, `Moved <strong>${esc(a.name)}</strong><small>${esc(from)} → ${esc(locShort(loc))}</small>`);
  }

  function doSetQty(id, qty) {
    const a = getAsset(id);
    qty = Math.max(1, Math.min(999, Math.round(qty)));
    if (!a || !role().canEdit || a.qty === qty) return false;
    const from = a.qty;
    return commit(`Quantity of ${a.name} ${from} → ${qty}`, () => {
      a.qty = qty;
      hist(a, `Quantity ${from} → ${qty}`);
    }, `<strong>${esc(a.name)}</strong> quantity ${from} → ${qty}`);
  }

  function doEditField(id, field, value) {
    const a = getAsset(id);
    const labels = { name: 'Name', serial: 'Serial number', notes: 'Notes' };
    value = String(value).trim();
    if (!a || !role().canEdit || !labels[field] || a[field] === value) return false;
    if (field === 'name' && !value) { toast('Name can’t be empty <small>NOT NULL — kept the previous name</small>', { kind: 'warn' }); renderDrawer(); return false; }
    return commit(`Edited ${labels[field].toLowerCase()} of ${a.name}`, () => {
      a[field] = value;
      hist(a, `${labels[field]} updated`);
    }, `Saved ${labels[field].toLowerCase()} <small>${esc(a.name)}</small>`);
  }

  function doLogMaintenance(id, note) {
    const a = getAsset(id);
    note = String(note || '').trim();
    if (!a || !role().canEdit || !note) return false;
    return commit(`Logged maintenance on ${a.name}`, () => {
      if (a.status === 'available') a.status = 'maint';
      hist(a, `Maintenance: ${note}`);
      log(`logged maintenance on ${a.name}`);
    }, `Maintenance logged <small>${esc(a.name)} is now under maintenance</small>`, 'warn');
  }

  function doAdd(d) {
    if (!role().canAdd) return false;
    const a = {
      id: 'a' + uid(), tag: d.tag, name: d.name.trim(), category: d.category, location: d.location,
      qty: d.qty, status: 'available', borrower: '', dept: '', issueDate: '', dueDate: '',
      serial: d.serial.trim(), notes: d.notes.trim(), history: [],
    };
    return commit(`Added ${a.name}`, () => {
      hist(a, `Registered at ${locShort(a.location)}`);
      state.assets.push(a);
      log(`added ${a.name} (${a.tag})`);
    }, `Added <strong>${esc(a.name)}</strong> <small>${esc(a.tag)} · ${esc(locShort(a.location))}</small>`) ? a : false;
  }

  function doDelete(id) {
    const a = getAsset(id);
    if (!a || !role().canDelete) return false;
    if (state.drawer && state.drawer.id === id) closeDrawer(true);
    return commit(`Decommissioned ${a.name}`, () => {
      state.assets = state.assets.filter((x) => x.id !== id);
      log(`decommissioned ${a.name} (${a.tag})`);
    }, `Decommissioned <strong>${esc(a.name)}</strong><small>Changed your mind? Undo restores it with its full history.</small>`, 'danger');
  }

  function doResetDemo() {
    return commit('Reset demo data', () => {
      state.assets = seedAssets();
      state.activity = seedActivity();
    }, 'Demo data restored <small>Undo brings your changes back</small>');
  }


  /* §7 DERIVED DATA ─────────────────────────────────────────────────────── */
  // Display state: 'available' | 'out' | 'due' | 'overdue' | 'maint'
  function stateOf(a) {
    if (a.status !== 'out') return a.status;
    const d = daysBetween(today(), a.dueDate);
    if (d < 0) return 'overdue';
    if (d <= 1) return 'due';
    return 'out';
  }
  const statusPill = (a) => { const s = stateOf(a); return `<span class="status status--${s}">${STATE_META[s].label}</span>`; };
  function dueText(a) {
    if (a.status !== 'out') return '';
    const n = daysBetween(today(), a.dueDate);
    if (n < 0) return `Overdue by ${plural(-n, 'day')}`;
    if (n === 0) return 'Due today';
    if (n === 1) return 'Due tomorrow';
    return `Due ${fmtDate(a.dueDate)}`;
  }
  function counts() {
    const c = { all: state.assets.length, available: 0, out: 0, due: 0, overdue: 0, maint: 0, units: 0 };
    state.assets.forEach((a) => { c[stateOf(a)]++; c.units += a.qty; });
    c.outAll = c.out + c.due + c.overdue;
    return c;
  }

  // Partitioned tags: any separator becomes "-", max four segments.
  function normalizeTag(raw) {
    let v = String(raw || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+/, '');
    const parts = v.split('-');
    if (parts.length > 4) v = parts.slice(0, 4).join('-');
    return v;
  }
  const TAG_RE = /^[A-Z]{2,4}-[A-Z0-9]{3,6}-[A-Z]{2,4}-\d{2,3}$/;
  function tagHTML(tag, extra) {
    const segs = String(tag).split('-').map((s) => `<span class="seg">${esc(s)}</span>`).join('<span class="sep">-</span>');
    return `<span class="tag ${extra || ''}" aria-label="Asset tag ${esc(String(tag).split('-').join(' '))}">${segs}</span>`;
  }
  function suggestTag(location, category) {
    const l = LOCATIONS[location], c = CATEGORIES[category];
    if (!l || !c) return '';
    const prefix = `${l.code}-${c}-`;
    let n = 1;
    while (state.assets.some((a) => a.tag === prefix + pad(n))) n++;
    return prefix + pad(n);
  }
  function nextFreeTag(tag) {
    const parts = tag.split('-');
    const base = parts.slice(0, 3).join('-');
    let n = parseInt(parts[3], 10) || 1;
    while (state.assets.some((a) => a.tag === `${base}-${pad(n)}`)) n++;
    return `${base}-${pad(n)}`;
  }

  // Asset lookup from free text: exact tag first, then a unique name match.
  function resolveAsset(q) {
    q = String(q || '').trim();
    if (!q) return null;
    const tag = normalizeTag(q);
    const exact = state.assets.find((a) => a.tag === tag);
    if (exact) return exact;
    const lower = q.toLowerCase();
    const hits = state.assets.filter((a) => a.name.toLowerCase().includes(lower) || a.tag.toLowerCase().endsWith(lower));
    return hits.length === 1 ? hits[0] : null;
  }
  function matchAssets(q, limit) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return [];
    const tq = normalizeTag(q).toLowerCase();
    const scored = state.assets.map((a) => {
      const L = LOCATIONS[a.location] || {};
      const name = a.name.toLowerCase(), tag = a.tag.toLowerCase();
      let s = 0;
      if (tag === tq) s = 120;
      else if (tag.startsWith(tq)) s = 100;
      else if (tq.length > 1 && tag.includes(tq)) s = 80;
      if (name.startsWith(q)) s = Math.max(s, 90);
      else if (name.split(/\s+/).some((w) => w.startsWith(q))) s = Math.max(s, 70);
      else if (name.includes(q)) s = Math.max(s, 55);
      const hay = [a.category, a.borrower, a.serial, L.room, L.spot, L.building].join(' ').toLowerCase();
      if (!s && hay.includes(q)) s = 35;
      return { a, s };
    }).filter((x) => x.s > 0).sort((x, y) => y.s - x.s || x.a.name.localeCompare(y.a.name));
    return scored.slice(0, limit || 8).map((x) => x.a);
  }


  /* §8 VALIDATION — database-style constraints, checked live ──────────── */
  // Each error: { c: constraint name, msg, fixes: [{label, field, value} | {label, action, id}] }
  function validateAsset(d) {
    const e = {};
    if (!d.name.trim()) e.name = { c: 'NOT NULL', msg: 'Give the asset a name people will recognise.' };
    if (!d.category) e.category = { c: 'NOT NULL', msg: 'Pick a category.' };
    if (!d.location) e.location = { c: 'NOT NULL', msg: 'Where does this asset live?' };
    if (!d.tag) {
      e.tag = { c: 'NOT NULL', msg: 'Every asset needs a tag.' };
      const s = suggestTag(d.location, d.category);
      if (s) e.tag.fixes = [{ label: `Use ${s}`, field: 'tag', value: s }];
    } else if (!TAG_RE.test(d.tag)) {
      e.tag = { c: 'CHECK', msg: 'Use DEPT-ROOM-TYPE-NUM, for example CS-LAB2-MAC-04.' };
      const s = suggestTag(d.location, d.category);
      if (s) e.tag.fixes = [{ label: `Use ${s}`, field: 'tag', value: s }];
    } else {
      const dup = state.assets.find((a) => a.tag === d.tag);
      if (dup) {
        const free = nextFreeTag(d.tag);
        e.tag = { c: 'UNIQUE', msg: `${d.tag} already belongs to “${dup.name}”.`, fixes: [{ label: `Use ${free}`, field: 'tag', value: free }] };
      }
    }
    if (!(d.qty >= 1)) e.qty = { c: 'CHECK', msg: 'Quantity must be at least 1.', fixes: [{ label: 'Set to 1', field: 'qty', value: '1' }] };
    return e;
  }

  function validateCheckout(d, fixedId) {
    const e = {};
    const a = fixedId ? getAsset(fixedId) : resolveAsset(d.assetQuery);
    if (!fixedId) {
      const q = d.assetQuery.trim();
      if (!q) {
        e.asset = { c: 'NOT NULL', msg: 'Scan or type an asset tag (or part of its name).' };
      } else if (!a) {
        const near = matchAssets(q, 3).filter((x) => x.status === 'available');
        e.asset = { c: 'REFERENCES', msg: `No single asset matches “${q}”.`, fixes: near.map((x) => ({ label: x.tag, field: 'asset', value: x.tag })) };
      }
    }
    if (a && a.status !== 'available') {
      const alt = state.assets.filter((x) => x.status === 'available' && x.category === a.category && x.id !== a.id).slice(0, 2);
      e.asset = a.status === 'out'
        ? { c: 'CHECK', msg: `Already checked out to ${a.borrower} until ${fmtDate(a.dueDate)}.`, fixes: (canReturn(a) ? [{ label: 'Check it in instead', action: 'checkin', id: a.id }] : []).concat(alt.map((x) => ({ label: x.tag, field: 'asset', value: x.tag }))) }
        : { c: 'CHECK', msg: 'Under maintenance — it can’t be lent out right now.', fixes: alt.map((x) => ({ label: x.tag, field: 'asset', value: x.tag })) };
    }
    if (!d.borrower.trim()) e.borrower = { c: 'NOT NULL', msg: 'Who is taking it?' };
    if (!d.dept) e.dept = { c: 'NOT NULL', msg: 'Choose the borrowing department.' };
    if (!d.issueDate) e.issue = { c: 'NOT NULL', msg: 'Issue date is required.' };
    if (!d.dueDate) e.due = { c: 'NOT NULL', msg: 'Return date is required.' };
    else if (d.issueDate && d.dueDate <= d.issueDate) {
      const fix = addDays(d.issueDate, d.loanDays || state.prefs.loanDays || 3);
      e.due = { c: 'CHECK', msg: 'Return date must be after the issue date.', fixes: [{ label: `Set to ${fmtDate(fix)}`, field: 'due', value: fix }] };
    }
    return { errors: e, asset: a };
  }

  function errHTML(err) {
    const fixes = (err.fixes || []).map((f) => f.action
      ? `<button type="button" class="link-btn fix-btn" data-fix-action="${f.action}" data-id="${f.id}">${esc(f.label)}</button>`
      : `<button type="button" class="link-btn fix-btn" data-fix-field="${f.field}" data-fix-value="${esc(f.value)}">${esc(f.label)}</button>`).join(' ');
    return `<span class="err-msg">${icon('alert')}<span><b>${esc(err.c)}</b> · ${esc(err.msg)}${fixes ? ' ' + fixes : ''}</span></span>`;
  }

  // Builds a labelled field. `constraints` are shown as SQL-style chips.
  function fieldHTML(o) {
    const cons = (o.constraints || []).map((c) => `<span class="constraint" data-c="${c}">${c}</span>`).join('');
    return `<div class="field ${o.span ? 'span-2' : ''}" data-field="${o.key}" ${o.principle ? `data-principle="${o.principle}"` : ''}>
      <label class="field-label" for="${o.id}">${o.label}${cons}${o.extra || ''}</label>
      ${o.control}
      <div class="field-msg" id="${o.id}-msg" aria-live="polite">${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</div>
    </div>`;
  }

  // Applies errors to an already-rendered form without re-rendering inputs,
  // so the caret and focus never jump while the user is typing.
  function applyErrors(root, errors, show, hints) {
    $$('[data-field]', root).forEach((f) => {
      const key = f.dataset.field;
      const err = errors[key];
      const visible = err && show(key, err);
      f.classList.toggle('is-invalid', !!visible);
      $$('.constraint', f).forEach((c) => c.classList.toggle('is-broken', !!visible && c.dataset.c === err.c));
      const msg = $('.field-msg', f);
      const input = $('input, select, textarea', f);
      if (input) input.setAttribute('aria-invalid', visible ? 'true' : 'false');
      setHTML(msg, visible ? errHTML(err) : (hints && hints[key]) || '');
    });
  }


  /* §9 NAVIGATION — views, breadcrumb ("Where am I?"), trail ("Where have I
        been?"). The tabs answer "Where else can I go?". ─────────────────── */
  const VIEW_ICON = { overview: 'overview', map: 'map', inventory: 'list', checkout: 'bolt' };
  const shortName = (s, n) => (s.length > (n || 26) ? s.slice(0, (n || 26) - 1) + '…' : s);

  function pushTrail(entry) {
    state.trail = state.trail.filter((x) => !(x.type === entry.type && x.id === entry.id));
    state.trail.unshift(entry);
    state.trail = state.trail.slice(0, 8);
  }
  const currentPlace = () => (state.drawer && state.drawer.mode !== 'add' && state.drawer.id
    ? { type: 'asset', id: state.drawer.id } : { type: 'view', id: state.view });

  function go(view, opts) {
    opts = opts || {};
    if (!VIEWS[view]) view = 'overview';
    const changed = state.view !== view;
    state.view = view;
    pushTrail({ type: 'view', id: view });
    $$('.view').forEach((s) => { s.hidden = s.dataset.view !== view; });
    $$('.tab, .bb-item').forEach((b) => b.setAttribute('aria-current', b.dataset.nav === view ? 'page' : 'false'));
    renderView(view);
    renderSignposts();
    decorate();
    if (location.hash.slice(1) !== view) { try { history.replaceState(null, '', '#' + view); } catch (e) { /* file:// in some browsers */ } }
    if (changed && !opts.keepScroll) window.scrollTo(0, 0);
    if (view === 'checkout' && opts.focus !== false) focusFirst($('#view-checkout'));
  }

  function focusFirst(root) {
    if (!root) return;
    const el = $('[data-autofocus]', root) || $('input:not([type=hidden]):not([disabled]), select, textarea', root);
    if (el) requestAnimationFrame(() => el.focus({ preventScroll: window.innerWidth < 720 }));
  }

  function renderSignposts() {
    const v = VIEWS[state.view];
    const dr = state.drawer;
    const crumbs = ['<li><button type="button" data-nav="overview">CampusGrid</button></li>'];
    if (!dr) {
      crumbs.push(`<li><span aria-current="page">${v.title}</span></li>`);
    } else {
      crumbs.push(`<li><button type="button" data-crumb-close>${v.title}</button></li>`);
      if (dr.mode === 'add') {
        crumbs.push('<li><span aria-current="page">New asset</span></li>');
      } else {
        const a = getAsset(dr.id);
        if (a) {
          const L = LOCATIONS[a.location] || {};
          crumbs.push(`<li><button type="button" data-nav="map">${esc(L.room || 'Location')}</button></li>`);
          if (dr.mode === 'checkout') {
            crumbs.push(`<li><button type="button" data-open="${a.id}">${tagHTML(a.tag)}</button></li>`);
            crumbs.push('<li><span aria-current="page">Check out</span></li>');
          } else {
            crumbs.push(`<li><span aria-current="page">${tagHTML(a.tag)}</span></li>`);
          }
        }
      }
    }
    $('#breadcrumbs').innerHTML = crumbs.join('');

    const cur = currentPlace();
    const items = state.trail
      .filter((x) => !(x.type === cur.type && x.id === cur.id))
      .filter((x) => x.type === 'view' || getAsset(x.id))
      .slice(0, 5);
    $('#trail').innerHTML = items.length
      ? items.map((x) => (x.type === 'view'
        ? `<button type="button" class="trail-chip" data-nav="${x.id}">${icon(VIEW_ICON[x.id])}${VIEWS[x.id].title}</button>`
        : `<button type="button" class="trail-chip" data-open="${x.id}">${icon('pin')}${esc(shortName(getAsset(x.id).name, 24))}</button>`)).join('')
      : '<span class="trail-empty">Places you visit will appear here</span>';
  }

  function updateTabCounts() {
    const n = counts().overdue;
    $$('.tab[data-nav="inventory"], .bb-item[data-nav="inventory"]').forEach((b) => {
      let badge = $('.tab-count', b);
      if (!n) { if (badge) badge.remove(); return; }
      if (!badge) { badge = document.createElement('span'); badge.className = 'tab-count'; b.appendChild(badge); }
      badge.textContent = n;
      badge.title = `${plural(n, 'item')} overdue`;
    });
  }

  const viewHead = (key, title, sub, actions) => `
    <div class="view-head">
      <div>
        <p class="eyebrow">${VIEWS[key].n} — ${VIEWS[key].title}</p>
        <h1 class="page-title">${title}</h1>
        ${sub ? `<p class="page-sub">${sub}</p>` : ''}
      </div>
      ${actions ? `<div class="view-actions">${actions}</div>` : ''}
    </div>
    <div class="inspector-banner" data-banner>${icon('inspect')}<span></span></div>`;

  function renderView(view) {
    ({ overview: renderOverview, map: renderMap, inventory: renderInventory, checkout: renderCheckout })[view]();
  }

  // Re-render everything that depends on data, keeping focus + caret in place.
  function renderAll() {
    const ae = document.activeElement;
    const fid = ae && ae.id && ae !== document.body ? ae.id : null;
    let sel = null;
    try { sel = fid && ae.selectionStart != null ? [ae.selectionStart, ae.selectionEnd] : null; } catch (e) { sel = null; }
    renderView(state.view);
    if (state.drawer) renderDrawer();
    renderSignposts();
    updateTabCounts();
    updateDock();
    decorate();
    if (fid) {
      const el = document.getElementById(fid);
      if (el && el !== document.activeElement) {
        el.focus({ preventScroll: true });
        if (sel) { try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text input */ } }
      }
    }
  }


  /* §10 VIEW: OVERVIEW ─────────────────────────────────────────────────── */
  const MIX_COLORS = { available: '#15803D', out: '#52525B', due: '#E1A75A', overdue: '#B91C1C', maint: '#B45309' };

  function auditChecks() {
    const A = state.assets;
    const seen = {};
    A.forEach((a) => { seen[a.tag] = (seen[a.tag] || 0) + 1; });
    const dups = Object.keys(seen).filter((t) => seen[t] > 1);
    const missing = A.filter((a) => !a.name || !a.tag || !a.category || !a.location);
    const badTag = A.filter((a) => !TAG_RE.test(a.tag));
    const loans = A.filter((a) => a.status === 'out');
    const badDates = loans.filter((a) => !(a.dueDate > a.issueDate));
    const noBorrower = loans.filter((a) => !a.borrower);
    const badQty = A.filter((a) => !(a.qty >= 1));
    return [
      { c: 'UNIQUE', label: 'Asset tags are unique', ok: !dups.length, detail: dups.length ? `Duplicates: ${dups.join(', ')}` : `${plural(A.length, 'tag')}, no collisions` },
      { c: 'NOT NULL', label: 'Required fields are filled', ok: !missing.length, detail: missing.length ? `${missing.length} incomplete record(s)` : 'Name, tag, category and location on every record' },
      { c: 'CHECK', label: 'Tags follow DEPT-ROOM-TYPE-NUM', ok: !badTag.length, detail: badTag.length ? badTag.map((a) => a.tag).join(', ') : 'All tags are well-formed' },
      { c: 'CHECK', label: 'Return date is after issue date', ok: !badDates.length, detail: `${plural(loans.length, 'active loan')} checked` },
      { c: 'REFERENCES', label: 'Every loan has a borrower', ok: !noBorrower.length, detail: noBorrower.length ? `${noBorrower.length} orphan loan(s)` : 'No orphan loans' },
      { c: 'CHECK', label: 'Quantity is at least 1', ok: !badQty.length, detail: `${counts().units} units in total` },
    ];
  }

  function renderOverview() {
    const c = counts();
    const r = role();
    const h = new Date().getHours();
    const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    const rooms = new Set(state.assets.map((a) => (LOCATIONS[a.location] || {}).room)).size;

    const kpi = (key, cls, label, value, foot, hot) => `
      <button type="button" class="kpi ${cls}" data-filter-status="${key}" aria-label="${label}: ${value}. Open in inventory">
        <span class="kpi-label">${label}</span>
        <span class="kpi-value ${hot ? 'is-hot' : ''}">${value}</span>
        <span class="kpi-foot">${foot} ${icon('chevron')}</span>
      </button>`;

    const proj = getAsset('a1') || state.assets.find((a) => a.category === 'Projector');
    const projOk = proj && proj.status === 'available';
    const days = state.prefs.loanDays || 3;
    const personas = [
      { name: 'Karthik M.', role: 'Lab Assistant · Technician', av: 'KM', cls: 'avatar--green', tasks: [
        { label: 'Check out equipment', attrs: 'data-nav="checkout" data-co-mode-set="out"', ico: 'out' },
        { label: 'Check in a returned item', attrs: 'data-nav="checkout" data-co-mode-set="in"', ico: 'in' },
        { label: 'Locate an asset on the lab map', attrs: 'data-nav="map"', ico: 'map' },
        { label: 'Log maintenance on an asset…', attrs: 'data-filter-status="all"', ico: 'wrench', possible: true },
      ] },
      { name: 'Dr. Ananya Iyer', role: 'Faculty Member', av: 'AI', cls: 'avatar--amber', tasks: [
        proj ? { label: projOk ? `Reserve the podium projector · ${days}d` : `Podium projector: ${STATE_META[stateOf(proj)].label.toLowerCase()}`, attrs: `data-action="reserve" data-id="${proj.id}"`, ico: 'bolt', disabled: !projOk } : null,
        { label: 'Browse what’s available now', attrs: 'data-filter-status="available"', ico: 'list' },
        { label: 'Reserve with custom dates…', attrs: 'data-nav="checkout" data-co-mode-set="out"', ico: 'clock', possible: true },
      ].filter(Boolean) },
      { name: 'Dr. N. Ramesh', role: 'Department Admin · HoD Office', av: 'NR', cls: '', tasks: [
        { label: c.overdue ? `Review ${plural(c.overdue, 'overdue item')}` : 'Review loans (none overdue)', attrs: `data-filter-status="${c.overdue ? 'overdue' : 'out'}"`, ico: 'alert' },
        { label: 'Audit data integrity', attrs: 'data-scroll="audit"', ico: 'shield' },
        r.canAdd
          ? { label: 'Register a new asset…', attrs: 'data-action="add"', ico: 'plus', possible: true }
          : { label: 'Register a new asset (Admin only)', attrs: '', ico: 'lock', possible: true, disabled: true },
      ] },
    ];

    const order = { overdue: 0, due: 1, maint: 2 };
    const attn = state.assets.filter((a) => order[stateOf(a)] != null).sort((x, y) => order[stateOf(x)] - order[stateOf(y)]);
    const attnAction = (a) => {
      if (a.status === 'out' && canReturn(a)) return `<button type="button" class="btn btn-sm" data-action="checkin" data-id="${a.id}">${icon('in')}Check in</button>`;
      if (a.status === 'maint' && r.canEdit) return `<button type="button" class="btn btn-sm" data-action="fixed" data-id="${a.id}">${icon('check')}Mark fixed</button>`;
      return `<button type="button" class="btn btn-sm btn-ghost" data-open="${a.id}">View</button>`;
    };

    const mix = ['available', 'out', 'due', 'overdue', 'maint'].filter((k) => c[k]);
    const audit = auditChecks();
    const failing = audit.filter((x) => !x.ok).length;

    $('#view-overview').innerHTML = `
      ${viewHead('overview', `${greet}, ${esc(r.user)}`, 'Everything the department owns, at a glance. Every number is also a shortcut into the filtered list.',
        r.canAdd ? `<button type="button" class="btn" data-nav="map">${icon('map')}Open lab map</button><button type="button" class="btn btn-primary" data-action="add">${icon('plus')}Add asset</button>`
                 : `<button type="button" class="btn btn-primary" data-filter-status="available">${icon('bolt')}Find something to borrow</button>`)}

      <div class="kpis" data-principle="overview">
        ${kpi('all', '', 'Total assets', c.all, `${c.units} units · ${plural(rooms, 'room')}`)}
        ${kpi('out', 'kpi--out', 'Checked out', c.outAll, c.due ? `${c.due} due within a day` : 'none due today')}
        ${kpi('maint', 'kpi--maint', 'Under maintenance', c.maint, c.maint ? 'awaiting repair' : 'all in service', c.maint > 0)}
        ${kpi('overdue', 'kpi--overdue', 'Overdue', c.overdue, c.overdue ? 'needs follow-up' : 'everything on time', c.overdue > 0)}
      </div>

      <div class="ov-grid">
        <div class="ov-col">
          <section class="panel" data-principle="probable">
            <div class="panel-head"><div><p class="eyebrow">Design for the probable</p><h2>Start a common task</h2></div>
              <span class="hint">Runs as ${esc(r.user)}</span></div>
            <div class="panel-body personas">
              ${personas.map((p) => `
                <div class="persona">
                  <div class="persona-head"><span class="avatar ${p.cls}">${p.av}</span><div><div class="persona-name">${p.name}</div><div class="persona-role">${p.role}</div></div></div>
                  <div class="task-list">${p.tasks.map((t) => `<button type="button" class="task-btn ${t.possible ? 'is-possible' : ''}" ${t.attrs} ${t.disabled ? 'disabled' : ''}><span>${esc(t.label)}</span>${icon(t.ico)}</button>`).join('')}</div>
                </div>`).join('')}
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><div><p class="eyebrow">Needs attention</p><h2>${attn.length ? plural(attn.length, 'item') : 'All clear'}</h2></div>
              <button type="button" class="btn btn-sm btn-ghost" data-filter-status="all">See inventory ${icon('chevron')}</button></div>
            <div class="panel-body attn-list">
              ${attn.length ? attn.map((a) => `
                <div class="attn-item">
                  <div class="attn-main">
                    <div class="attn-title"><button type="button" data-open="${a.id}">${esc(a.name)}</button>${statusPill(a)}</div>
                    <div class="attn-meta">${tagHTML(a.tag)}<span>${a.status === 'out' ? `${esc(a.borrower)} · ${dueText(a)}` : esc(shortName(a.notes || 'No notes', 60))}</span></div>
                  </div>
                  ${attnAction(a)}
                </div>`).join('') : '<div class="empty-state"><strong>Nothing overdue or under repair.</strong>Enjoy the quiet.</div>'}
            </div>
          </section>
        </div>

        <div class="ov-col">
          <section class="panel" id="audit" data-principle="integrity">
            <div class="panel-head"><div><p class="eyebrow">Status mix &amp; integrity</p><h2>${failing ? `${plural(failing, 'check')} failing` : 'All integrity checks pass'}</h2></div></div>
            <div class="panel-body">
              <div class="mix-bar" role="img" aria-label="${mix.map((k) => `${c[k]} ${STATE_META[k].label}`).join(', ')}">
                ${mix.map((k) => `<span style="flex:${c[k]};background:${MIX_COLORS[k]}" title="${STATE_META[k].label}: ${c[k]}"></span>`).join('')}
              </div>
              <ul class="mix-legend">${['available', 'out', 'due', 'overdue', 'maint'].map((k) => `<li><span class="dot" style="background:${MIX_COLORS[k]}"></span>${STATE_META[k].label} <b>${c[k]}</b></li>`).join('')}</ul>
              <ul class="audit-list" style="margin-top:14px">
                ${audit.map((x) => `
                  <li class="audit-item ${x.ok ? '' : 'is-fail'}">
                    <span class="audit-icon">${icon(x.ok ? 'check' : 'alert')}</span>
                    <span class="audit-text">${x.label}<small>${esc(x.detail)}</small></span>
                    <span class="constraint">${x.c}</span>
                  </li>`).join('')}
              </ul>
            </div>
          </section>

          <section class="panel" data-principle="closure">
            <div class="panel-head"><div><p class="eyebrow">Audit trail</p><h2>Recent activity</h2></div></div>
            <div class="panel-body">
              <ol class="activity">${state.activity.slice(0, 7).map((x) => `<li><time>${fmtStamp(x.t)}</time><span><span class="who">${esc(x.who)}</span> ${esc(x.text)}</span></li>`).join('') || '<li><span class="muted">No activity yet.</span></li>'}</ol>
            </div>
          </section>
        </div>
      </div>`;
  }


  /* §11 VIEW: SPATIAL LAB MAP — natural mapping of CS Lab 2 ─────────────── */
  function tileHTML(a) {
    const s = stateOf(a);
    const sel = state.drawer && state.drawer.id === a.id;
    const drag = role().canEdit ? `draggable="true" data-drag="${a.id}"` : '';
    return `<button type="button" class="asset-tile st-${s} ${sel ? 'is-selected' : ''}" id="tile-${a.id}" data-open="${a.id}" ${drag}
              aria-label="${esc(a.name)}, ${STATE_META[s].label}, tag ${esc(a.tag)}" title="${esc(a.name)} — ${esc(a.tag)}">
      <span class="tile-ico">${CATEGORIES[a.category] || 'GEN'}</span>
      <span class="tile-name">${esc(a.name)}</span>
      <span class="tile-sub"><span class="tile-flag">${STATE_META[s].label}</span>${a.qty > 1 ? `<span>×${a.qty}</span>` : ''}<span class="mono">${esc(a.tag.split('-').slice(-2).join('-'))}</span></span>
    </button>`;
  }

  function renderMap() {
    const r = role();
    const zone = (loc, cls, label) => {
      const items = state.assets.filter((a) => a.location === loc);
      return `<div class="zone ${cls}" data-zone="${loc}" role="group" aria-label="${label}, ${plural(items.length, 'asset')}">
        <div class="zone-label"><span>${label}</span><small>${items.length ? plural(items.length, 'asset') : ''}</small></div>
        <div class="zone-assets">${items.length ? items.map(tileHTML).join('') : `<span class="zone-empty">${r.canEdit ? 'Empty — drag an asset here' : 'Empty'}</span>`}</div>
      </div>`;
    };
    const others = Object.keys(LOCATIONS).filter((k) => !LOCATIONS[k].map);

    $('#view-map').innerHTML = `
      ${viewHead('map', 'CS Lab 2, as you see it from the door', 'The plan mirrors the real room: whiteboard and podium at the front, benches A → C going back, server rack on the right wall. Click any tile for details.', '')}
      <div class="map-layout">
        <section class="panel room-panel" data-principle="natural-mapping">
          <div class="room-head">
            <div class="room-path">${icon('pin')}CSE Block <span>/</span> 3rd Floor <span>/</span> <strong>CS Lab 2</strong></div>
            <div class="legend" aria-label="Legend">
              <span><i class="dot--available"></i>Available</span><span><i class="dot--out"></i>Checked out</span>
              <span><i class="dot--maint"></i>Maintenance / due soon</span><span><i class="dot--overdue"></i>Overdue</span>
            </div>
          </div>
          <div class="room" id="room">
            <div class="room-board">Whiteboard · front of room</div>
            ${zone('lab2-podium', 'zone--podium', 'Podium')}
            ${zone('lab2-rack', 'zone--rack', 'Server Rack')}
            ${zone('lab2-bench-a', 'zone--bench zone--a', 'Bench A')}
            ${zone('lab2-bench-b', 'zone--bench zone--b', 'Bench B')}
            ${zone('lab2-bench-c', 'zone--bench zone--c', 'Bench C')}
            ${zone('lab2-store', 'zone--store', 'Storage Cabinet')}
            <span class="door" aria-hidden="true"></span>
            <span class="door-label">${icon('in')}Entrance — you walk in here, facing the front</span>
          </div>
          <div class="map-note">${icon('drag')}<span>${r.canEdit
            ? `Drag a tile to another bench, the rack or the cabinet to record that it physically moved. ${MOD}+Z puts it back.`
            : 'Click any tile to see details or reserve it. Moving assets is limited to Lab Admins.'}</span></div>
        </section>

        <aside class="panel elsewhere" aria-label="Assets in other rooms">
          <div class="panel-head"><div><p class="eyebrow">Elsewhere on campus</p><h2>Other rooms</h2></div></div>
          ${others.map((k) => {
            const L = LOCATIONS[k];
            const items = state.assets.filter((a) => a.location === k);
            return `<div class="loc-card" data-zone="${k}">
              <div class="loc-path">${icon('pin')}${L.building} / ${L.floor} / <strong>${L.room}</strong></div>
              <div class="zone-assets">${items.length ? items.map(tileHTML).join('') : '<span class="zone-empty">No assets here</span>'}</div>
            </div>`;
          }).join('')}
        </aside>
      </div>`;
  }


  /* §12 VIEW: ASSET INVENTORY — input and output in the same place ─────── */
  function filteredAssets() {
    const f = state.filter;
    const q = f.q.trim().toLowerCase();
    const hits = q ? new Set(matchAssets(q, 999).map((a) => a.id)) : null;
    return state.assets.filter((a) => {
      const s = stateOf(a);
      if (f.status === 'available' && s !== 'available') return false;
      if (f.status === 'out' && a.status !== 'out') return false;
      if (f.status === 'maint' && s !== 'maint') return false;
      if (f.status === 'overdue' && s !== 'overdue') return false;
      if (f.category !== 'all' && a.category !== f.category) return false;
      if (hits && !hits.has(a.id)) return false;
      return true;
    });
  }

  function primaryAction(a) {
    const r = role();
    if (a.status === 'available') {
      return r.canEdit
        ? `<button type="button" class="btn btn-sm" data-action="checkout" data-id="${a.id}">${icon('out')}Check out</button>`
        : `<button type="button" class="btn btn-sm btn-green" data-action="reserve" data-id="${a.id}" title="Uses your saved department and loan length">${icon('bolt')}Reserve</button>`;
    }
    if (a.status === 'out') {
      return canReturn(a)
        ? `<button type="button" class="btn btn-sm" data-action="checkin" data-id="${a.id}">${icon('in')}${r.canEdit ? 'Check in' : 'Return'}</button>`
        : `<span class="locked-hint">${icon('clock')}Back ${fmtDate(a.dueDate)}</span>`;
    }
    return r.canEdit
      ? `<button type="button" class="btn btn-sm" data-action="fixed" data-id="${a.id}">${icon('check')}Mark fixed</button>`
      : `<span class="locked-hint">${icon('wrench')}In repair</span>`;
  }

  function rowHTML(a, first) {
    const r = role();
    const s = stateOf(a);
    const sel = state.drawer && state.drawer.id === a.id;
    const p = (key) => (first ? `data-principle="${key}"` : '');
    const statusCell = r.canEdit
      ? `<select class="inline-select st-${a.status}" id="st-${a.id}" data-inline-status="${a.id}" aria-label="Status of ${esc(a.name)}">
          <option value="available" ${a.status === 'available' ? 'selected' : ''}>Available</option>
          <option value="out" ${a.status === 'out' ? 'selected' : ''}>${a.status === 'out' ? 'Checked out' : 'Check out…'}</option>
          <option value="maint" ${a.status === 'maint' ? 'selected' : ''}>Maintenance</option>
        </select>`
      : statusPill(a);
    const locCell = r.canEdit
      ? `<select class="inline-select loc" id="loc-${a.id}" data-inline-loc="${a.id}" aria-label="Location of ${esc(a.name)}">
          ${Object.keys(LOCATIONS).map((k) => `<option value="${k}" ${k === a.location ? 'selected' : ''}>${esc(locShort(k))}</option>`).join('')}
        </select>`
      : `<span>${esc(locShort(a.location))}</span>`;
    const qtyCell = r.canEdit
      ? `<div class="stepper" role="group" aria-label="Quantity of ${esc(a.name)}">
          <button type="button" id="qm-${a.id}" data-qty="${a.id}" data-delta="-1" aria-label="Decrease quantity" ${a.qty <= 1 ? 'disabled' : ''}>${icon('minus')}</button>
          <output aria-live="polite">${a.qty}</output>
          <button type="button" id="qp-${a.id}" data-qty="${a.id}" data-delta="1" aria-label="Increase quantity">${icon('plus')}</button>
        </div>`
      : `<span class="mono">${a.qty}</span>`;
    const borrower = a.status === 'out'
      ? `<div class="row-borrower">${esc(a.borrower)}<small class="${s === 'overdue' ? 'is-overdue' : s === 'due' ? 'is-due' : ''}">${dueText(a)}</small></div>`
      : '<span class="muted">—</span>';
    return `<tr data-id="${a.id}" class="${sel ? 'is-selected' : ''}">
      <td class="td-name" data-label="Asset"><button type="button" class="row-name" data-open="${a.id}">${esc(a.name)}</button><span class="row-cat">${esc(a.category)}${a.serial ? ` · ${esc(a.serial)}` : ''}</span><span class="row-tag">${tagHTML(a.tag)}</span></td>
      <td data-label="Asset tag" ${p('partition')}>${tagHTML(a.tag)}</td>
      <td data-label="Status" ${r.canEdit ? p('inline-edit') : ''}>${statusCell}</td>
      <td data-label="Location">${locCell}</td>
      <td data-label="Qty">${qtyCell}</td>
      <td data-label="Borrower · due">${borrower}</td>
      <td class="td-actions" ${!r.canEdit ? p('secure-default') : ''}><div class="row-actions">${primaryAction(a)}<button type="button" class="icon-btn" data-open="${a.id}" aria-label="Open details for ${esc(a.name)}" title="Details">${icon('chevron')}</button></div></td>
    </tr>`;
  }

  function renderInventory() {
    const c = counts();
    const r = role();
    const f = state.filter;
    const chip = (key, label, n, dot) => `<button type="button" class="chip" data-status-chip="${key}" aria-pressed="${f.status === key}">${dot ? `<span class="dot dot--${dot}"></span>` : ''}${label}<span class="count">${n}</span></button>`;
    $('#view-inventory').innerHTML = `
      ${viewHead('inventory', 'Asset Inventory',
        r.canEdit ? 'Change status, location and quantity right in the row. Every change can be undone.' : 'Faculty view: read-only details, one-click reservations for anything available.',
        r.canAdd ? `<button type="button" class="btn btn-primary" data-action="add">${icon('plus')}Add asset</button>` : '')}
      <div class="toolbar">
        <div class="chips" role="group" aria-label="Filter by status" data-principle="affordance">
          ${chip('all', 'All', c.all)}${chip('available', 'Available', c.available, 'available')}${chip('out', 'Checked out', c.outAll, 'out')}${chip('maint', 'Maintenance', c.maint, 'maint')}${chip('overdue', 'Overdue', c.overdue, 'overdue')}
        </div>
        <div class="toolbar-right">
          <label class="sr-only" for="invFilter">Filter this list</label>
          <input class="input" id="invFilter" type="search" placeholder="Filter this list…" value="${esc(f.q)}" autocomplete="off">
          <label class="sr-only" for="invCategory">Category</label>
          <select class="select" id="invCategory"><option value="all">All categories</option>${Object.keys(CATEGORIES).map((k) => `<option ${f.category === k ? 'selected' : ''}>${k}</option>`).join('')}</select>
        </div>
      </div>
      <div class="panel table-wrap">
        <table class="inv">
          <thead><tr><th scope="col">Asset</th><th scope="col">Asset tag</th><th scope="col">Status</th><th scope="col">Location</th><th scope="col">Qty</th><th scope="col">Borrower · due</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody id="invBody"></tbody>
        </table>
        <div id="invEmpty" class="empty-state" hidden><strong>No assets match these filters.</strong><button type="button" class="link-btn" data-reset-filters>Show everything</button></div>
      </div>`;
    renderInvRows();
  }

  function renderInvRows() {
    const body = $('#invBody');
    if (!body) return;
    const list = filteredAssets();
    body.innerHTML = list.map((a, i) => rowHTML(a, i === 0)).join('');
    $('#invEmpty').hidden = list.length > 0;
  }

  function flashRow(id) {
    const tr = $(`#invBody tr[data-id="${id}"]`);
    if (tr) { tr.classList.remove('is-flash'); void tr.offsetWidth; tr.classList.add('is-flash'); }
  }


  /* §13 VIEW: QUICK CHECKOUT — smart defaults, live constraints ────────── */
  function newDraft() {
    const r = role();
    const days = state.prefs.loanDays || 3;
    return {
      assetQuery: '', borrower: r.canEdit ? '' : r.user, dept: state.prefs.dept || '',
      issueDate: today(), loanDays: days, dueDate: addDays(today(), days),
      dueTouched: false, touched: {}, submitted: false,
    };
  }
  const draftFor = (px) => (px === 'co' ? state.co : state.dco);
  const rememberedHint = () => (state.prefs.dept
    ? `<span class="remembered">${icon('check')}Remembered from your last checkout <button type="button" class="link-btn" data-forget>Forget</button></span>`
    : '<span class="hint">We’ll remember this for next time.</span>');

  function checkoutFieldsHTML(px, d, fixedId) {
    const r = role();
    const out = [];
    if (!fixedId) {
      out.push(fieldHTML({
        key: 'asset', id: `${px}-asset`, label: 'Asset tag or name', constraints: ['NOT NULL', 'REFERENCES', 'CHECK'], span: true, principle: 'autofocus',
        control: `<input class="input mono" id="${px}-asset" data-draft="${px}" data-k="assetQuery" value="${esc(d.assetQuery)}"
                   placeholder="Scan or type — e.g. CS-LAB2-PRJ-01 or “projector”" autocomplete="off" spellcheck="false" data-autofocus>
                  <div id="${px}-resolve"></div>`,
      }));
    }
    out.push(fieldHTML({
      key: 'borrower', id: `${px}-borrower`, label: 'Borrower', constraints: ['NOT NULL'], principle: fixedId ? 'autofocus' : '',
      control: `<input class="input" id="${px}-borrower" data-draft="${px}" data-k="borrower" value="${esc(d.borrower)}" placeholder="Full name" autocomplete="off" ${fixedId ? 'data-autofocus' : ''}>`,
      hint: r.canEdit ? '' : '<span class="hint">Pre-filled with your name</span>',
    }));
    out.push(fieldHTML({
      key: 'dept', id: `${px}-dept`, label: 'Department', constraints: ['NOT NULL'], principle: 'memory',
      control: `<select class="select" id="${px}-dept" data-draft="${px}" data-k="dept"><option value="">Choose department…</option>${DEPARTMENTS.map((x) => `<option ${x === d.dept ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`,
      hint: rememberedHint(),
    }));
    out.push(fieldHTML({
      key: 'issue', id: `${px}-issue`, label: 'Issue date', constraints: ['NOT NULL'],
      control: `<input type="date" class="input" id="${px}-issue" data-draft="${px}" data-k="issueDate" value="${d.issueDate}">`,
    }));
    out.push(`<div class="field" data-field="duration">
        <span class="field-label">Loan duration</span>
        <div class="duration-chips" role="group" aria-label="Loan duration">
          ${DURATIONS.map((n) => `<button type="button" class="chip" data-duration="${n}" aria-pressed="${!d.dueTouched && d.loanDays === n}">${n === 1 ? '1 day' : n + ' days'}</button>`).join('')}
        </div>
        <div class="field-msg"></div>
      </div>`);
    out.push(fieldHTML({
      key: 'due', id: `${px}-due`, label: 'Return by', constraints: ['NOT NULL', 'CHECK'],
      control: `<input type="date" class="input" id="${px}-due" data-draft="${px}" data-k="dueDate" value="${d.dueDate}">`,
      hint: '<span class="hint">Must be after the issue date</span>',
    }));
    return out.join('');
  }

  function syncCheckout(px) {
    const d = draftFor(px);
    const root = $(`#${px}Form`);
    if (!root || !d) return;
    const fixedId = px === 'dc' && state.drawer ? state.drawer.id : null;
    const res = validateCheckout(d, fixedId);
    const errors = res.errors, asset = res.asset;

    const dueEl = $(`#${px}-due`);
    if (dueEl && dueEl.value !== d.dueDate && document.activeElement !== dueEl) dueEl.value = d.dueDate;
    $$('[data-duration]', root).forEach((b) => b.setAttribute('aria-pressed', String(!d.dueTouched && d.loanDays === +b.dataset.duration)));
    const durMsg = $('[data-field="duration"] .field-msg', root);
    if (durMsg) setHTML(durMsg, state.prefs.dept ? `<span class="remembered">${icon('check')}Your usual: ${plural(state.prefs.loanDays, 'day')}</span>` : '');

    applyErrors(root, errors,
      (k, err) => d.submitted || d.touched[k] || (k === 'asset' && err.c === 'CHECK') || (k === 'due' && err.c === 'CHECK'),
      { dept: rememberedHint(), due: '<span class="hint">Must be after the issue date</span>', borrower: role().canEdit ? '' : '<span class="hint">Pre-filled with your name</span>' });

    if (!fixedId) {
      const box = $(`#${px}-resolve`);
      if (box) {
        if (asset) {
          setHTML(box, `<div class="resolve" style="margin-top:8px"><div><div class="resolve-name">${esc(asset.name)}</div>
            <div class="resolve-meta">${tagHTML(asset.tag)}<span>${icon('pin', 'ico-sm')} ${esc(locShort(asset.location))}</span></div></div>${statusPill(asset)}</div>`);
        } else {
          const list = matchAssets(d.assetQuery, 4);
          setHTML(box, list.length ? `<div class="suggest" style="margin-top:8px">${list.map((x) => `<button type="button" class="chip" data-fix-field="asset" data-fix-value="${esc(x.tag)}"><span class="dot dot--${stateOf(x)}"></span>${esc(x.tag)}</button>`).join('')}</div>` : '');
        }
      }
    }

    const n = Object.keys(errors).length;
    const sum = $(`#${px}-summary`);
    if (sum) {
      const days = daysBetween(d.issueDate || today(), d.dueDate || today());
      setHTML(sum, !n && asset
        ? `${icon('check')}<span><strong>${esc(asset.name)}</strong> → ${esc(d.borrower)} (${esc(d.dept)}) · ${plural(days, 'day')} · back by <strong>${fmtDate(d.dueDate)}</strong></span>`
        : `${icon('alert')}<span>${n ? `${plural(n, 'field')} to complete before this can be saved.` : 'Ready.'}</span>`);
    }
  }

  function submitCheckout(px) {
    const d = draftFor(px);
    if (!d) return;
    const fixedId = px === 'dc' && state.drawer ? state.drawer.id : null;
    const res = validateCheckout(d, fixedId);
    const keys = Object.keys(res.errors);
    if (keys.length) {
      d.submitted = true;
      syncCheckout(px);
      const first = $(`#${px}Form .field.is-invalid input, #${px}Form .field.is-invalid select`);
      if (first) first.focus();
      toast(`${plural(keys.length, 'field')} ${keys.length === 1 ? 'needs' : 'need'} attention <small>Nothing was saved — fix the highlighted constraints</small>`, { kind: 'warn', ms: 3500 });
      return;
    }
    const days = d.dueTouched ? daysBetween(d.issueDate, d.dueDate) : d.loanDays;
    rememberDefaults(d.dept, days >= 1 && days <= 30 ? days : d.loanDays);
    const data = { borrower: d.borrower, dept: d.dept, issueDate: d.issueDate, dueDate: d.dueDate };
    if (px === 'co') state.co = newDraft();
    else { state.dco = null; state.drawer.mode = 'detail'; }
    doCheckout(res.asset.id, data, role().canEdit ? 'Checked out' : 'Reserved');
    if (px === 'co') focusFirst($('#view-checkout'));
  }

  function checkinHTML(out) {
    return `
      <div class="field" data-principle="autofocus" style="margin-bottom:6px">
        <label class="field-label" for="ci-scan">Scan or type the returned asset’s tag</label>
        <input class="input mono" id="ci-scan" value="${esc(state.ciQuery || '')}" placeholder="e.g. CS-LAB2-MAC-04 — then press Enter" autocomplete="off" spellcheck="false" data-autofocus>
        <div class="field-msg" id="ci-msg"></div>
      </div>
      <div class="checkin-list" id="ciList">
        ${out.length ? out.map((a) => `
          <div class="checkin-item" data-ci="${a.id}">
            <div class="attn-main">
              <div class="attn-title"><button type="button" data-open="${a.id}">${esc(a.name)}</button>${statusPill(a)}</div>
              <div class="attn-meta">${tagHTML(a.tag)}<span>${esc(a.borrower)} · ${dueText(a)}</span></div>
            </div>
            ${canReturn(a) ? `<button type="button" class="btn btn-sm" data-action="checkin" data-id="${a.id}">${icon('in')}Check in</button>` : `<span class="locked-hint">${icon('lock')}Admin only</span>`}
          </div>`).join('') : '<div class="empty-state"><strong>Everything is checked in.</strong>Nothing is out on loan right now.</div>'}
      </div>`;
  }

  function syncCheckin() {
    const q = (state.ciQuery || '').trim();
    const a = q ? resolveAsset(q) : null;
    $$('[data-ci]').forEach((el) => el.classList.toggle('is-match', !!a && el.dataset.ci === a.id));
    const msg = $('#ci-msg');
    if (!msg) return;
    if (!q) msg.innerHTML = '<span class="hint">Overdue items are listed first.</span>';
    else if (!a) msg.innerHTML = '<span class="hint">No single match yet — keep typing.</span>';
    else if (a.status !== 'out') msg.innerHTML = errHTML({ c: 'CHECK', msg: `${a.name} isn’t checked out, so there’s nothing to check in.` });
    else if (!canReturn(a)) msg.innerHTML = errHTML({ c: 'CHECK', msg: 'Only Lab Admins can check in items borrowed by someone else.' });
    else msg.innerHTML = `<span class="ok-msg">${icon('check')}Press Enter to check in ${esc(a.name)} from ${esc(a.borrower)}</span>`;
  }

  function renderCheckout() {
    const r = role();
    if (!state.co) state.co = newDraft();
    const mode = state.coMode;
    const avail = state.assets.filter((a) => a.status === 'available');
    const out = state.assets.filter((a) => a.status === 'out').sort((x, y) => x.dueDate.localeCompare(y.dueDate));
    const picked = resolveAsset(state.co.assetQuery);
    $('#view-checkout').innerHTML = `
      ${viewHead('checkout', mode === 'out' ? (r.canEdit ? 'Quick Checkout' : 'Reserve equipment') : 'Check in returns',
        mode === 'out'
          ? 'Scan or type a tag, confirm who’s taking it, press Enter. Department and loan length are remembered from last time.'
          : 'Scan the returned item, or press Check in next to it.', '')}
      <div class="co-layout">
        <section class="panel co-main">
          <div class="co-top">
            <div class="segmented" role="group" aria-label="Checkout mode">
              <button type="button" class="seg-btn" data-co-mode="out" aria-pressed="${mode === 'out'}">${icon('out')}${r.canEdit ? 'Check out' : 'Reserve'}</button>
              <button type="button" class="seg-btn" data-co-mode="in" aria-pressed="${mode === 'in'}">${icon('in')}Check in <span class="count">${out.length}</span></button>
            </div>
            ${state.prefs.dept && mode === 'out' ? `<span class="remembered">${icon('check')}Using your saved defaults</span>` : ''}
          </div>
          ${mode === 'out' ? `
            <form id="coForm" data-px="co" novalidate>
              <div class="form-grid">${checkoutFieldsHTML('co', state.co, null)}</div>
              <div class="co-summary" id="co-summary" aria-live="polite"></div>
              <div class="form-actions">
                <button type="button" class="btn btn-ghost" data-co-clear>Clear</button>
                <button type="submit" class="btn btn-primary">${icon('out')}${r.canEdit ? 'Check out' : 'Reserve'} <kbd>Enter</kbd></button>
              </div>
            </form>` : checkinHTML(out)}
        </section>
        <aside class="panel co-side" aria-label="Available assets">
          <div class="panel-head"><div><p class="eyebrow">Available now</p><h2>${plural(avail.length, 'asset')}</h2></div></div>
          <div class="pick-list">
            ${avail.map((a) => `<button type="button" class="pick-item" data-pick="${a.id}" aria-pressed="${!!picked && picked.id === a.id && mode === 'out'}">
              <span class="pick-text"><span class="pick-name">${esc(a.name)}</span><span class="pick-meta">${esc(a.tag)} · ${esc(locShort(a.location))}</span></span>${icon('chevron')}</button>`).join('') || '<div class="empty-state">Nothing available right now.</div>'}
          </div>
        </aside>
      </div>`;
    if (mode === 'out') syncCheckout('co'); else syncCheckin();
  }


  /* §14 DRAWER — modeless: no backdrop, no focus trap, survives navigation  */
  let drawerOpener = null;

  function openDrawer(mode, id, opts) {
    opts = opts || {};
    if (mode === 'add' && !role().canAdd) return;
    if (mode === 'checkout') {
      const a = getAsset(id);
      if (!a) return;
      if (a.status !== 'available') mode = 'detail';
      else state.dco = newDraft();
    }
    if (mode === 'add') state.add = { id: '', name: '', category: '', location: '', tag: '', tagDirty: false, qty: 1, serial: '', notes: '', touched: {}, submitted: false };
    if (!state.drawer) drawerOpener = document.activeElement;
    state.drawer = { mode, id: id || null, sub: null };
    if (id) pushTrail({ type: 'asset', id });
    renderDrawer();
    const d = $('#drawer');
    d.classList.add('is-open');
    d.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    renderSignposts();
    markSelected();
    decorate();
    if (mode !== 'detail') focusFirst($('#drawerBody'));
    else if (opts.focus) requestAnimationFrame(() => $('#drawerTitle').focus());
  }

  function closeDrawer(silent) {
    const d = $('#drawer');
    const hadFocus = d.contains(document.activeElement);
    state.drawer = null;
    state.dco = null;
    d.classList.remove('is-open');
    d.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('drawer-open');
    setTimeout(() => { if (!state.drawer) { $('#drawerBody').innerHTML = ''; } }, 320);
    if (silent) return;
    renderSignposts();
    markSelected();
    decorate();
    if (hadFocus) {
      if (drawerOpener && document.body.contains(drawerOpener)) drawerOpener.focus();
      else $('#main').focus({ preventScroll: true });
    }
  }

  function markSelected() {
    $$('.asset-tile.is-selected, #invBody tr.is-selected').forEach((el) => el.classList.remove('is-selected'));
    if (state.drawer && state.drawer.id) {
      const t = document.getElementById('tile-' + state.drawer.id);
      if (t) t.classList.add('is-selected');
      const tr = $(`#invBody tr[data-id="${state.drawer.id}"]`);
      if (tr) tr.classList.add('is-selected');
    }
  }

  const optionList = (map, current) => Object.keys(map).map((k) => `<option value="${k}" ${k === current ? 'selected' : ''}>${esc(typeof map[k] === 'string' ? k : locShort(k))}</option>`).join('');

  function renderDrawer() {
    const dr = state.drawer;
    if (!dr) return;
    const body = $('#drawerBody');
    const title = $('#drawerTitle');
    const eyebrow = $('#drawerEyebrow');
    title.setAttribute('tabindex', '-1');

    if (dr.mode === 'add') {
      eyebrow.textContent = 'New record';
      title.textContent = 'Add asset';
      body.innerHTML = addFormHTML();
      syncAdd();
      return;
    }
    const a = getAsset(dr.id);
    if (!a) { closeDrawer(); return; }
    if (dr.mode === 'checkout' && a.status !== 'available') dr.mode = 'detail';

    if (dr.mode === 'checkout') {
      if (!state.dco) state.dco = newDraft();
      eyebrow.textContent = a.category;
      title.textContent = role().canEdit ? 'Check out' : 'Reserve';
      body.innerHTML = `
        <div class="d-hero"><div class="d-hero-row">${tagHTML(a.tag)}${statusPill(a)}</div><div class="d-path"><strong>${esc(a.name)}</strong></div></div>
        <form id="dcForm" data-px="dc" novalidate>
          <div class="d-grid d-grid--single">${checkoutFieldsHTML('dc', state.dco, a.id)}</div>
          <div class="co-summary" id="dc-summary" aria-live="polite"></div>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" data-open="${a.id}">Back to details</button>
            <button type="submit" class="btn btn-primary">${icon('out')}${role().canEdit ? 'Confirm check-out' : 'Confirm reservation'}</button>
          </div>
        </form>`;
      syncCheckout('dc');
      return;
    }

    eyebrow.textContent = a.category;
    title.textContent = a.name;
    body.innerHTML = detailHTML(a);
  }

  function detailHTML(a) {
    const r = role();
    const days = state.prefs.loanDays || 3;
    const acts = [];
    if (a.status === 'available') {
      if (r.canEdit) {
        acts.push(`<button type="button" class="btn btn-green" data-action="checkout" data-id="${a.id}">${icon('out')}Check out</button>`);
        acts.push(`<button type="button" class="btn" data-action="maint-form" data-id="${a.id}">${icon('wrench')}Log maintenance</button>`);
      } else {
        acts.push(`<button type="button" class="btn btn-green" data-action="reserve" data-id="${a.id}">${icon('bolt')}Reserve · ${plural(days, 'day')}</button>`);
        acts.push(`<button type="button" class="btn" data-action="checkout" data-id="${a.id}">${icon('clock')}Choose dates…</button>`);
      }
    } else if (a.status === 'out') {
      if (canReturn(a)) acts.push(`<button type="button" class="btn btn-primary" data-action="checkin" data-id="${a.id}">${icon('in')}${r.canEdit ? 'Check in' : 'Return'}</button>`);
      if (r.canEdit) acts.push(`<button type="button" class="btn" data-action="extend" data-id="${a.id}">${icon('clock')}Extend +3 days</button>`);
    } else if (r.canEdit) {
      acts.push(`<button type="button" class="btn btn-green" data-action="fixed" data-id="${a.id}">${icon('check')}Mark as fixed</button>`);
      acts.push(`<button type="button" class="btn" data-action="maint-form" data-id="${a.id}">${icon('wrench')}Add repair note</button>`);
    }

    const maintForm = state.drawer.sub === 'maint' && r.canEdit ? `
      <form id="maintForm" class="d-panel" data-id="${a.id}" style="margin-bottom:16px" novalidate>
        <div class="field"><label class="field-label" for="d-mnote">What needs fixing? <span class="constraint">NOT NULL</span></label>
          <textarea class="textarea" id="d-mnote" placeholder="e.g. HDMI port loose, fan rattling…"></textarea><div class="field-msg" id="d-mnote-msg"></div></div>
        <div class="form-actions" style="margin-top:0">
          <button type="button" class="btn btn-sm btn-ghost" data-action="maint-cancel">Cancel</button>
          <button type="submit" class="btn btn-sm btn-primary">${icon('wrench')}Log &amp; mark under maintenance</button>
        </div>
      </form>` : '';

    const statusOpts = `
      <option value="available" ${a.status === 'available' ? 'selected' : ''}>Available</option>
      <option value="out" ${a.status === 'out' ? 'selected' : ''}>${a.status === 'out' ? 'Checked out' : 'Check out…'}</option>
      <option value="maint" ${a.status === 'maint' ? 'selected' : ''}>Under maintenance</option>`;

    const details = r.canEdit ? `
      <section class="d-section" data-principle="inline-edit">
        <h3>Details <span class="hint" style="text-transform:none;letter-spacing:0;font-weight:500">Saves as you go · ${MOD}+Z to undo</span></h3>
        <div class="d-grid">
          <div class="field span-2"><label class="field-label" for="d-name">Name <span class="constraint">NOT NULL</span></label><input class="input" id="d-name" data-edit="name" data-id="${a.id}" value="${esc(a.name)}" autocomplete="off"></div>
          <div class="field"><label class="field-label" for="d-status">Status</label><select class="select" id="d-status" data-inline-status="${a.id}">${statusOpts}</select></div>
          <div class="field"><span class="field-label">Quantity <span class="constraint">CHECK ≥ 1</span></span>
            <div class="stepper" role="group" aria-label="Quantity">
              <button type="button" id="dqm-${a.id}" data-qty="${a.id}" data-delta="-1" aria-label="Decrease quantity" ${a.qty <= 1 ? 'disabled' : ''}>${icon('minus')}</button>
              <output aria-live="polite">${a.qty}</output>
              <button type="button" id="dqp-${a.id}" data-qty="${a.id}" data-delta="1" aria-label="Increase quantity">${icon('plus')}</button>
            </div></div>
          <div class="field span-2"><label class="field-label" for="d-loc">Location</label><select class="select" id="d-loc" data-inline-loc="${a.id}">${optionList(LOCATIONS, a.location)}</select></div>
          <div class="field span-2"><label class="field-label" for="d-serial">Serial number</label><input class="input mono" id="d-serial" data-edit="serial" data-id="${a.id}" value="${esc(a.serial)}" autocomplete="off"></div>
          <div class="field span-2"><label class="field-label" for="d-notes">Notes</label><textarea class="textarea" id="d-notes" data-edit="notes" data-id="${a.id}">${esc(a.notes)}</textarea></div>
        </div>
      </section>` : `
      <section class="d-section" data-principle="secure-default">
        <h3>Details <span class="locked-hint" style="text-transform:none;letter-spacing:0">${icon('lock')}Read-only for Faculty</span></h3>
        <dl class="dl">
          <dt>Category</dt><dd>${esc(a.category)}</dd>
          <dt>Quantity</dt><dd class="mono">${a.qty}</dd>
          <dt>Serial</dt><dd class="mono">${esc(a.serial || '—')}</dd>
          <dt>Notes</dt><dd>${esc(a.notes || '—')}</dd>
        </dl>
      </section>`;

    const loan = a.status === 'out' ? `
      <section class="d-section">
        <h3>Current loan</h3>
        <dl class="dl">
          <dt>Borrower</dt><dd>${esc(a.borrower)}</dd>
          <dt>Department</dt><dd>${esc(a.dept)}</dd>
          <dt>Issued</dt><dd>${fmtDate(a.issueDate)}</dd>
          <dt>Due back</dt><dd>${fmtDate(a.dueDate)} · ${relDay(a.dueDate)} ${stateOf(a) !== 'out' ? statusPill(a) : ''}</dd>
        </dl>
      </section>` : '';

    const history = `
      <section class="d-section">
        <h3>History <span class="mono">${a.history.length}</span></h3>
        ${a.history.length ? `<ol class="history">${a.history.slice(0, 8).map((h) => `<li><span><time>${fmtStamp(h.t)}</time>${esc(h.text)}</span></li>`).join('')}</ol>` : '<p class="hint">No history yet.</p>'}
      </section>`;

    const danger = r.canDelete ? `
      <section class="d-section" data-principle="seatbelt">
        <div class="d-danger">
          <p><strong>Decommission</strong> removes this asset from the registry and releases its tag.</p>
          <button type="button" class="btn btn-sm btn-soft-danger" data-action="delete" data-id="${a.id}">${icon('trash')}Decommission…</button>
        </div>
      </section>` : '';

    return `
      <div class="d-hero" data-principle="partition">
        <div class="d-hero-row">${tagHTML(a.tag)}${statusPill(a)}${a.qty > 1 ? `<span class="muted mono">×${a.qty}</span>` : ''}</div>
        <div class="d-path">${icon('pin')}${locPath(a.location).map((p, i, arr) => (i === arr.length - 1 ? `<strong>${esc(p)}</strong>` : `${esc(p)} <span>/</span>`)).join(' ')}</div>
      </div>
      ${acts.length ? `<div class="d-actions">${acts.join('')}</div>` : ''}
      ${maintForm}${loan}${details}${history}${danger}`;
  }

  function addFormHTML() {
    const d = state.add;
    return `
      <form id="naForm" data-px="na" novalidate style="padding-top:16px">
        <div class="d-grid">
          ${fieldHTML({ key: 'name', id: 'na-name', label: 'Asset name', constraints: ['NOT NULL'], span: true, principle: 'autofocus',
            control: `<input class="input" id="na-name" data-add="name" value="${esc(d.name)}" placeholder="e.g. Epson EB-L630U Projector" autocomplete="off" data-autofocus>` })}
          ${fieldHTML({ key: 'category', id: 'na-category', label: 'Category', constraints: ['NOT NULL'],
            control: `<select class="select" id="na-category" data-add="category"><option value="">Choose…</option>${Object.keys(CATEGORIES).map((k) => `<option ${k === d.category ? 'selected' : ''}>${k}</option>`).join('')}</select>` })}
          ${fieldHTML({ key: 'qty', id: 'na-qty', label: 'Quantity', constraints: ['CHECK ≥ 1'],
            control: `<input type="number" inputmode="numeric" min="1" class="input mono" id="na-qty" data-add="qty" value="${d.qty}">` })}
          ${fieldHTML({ key: 'location', id: 'na-location', label: 'Location', constraints: ['NOT NULL'], span: true,
            control: `<select class="select" id="na-location" data-add="location"><option value="">Choose where it lives…</option>${optionList(LOCATIONS, d.location)}</select>` })}
          ${fieldHTML({ key: 'tag', id: 'na-tag', label: 'Asset tag', constraints: ['NOT NULL', 'UNIQUE', 'CHECK'], span: true, principle: 'partition',
            control: `<input class="input mono" id="na-tag" data-add="tag" value="${esc(d.tag)}" placeholder="DEPT-ROOM-TYPE-NUM" autocomplete="off" spellcheck="false" maxlength="22">
                      <div class="tag-preview" id="na-preview" aria-hidden="true"></div>` })}
          ${fieldHTML({ key: 'serial', id: 'na-serial', label: 'Serial number', span: true,
            control: `<input class="input mono" id="na-serial" data-add="serial" value="${esc(d.serial)}" autocomplete="off" placeholder="Optional">` })}
          ${fieldHTML({ key: 'notes', id: 'na-notes', label: 'Notes', span: true,
            control: `<textarea class="textarea" id="na-notes" data-add="notes" placeholder="Optional — accessories, quirks, where the cables are">${esc(d.notes)}</textarea>` })}
        </div>
        <div class="co-summary" id="na-summary" aria-live="polite"></div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" data-drawer-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${icon('plus')}Add to inventory</button>
        </div>
      </form>`;
  }

  function syncAdd() {
    const d = state.add;
    const root = $('#naForm');
    if (!root || !d) return;
    if (!d.tagDirty) {
      const s = suggestTag(d.location, d.category);
      if (s !== d.tag && (s || !d.tag)) { d.tag = s; const t = $('#na-tag'); if (t) t.value = s; }
    }
    const errors = validateAsset(d);
    const tagHint = !d.tagDirty && d.tag
      ? `<span class="ok-msg">${icon('check')}Suggested from location + category — next free number</span>`
      : '<span class="hint">Type with spaces or hyphens; it’s formatted for you.</span>';
    applyErrors(root, errors,
      (k, err) => d.submitted || d.touched[k] || (k === 'tag' && !!d.tag && (err.c === 'UNIQUE' || d.tagDirty)),
      { tag: tagHint });

    const segs = d.tag ? d.tag.split('-') : [];
    setHTML($('#na-preview'), ['Dept', 'Room', 'Type', 'Num'].map((lbl, i) =>
      `<div class="${segs[i] ? '' : 'is-empty'}"><b>${esc(segs[i] || '····')}</b><span>${lbl}</span></div>`).join(''));

    const n = Object.keys(errors).length;
    setHTML($('#na-summary'), n
      ? `${icon('alert')}<span>${plural(n, 'constraint')} to satisfy before this can be saved.</span>`
      : `${icon('check')}<span>Ready: <strong>${esc(d.name)}</strong> as ${tagHTML(d.tag)} at ${esc(locShort(d.location))}</span>`);
  }

  function submitAdd() {
    const d = state.add;
    if (!d) return;
    const errors = validateAsset(d);
    if (Object.keys(errors).length) {
      d.submitted = true;
      syncAdd();
      const first = $('#naForm .field.is-invalid input, #naForm .field.is-invalid select');
      if (first) first.focus();
      toast(`${plural(Object.keys(errors).length, 'field')} ${Object.keys(errors).length === 1 ? 'needs' : 'need'} attention <small>Nothing was saved</small>`, { kind: 'warn', ms: 3500 });
      return;
    }
    const a = doAdd(d);
    if (a) {
      state.add = null;
      state.drawer = { mode: 'detail', id: a.id, sub: null };
      pushTrail({ type: 'asset', id: a.id });
      renderAll();
      markSelected();
      flashRow(a.id);
    }
  }


  /* §15 SEATBELT DIALOG — the only modal, reserved for irreversible acts ── */
  let pendingDelete = null;

  function confirmDelete(id) {
    const a = getAsset(id);
    if (!a || !role().canDelete) return;
    const dlg = $('#confirmDialog');
    pendingDelete = id;
    const n = a.history.length;
    $('#confirmTitle').textContent = `Decommission ${a.name}?`;
    $('#confirmBody').innerHTML = `
      <p>This retires the asset from the registry. Use it for equipment that is scrapped, sold or lost — not for repairs.</p>
      <ul>
        <li>Tag <code class="tag-inline">${esc(a.tag)}</code> is released for reuse</li>
        <li>${n} history ${n === 1 ? 'entry' : 'entries'} will be archived</li>
        ${a.status === 'out' ? `<li><strong>It is still checked out to ${esc(a.borrower)}.</strong></li>` : ''}
      </ul>`;
    $('#confirmTagHint').textContent = a.tag;
    const inp = $('#confirmInput');
    inp.value = '';
    inp.placeholder = a.tag;
    $('#confirmOk').disabled = true;
    dlg.returnValue = '';
    if (typeof dlg.showModal !== 'function') { pendingDelete = null; doDelete(id); return; }
    dlg.showModal();
    $('#confirmCancel').focus();
  }


  /* §16 FEEDBACK — toasts (closure) + undo dock ───────────────────────── */
  function toast(html, o) {
    o = o || {};
    const kind = o.kind || 'success';
    const host = $('#toaster');
    const el = document.createElement('div');
    el.className = `toast toast--${kind}`;
    const ic = kind === 'undo' ? 'undo' : (kind === 'warn' || kind === 'danger') ? 'alert' : 'check';
    el.innerHTML = `<span class="toast-icon">${icon(ic)}</span><span class="toast-msg">${html}</span>
      ${o.undo ? `<button type="button" class="toast-action" data-toast-undo>${icon('undo')}Undo</button>` : ''}
      ${o.redo ? `<button type="button" class="toast-action" data-toast-redo>${icon('redo')}Redo</button>` : ''}
      <button type="button" class="toast-close" aria-label="Dismiss">${icon('close')}</button>`;
    host.appendChild(el);
    while (host.children.length > 2) host.firstElementChild.remove();
    const kill = () => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 200); };
    let timer = setTimeout(kill, o.ms || 6000);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => { timer = setTimeout(kill, 2500); });
    el.querySelector('.toast-close').addEventListener('click', kill);
    const u = el.querySelector('[data-toast-undo]');
    if (u) u.addEventListener('click', () => { kill(); undo(); });
    const r = el.querySelector('[data-toast-redo]');
    if (r) r.addEventListener('click', () => { kill(); redo(); });
  }

  function updateDock() {
    const u = state.undo, r = state.redo;
    $('#undoBtn').disabled = !u.length;
    $('#undoBtn').title = u.length ? `Undo: ${u[u.length - 1].label} (${MOD}+Z)` : 'Nothing to undo';
    $('#undoLabel').textContent = u.length ? u[u.length - 1].label : 'Nothing to undo';
    $('#undoCount').textContent = u.length;
    $('#undoCount').title = `${plural(u.length, 'step')} you can undo`;
    $('#undoDock').classList.toggle('is-empty', !u.length);
    $('#redoBtn').disabled = !r.length;
    $('#redoBtn').title = r.length ? `Redo: ${r[r.length - 1].label} (${MOD}+Shift+Z)` : 'Nothing to redo';
  }
  function bumpDock() {
    const d = $('#undoDock');
    d.classList.remove('is-bump');
    void d.offsetWidth;
    d.classList.add('is-bump');
  }


  /* §17 GLOBAL SEARCH — forward-navigation bypass ("/" to focus) ──────── */
  let srList = [];
  let srSel = 0;

  function highlight(text, q) {
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0 || !q) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  }
  function renderSearch() {
    const input = $('#globalSearch');
    const box = $('#searchResults');
    const q = input.value.trim();
    if (!q) { hideSearch(); return; }
    srList = matchAssets(q, 8);
    srSel = Math.min(srSel, Math.max(0, srList.length - 1));
    box.innerHTML = (srList.length
      ? `<div class="sr-head"><span>${srList.length} ${srList.length === 1 ? 'match' : 'matches'} — Enter opens the record directly</span></div>` +
        srList.map((a, i) => `
          <button type="button" class="sr-item" role="option" id="sr-${i}" data-sr="${a.id}" aria-selected="${i === srSel}">
            <span class="code-badge">${CATEGORIES[a.category] || 'GEN'}</span>
            <span class="sr-text"><span class="sr-title">${highlight(a.name, q)}</span>
              <span class="sr-meta"><span class="mono">${highlight(a.tag, normalizeTag(q))}</span> · ${icon('pin')}${esc(locShort(a.location))}${a.borrower ? ` · ${esc(a.borrower)}` : ''}</span></span>
            ${statusPill(a)}
          </button>`).join('')
      : `<div class="sr-empty">No asset matches “${esc(q)}”.<br>Try a tag fragment like <span class="mono">MAC-04</span>, a person, or a room.</div>`) +
      '<div class="sr-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>';
    box.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (srList.length) input.setAttribute('aria-activedescendant', `sr-${srSel}`); else input.removeAttribute('aria-activedescendant');
  }
  function hideSearch() {
    $('#searchResults').hidden = true;
    $('#globalSearch').setAttribute('aria-expanded', 'false');
    $('#globalSearch').removeAttribute('aria-activedescendant');
  }
  function openSearchResult(id) {
    const input = $('#globalSearch');
    input.value = '';
    hideSearch();
    input.blur();
    srSel = 0;
    openDrawer('detail', id, { focus: true });
    flashRow(id);
  }


  /* §18 INSPECTOR MODE — floating callouts on [data-principle] elements ── */
  function decorate() {
    $$('.ux-badge').forEach((b) => b.remove());
    $$('.ux-host').forEach((h) => h.classList.remove('ux-host'));
    if (!state.prefs.inspector) return;
    const drawerOpen = !!state.drawer;
    const seen = new Set();
    let count = 0;
    $$('[data-principle]').forEach((el) => {
      const key = el.dataset.principle;
      const p = PRINCIPLES[key];
      if (!p || !el.getClientRects().length || el.closest('[hidden]')) return;
      const inDrawer = !!el.closest('#drawer');
      if (inDrawer && !drawerOpen) return;
      const region = inDrawer ? 'drawer' : el.closest('.view') ? 'view' : 'chrome';
      if (seen.has(region + key)) return;            // one badge per principle per region
      seen.add(region + key);
      if (getComputedStyle(el).position === 'static') el.classList.add('ux-host');
      const b = document.createElement('span');
      b.className = 'ux-badge';
      b.tabIndex = 0;
      b.setAttribute('role', 'note');
      b.setAttribute('aria-label', `${p.name}: ${p.text}`);
      b.innerHTML = `${icon('inspect')}${esc(p.short)}<span class="ux-tip" aria-hidden="true"><em>${esc(p.unit)}</em><b>${esc(p.name)}</b>${esc(p.text)}</span>`;
      el.appendChild(b);
      const r = el.getBoundingClientRect();
      if (r.left + r.width / 2 < window.innerWidth / 2 && r.width < 520) b.classList.add('is-left');
      count++;
    });
    const banner = $(`#view-${state.view} [data-banner] span`);
    if (banner) banner.textContent = `Inspector Mode: ${count} usability principles are annotated on this screen. Hover or tap a yellow badge to read the principle and its course unit.`;
  }

  function setInspector(on, quiet) {
    state.prefs.inspector = !!on;
    savePrefs();
    document.body.classList.toggle('inspector-on', !!on);
    $('#inspectorToggle').checked = !!on;
    decorate();
    if (!quiet) toast(on ? 'Inspector Mode on <small>Yellow badges name the usability principle behind each element</small>' : 'Inspector Mode off', { ms: 3500 });
  }

  // Undo history belongs to the person who made the changes.
  const stacks = {};
  function setRole(key, quiet) {
    if (!ROLES[key] || key === state.prefs.role) return;
    stacks[state.prefs.role] = { undo: state.undo, redo: state.redo };
    const next = stacks[key] || { undo: [], redo: [] };
    state.undo = next.undo;
    state.redo = next.redo;
    state.prefs.role = key;
    savePrefs();
    document.body.classList.toggle('role-faculty', key === 'faculty');
    $('#roleSelect').value = key;
    if (state.drawer && state.drawer.mode === 'add') closeDrawer(true);
    if (state.drawer && state.drawer.mode === 'checkout') state.dco = newDraft();
    state.co = newDraft();
    // Secure by default: don't leave the previous role's controls in hidden DOM
    $$('.view').forEach((v) => { if (v.hidden) v.innerHTML = ''; });
    if (!state.drawer) $('#drawerBody').innerHTML = '';
    renderAll();
    if (quiet) return;
    toast(key === 'faculty'
      ? 'Now acting as <strong>Faculty — Borrow Only</strong><small>Editing, moving and decommissioning are hidden. No password prompts.</small>'
      : 'Now acting as <strong>Lab Admin — Full Access</strong><small>Inline editing, drag-to-move and decommissioning are enabled.</small>', { ms: 4500 });
  }


  /* §18b SIGN-IN — one sign-in per session, then no password prompts ──── */
  const signedIn = () => !!store.get(KEYS.session, null);

  function showLogin() {
    document.body.classList.add('signed-out');
    $('#login').hidden = false;
    $('#loginForm').reset();
    clearLoginError();
    decorate();
    $('#loginUser').focus();
  }

  function fillAccount(roleKey) {
    const u = accountFor(roleKey);
    if (!u) return;
    $('#loginUser').value = u;
    $('#loginPass').value = ACCOUNTS[u].password;
  }

  function clearLoginError() {
    $('#loginMsg').innerHTML = '';
    $$('#loginForm .field').forEach((f) => f.classList.remove('is-invalid'));
  }

  function loginError(field, msg) {
    clearLoginError();
    $(field === 'user' ? '#loginUserField' : '#loginPassField').classList.add('is-invalid');
    $('#loginMsg').innerHTML = `<span class="err-msg">${icon('alert')}<span>${msg}</span></span>`;
    $(field === 'user' ? '#loginUser' : '#loginPass').focus();
  }

  function submitLogin() {
    const user = $('#loginUser').value.trim().toLowerCase();
    const pass = $('#loginPass').value;
    if (!user) return loginError('user', 'Enter a username, or pick a demo account below.');
    const acct = ACCOUNTS[user];
    if (!acct) return loginError('user', `There is no account called <b>${esc(user)}</b>. Try <b>lakshmi</b> or <b>ananya</b>.`);
    if (!pass) return loginError('pass', 'Enter the password.');
    if (pass !== acct.password) return loginError('pass', `That password doesn't match <b>${esc(user)}</b>. The demo password is <b>${esc(acct.password)}</b>.`);

    store.set(KEYS.session, { user, t: Date.now() });
    if (acct.role !== state.prefs.role) setRole(acct.role, true);
    $('#login').hidden = true;
    document.body.classList.remove('signed-out');
    measureChrome();
    go(state.view, { focus: true });
    if (state.view !== 'checkout') $('#main').focus({ preventScroll: true });
    toast(`Signed in as <strong>${esc(role().user)}</strong><small>${esc(role().label)}</small>`, { ms: 3500 });
  }

  function signOut() {
    try { localStorage.removeItem(KEYS.session); } catch (e) { /* private mode */ }
    if (state.drawer) closeDrawer(true);
    showLogin();
    toast('Signed out <small>Sign in again to keep working</small>', { ms: 3000 });
  }


  /* §19 EVENTS & BOOT — everything is delegated from document ──────────── */
  function handleInlineStatus(el) {
    const id = el.dataset.inlineStatus;
    const a = getAsset(id);
    if (!a) return;
    const v = el.value;
    if (v === a.status) return;
    if (v === 'out') { el.value = a.status; openDrawer('checkout', id); return; }   // needs a borrower first
    if (a.status === 'out' && v === 'available') doCheckin(id); else doSetStatus(id, v);
    flashRow(id);
  }

  function applyFix(btn) {
    const form = btn.closest('form');
    if (btn.dataset.fixAction === 'checkin') { doCheckin(btn.dataset.id); return; }
    if (!form) return;
    const px = form.dataset.px;
    const field = btn.dataset.fixField;
    const value = btn.dataset.fixValue;
    if (px === 'na') {
      const d = state.add;
      if (field === 'tag') { d.tag = value; d.tagDirty = true; $('#na-tag').value = value; }
      if (field === 'qty') { d.qty = 1; $('#na-qty').value = '1'; }
      syncAdd();
      const el = $(`#na-${field}`); if (el) el.focus();
      return;
    }
    const d = draftFor(px);
    if (!d) return;
    if (field === 'asset') { d.assetQuery = value; $(`#${px}-asset`).value = value; d.touched.asset = true; }
    if (field === 'due') { d.dueDate = value; d.dueTouched = false; $(`#${px}-due`).value = value; }
    syncCheckout(px);
    const next = field === 'asset' ? $(`#${px}-borrower`) : $(`#${px}-${field}`);
    if (next) next.focus();
    if (px === 'co') $$('[data-pick]').forEach((p) => { const pa = resolveAsset(d.assetQuery); p.setAttribute('aria-pressed', String(!!pa && pa.id === p.dataset.pick)); });
  }

  document.addEventListener('click', (e) => {
    const t = e.target;

    // Inspector badges: show/hide their explanation, never trigger the host
    const badge = t.closest('.ux-badge');
    if (badge) {
      e.preventDefault(); e.stopPropagation();
      const open = badge.classList.contains('is-open');
      $$('.ux-badge.is-open').forEach((b) => b.classList.remove('is-open'));
      if (!open) badge.classList.add('is-open');
      return;
    }
    $$('.ux-badge.is-open').forEach((b) => b.classList.remove('is-open'));

    if (t.closest('#signOutBtn')) { signOut(); return; }
    const pwToggle = t.closest('#pwToggle');
    if (pwToggle) {
      const pw = $('#loginPass'), show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      pwToggle.textContent = show ? 'Hide' : 'Show';
      pwToggle.setAttribute('aria-pressed', String(show));
      return;
    }

    if (!t.closest('.search')) hideSearch();

    const sr = t.closest('[data-sr]');
    if (sr) { openSearchResult(sr.dataset.sr); return; }

    const nav = t.closest('[data-nav]');
    if (nav) {
      e.preventDefault();
      if (nav.dataset.coModeSet) { state.coMode = nav.dataset.coModeSet; state.ciQuery = ''; }
      go(nav.dataset.nav);
      return;
    }
    if (t.closest('[data-crumb-close]')) { closeDrawer(); return; }

    const fil = t.closest('[data-filter-status]');
    if (fil) {
      state.filter.status = fil.dataset.filterStatus;
      state.filter.q = '';
      go('inventory');
      return;
    }
    const sc = t.closest('[data-status-chip]');
    if (sc) {
      state.filter.status = sc.dataset.statusChip;
      $$('[data-status-chip]').forEach((c) => c.setAttribute('aria-pressed', String(c === sc)));
      renderInvRows(); markSelected(); decorate();
      return;
    }
    if (t.closest('[data-reset-filters]')) { state.filter = { status: 'all', category: 'all', q: '' }; renderInventory(); decorate(); return; }

    const scroll = t.closest('[data-scroll]');
    if (scroll) {
      const target = document.getElementById(scroll.dataset.scroll);
      if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); target.classList.remove('is-ring'); void target.offsetWidth; target.classList.add('is-ring'); }
      return;
    }

    const fix = t.closest('[data-fix-field], [data-fix-action]');
    if (fix) { applyFix(fix); return; }

    const open = t.closest('[data-open]');
    if (open) { openDrawer('detail', open.dataset.open); return; }

    const act = t.closest('[data-action]');
    if (act && !act.disabled) {
      const id = act.dataset.id;
      switch (act.dataset.action) {
        case 'checkout': openDrawer('checkout', id); break;
        case 'reserve': doReserve(id); break;
        case 'checkin': doCheckin(id); flashRow(id); break;
        case 'fixed': doSetStatus(id, 'available'); flashRow(id); break;
        case 'extend': doExtend(id, 3); break;
        case 'add': openDrawer('add'); break;
        case 'delete': confirmDelete(id); break;
        case 'maint-form': state.drawer.sub = 'maint'; renderDrawer(); decorate(); requestAnimationFrame(() => { const n = $('#d-mnote'); if (n) n.focus(); }); break;
        case 'maint-cancel': state.drawer.sub = null; renderDrawer(); decorate(); break;
        default: break;
      }
      return;
    }

    const qty = t.closest('[data-qty]');
    if (qty && !qty.disabled) { const a = getAsset(qty.dataset.qty); if (a) doSetQty(a.id, a.qty + Number(qty.dataset.delta)); return; }

    const dur = t.closest('[data-duration]');
    if (dur) {
      const form = dur.closest('form');
      const d = form && draftFor(form.dataset.px);
      if (!d) return;
      d.loanDays = Number(dur.dataset.duration);
      d.dueTouched = false;
      d.dueDate = addDays(d.issueDate || today(), d.loanDays);
      syncCheckout(form.dataset.px);
      return;
    }

    const pick = t.closest('[data-pick]');
    if (pick) {
      const a = getAsset(pick.dataset.pick);
      if (!a) return;
      if (state.coMode !== 'out') { state.coMode = 'out'; renderCheckout(); decorate(); }
      state.co.assetQuery = a.tag;
      state.co.touched.asset = true;
      $('#co-asset').value = a.tag;
      $$('[data-pick]').forEach((p) => p.setAttribute('aria-pressed', String(p.dataset.pick === a.id)));
      syncCheckout('co');
      $('#co-borrower').focus();
      return;
    }

    const mode = t.closest('[data-co-mode]');
    if (mode) { state.coMode = mode.dataset.coMode; state.ciQuery = ''; renderCheckout(); decorate(); focusFirst($('#view-checkout')); return; }
    if (t.closest('[data-co-clear]')) { state.co = newDraft(); renderCheckout(); decorate(); focusFirst($('#view-checkout')); return; }

    if (t.closest('[data-forget]')) {
      state.prefs.dept = ''; state.prefs.loanDays = DEFAULT_PREFS.loanDays; savePrefs();
      if (state.co) { state.co.dept = ''; state.co.loanDays = DEFAULT_PREFS.loanDays; state.co.dueDate = addDays(state.co.issueDate || today(), state.co.loanDays); }
      if (state.dco) { state.dco.dept = ''; state.dco.loanDays = DEFAULT_PREFS.loanDays; state.dco.dueDate = addDays(state.dco.issueDate || today(), state.dco.loanDays); }
      renderAll();
      toast('Forgot your saved department and loan length <small>Next checkout starts blank</small>', { ms: 3500 });
      return;
    }

    if (t.closest('[data-drawer-close]') || t.closest('#drawerClose')) { closeDrawer(); return; }
    if (t.closest('#undoBtn')) { undo(); return; }
    if (t.closest('#redoBtn')) { redo(); return; }
    if (t.closest('#resetDemo')) { doResetDemo(); return; }
  });

  document.addEventListener('pointerdown', () => { pointerIsDown = true; }, true);
  document.addEventListener('pointerup', () => { pointerIsDown = false; if (renderPending) setTimeout(flushRender, 0); }, true);
  document.addEventListener('pointercancel', () => { pointerIsDown = false; setTimeout(flushRender, 0); }, true);
  document.addEventListener('dragstart', () => { pointerIsDown = false; }, true);

  // Track whether a text field has been edited since it got focus, so that
  // Ctrl/Cmd+Z goes to the field's own text undo only when there is any.
  document.addEventListener('focusin', (e) => { if (e.target && 'value' in e.target) e.target._edited = false; });

  document.addEventListener('input', (e) => {
    const t = e.target;
    t._edited = true;

    if (t.id === 'globalSearch') { srSel = 0; renderSearch(); return; }
    if (t.id === 'invFilter') { state.filter.q = t.value; renderInvRows(); markSelected(); decorate(); return; }
    if (t.id === 'ci-scan') { state.ciQuery = t.value; syncCheckin(); return; }
    if (t.id === 'confirmInput') {
      const v = normalizeTag(t.value);
      if (v !== t.value) t.value = v;
      const a = getAsset(pendingDelete);
      $('#confirmOk').disabled = !a || v !== a.tag;
      return;
    }

    if (t.dataset.add && state.add) {
      const d = state.add, k = t.dataset.add;
      if (k === 'tag') {
        const v = normalizeTag(t.value);
        if (v !== t.value) { const atEnd = t.selectionStart === t.value.length; t.value = v; if (atEnd) t.setSelectionRange(v.length, v.length); }
        d.tag = v;
        d.tagDirty = v !== '';
      } else if (k === 'qty') {
        d.qty = parseInt(t.value, 10) || 0;
      } else {
        d[k] = t.value;
      }
      if (k !== 'name' || t.value.length > 2) d.touched[k] = d.touched[k] || k === 'qty' || k === 'tag';
      syncAdd();
      return;
    }

    if (t.dataset.draft) {
      const px = t.dataset.draft;
      const d = draftFor(px);
      if (!d) return;
      const k = t.dataset.k;
      if (k === 'assetQuery') {
        // Looks like a tag? Partition it as you type.
        if (/[0-9-]/.test(t.value)) { const v = normalizeTag(t.value); if (v !== t.value) { t.value = v; t.setSelectionRange(v.length, v.length); } }
        d.assetQuery = t.value;
        if (px === 'co') $$('[data-pick]').forEach((p) => { const pa = resolveAsset(d.assetQuery); p.setAttribute('aria-pressed', String(!!pa && pa.id === p.dataset.pick)); });
      } else if (k === 'issueDate') {
        d.issueDate = t.value;
        if (!d.dueTouched && t.value) d.dueDate = addDays(t.value, d.loanDays);
        d.touched.issue = true;
      } else if (k === 'dueDate') {
        d.dueDate = t.value;
        d.dueTouched = true;
        d.touched.due = true;
      } else {
        d[k] = t.value;
        if (k === 'dept') d.touched.dept = true;
      }
      syncCheckout(px);
    }
  });

  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.draft) {
      const d = draftFor(t.dataset.draft);
      const map = { assetQuery: 'asset', borrower: 'borrower', dept: 'dept', issueDate: 'issue', dueDate: 'due' };
      if (d && t.value) { d.touched[map[t.dataset.k]] = true; syncCheckout(t.dataset.draft); }
    }
    if (t.dataset && t.dataset.add && state.add && t.value) { state.add.touched[t.dataset.add] = true; syncAdd(); }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'loginAccount') { fillAccount(t.value); clearLoginError(); $('#loginForm .login-submit').focus(); return; }
    if (t.id === 'roleSelect') { setRole(t.value); return; }
    if (t.id === 'inspectorToggle') { setInspector(t.checked); return; }
    if (t.id === 'invCategory') { state.filter.category = t.value; renderInvRows(); markSelected(); decorate(); return; }
    if (t.dataset.inlineStatus) { handleInlineStatus(t); return; }
    if (t.dataset.inlineLoc) { doMove(t.dataset.inlineLoc, t.value); flashRow(t.dataset.inlineLoc); return; }
    if (t.dataset.edit) { doEditField(t.dataset.id, t.dataset.edit, t.value); return; }
    if (t.dataset.add === 'category' || t.dataset.add === 'location') { state.add[t.dataset.add] = t.value; state.add.touched[t.dataset.add] = true; syncAdd(); }
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.id === 'loginForm') { e.preventDefault(); submitLogin(); }
    else if (f.id === 'coForm') { e.preventDefault(); submitCheckout('co'); }
    else if (f.id === 'dcForm') { e.preventDefault(); submitCheckout('dc'); }
    else if (f.id === 'naForm') { e.preventDefault(); submitAdd(); }
    else if (f.id === 'maintForm') {
      e.preventDefault();
      const note = $('#d-mnote').value;
      if (!note.trim()) {
        $('#d-mnote-msg').innerHTML = errHTML({ c: 'NOT NULL', msg: 'Describe the problem so the next technician knows what to check.' });
        $('#d-mnote').focus();
        return;
      }
      state.drawer.sub = null;
      doLogMaintenance(f.dataset.id, note);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (document.body.classList.contains('signed-out')) return;   // no app shortcuts behind the sign-in screen
    const t = e.target;
    const dlgOpen = $('#confirmDialog').open;
    const typing = !!(t.matches && t.matches('input:not([type=checkbox]):not([type=radio]), textarea'));
    const mod = e.metaKey || e.ctrlKey;
    const k = (e.key || '').toLowerCase();

    // Multi-level undo / redo
    if (mod && !e.altKey && (k === 'z' || k === 'y')) {
      if (dlgOpen || (typing && t._edited)) return;     // let the field undo its own text
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    // "/" jumps to search from anywhere
    if (e.key === '/' && !typing && !mod && !dlgOpen && t.tagName !== 'SELECT') {
      e.preventDefault();
      const s = $('#globalSearch');
      s.focus(); s.select();
      return;
    }
    // Search results keyboard model
    if (t.id === 'globalSearch') {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!srList.length) return;
        srSel = (srSel + (e.key === 'ArrowDown' ? 1 : -1) + srList.length) % srList.length;
        renderSearch();
        const sel = $(`#sr-${srSel}`); if (sel) sel.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); if (srList[srSel] && t.value.trim()) openSearchResult(srList[srSel].id); return; }
      if (e.key === 'Escape') { e.preventDefault(); t.value = ''; hideSearch(); t.blur(); return; }
    }
    // Check-in scanner: Enter checks the item in
    if (t.id === 'ci-scan' && e.key === 'Enter') {
      e.preventDefault();
      const a = resolveAsset(t.value);
      if (a && a.status === 'out' && canReturn(a)) { state.ciQuery = ''; doCheckin(a.id); }
      else syncCheckin();
      return;
    }
    // Seatbelt: Enter in the confirmation field only confirms when it matches
    if (t.id === 'confirmInput' && e.key === 'Enter') {
      e.preventDefault();
      if (!$('#confirmOk').disabled) $('#confirmDialog').close('confirm');
      return;
    }
    if (e.key === 'Escape' && !dlgOpen) {
      if (!$('#searchResults').hidden) { hideSearch(); return; }
      if ($('.ux-badge.is-open')) { $$('.ux-badge.is-open').forEach((b) => b.classList.remove('is-open')); return; }
      if (state.drawer) { e.preventDefault(); closeDrawer(); }
    }
  });

  $('#globalSearch').addEventListener('focus', () => { if ($('#globalSearch').value.trim()) renderSearch(); });

  $('#confirmDialog').addEventListener('close', () => {
    const dlg = $('#confirmDialog');
    const a = getAsset(pendingDelete);
    const ok = dlg.returnValue === 'confirm' && a && normalizeTag($('#confirmInput').value) === a.tag;
    const id = pendingDelete;
    pendingDelete = null;
    if (ok) doDelete(id);
    else if (a) toast(`Kept <strong>${esc(a.name)}</strong> <small>Nothing was changed</small>`, { kind: 'undo', ms: 2500 });
  });

  // Drag a tile to a zone = record a physical move (Admin only)
  let dragId = null;
  const endDrag = () => {
    dragId = null;
    $$('.is-dragging, .is-drop').forEach((x) => x.classList.remove('is-dragging', 'is-drop'));
  };
  document.addEventListener('dragstart', (e) => {
    const tile = e.target.closest && e.target.closest('[data-drag]');
    if (!tile || !role().canEdit) return;
    dragId = tile.dataset.drag;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', dragId); } catch (err) { /* IE */ }
    tile.classList.add('is-dragging');
    const room = $('#room'); if (room) room.classList.add('is-dragging');
  });
  document.addEventListener('dragover', (e) => {
    if (!dragId) return;
    const z = e.target.closest && e.target.closest('[data-zone]');
    $$('.is-drop').forEach((x) => { if (x !== z) x.classList.remove('is-drop'); });
    if (z) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; z.classList.add('is-drop'); }
  });
  document.addEventListener('drop', (e) => {
    const z = e.target.closest && e.target.closest('[data-zone]');
    if (!dragId || !z) return;
    e.preventDefault();
    const id = dragId;
    endDrag();
    doMove(id, z.dataset.zone);
  });
  document.addEventListener('dragend', endDrag);

  window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VIEWS[v] && v !== state.view) go(v); });

  function measureChrome() {
    const h = $('.topbar').offsetHeight;
    document.documentElement.style.setProperty('--topbar-h', h + 'px');
    $('.tabs').style.top = h + 'px';
  }
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { measureChrome(); decorate(); }, 120); });

  function boot() {
    $$('.mod-key').forEach((k) => { k.textContent = MOD; });
    $('#undoKbd').textContent = `${MOD} Z`;
    $('#roleSelect').value = state.prefs.role;
    document.body.classList.toggle('role-faculty', state.prefs.role === 'faculty');
    setInspector(state.prefs.inspector, true);
    measureChrome();
    const v = location.hash.slice(1);
    go(VIEWS[v] ? v : 'overview', { focus: false });
    updateTabCounts();
    updateDock();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (signedIn()) measureChrome(); decorate(); });
    if (!signedIn()) showLogin();
  }

  boot();
})();
