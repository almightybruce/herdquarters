// User settings: theme, UI scale, how desks show context use, the orchestrator tabs' order, terminal layout, panel width, sidebar, model signs, editor, QA review, alert sound, herdr autostart, updates, office animals, boss instructions, the Move HQ location, the assistant (on, name, kind of bird, morning time, days, dart board), plan usage in the status bar (on, what it shows, how often). Stored per machine.
(function () {
  const KEY = 'agent-office.settings';
  const DEFAULTS = { scale: 0.85, termLayout: 'split', panelWidth: 46, sidebar: true, sidebarWidth: 250, modelSigns: true, activeTab: 'office', tabOrder: null, orchRoot: '', orchAgent: 'claude', qa: false, alertSound: true, herdrAutostart: true, cats: true, dogs: true, petsHidden: false, instructions: '', editor: 'code', style: 'toybox', theme: 'midnight', mode: 'dark', assistant: true, assistantName: 'PiPi', pipiSpecies: 'theme', morning: '08:30', assistantDays: [1, 2, 3, 4, 5], dartBoard: false, updateMode: 'ask', usageMeter: true, usageInterval: 10, usageShow: 'remaining', contextOnDesks: true, location: 'office', seasonal: true };
  let settings = { ...DEFAULTS };
  try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* keep defaults */ }
  // The paw that hid the animals is gone; Settings > Appearance turns them on
  // and off. Animals hidden with it come back, or there is no way to get them.
  settings.petsHidden = false;
  // A species that is gone (or a typo in OFFICE_DEV_SETTINGS) is the theme's bird.
  const speciesId = (id) => window.pipiSpecies?.byId(id).id ?? DEFAULTS.pipiSpecies;
  settings.pipiSpecies = speciesId(settings.pipiSpecies);

  function save() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* ignore */ } }

  function apply() {
    const root = document.documentElement;
    window.officeThemes?.apply(settings.theme, settings.mode, settings.style);
    root.style.setProperty('--ui-scale', String(settings.scale));
    root.style.setProperty('--sidebar-width', `${settings.sidebarWidth}px`);
    root.style.setProperty('--panel-width', `${settings.panelWidth}%`);
    document.body.classList.add('layout-office');
    document.body.classList.toggle('term-full', settings.termLayout === 'full');
    window.officeSidebar?.setVisible(settings.sidebar);
    window.officeBird?.setDartBoard?.(!!settings.dartBoard);
    syncLocation();
    window.officeBird?.setSpecies?.(settings.pipiSpecies);
    window.officeTerminal?.layoutChanged?.();
    window.officeRerender?.();
    window.officeUsageView?.setShow?.(usageShow());
    syncAssistantName();
    syncForm();
    syncMain();
  }

  // Move HQ: the place in effect today, when the style draws locations.
  // Checked again each minute so a new day (a season, a surprise) shows up.
  let locationDay = null;
  const locationsOn = () => !!window.officeLocations?.applies(window.officeThemes?.styleById(settings.style).id);
  function syncLocation() {
    const L = window.officeLocations;
    if (!L) return;
    const now = new Date();
    locationDay = L.dayNumber(now);
    window.officeLocationArt?.set(locationsOn() ? L.inEffect(settings, now).id : 'office');
  }
  window.setInterval?.(() => { if (window.officeLocations?.dayNumber(new Date()) !== locationDay) apply(); }, 60000);

  // Main decides whether to start herdr, so it needs the setting from here.
  let sentAutostart = null;
  function syncMain() {
    if (settings.herdrAutostart === sentAutostart) return;
    sentAutostart = settings.herdrAutostart;
    window.office.setHerdrAutostart?.(sentAutostart !== false);
  }

  function set(patch) {
    Object.assign(settings, patch);
    if ('pipiSpecies' in patch) settings.pipiSpecies = speciesId(settings.pipiSpecies);
    save(); apply();
    if ('assistant' in patch || 'morning' in patch || 'assistantName' in patch || 'assistantDays' in patch) pushAssistant();
    if ('usageMeter' in patch || 'usageInterval' in patch) pushUsage();
  }
  // getDay() numbers, 0 is Sunday; main cleans them up again with assistantDays().
  const days = () => (Array.isArray(settings.assistantDays) ? settings.assistantDays : DEFAULTS.assistantDays);
  // The assistant's clock runs in main; it keeps its own copy of these.
  // main polls the CLIs; it only needs to know whether and how often.
  // The same choices main accepts (usage.js cleanInterval), so the select never shows blank.
  const usageInterval = () => ([5, 10, 15, 30].includes(Number(settings.usageInterval)) ? Number(settings.usageInterval) : DEFAULTS.usageInterval);
  const usageShow = () => (settings.usageShow === 'used' ? 'used' : 'remaining');
  const pushUsage = () => window.office.usage?.configure({ enabled: settings.usageMeter !== false, interval: usageInterval() });
  const pushAssistant = () => window.office.assistant?.configure({ enabled: settings.assistant, morning: settings.morning, name: settings.assistantName, days: days() });
  // Same rule as assistantName() in assistant.js: one line, 24 characters, PiPi when empty.
  const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24).trim() || DEFAULTS.assistantName;
  // Every label that says the assistant's name, plus the bird's tooltips.
  function syncAssistantName() {
    const name = cleanName(settings.assistantName);
    for (const $n of document.querySelectorAll('.assistant-name')) if ($n.textContent !== name) $n.textContent = name;
    document.getElementById('bird')?.setAttribute('title', `${name}: click to chat, hold to pet, drag to move, fling to throw, double-click for a flip`);
    document.getElementById('chat-tab')?.setAttribute('title', `Chat with ${name}`);
    window.officeAssistant?.renamed?.();
  }

  // ---- settings window ----
  const $pop = document.getElementById('settings');
  const $btn = document.getElementById('settings-btn');
  function syncForm() {
    if (!$pop) return;
    $pop.querySelector('#set-scale').value = Math.round(settings.scale * 100);
    $pop.querySelector('#set-scale-val').textContent = `${Math.round(settings.scale * 100)}%`;
    $pop.querySelector('#set-width').value = settings.panelWidth;
    $pop.querySelector('#set-width-val').textContent = `${settings.panelWidth}%`;
    $pop.querySelector('#set-width-row').classList.toggle('disabled', settings.termLayout === 'full');
    // The class only greys it out; disabled also keeps the keyboard and screen readers off it.
    $pop.querySelector('#set-width').disabled = settings.termLayout === 'full';
    for (const r of $pop.querySelectorAll('input[name=termLayout]')) r.checked = r.value === settings.termLayout;
    for (const r of $pop.querySelectorAll('input[name=sidebar]')) r.checked = r.value === (settings.sidebar ? 'on' : 'off');
    for (const r of $pop.querySelectorAll('input[name=mode]')) r.checked = r.value === settings.mode;
    for (const r of $pop.querySelectorAll('input[name=updateMode]')) r.checked = r.value === (settings.updateMode === 'auto' ? 'auto' : 'ask');
    renderThemes();
    renderSpecies();
    const $ctx = $pop.querySelector('#set-context-on-desks'); if ($ctx) $ctx.checked = settings.contextOnDesks !== false;
    const $qa = $pop.querySelector('#set-qa'); if ($qa) $qa.checked = !!settings.qa;
    const $as = $pop.querySelector('#set-assistant'); if ($as) $as.checked = settings.assistant !== false;
    const $an = $pop.querySelector('#set-assistant-name'); if ($an && document.activeElement !== $an) $an.value = settings.assistantName;
    const $mo = $pop.querySelector('#set-morning'); if ($mo && document.activeElement !== $mo) $mo.value = settings.morning;
    for (const $d of $pop.querySelectorAll('input[name=assistantDays]')) $d.checked = days().includes(Number($d.value));
    const $dart = $pop.querySelector('#set-dartboard'); if ($dart) $dart.checked = !!settings.dartBoard;
    renderLocations();
    const $ms = $pop.querySelector('#set-model-signs'); if ($ms) $ms.checked = settings.modelSigns !== false;
    const $snd = $pop.querySelector('#set-alert-sound'); if ($snd) $snd.checked = settings.alertSound !== false;
    const $cats = $pop.querySelector('#set-cats'); if ($cats) $cats.checked = !!settings.cats;
    const $dogs = $pop.querySelector('#set-dogs'); if ($dogs) $dogs.checked = !!settings.dogs;
    const $usage = $pop.querySelector('#set-usage'); if ($usage) $usage.checked = settings.usageMeter !== false;
    const $ui = $pop.querySelector('#set-usage-interval'); if ($ui) { $ui.value = String(usageInterval()); $ui.disabled = settings.usageMeter === false; }
    const $us = $pop.querySelector('#set-usage-show'); if ($us) { $us.value = usageShow(); $us.disabled = settings.usageMeter === false; }
    const $auto = $pop.querySelector('#set-herdr-autostart'); if ($auto) $auto.checked = settings.herdrAutostart !== false;
    const $ed = $pop.querySelector('#set-editor'); if ($ed && document.activeElement !== $ed) $ed.value = settings.editor || '';
    // Leave the box alone while it is being typed in; it is read on change.
    const $ins = $pop.querySelector('#set-instructions'); if ($ins && document.activeElement !== $ins) $ins.value = settings.instructions || '';
  }
  // A swatch per theme in the current mode: background, a bar, three status dots.
  function renderThemes() {
    const $grid = $pop.querySelector('#set-themes'); if (!$grid || !window.officeThemes) return;
    const { THEMES, resolveMode } = window.officeThemes;
    const m = resolveMode(settings.mode, window.matchMedia('(prefers-color-scheme: dark)').matches);
    const html = THEMES.map((t) => {
      const c = t[m];
      return `<button class="theme-card ${t.id === window.officeThemes.byId(settings.theme).id ? 'active' : ''}" data-theme="${t.id}" title="${t.name}">
        <span class="theme-pv" style="background:${c.bg}"><i style="background:${c['bg-2']}"></i><span style="background:${c.panel}"><b style="background:${c.working}"></b><b style="background:${c.blocked}"></b><b style="background:${c.done}"></b></span></span>
        <span class="theme-name">${t.name}</span>
      </button>`;
    }).join('');
    if ($grid._html !== html) { $grid._html = html; $grid.innerHTML = html; }
    renderStyles();
  }
  // A swatch per style: Modern in the current theme, the retro ones in their own colors.
  function renderStyles() {
    const $grid = $pop.querySelector('#set-styles'); if (!$grid || !window.officeThemes) return;
    const { STYLES, styleById, resolve } = window.officeThemes;
    const current = styleById(settings.style).id;
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const html = STYLES.map((s) => {
      const c = resolve(settings.theme, settings.mode, s.id, dark).colors;
      return `<button class="theme-card style-card ${s.id === current ? 'active' : ''}" data-style-id="${s.id}" title="${s.name}: ${s.note}">
        <span class="theme-pv style-pv-${s.id}" style="background:${c.bg}"><i style="background:${c['bg-2']}"></i><span style="background:${c.panel}"><b style="background:${c.working}"></b><b style="background:${c.blocked}"></b><b style="background:${c.done}"></b></span></span>
        <span class="theme-name">${s.name}<small>${s.note}</small></span>
      </button>`;
    }).join('');
    if ($grid._html !== html) { $grid._html = html; $grid.innerHTML = html; }
    // The theme and dark/light only color Modern.
    $pop.querySelector('#set-theme-row')?.classList.toggle('disabled', current !== 'modern');
  }
  // A card per location plus Surprise me; a badge on the one in effect today.
  function renderLocations() {
    const L = window.officeLocations, art = window.officeLocationArt;
    const $grid = $pop.querySelector('#set-locations'); if (!$grid || !L || !art) return;
    const on = locationsOn(), now = new Date();
    const today = on && L.inEffect(settings, now).id;
    const picked = L.pickOf(settings);
    const html = [...L.LOCATIONS, L.SURPRISE].map((l) => `<button class="theme-card style-card loc-card ${l.id === picked ? 'active' : ''}" data-location="${l.id}" title="${l.name}">
        <span class="theme-pv">${art.preview(l.id)}</span>${l.id === today && l.id !== picked ? '<span class="loc-badge">today</span>' : ''}
        <span class="theme-name">${l.name}<small>${l.note}</small></span>
      </button>`).join('');
    if ($grid._html !== html) { $grid._html = html; $grid.innerHTML = html; }
    const line = on && L.status(settings, now);
    const $today = $pop.querySelector('#set-location-today');
    if ($today) { $today.hidden = !line; $today.textContent = line || ''; }
    const $off = $pop.querySelector('#set-hq-off'); if ($off) $off.hidden = on;
    $pop.querySelector('#set-location-row')?.classList.toggle('disabled', !on);
    $pop.querySelector('#set-seasonal-row')?.classList.toggle('disabled', !on);
    const $seasonal = $pop.querySelector('#set-seasonal'); if ($seasonal) { $seasonal.checked = settings.seasonal !== false; $seasonal.disabled = !on; }
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A card per kind of bird, PiPi standing as it does in the office; Theme
  // in the accent color on screen. Built once the PiPi section shows, so a
  // launch doesn't paint 17 previews nobody looks at.
  function renderSpecies() {
    const $grid = $pop.querySelector('#set-species'); if (!$grid || !window.pipiSpecies || !window.pipiSprite) return;
    if ($pop.hidden || $grid.closest('.settings-section')?.hidden) return;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    const html = window.pipiSpecies.SPECIES.map((sp) => `<button class="theme-card species-card ${sp.id === settings.pipiSpecies ? 'active' : ''}" data-species="${esc(sp.id)}" title="${esc(sp.latin ? `${sp.name} (${sp.latin}): ${sp.note}` : sp.note)}">
        <img class="species-pv" alt="" src="${speciesPreview(sp, accent)}">
        <span class="theme-name">${esc(sp.name)}</span>
      </button>`).join('');
    if ($grid._html !== html) { $grid._html = html; $grid.innerHTML = html; }
  }
  const previews = new Map();
  function speciesPreview(sp, accent) {
    const key = sp.palette ? sp.id : `${sp.id} ${accent}`;
    if (previews.has(key)) return previews.get(key);
    const { pipiFrame, SIZE } = window.pipiSprite;
    const pal = sp.palette || window.pipiSpecies.themePalette(window.pipiSpecies.rgb(accent));
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const g = c.getContext('2d');
    pipiFrame({}, sp.look).forEach((row, y) => row.forEach((k, x) => { if (k) { g.fillStyle = pal[k]; g.fillRect(x, y, 1, 1); } }));
    previews.set(key, c.toDataURL());
    return previews.get(key);
  }
  function showSection(name) {
    for (const $t of $pop.querySelectorAll('.settings-tab')) $t.classList.toggle('active', $t.dataset.section === name);
    for (const $s of $pop.querySelectorAll('.settings-section')) $s.hidden = $s.dataset.section !== name;
    renderSpecies();
  }
  // section: appearance | hq | assistant | agents | general; anything else keeps the one showing.
  const open = (section) => { if ($pop.querySelector(`.settings-tab[data-section="${section}"]`)) showSection(section); $pop.hidden = false; renderSpecies(); };
  const close = () => { $pop.hidden = true; };
  $btn?.addEventListener('click', () => ($pop.hidden ? open() : close()));
  // A click on the dimmed backdrop closes it, a click in the window does not.
  $pop?.addEventListener('mousedown', (e) => { if (e.target === $pop) close(); });
  $pop?.querySelector('#set-close')?.addEventListener('click', close);
  $pop?.querySelector('.settings-nav')?.addEventListener('click', (e) => { const $t = e.target.closest('.settings-tab'); if ($t) showSection($t.dataset.section); });
  $pop?.querySelector('#set-styles')?.addEventListener('click', (e) => { const $t = e.target.closest('.style-card'); if ($t) set({ style: $t.dataset.styleId }); });
  $pop?.querySelector('#set-locations')?.addEventListener('click', (e) => { const $t = e.target.closest('.loc-card'); if ($t) set({ location: $t.dataset.location }); });
  $pop?.querySelector('#set-species')?.addEventListener('click', (e) => { const $t = e.target.closest('.species-card'); if ($t) set({ pipiSpecies: $t.dataset.species }); });
  $pop?.querySelector('#set-themes')?.addEventListener('click', (e) => { const $t = e.target.closest('.theme-card'); if ($t) set({ theme: $t.dataset.theme }); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$pop.hidden) close(); });
  // System mode follows the OS as it switches.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (settings.mode === 'system') apply(); });
  $pop?.addEventListener('input', (e) => {
    if (e.target.id === 'set-scale') set({ scale: Number(e.target.value) / 100 });
    if (e.target.id === 'set-width') set({ panelWidth: Number(e.target.value) });
    if (e.target.name === 'termLayout') set({ termLayout: e.target.value });
    if (e.target.name === 'sidebar') set({ sidebar: e.target.value === 'on' });
    if (e.target.name === 'mode') set({ mode: e.target.value });
    if (e.target.name === 'updateMode') { set({ updateMode: e.target.value }); window.officeUpdates?.modeChanged(); }
    if (e.target.id === 'set-assistant') set({ assistant: e.target.checked });
    if (e.target.id === 'set-dartboard') set({ dartBoard: e.target.checked });
    if (e.target.id === 'set-context-on-desks') set({ contextOnDesks: e.target.checked });
    if (e.target.id === 'set-seasonal') set({ seasonal: e.target.checked });
    if (e.target.id === 'set-model-signs') set({ modelSigns: e.target.checked });
    if (e.target.name === 'assistantDays') set({ assistantDays: [...$pop.querySelectorAll('input[name=assistantDays]:checked')].map((d) => Number(d.value)).sort((a, b) => a - b) });
    // QA review: new orchestrators get it from the wizard; running ones get the flag now.
    if (e.target.id === 'set-alert-sound') { set({ alertSound: e.target.checked }); if (e.target.checked) window.officeAlerts?.chime(); }
    // Ticking a species also brings the animals back if the paw had hidden them.
    if (e.target.id === 'set-cats') set({ cats: e.target.checked, ...(e.target.checked ? { petsHidden: false } : {}) });
    if (e.target.id === 'set-dogs') set({ dogs: e.target.checked, ...(e.target.checked ? { petsHidden: false } : {}) });
    if (e.target.id === 'set-herdr-autostart') set({ herdrAutostart: e.target.checked });
    if (e.target.id === 'set-usage') set({ usageMeter: e.target.checked });
    if (e.target.id === 'set-usage-interval') set({ usageInterval: Number(e.target.value) });
    if (e.target.id === 'set-usage-show') set({ usageShow: e.target.value === 'used' ? 'used' : 'remaining' });
    if (e.target.id === 'set-qa') { set({ qa: e.target.checked }); window.office.orchestrator?.setQa?.(e.target.checked); }
  });
  $pop?.querySelector('#set-morning')?.addEventListener('change', (e) => { if (/^\d\d:\d\d$/.test(e.target.value)) set({ morning: e.target.value }); });
  $pop?.querySelector('#set-assistant-name')?.addEventListener('change', (e) => { set({ assistantName: cleanName(e.target.value) }); e.target.value = settings.assistantName; });
  $pop?.querySelector('#set-editor')?.addEventListener('change', (e) => set({ editor: e.target.value.trim() }));
  // Boss instructions: saved when the box loses focus, then pushed to every boss brief.
  $pop?.querySelector('#set-instructions')?.addEventListener('change', (e) => {
    set({ instructions: e.target.value.trim() });
    window.office.orchestrator?.setInstructions?.(settings.instructions);
  });
  document.getElementById('sidebar-btn')?.addEventListener('click', () => set({ sidebar: !settings.sidebar }));
  $pop?.querySelector('#set-reset')?.addEventListener('click', () => set({ ...DEFAULTS }));
  $pop?.querySelector('#set-welcome')?.addEventListener('click', () => { close(); window.officeWelcome?.open(); });

  window.office.devSettings?.().then((patch) => { if (patch) set(patch); });
  window.officeSettings = { get: () => ({ ...settings }), assistantName: () => cleanName(settings.assistantName), defaults: { ...DEFAULTS }, set, apply, openPopover: open };
  apply();
  pushAssistant();
  pushUsage();
})();
