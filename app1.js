/*
================================================================================
  CampusGrid V2 · app.js
  College Asset Management — Usability Design of Software Applications
================================================================================

  (a) WHAT THIS FILE DOES
      All behaviour of the app, in plain JavaScript with no build step. It holds
      one central `state` object, renders each screen as HTML into
      <div id="view">, and sends EVERY data change through commit(), which
      records a reversible patch, so multi-level undo/redo always works.
      Data is saved in localStorage, so it works from file:// as well.

  (b) KEY SECTIONS (search for "§")
      §1  Constants & helpers ....... dates, escaping, IDs, status vocabulary
      §2  Principles registry ....... the teaching layer (Professor Mode)
      §3  Seed data ................. 27 assets, dates relative to today
      §4  State & persistence ....... the ONE state object + localStorage
      §5  commit · undo · redo ...... patch-based history, per role
      §6  Derived data .............. status, counts, people, permissions
      §7  Validation ................ integrity rules → human messages + fixes
      §8  Router & navigation ....... tabs, breadcrumb, Recent
      §9  Header widgets ............ search, menus (Recent, Changes, Help, avatar)
      §10 Screens: Welcome & Home
      §11 Screen: Lab Map ........... floor plan, drag to move, quick card
      §12 Screen: Assets ............ list, click-to-edit, Repair board
      §13 Screen: Borrow & Return ... 3-step borrow, returns, booking calendar
      §14 Screen: Reports ........... data health, late history, CSV
      §15 Side panel ................ asset details, new asset, report, shortcuts
      §16 Seatbelt modal ............ retire an asset
      §17 Scan & labels ............. camera QR reading, printable stickers
      §18 Command palette ........... Ctrl/⌘+K plain-English commands
      §19 Toasts .................... closure feedback with Undo
      §20 Professor Mode & tours .... markers, teaching panel, spotlight tour
      §21 Keyboard & comfort ........ shortcuts, text size, contrast, motion
      §22 Event wiring & boot

  (c) USABILITY PRINCIPLES DEMONSTRATED HERE
      Every principle in the README table is implemented here; elements that
      demonstrate one carry data-p="key" so Professor Mode can mark them.
      The keys and their explanations live in §2 PRINCIPLES.
================================================================================
*/
'use strict';

/* ═════════════════════════════════════════════════════════════════════════
   §1  CONSTANTS & HELPERS
   ═════════════════════════════════════════════════════════════════════════ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = () => Math.random().toString(36).slice(2, 9);
const icon = (name, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="#${name}"/></svg>`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const DAY = 86400000;

/* Dates are stored as local "YYYY-MM-DD" strings so they compare as text. */
function isoOf(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function parseIso(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function today() { return isoOf(new Date()); }
function addDays(iso, n) { const d = parseIso(iso); d.setDate(d.getDate() + n); return isoOf(d); }
function daysBetween(a, b) { return Math.round((parseIso(b) - parseIso(a)) / DAY); }
function fmtDate(iso, withYear = false) {
  if (!iso) return '';
  return parseIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}
function relDay(iso) {
  const n = daysBetween(today(), iso);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n < 0 ? `${-n} days ago` : `in ${n} days`;
}
function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
function hourLabel(h) { return `${String(h).padStart(2, '0')}:00`; }
function weekdayOnOrAfter(iso, n) {               // nth weekday from tomorrow onward
  let d = iso, c = 0;
  while (c < n) { d = addDays(d, 1); const wd = parseIso(d).getDay(); if (wd !== 0 && wd !== 6) c++; }
  return d;
}
function mondayOf(iso) { const d = parseIso(iso); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return isoOf(d); }
function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

/* One status vocabulary everywhere: colour + icon + word, never colour alone. */
const STATUS = {
  ready:   { label: 'Ready',     icon: 'i-check',   cls: 's-ready' },
  loan:    { label: 'On loan',   icon: 'i-arrow',   cls: 's-loan' },
  due:     { label: 'Due soon',  icon: 'i-clock',   cls: 's-due' },
  late:    { label: 'Late',      icon: 'i-alert',   cls: 's-late' },
  repair:  { label: 'In repair', icon: 'i-wrench',  cls: 's-repair' },
  retired: { label: 'Retired',   icon: 'i-archive', cls: 's-retired' },
};
const STATUS_ORDER = ['ready', 'loan', 'due', 'late', 'repair'];
const pill = (s) => `<span class="pill ${STATUS[s].cls}">${icon(STATUS[s].icon)}${STATUS[s].label}</span>`;

const TYPES = {
  PRJ: 'Projector', MAC: 'Laptop kit', IOT: 'Electronics kit', NET: 'Network gear',
  OSC: 'Test instrument', CHR: 'Furniture', CAM: 'Camera', SRV: 'Server',
  PRT: '3D printer', ROB: 'Robot kit', DRN: 'Drone', VRH: 'VR headset',
  TAB: 'Tablet kit', PSU: 'Power supply', MIC: 'Microscope', SPC: 'Spectrometer', AUD: 'Audio kit',
};
const typeIcon = (t, cls = '') => icon(`t-${TYPES[t] ? t : 'IOT'}`, cls);

/* Places. Zones with map:true are drawn on the CS Lab 2 floor plan. */
const LOCS = {
  podium:  { label: 'Podium',          room: 'CS Lab 2',       building: 'CS Block',     code: 'CS-LAB2', map: true },
  benchA:  { label: 'Bench A',         room: 'CS Lab 2',       building: 'CS Block',     code: 'CS-LAB2', map: true },
  benchB:  { label: 'Bench B',         room: 'CS Lab 2',       building: 'CS Block',     code: 'CS-LAB2', map: true },
  benchC:  { label: 'Bench C',         room: 'CS Lab 2',       building: 'CS Block',     code: 'CS-LAB2', map: true },
  rack:    { label: 'Server Rack',     room: 'CS Lab 2',       building: 'CS Block',     code: 'CS-LAB2', map: true },
  cabinet: { label: 'Storage Cabinet', room: 'CS Lab 2',       building: 'CS Block',     code: 'CS-LAB2', map: true },
  ece1:    { label: 'ECE Lab 1',       room: 'ECE Lab 1',      building: 'ECE Block',    code: 'EC-LAB1', map: false },
  media1:  { label: 'Media Studio',    room: 'Media Studio 1', building: 'Media Centre', code: 'MD-STD1', map: false },
  robo:    { label: 'Robotics Lab',    room: 'Robotics Lab',   building: 'CS Block',     code: 'CS-ROBO', map: false },
  phy1:    { label: 'Physics Lab',     room: 'Physics Lab 1',  building: 'Science Block', code: 'SC-PHY1', map: false },
  chem1:   { label: 'Chemistry Lab',   room: 'Chemistry Lab 1', building: 'Science Block', code: 'SC-CHM1', map: false },
  lib:     { label: 'Library Media Desk', room: 'Library Media Desk', building: 'Library',  code: 'LB-DESK', map: false },
};
function locPath(key) {
  const l = LOCS[key]; if (!l) return 'Unknown place';
  return l.room === l.label ? `${l.building} › ${l.room}` : `${l.building} › ${l.room} › ${l.label}`;
}
const DEPTS = ['CSE Block', 'ECE Block', 'Science Block', 'Media Centre', 'Library', 'Admin Office'];

/* Asset IDs are partitioned DEPT-ROOM-TYPE-NUM and always SHOWN in chunks. */
const ID_PATTERN = /^[A-Z]{2,4}-[A-Z0-9]{2,6}-[A-Z]{3}-\d{2}$/;
const idParts = (id) => String(id || '').split('-').filter(Boolean);
const chunk = (id) => `<span class="aid" aria-label="${esc(id)}">${idParts(id).map(esc).join('<i aria-hidden="true">·</i>')}</span>`;
const chunkText = (id) => idParts(id).join(' · ');
const normId = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* Auto-format an ID while typing: capitals, any separator becomes "-",
   and a trailing "PRJ01" is split into "PRJ-01". */
function formatIdInput(raw) {
  let s = String(raw).toUpperCase().replace(/[\s._·/]+/g, '-').replace(/[^A-Z0-9-]/g, '').replace(/-{2,}/g, '-');
  const parts = s.split('-');
  if (parts.length === 3 && /^[A-Z]{3}\d+$/.test(parts[2])) { parts.splice(2, 1, parts[2].slice(0, 3), parts[2].slice(3)); }
  return parts.slice(0, 4).join('-').slice(0, 22);
}

const ROLES = {
  tech:    { title: 'Lab Technician',   person: 'Karthik Subramanian', first: 'Karthik', desc: 'Lend out, take back and look after the equipment.', icon: 'i-wrench' },
  faculty: { title: 'Faculty',          person: 'Dr. Priya Raman',     first: 'Priya',   desc: 'Book equipment for your classes and see what you have.', icon: 'i-calendar' },
  admin:   { title: 'Department Admin', person: 'Meera Iyer',          first: 'Meera',   desc: 'Keep an eye on late items, repairs and reports.', icon: 'i-chart' },
};

/* Sign-in accounts. A front-end demo only: there is no server, so these
   live in the page. Every demo account uses the same password. */
const DEMO_PASSWORD = 'campus123';
const ACCOUNTS = [
  { email: 'karthik.s@college.edu',   password: DEMO_PASSWORD, role: 'tech' },
  { email: 'priya.raman@college.edu', password: DEMO_PASSWORD, role: 'faculty' },
  { email: 'meera.iyer@college.edu',  password: DEMO_PASSWORD, role: 'admin' },
];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_MAX_TRIES = 5, LOGIN_LOCK_MS = 30000;
const accountFor = (role) => ACCOUNTS.find((a) => a.role === role);

/* Secure by Default: a control a role can't use is simply not rendered. */
const CAN = {
  lend:    ['tech', 'admin'],
  edit:    ['tech', 'admin'],
  move:    ['tech'],
  add:     ['tech', 'admin'],
  board:   ['tech', 'admin'],
  remind:  ['tech', 'admin'],
  retire:  ['admin'],
  reports: ['admin'],
  book:    ['faculty', 'tech', 'admin'],
  report:  ['tech', 'faculty', 'admin'],
};
const can = (what) => !!state.role && CAN[what].includes(state.role);

const QR_LIB = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.5.2/qrcode.min.js';

/* ═════════════════════════════════════════════════════════════════════════
   §2  PRINCIPLES REGISTRY — the teaching layer
   Only visible in Professor Mode. `view` is where the tour finds it;
   `prep` sets the screen up (e.g. opens the side panel) before spotlighting.
   Unit numbers are set here once; change them to match your syllabus.
   ═════════════════════════════════════════════════════════════════════════ */

const PRINCIPLES = [
  { key: 'where-am-i', unit: 1, name: 'Signpost: "Where am I?"', why: 'The active tab and the short breadcrumb in every page header always show your position.' },
  { key: 'where-been', unit: 1, name: 'Signpost: "Where have I been?"', why: 'Recent remembers the screens and items you visited, so you can jump back without retracing steps.' },
  { key: 'where-go', unit: 1, name: 'Signpost: "Where else can I go?"', why: 'Every destination is a visible tab: nothing hides behind menus.' },
  { key: 'bypass', unit: 1, name: 'Forward navigation bypass', why: 'Experts skip the menus: "/" jumps to search and Ctrl/⌘+K runs typed commands.' },
  { key: 'flat', unit: 1, name: 'Flat hierarchy', why: 'Four tabs (plus Reports for admins) and every task is within two clicks.' },
  { key: 'mapping', unit: 2, name: 'Natural mapping', why: 'The map is drawn as you see the lab from the door, so the screen matches the room.', view: 'map' },
  { key: 'affordance', unit: 2, name: 'Affordances & signifiers', why: 'A pencil on hover says "you can edit this"; the grip dots say "you can drag this".', view: 'assets' },
  { key: 'status-lang', unit: 2, name: 'Consistent status language', why: 'Five statuses, each always shown as colour + icon + word, so nobody relies on colour alone.', view: 'home' },
  { key: 'chunking', unit: 2, name: 'Short groups (7 ± 2)', why: 'Lists stop at about seven items; longer ones get search, filters or "Show all".', view: 'home' },
  { key: 'excise', unit: 3, name: 'Zero GUI excise', why: 'The cursor starts in the first field, Enter moves on, and sensible defaults are already filled in.', view: 'borrow' },
  { key: 'memory', unit: 3, name: 'Memory & auto-customisation', why: 'Your role, department, usual loan length, recent items and comfort settings are remembered.', view: 'borrow' },
  { key: 'inout', unit: 3, name: "Don't separate input from output", why: 'Values are edited right where they are shown: click the text, change it, done.', view: 'assets' },
  { key: 'modeless', unit: 3, name: 'Modeless side panel', why: 'Details open beside the page, never block it, and stay open while you switch tabs.', prep: 'open-panel' },
  { key: 'seatbelt', unit: 3, name: 'Software seatbelt (the only modal)', why: 'Only retiring an asset stops you: it explains the result, Cancel is the default, and you type the ID.', prep: 'open-panel' },
  { key: 'undo', unit: 3, name: 'Multi-level undo / redo', why: 'Every change can be undone, from the toast, from the Changes list, or with Ctrl/⌘+Z.' },
  { key: 'closure', unit: 3, name: 'Closure feedback', why: 'Each finished task confirms itself in plain words, with Undo, so you know it worked.', prep: 'demo-toast' },
  { key: 'partitioned-id', unit: 4, name: 'Partitioned IDs', why: 'IDs follow DEPT-ROOM-TYPE-NUM, are auto-formatted and suggested, and shown in readable chunks.', prep: 'open-panel' },
  { key: 'not-null', unit: 4, name: 'Required fields (NOT NULL)', why: 'A missing name or place is caught as you type, with a friendly message instead of a crash.', prep: 'new-asset' },
  { key: 'unique', unit: 4, name: 'Unique IDs (UNIQUE)', why: 'A duplicate ID is spotted live and the next free ID is offered as a one-click fix.', prep: 'new-asset' },
  { key: 'check', unit: 4, name: 'Valid values (CHECK)', why: 'Return dates must be after today and quantities at least 1, and each error offers the fix.', view: 'borrow' },
  { key: 'fk', unit: 4, name: 'Valid references (FOREIGN KEY)', why: 'You can only lend real equipment to known people; typos get a "Did you mean…?".', view: 'borrow' },
  { key: 'personas', unit: 5, name: 'Task-centred design for 3 personas', why: 'Each role sees its three most likely tasks first (design for the probable) and can still reach everything else (provide for the possible).', view: 'home' },
  { key: 'thumb', unit: 5, name: 'Mobile Rule of Thumb', why: 'On phones the tabs move to a bottom bar in thumb reach, targets are 44px and the panel becomes a bottom sheet.' },
  { key: 'security', unit: 5, name: 'Usable security', why: 'Pick a role, no passwords. Controls a role cannot use are not shown at all, and undo history is kept per role.' },
];
const P_BY_KEY = Object.fromEntries(PRINCIPLES.map((p, i) => [p.key, { ...p, n: i + 1 }]));
const UNIT_NAMES = { 1: 'Navigation', 2: 'Perception & mapping', 3: 'Interaction behaviour', 4: 'Data integrity', 5: 'Users, context & security' };
/* Course vocabulary that only renders in Professor Mode. */
const jargon = (text) => `<span class="jargon">${esc(text)}</span>`;

/* ═════════════════════════════════════════════════════════════════════════
   §3  SEED DATA — dates are relative to today, so the demo always has
   one late item, one due soon and one in repair.
   ═════════════════════════════════════════════════════════════════════════ */

function seed() {
  const t = today();
  const at = (daysAgo, h = 10) => { const d = parseIso(addDays(t, -daysAgo)); d.setHours(h, 15); return d.getTime(); };
  const A = (id, name, type, qty, loc, status, loan, notes, log) => ({ id, name, type, qty, loc, status, loan: loan || null, notes: notes || '', log });
  return {
    assets: [
      A('CS-LAB2-PRJ-01', 'Sony Laser Projector', 'PRJ', 1, 'podium', 'ready', null,
        'VPL-PHZ61, 6,400 lumens. The remote is in the podium drawer.',
        [{ t: at(120), text: 'Added to CampusGrid' }, { t: at(9, 15), text: 'Returned by Dr. Priya Raman, on time' }]),
      A('CS-LAB2-MAC-04', 'MacBook Pro M3 Lab Kit', 'MAC', 6, 'benchA', 'loan',
        { to: 'Rahul Menon', dept: 'CSE Block', out: addDays(t, -8), due: addDays(t, -2), reminders: 0 },
        'Six 14-inch laptops with chargers, in a padded trolley case.',
        [{ t: at(200), text: 'Added to CampusGrid' }, { t: at(8, 11), text: 'Lent to Rahul Menon for the hackathon' }]),
      A('CS-LAB2-IOT-07', 'Arduino IoT Sensor Kit', 'IOT', 12, 'benchB', 'loan',
        { to: 'Ananya Krishnan', dept: 'ECE Block', out: addDays(t, -2), due: addDays(t, 1), reminders: 0 },
        'Uno R4 WiFi boards with DHT22, ultrasonic and PIR sensors.',
        [{ t: at(90), text: 'Added to CampusGrid' }, { t: at(2, 14), text: 'Lent to Ananya Krishnan' }]),
      A('CS-LAB2-NET-02', 'Cisco Catalyst 9200 Switch', 'NET', 1, 'rack', 'repair', null,
        '24-port PoE+ access switch for the lab network.',
        [{ t: at(300), text: 'Added to CampusGrid' }, { t: at(3, 9), text: 'Problem reported: ports 12–24 stopped linking' }, { t: at(3, 12), text: 'Repair started' }]),
      A('EC-LAB1-OSC-03', 'Keysight Digital Oscilloscope', 'OSC', 2, 'ece1', 'ready', null,
        'DSOX1204G, 4 channels, 200 MHz. Probes in the drawer below.',
        [{ t: at(150), text: 'Added to CampusGrid' }]),
      A('CS-LAB2-CHR-01', 'Ergonomic Lab Chairs', 'CHR', 24, 'benchC', 'ready', null,
        'Height-adjustable mesh chairs.',
        [{ t: at(400), text: 'Added to CampusGrid' }, { t: at(1, 16), text: 'Problem reported: two chairs have a broken height lever' }]),
      A('MD-STD1-CAM-02', 'Canon EOS R6 DSLR Kit', 'CAM', 1, 'media1', 'loan',
        { to: 'Dr. Farah Siddiqui', dept: 'Media Centre', out: addDays(t, -1), due: addDays(t, 5), reminders: 0 },
        'Body, 24–105 mm lens, two batteries and a 128 GB card.',
        [{ t: at(60), text: 'Added to CampusGrid' }, { t: at(1, 10), text: 'Lent to Dr. Farah Siddiqui' }]),
      A('CS-LAB2-SRV-01', 'Dell PowerEdge R650 Server', 'SRV', 1, 'rack', 'ready', null,
        'Hosts the lab Git server and student VMs.',
        [{ t: at(500), text: 'Added to CampusGrid' }]),
      A('CS-LAB2-PRJ-02', 'Epson Short-Throw Projector', 'PRJ', 1, 'cabinet', 'ready', null,
        'EB-770F, 4,100 lumens. Spare for the podium; HDMI and USB-C cables in the bag.',
        [{ t: at(180), text: 'Added to CampusGrid' }]),
      A('CS-LAB2-MAC-05', 'Dell Latitude 5440 Lab Kit', 'MAC', 10, 'benchC', 'ready', null,
        'Ten 14-inch Windows laptops with Ubuntu dual-boot, in a charging cart.',
        [{ t: at(160), text: 'Added to CampusGrid' }]),
      A('CS-LAB2-IOT-08', 'Raspberry Pi 5 Cluster Kit', 'IOT', 8, 'benchB', 'ready', null,
        'Eight Pi 5 (8 GB) boards, PoE HATs and a mini switch for distributed-systems labs.',
        [{ t: at(75), text: 'Added to CampusGrid' }, { t: at(12, 15), text: 'Returned by Prof. Venkatesh Rao, on time' }]),
      A('CS-LAB2-NET-03', 'Ubiquiti Wi-Fi 6 Access Points', 'NET', 4, 'cabinet', 'ready', null,
        'U6+ access points with mounting brackets, for the networking practicals.',
        [{ t: at(110), text: 'Added to CampusGrid' }]),
      A('CS-LAB2-VRH-01', 'Meta Quest 3 VR Headsets', 'VRH', 5, 'cabinet', 'loan',
        { to: 'Prof. Venkatesh Rao', dept: 'CSE Block', out: addDays(t, -3), due: addDays(t, 4), reminders: 0 },
        'Five 128 GB headsets with Elite straps and a charging dock.',
        [{ t: at(45), text: 'Added to CampusGrid' }, { t: at(3, 10), text: 'Lent to Prof. Venkatesh Rao for the HCI module' }]),
      A('CS-ROBO-ROB-01', 'TurtleBot 4 Robot Kit', 'ROB', 3, 'robo', 'ready', null,
        'ROS 2 mobile robots with lidar and OAK-D camera. Charge docks on the back wall.',
        [{ t: at(140), text: 'Added to CampusGrid' }]),
      A('CS-ROBO-PRT-01', 'Prusa MK4 3D Printer', 'PRT', 2, 'robo', 'repair', null,
        'PLA and PETG only. Spare 0.4 mm nozzles in the blue box.',
        [{ t: at(220), text: 'Added to CampusGrid' }, { t: at(4, 13), text: 'Problem reported: printer 2 under-extrudes after 10 minutes' }, { t: at(2, 10), text: 'Repair started' }]),
      A('CS-ROBO-DRN-01', 'DJI Tello EDU Drone Pack', 'DRN', 6, 'robo', 'loan',
        { to: 'Vikram Reddy', dept: 'CSE Block', out: addDays(t, -5), due: addDays(t, 1), reminders: 0 },
        'Six programmable drones, 18 batteries and propeller guards. Indoor use only.',
        [{ t: at(95), text: 'Added to CampusGrid' }, { t: at(5, 11), text: 'Lent to Vikram Reddy for the robotics club' }]),
      A('EC-LAB1-PSU-01', 'Rigol DP832 Power Supplies', 'PSU', 4, 'ece1', 'ready', null,
        'Triple-output 195 W bench supplies. Leads hang on the side rail.',
        [{ t: at(260), text: 'Added to CampusGrid' }]),
      A('EC-LAB1-IOT-02', 'ESP32 Development Kits', 'IOT', 20, 'ece1', 'loan',
        { to: 'Sneha Pillai', dept: 'ECE Block', out: addDays(t, -11), due: addDays(t, -1), reminders: 1 },
        'ESP32-S3 DevKitC boards with breadboards, jumpers and sensor packs.',
        [{ t: at(130), text: 'Added to CampusGrid' }, { t: at(11, 14), text: 'Lent to Sneha Pillai for the embedded systems project' }, { t: at(0, 9), text: 'Reminder sent to Sneha Pillai' }]),
      A('EC-LAB1-OSC-04', 'Tektronix Function Generator', 'OSC', 3, 'ece1', 'ready', null,
        'AFG1022, 2 channels, 25 MHz.',
        [{ t: at(240), text: 'Added to CampusGrid' }]),
      A('SC-PHY1-OSC-01', 'Fluke 117 Digital Multimeters', 'OSC', 10, 'phy1', 'ready', null,
        'True-RMS meters with test leads. Count them back in at the end of each lab.',
        [{ t: at(330), text: 'Added to CampusGrid' }]),
      A('SC-PHY1-SPC-01', 'Ocean Optics Spectrometer', 'SPC', 1, 'phy1', 'ready', null,
        'Flame-S, 350–1000 nm, with fibre and cuvette holder. Needs the lab PC with OceanView.',
        [{ t: at(210), text: 'Added to CampusGrid' }]),
      A('SC-CHM1-MIC-01', 'Olympus CX23 Microscopes', 'MIC', 8, 'chem1', 'ready', null,
        'Binocular compound microscopes, 4×–100×. Dust covers on when not in use.',
        [{ t: at(380), text: 'Added to CampusGrid' }]),
      A('SC-CHM1-SPC-01', 'UV-Vis Spectrophotometer', 'SPC', 1, 'chem1', 'ready', null,
        'Shimadzu UV-1900i. Quartz cuvettes in the drawer; book the lab PC with it.',
        [{ t: at(290), text: 'Added to CampusGrid' }]),
      A('MD-STD1-CAM-03', 'Sony FX30 Cinema Camera', 'CAM', 1, 'media1', 'ready', null,
        'Body, 18–105 mm G lens, gimbal, two batteries and a 256 GB card.',
        [{ t: at(70), text: 'Added to CampusGrid' }]),
      A('MD-STD1-AUD-01', 'Zoom H6 Audio Recorder Kit', 'AUD', 3, 'media1', 'ready', null,
        'Recorders with shotgun mics, lav mics and headphones.',
        [{ t: at(100), text: 'Added to CampusGrid' }]),
      A('LB-DESK-TAB-01', 'iPad Air Tablet Kit', 'TAB', 10, 'lib', 'loan',
        { to: 'Divya Shah', dept: 'Library', out: addDays(t, -1), due: addDays(t, 6), reminders: 0 },
        'Ten iPads with Apple Pencils and keyboard cases, in a lockable case.',
        [{ t: at(55), text: 'Added to CampusGrid' }, { t: at(1, 12), text: 'Lent to Divya Shah for the digital-literacy workshop' }]),
      A('LB-DESK-PRJ-01', 'Portable Mini Projector', 'PRJ', 2, 'lib', 'ready', null,
        'Battery-powered, for group-study rooms.',
        [{ t: at(85), text: 'Added to CampusGrid' }]),
    ],
    people: [
      { id: 'p1', name: 'Dr. Priya Raman', dept: 'CSE Block', email: 'priya.raman@college.edu' },
      { id: 'p2', name: 'Prof. Venkatesh Rao', dept: 'CSE Block', email: 'venkatesh.rao@college.edu' },
      { id: 'p3', name: 'Rahul Menon', dept: 'CSE Block', email: 'rahul.menon@student.college.edu' },
      { id: 'p4', name: 'Ananya Krishnan', dept: 'ECE Block', email: 'ananya.k@student.college.edu' },
      { id: 'p5', name: 'Dr. Farah Siddiqui', dept: 'Media Centre', email: 'farah.siddiqui@college.edu' },
      { id: 'p6', name: 'Karthik Subramanian', dept: 'CSE Block', email: 'karthik.s@college.edu' },
      { id: 'p7', name: 'Meera Iyer', dept: 'Admin Office', email: 'meera.iyer@college.edu' },
      { id: 'p8', name: 'Dr. Arjun Nair', dept: 'CSE Block', email: 'arjun.nair@college.edu' },
      { id: 'p9', name: 'Vikram Reddy', dept: 'CSE Block', email: 'vikram.reddy@student.college.edu' },
      { id: 'p10', name: 'Sneha Pillai', dept: 'ECE Block', email: 'sneha.pillai@student.college.edu' },
      { id: 'p11', name: 'Dr. Lakshmi Menon', dept: 'Science Block', email: 'lakshmi.menon@college.edu' },
      { id: 'p12', name: 'Prof. Suresh Kumar', dept: 'Science Block', email: 'suresh.kumar@college.edu' },
      { id: 'p13', name: 'Divya Shah', dept: 'Library', email: 'divya.shah@college.edu' },
      { id: 'p14', name: 'Aditya Joshi', dept: 'Media Centre', email: 'aditya.joshi@student.college.edu' },
    ],
    bookings: [
      { id: 'b1', assetId: 'CS-LAB2-PRJ-01', who: 'Prof. Venkatesh Rao', date: weekdayOnOrAfter(t, 1), start: 10, end: 11, purpose: 'Compiler Design lecture' },
      { id: 'b2', assetId: 'EC-LAB1-OSC-03', who: 'Dr. Priya Raman', date: weekdayOnOrAfter(t, 2), start: 14, end: 16, purpose: 'Signals lab demo' },
      { id: 'b3', assetId: 'CS-LAB2-PRJ-01', who: 'Dr. Priya Raman', date: weekdayOnOrAfter(t, 3), start: 9, end: 10, purpose: 'HCI guest talk' },
      { id: 'b4', assetId: 'CS-ROBO-ROB-01', who: 'Dr. Arjun Nair', date: weekdayOnOrAfter(t, 1), start: 14, end: 17, purpose: 'ROS 2 navigation lab' },
      { id: 'b5', assetId: 'SC-PHY1-SPC-01', who: 'Dr. Lakshmi Menon', date: weekdayOnOrAfter(t, 2), start: 10, end: 12, purpose: 'Atomic spectra practical' },
      { id: 'b6', assetId: 'SC-CHM1-MIC-01', who: 'Prof. Suresh Kumar', date: weekdayOnOrAfter(t, 2), start: 9, end: 11, purpose: 'Cell biology practical' },
      { id: 'b7', assetId: 'CS-LAB2-MAC-05', who: 'Dr. Priya Raman', date: weekdayOnOrAfter(t, 4), start: 11, end: 13, purpose: 'Usability testing workshop' },
      { id: 'b8', assetId: 'MD-STD1-CAM-03', who: 'Dr. Farah Siddiqui', date: weekdayOnOrAfter(t, 3), start: 13, end: 16, purpose: 'Documentary shoot' },
      { id: 'b9', assetId: 'CS-LAB2-IOT-08', who: 'Prof. Venkatesh Rao', date: weekdayOnOrAfter(t, 5), start: 10, end: 12, purpose: 'Distributed systems lab' },
    ],
    tickets: [
      { id: 'r1', assetId: 'CS-LAB2-NET-02', text: 'Ports 12–24 stopped linking after the power cut.', stage: 'repair', by: 'Karthik Subramanian', date: addDays(t, -3) },
      { id: 'r2', assetId: 'CS-LAB2-CHR-01', text: 'Two chairs have a broken height lever.', stage: 'reported', by: 'Dr. Priya Raman', date: addDays(t, -1) },
      { id: 'r3', assetId: 'CS-ROBO-PRT-01', text: 'Printer 2 under-extrudes after about 10 minutes. Probably a clogged nozzle.', stage: 'repair', by: 'Dr. Arjun Nair', date: addDays(t, -4) },
      { id: 'r4', assetId: 'SC-PHY1-OSC-01', text: 'One multimeter shows no reading on the 10 A range. Fuse may be blown.', stage: 'reported', by: 'Dr. Lakshmi Menon', date: addDays(t, -2) },
      { id: 'r5', assetId: 'MD-STD1-AUD-01', text: 'Left channel crackles on recorder 2.', stage: 'fixed', by: 'Aditya Joshi', date: addDays(t, -15) },
    ],
    returns: [
      { id: 'h1', assetId: 'CS-LAB2-PRJ-01', who: 'Dr. Priya Raman', out: addDays(t, -12), due: addDays(t, -9), back: addDays(t, -9) },
      { id: 'h2', assetId: 'MD-STD1-CAM-02', who: 'Rahul Menon', out: addDays(t, -20), due: addDays(t, -17), back: addDays(t, -14) },
      { id: 'h3', assetId: 'CS-LAB2-IOT-07', who: 'Ananya Krishnan', out: addDays(t, -25), due: addDays(t, -18), back: addDays(t, -18) },
      { id: 'h4', assetId: 'EC-LAB1-OSC-03', who: 'Prof. Venkatesh Rao', out: addDays(t, -30), due: addDays(t, -27), back: addDays(t, -26) },
      { id: 'h5', assetId: 'CS-LAB2-MAC-04', who: 'Rahul Menon', out: addDays(t, -40), due: addDays(t, -37), back: addDays(t, -37) },
      { id: 'h6', assetId: 'CS-LAB2-IOT-08', who: 'Prof. Venkatesh Rao', out: addDays(t, -19), due: addDays(t, -12), back: addDays(t, -12) },
      { id: 'h7', assetId: 'CS-ROBO-DRN-01', who: 'Vikram Reddy', out: addDays(t, -33), due: addDays(t, -30), back: addDays(t, -27) },
      { id: 'h8', assetId: 'MD-STD1-CAM-03', who: 'Aditya Joshi', out: addDays(t, -22), due: addDays(t, -20), back: addDays(t, -20) },
      { id: 'h9', assetId: 'EC-LAB1-PSU-01', who: 'Sneha Pillai', out: addDays(t, -45), due: addDays(t, -38), back: addDays(t, -36) },
      { id: 'h10', assetId: 'LB-DESK-TAB-01', who: 'Divya Shah', out: addDays(t, -28), due: addDays(t, -26), back: addDays(t, -26) },
      { id: 'h11', assetId: 'SC-CHM1-MIC-01', who: 'Prof. Suresh Kumar', out: addDays(t, -16), due: addDays(t, -15), back: addDays(t, -15) },
    ],
  };
}
const COLLECTIONS = ['assets', 'people', 'bookings', 'tickets', 'returns'];

/* ═════════════════════════════════════════════════════════════════════════
   §4  STATE & PERSISTENCE — the one central state object
   ═════════════════════════════════════════════════════════════════════════ */

const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: keep working in memory */ } },
};
/* data/hist keys are v3: the seed grew, so older saved data is replaced once. */
const KEY = { data: 'cg3.data', role: 'cg2.role', session: 'cg2.session', prof: 'cg2.prof', prefs: (r) => `cg2.prefs.${r}`, hist: (r) => `cg3.hist.${r}` };
const DEFAULT_PREFS = () => ({ dept: null, loanDays: 3, bookLen: 1, recent: [], comfort: { large: false, contrast: false, motion: false }, toured: false });

