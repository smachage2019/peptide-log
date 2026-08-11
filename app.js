(() => {
  'use strict';

  const APP_VERSION = '1.0.4';
  const STORAGE_KEY = 'peptide-log-v1';
  const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DEFAULT_SITES = [
    { id: 'abd-l', name: 'Abdomen L', group: 'Abdomen' },
    { id: 'abd-r', name: 'Abdomen R', group: 'Abdomen' },
    { id: 'thigh-l', name: 'Thigh L', group: 'Thigh' },
    { id: 'thigh-r', name: 'Thigh R', group: 'Thigh' },
    { id: 'arm-l', name: 'Arm L', group: 'Arm' },
    { id: 'arm-r', name: 'Arm R', group: 'Arm' },
    { id: 'glute-l', name: 'Glute L', group: 'Glute' },
    { id: 'glute-r', name: 'Glute R', group: 'Glute' },
  ];

  /** @type {{peptides:any[],vials:any[],logs:any[],sites:any[],settings:any}} */
  let state = loadState();
  let currentView = 'today';
  let toastTimer = null;
  let historyFilter = 'all';
  let deferredInstall = null;

  const els = {
    main: document.getElementById('main'),
    title: document.getElementById('view-title'),
    dateLabel: document.getElementById('date-label'),
    adherenceBar: document.getElementById('adherence-bar'),
    adherenceFill: document.getElementById('adherence-fill'),
    adherenceText: document.getElementById('adherence-text'),
    sheet: document.getElementById('sheet'),
    sheetTitle: document.getElementById('sheet-title'),
    sheetBody: document.getElementById('sheet-body'),
    toast: document.getElementById('toast'),
    quickAdd: document.getElementById('btn-quick-add'),
  };

  // ─── Storage ───────────────────────────────────────────────
  function defaultState() {
    return {
      peptides: [],
      vials: [],
      logs: [],
      sites: DEFAULT_SITES.map((s) => ({ ...s })),
      settings: {
        siteRotation: true,
        unitsDefault: 'mcg',
      },
      version: 1,
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const state = {
        ...defaultState(),
        ...parsed,
        peptides: parsed.peptides || [],
        vials: parsed.vials || [],
        logs: parsed.logs || [],
        sites: parsed.sites?.length ? parsed.sites : DEFAULT_SITES.map((s) => ({ ...s })),
        settings: { ...defaultState().settings, ...(parsed.settings || {}) },
      };
      return repairState(state);
    } catch {
      return defaultState();
    }
  }

  /** Fix peptides/vials saved without a real id (spread overwrote uid with undefined). */
  function repairState(s) {
    let changed = false;
    const idMap = new Map();

    s.peptides = (s.peptides || []).map((p) => {
      if (p && p.id && p.id !== 'undefined') return p;
      const oldId = p?.id;
      const newId = uid('pep');
      if (oldId != null) idMap.set(String(oldId), newId);
      // Also map the string "undefined" from broken HTML attrs / storage
      idMap.set('undefined', newId);
      changed = true;
      return { ...p, id: newId, active: p?.active !== false, archived: !!p?.archived };
    });

    // If multiple peptides lacked ids, each got its own new id — remap vials/logs only when unique
    if (s.peptides.length === 1 && idMap.size) {
      const only = s.peptides[0].id;
      s.vials = (s.vials || []).map((v) => {
        if (v.peptideId && v.peptideId !== 'undefined' && s.peptides.some((p) => p.id === v.peptideId)) return v;
        changed = true;
        return { ...v, id: v.id && v.id !== 'undefined' ? v.id : uid('vial'), peptideId: only };
      });
      s.logs = (s.logs || []).map((l) => {
        if (l.peptideId && l.peptideId !== 'undefined' && s.peptides.some((p) => p.id === l.peptideId)) return l;
        changed = true;
        return { ...l, id: l.id && l.id !== 'undefined' ? l.id : uid('log'), peptideId: only };
      });
    } else {
      s.vials = (s.vials || []).map((v) => {
        let next = v;
        if (!v.id || v.id === 'undefined') {
          next = { ...next, id: uid('vial') };
          changed = true;
        }
        if (v.peptideId === 'undefined' || v.peptideId == null) {
          // leave unlinked rather than guessing when multiple peptides exist
          changed = true;
        }
        return next;
      });
      s.logs = (s.logs || []).map((l) => {
        if (!l.id || l.id === 'undefined') {
          changed = true;
          return { ...l, id: uid('log') };
        }
        return l;
      });
    }

    if (changed) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
      } catch { /* ignore quota */ }
    }
    return s;
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // ─── Date helpers ──────────────────────────────────────────
  function todayISO() {
    return toLocalISO(new Date());
  }

  function toLocalISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseISO(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDateLabel(iso) {
    const d = parseISO(iso);
    const now = new Date();
    const today = toLocalISO(now);
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    if (iso === today) return 'Today';
    if (iso === toLocalISO(yest)) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function formatTime(isoOrDate) {
    const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function daysBetween(a, b) {
    const ms = parseISO(b) - parseISO(a);
    return Math.round(ms / 86400000);
  }

  function addDaysISO(iso, n) {
    const d = parseISO(iso);
    d.setDate(d.getDate() + n);
    return toLocalISO(d);
  }

  // ─── Domain ────────────────────────────────────────────────
  function activePeptides() {
    return state.peptides.filter((p) => p.active !== false && !p.archived);
  }

  function peptideById(id) {
    if (id == null || id === '' || id === 'undefined') return null;
    return state.peptides.find((p) => p.id === id) || null;
  }

  /** Guarantee every peptide has a stable unique id (fixes early save bug). */
  function ensurePeptideIds() {
    let changed = false;
    const seen = new Set();
    state.peptides.forEach((p) => {
      if (!p.id || p.id === 'undefined' || seen.has(p.id)) {
        p.id = uid('pep');
        changed = true;
      }
      seen.add(p.id);
    });
    if (changed) saveState();
    return changed;
  }

  function vialsForPeptide(peptideId) {
    return state.vials
      .filter((v) => v.peptideId === peptideId && v.status !== 'empty')
      .sort((a, b) => (a.reconstitutedAt || a.createdAt).localeCompare(b.reconstitutedAt || b.createdAt));
  }

  function activeVial(peptideId) {
    const open = vialsForPeptide(peptideId).filter((v) => v.status === 'open' || !v.status);
    return open[0] || vialsForPeptide(peptideId)[0] || null;
  }

  function isScheduledOn(peptide, isoDate) {
    if (!peptide.schedule) return true;
    const type = peptide.schedule.type || 'daily';
    if (type === 'daily') return true;
    if (type === 'as_needed') return false;
    if (type === 'days') {
      const d = parseISO(isoDate).getDay();
      return (peptide.schedule.days || []).includes(d);
    }
    if (type === 'every_n') {
      const start = peptide.schedule.startDate || peptide.createdAt?.slice(0, 10) || isoDate;
      const n = Math.max(1, Number(peptide.schedule.everyN) || 1);
      const diff = daysBetween(start, isoDate);
      return diff >= 0 && diff % n === 0;
    }
    return true;
  }

  function scheduledForDate(isoDate) {
    return activePeptides()
      .filter((p) => isScheduledOn(p, isoDate))
      .sort((a, b) => (a.timeOfDay || '99:99').localeCompare(b.timeOfDay || '99:99') || a.name.localeCompare(b.name));
  }

  function logsForDate(isoDate) {
    return state.logs.filter((l) => l.date === isoDate);
  }

  function logForPeptideDate(peptideId, isoDate) {
    return state.logs.find((l) => l.peptideId === peptideId && l.date === isoDate && l.status !== 'deleted');
  }

  function lastSiteFor(peptideId) {
    const logs = state.logs
      .filter((l) => l.peptideId === peptideId && l.siteId && l.status === 'taken')
      .sort((a, b) => (b.takenAt || b.createdAt).localeCompare(a.takenAt || a.createdAt));
    return logs[0]?.siteId || null;
  }

  function lastUsedSites() {
    const map = new Map();
    const taken = state.logs
      .filter((l) => l.siteId && l.status === 'taken')
      .sort((a, b) => (b.takenAt || b.createdAt).localeCompare(a.takenAt || a.createdAt));
    for (const log of taken) {
      if (!map.has(log.siteId)) map.set(log.siteId, log.takenAt || log.createdAt);
    }
    return map;
  }

  function suggestSite(peptideId) {
    if (!state.settings.siteRotation) return lastSiteFor(peptideId);
    const last = lastSiteFor(peptideId);
    const sites = state.sites;
    if (!sites.length) return null;
    if (!last) return sites[0].id;
    const idx = sites.findIndex((s) => s.id === last);
    return sites[(idx + 1) % sites.length].id;
  }

  function siteName(id) {
    return state.sites.find((s) => s.id === id)?.name || id || '—';
  }

  function vialAgeDays(vial) {
    if (!vial?.reconstitutedAt) return null;
    return daysBetween(vial.reconstitutedAt, todayISO());
  }

  function vialExpiryISO(vial) {
    if (vial?.budDate) return vial.budDate;
    if (vial?.reconstitutedAt && vial?.budDays) {
      return addDaysISO(vial.reconstitutedAt, Number(vial.budDays));
    }
    return null;
  }

  function vialStatusInfo(vial) {
    if (!vial) return null;
    const expiry = vialExpiryISO(vial);
    if (!expiry) {
      const age = vialAgeDays(vial);
      if (age == null) return null;
      return { level: 'ok', text: `Day ${age + 1} since recon` };
    }
    const left = daysBetween(todayISO(), expiry);
    if (left < 0) return { level: 'bad', text: `Expired ${Math.abs(left)}d ago` };
    if (left <= 2) return { level: 'warn', text: `BUD in ${left}d` };
    return { level: 'ok', text: `${left}d until BUD` };
  }

  function doseLabel(peptide, overrideDose) {
    const dose = overrideDose ?? peptide.dose;
    const unit = peptide.unit || 'mcg';
    if (dose == null || dose === '') return unit;
    return `${dose} ${unit}`;
  }

  // ─── Mutations ─────────────────────────────────────────────
  function upsertLog(entry) {
    const existingIdx = state.logs.findIndex(
      (l) => l.peptideId === entry.peptideId && l.date === entry.date && l.status !== 'deleted'
    );
    if (existingIdx >= 0) {
      state.logs[existingIdx] = { ...state.logs[existingIdx], ...entry, updatedAt: new Date().toISOString() };
    } else {
      state.logs.unshift({
        id: uid('log'),
        createdAt: new Date().toISOString(),
        ...entry,
      });
    }
    // keep last ~2 years of logs roughly
    if (state.logs.length > 5000) state.logs = state.logs.slice(0, 5000);
    saveState();
  }

  function deleteLog(id) {
    state.logs = state.logs.filter((l) => l.id !== id);
    saveState();
  }

  function savePeptide(data) {
    const { id, ...rest } = data || {};
    if (id) {
      const i = state.peptides.findIndex((p) => p.id === id);
      if (i >= 0) {
        state.peptides[i] = { ...state.peptides[i], ...rest, id, updatedAt: new Date().toISOString() };
      }
    } else {
      // Do not spread `id: undefined` after uid() — that wiped the generated id.
      state.peptides.push({
        ...rest,
        id: uid('pep'),
        createdAt: new Date().toISOString(),
        active: rest.active !== false,
        archived: !!rest.archived,
      });
    }
    saveState();
  }

  function archivePeptide(id) {
    const p = peptideById(id);
    if (!p) return;
    p.archived = true;
    p.active = false;
    p.updatedAt = new Date().toISOString();
    saveState();
  }

  function restorePeptide(id) {
    const p = peptideById(id);
    if (!p) return;
    p.archived = false;
    p.active = true;
    p.updatedAt = new Date().toISOString();
    saveState();
  }

  function deletePeptide(id) {
    state.peptides = state.peptides.filter((p) => p.id !== id);
    state.vials = state.vials.filter((v) => v.peptideId !== id);
    saveState();
  }

  function saveVial(data) {
    const { id, ...rest } = data || {};
    if (id) {
      const i = state.vials.findIndex((v) => v.id === id);
      if (i >= 0) state.vials[i] = { ...state.vials[i], ...rest, id, updatedAt: new Date().toISOString() };
    } else {
      // mark other open vials for same peptide as finished if starting a new open one
      if (rest.status === 'open' || rest.status == null) {
        state.vials.forEach((v) => {
          if (v.peptideId === rest.peptideId && v.status === 'open') v.status = 'finished';
        });
      }
      state.vials.push({
        ...rest,
        id: uid('vial'),
        createdAt: new Date().toISOString(),
        status: rest.status || 'open',
      });
    }
    saveState();
  }

  // ─── UI helpers ────────────────────────────────────────────
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
  }

  function openSheet(title, bodyHtml) {
    els.sheetTitle.textContent = title;
    els.sheetBody.innerHTML = bodyHtml;
    els.sheet.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    els.sheet.hidden = true;
    els.sheetBody.innerHTML = '';
    document.body.style.overflow = '';
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setView(view) {
    currentView = view;
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.view === view);
    });
    render();
  }

  // ─── Views ─────────────────────────────────────────────────
  function render() {
    const today = todayISO();
    els.dateLabel.textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });

    if (currentView === 'today') {
      els.title.textContent = 'Today';
      renderToday(today);
    } else if (currentView === 'stack') {
      els.title.textContent = 'Stack';
      els.adherenceBar.hidden = true;
      renderStack();
    } else if (currentView === 'history') {
      els.title.textContent = 'History';
      els.adherenceBar.hidden = true;
      renderHistory();
    } else {
      els.title.textContent = 'More';
      els.adherenceBar.hidden = true;
      renderSettings();
    }
  }

  function renderToday(today) {
    const scheduled = scheduledForDate(today);
    const asNeeded = activePeptides().filter((p) => p.schedule?.type === 'as_needed');
    const takenCount = scheduled.filter((p) => logForPeptideDate(p.id, today)?.status === 'taken').length;
    const total = scheduled.length;

    if (total > 0) {
      els.adherenceBar.hidden = false;
      const pct = Math.round((takenCount / total) * 100);
      els.adherenceFill.style.width = `${pct}%`;
      els.adherenceText.textContent = `${takenCount}/${total}`;
    } else {
      els.adherenceBar.hidden = true;
    }

    if (!activePeptides().length) {
      els.main.innerHTML = `
        <div class="empty">
          <h3>No peptides yet</h3>
          <p>Add your stack once — then log daily doses with one tap.</p>
          <button type="button" class="btn" id="empty-add">Add peptide</button>
        </div>`;
      els.main.querySelector('#empty-add').onclick = () => openPeptideForm();
      return;
    }

    let html = '';

    if (scheduled.length) {
      html += `
        <div class="section-head"><h2>Scheduled</h2>
          <button type="button" class="btn sm secondary" id="log-all-remaining">Log remaining</button>
        </div>`;
      html += scheduled.map((p) => peptideCard(p, today)).join('');
    } else {
      html += `<div class="empty"><h3>Nothing scheduled today</h3><p>Your active peptides aren't due today, or they're as-needed only.</p></div>`;
    }

    if (asNeeded.length) {
      html += `<div class="section-head"><h2>As needed</h2></div>`;
      html += asNeeded.map((p) => peptideCard(p, today, true)).join('');
    }

    // Unscheduled actives that are daily-ish but user might want
    const other = activePeptides().filter(
      (p) => !scheduled.includes(p) && p.schedule?.type !== 'as_needed'
    );
    if (other.length) {
      html += `<div class="section-head"><h2>Not due today</h2></div>`;
      html += other.map((p) => peptideCard(p, today, true)).join('');
    }

    els.main.innerHTML = html;

    els.main.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', onCardAction);
    });

    const logAll = els.main.querySelector('#log-all-remaining');
    if (logAll) {
      logAll.onclick = () => {
        const pending = scheduled.filter((p) => {
          const log = logForPeptideDate(p.id, today);
          return !log || log.status === 'skipped';
        });
        if (!pending.length) {
          toast('All scheduled doses already logged');
          return;
        }
        pending.forEach((p) => {
          upsertLog({
            peptideId: p.id,
            peptideName: p.name,
            date: today,
            status: 'taken',
            dose: p.dose,
            unit: p.unit,
            siteId: suggestSite(p.id),
            vialId: activeVial(p.id)?.id || null,
            takenAt: new Date().toISOString(),
            notes: '',
          });
        });
        toast(`Logged ${pending.length} dose${pending.length > 1 ? 's' : ''}`);
        render();
      };
    }
  }

  function peptideCard(p, today, optional = false) {
    const log = logForPeptideDate(p.id, today);
    const vial = activeVial(p.id);
    const vinfo = vialStatusInfo(vial);
    const status = log?.status;
    const cls = status === 'taken' ? 'done' : status === 'skipped' ? 'skipped' : '';
    const time = p.timeOfDay ? formatTime(`1970-01-01T${p.timeOfDay}:00`) : null;

    let chips = `<span class="chip teal">${escapeHtml(doseLabel(p, log?.dose))}</span>`;
    if (time) chips += `<span class="chip">${escapeHtml(time)}</span>`;
    if (status === 'taken' && log?.siteId) chips += `<span class="chip green">${escapeHtml(siteName(log.siteId))}</span>`;
    if (status === 'skipped') chips += `<span class="chip amber">Skipped</span>`;
    if (vinfo?.level === 'warn') chips += `<span class="chip amber">${escapeHtml(vinfo.text)}</span>`;
    if (vinfo?.level === 'bad') chips += `<span class="chip rose">${escapeHtml(vinfo.text)}</span>`;
    if (vial?.lot) chips += `<span class="chip">Lot ${escapeHtml(vial.lot)}</span>`;

    let actions = '';
    if (status === 'taken') {
      actions = `
        <button type="button" class="btn secondary" data-action="edit-log" data-id="${p.id}">Edit</button>
        <button type="button" class="btn ghost" data-action="undo" data-id="${p.id}">Undo</button>`;
    } else if (status === 'skipped') {
      actions = `
        <button type="button" class="btn" data-action="take" data-id="${p.id}">Take now</button>
        <button type="button" class="btn ghost" data-action="undo" data-id="${p.id}">Undo</button>`;
    } else {
      actions = `
        <button type="button" class="btn" data-action="take" data-id="${p.id}">${optional ? 'Log dose' : 'Take'}</button>
        <button type="button" class="btn secondary" data-action="skip" data-id="${p.id}">Skip</button>`;
    }

    return `
      <article class="card ${cls}">
        <div class="list-item">
          <span class="status-dot ${status || 'pending'}"></span>
          <div class="body">
            <h3 class="card-title">${escapeHtml(p.name)}</h3>
            <p class="meta">${escapeHtml(p.notes || scheduleSummary(p))}</p>
            <div class="chip-row">${chips}</div>
            ${vinfo?.level === 'bad' ? `<div class="vial-warn">Vial past BUD — confirm before injecting.</div>` : ''}
            <div class="actions">${actions}</div>
          </div>
        </div>
      </article>`;
  }

  function scheduleSummary(p) {
    const s = p.schedule || { type: 'daily' };
    if (s.type === 'daily') return 'Every day';
    if (s.type === 'as_needed') return 'As needed';
    if (s.type === 'every_n') return `Every ${s.everyN || 2} days`;
    if (s.type === 'days') {
      const days = (s.days || []).slice().sort();
      return days.map((d) => DAY_LABELS[d]).join(', ') || 'Custom days';
    }
    return 'Scheduled';
  }

  function onCardAction(e) {
    const btn = e.currentTarget;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const p = peptideById(id);
    if (!p) return;
    const today = todayISO();

    if (action === 'take' || action === 'edit-log') {
      openLogSheet(p, today, action === 'edit-log');
    } else if (action === 'skip') {
      upsertLog({
        peptideId: p.id,
        peptideName: p.name,
        date: today,
        status: 'skipped',
        dose: p.dose,
        unit: p.unit,
        takenAt: new Date().toISOString(),
        notes: '',
      });
      toast(`Skipped ${p.name}`);
      render();
    } else if (action === 'undo') {
      const log = logForPeptideDate(p.id, today);
      if (log) deleteLog(log.id);
      toast('Undone');
      render();
    }
  }

  function openLogSheet(peptide, date, editing = false) {
    const existing = logForPeptideDate(peptide.id, date);
    const siteId = existing?.siteId || suggestSite(peptide.id);
    const vial = activeVial(peptide.id);
    const used = lastUsedSites();
    const dose = existing?.dose ?? peptide.dose ?? '';
    const notes = existing?.notes || '';
    const sideEffects = existing?.sideEffects || '';

    const sitesHtml = state.sites
      .map((s) => {
        const last = used.get(s.id);
        const recent = last && Date.now() - new Date(last).getTime() < 36 * 3600 * 1000;
        return `
          <button type="button" class="site-btn ${s.id === siteId ? 'selected' : ''} ${recent ? 'recent' : ''}" data-site="${s.id}">
            <span class="name">${escapeHtml(s.name)}</span>
            <span class="hint">${recent ? 'Used recently' : s.group || ''}</span>
          </button>`;
      })
      .join('');

    const vials = vialsForPeptide(peptide.id);
    const vialOptions = vials.length
      ? vials
          .map(
            (v) =>
              `<option value="${v.id}" ${vial?.id === v.id ? 'selected' : ''}>${escapeHtml(
                [v.lot ? `Lot ${v.lot}` : 'Vial', v.reconstitutedAt ? `recon ${v.reconstitutedAt}` : '', v.status || 'open']
                  .filter(Boolean)
                  .join(' · ')
              )}</option>`
          )
          .join('')
      : '<option value="">No vial on file</option>';

    openSheet(editing ? `Edit ${peptide.name}` : `Log ${peptide.name}`, `
      <form id="log-form">
        <div class="field-row">
          <div class="field">
            <label>Dose</label>
            <input name="dose" type="number" step="any" inputmode="decimal" value="${escapeHtml(dose)}" required />
          </div>
          <div class="field">
            <label>Unit</label>
            <select name="unit">
              ${['mcg', 'mg', 'IU', 'ml', 'units'].map((u) =>
                `<option value="${u}" ${(existing?.unit || peptide.unit || 'mcg') === u ? 'selected' : ''}>${u}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label>Injection site</label>
          <div class="site-grid" id="site-grid">${sitesHtml}</div>
          <input type="hidden" name="siteId" value="${escapeHtml(siteId || '')}" />
        </div>
        <div class="field">
          <label>Vial</label>
          <select name="vialId">${vialOptions}</select>
        </div>
        <div class="field">
          <label>Side effects / how you feel</label>
          <input name="sideEffects" placeholder="Optional" value="${escapeHtml(sideEffects)}" />
        </div>
        <div class="field">
          <label>Notes</label>
          <textarea name="notes" placeholder="Optional">${escapeHtml(notes)}</textarea>
        </div>
        <div class="actions">
          <button type="submit" class="btn">${editing ? 'Save' : 'Mark taken'}</button>
          <button type="button" class="btn ghost" data-close-sheet>Cancel</button>
        </div>
      </form>
    `);

    const form = els.sheetBody.querySelector('#log-form');
    const siteInput = form.querySelector('[name="siteId"]');
    els.sheetBody.querySelectorAll('[data-site]').forEach((btn) => {
      btn.onclick = () => {
        els.sheetBody.querySelectorAll('[data-site]').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        siteInput.value = btn.dataset.site;
      };
    });

    form.onsubmit = (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      upsertLog({
        peptideId: peptide.id,
        peptideName: peptide.name,
        date,
        status: 'taken',
        dose: fd.get('dose') === '' ? null : Number(fd.get('dose')),
        unit: fd.get('unit'),
        siteId: fd.get('siteId') || null,
        vialId: fd.get('vialId') || null,
        sideEffects: String(fd.get('sideEffects') || '').trim(),
        notes: String(fd.get('notes') || '').trim(),
        takenAt: existing?.takenAt || new Date().toISOString(),
      });
      closeSheet();
      toast(`${peptide.name} logged`);
      render();
    };
  }

  function openQuickLog() {
    const actives = activePeptides();
    if (!actives.length) {
      openPeptideForm();
      return;
    }
    openSheet('Log a dose', `
      <div class="field">
        <label>Peptide</label>
        <select id="quick-pep">
          ${actives.map((p) => `<option value="${p.id}">${escapeHtml(p.name)} · ${escapeHtml(doseLabel(p))}</option>`).join('')}
        </select>
      </div>
      <button type="button" class="btn block" id="quick-go">Continue</button>
    `);
    els.sheetBody.querySelector('#quick-go').onclick = () => {
      const id = els.sheetBody.querySelector('#quick-pep').value;
      const p = peptideById(id);
      closeSheet();
      if (p) openLogSheet(p, todayISO());
    };
  }

  // ─── Stack view ────────────────────────────────────────────
  function renderStack() {
    ensurePeptideIds();
    const active = activePeptides().sort((a, b) => a.name.localeCompare(b.name));
    const archived = state.peptides.filter((p) => p.archived);

    let html = `
      <div class="section-head">
        <h2>Active (${active.length})</h2>
        <button type="button" class="btn sm" id="add-peptide">+ Add</button>
      </div>`;

    if (!active.length) {
      html += `<div class="empty"><h3>Stack is empty</h3><p>Add peptides as your protocol changes — archive old ones to keep history clean.</p></div>`;
    } else {
      html += active.map((p, i) => stackCard(p, i)).join('');
    }

    if (archived.length) {
      html += `<div class="section-head"><h2>Archived (${archived.length})</h2></div>`;
      html += archived
        .map(
          (p, i) => `
        <article class="card">
          <h3 class="card-title">${escapeHtml(p.name)}</h3>
          <p class="meta">${escapeHtml(doseLabel(p))} · ${escapeHtml(scheduleSummary(p))}</p>
          <div class="stack-item-actions">
            <button type="button" class="btn sm secondary" data-action="restore" data-arch-index="${i}">Restore</button>
            <button type="button" class="btn sm danger" data-action="delete" data-arch-index="${i}">Delete</button>
          </div>
        </article>`
        )
        .join('');
    }

    els.main.innerHTML = html;
    els.main.querySelector('#add-peptide')?.addEventListener('click', () => openPeptideForm(null));

    // Bind with the live peptide objects (index), not only id strings — reliable on iOS.
    els.main.querySelectorAll('[data-action="edit"]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = Number(b.getAttribute('data-index'));
        const pep = active[idx];
        if (!pep) {
          toast('Could not open that peptide');
          return;
        }
        openPeptideForm(pep);
      });
    });
    els.main.querySelectorAll('[data-action="vials"]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = Number(b.getAttribute('data-index'));
        const pep = active[idx];
        if (!pep) return;
        openVialManager(pep.id);
      });
    });
    els.main.querySelectorAll('[data-action="archive"]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = Number(b.getAttribute('data-index'));
        const pep = active[idx];
        if (!pep) return;
        archivePeptide(pep.id);
        toast('Archived');
        render();
      });
    });
    els.main.querySelectorAll('[data-action="restore"]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        const idx = Number(b.getAttribute('data-arch-index'));
        const pep = archived[idx];
        if (!pep) return;
        restorePeptide(pep.id);
        toast('Restored to stack');
        render();
      });
    });
    els.main.querySelectorAll('[data-action="delete"]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        const idx = Number(b.getAttribute('data-arch-index'));
        const pep = archived[idx];
        if (!pep) return;
        if (confirm('Permanently delete this peptide and its vials? Dose history is kept.')) {
          deletePeptide(pep.id);
          toast('Deleted');
          render();
        }
      });
    });
  }

  function stackCard(p, index) {
    const vial = activeVial(p.id);
    const vinfo = vialStatusInfo(vial);
    const vials = vialsForPeptide(p.id);
    return `
      <article class="card" data-pep-index="${index}">
        <div class="row spread">
          <div>
            <h3 class="card-title">${escapeHtml(p.name)}</h3>
            <p class="meta">${escapeHtml(doseLabel(p))} · ${escapeHtml(scheduleSummary(p))}${
              p.timeOfDay ? ` · ${escapeHtml(formatTime(`1970-01-01T${p.timeOfDay}:00`))}` : ''
            }</p>
          </div>
        </div>
        <div class="chip-row">
          ${p.route ? `<span class="chip">${escapeHtml(p.route)}</span>` : ''}
          ${
            vial
              ? `<button type="button" class="chip teal chip-btn" data-action="vials" data-index="${index}">Vial open · tap to manage</button>`
              : `<button type="button" class="chip amber chip-btn" data-action="vials" data-index="${index}">No open vial · tap to add</button>`
          }
          ${vinfo ? `<span class="chip ${vinfo.level === 'bad' ? 'rose' : vinfo.level === 'warn' ? 'amber' : ''}">${escapeHtml(vinfo.text)}</span>` : ''}
          ${vials.length ? `<span class="chip">${vials.length} vial(s)</span>` : ''}
        </div>
        ${p.protocolNotes ? `<p class="meta" style="margin-top:8px">${escapeHtml(p.protocolNotes)}</p>` : ''}
        <div class="stack-item-actions">
          <button type="button" class="btn sm secondary" data-action="edit" data-index="${index}">Edit</button>
          <button type="button" class="btn sm ${vial ? 'secondary' : ''}" data-action="vials" data-index="${index}">${vial ? 'Vials' : '+ Add vial'}</button>
          <button type="button" class="btn sm ghost" data-action="archive" data-index="${index}">Archive</button>
        </div>
      </article>`;
  }

  function openPeptideForm(existing = null) {
    // Ensure the object we edit always has a real id before showing the form.
    if (existing) {
      if (!existing.id || existing.id === 'undefined') {
        existing.id = uid('pep');
        saveState();
      }
    }

    const editingId = existing ? existing.id : null;
    const p = existing
      ? { ...existing, schedule: { ...(existing.schedule || { type: 'daily' }) } }
      : {
          name: '',
          dose: '',
          unit: state.settings.unitsDefault || 'mcg',
          timeOfDay: '',
          route: 'SubQ',
          notes: '',
          protocolNotes: '',
          schedule: { type: 'daily', days: [], everyN: 2, startDate: todayISO() },
        };
    const sch = p.schedule || { type: 'daily' };
    const days = new Set(sch.days || []);
    const title = editingId ? `Edit ${p.name || 'peptide'}` : 'Add peptide';

    openSheet(title, `
      <form id="pep-form">
        <div class="field">
          <label>Name</label>
          <input name="name" required placeholder="e.g. BPC-157" value="${escapeHtml(p.name)}" />
        </div>
        <div class="field-row">
          <div class="field">
            <label>Default dose</label>
            <input name="dose" type="number" step="any" inputmode="decimal" value="${escapeHtml(p.dose ?? '')}" />
          </div>
          <div class="field">
            <label>Unit</label>
            <select name="unit">
              ${['mcg', 'mg', 'IU', 'ml', 'units'].map((u) =>
                `<option value="${u}" ${(p.unit || 'mcg') === u ? 'selected' : ''}>${u}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>Usual time</label>
            <input name="timeOfDay" type="time" value="${escapeHtml(p.timeOfDay || '')}" />
          </div>
          <div class="field">
            <label>Route</label>
            <select name="route">
              ${['SubQ', 'IM', 'Nasal', 'Oral', 'Other'].map((r) =>
                `<option value="${r}" ${(p.route || 'SubQ') === r ? 'selected' : ''}>${r}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label>Schedule</label>
          <select name="scheduleType" id="sch-type">
            <option value="daily" ${sch.type === 'daily' ? 'selected' : ''}>Every day</option>
            <option value="days" ${sch.type === 'days' ? 'selected' : ''}>Specific days</option>
            <option value="every_n" ${sch.type === 'every_n' ? 'selected' : ''}>Every N days</option>
            <option value="as_needed" ${sch.type === 'as_needed' ? 'selected' : ''}>As needed</option>
          </select>
        </div>
        <div class="field" id="sch-days" ${sch.type === 'days' ? '' : 'hidden'}>
          <label>Days</label>
          <div class="day-pills">
            ${DAY_LABELS.map((label, i) =>
              `<button type="button" class="day-pill ${days.has(i) ? 'on' : ''}" data-day="${i}">${label}</button>`
            ).join('')}
          </div>
        </div>
        <div class="field-row" id="sch-n" ${sch.type === 'every_n' ? '' : 'hidden'}>
          <div class="field">
            <label>Every N days</label>
            <input name="everyN" type="number" min="1" value="${escapeHtml(sch.everyN || 2)}" />
          </div>
          <div class="field">
            <label>Start date</label>
            <input name="startDate" type="date" value="${escapeHtml(sch.startDate || todayISO())}" />
          </div>
        </div>
        <div class="field">
          <label>Short label / reminder note</label>
          <input name="notes" placeholder="Shows on Today card" value="${escapeHtml(p.notes || '')}" />
        </div>
        <div class="field">
          <label>Protocol notes</label>
          <textarea name="protocolNotes" placeholder="Cycle length, goals, provider notes…">${escapeHtml(p.protocolNotes || '')}</textarea>
        </div>
        <div class="actions">
          <button type="submit" class="btn">${editingId ? 'Save' : 'Add to stack'}</button>
          <button type="button" class="btn ghost" data-close-sheet>Cancel</button>
        </div>
      </form>
    `);

    const form = els.sheetBody.querySelector('#pep-form');
    // iOS Safari sometimes ignores HTML value attributes on dynamic forms — set via DOM.
    form.elements.name.value = p.name || '';
    if (form.elements.dose) form.elements.dose.value = p.dose == null || p.dose === '' ? '' : String(p.dose);
    if (form.elements.unit) form.elements.unit.value = p.unit || 'mcg';
    if (form.elements.timeOfDay) form.elements.timeOfDay.value = p.timeOfDay || '';
    if (form.elements.route) form.elements.route.value = p.route || 'SubQ';
    if (form.elements.notes) form.elements.notes.value = p.notes || '';
    if (form.elements.protocolNotes) form.elements.protocolNotes.value = p.protocolNotes || '';
    if (form.elements.scheduleType) form.elements.scheduleType.value = sch.type || 'daily';
    if (form.elements.everyN) form.elements.everyN.value = String(sch.everyN || 2);
    if (form.elements.startDate) form.elements.startDate.value = sch.startDate || todayISO();

    const typeSel = form.querySelector('#sch-type');
    const daysBox = form.querySelector('#sch-days');
    const nBox = form.querySelector('#sch-n');
    const selectedDays = new Set(days);
    daysBox.hidden = typeSel.value !== 'days';
    nBox.hidden = typeSel.value !== 'every_n';

    typeSel.onchange = () => {
      daysBox.hidden = typeSel.value !== 'days';
      nBox.hidden = typeSel.value !== 'every_n';
    };

    form.querySelectorAll('[data-day]').forEach((btn) => {
      btn.onclick = () => {
        const d = Number(btn.dataset.day);
        if (selectedDays.has(d)) selectedDays.delete(d);
        else selectedDays.add(d);
        btn.classList.toggle('on', selectedDays.has(d));
      };
    });

    form.onsubmit = (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const scheduleType = fd.get('scheduleType');
      savePeptide({
        id: editingId || undefined,
        name: String(fd.get('name')).trim(),
        dose: fd.get('dose') === '' ? null : Number(fd.get('dose')),
        unit: fd.get('unit'),
        timeOfDay: fd.get('timeOfDay') || '',
        route: fd.get('route'),
        notes: String(fd.get('notes') || '').trim(),
        protocolNotes: String(fd.get('protocolNotes') || '').trim(),
        schedule: {
          type: scheduleType,
          days: [...selectedDays],
          everyN: Number(fd.get('everyN') || 2),
          startDate: fd.get('startDate') || todayISO(),
        },
        active: true,
        archived: false,
      });
      closeSheet();
      toast(editingId ? 'Peptide updated' : 'Added to stack');
      // After first add, jump straight into vial setup if none exist yet.
      if (!editingId) {
        const created = state.peptides.find((x) => x.name === String(fd.get('name')).trim() && x.active !== false);
        if (created && !activeVial(created.id)) {
          render();
          openVialForm(created.id);
          return;
        }
      }
      if (currentView !== 'stack') setView('stack');
      else render();
    };
  }

  function openVialManager(peptideId) {
    const p = peptideById(peptideId);
    if (!p) {
      toast('Could not open vials for that peptide');
      return;
    }
    const vials = state.vials
      .filter((v) => v.peptideId === peptideId)
      .sort((a, b) => (b.reconstitutedAt || b.createdAt).localeCompare(a.reconstitutedAt || a.createdAt));

    openSheet(`Vials · ${p.name}`, `
      <p class="meta" style="margin:0 0 12px">Track the vial you’re using now — recon date, lot, concentration, and BUD.</p>
      <button type="button" class="btn block" id="add-vial" style="margin-bottom:12px">+ New open vial / recon</button>
      ${
        vials.length
          ? vials
              .map((v) => {
                const info = vialStatusInfo(v);
                return `
                <article class="card">
                  <div class="row spread">
                    <div>
                      <h3 class="card-title">${escapeHtml(v.lot ? `Lot ${v.lot}` : 'Vial')}</h3>
                      <p class="meta">
                        Recon ${escapeHtml(v.reconstitutedAt || '—')}
                        ${v.concentration ? ` · ${escapeHtml(v.concentration)}` : ''}
                        ${v.bacWaterMl ? ` · ${escapeHtml(v.bacWaterMl)} ml BAC` : ''}
                      </p>
                    </div>
                    <span class="chip ${v.status === 'open' ? 'green' : ''}">${escapeHtml(v.status || 'open')}</span>
                  </div>
                  ${info ? `<div class="chip-row"><span class="chip ${info.level === 'bad' ? 'rose' : info.level === 'warn' ? 'amber' : 'teal'}">${escapeHtml(info.text)}</span></div>` : ''}
                  ${v.notes ? `<p class="meta" style="margin-top:8px">${escapeHtml(v.notes)}</p>` : ''}
                  <div class="stack-item-actions">
                    ${v.status !== 'open' ? `<button type="button" class="btn sm secondary" data-open-vial="${v.id}">Set open</button>` : ''}
                    <button type="button" class="btn sm secondary" data-edit-vial="${v.id}">Edit</button>
                    <button type="button" class="btn sm ghost" data-finish-vial="${v.id}">Mark empty</button>
                  </div>
                </article>`;
              })
              .join('')
          : `<div class="empty"><h3>No vials yet for ${escapeHtml(p.name)}</h3><p>Tap <strong>+ New open vial / recon</strong> above to add the vial you’re using.</p></div>`
      }
    `);

    els.sheetBody.querySelector('#add-vial').onclick = () => openVialForm(peptideId);
    els.sheetBody.querySelectorAll('[data-edit-vial]').forEach((b) => {
      b.onclick = () => openVialForm(peptideId, state.vials.find((v) => v.id === b.dataset.editVial));
    });
    els.sheetBody.querySelectorAll('[data-open-vial]').forEach((b) => {
      b.onclick = () => {
        state.vials.forEach((v) => {
          if (v.peptideId === peptideId && v.status === 'open') v.status = 'finished';
        });
        const v = state.vials.find((x) => x.id === b.dataset.openVial);
        if (v) v.status = 'open';
        saveState();
        toast('Open vial updated');
        openVialManager(peptideId);
      };
    });
    els.sheetBody.querySelectorAll('[data-finish-vial]').forEach((b) => {
      b.onclick = () => {
        const v = state.vials.find((x) => x.id === b.dataset.finishVial);
        if (v) {
          v.status = 'empty';
          saveState();
          toast('Marked empty');
          openVialManager(peptideId);
        }
      };
    });
  }

  function openVialForm(peptideId, existing = null) {
    const v = existing || {
      reconstitutedAt: todayISO(),
      budDays: 28,
      budDate: '',
      lot: '',
      concentration: '',
      bacWaterMl: '',
      powderMg: '',
      notes: '',
      status: 'open',
    };

    openSheet(existing ? 'Edit vial' : 'New vial', `
      <form id="vial-form">
        <div class="field-row">
          <div class="field">
            <label>Reconstituted</label>
            <input name="reconstitutedAt" type="date" value="${escapeHtml(v.reconstitutedAt || todayISO())}" required />
          </div>
          <div class="field">
            <label>BUD days</label>
            <input name="budDays" type="number" min="1" value="${escapeHtml(v.budDays ?? 28)}" />
            <p class="hint">Common default 28 days refrigerated — confirm for your product.</p>
          </div>
        </div>
        <div class="field">
          <label>Exact BUD date (optional override)</label>
          <input name="budDate" type="date" value="${escapeHtml(v.budDate || '')}" />
        </div>
        <div class="field-row">
          <div class="field">
            <label>Lot / batch</label>
            <input name="lot" value="${escapeHtml(v.lot || '')}" placeholder="Optional" />
          </div>
          <div class="field">
            <label>Concentration</label>
            <input name="concentration" value="${escapeHtml(v.concentration || '')}" placeholder="e.g. 500 mcg/ml" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label>Powder (mg)</label>
            <input name="powderMg" type="number" step="any" value="${escapeHtml(v.powderMg ?? '')}" />
          </div>
          <div class="field">
            <label>BAC water (ml)</label>
            <input name="bacWaterMl" type="number" step="any" value="${escapeHtml(v.bacWaterMl ?? '')}" />
          </div>
        </div>
        <div class="field">
          <label>Notes</label>
          <textarea name="notes">${escapeHtml(v.notes || '')}</textarea>
        </div>
        <div class="actions">
          <button type="submit" class="btn">Save vial</button>
          <button type="button" class="btn ghost" id="vial-back">Back</button>
        </div>
      </form>
    `);

    els.sheetBody.querySelector('#vial-back').onclick = () => openVialManager(peptideId);
    els.sheetBody.querySelector('#vial-form').onsubmit = (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const recon = fd.get('reconstitutedAt');
      const budDays = fd.get('budDays') === '' ? null : Number(fd.get('budDays'));
      let budDate = fd.get('budDate') || '';
      if (!budDate && recon && budDays) budDate = addDaysISO(String(recon), budDays);
      saveVial({
        id: existing?.id,
        peptideId,
        reconstitutedAt: String(recon),
        budDays,
        budDate: budDate || null,
        lot: String(fd.get('lot') || '').trim(),
        concentration: String(fd.get('concentration') || '').trim(),
        powderMg: fd.get('powderMg') === '' ? null : Number(fd.get('powderMg')),
        bacWaterMl: fd.get('bacWaterMl') === '' ? null : Number(fd.get('bacWaterMl')),
        notes: String(fd.get('notes') || '').trim(),
        status: existing?.status || 'open',
      });
      toast('Vial saved');
      openVialManager(peptideId);
      if (currentView === 'stack') render();
    };
  }

  // ─── History ───────────────────────────────────────────────
  function renderHistory() {
    const logs = state.logs
      .filter((l) => l.status === 'taken' || l.status === 'skipped')
      .sort((a, b) => (b.takenAt || b.createdAt || '').localeCompare(a.takenAt || a.createdAt || ''));

    const last7 = [...Array(7)].map((_, i) => addDaysISO(todayISO(), -i));
    const taken7 = logs.filter((l) => l.status === 'taken' && last7.includes(l.date)).length;
    const skipped7 = logs.filter((l) => l.status === 'skipped' && last7.includes(l.date)).length;
    const sitesUsed = new Set(logs.filter((l) => l.siteId && last7.includes(l.date)).map((l) => l.siteId)).size;

    const names = ['all', ...new Set(state.peptides.map((p) => p.name))].filter(Boolean);
    let filtered = logs;
    if (historyFilter !== 'all') filtered = logs.filter((l) => l.peptideName === historyFilter || peptideById(l.peptideId)?.name === historyFilter);

    const byDate = new Map();
    for (const log of filtered.slice(0, 200)) {
      if (!byDate.has(log.date)) byDate.set(log.date, []);
      byDate.get(log.date).push(log);
    }

    let html = `
      <div class="stat-grid">
        <div class="stat"><div class="n mono">${taken7}</div><div class="l">Taken (7d)</div></div>
        <div class="stat"><div class="n mono">${skipped7}</div><div class="l">Skipped (7d)</div></div>
        <div class="stat"><div class="n mono">${sitesUsed}</div><div class="l">Sites used (7d)</div></div>
        <div class="stat"><div class="n mono">${activePeptides().length}</div><div class="l">Active now</div></div>
      </div>
      <div class="filters">
        ${names
          .slice(0, 12)
          .map(
            (n) =>
              `<button type="button" class="pill ${historyFilter === n ? 'on' : ''}" data-filter="${escapeHtml(n)}">${escapeHtml(
                n === 'all' ? 'All' : n
              )}</button>`
          )
          .join('')}
      </div>`;

    if (!filtered.length) {
      html += `<div class="empty"><h3>No history yet</h3><p>Logged doses will show up here with sites and notes.</p></div>`;
    } else {
      for (const [date, items] of byDate) {
        html += `<div class="history-day"><h3>${escapeHtml(formatDateLabel(date))} · ${escapeHtml(date)}</h3>`;
        html += items
          .map((log) => {
            const se = log.sideEffects ? ` · ${log.sideEffects}` : '';
            return `
              <article class="card ${log.status === 'taken' ? 'done' : 'skipped'}">
                <div class="list-item">
                  <span class="status-dot ${log.status}"></span>
                  <div class="body">
                    <h3 class="card-title">${escapeHtml(log.peptideName || peptideById(log.peptideId)?.name || 'Dose')}</h3>
                    <p class="meta">
                      ${log.status === 'taken' ? escapeHtml(doseLabel({ dose: log.dose, unit: log.unit })) : 'Skipped'}
                      ${log.siteId ? ` · ${escapeHtml(siteName(log.siteId))}` : ''}
                      ${log.takenAt ? ` · ${escapeHtml(formatTime(log.takenAt))}` : ''}
                      ${escapeHtml(se)}
                    </p>
                    ${log.notes ? `<p class="meta">${escapeHtml(log.notes)}</p>` : ''}
                  </div>
                  <div class="aside">
                    <button type="button" class="btn sm ghost" data-del-log="${log.id}">Del</button>
                  </div>
                </div>
              </article>`;
          })
          .join('');
        html += `</div>`;
      }
    }

    els.main.innerHTML = html;
    els.main.querySelectorAll('[data-filter]').forEach((b) => {
      b.onclick = () => {
        historyFilter = b.dataset.filter;
        render();
      };
    });
    els.main.querySelectorAll('[data-del-log]').forEach((b) => {
      b.onclick = () => {
        if (confirm('Delete this log entry?')) {
          deleteLog(b.dataset.delLog);
          toast('Entry deleted');
          render();
        }
      };
    });
  }

  // ─── Settings ──────────────────────────────────────────────
  function renderSettings() {
    const canInstall = !!deferredInstall;
    els.main.innerHTML = `
      <div class="card install-card" style="margin-bottom:12px">
        <h3 class="card-title">Install on your phone</h3>
        <p class="meta">
          <strong>iPhone:</strong> Safari → Share → Add to Home Screen<br/>
          <strong>Android:</strong> Chrome → menu → Install app / Add to Home screen
        </p>
        ${canInstall ? `<div class="actions"><button type="button" class="btn" id="install-btn">Install</button></div>` : ''}
        <p class="meta" style="margin-top:8px">Works offline. Data stays on this device only.</p>
      </div>

      <div class="section-head"><h2>Preferences</h2></div>
      <div class="card">
        <label class="toggle">
          <input type="checkbox" id="pref-rotation" ${state.settings.siteRotation ? 'checked' : ''} />
          <span>Suggest next injection site (rotation)</span>
        </label>
        <div class="field" style="margin-top:12px;margin-bottom:0">
          <label>Default unit for new peptides</label>
          <select id="pref-unit">
            ${['mcg', 'mg', 'IU', 'ml', 'units'].map((u) =>
              `<option value="${u}" ${state.settings.unitsDefault === u ? 'selected' : ''}>${u}</option>`
            ).join('')}
          </select>
        </div>
      </div>

      <div class="section-head"><h2>Data</h2></div>
      <div class="card">
        <p class="meta">Export a backup before switching phones. Import restores peptides, vials, and logs.</p>
        <div class="actions" style="flex-wrap:wrap">
          <button type="button" class="btn secondary" id="export-json">Export JSON</button>
          <button type="button" class="btn secondary" id="export-csv">Export CSV</button>
          <button type="button" class="btn secondary" id="import-json">Import JSON</button>
        </div>
        <input type="file" id="import-file" accept="application/json,.json" hidden />
        <div class="divider"></div>
        <button type="button" class="btn danger block" id="wipe-data">Wipe all local data</button>
      </div>

      <div class="section-head"><h2>About</h2></div>
      <div class="card">
        <p class="meta">
          Peptide Log is a private, offline tracker for personal protocol adherence.
          It is not medical advice. Follow your clinician’s instructions for dosing, sterile technique, and storage.
        </p>
        <p class="meta" style="margin-top:8px">${state.logs.length} log entries · ${state.peptides.length} peptides · ${state.vials.length} vials</p>
        <p class="meta" style="margin-top:8px">App version <strong>${APP_VERSION}</strong> — if Edit is broken, you need this version or newer.</p>
      </div>
    `;

    els.main.querySelector('#pref-rotation').onchange = (e) => {
      state.settings.siteRotation = e.target.checked;
      saveState();
      toast(e.target.checked ? 'Site rotation on' : 'Site rotation off');
    };
    els.main.querySelector('#pref-unit').onchange = (e) => {
      state.settings.unitsDefault = e.target.value;
      saveState();
    };
    els.main.querySelector('#export-json').onclick = exportJSON;
    els.main.querySelector('#export-csv').onclick = exportCSV;
    els.main.querySelector('#import-json').onclick = () => els.main.querySelector('#import-file').click();
    els.main.querySelector('#import-file').onchange = importJSON;
    els.main.querySelector('#wipe-data').onclick = () => {
      if (confirm('Delete ALL peptides, vials, and logs on this device?')) {
        if (confirm('This cannot be undone. Export first if you need a backup.')) {
          state = defaultState();
          saveState();
          toast('All data wiped');
          setView('today');
        }
      }
    };
    els.main.querySelector('#install-btn')?.addEventListener('click', async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      await deferredInstall.userChoice;
      deferredInstall = null;
      render();
    });
  }

  function download(filename, text, type = 'application/json') {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportJSON() {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'peptide-log',
      ...state,
    };
    download(`peptide-log-${todayISO()}.json`, JSON.stringify(payload, null, 2));
    toast('JSON exported');
  }

  function exportCSV() {
    const headers = ['date', 'time', 'peptide', 'status', 'dose', 'unit', 'site', 'side_effects', 'notes'];
    const rows = state.logs
      .filter((l) => l.status === 'taken' || l.status === 'skipped')
      .sort((a, b) => (a.date + (a.takenAt || '')).localeCompare(b.date + (b.takenAt || '')))
      .map((l) =>
        [
          l.date,
          l.takenAt ? formatTime(l.takenAt) : '',
          l.peptideName || peptideById(l.peptideId)?.name || '',
          l.status,
          l.dose ?? '',
          l.unit || '',
          siteName(l.siteId),
          l.sideEffects || '',
          l.notes || '',
        ]
          .map((c) => `"${String(c).replace(/"/g, '""')}"`)
          .join(',')
      );
    download(`peptide-log-${todayISO()}.csv`, [headers.join(','), ...rows].join('\n'), 'text/csv');
    toast('CSV exported');
  }

  function importJSON(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data || !Array.isArray(data.peptides) || !Array.isArray(data.logs)) {
          throw new Error('Invalid backup file');
        }
        if (!confirm('Replace current data with this backup?')) return;
        state = {
          ...defaultState(),
          peptides: data.peptides || [],
          vials: data.vials || [],
          logs: data.logs || [],
          sites: data.sites?.length ? data.sites : DEFAULT_SITES.map((s) => ({ ...s })),
          settings: { ...defaultState().settings, ...(data.settings || {}) },
        };
        saveState();
        toast('Import complete');
        setView('today');
      } catch (err) {
        alert('Could not import: ' + (err.message || 'invalid file'));
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  }

  // ─── Events ────────────────────────────────────────────────
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => setView(tab.dataset.view));
  });

  els.quickAdd.addEventListener('click', openQuickLog);

  els.sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-sheet]')) closeSheet();
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    if (currentView === 'settings') render();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.sheet.hidden) closeSheet();
  });

  // ─── Boot ──────────────────────────────────────────────────
  ensurePeptideIds();
  render();
})();