const state = {
  data: null,            // { assets, people, bookings, tickets, returns } — only commit() changes it
  role: null,            // 'tech' | 'faculty' | 'admin'
  prof: false,           // Professor Mode (teaching layer)
  prefs: DEFAULT_PREFS(),// remembered per role
  hist: { undo: [], redo: [] }, // per role
  route: { view: 'home', sub: '' },
  ui: {
    panel: null,         // { type: 'asset'|'new'|'report'|'shortcuts', id? }
    filter: { q: '', status: 'all', type: 'all', showAll: false },
    editing: null,       // { id, field, value, error }
    borrow: { assetId: null, what: '', who: '', personOk: false, dueDays: null, due: null, deptOverride: null, showUsual: false, error: {} },
    ret: { q: '', error: null },
    book: { assetId: 'CS-LAB2-PRJ-01', week: 0, sel: null, len: null, purpose: '', conflict: null },
    importPreview: null,
    pulse: null,
    newAsset: null,
    showAllHistory: false,
    login: { email: '', remember: true, show: false, error: {}, tries: 0, lockUntil: 0 },
  },
};

function loadData() {
  const d = store.get(KEY.data, null);
  state.data = d && Array.isArray(d.assets) ? d : seed();
  COLLECTIONS.forEach((c) => { if (!Array.isArray(state.data[c])) state.data[c] = seed()[c]; });
}
const saveData = () => store.set(KEY.data, state.data);
function loadRole(role) {
  state.role = role;
  state.prefs = { ...DEFAULT_PREFS(), ...store.get(KEY.prefs(role), {}) };
  state.prefs.comfort = { ...DEFAULT_PREFS().comfort, ...state.prefs.comfort };
  state.hist = store.get(KEY.hist(role), { undo: [], redo: [] });
  applyComfort();
}

/* Session: "Keep me signed in" stores it in localStorage; otherwise it
   lasts until the tab is closed (sessionStorage). */
function saveSession(role, remember) {
  const s = JSON.stringify({ role, email: accountFor(role)?.email, at: Date.now() });
  try { (remember ? localStorage : sessionStorage).setItem(KEY.session, s); } catch { /* private mode */ }
}
function readSession() {
  for (const s of [() => sessionStorage, () => localStorage]) {
    try { const v = JSON.parse(s().getItem(KEY.session) || 'null'); if (v && ROLES[v.role]) return v; } catch { /* blocked storage */ }
  }
  return null;
}
function clearSession() {
  for (const s of [() => sessionStorage, () => localStorage]) { try { s().removeItem(KEY.session); s().removeItem(KEY.role); } catch { /* blocked storage */ } }
}
const savePrefs = () => state.role && store.set(KEY.prefs(state.role), state.prefs);
const saveHist = () => state.role && store.set(KEY.hist(state.role), state.hist);

/* ═════════════════════════════════════════════════════════════════════════
   §5  COMMIT · UNDO · REDO
   commit(label, mutate) snapshots the data, runs the mutation, and stores
   only the records that changed (before/after). Undo re-applies "before",
   redo re-applies "after". Any single step can be undone on its own unless
   a later step touched the same record — then the later ones go first.
   ═════════════════════════════════════════════════════════════════════════ */

const HISTORY_LIMIT = 20;

function diffData(a, b) {
  const patch = [];
  COLLECTIONS.forEach((coll) => {
    const A = a[coll], B = b[coll];
    const ai = new Map(A.map((r, i) => [r.id, i])), bi = new Map(B.map((r, i) => [r.id, i]));
    new Set([...ai.keys(), ...bi.keys()]).forEach((id) => {
      const x = ai.has(id) ? A[ai.get(id)] : null, y = bi.has(id) ? B[bi.get(id)] : null;
      if (JSON.stringify(x) !== JSON.stringify(y)) patch.push({ coll, id, before: x, after: y, bi: ai.get(id), ai: bi.get(id) });
    });
  });
  return patch;
}
function applyPatch(patch, dir) {
  const list = dir === 'undo' ? [...patch].reverse() : patch;
  list.forEach((p) => {
    const val = dir === 'undo' ? p.before : p.after;
    const at = dir === 'undo' ? p.bi : p.ai;
    const arr = state.data[p.coll];
    const i = arr.findIndex((r) => r.id === p.id);
    if (val == null) { if (i >= 0) arr.splice(i, 1); }
    else if (i >= 0) arr[i] = clone(val);
    else arr.splice(Math.min(at ?? arr.length, arr.length), 0, clone(val));
  });
}

/** The ONLY way data changes. Returns the history entry (or null if nothing changed). */
function commit(label, mutate, opts = {}) {
  const before = clone(state.data);
  mutate(state.data);
  const patch = diffData(before, state.data);
  if (!patch.length) return null;
  const entry = { id: uid(), label, t: Date.now(), patch };
  state.hist.undo.push(entry);
  if (state.hist.undo.length > HISTORY_LIMIT) state.hist.undo.shift();
  state.hist.redo = [];
  saveData(); saveHist();
  render();
  if (opts.toast !== false) toast(opts.toastText || label, { undoId: entry.id, tone: opts.tone });
  return entry;
}
function undo() {
  const e = state.hist.undo.pop();
  if (!e) { toast('Nothing to undo yet.'); return; }
  applyPatch(e.patch, 'undo');
  state.hist.redo.push(e);
  saveData(); saveHist(); render();
  toast(`Undone: ${e.label}`, { redo: true });
}
function redo() {
  const e = state.hist.redo.pop();
  if (!e) { toast('Nothing to redo.'); return; }
  applyPatch(e.patch, 'redo');
  state.hist.undo.push(e);
  saveData(); saveHist(); render();
  toast(`Redone: ${e.label}`, { undoId: e.id });
}
/** Undo one specific step from the Changes list. */
function undoEntry(id) {
  const U = state.hist.undo;
  const idx = U.findIndex((e) => e.id === id);
  if (idx < 0) return;
  if (idx === U.length - 1) { undo(); return; }
  const target = U[idx];
  const keys = new Set(target.patch.map((p) => `${p.coll}:${p.id}`));
  const clash = U.slice(idx + 1).some((e) => e.patch.some((p) => keys.has(`${p.coll}:${p.id}`)));
  if (clash) {
    const n = U.length - idx;
    while (U.length > idx) { const e = U.pop(); applyPatch(e.patch, 'undo'); state.hist.redo.push(e); }
    saveData(); saveHist(); render();
    toast(`Undid ${n} changes. The later ones changed the same item, so they went first.`, { redo: true });
    return;
  }
  U.splice(idx, 1);
  applyPatch(target.patch, 'undo');
  state.hist.redo.push(target);
  saveData(); saveHist(); render();
  toast(`Undone: ${target.label}`, { redo: true });
}

/* ═════════════════════════════════════════════════════════════════════════
   §6  DERIVED DATA
   ═════════════════════════════════════════════════════════════════════════ */

const me = () => ROLES[state.role]?.person || '';
const assetById = (id) => state.data.assets.find((a) => a.id === id);
const liveAssets = () => state.data.assets.filter((a) => a.status !== 'retired');
const personByName = (n) => state.data.people.find((p) => p.name === n);

function statusOf(a) {
  if (!a) return 'ready';
  if (a.status === 'repair' || a.status === 'retired') return a.status;
  if (a.status === 'loan' && a.loan) {
    const t = today();
    if (a.loan.due < t) return 'late';
    if (a.loan.due <= addDays(t, 1)) return 'due';
    return 'loan';
  }
  return 'ready';
}
function counts() {
  const c = { ready: 0, loan: 0, due: 0, late: 0, repair: 0 };
  liveAssets().forEach((a) => { c[statusOf(a)]++; });
  return c;
}
const isOut = (a) => ['loan', 'due', 'late'].includes(statusOf(a));
const openTickets = () => state.data.tickets.filter((t) => t.stage !== 'fixed');
const firstName = (n) => String(n).replace(/^(Dr\.|Prof\.|Mr\.|Mrs\.|Ms\.)\s+/, '').split(' ')[0];

/* Fuzzy finders used by search, the command palette and "Did you mean…?". */
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function findAssets(q, { includeRetired = false } = {}) {
  const raw = String(q || '').trim().toLowerCase();
  if (!raw) return [];
  const nq = normId(raw).toLowerCase();
  const words = raw.split(/\s+/).filter(Boolean);
  const pool = includeRetired ? state.data.assets : liveAssets();
  return pool.map((a) => {
    const nid = normId(a.id).toLowerCase();
    const hay = `${a.name} ${TYPES[a.type]} ${LOCS[a.loc]?.label || ''} ${a.loan?.to || ''}`.toLowerCase();
    let score = 0;
    if (nid === nq) score = 100;
    else if (nq.length >= 3 && nid.endsWith(nq)) score = 80;
    else if (nq.length >= 3 && nid.includes(nq)) score = 60;
    if (words.every((w) => hay.includes(w))) score = Math.max(score, 50 + (a.name.toLowerCase().startsWith(raw) ? 10 : 0));
    return { a, score };
  }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score).map((x) => x.a);
}
function closestAssetById(q) {
  const nq = normId(q); if (nq.length < 4) return null;
  let best = null, bd = 99;
  liveAssets().forEach((a) => { const d = lev(nq, normId(a.id)); if (d < bd) { bd = d; best = a; } });
  return bd <= 3 ? best : null;
}
function findPeople(q) {
  const raw = String(q || '').trim().toLowerCase(); if (!raw) return [];
  const words = raw.split(/\s+/);
  return state.data.people.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)));
}
function closestPerson(q) {
  const raw = String(q || '').trim().toLowerCase(); if (raw.length < 3) return null;
  let best = null, bd = 99;
  state.data.people.forEach((p) => {
    const d = Math.min(lev(raw, p.name.toLowerCase()), ...p.name.toLowerCase().split(' ').map((w) => lev(raw, w)));
    if (d < bd) { bd = d; best = p; }
  });
  return bd <= 2 ? best : null;
}

/* ═════════════════════════════════════════════════════════════════════════
   §7  VALIDATION — integrity rules, explained in plain words with the fix
   built in. Constraint names (NOT NULL, UNIQUE, CHECK…) are wrapped in
   jargon() so they only appear in Professor Mode.
   ═════════════════════════════════════════════════════════════════════════ */

function nextFreeId(prefix) {
  const used = new Set(state.data.assets.map((a) => a.id));
  for (let n = 1; n < 100; n++) { const id = `${prefix}-${String(n).padStart(2, '0')}`; if (!used.has(id)) return id; }
  return `${prefix}-99`;
}
const suggestId = (loc, type) => nextFreeId(`${LOCS[loc]?.code || 'CS-LAB2'}-${type || 'PRJ'}`);

/** Returns { field: {msg, fix?:{label, value}} } for a draft asset. */
function validateAsset(d) {
  const err = {};
  if (!String(d.name || '').trim()) err.name = { msg: `Give it a name people will recognise, like "Epson Projector". ${jargon('NOT NULL · name')}` };
  if (!d.loc || !LOCS[d.loc]) err.loc = { msg: `Choose where it lives. ${jargon('NOT NULL · location → FOREIGN KEY')}` };
  const id = String(d.id || '');
  if (!id) err.id = { msg: `It needs an ID for its sticker. ${jargon('NOT NULL · asset_id')}`, fix: { label: `Use ${suggestId(d.loc, d.type)}`, value: suggestId(d.loc, d.type) } };
  else if (!ID_PATTERN.test(id)) {
    const s = suggestId(d.loc, d.type);
    err.id = { msg: `IDs look like ${esc(chunkText(s))}: department, room, type, number. ${jargon('CHECK · DEPT-ROOM-TYPE-NUM')}`, fix: { label: `Use ${s}`, value: s } };
  } else {
    const clash = state.data.assets.find((a) => a.id === id);
    if (clash) {
      const s = nextFreeId(id.split('-').slice(0, 3).join('-'));
      err.id = { msg: `This ID is already used by the ${esc(clash.name)}. Use ${esc(s)} instead? ${jargon('UNIQUE · asset_id')}`, fix: { label: 'Use it', value: s } };
    }
  }
  const q = Number(d.qty);
  if (!Number.isInteger(q) || q < 1) err.qty = { msg: `Quantity must be at least 1. ${jargon('CHECK · qty ≥ 1')}`, fix: { label: 'Use 1', value: 1 } };
  return err;
}
function validateQty(v) {
  const q = Number(v);
  if (String(v).trim() === '') return { msg: `Quantity can't be empty. ${jargon('NOT NULL · qty')}`, fix: { label: 'Use 1', value: 1 } };
  if (!Number.isInteger(q) || q < 1) return { msg: `Quantity must be a whole number, at least 1. ${jargon('CHECK · qty ≥ 1')}`, fix: { label: `Use ${Math.max(1, Math.round(q) || 1)}`, value: Math.max(1, Math.round(q) || 1) } };
  return null;
}
function validateDue(due) {
  const t = today();
  if (!due) return { msg: `Pick a return date. ${jargon('NOT NULL · due_date')}`, fix: { label: `Use ${fmtDate(addDays(t, state.prefs.loanDays))}`, value: addDays(t, state.prefs.loanDays) } };
  if (due <= t) return { msg: `The return date must be after today. Use tomorrow (${fmtDate(addDays(t, 1))})? ${jargon('CHECK · due_date > issue_date')}`, fix: { label: 'Use it', value: addDays(t, 1) } };
  if (daysBetween(t, due) > 60) return { msg: `That's over two months away. Loans can be at most 60 days. ${jargon('CHECK · loan ≤ 60 days')}`, fix: { label: 'Use 2 weeks', value: addDays(t, 14) } };
  return null;
}

/** Data-health checks for Reports. Each problem carries a one-click fix. */
function healthChecks() {
  const A = state.data.assets, live = liveAssets();
  const ids = new Map();
  A.forEach((a) => ids.set(a.id, (ids.get(a.id) || 0) + 1));
  const people = new Set(state.data.people.map((p) => p.name));
  const checks = [
    { key: 'not-null', title: 'Every item has a name, type and place', rule: 'NOT NULL',
      bad: live.filter((a) => !a.name || !TYPES[a.type] || !LOCS[a.loc]).map((a) => ({ text: `${a.id} is missing ${!a.name ? 'a name' : !TYPES[a.type] ? 'a type' : 'a place'}`, fix: 'Fill in defaults', run: () => commit(`You filled in missing details for ${a.id}`, (d) => { const x = d.assets.find((y) => y.id === a.id); x.name ||= 'Unnamed item'; if (!TYPES[x.type]) x.type = 'IOT'; if (!LOCS[x.loc]) x.loc = 'cabinet'; }) })) },
    { key: 'unique', title: 'Every ID is used only once', rule: 'UNIQUE',
      bad: [...ids].filter(([, n]) => n > 1).map(([id]) => ({ text: `${id} is used ${ids.get(id)} times`, fix: 'Give new IDs', run: () => commit(`You gave duplicate copies of ${id} new IDs`, (d) => { let first = true; d.assets.forEach((x) => { if (x.id === id) { if (first) first = false; else { const used = new Set(d.assets.map((y) => y.id)); let n = 1, nid; do { nid = `${id.split('-').slice(0, 3).join('-')}-${String(n++).padStart(2, '0')}`; } while (used.has(nid)); x.id = nid; } } }); }) })) },
    { key: 'partitioned-id', title: 'Every ID follows Dept · Room · Type · Number', rule: 'CHECK (format)',
      bad: live.filter((a) => !ID_PATTERN.test(a.id)).map((a) => ({ text: `"${a.id}" doesn't follow the pattern`, fix: 'Show item', run: () => openPanel({ type: 'asset', id: a.id }) })) },
    { key: 'check', title: 'Quantities are at least 1 and return dates come after lending', rule: 'CHECK',
      bad: [
        ...live.filter((a) => !(a.qty >= 1)).map((a) => ({ text: `${a.name} has quantity ${a.qty}`, fix: 'Set to 1', run: () => commit(`You set ${a.name} quantity to 1`, (d) => { d.assets.find((x) => x.id === a.id).qty = 1; }) })),
        ...live.filter((a) => a.loan && a.loan.due <= a.loan.out).map((a) => ({ text: `${a.name} is due back before it was lent`, fix: 'Due in 3 days', run: () => commit(`You fixed the return date of ${a.name}`, (d) => { const x = d.assets.find((y) => y.id === a.id); x.loan.due = addDays(x.loan.out, 3); }) })),
      ] },
    { key: 'fk', title: 'Every booking and loan points to real equipment and people', rule: 'FOREIGN KEY',
      bad: [
        ...state.data.bookings.filter((b) => !assetById(b.assetId) || assetById(b.assetId).status === 'retired').map((b) => ({ text: `A booking on ${fmtDate(b.date)} points to missing equipment (${b.assetId})`, fix: 'Remove booking', run: () => commit('You removed a booking for missing equipment', (d) => { d.bookings = d.bookings.filter((x) => x.id !== b.id); }) })),
        ...live.filter((a) => a.loan && !people.has(a.loan.to)).map((a) => ({ text: `${a.name} is lent to "${a.loan.to}", who isn't in the people list`, fix: 'Add person', run: () => commit(`You added ${a.loan.to} to the people list`, (d) => { d.people.push({ id: uid(), name: a.loan.to, dept: a.loan.dept || 'CSE Block', email: '' }); }) })),
      ] },
  ];
  return checks;
}

/* ═════════════════════════════════════════════════════════════════════════
   §8  ROUTER & NAVIGATION — flat: 4 tabs (+ Reports for admins)
   ═════════════════════════════════════════════════════════════════════════ */

const VIEWS = {
  home:    { label: () => 'Home',    icon: () => 'i-home' },
  map:     { label: () => 'Lab Map', icon: () => 'i-map' },
  assets:  { label: () => 'Assets',  icon: () => 'i-list' },
  borrow:  { label: () => (state.role === 'faculty' ? 'Book' : 'Borrow & Return'), icon: () => (state.role === 'faculty' ? 'i-calendar' : 'i-swap') },
  reports: { label: () => 'Reports', icon: () => 'i-chart', only: 'reports' },
};
const SUB_LABELS = { board: 'Repair board', return: 'Return', mine: 'My bookings' };
const visibleViews = () => Object.keys(VIEWS).filter((v) => !VIEWS[v].only || can(VIEWS[v].only));

function parseHash() {
  const [view, sub = ''] = location.hash.replace(/^#/, '').split('/');
  return { view: VIEWS[view] ? view : 'home', sub };
}
function go(view, sub = '') {
  const h = `#${view}${sub ? '/' + sub : ''}`;
  if (location.hash === h) onRoute(); else location.hash = h;
}
function onRoute() {
  let r = parseHash();
  if (!visibleViews().includes(r.view)) r = { view: 'home', sub: '' };
  const changed = r.view !== state.route.view || r.sub !== state.route.sub;
  state.route = r;
  state.ui.editing = null;
  closeMenu(); hideQuickcard();
  if (changed && state.role) addRecent({ kind: 'view', view: r.view, sub: r.sub });
  render();
  if (changed) {
    window.scrollTo(0, 0);
    const auto = $('#view [data-autofocus]');
    (auto || $('#pageHead h1'))?.focus({ preventScroll: true });
  }
}
function addRecent(item) {
  const same = (x) => x.kind === item.kind && (item.kind === 'asset' ? x.id === item.id : x.view === item.view && x.sub === item.sub);
  state.prefs.recent = [{ ...item, t: Date.now() }, ...state.prefs.recent.filter((x) => !same(x))].slice(0, 7);
  savePrefs();
}
function recentLabel(x) {
  if (x.kind === 'asset') return assetById(x.id)?.name || x.id;
  return VIEWS[x.view].label() + (x.sub && SUB_LABELS[x.sub] ? ` › ${SUB_LABELS[x.sub]}` : '');
}

function renderTabs() {
  $('#tabs').innerHTML = visibleViews().map((v) => {
    const on = state.route.view === v;
    return `<a href="#${v}" class="tab${on ? ' on' : ''}" ${on ? 'aria-current="page"' : ''}>${icon(VIEWS[v].icon())}<span>${esc(VIEWS[v].label())}</span></a>`;
  }).join('');
}
function pageHead({ crumbs = [], title, sentence, actions = '' }) {
  const trail = [{ label: 'Home', href: '#home' }, ...crumbs];
  const isHome = state.route.view === 'home';
  return `
    <nav class="crumbs" aria-label="You are here" data-p="where-am-i">
      ${isHome ? '<span aria-current="page">Home</span>' : trail.map((c, i) => (i === trail.length - 1
        ? `<span aria-current="page">${esc(c.label)}</span>`
        : `<a href="${c.href}">${esc(c.label)}</a>${icon('i-chevron', 'sm')}`)).join('')}
    </nav>
    <div class="head-row">
      <div><h1 tabindex="-1">${esc(title)}</h1><p class="lede">${sentence}</p></div>
      ${actions ? `<div class="head-actions">${actions}</div>` : ''}
    </div>`;
}

/* ═════════════════════════════════════════════════════════════════════════
   §9  HEADER WIDGETS — search, Recent, Changes, Help, avatar menu
   ═════════════════════════════════════════════════════════════════════════ */

function renderHeader() {
  const r = ROLES[state.role];
  $('#avatarInitials').textContent = firstName(r.person)[0] + (r.person.split(' ').pop()[0] || '');
  $('#avatarName').textContent = firstName(r.person);
  $('#avatarRole').textContent = r.title;
  const n = state.hist.undo.length;
  const c = $('#changesCount');
  c.hidden = n === 0; c.textContent = n;
  $('#changesBtn').setAttribute('aria-label', n ? `Changes, ${n} so far` : 'Changes');
  $('#profToggle').checked = state.prof;
}

/* Global search: "/" focuses it. Results are assets plus screens. */
let searchIdx = 0;
function renderSearch() {
  const inp = $('#globalSearch'), box = $('#searchResults');
  const q = inp.value.trim();
  if (!q) { box.hidden = true; inp.setAttribute('aria-expanded', 'false'); return; }
  const assets = findAssets(q).slice(0, 6);
  const screens = visibleViews().filter((v) => VIEWS[v].label().toLowerCase().includes(q.toLowerCase()));
  const items = [
    ...assets.map((a) => ({ html: `${typeIcon(a.type)}<span class="grow"><strong>${esc(a.name)}</strong>${chunk(a.id)}</span>${pill(statusOf(a))}`, action: `data-action="open-asset" data-id="${esc(a.id)}"` })),
    ...screens.map((v) => ({ html: `${icon(VIEWS[v].icon())}<span class="grow">Go to <strong>${esc(VIEWS[v].label())}</strong></span>`, action: `data-action="go" data-to="${v}"` })),
  ];
  searchIdx = Math.min(searchIdx, Math.max(0, items.length - 1));
  box.innerHTML = items.length
    ? items.map((it, i) => `<button type="button" role="option" class="menu-item${i === searchIdx ? ' active' : ''}" aria-selected="${i === searchIdx}" ${it.action}>${it.html}</button>`).join('')
      + `<div class="menu-foot">Tip: press <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>K</kbd> to type a command like “return MAC-04”.</div>`
    : `<div class="menu-empty">Nothing matches “${esc(q)}”. Try a name like “projector” or part of an ID like “MAC-04”.</div>`;
  box.hidden = false; inp.setAttribute('aria-expanded', 'true');
}

/* One floating menu element serves Recent, Changes, Help and the avatar. */
let menuOwner = null;
function openMenu(btn, html, { wide = false } = {}) {
  if (menuOwner === btn) { closeMenu(); return; }
  closeMenu();
  const m = $('#menu');
  m.innerHTML = html;
  m.classList.toggle('wide', wide);
  m.hidden = false;
  const r = btn.getBoundingClientRect();
  const w = m.offsetWidth;
  m.style.top = `${r.bottom + 6}px`;
  m.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
  btn.setAttribute('aria-expanded', 'true');
  menuOwner = btn;
  m.querySelector('button, a, input')?.focus();
}
function closeMenu() {
  if (!menuOwner) return;
  $('#menu').hidden = true;
  menuOwner.setAttribute('aria-expanded', 'false');
  menuOwner = null;
}
function refreshMenu() {           // re-render an open menu after data changes
  if (!menuOwner) return;
  const builders = { recentBtn: recentMenu, changesBtn: changesMenu, helpBtn: helpMenu, avatarBtn: avatarMenu };
  const b = builders[menuOwner.id]; if (b) $('#menu').innerHTML = b();
}

function recentMenu() {
  const items = state.prefs.recent.filter((x) => x.kind !== 'asset' || assetById(x.id));
  return `<div class="menu-title">Recent</div>` + (items.length
    ? items.map((x) => `<button type="button" role="menuitem" class="menu-item" ${x.kind === 'asset'
        ? `data-action="open-asset" data-id="${esc(x.id)}">${typeIcon(assetById(x.id).type)}`
        : `data-action="go" data-to="${x.view}" data-sub="${esc(x.sub)}">${icon(VIEWS[x.view].icon())}`}<span class="grow">${esc(recentLabel(x))}</span><small>${ago(x.t)}</small></button>`).join('')
    : `<div class="menu-empty">Nothing yet. Screens and items you open will appear here.</div>`);
}
function changesMenu() {
  const U = [...state.hist.undo].reverse();
  return `<div class="menu-title">Your changes ${jargon('undo stack · per role')}</div>
    <div class="menu-row">
      <button type="button" class="btn sm" data-action="undo" ${U.length ? '' : 'disabled'}>${icon('i-undo')}Undo</button>
      <button type="button" class="btn sm" data-action="redo" ${state.hist.redo.length ? '' : 'disabled'}>${icon('i-redo')}Redo</button>
      <span class="muted small">Ctrl/⌘+Z · Ctrl/⌘+Shift+Z</span>
    </div>` + (U.length
    ? `<ol class="change-list">${U.map((e) => `<li><span class="grow">${esc(e.label)}<small>${ago(e.t)}</small></span><button type="button" class="btn sm ghost" data-action="undo-entry" data-id="${e.id}" aria-label="Undo: ${esc(e.label)}">Undo</button></li>`).join('')}</ol>`
    : `<div class="menu-empty">No changes yet. When you lend, move or edit something it will be listed here, and you can undo it.</div>`);
}
function helpMenu() {
  return `<div class="menu-title">Help</div>
    <button type="button" role="menuitem" class="menu-item" data-action="first-tour">${icon('i-play')}<span class="grow">Quick tour<small>3 steps, under a minute</small></span></button>
    <button type="button" role="menuitem" class="menu-item" data-action="shortcuts">${icon('i-keyboard')}<span class="grow">Keyboard shortcuts</span><kbd>?</kbd></button>
    <button type="button" role="menuitem" class="menu-item" data-action="palette">${icon('i-search')}<span class="grow">Type a command</span><kbd>⌘K</kbd></button>`;
}
function avatarMenu() {
  const c = state.prefs.comfort;
  const tog = (k, label, sub) => `<button type="button" role="menuitemcheckbox" aria-checked="${c[k]}" class="menu-item" data-action="comfort" data-k="${k}"><span class="tick">${c[k] ? icon('i-check') : ''}</span><span class="grow">${label}<small>${sub}</small></span></button>`;
  return `<div class="menu-title">Signed in as</div>
    <div class="menu-who"><strong>${esc(ROLES[state.role].person)}</strong><small>${esc(ROLES[state.role].title)} · ${esc(accountFor(state.role)?.email || '')}</small></div>
    <button type="button" role="menuitem" class="menu-item" data-action="sign-out">${icon('i-in')}<span class="grow">Sign out<small>Use a different account</small></span></button>
    <div class="menu-title">Comfort ${jargon('memory · saved per user')}</div>
    ${tog('large', 'Larger text', 'Everything a little bigger')}
    ${tog('contrast', 'High contrast', 'Darker text and borders')}
    ${tog('motion', 'Reduce motion', 'No sliding or pulsing')}`;
}

/* ═════════════════════════════════════════════════════════════════════════
   §10  SCREENS: WELCOME & HOME
   ═════════════════════════════════════════════════════════════════════════ */

/* Sign in with email + password. Errors say what went wrong and offer the
   fix (a mistyped email suggests the closest account). */
function renderLogin() {
  const L = state.ui.login;
  const locked = L.lockUntil > Date.now();
  const fieldErr = (k) => (L.error[k] ? `<div class="err" role="alert" id="login-${k}-err">${L.error[k].msg}${L.error[k].fix ? ` <button type="button" class="fix" data-action="login-fix-email" data-value="${esc(L.error[k].fix)}">Use ${esc(L.error[k].fix)}</button>` : ''}</div>` : '');
  $('#pageHead').innerHTML = '';
  $('#view').innerHTML = `
    <section class="welcome-screen login-screen" aria-labelledby="welcomeTitle">
      <span class="brand-mark big" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <h1 id="welcomeTitle" tabindex="-1">Sign in to CampusGrid</h1>
      <p class="lede">Use your college email. What you can do depends on your account.</p>
      <form id="loginForm" class="login-card" novalidate data-p="security">
        <div class="field${L.error.email ? ' has-err' : ''}">
          <label for="loginEmail">College email</label>
          <input type="email" id="loginEmail" data-input="login-email" autocomplete="username" inputmode="email" spellcheck="false"
            placeholder="name@college.edu" value="${esc(L.email)}" ${L.error.email ? 'aria-invalid="true" aria-describedby="login-email-err"' : ''} ${locked ? 'disabled' : ''}>
          ${fieldErr('email')}
        </div>
        <div class="field${L.error.password ? ' has-err' : ''}">
          <label for="loginPassword">Password</label>
          <div class="input-row">
            <input type="${L.show ? 'text' : 'password'}" id="loginPassword" autocomplete="current-password"
              ${L.error.password ? 'aria-invalid="true" aria-describedby="login-password-err"' : ''} ${locked ? 'disabled' : ''}>
            <button type="button" class="btn" data-action="login-show" aria-pressed="${!!L.show}" aria-controls="loginPassword">${L.show ? 'Hide' : 'Show'}</button>
          </div>
          ${fieldErr('password')}
        </div>
        <label class="login-check"><input type="checkbox" id="loginRemember" ${L.remember ? 'checked' : ''}> Keep me signed in on this device</label>
        ${locked ? `<div class="err" role="alert">Too many wrong tries. Wait ${Math.ceil((L.lockUntil - Date.now()) / 1000)} seconds and try again.</div>` : ''}
        <button type="submit" class="btn primary login-submit" ${locked ? 'disabled' : ''}>${icon('i-out')}Sign in</button>
      </form>
      <div class="demo-accounts" data-p="personas">
        <p class="muted small">Demo accounts. Password for all three: <code>${esc(DEMO_PASSWORD)}</code></p>
        <div class="demo-list">
          ${ACCOUNTS.map((a) => { const r = ROLES[a.role]; return `
            <button type="button" class="demo-acct" data-action="login-fill" data-email="${esc(a.email)}">
              <span class="role-ico">${icon(r.icon)}</span>
              <span class="grow"><strong>${esc(r.title)}</strong><small>${esc(a.email)}</small></span>
            </button>`; }).join('')}
        </div>
      </div>
      <p class="muted small">Everything is saved on this device only.</p>
    </section>`;
  $('#panel').hidden = true;
}

function doLogin() {
  const L = state.ui.login;
  if (L.lockUntil > Date.now()) return;
  const email = $('#loginEmail').value.trim().toLowerCase();
  const password = $('#loginPassword').value;
  L.email = email; L.remember = $('#loginRemember').checked; L.error = {};
  if (!email) L.error.email = { msg: 'Enter your college email.' };
  else if (!EMAIL_PATTERN.test(email)) L.error.email = { msg: `That doesn't look like an email address. It should look like name@college.edu.` };
  if (!password) L.error.password = { msg: 'Enter your password.' };
  let acct = null;
  if (!L.error.email) {
    acct = ACCOUNTS.find((a) => a.email === email);
    if (!acct) {
      const near = ACCOUNTS.map((a) => [a.email, lev(email, a.email)]).sort((x, y) => x[1] - y[1])[0];
      L.error.email = near[1] <= 4
        ? { msg: `There's no account for ${esc(email)}. Did you mean ${esc(near[0])}?`, fix: near[0] }
        : { msg: `There's no account for ${esc(email)}. Check the spelling, or use one of the demo accounts below.` };
    }
  }
  if (acct && password && acct.password !== password) {
    L.tries += 1;
    const left = LOGIN_MAX_TRIES - L.tries;
    if (left <= 0) {
      L.tries = 0; L.lockUntil = Date.now() + LOGIN_LOCK_MS;
      setTimeout(() => { if (!state.role) { renderLogin(); $('#loginPassword')?.focus(); } }, LOGIN_LOCK_MS + 50);
    } else L.error.password = { msg: `That password isn't right. ${plural(left, 'try', 'tries')} left.` };
  }
  if (Object.keys(L.error).length || L.lockUntil > Date.now()) {
    renderLogin();
    const first = L.error.email ? '#loginEmail' : '#loginPassword';
    if (L.error.password && !L.error.email) $('#loginPassword').value = '';
    else if (password) $('#loginPassword').value = password;
    $(first)?.focus();
    return;
  }
  L.tries = 0; L.error = {}; L.show = false;
  signIn(acct.role, L.remember);
}

function signIn(role, remember) {
  loadRole(role);
  saveSession(role, remember);
  if (location.hash !== '#home') history.replaceState(null, '', '#home');
  state.route = { view: 'home', sub: '' };
  addRecent({ kind: 'view', view: 'home', sub: '' });
  teachSig = '';
  render(); $('#pageHead h1')?.focus();
  toast(`Welcome, ${ROLES[role].first}. You're signed in as ${ROLES[role].title}.`);
  if (!state.prefs.toured) setTimeout(() => startTour('intro'), 350);
}

function signOut() {
  stopScan(); closeMenu(); closePalette();
  const name = ROLES[state.role]?.first;
  clearSession();
  state.role = null;
  state.prefs = DEFAULT_PREFS(); applyComfort();
  state.hist = { undo: [], redo: [] };
  state.ui.panel = null; state.ui.editing = null; state.ui.importPreview = null;
  state.ui.borrow = { assetId: null, what: '', who: '', personOk: false, dueDays: null, due: null, showUsual: false, error: {} };
  state.ui.login = { ...state.ui.login, email: '', error: {}, show: false };
  history.replaceState(null, '', '#home');
  state.route = { view: 'home', sub: '' };
  render();
  $('#loginEmail')?.focus();
  if (name) toast(`You've signed out. See you soon, ${name}.`);
}

const TASKS = {
  tech: [
    { label: 'Lend out', sub: 'Hand equipment to someone', icon: 'i-out', to: 'borrow' },
    { label: 'Take back', sub: 'Check returned items in', icon: 'i-in', to: 'borrow/return' },
    { label: 'Report a problem', sub: 'Something broken? One line is enough', icon: 'i-flag', action: 'report' },
  ],
  faculty: [
    { label: 'Book equipment', sub: 'Reserve it for a class', icon: 'i-calendar', to: 'borrow' },
    { label: 'My bookings', sub: 'See or cancel what you booked', icon: 'i-list', to: 'borrow/mine' },
    { label: 'Find something', sub: 'Search by name or ID', icon: 'i-search', action: 'find' },
  ],
  admin: [
    { label: 'Late items', sub: 'Remind people to return them', icon: 'i-alert', to: 'borrow/return' },
    { label: 'Repair board', sub: 'Track what is being fixed', icon: 'i-wrench', to: 'assets/board' },
    { label: 'Reports', sub: 'Data health, history, CSV', icon: 'i-chart', to: 'reports' },
  ],
};

function joinAnd(parts) { return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`; }
function homeSummary() {
  const c = counts();
  if (state.role === 'faculty') {
    const mine = upcomingBookings().filter((b) => b.who === me());
    const myLate = liveAssets().filter((a) => a.loan?.to === me() && statusOf(a) === 'late').length;
    return `You have ${plural(mine.length, 'upcoming booking')}${myLate ? ` and ${plural(myLate, 'late item')}` : ' and nothing overdue'}.`;
  }
  const parts = [];
  if (c.late) parts.push(`${plural(c.late, 'item')} ${c.late === 1 ? 'is' : 'are'} late`);
  if (c.due) parts.push(`${parts.length ? c.due : plural(c.due, 'item')} ${c.due === 1 ? 'is' : 'are'} due back soon`);
  if (c.repair) parts.push(`${parts.length ? c.repair : plural(c.repair, 'item')} ${c.repair === 1 ? 'is' : 'are'} in repair`);
  const reported = state.data.tickets.filter((t) => t.stage === 'reported').length;
  if (reported && state.role === 'admin') parts.push(`${plural(reported, 'new problem')} ${reported === 1 ? 'was' : 'were'} reported`);
  return parts.length ? `${joinAnd(parts)}.` : 'Everything is where it should be.';
}
function upcomingBookings() {
  const t = today();
  return state.data.bookings.filter((b) => b.date >= t && assetById(b.assetId)?.status !== 'retired')
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

function attentionRows() {
  const rows = [];
  const add = (st, text, btn) => rows.push({ st, text, btn });
  const tk = (t) => assetById(t.assetId);
  if (state.role === 'faculty') {
    liveAssets().filter((a) => a.loan?.to === me()).forEach((a) => add(statusOf(a), `You have the <strong>${esc(a.name)}</strong>, due back ${relDay(a.loan.due)}.`, { label: 'Find on map', act: 'find-map', id: a.id }));
    upcomingBookings().filter((b) => b.who === me()).slice(0, 3).forEach((b) => add('ready', `You booked the <strong>${esc(tk(b).name)}</strong> for ${fmtDate(b.date)}, ${hourLabel(b.start)}–${hourLabel(b.end)}.`, { label: 'Find on map', act: 'find-map', id: b.assetId }));
    state.data.tickets.filter((t) => t.by === me() && t.stage !== 'fixed').forEach((t) => add('repair', `Your report on the <strong>${esc(tk(t)?.name)}</strong> is ${t.stage === 'reported' ? 'waiting for a technician' : 'being repaired'}.`, { label: 'Details', act: 'open-asset', id: t.assetId }));
    return rows;
  }
  liveAssets().filter((a) => statusOf(a) === 'late').forEach((a) => add('late', `<strong>${esc(a.name)}</strong> is ${plural(-daysBetween(today(), a.loan.due), 'day')} late. ${esc(a.loan.to)} has it.`, { label: 'Send reminder', act: 'remind', id: a.id }));
  liveAssets().filter((a) => statusOf(a) === 'due').forEach((a) => add('due', `<strong>${esc(a.name)}</strong> is due back ${relDay(a.loan.due)} from ${esc(a.loan.to)}.`, state.role === 'tech' ? { label: 'Take back', act: 'return-asset', id: a.id } : { label: 'Send reminder', act: 'remind', id: a.id }));
  state.data.tickets.filter((t) => t.stage === 'reported' && tk(t)).forEach((t) => add('repair', `New problem with the <strong>${esc(tk(t).name)}</strong>: “${esc(t.text)}”`, state.role === 'tech' ? { label: 'Start repair', act: 'ticket-stage', id: t.id, stage: 'repair' } : { label: 'Repair board', act: 'go', to: 'assets', sub: 'board' }));
  state.data.tickets.filter((t) => t.stage === 'repair' && tk(t)).forEach((t) => add('repair', `<strong>${esc(tk(t).name)}</strong> is being repaired.`, state.role === 'tech' ? { label: 'Mark fixed', act: 'ticket-stage', id: t.id, stage: 'fixed' } : { label: 'Repair board', act: 'go', to: 'assets', sub: 'board' }));
  if (state.role === 'admin') {
    const issues = healthChecks().reduce((n, c) => n + c.bad.length, 0);
    if (issues) add('late', `${plural(issues, 'data problem')} found in the records.`, { label: 'Review', act: 'go', to: 'reports' });
  }
  return rows;
}
function actionBtn(b, cls = 'btn') {
  const attrs = Object.entries({ action: b.act, id: b.id, stage: b.stage, to: b.to, sub: b.sub }).filter(([, v]) => v != null).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  return `<button type="button" class="${cls}" ${attrs}>${esc(b.label)}</button>`;
}

function screenHome() {
  const c = counts();
  const rows = attentionRows();
  const shown = rows.slice(0, 5);
  return {
    title: `${greeting()}, ${ROLES[state.role].first}.`,
    sentence: esc(homeSummary()),
    body: `
      <section class="block" aria-labelledby="hStatus">
        <h2 id="hStatus" class="sr-only">Equipment by status</h2>
        <div class="strip" data-p="status-lang">
          ${STATUS_ORDER.map((s) => `<button type="button" class="strip-item ${STATUS[s].cls}" data-action="filter-status" data-status="${s}" aria-label="${c[s]} ${STATUS[s].label}. Show them">${icon(STATUS[s].icon)}<strong>${c[s]}</strong><span>${STATUS[s].label}</span></button>`).join('<span class="dot" aria-hidden="true">·</span>')}
        </div>
      </section>

      <section class="block" aria-labelledby="hTasks">
        <h2 id="hTasks" class="h2">What would you like to do?</h2>
        <div class="tasks" data-p="personas">
          ${TASKS[state.role].map((t, i) => `<button type="button" class="task${i === 0 ? ' primary' : ''}" data-action="${t.action || 'go'}" ${t.to ? `data-to="${t.to.split('/')[0]}" data-sub="${t.to.split('/')[1] || ''}"` : ''}>
            <span class="task-ico">${icon(t.icon)}</span><strong>${esc(t.label)}</strong><small>${esc(t.sub)}</small></button>`).join('')}
        </div>
      </section>

      <section class="block" aria-labelledby="hAttention">
        <h2 id="hAttention" class="h2">Needs your attention</h2>
        ${shown.length ? `<ul class="rows" data-p="chunking">
          ${shown.map((r) => `<li class="row">${pill(r.st)}<span class="grow">${r.text}</span>${actionBtn(r.btn)}</li>`).join('')}
        </ul>${rows.length > 5 ? `<p class="muted small">…and ${rows.length - 5} more. Showing the 5 most urgent.</p>` : ''}`
        : empty('i-check', 'All clear', 'Nothing needs you right now. Take a look at the Lab Map to see where everything is.', `<a class="btn" href="#map">Open Lab Map</a>`)}
      </section>`,
  };
}
const empty = (ic, title, text, cta = '') => `<div class="empty">${icon(ic, 'lg')}<strong>${esc(title)}</strong><p>${text}</p>${cta}</div>`;

/* ═════════════════════════════════════════════════════════════════════════
   §11  SCREEN: LAB MAP — CS Lab 2 drawn as you see it from the door
   (natural mapping). Technicians drag tiles between zones.
   ═════════════════════════════════════════════════════════════════════════ */

const PLAN_ZONES = ['podium', 'benchA', 'benchB', 'benchC', 'rack', 'cabinet'];
const OTHER_ZONES = ['ece1', 'robo', 'phy1', 'chem1', 'media1', 'lib'];

function tile(a) {
  const s = statusOf(a);
  return `<button type="button" class="tile" data-status="${s}" data-action="tile" data-id="${esc(a.id)}" ${can('move') ? 'data-drag="tile"' : ''}
      aria-label="${esc(a.name)}, ${STATUS[s].label}. Press Enter for a quick look" data-p="affordance">
    ${can('move') ? `<span class="grip" title="Drag to move">${icon('i-drag')}</span>` : ''}
    <span class="tile-ico">${typeIcon(a.type)}</span>
    <span class="tile-body"><span class="tile-name">${esc(a.name)}</span>${pill(s)}</span>
  </button>`;
}
function zone(key, extraCls = '') {
  const items = liveAssets().filter((a) => a.loc === key);
  return `<div class="zone z-${key} ${extraCls}" ${can('move') ? `data-drop="tile" data-value="${key}"` : ''}>
    <div class="zone-label">${esc(LOCS[key].label)}${OTHER_ZONES.includes(key) ? `<small>${esc(LOCS[key].building)}</small>` : ''}</div>
    <div class="tiles">${items.map(tile).join('') || `<span class="zone-empty">${can('move') ? 'Empty. Drop a tile here' : 'Empty'}</span>`}</div>
  </div>`;
}
function screenMap() {
  return {
    crumbs: [{ label: 'Lab Map' }],
    title: 'Lab Map',
    sentence: can('move')
      ? 'CS Lab 2 as you see it from the door. Tap a tile for a quick look, or drag it to move it.'
      : 'CS Lab 2 as you see it from the door. Tap a tile for a quick look.',
    actions: can('add') ? `<button type="button" class="btn" data-action="print-labels">${icon('i-print')}Print labels</button>` : '',
    body: `
      <div class="plan" data-p="mapping" role="group" aria-label="Floor plan of CS Lab 2, front of the room at the top">
        <div class="plan-front" aria-hidden="true">Front of the room</div>
        <div class="zone z-wb static" aria-hidden="true"><div class="zone-label">Whiteboard</div></div>
        ${PLAN_ZONES.map((k) => zone(k)).join('')}
        <div class="plan-door"><span class="door-arc" aria-hidden="true"></span>Door · you are here</div>
      </div>
      <h2 class="h2">Elsewhere on campus</h2>
      <div class="elsewhere">${OTHER_ZONES.map((k) => zone(k, 'room')).join('')}</div>`,
    after: () => {
      const id = state.ui.pulse; if (!id) return;
      state.ui.pulse = null;
      const el = $(`.tile[data-id="${CSS.escape(id)}"]`); if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
      el.classList.add('pulse'); el.focus({ preventScroll: true });
      setTimeout(() => el.classList.remove('pulse'), 3600);
    },
  };
}
function findOnMap(id) {
  const a = assetById(id); if (!a) return;
  state.ui.pulse = id;
  if (state.route.view === 'map' && !state.route.sub) render(); else go('map');
  sr(`${a.name} is at ${LOCS[a.loc].label}, highlighted on the map.`);
}
function moveAsset(id, loc) {
  const a = assetById(id); if (!a || a.loc === loc) return;
  const from = LOCS[a.loc]?.label;
  commit(`You moved the ${a.name} to ${LOCS[loc].label}`, (d) => {
    const x = d.assets.find((y) => y.id === id);
    x.loc = loc; x.log.push({ t: Date.now(), text: `Moved from ${from} to ${LOCS[loc].label}` });
  });
}

/* Quick card: hover / focus shows it, a click pins it. */
let qcTimer = null, qcPinned = false, qcFor = null;
function showQuickcard(el, pin = false) {
  const a = assetById(el.dataset.id); if (!a) return;
  qcPinned = pin; qcFor = a.id;
  const s = statusOf(a);
  const q = $('#quickcard');
  q.innerHTML = `
    <div class="qc-head">${typeIcon(a.type, 'lg')}<div><strong>${esc(a.name)}</strong>${chunk(a.id)}</div></div>
    <div class="qc-line">${pill(s)}${a.loan ? `<span>${esc(a.loan.to)} · back ${fmtDate(a.loan.due)}</span>` : `<span>×${a.qty}</span>`}</div>
    <div class="qc-line muted small">${icon('i-pin', 'sm')}${esc(locPath(a.loc))}</div>
    <div class="qc-actions">
      <button type="button" class="btn sm" data-action="open-asset" data-id="${esc(a.id)}">Details</button>
      ${can('move') ? `<label class="sr-only" for="qcMove">Move to</label>
        <select id="qcMove" class="sm" data-change="qc-move" data-id="${esc(a.id)}">
          <option value="">Move to…</option>
          ${[...PLAN_ZONES, ...OTHER_ZONES].filter((k) => k !== a.loc).map((k) => `<option value="${k}">${esc(LOCS[k].label)}</option>`).join('')}
        </select>` : ''}
    </div>`;
  q.hidden = false;
  const r = el.getBoundingClientRect(), w = q.offsetWidth, h = q.offsetHeight;
  let top = r.bottom + 8; if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
  q.style.top = `${top}px`;
  q.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
}
function hideQuickcard(force = true) {
  clearTimeout(qcTimer);
  if (!force && qcPinned) return;
  $('#quickcard').hidden = true; qcPinned = false; qcFor = null;
}

/* Pointer-based drag & drop shared by map tiles and repair cards. Mouse
   drags from anywhere on the item; touch drags from the grip only, so the
   page can still scroll on a phone. Keyboard users get "Move to…" menus. */
let drag = null, swallowClick = false;
function dragStart(e) {
  const el = e.target.closest('[data-drag]');
  if (!el || e.button !== 0) return;
  if (e.target.closest('button:not([data-drag]), select, a, input')) return;
  if (e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
  drag = { el, kind: el.dataset.drag, id: el.dataset.id, x: e.clientX, y: e.clientY, on: false };
}
function dragMove(e) {
  if (!drag) return;
  if (!drag.on) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    const r = drag.el.getBoundingClientRect();
    drag.on = true; drag.dx = drag.x - r.left; drag.dy = drag.y - r.top;
    drag.ghost = drag.el.cloneNode(true);
    drag.ghost.classList.add('drag-ghost'); drag.ghost.style.width = `${r.width}px`;
    document.body.append(drag.ghost);
    drag.el.classList.add('drag-src'); document.body.classList.add('is-dragging');
    hideQuickcard();
  }
  e.preventDefault();
  drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`;
  const t = document.elementFromPoint(e.clientX, e.clientY)?.closest(`[data-drop="${drag.kind}"]`);
  $$('.drop-hover').forEach((z) => z !== t && z.classList.remove('drop-hover'));
  t?.classList.add('drop-hover');
}
function dragEnd(e) {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.on) return;
  swallowClick = true; setTimeout(() => { swallowClick = false; }, 0);
  d.ghost.remove(); d.el.classList.remove('drag-src'); document.body.classList.remove('is-dragging');
  $$('.drop-hover').forEach((z) => z.classList.remove('drop-hover'));
  const t = document.elementFromPoint(e.clientX, e.clientY)?.closest(`[data-drop="${d.kind}"]`);
  if (!t) return;
  if (d.kind === 'tile') moveAsset(d.id, t.dataset.value);
  if (d.kind === 'card') setTicketStage(d.id, t.dataset.value);
}

/* ═════════════════════════════════════════════════════════════════════════
   §12  SCREEN: ASSETS — read first, edit on purpose (click-to-edit)
   ═════════════════════════════════════════════════════════════════════════ */

const LIST_LIMIT = 7;

function filteredAssets() {
  const f = state.ui.filter;
  const base = f.q ? findAssets(f.q) : liveAssets();
  return base.filter((a) => (f.status === 'all' || statusOf(a) === f.status) && (f.type === 'all' || a.type === f.type));
}
function editable(a, field) {
  const s = statusOf(a);
  const ed = state.ui.editing;
  if (ed && ed.id === a.id && ed.field === field) return editorFor(a, field, ed);
  const display = field === 'status'
    ? `${pill(s)}${a.loan ? `<small>${esc(firstName(a.loan.to))} · ${fmtDate(a.loan.due)}</small>` : ''}`
    : field === 'loc' ? esc(LOCS[a.loc]?.label || '—') : `×${a.qty}`;
  const words = field === 'status' ? `Status: ${STATUS[s].label}` : field === 'loc' ? `Location: ${LOCS[a.loc]?.label}` : `Quantity: ${a.qty}`;
  if (!can('edit')) return `<span class="ro">${display}</span>`;
  return `<button type="button" class="editable" data-action="edit" data-id="${esc(a.id)}" data-field="${field}" aria-label="${esc(words)}. Change" data-p="inout affordance">${display}${icon('i-pencil', 'pencil')}</button>`;
}
function editorFor(a, field, ed) {
  const err = ed.error ? `<div class="err" role="alert">${ed.error.msg}${ed.error.fix ? ` <button type="button" class="fix" data-action="edit-fix" data-value="${esc(ed.error.fix.value)}">${esc(ed.error.fix.label)}</button>` : ''}</div>` : '';
  const common = `data-k="edit" data-id="${esc(a.id)}" data-field="${field}" class="inline-editor"`;
  if (field === 'status') {
    const opts = isOut(a)
      ? [['keep', `On loan to ${firstName(a.loan.to)}`], ['ready', 'Returned → Ready'], ['repair', 'In repair']]
      : [['ready', 'Ready'], ['repair', 'In repair'], ...(a.status === 'ready' && can('lend') ? [['lend', 'Lend out…']] : [])];
    const cur = isOut(a) ? 'keep' : a.status;
    return `<label class="sr-only" for="ed-${field}">Status</label><select id="ed-${field}" ${common} data-change="edit-commit">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${err}`;
  }
  if (field === 'loc') {
    const opt = (k) => `<option value="${k}" ${k === a.loc ? 'selected' : ''}>${esc(LOCS[k].label)}</option>`;
    return `<label class="sr-only" for="ed-${field}">Location</label><select id="ed-${field}" ${common} data-change="edit-commit"><optgroup label="CS Lab 2">${PLAN_ZONES.map(opt).join('')}</optgroup><optgroup label="Other rooms">${OTHER_ZONES.map(opt).join('')}</optgroup></select>${err}`;
  }
  return `<label class="sr-only" for="ed-${field}">Quantity</label><input id="ed-${field}" ${common} type="number" min="1" step="1" inputmode="numeric" value="${esc(ed.value ?? a.qty)}" data-p="check">${err}`;
}
function startEdit(id, field) {
  state.ui.editing = { id, field, value: null, error: null }; render();
  const ed = $('[data-k="edit"]'); ed?.focus();
  if (ed?.tagName === 'SELECT') { try { ed.showPicker?.(); } catch { /* needs a user gesture */ } }
}
function cancelEdit() { if (!state.ui.editing) return; const { id, field } = state.ui.editing; state.ui.editing = null; render(); $(`.editable[data-id="${CSS.escape(id)}"][data-field="${field}"]`)?.focus(); }
function applyEdit(id, field, value) {
  const a = assetById(id); if (!a) return;
  const done = () => { state.ui.editing = null; };
  if (field === 'loc') { done(); if (value !== a.loc) moveAsset(id, value); else render(); return; }
  if (field === 'qty') {
    const err = validateQty(value);
    if (err) { state.ui.editing = { id, field, value, error: err }; render(); $('[data-k="edit"]')?.focus(); return; }
    done();
    const q = Number(value);
    if (q === a.qty) { render(); return; }
    commit(`You changed the ${a.name} quantity from ${a.qty} to ${q}`, (d) => { const x = d.assets.find((y) => y.id === id); x.log.push({ t: Date.now(), text: `Quantity changed from ${x.qty} to ${q}` }); x.qty = q; });
    return;
  }
  // status
  if (value === 'keep' || (value === a.status && !isOut(a))) { done(); render(); return; }
  if (value === 'lend') { done(); state.ui.borrow = { ...state.ui.borrow, assetId: id, what: '' }; go('borrow'); return; }
  if (value === 'ready' && isOut(a)) { done(); returnAsset(id); return; }
  if (value === 'repair' && isOut(a)) {
    state.ui.editing = { id, field, error: { msg: `The ${esc(a.name)} is on loan to ${esc(a.loan.to)}. Take it back first, then mark it for repair.`, fix: { label: 'Take back', value: '__return' } } };
    render(); return;
  }
  done();
  if (value === 'repair') {
    commit(`You marked the ${a.name} as in repair`, (d) => {
      const x = d.assets.find((y) => y.id === id); x.status = 'repair'; x.log.push({ t: Date.now(), text: 'Marked as in repair' });
      const t = d.tickets.find((k) => k.assetId === id && k.stage === 'reported');
      if (t) t.stage = 'repair'; else d.tickets.push({ id: uid(), assetId: id, text: 'Marked for repair from the asset list.', stage: 'repair', by: me(), date: today() });
    });
  } else if (value === 'ready') {
    commit(`You marked the ${a.name} as ready`, (d) => {
      const x = d.assets.find((y) => y.id === id); x.status = 'ready'; x.log.push({ t: Date.now(), text: 'Marked as ready' });
      d.tickets.forEach((k) => { if (k.assetId === id && k.stage === 'repair') k.stage = 'fixed'; });
    });
  }
}

function screenAssets() {
  const tabs = can('board') ? `<div class="seg" role="tablist" aria-label="Asset views">
      <a role="tab" href="#assets" class="seg-btn${state.route.sub !== 'board' ? ' on' : ''}" aria-selected="${state.route.sub !== 'board'}">${icon('i-list')}All assets</a>
      <a role="tab" href="#assets/board" class="seg-btn${state.route.sub === 'board' ? ' on' : ''}" aria-selected="${state.route.sub === 'board'}">${icon('i-wrench')}Repair board</a>
    </div>` : '';
  if (state.route.sub === 'board' && can('board')) return screenBoard(tabs);
  const f = state.ui.filter;
  const all = filteredAssets();
  const list = f.showAll ? all : all.slice(0, LIST_LIMIT);
  const c = counts();
  const chip = (k, label, n, ic = '') => `<button type="button" class="chip${f.status === k ? ' on' : ''}" aria-pressed="${f.status === k}" data-action="filter-chip" data-status="${k}">${ic}${label}${n != null ? ` <span class="n">${n}</span>` : ''}</button>`;
  return {
    crumbs: [{ label: 'Assets' }],
    title: 'Assets',
    sentence: can('edit') ? 'Every piece of equipment in one list. Click a value to change it, or a name to see everything about it.' : 'Every piece of equipment in one list. Click a name to see everything about it.',
    actions: can('add') ? `<button type="button" class="btn" data-action="print-labels">${icon('i-print')}Print labels</button><button type="button" class="btn primary" data-action="new-asset">${icon('i-plus')}Add asset</button>` : '',
    body: `${tabs}
      <div class="filters">
        <label class="mini-search">${icon('i-search')}<span class="sr-only">Filter the list</span>
          <input type="search" data-k="assetsQ" data-input="filter-q" value="${esc(f.q)}" placeholder="Filter by name, ID or person" autocomplete="off"></label>
        <div class="chips" role="group" aria-label="Filter by status" data-p="status-lang">
          ${chip('all', 'All', liveAssets().length)}${STATUS_ORDER.map((s) => chip(s, STATUS[s].label, c[s], icon(STATUS[s].icon))).join('')}
        </div>
        <label class="type-filter"><span class="sr-only">Type</span>
          <select data-change="filter-type" data-k="typeFilter">
            <option value="all">All types</option>
            ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
          </select></label>
      </div>
      ${all.length ? `
      <table class="assets">
        <thead><tr><th scope="col">Equipment</th><th scope="col">Status</th><th scope="col">Location</th><th scope="col">Qty</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${list.map((a) => `
          <tr data-row="${esc(a.id)}" class="${state.ui.panel?.id === a.id ? 'sel' : ''}">
            <td class="c-name"><button type="button" class="rowlink" data-action="open-asset" data-id="${esc(a.id)}">${typeIcon(a.type)}<span><strong>${esc(a.name)}</strong>${chunk(a.id)}</span></button></td>
            <td class="c-status" data-label="Status">${editable(a, 'status')}</td>
            <td class="c-loc" data-label="Location">${editable(a, 'loc')}</td>
            <td class="c-qty" data-label="Qty">${editable(a, 'qty')}</td>
            <td class="c-act"><button type="button" class="btn icon ghost" data-action="find-map" data-id="${esc(a.id)}" aria-label="Find ${esc(a.name)} on the map" title="Find on map">${icon('i-pin')}</button></td>
          </tr>`).join('')}
        </tbody>
      </table>
      ${all.length > LIST_LIMIT ? `<button type="button" class="linkbtn more" data-action="toggle-showall" data-p="chunking">${f.showAll ? 'Show fewer' : `Show all ${all.length}`}</button>` : ''}`
      : empty('i-search', 'Nothing matches', 'Try fewer words, or clear the filters to see everything again.', `<button type="button" class="btn" data-action="clear-filters">Clear filters</button>`)}`,
  };
}

/* Repair board: Reported → In repair → Fixed. */
const STAGES = [
  { key: 'reported', title: 'Reported', hint: 'New problems land here.', next: { stage: 'repair', label: 'Start repair' } },
  { key: 'repair', title: 'In repair', hint: 'Someone is working on it.', next: { stage: 'fixed', label: 'Mark fixed' } },
  { key: 'fixed', title: 'Fixed', hint: 'Back in service.', next: null },
];
function screenBoard(tabs) {
  const cardHtml = (t) => {
    const a = assetById(t.assetId); const st = STAGES.find((s) => s.key === t.stage);
    return `<article class="kcard" data-drag="card" data-id="${t.id}" aria-label="${esc(a?.name || t.assetId)}: ${esc(t.text)}">
      <span class="grip" title="Drag to another column">${icon('i-drag')}</span>
      <div class="kcard-head">${a ? typeIcon(a.type) : ''}<button type="button" class="rowlink" data-action="open-asset" data-id="${esc(t.assetId)}"><strong>${esc(a?.name || t.assetId)}</strong></button></div>
      <p>“${esc(t.text)}”</p>
      <small class="muted">${esc(firstName(t.by))} · ${fmtDate(t.date)}</small>
      <div class="kcard-actions">
        ${st.next ? `<button type="button" class="btn sm" data-action="ticket-stage" data-id="${t.id}" data-stage="${st.next.stage}">${esc(st.next.label)}</button>` : `<button type="button" class="btn sm ghost" data-action="ticket-stage" data-id="${t.id}" data-stage="reported">Reopen</button>`}
      </div>
    </article>`;
  };
  const fixedAll = state.ui.showAllFixed;
  return {
    crumbs: [{ label: 'Assets', href: '#assets' }, { label: 'Repair board' }],
    title: 'Repair board',
    sentence: 'Track every problem from report to fix. Drag a card to the next column, or use its button.',
    actions: `<button type="button" class="btn primary" data-action="report">${icon('i-flag')}Report a problem</button>`,
    body: `${tabs}
      <div class="board">
        ${STAGES.map((s) => {
          let cards = state.data.tickets.filter((t) => t.stage === s.key);
          if (s.key === 'fixed') cards = cards.slice().reverse();
          const more = cards.length > LIST_LIMIT && !fixedAll;
          return `<section class="col" data-drop="card" data-value="${s.key}" aria-labelledby="col-${s.key}">
            <h2 class="col-head" id="col-${s.key}">${s.title} <span class="n">${cards.length}</span></h2>
            <p class="muted small">${s.hint}</p>
            <div class="col-cards">${(more ? cards.slice(0, LIST_LIMIT) : cards).map(cardHtml).join('') || `<div class="col-empty">${s.key === 'reported' ? 'No new problems. Nice.' : 'Nothing here.'}</div>`}</div>
            ${more ? `<button type="button" class="linkbtn" data-action="show-all-fixed">Show all ${cards.length}</button>` : ''}
          </section>`;
        }).join('')}
      </div>`,
  };
}
function setTicketStage(id, stage) {
  const t = state.data.tickets.find((k) => k.id === id); if (!t || t.stage === stage) return;
  const a = assetById(t.assetId);
  if (stage === 'repair' && a && isOut(a)) {
    toast(`The ${a.name} is still on loan to ${a.loan.to}. Take it back first, then start the repair.`, { action: can('lend') ? { label: 'Take back', run: () => returnAsset(a.id) } : null });
    return;
  }
  const name = a?.name || t.assetId;
  const label = stage === 'repair' ? `You started repairing the ${name}` : stage === 'fixed' ? `You marked the ${name} as fixed` : `You moved the ${name} back to Reported`;
  commit(label, (d) => {
    const k = d.tickets.find((x) => x.id === id); k.stage = stage;
    const x = d.assets.find((y) => y.id === k.assetId); if (!x) return;
    x.log.push({ t: Date.now(), text: stage === 'repair' ? 'Repair started' : stage === 'fixed' ? 'Repair finished, back in service' : 'Repair ticket reopened' });
    if (x.status !== 'loan' && x.status !== 'retired') x.status = d.tickets.some((y) => y.assetId === x.id && y.stage === 'repair') ? 'repair' : 'ready';
  });
}

/* ═════════════════════════════════════════════════════════════════════════
   §13  SCREEN: BORROW & RETURN (technician/admin) · BOOK (faculty)
   Borrowing = 3 numbered steps visible at once. Each turns green when
   complete; one Confirm button with a plain summary. Enter moves on.
   ═════════════════════════════════════════════════════════════════════════ */

const LOAN_CHIPS = [[1, '1 day'], [3, '3 days'], [7, '1 week'], [14, '2 weeks']];
const usualDept = () => state.prefs.dept || 'CSE Block';
const shortName = (n) => { const p = String(n).split(' '); return /^(Dr\.|Prof\.)$/.test(p[0]) ? `${p[0]} ${p[1]}` : p[0]; };

function borrowState() {
  const b = state.ui.borrow;
  if (b.dueDays == null && b.due == null) b.dueDays = state.prefs.loanDays;
  const due = b.due || addDays(today(), b.dueDays);
  const asset = b.assetId ? assetById(b.assetId) : null;
  const person = personByName(b.who);
  return { b, due, asset, person, ok1: !!asset && asset.status === 'ready', ok2: !!person && b.personOk, ok3: !validateDue(due) };
}
function bigToggle(items) {
  return `<div class="bigtoggle" role="tablist">${items.map((it) => `<a role="tab" href="${it.href}" class="${it.on ? 'on' : ''}" aria-selected="${it.on}">${icon(it.icon)}<span>${esc(it.label)}</span></a>`).join('')}</div>`;
}
const errBox = (e, action) => (e ? `<div class="err" role="alert">${e.msg}${e.fix ? ` <button type="button" class="fix" data-action="${action}" data-value="${esc(e.fix.value)}">${esc(e.fix.label)}</button>` : ''}${e.fix2 ? ` <button type="button" class="fix ghost" data-action="${action}" data-value="${esc(e.fix2.value)}">${esc(e.fix2.label)}</button>` : ''}</div>` : '');

function screenBorrow() {
  if (state.role === 'faculty') return state.route.sub === 'mine' ? screenMyBookings() : screenBook();
  if (state.route.sub === 'return') return screenReturn();
  const { b, due, asset, person, ok1, ok2, ok3 } = borrowState();
  const all = ok1 && ok2 && ok3;
  const firstOpen = !ok1 ? 1 : !ok2 ? 2 : !ok3 ? 3 : 4;
  const step = (n, ok, title, body, p) => `
    <section class="step${ok ? ' done' : ''}${firstOpen === n ? ' current' : ''}" aria-labelledby="st${n}" ${p ? `data-p="${p}"` : ''}>
      <div class="step-num" aria-hidden="true">${ok ? icon('i-check') : n}</div>
      <div class="step-body"><h2 id="st${n}" class="h3">${title}${ok ? '<span class="sr-only"> (done)</span>' : ''}</h2>${body}</div>
    </section>`;

  // 1 · What
  const q = b.what.trim();
  const sugg = (q ? findAssets(q) : liveAssets().filter((a) => a.status === 'ready')).slice(0, 5);
  const s1 = ok1
    ? `<div class="chosen">${typeIcon(asset.type)}<span class="grow"><strong>${esc(asset.name)}</strong>${chunk(asset.id)}</span><button type="button" class="linkbtn" data-action="b-change" data-step="what">Change</button></div>`
    : `<div class="input-row">
        <label class="sr-only" for="bWhat">Equipment name or ID</label>
        <input id="bWhat" data-k="bWhat" data-input="b-what" data-keydown="b-what" value="${esc(b.what)}" placeholder="Type a name or ID" autocomplete="off" ${firstOpen === 1 ? 'data-autofocus' : ''} data-p="partitioned-id">
        <button type="button" class="btn" data-action="scan" data-target="borrow">${icon('i-scan')}Scan</button>
      </div>
      <div id="scan-borrow"></div>
      ${errBox(b.error.what, 'b-fix-what')}
      <div class="sugg" role="listbox" aria-label="${q ? 'Matches' : 'Ready to lend'}">
        ${q ? '' : '<span class="sugg-title">Ready to lend</span>'}
        ${sugg.map((a, i) => `<button type="button" role="option" class="sugg-item${i === 0 && q ? ' active' : ''}" data-action="b-pick" data-id="${esc(a.id)}">${typeIcon(a.type)}<span class="grow">${esc(a.name)} ${chunk(a.id)}</span>${pill(statusOf(a))}</button>`).join('')}
      </div>`;

  // 2 · Who
  const pq = b.who.trim();
  const people = (pq ? findPeople(pq) : state.data.people).slice(0, 5);
  const s2 = ok2
    ? `<div class="chosen">${icon('i-heart')}<span class="grow"><strong>${esc(person.name)}</strong><small>${esc(person.dept)}</small></span><button type="button" class="linkbtn" data-action="b-change" data-step="who">Change</button></div>`
    : `<label class="sr-only" for="bWho">Borrower's name</label>
      <input id="bWho" data-k="bWho" data-input="b-who" data-keydown="b-who" value="${esc(b.who)}" placeholder="Start typing a name" autocomplete="off" ${firstOpen === 2 ? 'data-autofocus' : ''}>
      ${errBox(b.error.who, 'b-fix-who')}
      <div class="sugg" role="listbox" aria-label="People">
        ${people.map((p, i) => `<button type="button" role="option" class="sugg-item${i === 0 && pq ? ' active' : ''}" data-action="b-person" data-name="${esc(p.name)}"><span class="grow">${esc(p.name)}</span><small>${esc(p.dept)}</small></button>`).join('')}
      </div>`;

  // 3 · Until when
  const clash = asset ? state.data.bookings.filter((k) => k.assetId === asset.id && k.date >= today() && k.date <= due).sort((x, y) => x.date.localeCompare(y.date))[0] : null;
  const dueErr = b.error.due || validateDue(due);
  const s3 = `
    <div class="chips" role="group" aria-label="Loan length">
      ${LOAN_CHIPS.map(([d, l]) => `<button type="button" class="chip${!b.due && b.dueDays === d ? ' on' : ''}" aria-pressed="${!b.due && b.dueDays === d}" data-action="b-days" data-days="${d}">${l}</button>`).join('')}
    </div>
    <label class="date-field">Or pick a date
      <input type="date" id="bDue" data-k="bDue" data-change="b-due" data-keydown="b-due" value="${esc(due)}" min="${addDays(today(), 1)}" ${firstOpen === 3 ? 'data-autofocus' : ''}>
    </label>
    ${dueErr ? errBox(dueErr, 'b-fix-due') : `<p class="muted">Back by <strong>${fmtDate(due)}</strong> (${relDay(due)}).</p>`}
    ${clash ? `<div class="warn" role="status">${icon('i-calendar')}<span>Heads up: ${esc(clash.who === me() ? 'you' : clash.who)} booked it for ${fmtDate(clash.date)} at ${hourLabel(clash.start)}.
      ${addDays(clash.date, -1) > today() ? `Make it due back ${fmtDate(addDays(clash.date, -1))} instead? <button type="button" class="fix" data-action="b-fix-due" data-value="${addDays(clash.date, -1)}">Use it</button>` : 'Make sure it is back before then.'}</span></div>` : ''}`;

  return {
    crumbs: [{ label: 'Borrow & Return' }],
    title: 'Borrow & Return',
    sentence: 'Lend equipment in three quick steps, or check returned items back in.',
    body: `${bigToggle([{ href: '#borrow', label: 'Borrow', icon: 'i-out', on: true }, { href: '#borrow/return', label: 'Return', icon: 'i-in', on: false }])}
      <p class="usual" data-p="memory">${state.ui.borrow.showUsual
        ? `<label>Department <select data-change="usual-dept">${DEPTS.map((d) => `<option ${d === usualDept() ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
           <label>Usual length <select data-change="usual-days">${LOAN_CHIPS.map(([d, l]) => `<option value="${d}" ${d === state.prefs.loanDays ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
           <button type="button" class="linkbtn" data-action="toggle-usual">Done</button>`
        : `Using your usual: <strong>${esc(usualDept())} · ${plural(state.prefs.loanDays, 'day')}</strong> · <button type="button" class="linkbtn" data-action="toggle-usual">change</button>`}</p>
      <div class="steps">
        ${step(1, ok1, 'What are you lending?', s1, 'excise fk')}
        ${step(2, ok2, 'Who is borrowing it?', s2, 'fk')}
        ${step(3, ok3, 'When will it come back?', s3, 'check')}
      </div>
      <div class="summary${all ? ' ready' : ''}" data-p="closure">
        <p aria-live="polite">${all
          ? `<strong>${esc(asset.name)}</strong> → <strong>${esc(person.name)}</strong>, back by <strong>${fmtDate(due)}</strong>`
          : 'Fill in the three steps. Each one turns green when it is done.'}</p>
        <button type="button" class="btn primary lg" data-k="bConfirm" data-action="b-confirm" ${all ? (firstOpen === 4 ? 'data-autofocus' : '') : 'aria-disabled="true"'}>${icon('i-check')}Confirm</button>
      </div>`,
  };
}
function pickBorrowAsset(id) {
  const b = state.ui.borrow, a = assetById(id);
  if (!a) return;
  if (a.status !== 'ready') {
    const s = statusOf(a);
    const alt = liveAssets().find((x) => x.type === a.type && x.status === 'ready');
    b.error.what = isOut(a)
      ? { msg: `The ${esc(a.name)} is on loan to ${esc(a.loan.to)} until ${fmtDate(a.loan.due)}.${alt ? ` Lend the ${esc(alt.name)} instead?` : ''}`, fix: alt ? { label: 'Use it', value: alt.id } : { label: 'Take it back', value: `__return:${a.id}` } }
      : { msg: `The ${esc(a.name)} is ${STATUS[s].label.toLowerCase()} right now, so it can't be lent.${alt ? ` Lend the ${esc(alt.name)} instead?` : ''}`, fix: alt ? { label: 'Use it', value: alt.id } : { label: 'See repair board', value: '__board' } };
    render(); $('#bWhat')?.focus(); return;
  }
  b.assetId = id; b.what = ''; b.error.what = null;
  render();
  (borrowState().ok2 ? $('#bDue') : $('#bWho'))?.focus();
}
function borrowEnterWhat() {
  const b = state.ui.borrow, q = b.what.trim();
  if (!q) { b.error.what = { msg: `Type a name or ID first. ${jargon('NOT NULL · asset_id')}` }; render(); $('#bWhat')?.focus(); return; }
  const m = findAssets(q);
  const top = m.find((a) => a.status === 'ready') || m[0];
  if (top) { pickBorrowAsset(top.id); return; }
  const near = closestAssetById(q);
  b.error.what = near
    ? { msg: `No equipment has the ID ${esc(formatIdInput(q))}. Did you mean ${esc(near.id)} (${esc(near.name)})? ${jargon('FOREIGN KEY · asset must exist')}`, fix: { label: 'Use it', value: near.id } }
    : { msg: `Nothing matches “${esc(q)}”. Try part of the name, like “projector”. ${jargon('FOREIGN KEY · asset must exist')}` };
  render(); $('#bWhat')?.focus();
}
function pickPerson(name) {
  const b = state.ui.borrow;
  b.who = name; b.personOk = true; b.error.who = null;
  render(); $('#bDue')?.focus();
}
function borrowEnterWho() {
  const b = state.ui.borrow, q = b.who.trim();
  if (!q) { b.error.who = { msg: `Type who is borrowing it. ${jargon('NOT NULL · borrower')}` }; render(); $('#bWho')?.focus(); return; }
  const m = findPeople(q);
  if (m.length) { pickPerson(m[0].name); return; }
  const near = closestPerson(q);
  b.error.who = {
    msg: `We don't know “${esc(q)}” yet.${near ? ` Did you mean ${esc(near.name)}?` : ''} ${jargon('FOREIGN KEY · borrower must exist')}`,
    fix: near ? { label: 'Use it', value: near.name } : { label: 'Add as new person', value: `__add:${q}` },
    fix2: near ? { label: 'Add as new person', value: `__add:${q}` } : null,
  };
  render(); $('#bWho')?.focus();
}
function borrowConfirm() {
  const { b, due, asset, person, ok1, ok2, ok3 } = borrowState();
  if (!(ok1 && ok2 && ok3)) {
    const n = !ok1 ? 1 : !ok2 ? 2 : 3;
    sr(`Step ${n} still needs an answer.`);
    ($(['#bWhat', '#bWho', '#bDue'][n - 1]) || $(`#st${n}`))?.focus();
    return;
  }
  const dept = usualDept();
  if (!b.due) { state.prefs.loanDays = b.dueDays; }
  state.prefs.dept = dept; savePrefs();
  state.ui.borrow = { assetId: null, what: '', who: '', personOk: false, dueDays: null, due: null, showUsual: false, error: {} };
  lendAsset(asset.id, person.name, due, dept);
  $('#bWhat')?.focus();
}
function lendAsset(id, who, due, dept = usualDept()) {
  const a = assetById(id); if (!a) return;
  commit(`You lent the ${a.name} to ${who}`, (d) => {
    const x = d.assets.find((y) => y.id === id);
    x.status = 'loan'; x.loan = { to: who, dept, out: today(), due, reminders: 0 };
    x.log.push({ t: Date.now(), text: `Lent to ${who}, back by ${fmtDate(due)}` });
  }, { toastText: `Done. ${a.name} → ${who}, back by ${fmtDate(due)}.` });
}
function returnAsset(id) {
  const a = assetById(id); if (!a || !isOut(a)) return;
  const late = daysBetween(a.loan.due, today());
  commit(`You took back the ${a.name} from ${a.loan.to}`, (d) => {
    const x = d.assets.find((y) => y.id === id);
    d.returns.push({ id: uid(), assetId: id, who: x.loan.to, out: x.loan.out, due: x.loan.due, back: today() });
    x.log.push({ t: Date.now(), text: `Returned by ${x.loan.to}${late > 0 ? `, ${plural(late, 'day')} late` : ', on time'}` });
    x.status = 'ready'; x.loan = null;
  }, { toastText: `${a.name} is back and Ready${late > 0 ? ` (${plural(late, 'day')} late)` : ''}.` });
}

function screenReturn() {
  const r = state.ui.ret;
  const out = liveAssets().filter(isOut).sort((x, y) => x.loan.due.localeCompare(y.loan.due));
  const shown = r.showAll ? out : out.slice(0, LIST_LIMIT);
  return {
    crumbs: [{ label: 'Borrow & Return', href: '#borrow' }, { label: 'Return' }],
    title: 'Borrow & Return',
    sentence: 'Scan or type what came back, or pick it from the list. Late items are at the top.',
    body: `${bigToggle([{ href: '#borrow', label: 'Borrow', icon: 'i-out', on: false }, { href: '#borrow/return', label: 'Return', icon: 'i-in', on: true }])}
      <section class="step current" aria-labelledby="rt1" data-p="excise">
        <div class="step-num" aria-hidden="true">${icon('i-in')}</div>
        <div class="step-body">
          <h2 id="rt1" class="h3">What came back?</h2>
          <div class="input-row">
            <label class="sr-only" for="rQ">Equipment name or ID</label>
            <input id="rQ" data-k="rQ" data-input="r-q" data-keydown="r-q" value="${esc(r.q)}" placeholder="Type a name or ID" autocomplete="off" data-autofocus>
            <button type="button" class="btn" data-action="scan" data-target="return">${icon('i-scan')}Scan</button>
            <button type="button" class="btn primary" data-action="r-go">Return</button>
          </div>
          <div id="scan-return"></div>
          ${errBox(r.error, 'r-fix')}
        </div>
      </section>
      <h2 class="h2">Out right now <span class="n">${out.length}</span></h2>
      ${out.length ? `<ul class="rows" data-p="chunking">${shown.map((a) => `
        <li class="row">${pill(statusOf(a))}
          <span class="grow"><button type="button" class="rowlink" data-action="open-asset" data-id="${esc(a.id)}"><strong>${esc(a.name)}</strong></button>
            <small>${esc(a.loan.to)} · due ${fmtDate(a.loan.due)} (${relDay(a.loan.due)})${a.loan.reminders ? ` · reminded ${plural(a.loan.reminders, 'time')}` : ''}</small></span>
          ${statusOf(a) === 'late' && can('remind') ? `<button type="button" class="btn ghost" data-action="remind" data-id="${esc(a.id)}">${icon('i-mail')}Send reminder</button>` : ''}
          <button type="button" class="btn" data-action="return-asset" data-id="${esc(a.id)}">Return</button>
        </li>`).join('')}</ul>
        ${out.length > LIST_LIMIT ? `<button type="button" class="linkbtn more" data-action="ret-showall">${r.showAll ? 'Show fewer' : `Show all ${out.length}`}</button>` : ''}`
      : empty('i-check', 'Everything is back', 'Nothing is out on loan right now.', `<a class="btn" href="#borrow">Lend something</a>`)}`,
  };
}
function returnByQuery() {
  const r = state.ui.ret, q = r.q.trim();
  if (!q) { r.error = { msg: `Type a name or ID first. ${jargon('NOT NULL')}` }; render(); $('#rQ')?.focus(); return; }
  const m = findAssets(q);
  const top = m.find(isOut) || m[0];
  if (!top) {
    const near = closestAssetById(q);
    r.error = near ? { msg: `No equipment has the ID ${esc(formatIdInput(q))}. Did you mean ${esc(near.id)} (${esc(near.name)})? ${jargon('FOREIGN KEY')}`, fix: { label: 'Use it', value: near.id } }
      : { msg: `Nothing matches “${esc(q)}”. Try part of the name.` };
    render(); $('#rQ')?.focus(); return;
  }
  if (!isOut(top)) { r.error = { msg: `The ${esc(top.name)} isn't on loan. It's already ${STATUS[statusOf(top)].label}, so there's nothing to return.` }; render(); $('#rQ')?.focus(); return; }
  r.q = ''; r.error = null;
  returnAsset(top.id);
  $('#rQ')?.focus();
}

/* Late-return reminder: a polite pre-written email, logged in history. */
function sendReminder(id) {
  const a = assetById(id); if (!a?.loan) return;
  const p = personByName(a.loan.to);
  const late = Math.max(0, daysBetween(a.loan.due, today()));
  const subject = `Reminder: please return the ${a.name}`;
  const body = `Hello ${firstName(a.loan.to)},\n\nI hope you're doing well. Our records show that the ${a.name} (${a.id}) was due back on ${fmtDate(a.loan.due, true)}${late ? `, ${plural(late, 'day')} ago` : ''}.\n\nCould you please bring it back to ${LOCS[a.loc].room} when you get a chance? If you need it for longer, just reply and we can extend the loan.\n\nThank you,\n${me()}\n${ROLES[state.role].title}, ${LOCS[a.loc].building}`;
  const href = `mailto:${encodeURIComponent(p?.email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const link = document.createElement('a'); link.href = href; link.rel = 'noopener'; document.body.append(link); link.click(); link.remove();
  commit(`You sent a reminder to ${a.loan.to} about the ${a.name}`, (d) => {
    const x = d.assets.find((y) => y.id === id);
    x.loan.reminders = (x.loan.reminders || 0) + 1;
    x.log.push({ t: Date.now(), text: `Reminder email sent to ${x.loan.to}` });
  }, { toastText: `Your email app opened with a polite reminder to ${a.loan.to}. Logged in the history.` });
}

/* ── Booking calendar (faculty) with conflict help ───────────────────── */
const DAY_START = 9, DAY_END = 17;
function weekDays(offset) { const m = addDays(mondayOf(today()), offset * 7); return [0, 1, 2, 3, 4].map((i) => addDays(m, i)); }
function bookingAt(assetId, date, h) { return state.data.bookings.find((b) => b.assetId === assetId && b.date === date && b.start <= h && h < b.end); }
function isPast(date, h) { const t = today(); return date < t || (date === t && h <= new Date().getHours()); }
function clashFor(assetId, date, start, len) {
  return state.data.bookings.find((b) => b.assetId === assetId && b.date === date && b.start < start + len && start < b.end);
}
function nextFreeSlot(assetId, date, from, len) {
  for (let day = 0; day < 10; day++) {
    const d = day === 0 ? date : weekdayOnOrAfter(date, day);
    for (let h = day === 0 ? from : DAY_START; h + len <= DAY_END; h++) {
      if (!isPast(d, h) && !clashFor(assetId, d, h, len)) return { date: d, start: h };
    }
  }
  return null;
}
function bookingProblem(bk) {
  if (!bk.sel) return null;
  const len = bk.len || state.prefs.bookLen;
  const { date, start } = bk.sel;
  if (start + len > DAY_END) {
    const s = DAY_END - len;
    return { msg: `That runs past ${hourLabel(DAY_END)}, when the lab closes. Take ${hourLabel(s)}–${hourLabel(DAY_END)} instead? ${jargon('CHECK · end_time ≤ 17:00')}`, fix: { date, start: s }, fixLabel: `Book ${hourLabel(s)}` };
  }
  const c = clashFor(bk.assetId, date, start, len);
  if (c) {
    const alt = nextFreeSlot(bk.assetId, date, c.end, len);
    const who = c.who === me() ? 'you' : shortName(c.who);
    return {
      msg: `Booked ${c.start}–${c.end} by ${esc(who)}.${alt ? ` Take ${alt.date !== date ? `${fmtDate(alt.date)}, ` : ''}${hourLabel(alt.start)}–${hourLabel(alt.start + len)} instead?` : ' No free slot in the next two weeks.'} ${jargon('UNIQUE · (asset, time slot)')}`,
      fix: alt, fixLabel: alt ? `Book ${alt.date !== date ? fmtDate(alt.date) + ' ' : ''}${hourLabel(alt.start)}` : null,
    };
  }
  return null;
}
function screenBook() {
  const bk = state.ui.book;
  if (!assetById(bk.assetId) || assetById(bk.assetId).status === 'retired') bk.assetId = liveAssets()[0]?.id;
  const a = assetById(bk.assetId);
  const len = bk.len || state.prefs.bookLen;
  const days = weekDays(bk.week);
  const prob = bookingProblem(bk);
  const hours = []; for (let h = DAY_START; h < DAY_END; h++) hours.push(h);
  const cell = (d, h) => {
    const b = bookingAt(bk.assetId, d, h);
    if (b) {
      const mine = b.who === me();
      return `<button type="button" class="slot booked${mine ? ' mine' : ''}${b.start === h ? ' first' : ''}" data-action="bk-booked" data-date="${d}" data-h="${h}" aria-label="${fmtDate(d)} ${hourLabel(h)}, booked by ${esc(mine ? 'you' : b.who)}">${b.start === h ? `<span>${esc(mine ? 'You' : shortName(b.who))}</span>` : ''}</button>`;
    }
    if (isPast(d, h)) return `<span class="slot past" aria-hidden="true"></span>`;
    const sel = bk.sel && bk.sel.date === d && h >= bk.sel.start && h < bk.sel.start + len;
    return `<button type="button" class="slot free${sel ? ' sel' : ''}" data-action="bk-slot" data-date="${d}" data-h="${h}" aria-label="${fmtDate(d)} ${hourLabel(h)}, free" aria-pressed="${!!sel}">${sel && bk.sel.start === h ? '<span>Yours?</span>' : ''}</button>`;
  };
  const ready = bk.sel && !prob;
  return {
    crumbs: [{ label: 'Book' }],
    title: 'Book equipment',
    sentence: 'Pick the equipment, then tap a free time on the week view to reserve it.',
    body: `${bigToggle([{ href: '#borrow', label: 'Book ahead', icon: 'i-calendar', on: true }, { href: '#borrow/mine', label: 'My bookings', icon: 'i-list', on: false }])}
      <div class="book-top">
        <label class="field">What do you need?
          <select data-change="bk-asset" data-k="bkAsset" data-autofocus>
            ${liveAssets().map((x) => `<option value="${esc(x.id)}" ${x.id === bk.assetId ? 'selected' : ''}>${esc(x.name)} · ${STATUS[statusOf(x)].label}</option>`).join('')}
          </select></label>
        <div class="field" data-p="memory"><span>How long?</span>
          <div class="chips" role="group" aria-label="Booking length">
            ${[1, 2, 3].map((n) => `<button type="button" class="chip${len === n ? ' on' : ''}" aria-pressed="${len === n}" data-action="bk-len" data-len="${n}">${plural(n, 'hour')}</button>`).join('')}
          </div>
          <small class="muted">${len === state.prefs.bookLen ? 'Your usual length.' : 'We’ll remember this next time.'}</small>
        </div>
      </div>
      ${a && a.status === 'repair' ? `<div class="warn">${icon('i-wrench')}<span>The ${esc(a.name)} is in repair right now. You can still book it for later.</span></div>` : ''}
      <div class="week-nav">
        <button type="button" class="btn icon" data-action="bk-week" data-d="-1" aria-label="Previous week" ${bk.week <= 0 ? 'disabled' : ''}>${icon('i-chevron', 'flip')}</button>
        <strong>${bk.week === 0 ? 'This week' : bk.week === 1 ? 'Next week' : `Week of ${fmtDate(days[0])}`}</strong>
        <button type="button" class="btn icon" data-action="bk-week" data-d="1" aria-label="Next week" ${bk.week >= 3 ? 'disabled' : ''}>${icon('i-chevron')}</button>
      </div>
      <div class="week" role="grid" aria-label="Week view for ${esc(a?.name || '')}" data-p="excise">
        <div class="wk-corner" aria-hidden="true"></div>
        ${days.map((d) => `<div class="wk-day${d === today() ? ' today' : ''}" role="columnheader">${parseIso(d).toLocaleDateString('en-GB', { weekday: 'short' })}<small>${parseIso(d).getDate()}</small></div>`).join('')}
        ${hours.map((h) => `<div class="wk-hour" role="rowheader">${hourLabel(h)}</div>${days.map((d) => cell(d, h)).join('')}`).join('')}
      </div>
      <p class="legend muted small"><span class="lg free"></span>Free <span class="lg booked"></span>Booked by someone <span class="lg mine"></span>Yours</p>
      <div class="summary${ready ? ' ready' : ''}" data-p="closure check">
        ${prob ? `<div class="err" role="alert">${prob.msg}${prob.fix ? ` <button type="button" class="fix" data-action="bk-fix" data-date="${prob.fix.date}" data-h="${prob.fix.start}">${esc(prob.fixLabel)}</button>` : ''}</div>` : ''}
        <p aria-live="polite">${bk.sel && !prob ? `<strong>${esc(a.name)}</strong> · ${fmtDate(bk.sel.date)}, ${hourLabel(bk.sel.start)}–${hourLabel(bk.sel.start + len)}` : bk.sel ? 'Pick another time, or use the suggestion above.' : 'Tap a free time above.'}</p>
        ${bk.sel && !prob ? `<label class="sr-only" for="bkPurpose">What is it for? (optional)</label><input id="bkPurpose" data-k="bkPurpose" data-input="bk-purpose" data-keydown="bk-purpose" value="${esc(bk.purpose)}" placeholder="What's it for? (optional)">` : ''}
        <button type="button" class="btn primary lg" data-action="bk-confirm" ${ready ? '' : 'aria-disabled="true"'}>${icon('i-check')}Book</button>
      </div>`,
  };
}
function bookConfirm(slot) {
  const bk = state.ui.book;
  if (slot) bk.sel = slot;
  const prob = bookingProblem(bk);
  if (!bk.sel || prob) { sr(prob ? 'That time is not available.' : 'Pick a free time first.'); return; }
  const len = bk.len || state.prefs.bookLen;
  const a = assetById(bk.assetId);
  const { date, start } = bk.sel;
  state.prefs.bookLen = len; savePrefs();
  const purpose = bk.purpose.trim();
  bk.sel = null; bk.purpose = '';
  commit(`You booked the ${a.name} for ${fmtDate(date)}, ${hourLabel(start)}–${hourLabel(start + len)}`, (d) => {
    d.bookings.push({ id: uid(), assetId: a.id, who: me(), date, start, end: start + len, purpose });
    d.assets.find((x) => x.id === a.id).log.push({ t: Date.now(), text: `Booked by ${me()} for ${fmtDate(date)}, ${hourLabel(start)}–${hourLabel(start + len)}` });
  }, { toastText: `Booked. ${a.name}, ${fmtDate(date)} ${hourLabel(start)}–${hourLabel(start + len)}.` });
}
function screenMyBookings() {
  const mine = upcomingBookings().filter((b) => b.who === me());
  const myLoans = liveAssets().filter((a) => a.loan?.to === me());
  return {
    crumbs: [{ label: 'Book', href: '#borrow' }, { label: 'My bookings' }],
    title: 'My bookings',
    sentence: 'Everything you have reserved or borrowed. Cancel a booking if plans change.',
    body: `${bigToggle([{ href: '#borrow', label: 'Book ahead', icon: 'i-calendar', on: false }, { href: '#borrow/mine', label: 'My bookings', icon: 'i-list', on: true }])}
      <h2 class="h2">Coming up <span class="n">${mine.length}</span></h2>
      ${mine.length ? `<ul class="rows">${mine.slice(0, LIST_LIMIT).map((b) => { const a = assetById(b.assetId); return `
        <li class="row"><span class="when"><strong>${fmtDate(b.date)}</strong><small>${hourLabel(b.start)}–${hourLabel(b.end)}</small></span>
          <span class="grow"><button type="button" class="rowlink" data-action="open-asset" data-id="${esc(a.id)}"><strong>${esc(a.name)}</strong></button><small>${esc(b.purpose || LOCS[a.loc].label)}</small></span>
          <button type="button" class="btn ghost" data-action="find-map" data-id="${esc(a.id)}">${icon('i-pin')}Find on map</button>
          <button type="button" class="btn" data-action="bk-cancel" data-id="${b.id}">Cancel</button></li>`; }).join('')}</ul>`
        : empty('i-calendar', 'No bookings yet', 'Pick a time on the week view to reserve something for your class.', `<a class="btn" href="#borrow">Book equipment</a>`)}
      ${myLoans.length ? `<h2 class="h2">With you now</h2><ul class="rows">${myLoans.map((a) => `<li class="row">${pill(statusOf(a))}<span class="grow"><strong>${esc(a.name)}</strong><small>Back by ${fmtDate(a.loan.due)}</small></span></li>`).join('')}</ul>` : ''}`,
  };
}

/* ═════════════════════════════════════════════════════════════════════════
   §14  SCREEN: REPORTS (admin only) — data health, late history, CSV
   ═════════════════════════════════════════════════════════════════════════ */

const CSV_COLS = ['id', 'name', 'type', 'qty', 'location', 'status', 'borrower', 'due', 'notes'];
function toCsv() {
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = liveAssets().map((a) => [a.id, a.name, a.type, a.qty, LOCS[a.loc]?.label, STATUS[statusOf(a)].label, a.loan?.to, a.loan?.due, a.notes]);
  return [CSV_COLS, ...rows].map((r) => r.map(q).join(',')).join('\n');
}
function parseCsv(text) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
function exportCsv() {
  const blob = new Blob([toCsv()], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `campusgrid-assets-${today()}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Downloaded a spreadsheet of ${plural(liveAssets().length, 'item')}.`);
}
function previewImport(text) {
  const rows = parseCsv(text);
  const head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
  const col = (r, k) => (r[head.indexOf(k)] ?? '').trim();
  const locByLabel = (s) => Object.keys(LOCS).find((k) => k === s || LOCS[k].label.toLowerCase() === s.toLowerCase());
  const seen = new Set();
  const out = { add: [], update: [], same: 0, problems: [] };
  if (!head.includes('id') || !head.includes('name')) { out.problems.push({ line: 1, msg: 'The first row must name the columns, including “id” and “name”. Export a file first to see the layout.' }); state.ui.importPreview = out; render(); return; }
  rows.forEach((r, i) => {
    const line = i + 2;
    const d = { id: formatIdInput(col(r, 'id')), name: col(r, 'name'), type: col(r, 'type').toUpperCase() || 'IOT', qty: Number(col(r, 'qty') || 1), loc: locByLabel(col(r, 'location')) || '', notes: col(r, 'notes') };
    if (seen.has(d.id)) { out.problems.push({ line, msg: `Row ${line}: the ID ${esc(d.id)} appears twice in this file. ${jargon('UNIQUE')}` }); return; }
    seen.add(d.id);
    const existing = assetById(d.id);
    const errs = validateAsset(existing ? { ...d, id: '' } : d);
    if (existing) delete errs.id; else if (!TYPES[d.type]) errs.type = { msg: `“${esc(col(r, 'type'))}” isn't a known type. ${jargon('FOREIGN KEY · type')}` };
    const first = Object.values(errs)[0];
    if (first) { out.problems.push({ line, msg: `Row ${line} (${esc(d.name || d.id || 'blank')}): ${first.msg}` }); return; }
    if (existing) {
      const changed = existing.name !== d.name || existing.qty !== d.qty || existing.loc !== d.loc || (TYPES[d.type] && existing.type !== d.type) || existing.notes !== d.notes;
      if (changed) out.update.push(d); else out.same++;
    } else out.add.push(d);
  });
  state.ui.importPreview = out; render();
}
function runImport() {
  const p = state.ui.importPreview; if (!p) return;
  const n = p.add.length + p.update.length;
  state.ui.importPreview = null;
  if (!n) { render(); toast('Nothing new to import. Every row already matches.'); return; }
  commit(`You imported a spreadsheet (${p.add.length} new, ${p.update.length} updated)`, (d) => {
    p.add.forEach((x) => d.assets.push({ id: x.id, name: x.name, type: x.type, qty: x.qty, loc: x.loc, status: 'ready', loan: null, notes: x.notes, log: [{ t: Date.now(), text: 'Added from a spreadsheet' }] }));
    p.update.forEach((x) => { const a = d.assets.find((y) => y.id === x.id); Object.assign(a, { name: x.name, qty: x.qty, loc: x.loc, notes: x.notes, ...(TYPES[x.type] ? { type: x.type } : {}) }); a.log.push({ t: Date.now(), text: 'Updated from a spreadsheet' }); });
  });
}
function screenReports() {
  const checks = healthChecks();
  const issues = checks.reduce((n, c) => n + c.bad.length, 0);
  window.__healthFixes = checks.flatMap((c) => c.bad.map((b) => b.run));
  let fi = 0;
  const hist = state.data.returns.slice().sort((x, y) => y.back.localeCompare(x.back));
  const lateN = hist.filter((h) => h.back > h.due).length;
  const shownHist = state.ui.showAllReturns ? hist : hist.slice(0, LIST_LIMIT);
  const lateNow = liveAssets().filter((a) => statusOf(a) === 'late');
  const p = state.ui.importPreview;
  return {
    crumbs: [{ label: 'Reports' }],
    title: 'Reports',
    sentence: 'Check the records are healthy, see who returns things late, and move data in or out as a spreadsheet.',
    actions: `<button type="button" class="btn primary" data-action="export-csv">${icon('i-download')}Export CSV</button>`,
    body: `
      <section class="block" aria-labelledby="hHealth">
        <h2 id="hHealth" class="h2">Data health</h2>
        <p class="lede-sm">${issues ? `${plural(issues, 'problem')} need${issues === 1 ? 's' : ''} a look. Each one has a fix button.` : `All ${checks.length} checks passed. The records are in good shape.`}</p>
        <ul class="checks">${checks.map((c) => `
          <li class="check ${c.bad.length ? 'bad' : 'ok'}" data-p="${c.key}">
            <span class="check-ico">${icon(c.bad.length ? 'i-alert' : 'i-check')}</span>
            <span class="grow"><strong>${esc(c.title)}</strong> ${jargon(c.rule)}
              ${c.bad.length ? `<ul class="problems">${c.bad.map((b) => `<li>${esc(b.text)} <button type="button" class="fix" data-action="health-fix" data-i="${fi++}">${esc(b.fix)}</button></li>`).join('')}</ul>` : ''}</span>
          </li>`).join('')}</ul>
      </section>

      <section class="block" aria-labelledby="hLate">
        <h2 id="hLate" class="h2">Late returns</h2>
        <p class="lede-sm">${lateN} of the last ${hist.length} returns came back late.${lateNow.length ? ` ${plural(lateNow.length, 'item is', 'items are')} late right now.` : ''}</p>
        ${lateNow.length ? `<ul class="rows">${lateNow.map((a) => `<li class="row">${pill('late')}<span class="grow"><strong>${esc(a.name)}</strong><small>${esc(a.loan.to)} · due ${fmtDate(a.loan.due)}</small></span><button type="button" class="btn" data-action="remind" data-id="${esc(a.id)}">${icon('i-mail')}Send reminder</button></li>`).join('')}</ul>` : ''}
        <table class="plain">
          <thead><tr><th scope="col">Equipment</th><th scope="col">Borrower</th><th scope="col">Due</th><th scope="col">Returned</th><th scope="col">Late by</th></tr></thead>
          <tbody>${shownHist.map((h) => { const late = daysBetween(h.due, h.back); return `<tr><td>${esc(assetById(h.assetId)?.name || h.assetId)}</td><td>${esc(h.who)}</td><td>${fmtDate(h.due)}</td><td>${fmtDate(h.back)}</td><td>${late > 0 ? `<span class="pill s-late">${icon('i-alert')}${plural(late, 'day')}</span>` : '<span class="muted">On time</span>'}</td></tr>`; }).join('')}</tbody>
        </table>
        ${hist.length > LIST_LIMIT ? `<button type="button" class="linkbtn more" data-action="returns-showall">${state.ui.showAllReturns ? 'Show fewer' : `Show all ${hist.length}`}</button>` : ''}
      </section>

      <section class="block" aria-labelledby="hCsv">
        <h2 id="hCsv" class="h2">Spreadsheet</h2>
        <p class="lede-sm">Export the list to open in Excel or Google Sheets. Import a file to add or update items. You'll see a preview first.</p>
        <div class="btn-row">
          <label class="btn">${icon('i-upload')}Import CSV<input type="file" accept=".csv,text/csv" class="sr-only" data-change="csv-file"></label>
        </div>
        ${p ? `<div class="preview" role="region" aria-label="Import preview">
          <p><strong>${plural(p.add.length, 'new item')}</strong>, <strong>${p.update.length} updated</strong>, ${p.same} unchanged${p.problems.length ? `, <strong>${plural(p.problems.length, 'row')} skipped</strong>` : ''}.</p>
          ${p.problems.length ? `<ul class="problems">${p.problems.map((x) => `<li>${x.msg}</li>`).join('')}</ul>` : ''}
          <div class="btn-row"><button type="button" class="btn" data-action="import-cancel">Cancel</button><button type="button" class="btn dark" data-action="import-run">Import ${plural(p.add.length + p.update.length, 'row')}</button></div>
        </div>` : ''}
      </section>`,
  };
}

/* ═════════════════════════════════════════════════════════════════════════
   §15  SIDE PANEL — modeless: no backdrop, never traps focus, stays open
   while switching tabs. Becomes a bottom sheet on phones.
   ═════════════════════════════════════════════════════════════════════════ */

function openPanel(p) {
  state.ui.panel = p;
  if (p.type === 'asset') { addRecent({ kind: 'asset', id: p.id }); state.ui.showAllHistory = false; }
  if (p.type === 'new') {
    const loc = 'podium', type = 'PRJ';
    state.ui.newAsset = { name: '', type, loc, qty: 1, id: suggestId(loc, type), idTouched: false, notes: '', touched: {} };
  }
  if (p.type === 'report') state.ui.report = { assetId: p.id || liveAssets()[0]?.id, text: '', error: null };
  closeMenu(); hideQuickcard();
  render();
  const first = p.type === 'new' ? '#naName' : p.type === 'report' ? '#rpText' : '#panelTitle';
  $(first)?.focus();
}
function closePanel() {
  const prev = state.ui.panel; state.ui.panel = null; render();
  if (prev?.id) ($(`[data-action="open-asset"][data-id="${CSS.escape(prev.id)}"]`) || $('#main h1'))?.focus({ preventScroll: true });
}
function renderPanel() {
  const el = $('#panel'), p = state.ui.panel;
  if (p?.type === 'asset' && !assetById(p.id)) state.ui.panel = null;
  if (!state.ui.panel) { el.hidden = true; document.body.classList.remove('panel-open'); return; }
  el.hidden = false; document.body.classList.add('panel-open');
  const html = { asset: panelAsset, new: panelNew, report: panelReport, shortcuts: panelShortcuts }[state.ui.panel.type]();
  el.innerHTML = `<button type="button" class="btn icon ghost panel-close" data-action="close-panel" aria-label="Close panel" title="Close (Esc)">${icon('i-close')}</button>${html}`;
}
function panelAsset() {
  const a = assetById(state.ui.panel.id), s = statusOf(a);
  let main = '', note = '';
  if (a.loan) note = `On loan to <strong>${esc(a.loan.to)}</strong> since ${fmtDate(a.loan.out)}. Due back ${fmtDate(a.loan.due)} (${relDay(a.loan.due)}).`;
  if (s === 'ready') main = can('lend') ? `<button type="button" class="btn primary wide" data-action="lend-from-panel" data-id="${esc(a.id)}">${icon('i-out')}Lend out</button>`
    : `<button type="button" class="btn primary wide" data-action="book-from-panel" data-id="${esc(a.id)}">${icon('i-calendar')}Book</button>`;
  if ((s === 'loan' || s === 'due') && can('lend')) main = `<button type="button" class="btn primary wide" data-action="return-asset" data-id="${esc(a.id)}">${icon('i-in')}Take back</button>`;
  if (s === 'late' && can('remind')) main = `<button type="button" class="btn primary wide" data-action="remind" data-id="${esc(a.id)}">${icon('i-mail')}Send reminder</button>`;
  if (s === 'repair') { note = 'Being repaired. It will show as Ready once it is fixed.'; if (can('board')) main = `<button type="button" class="btn primary wide" data-action="go" data-to="assets" data-sub="board">${icon('i-wrench')}Open repair board</button>`; }
  if (s === 'retired') note = 'This item is retired and no longer in service.';
  const books = upcomingBookings().filter((b) => b.assetId === a.id).slice(0, 3);
  const log = a.log.slice().reverse();
  const shownLog = state.ui.showAllHistory ? log : log.slice(0, 5);
  const secondary = [
    s === 'late' && can('lend') ? `<button type="button" class="btn ghost" data-action="return-asset" data-id="${esc(a.id)}">${icon('i-in')}Take back</button>` : '',
    can('report') && s !== 'retired' ? `<button type="button" class="btn ghost" data-action="report" data-id="${esc(a.id)}">${icon('i-flag')}Report a problem</button>` : '',
    can('add') ? `<button type="button" class="btn ghost" data-action="print-one" data-id="${esc(a.id)}">${icon('i-qr')}Print label</button>` : '',
    can('retire') && s !== 'retired' ? `<button type="button" class="btn ghost danger-text" data-action="retire" data-id="${esc(a.id)}" data-p="seatbelt">${icon('i-archive')}Retire asset</button>` : '',
  ].filter(Boolean).join('');
  return `
    <div class="panel-head">
      <span class="panel-ico">${typeIcon(a.type, 'lg')}</span>
      <div><h2 id="panelTitle" tabindex="-1">${esc(a.name)}</h2><span data-p="partitioned-id">${chunk(a.id)}</span></div>
    </div>
    <div class="panel-status">${pill(s)}<span class="muted">×${a.qty} · ${esc(TYPES[a.type] || 'Equipment')}</span></div>
    <p class="path">${icon('i-pin', 'sm')}<span class="grow">${esc(locPath(a.loc))}</span>${s !== 'retired' ? `<button type="button" class="linkbtn" data-action="find-map" data-id="${esc(a.id)}">Find on map</button>` : ''}</p>
    ${note ? `<p class="note">${note}</p>` : ''}
    ${main ? `<div class="panel-main">${main}</div>` : ''}
    <h3 class="h3">Details</h3>
    <dl class="details">
      <dt>Type</dt><dd>${esc(TYPES[a.type] || '—')}</dd>
      <dt>Quantity</dt><dd>${a.qty}</dd>
      <dt>Place</dt><dd>${esc(LOCS[a.loc]?.label || '—')}</dd>
      ${a.notes ? `<dt>Notes</dt><dd>${esc(a.notes)}</dd>` : ''}
    </dl>
    ${books.length ? `<h3 class="h3">Booked</h3><ul class="mini-list">${books.map((b) => `<li>${icon('i-calendar', 'sm')}<span>${fmtDate(b.date)}, ${hourLabel(b.start)}–${hourLabel(b.end)} · ${esc(b.who === me() ? 'You' : b.who)}</span></li>`).join('')}</ul>` : ''}
    <h3 class="h3">History</h3>
    <ol class="timeline">${shownLog.map((l) => `<li><span>${esc(l.text)}</span><small>${new Date(l.t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${ago(l.t)}</small></li>`).join('')}</ol>
    ${log.length > 5 ? `<button type="button" class="linkbtn" data-action="show-history">${state.ui.showAllHistory ? 'Show less' : `Show all ${log.length}`}</button>` : ''}
    ${secondary ? `<div class="panel-more">${secondary}</div>` : ''}`;
}
function naField(key, label, control, hint = '', p = '') {
  const d = state.ui.newAsset;
  const errs = validateAsset(d);
  const e = (d.touched[key] || d.touched.__all) ? errs[key] : null;
  return `<div class="field${e ? ' has-err' : ''}" ${p ? `data-p="${p}"` : ''}>
    <label for="na-${key}">${label}</label>${control}
    ${hint ? `<small class="muted">${hint}</small>` : ''}
    ${e ? `<div class="err" role="alert" id="na-${key}-err">${e.msg}${e.fix ? ` <button type="button" class="fix" data-action="na-fix" data-field="${key}" data-value="${esc(e.fix.value)}">${esc(e.fix.label)}</button>` : ''}</div>` : ''}
  </div>`;
}
function panelNew() {
  const d = state.ui.newAsset;
  const sel = (k, opts, cur) => `<select id="na-${k}" data-k="na-${k}" data-change="na-${k}">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `
    <div class="panel-head"><span class="panel-ico">${icon('i-plus', 'lg')}</span><div><h2 id="panelTitle" tabindex="-1">Add asset</h2><span class="muted">It will be Ready to lend straight away.</span></div></div>
    <form class="form" data-form="new" novalidate>
      ${naField('name', 'Name', `<input id="naName" data-k="na-name" data-input="na-name" data-keydown="na-next" value="${esc(d.name)}" placeholder="e.g. Epson Projector" autocomplete="off" aria-required="true">`, '', 'not-null')}
      ${naField('type', 'Type', sel('type', Object.entries(TYPES), d.type))}
      ${naField('loc', 'Where it lives', sel('loc', Object.keys(LOCS).map((k) => [k, `${LOCS[k].label}${LOCS[k].map ? ' · CS Lab 2' : ''}`]), d.loc))}
      ${naField('qty', 'Quantity', `<input id="na-qty" type="number" min="1" step="1" inputmode="numeric" data-k="na-qty" data-input="na-qty" data-keydown="na-next" value="${esc(d.qty)}">`, '', 'check')}
      ${naField('id', 'ID for the sticker', `<input id="na-id" class="mono" data-k="na-id" data-input="na-id" data-keydown="na-next" value="${esc(d.id)}" autocomplete="off" spellcheck="false" aria-describedby="na-id-hint">`,
        `<span id="na-id-hint">${d.idTouched ? 'Reads as' : 'Suggested from the place and type. Reads as'} <strong>${esc(chunkText(d.id) || '…')}</strong>. ${jargon('DEPT-ROOM-TYPE-NUM')}</span>`, 'partitioned-id unique')}
      ${naField('notes', 'Notes (optional)', `<input id="na-notes" data-k="na-notes" data-input="na-notes" data-keydown="na-next" value="${esc(d.notes)}" placeholder="Model, accessories, where the cables are">`)}
      <button type="button" class="btn primary wide" data-action="na-submit">${icon('i-plus')}Add asset</button>
    </form>`;
}
function submitNewAsset() {
  const d = state.ui.newAsset;
  const errs = validateAsset(d);
  if (Object.keys(errs).length) {
    d.touched.__all = true; render();
    const k = ['name', 'loc', 'qty', 'id'].find((x) => errs[x]);
    ($(k === 'name' ? '#naName' : `#na-${k}`))?.focus();
    sr('Please check the highlighted field.');
    return;
  }
  const a = { id: d.id, name: d.name.trim(), type: d.type, qty: Number(d.qty), loc: d.loc, status: 'ready', loan: null, notes: d.notes.trim(), log: [{ t: Date.now(), text: `Added to CampusGrid by ${me()}` }] };
  state.ui.panel = { type: 'asset', id: a.id };
  commit(`You added the ${a.name} (${a.id})`, (data) => { data.assets.push(a); });
  $('#panelTitle')?.focus();
}
function panelReport() {
  const r = state.ui.report;
  return `
    <div class="panel-head"><span class="panel-ico">${icon('i-flag', 'lg')}</span><div><h2 id="panelTitle" tabindex="-1">Report a problem</h2><span class="muted">One sentence is enough. A technician will pick it up.</span></div></div>
    <form class="form" novalidate>
      <div class="field"><label for="rpAsset">Which equipment?</label>
        <select id="rpAsset" data-k="rpAsset" data-change="rp-asset">${liveAssets().map((a) => `<option value="${esc(a.id)}" ${a.id === r.assetId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
      <div class="field${r.error ? ' has-err' : ''}"><label for="rpText">What's wrong?</label>
        <input id="rpText" data-k="rpText" data-input="rp-text" data-keydown="rp-text" value="${esc(r.text)}" placeholder="e.g. The fan is very loud" autocomplete="off">
        ${r.error ? `<div class="err" role="alert">${r.error}</div>` : ''}</div>
      <button type="button" class="btn primary wide" data-action="rp-submit">${icon('i-flag')}Report</button>
    </form>`;
}
function submitReport() {
  const r = state.ui.report, a = assetById(r.assetId);
  if (r.text.trim().length < 3) { r.error = `Tell us what's wrong in a few words. ${jargon('NOT NULL · description')}`; render(); $('#rpText')?.focus(); return; }
  const text = r.text.trim().replace(/([^.!?])$/, '$1.');
  state.ui.panel = { type: 'asset', id: a.id };
  commit(`You reported a problem with the ${a.name}`, (d) => {
    d.tickets.push({ id: uid(), assetId: a.id, text, stage: 'reported', by: me(), date: today() });
    d.assets.find((x) => x.id === a.id).log.push({ t: Date.now(), text: `Problem reported: ${text}` });
  }, { toastText: `Thanks. Your report on the ${a.name} is on the Repair board.` });
}
function panelShortcuts() {
  const rows = [
    ['/', 'Search equipment'], ['Ctrl/⌘ K', 'Type a command'], ['Ctrl/⌘ Z', 'Undo'], ['Ctrl/⌘ Shift Z', 'Redo'],
    ['Alt 1 – 5', 'Switch tabs'], ['Enter', 'Next step / confirm'], ['Esc', 'Close the panel, menu or palette'], ['?', 'This list'],
  ];
  return `<div class="panel-head"><span class="panel-ico">${icon('i-keyboard', 'lg')}</span><div><h2 id="panelTitle" tabindex="-1">Keyboard shortcuts</h2><span class="muted">Everything also works with the mouse.</span></div></div>
    <dl class="shortcuts">${rows.map(([k, v]) => `<dt>${k.split(' ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <h3 class="h3">Try typing a command</h3>
    <ul class="mini-list">${['return MAC-04', 'lend projector to Priya for 3 days', 'go to map', 'find oscilloscope'].map((c) => `<li><button type="button" class="linkbtn" data-action="palette" data-fill="${esc(c)}">“${esc(c)}”</button></li>`).join('')}</ul>`;
}

/* ═════════════════════════════════════════════════════════════════════════
   §16  SEATBELT MODAL — the only modal in the app: retiring an asset.
   Explains the consequences, Cancel is the default, type the ID to confirm.
   ═════════════════════════════════════════════════════════════════════════ */

function openRetire(id) {
  const a = assetById(id); if (!a) return;
  const dlg = $('#retireDialog');
  const nb = upcomingBookings().filter((b) => b.assetId === id).length;
  const out = isOut(a);
  dlg.dataset.id = id;
  dlg.innerHTML = `
    <form method="dialog" class="seat-form">
      <span class="seat-ico">${icon('i-archive', 'lg')}</span>
      <h2 id="retireTitle">Retire the ${esc(a.name)}?</h2>
      <p>Retiring means it is out of service for good. Here is what will happen:</p>
      <ul class="consequences">
        <li>It disappears from the list, the map and search.</li>
        <li>${nb ? `Its ${plural(nb, 'upcoming booking')} will be cancelled.` : 'It has no upcoming bookings.'}</li>
        <li>Its history is kept, and you can still undo this from Changes.</li>
      </ul>
      ${out ? `<div class="err" role="alert">It is on loan to ${esc(a.loan.to)} right now. Take it back before retiring it.</div>` : `
      <label class="field" for="retireConfirm">Type <span class="mono">${esc(a.id)}</span> to confirm
        <input id="retireConfirm" autocomplete="off" spellcheck="false" class="mono" data-input="retire-typed"></label>`}
      <p class="jargon-line">${jargon('Software seatbelt · the only modal · Cancel is the default · type-to-confirm')}</p>
      <div class="btn-row end">
        <button type="submit" value="cancel" class="btn" autofocus>Cancel</button>
        ${out ? '' : `<button type="button" class="btn danger" data-action="retire-go" disabled>Retire asset</button>`}
      </div>
    </form>`;
  dlg.showModal();
  dlg.querySelector('[autofocus]')?.focus();
}
function retireTypedOk() { const d = $('#retireDialog'); return normId($('#retireConfirm')?.value) === normId(d.dataset.id); }
function retireAsset() {
  const dlg = $('#retireDialog'), id = dlg.dataset.id, a = assetById(id);
  if (!a || !retireTypedOk()) return;
  dlg.close();
  state.ui.panel = null;
  commit(`You retired the ${a.name}`, (d) => {
    const x = d.assets.find((y) => y.id === id);
    x.status = 'retired'; x.log.push({ t: Date.now(), text: `Retired by ${me()}` });
    d.bookings = d.bookings.filter((b) => !(b.assetId === id && b.date >= today()));
  });
}

/* ═════════════════════════════════════════════════════════════════════════
   §17  SCAN & LABELS — camera QR reading uses the browser's BarcodeDetector.
   The camera needs localhost or https; on file:// we explain and fall back
   to typing. Labels use one small pinned library from cdnjs.
   ═════════════════════════════════════════════════════════════════════════ */

let scanStream = null, scanTimer = null;
function stopScan() {
  clearInterval(scanTimer); scanTimer = null;
  scanStream?.getTracks().forEach((t) => t.stop()); scanStream = null;
  $$('.scanner').forEach((s) => s.remove());
}
async function startScan(target) {
  const box = $(`#scan-${target}`); if (!box) return;
  if (scanStream) { stopScan(); return; }
  const input = target === 'borrow' ? '#bWhat' : '#rQ';
  const fail = (msg) => { box.innerHTML = `<div class="warn">${icon('i-scan')}<span>${msg}</span></div>`; $(input)?.focus(); };
  if (location.protocol === 'file:') return fail('The camera only works when CampusGrid is opened through Live Server or https. For now, type the ID printed under the QR code.');
  if (!navigator.mediaDevices?.getUserMedia) return fail("This browser can't use the camera here. Type the ID printed under the QR code instead.");
  if (!('BarcodeDetector' in window)) return fail("This browser can't read QR codes yet (Chrome and Edge can). Type the ID printed under the QR code instead.");
  let detector;
  try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { return fail("This browser can't read QR codes. Type the ID instead."); }
  try { scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
  catch { return fail("We couldn't open the camera. Permission may have been refused, or another app is using it. Type the ID instead."); }
  box.innerHTML = `<div class="scanner"><video playsinline muted></video><span class="scan-frame" aria-hidden="true"></span>
    <p>Point the camera at the QR sticker.</p><button type="button" class="btn sm" data-action="scan-stop">Stop</button></div>`;
  const v = box.querySelector('video'); v.srcObject = scanStream;
  try { await v.play(); } catch { /* autoplay blocked: the user can still tap Stop */ }
  scanTimer = setInterval(async () => {
    try {
      const codes = await detector.detect(v);
      if (codes[0]?.rawValue) { const val = codes[0].rawValue; stopScan(); onScanned(target, val); }
    } catch { /* frame not ready yet */ }
  }, 300);
}
function onScanned(target, raw) {
  const id = formatIdInput(String(raw).split('/').pop());
  if (target === 'borrow') {
    const a = assetById(id);
    if (a) { toast(`Scanned ${a.name}.`); pickBorrowAsset(a.id); } else { state.ui.borrow.what = id; borrowEnterWhat(); }
  } else { state.ui.ret.q = id; returnByQuery(); }
}

const scriptCache = {};
function loadScript(src) {
  if (!scriptCache[src]) scriptCache[src] = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = res; s.onerror = () => { delete scriptCache[src]; rej(new Error('load failed')); };
    document.head.append(s);
  });
  return scriptCache[src];
}
function qrSvg(text) {
  const q = window.qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}
async function printLabels(ids) {
  const list = (ids || liveAssets().map((a) => a.id)).map(assetById).filter(Boolean);
  let qrOk = true;
  try { await loadScript(QR_LIB); } catch { qrOk = false; }
  $('#printArea').innerHTML = `
    <div class="labels-sheet">
      <h1>CampusGrid labels</h1>
      <p>Cut along the dotted lines and stick each label on its item. The QR code holds the ID; the ID is printed underneath too.</p>
      <div class="labels">${list.map((a) => `
        <div class="label">
          <div class="qr">${qrOk ? qrSvg(a.id) : '<span>QR code needs an internet connection the first time</span>'}</div>
          <div class="label-id">${esc(chunkText(a.id))}</div>
          <div class="label-name">${esc(a.name)}</div>
        </div>`).join('')}</div>
    </div>`;
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 500); }, 60);
  if (!qrOk) toast("Couldn't load the QR library (are you offline?). The labels still show each ID.");
}

/* ═════════════════════════════════════════════════════════════════════════
   §18  COMMAND PALETTE (Ctrl/⌘+K) — plain-English commands with a live
   preview of what will happen before you press Enter.
   ═════════════════════════════════════════════════════════════════════════ */

let palIdx = 0, palItems = [], palReturnFocus = null;
const PAL_EXAMPLES = () => (state.role === 'faculty'
  ? ['book projector', 'find oscilloscope', 'go to map', 'my bookings', 'undo']
  : ['return MAC-04', 'lend projector to Priya for 3 days', 'go to map', 'find oscilloscope', 'remind Rahul']);
const NAV_WORDS = [
  ['home', 'home', ''], ['map', 'map', ''], ['lab map', 'map', ''], ['assets', 'assets', ''], ['list', 'assets', ''],
  ['borrow', 'borrow', ''], ['return', 'borrow', 'return'], ['book', 'borrow', ''], ['my bookings', 'borrow', 'mine'], ['bookings', 'borrow', 'mine'],
  ['repair board', 'assets', 'board'], ['board', 'assets', 'board'], ['reports', 'reports', ''],
];
function navOk(view, sub) {
  if (!visibleViews().includes(view)) return false;
  if (view === 'borrow') return state.role === 'faculty' ? sub !== 'return' : sub !== 'mine';
  if (sub === 'board') return can('board');
  return true;
}
function paletteCommands(text) {
  const t = text.trim(), low = t.toLowerCase(), out = [];
  const add = (label, preview, run, ic = 'i-chevron') => out.push({ label, preview, run, ic });
  if (!t) return out;
  let m;
  // go to …
  if ((m = low.match(/^(?:go to|go|open|show)\s+(?:the\s+)?(.+)$/)) || NAV_WORDS.some(([w]) => w === low)) {
    const target = m ? m[1] : low;
    NAV_WORDS.filter(([w, v, s]) => w.startsWith(target) && navOk(v, s)).slice(0, 3).forEach(([, v, s]) => {
      const name = VIEWS[v].label() + (s ? ` › ${SUB_LABELS[s]}` : '');
      if (!out.some((o) => o.label.endsWith(name))) add(`Go to ${name}`, `Opens <strong>${esc(name)}</strong>.`, () => go(v, s), VIEWS[v].icon());
    });
  }
  // return …
  if ((m = low.match(/^(?:return|take back|check in)\s+(.+)$/)) && can('lend')) {
    const list = findAssets(m[1]); const a = list.find(isOut) || list[0];
    if (a && isOut(a)) { const late = daysBetween(a.loan.due, today()); add(`Return ${a.name}`, `Marks the <strong>${esc(a.name)}</strong> as returned by <strong>${esc(a.loan.to)}</strong>${late > 0 ? `, ${plural(late, 'day')} late` : ''}. It becomes Ready.`, () => returnAsset(a.id), 'i-in'); }
    else if (a) add(`Return ${a.name}`, `The <strong>${esc(a.name)}</strong> isn't on loan, so there is nothing to return.`, null, 'i-in');
    else add('Return…', `No equipment matches “${esc(m[1])}”.`, null, 'i-in');
  }
  // lend … to … [for N days/weeks]
  if ((m = t.match(/^(?:lend|loan|give)\s+(.+?)(?:\s+to\s+(.+?))?(?:\s+for\s+(\d+)\s*(d|days?|w|weeks?))?\s*$/i)) && can('lend')) {
    const a = findAssets(m[1]).find((x) => x.status === 'ready') || findAssets(m[1])[0];
    const p = m[2] ? (findPeople(m[2])[0] || closestPerson(m[2])) : null;
    const days = m[3] ? Number(m[3]) * (/^w/i.test(m[4]) ? 7 : 1) : state.prefs.loanDays;
    const due = addDays(today(), days);
    if (!a) add('Lend…', `No equipment matches “${esc(m[1])}”.`, null, 'i-out');
    else if (a.status !== 'ready') add(`Lend ${a.name}`, `The <strong>${esc(a.name)}</strong> is ${STATUS[statusOf(a)].label.toLowerCase()} right now, so it can't be lent.`, null, 'i-out');
    else if (!m[2]) add(`Lend ${a.name}…`, `Add “to” and a name, e.g. “lend ${esc(m[1])} to Priya”. Or press Enter to fill in the rest on the Borrow screen.`, () => { state.ui.borrow = { ...state.ui.borrow, assetId: a.id, what: '' }; go('borrow'); }, 'i-out');
    else if (!p) add(`Lend ${a.name}`, `We don't know “${esc(m[2])}”. Check the spelling, or add them on the Borrow screen.`, null, 'i-out');
    else if (validateDue(due)) add(`Lend ${a.name}`, validateDue(due).msg, null, 'i-out');
    else add(`Lend ${a.name} to ${p.name}`, `Lends the <strong>${esc(a.name)}</strong> to <strong>${esc(p.name)}</strong>, back by <strong>${fmtDate(due)}</strong>.`, () => lendAsset(a.id, p.name, due), 'i-out');
  }
  // find / where is …
  if ((m = low.match(/^(?:find|where is|where's|locate)\s+(.+)$/))) {
    findAssets(m[1]).slice(0, 3).forEach((a) => add(`Find ${a.name} on the map`, `Shows the <strong>${esc(a.name)}</strong> on the Lab Map (${esc(LOCS[a.loc].label)}).`, () => findOnMap(a.id), 'i-pin'));
  }
  // remind …
  if ((m = low.match(/^remind\s+(.+)$/)) && can('remind')) {
    const q = m[1];
    const a = liveAssets().find((x) => x.loan && statusOf(x) === 'late' && x.loan.to.toLowerCase().includes(q)) || findAssets(q).find((x) => x.loan);
    if (a) add(`Remind ${a.loan.to}`, `Opens a polite email to <strong>${esc(a.loan.to)}</strong> about the <strong>${esc(a.name)}</strong> and logs it.`, () => sendReminder(a.id), 'i-mail');
  }
  // book …
  if ((m = low.match(/^book\s+(.+)$/))) {
    const a = findAssets(m[1])[0];
    if (a && state.role === 'faculty') add(`Book ${a.name}`, `Opens the week view for the <strong>${esc(a.name)}</strong> so you can pick a time.`, () => { state.ui.book.assetId = a.id; state.ui.book.sel = null; go('borrow'); }, 'i-calendar');
  }
  // report …
  if ((m = low.match(/^report\s+(.+)$/)) && can('report')) {
    const a = findAssets(m[1])[0];
    if (a) add(`Report a problem with ${a.name}`, 'Opens a one-line report form.', () => openPanel({ type: 'report', id: a.id }), 'i-flag');
  }
  // fixed commands
  const STATIC = [
    { w: ['undo'], label: 'Undo', ok: () => state.hist.undo.length, preview: () => `Undoes: <strong>${esc(state.hist.undo.at(-1).label)}</strong>`, run: undo, ic: 'i-undo' },
    { w: ['redo'], label: 'Redo', ok: () => state.hist.redo.length, preview: () => `Redoes: <strong>${esc(state.hist.redo.at(-1).label)}</strong>`, run: redo, ic: 'i-redo' },
    { w: ['professor mode', 'professor', 'teaching mode'], label: state.prof ? 'Turn off Professor Mode' : 'Turn on Professor Mode', preview: () => 'Shows or hides the usability principles behind each screen.', run: () => setProf(!state.prof), ic: 'i-cap' },
    { w: ['start tour', 'tour', 'viva', 'presentation'], label: 'Start the principles tour', preview: () => 'Walks through every usability principle, one at a time.', run: () => { if (!state.prof) setProf(true); startTour('viva'); }, ic: 'i-play' },
    { w: ['add asset', 'new asset', 'add equipment'], label: 'Add asset', ok: () => can('add'), preview: () => 'Opens the new-asset form in the side panel.', run: () => openPanel({ type: 'new' }), ic: 'i-plus' },
    { w: ['print labels', 'labels', 'qr'], label: 'Print labels', ok: () => can('add'), preview: () => 'Prints a sheet of QR stickers for every item.', run: () => printLabels(), ic: 'i-print' },
    { w: ['report a problem', 'report'], label: 'Report a problem', ok: () => can('report'), preview: () => 'Opens a one-line report form.', run: () => openPanel({ type: 'report' }), ic: 'i-flag' },
    { w: ['shortcuts', 'keyboard', 'help'], label: 'Keyboard shortcuts', preview: () => 'Shows every shortcut in the side panel.', run: () => openPanel({ type: 'shortcuts' }), ic: 'i-keyboard' },
    { w: ['larger text', 'bigger text', 'text size'], label: 'Toggle larger text', preview: () => 'Makes everything a little bigger. Remembered for you.', run: () => toggleComfort('large'), ic: 'i-sliders' },
    { w: ['high contrast', 'contrast'], label: 'Toggle high contrast', preview: () => 'Darker text and borders. Remembered for you.', run: () => toggleComfort('contrast'), ic: 'i-sliders' },
    { w: ['reduce motion', 'motion'], label: 'Toggle reduced motion', preview: () => 'Turns off sliding and pulsing. Remembered for you.', run: () => toggleComfort('motion'), ic: 'i-sliders' },
    { w: ['export csv', 'export'], label: 'Export CSV', ok: () => can('reports'), preview: () => 'Downloads the asset list as a spreadsheet.', run: exportCsv, ic: 'i-download' },
    { w: ['reset demo data', 'reset'], label: 'Reset demo data', preview: () => 'Puts the demo data back to the start. You can undo this.', run: resetDemo, ic: 'i-history' },
    { w: ['sign out', 'log out', 'logout', 'switch user'], label: 'Sign out', preview: () => `Sign out of ${esc(ROLES[state.role].person)}'s account.`, run: () => signOut(), ic: 'i-in' },
  ];
  STATIC.forEach((c) => { if ((!c.ok || c.ok()) && c.w.some((w) => w.startsWith(low) || (low.length > 3 && low.startsWith(w) && low === w))) add(c.label, c.preview(), c.run, c.ic); });
  // fallback: open an asset
  if (out.length < 7) findAssets(t).slice(0, 7 - out.length).forEach((a) => add(`Open ${a.name}`, `Shows the details of the <strong>${esc(a.name)}</strong> (${esc(chunkText(a.id))}) in the side panel.`, () => openPanel({ type: 'asset', id: a.id }), `t-${a.type}`));
  return out.slice(0, 7);
}
function openPalette(fill = '') {
  palReturnFocus = document.activeElement;
  closeMenu(); hideQuickcard();
  $('#palette').hidden = false;
  const inp = $('#paletteInput'); inp.value = fill; palIdx = 0;
  renderPalette(); inp.focus();
}
function closePalette() {
  if ($('#palette').hidden) return;
  $('#palette').hidden = true;
  if (palReturnFocus?.isConnected) palReturnFocus.focus({ preventScroll: true });
}
function renderPalette() {
  const text = $('#paletteInput').value;
  palItems = paletteCommands(text);
  palIdx = Math.min(palIdx, Math.max(0, palItems.length - 1));
  const cur = palItems[palIdx];
  $('#palettePreview').innerHTML = !text.trim()
    ? '<span class="muted">Type what you want to do in plain words. Press Enter to do it.</span>'
    : cur ? `${icon(cur.run ? 'i-chevron' : 'i-alert')}<span>${cur.preview}${cur.run ? ' <span class="muted">Press Enter.</span>' : ''}</span>`
      : `<span class="muted">No command matches. Try “go to map” or an item's name.</span>`;
  $('#paletteList').innerHTML = !text.trim()
    ? `<li class="pal-title">Try one of these</li>${PAL_EXAMPLES().map((x) => `<li><button type="button" class="pal-item" data-action="pal-fill" data-fill="${esc(x)}">${icon('i-search')}<span>${esc(x)}</span></button></li>`).join('')}`
    : palItems.map((it, i) => `<li><button type="button" role="option" aria-selected="${i === palIdx}" class="pal-item${i === palIdx ? ' active' : ''}${it.run ? '' : ' off'}" data-action="pal-run" data-i="${i}">${icon(it.ic)}<span>${esc(it.label)}</span>${i === palIdx ? '<kbd>Enter</kbd>' : ''}</button></li>`).join('');
}
function runPalette(i = palIdx) {
  const it = palItems[i]; if (!it?.run) return;
  $('#palette').hidden = true;
  it.run();
}

/* ═════════════════════════════════════════════════════════════════════════
   §19  TOASTS — closure feedback, shown where the change happened, with
   Undo for 8 seconds. Hover or focus pauses the timer.
   ═════════════════════════════════════════════════════════════════════════ */

const toastActions = {};
function toast(msg, { undoId, redo: canRedo, action } = {}) {
  const host = $('#toaster');
  const id = uid();
  if (action) toastActions[id] = action.run;
  const el = document.createElement('div');
  el.className = 'toast'; el.setAttribute('role', 'status');
  el.innerHTML = `${icon(undoId || canRedo ? 'i-check' : 'i-help')}<span class="grow">${esc(msg)}</span>
    ${undoId ? `<button type="button" class="btn sm dark" data-action="toast-undo" data-id="${undoId}">${icon('i-undo')}Undo</button>` : ''}
    ${canRedo ? `<button type="button" class="btn sm dark" data-action="redo">${icon('i-redo')}Redo</button>` : ''}
    ${action ? `<button type="button" class="btn sm dark" data-action="toast-act" data-id="${id}">${esc(action.label)}</button>` : ''}
    <button type="button" class="btn icon sm ghost-dark" data-action="toast-close" aria-label="Dismiss">${icon('i-close')}</button>`;
  host.prepend(el);
  while (host.children.length > 3) host.lastElementChild.remove();
  let left = 8000, started = Date.now(), timer;
  const kill = () => { el.classList.add('out'); setTimeout(() => { el.remove(); delete toastActions[id]; }, reducedMotion() ? 0 : 200); };
  const run = () => { started = Date.now(); timer = setTimeout(kill, left); };
  const pause = () => { clearTimeout(timer); left -= Date.now() - started; };
  el.addEventListener('mouseenter', pause); el.addEventListener('mouseleave', run);
  el.addEventListener('focusin', pause); el.addEventListener('focusout', run);
  el._kill = kill;
  run();
  sr(msg);
}
function sr(msg) { const s = $('#sr'); s.textContent = ''; setTimeout(() => { s.textContent = msg; }, 30); }

/* ═════════════════════════════════════════════════════════════════════════
   §20  PROFESSOR MODE & TOURS — the teaching layer.
   Markers: one numbered badge per principle, on the first visible element
   tagged data-p="key". Teaching panel: the principles on this screen.
   Tour: dims the page and spotlights each principle in turn.
   ═════════════════════════════════════════════════════════════════════════ */

function setProf(on) {
  state.prof = on; store.set(KEY.prof, on);
  document.body.classList.toggle('prof', on);
  if (!on && tour?.kind === 'viva') endTour();
  teachSig = '';
  render();
  sr(on ? 'Professor Mode on.' : 'Professor Mode off.');
}
function isShown(el) {
  if (!el.isConnected || el.closest('[hidden]')) return false;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none';
}
function visiblePrinciples() {
  const found = new Map();
  $$('[data-p]').forEach((el) => {
    if (el.closest('#tour, #markers, #printArea')) return;
    el.dataset.p.split(/\s+/).forEach((k) => { if (P_BY_KEY[k] && !found.has(k) && isShown(el)) found.set(k, el); });
  });
  return found;
}
let markerRaf = 0;
function placeMarkers() {
  cancelAnimationFrame(markerRaf);
  markerRaf = requestAnimationFrame(() => {
    const layer = $('#markers');
    document.body.classList.toggle('teach-open', !!(state.prof && state.role && state.ui.teachOpen !== false && window.innerWidth > 760));
    if (!state.prof || !state.role || tour) { layer.innerHTML = ''; renderTeach(); return; }
    const byEl = new Map();
    visiblePrinciples().forEach((el, k) => { byEl.set(el, [...(byEl.get(el) || []), k]); });
    let html = '';
    byEl.forEach((keys, el) => {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) return;
      keys.sort((a, b) => P_BY_KEY[a].n - P_BY_KEY[b].n).forEach((k, i) => {
        const top = Math.max(2, Math.min(window.innerHeight - 24, r.top - 10));
        const left = Math.max(2, Math.min(window.innerWidth - 24, r.left - 10 + i * 24));
        html += `<button type="button" tabindex="-1" class="marker" style="top:${top}px;left:${left}px" data-action="teach-focus" data-k="${k}" title="${esc(P_BY_KEY[k].name)}">${P_BY_KEY[k].n}</button>`;
      });
    });
    layer.innerHTML = html;
    renderTeach();
  });
}
let teachSig = '';
function renderTeach() {
  const el = $('#teach');
  if (!state.prof || !state.role) { el.hidden = true; teachSig = ''; document.body.classList.remove('teach-open'); return; }
  el.hidden = false;
  document.body.classList.toggle('teach-open', state.ui.teachOpen !== false && window.innerWidth > 760);
  const here = [...visiblePrinciples().keys()].sort((a, b) => P_BY_KEY[a].n - P_BY_KEY[b].n);
  const open = state.ui.teachOpen !== false;
  const sig = `${here.join(',')}|${open}|${state.route.view}`;
  if (sig === teachSig) return;
  teachSig = sig;
  const elsewhere = PRINCIPLES.filter((p) => !here.includes(p.key));
  const item = (k, act) => { const p = P_BY_KEY[k]; return `<li><button type="button" class="teach-item" data-action="${act}" data-k="${k}"><span class="marker static">${p.n}</span><span><strong>${esc(p.name)}</strong><small>Unit ${p.unit} · ${esc(UNIT_NAMES[p.unit])}</small><em>${esc(p.why)}</em></span></button></li>`; };
  el.innerHTML = `
    <div class="teach-head">
      <button type="button" class="teach-toggle" data-action="teach-toggle" aria-expanded="${open}">${icon('i-cap')}<strong>Principles on this screen</strong><span class="n">${here.length}</span>${icon('i-down', 'sm')}</button>
    </div>
    ${open ? `<div class="teach-body">
      <button type="button" class="btn dark wide" data-action="tour-start">${icon('i-play')}Start tour</button>
      <ol class="teach-list">${here.map((k) => item(k, 'teach-focus')).join('') || '<li class="muted small">No principles tagged here.</li>'}</ol>
      ${elsewhere.length ? `<details class="teach-else"><summary>Elsewhere in the app (${elsewhere.length})</summary><ol class="teach-list">${elsewhere.map((p) => item(p.key, 'teach-goto')).join('')}</ol></details>` : ''}
    </div>` : ''}`;
}
function spotlight(el) {
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  setTimeout(() => {
    const r = el.getBoundingClientRect();
    let ring = $('#spotRing');
    if (!ring) { ring = document.createElement('div'); ring.id = 'spotRing'; ring.className = 'spot-ring'; document.body.append(ring); }
    Object.assign(ring.style, { top: `${r.top - 6}px`, left: `${r.left - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    ring.classList.remove('show'); void ring.offsetWidth; ring.classList.add('show');
    setTimeout(() => ring.classList.remove('show'), 2400);
  }, reducedMotion() ? 0 : 350);
}
function prepFor(p) {
  if (p.view && state.route.view !== p.view) go(p.view);
  else if (p.view === 'assets' && state.route.sub === 'board') go('assets');
  else if (p.view === 'borrow' && state.route.sub && state.role !== 'faculty') go('borrow');
  if (p.prep === 'open-panel' && state.ui.panel?.type !== 'asset') openPanel({ type: 'asset', id: liveAssets()[0]?.id });
  if (p.prep === 'new-asset') { if (can('add')) { if (state.ui.panel?.type !== 'new') openPanel({ type: 'new' }); } else if (state.ui.panel?.type !== 'asset') openPanel({ type: 'asset', id: liveAssets()[0]?.id }); }
  if (p.prep === 'demo-toast') toast('This is closure feedback: every change confirms itself here, in plain words, with Undo.');
}
function teachGoto(k) {
  const p = P_BY_KEY[k]; prepFor(p);
  setTimeout(() => { const el = visiblePrinciples().get(k); if (el) spotlight(el); else toast(`“${p.name}” isn't visible for a ${ROLES[state.role].title}. Switch role from your name to see it.`); }, 120);
}

/* Tour engine — used by the Viva tour (every principle) and the 3-step intro. */
let tour = null;
const INTRO = () => [
  { sel: '#tabs', title: 'Everything is in these tabs', text: `${visibleViews().map((v) => VIEWS[v].label()).join(', ')}. Each one is a single click away, and the highlighted tab shows where you are.` },
  { sel: '.search', title: 'Looking for something?', text: 'Type a name or ID here (press / to jump in). Experts can press Ctrl/⌘+K and type things like “return MAC-04”.' },
  { sel: '#changesBtn', title: 'Nothing is permanent', text: 'Every change shows a message with Undo. Your changes are also listed here, and Ctrl/⌘+Z works too.' },
];
function startTour(kind) {
  closeMenu(); closePalette(); hideQuickcard();
  const steps = kind === 'viva' ? PRINCIPLES.map((p) => ({ p })) : INTRO();
  tour = { kind, steps, i: 0, seen: new Set() };
  $('#tour').hidden = false; document.body.classList.add('touring');
  $('#markers').innerHTML = '';
  showStep();
}
function showStep() {
  if (!tour) return;
  const st = tour.steps[tour.i];
  if (st.p) prepFor(st.p);
  setTimeout(() => {
    if (!tour) return;
    let target = st.p ? visiblePrinciples().get(st.p.key) : $(st.sel);
    if (target && !isShown(target)) target = st.sel === '.search' ? $('#globalSearch') : null;
    if (st.p) tour.seen.add(st.p.key);
    const n = tour.i + 1, total = tour.steps.length;
    const head = st.p
      ? `<div class="tour-kicker"><span class="marker static">${P_BY_KEY[st.p.key].n}</span>Principle ${n} of ${total} · Unit ${st.p.unit}: ${esc(UNIT_NAMES[st.p.unit])}</div><h2>${esc(st.p.name)}</h2><p>${esc(st.p.why)}</p>
         ${target ? '' : `<p class="muted small">Not visible for a ${esc(ROLES[state.role].title)}. Switch role to see it live.</p>`}`
      : `<div class="tour-kicker">Step ${n} of ${total}</div><h2>${esc(st.title)}</h2><p>${esc(st.text)}</p>`;
    $('#tourCard').innerHTML = `${head}
      <div class="tour-progress" aria-hidden="true"><span style="width:${(n / total) * 100}%"></span></div>
      <div class="btn-row">
        <button type="button" class="btn ghost" data-action="tour-end">${tour.kind === 'viva' ? 'End tour' : 'Skip'}</button>
        <span class="grow"></span>
        <button type="button" class="btn" data-action="tour-back" ${tour.i === 0 ? 'disabled' : ''}>Back</button>
        <button type="button" class="btn primary" data-action="tour-next" id="tourNext">${n === total ? 'Finish' : 'Next'}</button>
      </div>
      ${tour.kind === 'viva' ? '<p class="muted small kbd-note">Use ← and → to move, Esc to stop.</p>' : ''}`;
    tour.target = target;
    if (target) target.scrollIntoView({ block: 'center', behavior: 'auto' });
    positionTour();
    $('#tourNext').focus({ preventScroll: true });
  }, 140);
}
function positionTour() {
  if (!tour) return;
  const spot = $('#tourSpot'), card = $('#tourCard'), t = tour.target;
  const W = window.innerWidth, H = window.innerHeight, cw = Math.min(380, W - 24);
  card.style.width = `${cw}px`;
  if (!t || !t.isConnected) {
    spot.hidden = true; $('#tour').classList.add('dim');
    card.style.left = `${(W - cw) / 2}px`; card.style.top = `${Math.max(12, H / 2 - card.offsetHeight / 2)}px`;
    return;
  }
  $('#tour').classList.remove('dim'); spot.hidden = false;
  const r = t.getBoundingClientRect(), pad = 8;
  Object.assign(spot.style, { top: `${r.top - pad}px`, left: `${r.left - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  const ch = card.offsetHeight;
  let top = r.bottom + pad + 12;
  if (top + ch > H - 12) top = r.top - pad - 12 - ch;
  if (top < 12) top = Math.max(12, H - ch - 12);
  card.style.top = `${top}px`;
  card.style.left = `${Math.max(12, Math.min(W - cw - 12, r.left + r.width / 2 - cw / 2))}px`;
}
function tourNext() { if (!tour) return; if (tour.i < tour.steps.length - 1) { tour.i++; showStep(); } else finishTour(); }
function tourBack() { if (!tour || tour.i === 0) return; tour.i--; showStep(); }
function finishTour() {
  if (tour.kind === 'intro') { state.prefs.toured = true; savePrefs(); endTour(); toast("You're all set. The ? button brings this tour back any time."); return; }
  const seen = tour.seen;
  tour.target = null; tour.i = tour.steps.length;
  $('#tourCard').innerHTML = `
    <div class="tour-kicker">Tour complete</div>
    <h2>Every principle, covered</h2>
    <ol class="checklist">${[1, 2, 3, 4, 5].map((u) => `<li class="unit"><strong>Unit ${u} · ${esc(UNIT_NAMES[u])}</strong><ul>${PRINCIPLES.filter((p) => p.unit === u).map((p) => `<li class="${seen.has(p.key) ? 'ok' : ''}">${icon(seen.has(p.key) ? 'i-check' : 'i-clock', 'sm')}${esc(p.name)}</li>`).join('')}</ul></li>`).join('')}</ol>
    <div class="btn-row end"><button type="button" class="btn primary" data-action="tour-end" id="tourNext">Done</button></div>`;
  positionTour();
  $('#tourNext').focus();
}
function endTour() {
  if (!tour) return;
  if (tour.kind === 'intro') { state.prefs.toured = true; savePrefs(); }
  tour = null;
  $('#tour').hidden = true; document.body.classList.remove('touring');
  teachSig = ''; placeMarkers();
}

/* ═════════════════════════════════════════════════════════════════════════
   §21  KEYBOARD & COMFORT
   ═════════════════════════════════════════════════════════════════════════ */

function applyComfort() {
  const c = state.prefs.comfort, h = document.documentElement;
  h.classList.toggle('c-large', !!c.large);
  h.classList.toggle('c-contrast', !!c.contrast);
  h.classList.toggle('c-motion', !!c.motion);
}
function toggleComfort(k) {
  state.prefs.comfort[k] = !state.prefs.comfort[k]; savePrefs(); applyComfort(); refreshMenu(); placeMarkers();
  const names = { large: 'Larger text', contrast: 'High contrast', motion: 'Reduced motion' };
  sr(`${names[k]} ${state.prefs.comfort[k] ? 'on' : 'off'}. Saved for ${ROLES[state.role].first}.`);
}
const reducedMotion = () => !!state.prefs.comfort.motion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isTyping = (el) => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

function onKeydown(e) {
  const mod = e.metaKey || e.ctrlKey, k = e.key;
  if (tour) {
    if (k === 'ArrowRight') { e.preventDefault(); tourNext(); }
    else if (k === 'ArrowLeft') { e.preventDefault(); tourBack(); }
    else if (k === 'Escape') { e.preventDefault(); endTour(); }
    return;
  }
  if ($('#retireDialog').open) return;
  if (!state.role) return;          // signed out: only the sign-in form is live
  if (mod && k.toLowerCase() === 'k') { e.preventDefault(); $('#palette').hidden ? openPalette() : closePalette(); return; }
  if (!$('#palette').hidden) {
    if (k === 'Escape') { e.preventDefault(); closePalette(); }
    else if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); palIdx = Math.max(0, Math.min(palItems.length - 1, palIdx + (k === 'ArrowDown' ? 1 : -1))); renderPalette(); }
    else if (k === 'Enter' && e.target.id === 'paletteInput') { e.preventDefault(); runPalette(); }
    return;
  }
  if (mod && k.toLowerCase() === 'z' && !isTyping(e.target)) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k.toLowerCase() === 'y' && !isTyping(e.target)) { e.preventDefault(); redo(); return; }
  if (k === 'Escape') {
    if (menuOwner) { const b = menuOwner; closeMenu(); b.focus(); return; }
    if (!$('#quickcard').hidden) { hideQuickcard(); return; }
    if (!$('#searchResults').hidden) { $('#searchResults').hidden = true; $('#globalSearch').value = ''; return; }
    if (state.ui.editing) { cancelEdit(); return; }
    if (state.ui.panel) { closePanel(); return; }
    return;
  }
  if (menuOwner && (k === 'ArrowDown' || k === 'ArrowUp')) {
    const items = $$('#menu button:not([disabled])'); const i = items.indexOf(document.activeElement);
    e.preventDefault(); items[(i + (k === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); return;
  }
  if (isTyping(e.target)) return;
  if (k === '/') { e.preventDefault(); $('#globalSearch').focus(); return; }
  if (k === '?') { e.preventDefault(); openPanel({ type: 'shortcuts' }); return; }
  if (e.altKey && /^Digit[1-5]$/.test(e.code)) { const v = visibleViews()[Number(e.code.slice(5)) - 1]; if (v) { e.preventDefault(); go(v); } }
}

/* ═════════════════════════════════════════════════════════════════════════
   §22  EVENT WIRING & BOOT
   One delegated listener per event type; elements name their handler
   with data-action / data-input / data-change / data-keydown.
   ═════════════════════════════════════════════════════════════════════════ */

function resetDemo() {
  const fresh = seed();
  state.ui.panel = null;
  const e = commit('You reset the demo data', (d) => { COLLECTIONS.forEach((c) => { d[c] = fresh[c]; }); });
  if (!e) toast('The demo data is already fresh.');
}

const ACTIONS = {
  'go': (el) => { closeMenu(); go(el.dataset.to, el.dataset.sub || ''); },
  'open-asset': (el) => { $('#searchResults').hidden = true; $('#globalSearch').value = ''; openPanel({ type: 'asset', id: el.dataset.id }); },
  'close-panel': () => closePanel(),
  'filter-status': (el) => { state.ui.filter = { q: '', type: 'all', showAll: false, status: el.dataset.status }; go('assets'); },
  'filter-chip': (el) => { state.ui.filter.status = el.dataset.status; render(); },
  'clear-filters': () => { state.ui.filter = { q: '', status: 'all', type: 'all', showAll: false }; render(); },
  'toggle-showall': () => { state.ui.filter.showAll = !state.ui.filter.showAll; render(); },
  'edit': (el) => startEdit(el.dataset.id, el.dataset.field),
  'edit-fix': (el) => {
    const ed = state.ui.editing; if (!ed) return;
    if (el.dataset.value === '__return') { state.ui.editing = null; returnAsset(ed.id); return; }
    applyEdit(ed.id, ed.field, el.dataset.value);
  },
  'find-map': (el) => findOnMap(el.dataset.id),
  'tile': (el) => { if (qcPinned && qcFor === el.dataset.id) hideQuickcard(); else showQuickcard(el, true); },
  'remind': (el) => sendReminder(el.dataset.id),
  'return-asset': (el) => returnAsset(el.dataset.id),
  'ticket-stage': (el) => setTicketStage(el.dataset.id, el.dataset.stage),
  'show-all-fixed': () => { state.ui.showAllFixed = true; render(); },
  'report': (el) => openPanel({ type: 'report', id: el.dataset.id }),
  'find': () => { go('assets'); setTimeout(() => $('[data-k="assetsQ"]')?.focus(), 30); },
  'new-asset': () => openPanel({ type: 'new' }),
  'print-labels': () => printLabels(),
  'print-one': (el) => printLabels([el.dataset.id]),
  // borrow
  'b-change': (el) => { const b = state.ui.borrow; if (el.dataset.step === 'what') b.assetId = null; else { b.personOk = false; } render(); $(el.dataset.step === 'what' ? '#bWhat' : '#bWho')?.focus(); },
  'b-pick': (el) => pickBorrowAsset(el.dataset.id),
  'b-person': (el) => pickPerson(el.dataset.name),
  'b-days': (el) => { const b = state.ui.borrow; b.dueDays = Number(el.dataset.days); b.due = null; b.error.due = null; render(); $('[data-k="bConfirm"]')?.focus(); },
  'b-fix-what': (el) => {
    const v = el.dataset.value;
    if (v.startsWith('__return:')) { state.ui.borrow.error.what = null; go('borrow', 'return'); return; }
    if (v === '__board') { state.ui.borrow.error.what = null; go('assets', 'board'); return; }
    pickBorrowAsset(v);
  },
  'b-fix-who': (el) => {
    const v = el.dataset.value;
    if (v.startsWith('__add:')) {
      const name = v.slice(6).trim().replace(/\b\w/g, (c) => c.toUpperCase());
      commit(`You added ${name} as a borrower`, (d) => { d.people.push({ id: uid(), name, dept: usualDept(), email: '' }); });
      pickPerson(name); return;
    }
    pickPerson(v);
  },
  'b-fix-due': (el) => { const b = state.ui.borrow; b.due = el.dataset.value; b.dueDays = null; b.error.due = null; render(); $('[data-k="bConfirm"]')?.focus(); },
  'b-confirm': () => borrowConfirm(),
  'toggle-usual': () => { state.ui.borrow.showUsual = !state.ui.borrow.showUsual; render(); },
  'r-go': () => returnByQuery(),
  'r-fix': (el) => { state.ui.ret.q = el.dataset.value; returnByQuery(); },
  'ret-showall': () => { state.ui.ret.showAll = !state.ui.ret.showAll; render(); },
  'scan': (el) => startScan(el.dataset.target),
  'scan-stop': () => stopScan(),
  // booking
  'bk-slot': (el) => { const bk = state.ui.book; bk.sel = { date: el.dataset.date, start: Number(el.dataset.h) }; render(); ($('#bkPurpose') || $('[data-action="bk-fix"]'))?.focus(); },
  'bk-booked': (el) => { const bk = state.ui.book; bk.sel = { date: el.dataset.date, start: Number(el.dataset.h) }; render(); $('[data-action="bk-fix"]')?.focus(); },
  'bk-len': (el) => { state.ui.book.len = Number(el.dataset.len); render(); },
  'bk-week': (el) => { const bk = state.ui.book; bk.week = Math.max(0, Math.min(3, bk.week + Number(el.dataset.d))); render(); },
  'bk-fix': (el) => bookConfirm({ date: el.dataset.date, start: Number(el.dataset.h) }),
  'bk-confirm': () => bookConfirm(),
  'bk-cancel': (el) => { const b = state.data.bookings.find((x) => x.id === el.dataset.id); if (!b) return; const a = assetById(b.assetId); commit(`You cancelled your booking of the ${a?.name} on ${fmtDate(b.date)}`, (d) => { d.bookings = d.bookings.filter((x) => x.id !== b.id); }); },
  'lend-from-panel': (el) => { state.ui.borrow = { ...state.ui.borrow, assetId: el.dataset.id, what: '', error: {} }; go('borrow'); setTimeout(() => $('#bWho')?.focus(), 30); },
  'book-from-panel': (el) => { state.ui.book.assetId = el.dataset.id; state.ui.book.sel = null; go('borrow'); },
  // reports
  'export-csv': () => exportCsv(),
  'import-run': () => runImport(),
  'import-cancel': () => { state.ui.importPreview = null; render(); },
  'health-fix': (el) => window.__healthFixes?.[Number(el.dataset.i)]?.(),
  'returns-showall': () => { state.ui.showAllReturns = !state.ui.showAllReturns; render(); },
  // history
  'undo': () => undo(),
  'redo': () => redo(),
  'undo-entry': (el) => undoEntry(el.dataset.id),
  'toast-undo': (el) => { el.closest('.toast')?._kill(); if (state.hist.undo.some((x) => x.id === el.dataset.id)) undoEntry(el.dataset.id); else toast('That change was already undone.'); },
  'toast-act': (el) => { const f = toastActions[el.dataset.id]; el.closest('.toast')?._kill(); f?.(); },
  'toast-close': (el) => el.closest('.toast')?._kill(),
  // header
  'first-tour': () => startTour('intro'),
  'shortcuts': () => openPanel({ type: 'shortcuts' }),
  'palette': (el) => openPalette(el.dataset.fill || ''),
  'comfort': (el) => toggleComfort(el.dataset.k),
  // sign in
  'sign-out': () => signOut(),
  'login-show': () => { const L = state.ui.login, pw = $('#loginPassword').value; L.show = !L.show; L.email = $('#loginEmail').value; L.remember = $('#loginRemember').checked; renderLogin(); const i = $('#loginPassword'); i.value = pw; i.focus(); },
  'login-fill': (el) => { $('#loginEmail').value = el.dataset.email; $('#loginPassword').value = DEMO_PASSWORD; state.ui.login.email = el.dataset.email; $('.login-submit')?.focus(); },
  'login-fix-email': (el) => { const L = state.ui.login, pw = $('#loginPassword').value; L.email = el.dataset.value; L.error.email = null; L.remember = $('#loginRemember').checked; renderLogin(); $('#loginPassword').value = pw; $(pw ? '.login-submit' : '#loginPassword')?.focus(); },
  'reset-demo': () => resetDemo(),
  // panel forms
  'na-fix': (el) => { const d = state.ui.newAsset, f = el.dataset.field; d[f] = f === 'qty' ? Number(el.dataset.value) : el.dataset.value; if (f === 'id') d.idTouched = true; render(); $(f === 'name' ? '#naName' : `#na-${f}`)?.focus(); },
  'na-submit': () => submitNewAsset(),
  'rp-submit': () => submitReport(),
  'show-history': () => { state.ui.showAllHistory = !state.ui.showAllHistory; render(); },
  'retire': (el) => openRetire(el.dataset.id),
  'retire-go': () => retireAsset(),
  // palette
  'pal-run': (el) => runPalette(Number(el.dataset.i)),
  'pal-fill': (el) => { const i = $('#paletteInput'); i.value = el.dataset.fill; palIdx = 0; renderPalette(); i.focus(); },
  // teaching layer
  'tour-start': () => startTour('viva'),
  'tour-next': () => tourNext(),
  'tour-back': () => tourBack(),
  'tour-end': () => endTour(),
  'teach-focus': (el) => spotlight(visiblePrinciples().get(el.dataset.k)),
  'teach-goto': (el) => teachGoto(el.dataset.k),
  'teach-toggle': () => { state.ui.teachOpen = state.ui.teachOpen === false; teachSig = ''; renderTeach(); $('.teach-toggle')?.focus(); },
};

const INPUTS = {
  'login-email': (el) => { state.ui.login.email = el.value; },
  'filter-q': (el) => { state.ui.filter.q = el.value; state.ui.filter.showAll = false; render(); },
  'b-what': (el) => { const b = state.ui.borrow; b.what = el.value; b.error.what = null; render(); },
  'b-who': (el) => { const b = state.ui.borrow; b.who = el.value; b.personOk = false; b.error.who = null; render(); },
  'r-q': (el) => { state.ui.ret.q = el.value; state.ui.ret.error = null; },
  'bk-purpose': (el) => { state.ui.book.purpose = el.value; },
  'na-name': (el) => { const d = state.ui.newAsset; d.name = el.value; d.touched.name = true; render(); },
  'na-qty': (el) => { const d = state.ui.newAsset; d.qty = el.value === '' ? '' : Number(el.value); d.touched.qty = true; render(); },
  'na-notes': (el) => { state.ui.newAsset.notes = el.value; },
  'na-id': (el) => {
    const d = state.ui.newAsset, pos = el.selectionStart, before = el.value.length;
    d.id = formatIdInput(el.value); d.idTouched = true; d.touched.id = true;
    render();
    const inp = $('#na-id'); if (inp) { const p = Math.max(0, pos + (d.id.length - before)); try { inp.setSelectionRange(p, p); } catch { /* ignore */ } }
  },
  'rp-text': (el) => { state.ui.report.text = el.value; state.ui.report.error = null; },
  'retire-typed': () => { const b = $('[data-action="retire-go"]'); if (b) b.disabled = !retireTypedOk(); },
};

const CHANGES = {
  'filter-type': (el) => { state.ui.filter.type = el.value; render(); },
  'edit-commit': (el) => applyEdit(el.dataset.id, el.dataset.field, el.value),
  'qc-move': (el) => { if (el.value) { const id = el.dataset.id; hideQuickcard(); moveAsset(id, el.value); setTimeout(() => $(`.tile[data-id="${CSS.escape(id)}"]`)?.focus(), 0); } },
  'b-due': (el) => { const b = state.ui.borrow; b.due = el.value; b.dueDays = null; b.error.due = validateDue(el.value); render(); },
  'usual-dept': (el) => { state.prefs.dept = el.value; savePrefs(); render(); },
  'usual-days': (el) => { state.prefs.loanDays = Number(el.value); state.ui.borrow.dueDays = Number(el.value); state.ui.borrow.due = null; savePrefs(); render(); },
  'bk-asset': (el) => { state.ui.book.assetId = el.value; state.ui.book.sel = null; render(); },
  'csv-file': (el) => { const f = el.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => previewImport(String(r.result)); r.readAsText(f); el.value = ''; },
  'na-type': (el) => { const d = state.ui.newAsset; d.type = el.value; if (!d.idTouched) d.id = suggestId(d.loc, d.type); render(); },
  'na-loc': (el) => { const d = state.ui.newAsset; d.loc = el.value; if (!d.idTouched) d.id = suggestId(d.loc, d.type); render(); },
  'rp-asset': (el) => { state.ui.report.assetId = el.value; },
};

const KEYS = {
  'b-what': (el, e) => { if (e.key === 'Enter') { e.preventDefault(); borrowEnterWhat(); } else if (e.key === 'ArrowDown') { e.preventDefault(); $('.step.current .sugg-item')?.focus(); } },
  'b-who': (el, e) => { if (e.key === 'Enter') { e.preventDefault(); borrowEnterWho(); } else if (e.key === 'ArrowDown') { e.preventDefault(); $('.step.current .sugg-item')?.focus(); } },
  'b-due': (el, e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-k="bConfirm"]')?.focus(); } },
  'r-q': (el, e) => { if (e.key === 'Enter') { e.preventDefault(); returnByQuery(); } },
  'bk-purpose': (el, e) => { if (e.key === 'Enter') { e.preventDefault(); bookConfirm(); } },
  'rp-text': (el, e) => { if (e.key === 'Enter') { e.preventDefault(); submitReport(); } },
  'na-next': (el, e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const order = ['#naName', '#na-qty', '#na-id', '#na-notes'];
    const i = order.findIndex((s) => $(s) === el);
    if (i < order.length - 1) $(order[i + 1])?.focus(); else submitNewAsset();
  },
};

/* Focus survives re-renders: inputs by data-k, buttons by their data-*. */
const FOCUS_ATTRS = ['action', 'id', 'field', 'status', 'days', 'len', 'stage', 'date', 'h', 'to', 'sub', 'k'];
function captureFocus() {
  const a = document.activeElement;
  if (!a || a === document.body || !a.closest('#view, #pageHead, #panel, #tabs')) return null;
  if (a.dataset.k) { let s = null, e2 = null; try { s = a.selectionStart; e2 = a.selectionEnd; } catch { /* number/date */ } return { sel: `[data-k="${a.dataset.k}"]`, s, e: e2 }; }
  const parts = FOCUS_ATTRS.filter((x) => a.dataset[x] != null).map((x) => `[data-${x}="${CSS.escape(a.dataset[x])}"]`);
  return parts.length ? { sel: a.tagName.toLowerCase() + parts.join('') } : null;
}
function restoreFocus(f) {
  if (!f) return;
  const el = $(f.sel); if (!el) return;
  el.focus({ preventScroll: true });
  if (f.s != null) { try { el.setSelectionRange(f.s, f.e); } catch { /* not a text input */ } }
}

const SCREENS = { home: screenHome, map: screenMap, assets: screenAssets, borrow: screenBorrow, reports: screenReports };
let rendering = false;
function render() {
  rendering = true;
  if (scanStream) stopScan();
  const f = captureFocus();
  try {
    if (!state.role) {
      document.body.classList.add('welcome');
      renderLogin();
      document.title = 'Sign in · CampusGrid';
      return;
    }
    document.body.classList.remove('welcome');
    renderHeader(); renderTabs();
    const v = (SCREENS[state.route.view] || screenHome)();
    $('#pageHead').innerHTML = pageHead(v);
    $('#view').innerHTML = v.body;
    renderPanel();
    restoreFocus(f);
    document.title = `${v.title} · CampusGrid`;
    v.after?.();
  } finally { rendering = false; }
  refreshMenu();
  if (!$('#quickcard').hidden && !$(`.tile[data-id="${CSS.escape(qcFor || '')}"]`)) hideQuickcard();
  placeMarkers();
}

function wire() {
  window.addEventListener('hashchange', onRoute);
  document.addEventListener('keydown', onKeydown);

  document.addEventListener('click', (e) => {
    if (swallowClick) { e.preventDefault(); e.stopPropagation(); swallowClick = false; return; }
    const el = e.target.closest('[data-action]');
    // outside clicks close floating things
    if (menuOwner && !e.target.closest('#menu') && !menuOwner.contains(e.target)) closeMenu();
    if (!e.target.closest('.search')) $('#searchResults').hidden = true;
    if (!$('#quickcard').hidden && !e.target.closest('#quickcard, .tile')) hideQuickcard();
    if (!$('#palette').hidden && !e.target.closest('.palette-box')) closePalette();
    if (!el) {
      // clicking a list row (but not its controls) opens the side panel
      const row = e.target.closest('tr[data-row]');
      if (row && !e.target.closest('button, select, input, a')) openPanel({ type: 'asset', id: row.dataset.row });
      return;
    }
    if (el.closest('#menu') && !['comfort', 'undo-entry', 'undo', 'redo'].includes(el.dataset.action)) closeMenu();
    const fn = ACTIONS[el.dataset.action];
    if (fn) { if (el.tagName === 'A') e.preventDefault(); if (el.getAttribute('aria-disabled') === 'true' && !['b-confirm', 'bk-confirm'].includes(el.dataset.action)) return; fn(el, e); }
  }, true);

  document.addEventListener('submit', (e) => { if (e.target.id === 'loginForm') { e.preventDefault(); doLogin(); } });
  document.addEventListener('input', (e) => { const n = e.target.dataset?.input; if (n && INPUTS[n]) INPUTS[n](e.target, e); });
  document.addEventListener('change', (e) => { const n = e.target.dataset?.change; if (n && CHANGES[n]) CHANGES[n](e.target, e); });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.dataset?.k === 'edit') {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); cancelEdit(); }
      else if (e.key === 'Enter') { e.preventDefault(); applyEdit(t.dataset.id, t.dataset.field, t.value); }
      return;
    }
    const n = t.dataset?.keydown; if (n && KEYS[n]) KEYS[n](t, e);
    if (t.id === 'retireConfirm' && e.key === 'Enter') { e.preventDefault(); if (retireTypedOk()) retireAsset(); }
  }, true);
  // Leaving an inline editor: number fields save, menus cancel.
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (rendering || t.dataset?.k !== 'edit' || !state.ui.editing) return;
    if (e.relatedTarget?.closest?.('.err')) return;
    setTimeout(() => {
      if (!state.ui.editing || rendering || document.activeElement === t) return;
      if (t.tagName === 'INPUT') applyEdit(t.dataset.id, t.dataset.field, t.value); else cancelEdit();
    }, 0);
  });
  // Fix buttons keep the focus where it is, so a blur doesn't fire first.
  document.addEventListener('mousedown', (e) => { if (e.target.closest('.fix')) e.preventDefault(); });

  // Header
  $('#globalSearch').addEventListener('input', () => { searchIdx = 0; renderSearch(); });
  $('#globalSearch').addEventListener('focus', renderSearch);
  $('#globalSearch').addEventListener('keydown', (e) => {
    const items = $$('#searchResults .menu-item');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); searchIdx = Math.max(0, Math.min(items.length - 1, searchIdx + (e.key === 'ArrowDown' ? 1 : -1))); renderSearch(); }
    else if (e.key === 'Enter') { e.preventDefault(); items[searchIdx]?.click(); e.target.blur(); }
    else if (e.key === 'Escape') { e.stopPropagation(); e.target.value = ''; renderSearch(); e.target.blur(); }
  });
  $('#recentBtn').addEventListener('click', (e) => openMenu(e.currentTarget, recentMenu()));
  $('#changesBtn').addEventListener('click', (e) => openMenu(e.currentTarget, changesMenu(), { wide: true }));
  $('#helpBtn').addEventListener('click', (e) => openMenu(e.currentTarget, helpMenu()));
  $('#avatarBtn').addEventListener('click', (e) => openMenu(e.currentTarget, avatarMenu()));
  $('#profToggle').addEventListener('change', (e) => setProf(e.target.checked));
  $('#paletteInput').addEventListener('input', () => { palIdx = 0; renderPalette(); });

  // Map: drag, hover quick card
  document.addEventListener('pointerdown', dragStart);
  document.addEventListener('pointermove', dragMove, { passive: false });
  document.addEventListener('pointerup', dragEnd);
  document.addEventListener('pointercancel', () => { if (drag?.ghost) drag.ghost.remove(); drag?.el.classList.remove('drag-src'); document.body.classList.remove('is-dragging'); drag = null; });
  document.addEventListener('mouseover', (e) => {
    if (e.target.closest('#quickcard')) { clearTimeout(qcTimer); return; }
    const t = e.target.closest('.tile');
    if (t && !drag && !qcPinned) { clearTimeout(qcTimer); qcTimer = setTimeout(() => showQuickcard(t), 220); }
    else if (!t && !e.target.closest('#quickcard')) { clearTimeout(qcTimer); if (!qcPinned) qcTimer = setTimeout(() => hideQuickcard(false), 200); }
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target.closest?.('.tile');
    if (t && !qcPinned) showQuickcard(t);
    else if (!e.target.closest?.('#quickcard, .tile') && !$('#quickcard').hidden) hideQuickcard();
  });

  // Keep markers and the tour spotlight in place
  const reflow = () => { placeMarkers(); if (tour) positionTour(); };
  window.addEventListener('scroll', reflow, { passive: true });
  window.addEventListener('resize', reflow);
  setInterval(() => { if (state.prof && !tour) placeMarkers(); }, 900);

  $('#retireDialog').addEventListener('close', () => { const id = $('#retireDialog').dataset.id; $(`[data-action="retire"][data-id="${CSS.escape(id || '')}"]`)?.focus(); });
}

function boot() {
  loadData();
  state.prof = !!store.get(KEY.prof, false);
  document.body.classList.toggle('prof', state.prof);
  const session = readSession();
  if (session) loadRole(session.role);
  state.route = parseHash();
  if (state.role && !visibleViews().includes(state.route.view)) state.route = { view: 'home', sub: '' };
  wire();
  render();
  if (!state.role) $('#loginEmail')?.focus();
}
document.addEventListener('DOMContentLoaded', boot);
