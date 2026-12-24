/* OperatorIQ hosted adapter.
 * The app (index.html) was written for a Claude-hosted page, which hands it
 * db, user, assets and sample services through window.claude.use(name).
 * On dashboard.oiqlabs.com this file provides the same services on top of
 * Supabase (logins, database, file storage) and our own /api functions
 * (Claude calls, user admin). It also shows the sign-in and
 * change-password screens before the app starts.
 */
(function () {
  'use strict';
  const CFG = window.OIQ_CONFIG || {};
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true }
  });
  let session = null, me = null;
  let readyResolve; const ready = new Promise(r => (readyResolve = r));
  const domReady = new Promise(r => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r, { once: true }) : r());

  /* ---------------- sign-in screens ---------------- */
  const css = `#oiq-gate{position:fixed;inset:0;z-index:9999;background:#f6f4ef;display:flex;align-items:center;justify-content:center;font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;color:#1d1d1b}
#oiq-gate form{background:#fff;border:1px solid #ddd8cc;border-radius:10px;padding:22px 24px;width:min(340px,92vw);display:grid;gap:10px}
#oiq-gate h1{font-size:18px;margin:0 0 2px}#oiq-gate p{margin:0;color:#6b675e}
#oiq-gate label{display:grid;gap:4px;font-weight:600}#oiq-gate input{font:inherit;padding:7px 9px;border:1px solid #cfc9bb;border-radius:6px}
#oiq-gate button{font:inherit;font-weight:600;padding:8px;border-radius:6px;border:0;background:#1d1d1b;color:#fff;cursor:pointer}
#oiq-gate button.link{background:none;color:#6b675e;font-weight:400;padding:0;text-decoration:underline}
#oiq-gate .err{color:#b3261e;min-height:1em}
.oiq-acct{display:flex;gap:6px;align-items:center;margin-left:auto;font-size:12px}
.oiq-acct button{font:inherit;font-size:12px}`;
  const style = document.createElement('style'); style.textContent = css; document.head.append(style);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function gate(html, onSubmit) {
    let g = document.getElementById('oiq-gate');
    if (!g) { g = document.createElement('div'); g.id = 'oiq-gate'; document.body.append(g); }
    g.innerHTML = html;
    const f = g.querySelector('form'), err = g.querySelector('.err'), btn = f.querySelector('button[type=submit]');
    f.onsubmit = async e => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try { await onSubmit(new FormData(f), g); } catch (x) { err.textContent = x.message || String(x); }
      btn.disabled = false;
    };
    const first = f.querySelector('input'); if (first) first.focus();
    return g;
  }
  const closeGate = () => document.getElementById('oiq-gate')?.remove();

  function showSignIn(msg) {
    gate(`<form><h1>OperatorIQ</h1><p>${esc(msg || 'Sign in to continue.')}</p>
      <label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="err"></div><button type="submit">Sign in</button>
      <button type="button" class="link" id="oiq-forgot">Forgot password?</button></form>`,
      async fd => {
        const { error } = await sb.auth.signInWithPassword({ email: fd.get('email'), password: fd.get('password') });
        if (error) throw new Error(error.message === 'Invalid login credentials' ? 'That email and password don’t match.' : error.message);
      });
    document.getElementById('oiq-forgot').onclick = async () => {
      const email = document.querySelector('#oiq-gate input[name=email]').value.trim();
      const err = document.querySelector('#oiq-gate .err');
      if (!email) { err.textContent = 'Type your email first.'; return; }
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' });
      err.textContent = error ? error.message : 'If that email has an account, a reset link is on its way.';
    };
  }

  function showChangePassword(first) {
    gate(`<form><h1>${first ? 'Choose your password' : 'Change password'}</h1>
      <p>${first ? 'You signed in with a temporary password. Pick your own to continue.' : 'Pick a new password.'}</p>
      <label>New password<input name="p1" type="password" autocomplete="new-password" minlength="8" required></label>
      <label>Type it again<input name="p2" type="password" autocomplete="new-password" minlength="8" required></label>
      <div class="err"></div><button type="submit">Save password</button>
      ${first ? '' : '<button type="button" class="link" id="oiq-cancel">Cancel</button>'}</form>`,
      async fd => {
        const p1 = fd.get('p1'), p2 = fd.get('p2');
        if (p1 !== p2) throw new Error('The two passwords don’t match.');
        if (p1.length < 8) throw new Error('Use at least 8 characters.');
        const { error } = await sb.auth.updateUser({ password: p1 });
        if (error) throw new Error(error.message);
        const pc = await sb.rpc('password_changed');
        if (pc.error) throw new Error(pc.error.message);
        if (me) me.must_change_password = false;
        closeGate();
        if (first) start();
      });
    const c = document.getElementById('oiq-cancel'); if (c) c.onclick = closeGate;
  }

  async function loadMe() {
    const { data, error } = await sb.rpc('me');
    if (error) throw error;
    me = data && data.id ? data : null;
    return me;
  }

  let started = false;
  async function start() {
    if (started) return;
    if (!me) { closeGate(); gate('<form><h1>OperatorIQ</h1><p>Your account isn’t set up yet. Ask the admin to add you.</p><div class="err"></div><button type="submit">Sign out</button></form>', async () => { await sb.auth.signOut(); location.reload(); }); return; }
    if (me.must_change_password) { showChangePassword(true); return; }
    started = true; closeGate();
    sb.rpc('touch_seen').then(() => {}, () => {});
    readyResolve();
    addAccountMenu();
  }

  function addAccountMenu() {
    const tryAdd = () => {
      const host = document.querySelector('header .in') || document.querySelector('header');
      if (!host || document.querySelector('.oiq-acct')) return !!host;
      const d = document.createElement('div'); d.className = 'oiq-acct';
      d.innerHTML = `<span class="muted"></span><button class="sm ghost" data-a="out">Sign out</button>`;
      d.querySelector('span').textContent = me.name || me.email;
      d.querySelector('[data-a=out]').onclick = async () => { await sb.auth.signOut(); location.hash = ''; location.reload(); };
      host.append(d); return true;
    };
    new MutationObserver(tryAdd).observe(document.body, { childList: true, subtree: true });
    tryAdd();
  }

  sb.auth.onAuthStateChange(async (ev, s) => {
    session = s;
    await domReady;
    if (ev === 'PASSWORD_RECOVERY') { await loadMe().catch(() => null); showChangePassword(false); return; }
    if (ev === 'SIGNED_OUT') { if (started) location.reload(); else showSignIn(); }
    if (ev === 'SIGNED_IN' && !started) { await loadMe().catch(() => null); start(); }
  });
  (async () => {
    await domReady;
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (!session) { showSignIn(); return; }
    await loadMe().catch(() => null); start();
  })();

  /* ---------------- database ---------------- */
  // Every document lives in public.docs keyed by its path. Listeners refresh
  // after local writes and when Supabase Realtime reports a change.
  const listeners = new Set();
  const snapDoc = (path, row) => ({ id: path.split('/').pop(), exists: !!row, data: () => (row ? row.data : undefined), metadata: { fromCache: false } });
  const snapCol = rows => {
    const docs = rows.map(r => ({ id: r.path.split('/').pop(), exists: true, data: () => r.data }));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } };
  };
  const fail = error => { const e = new Error(error.message || 'Database error'); e.code = error.code === '42501' || /not allowed|no access/.test(error.message || '') ? 'permission-denied' : (error.code || 'error'); return e; };

  // "access" and "visitors" are the app's names for users and their rights.
  async function accessRows() {
    const [{ data: profs, error: e1 }, { data: acc, error: e2 }] = await Promise.all([
      sb.from('profiles').select('*'), sb.from('project_access').select('user_id,project_id')]);
    if (e1) throw fail(e1); if (e2) throw fail(e2);
    return (profs || []).filter(p => !p.is_admin).map(p => ({
      path: 'access/' + p.id,
      data: { projects: Object.fromEntries((acc || []).filter(a => a.user_id === p.id).map(a => [a.project_id, 'view'])), perms: { actions: p.can_edit_actions, notes: p.can_add_notes, requests: !!p.can_requests }, role: 'member' },
      seen: { path: 'visitors/' + p.id, data: { lastSeen: p.last_seen || null } }
    }));
  }
  async function readCollection(path) {
    if (path === 'access') return (await accessRows()).map(r => ({ path: r.path, data: r.data }));
    if (path === 'visitors') return (await accessRows()).filter(r => r.seen.data.lastSeen).map(r => r.seen);
    const out = []; let from = 0;
    for (;;) {
      const { data, error } = await sb.from('docs').select('path,data').eq('parent', path).range(from, from + 999);
      if (error) throw fail(error);
      out.push(...data); if (data.length < 1000) break; from += 1000;
    }
    return out;
  }
  async function readDoc(path) {
    if (path.startsWith('access/')) {
      const id = path.slice(7);
      if (me && id === me.id && !me.is_admin) {
        const { data: acc } = await sb.from('project_access').select('project_id').eq('user_id', id);
        const { data: p } = await sb.from('profiles').select('*').eq('id', id).maybeSingle();
        return { path, data: { projects: Object.fromEntries((acc || []).map(a => [a.project_id, 'view'])), perms: { actions: p ? p.can_edit_actions : false, notes: p ? p.can_add_notes : false, requests: !!(p && p.can_requests) } } };
      }
      return (await accessRows()).find(r => r.path === path) || null;
    }
    if (path.startsWith('visitors/')) return null;
    const { data, error } = await sb.from('docs').select('path,data').eq('path', path).maybeSingle();
    if (error) throw fail(error);
    return data;
  }
  async function writeAccess(uid, data) {
    const projects = Object.keys((data && data.projects) || {});
    const perms = (data && data.perms) || {};
    const base = { can_edit_actions: perms.actions !== false, can_add_notes: perms.notes !== false };
    let r = await sb.from('profiles').update({ ...base, can_requests: perms.requests === true }).eq('id', uid);
    if (r.error && /can_requests/.test(r.error.message || '')) r = await sb.from('profiles').update(base).eq('id', uid);  // before the requests migration runs
    if (r.error) throw fail(r.error);
    const { data: cur, error } = await sb.from('project_access').select('project_id').eq('user_id', uid);
    if (error) throw fail(error);
    const have = new Set(cur.map(c => c.project_id));
    const add = projects.filter(p => !have.has(p)), del = [...have].filter(p => !projects.includes(p));
    if (add.length) { r = await sb.from('project_access').insert(add.map(p => ({ user_id: uid, project_id: p }))); if (r.error) throw fail(r.error); }
    if (del.length) { r = await sb.from('project_access').delete().eq('user_id', uid).in('project_id', del); if (r.error) throw fail(r.error); }
  }
  function changed(path) {
    const parent = path.replace(/\/[^/]+$/, '');
    for (const l of listeners) if (l.path === path || l.path === parent || (l.special && /^(access|visitors)\b/.test(path))) l.refresh();
  }
  function listen(path, read, isDoc, cb, onErr) {
    let alive = true, timer = null, running = false, again = false;
    const run = async () => {
      if (running) { again = true; return; } running = true;
      try { const v = await read(); if (alive) cb(isDoc ? snapDoc(path, v) : snapCol(v)); }
      catch (e) { if (alive && onErr) onErr(e); }
      running = false; if (again && alive) { again = false; run(); }
    };
    const l = { path, special: /^(access|visitors)/.test(path), refresh: () => { clearTimeout(timer); timer = setTimeout(run, 150); } };
    listeners.add(l); run();
    return () => { alive = false; listeners.delete(l); };
  }
  let channel = null;
  function realtime() {
    if (channel) return;
    channel = sb.channel('docs-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => { const path = (p.new && p.new.path) || (p.old && p.old.path); if (path) changed(path); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_access' }, () => changed('access/x'))
      .subscribe();
  }
  const db = {
    doc(path) {
      return {
        id: path.split('/').pop(), path,
        async get() { return snapDoc(path, await readDoc(path)); },
        onSnapshot(cb, onErr) { realtime(); return listen(path, () => readDoc(path), true, cb, onErr); },
        async set(data) {
          if (path.startsWith('access/')) { await writeAccess(path.slice(7), data); changed(path); return; }
          if (path.startsWith('visitors/')) { await sb.rpc('touch_seen'); return; }
          const { error } = await sb.rpc('doc_set', { p_path: path, p_data: data }); if (error) throw fail(error); changed(path);
        },
        async update(data) {
          if (path.startsWith('access/') || path.startsWith('visitors/')) return this.set(data);
          const { error } = await sb.rpc('doc_merge', { p_path: path, p_patch: data }); if (error) throw fail(error); changed(path);
        },
        async delete() {
          if (path.startsWith('access/')) { await adminUsers({ action: 'delete', id: path.slice(7) }); changed(path); return; }
          if (path.startsWith('visitors/')) return;
          const { error } = await sb.from('docs').delete().eq('path', path); if (error) throw fail(error); changed(path);
        }
      };
    },
    collection(path) {
      return {
        path,
        async get() { return snapCol(await readCollection(path)); },
        onSnapshot(cb, onErr) { realtime(); return listen(path, () => readCollection(path), false, cb, onErr); }
      };
    }
  };

  /* ---------------- signed-in person ---------------- */
  const user = {
    async isOwner() { return !!(me && me.is_admin); },
    async id() { return me ? me.id : null; },
    async profiles(ids) {
      const { data } = await sb.from('profiles').select('id,name,email').in('id', ids);
      return Object.fromEntries((data || []).map(p => [p.id, { name: p.name || p.email, email: p.email }]));
    },
    async search() { return []; },
    // everyone this person may see (admins see all, others only themselves)
    async people() {
      const { data } = await sb.from('profiles').select('id,name,email');
      return (data || []).map(p => ({ id: p.id, name: p.name || '', email: p.email }));
    },
    async setMyName(name) {
      const { error } = await sb.from('profiles').update({ name }).eq('id', me.id);
      if (error) throw fail(error);
      me.name = name;
    }
  };

  /* ---------------- files ---------------- */
  const assets = {
    async upload(file, opts) {
      const pid = (opts && opts.project) || 'misc';
      const safe = file.name.replace(/[^\w.\- ]+/g, '_').slice(-120);
      const id = `${pid}/${crypto.randomUUID()}/${safe}`;
      const { error } = await sb.storage.from('files').upload(id, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      if (error) throw new Error(error.message);
      return { id };
    },
    async delete(id) { await sb.storage.from('files').remove([id]); }
  };
  // Link to an original file; /api/file checks access and redirects to a short-lived signed link.
  const fileUrl = id => `/api/file?id=${encodeURIComponent(id)}&t=${encodeURIComponent(session ? session.access_token : '')}`;

  /* ---------------- Claude ---------------- */
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function callClaude(prompt, opts, json) {
    const images = [];
    for (const im of (opts && opts.images) || []) images.push({ media_type: im.type || 'image/jpeg', data: await b64(im) });
    const res = await fetch('/api/claude', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session ? session.access_token : '') },
      body: JSON.stringify({ prompt, images, tier: (opts && opts.modelTier) || 'default', json })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(body.error || ('Claude request failed (' + res.status + ')')); e.code = res.status === 429 ? 'rate_limited' : (body.code || 'error'); throw e; }
    return body;
  }
  const sample = async (prompt, opts) => ({ text: (await callClaude(prompt, opts, false)).text });
  sample.json = async (prompt, opts) => (await callClaude(prompt, opts, true)).json;
  sample.limits = async () => ({ images: { maxCount: 4 } });

  async function adminUsers(body) {
    const res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (session ? session.access_token : '') },
      body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Request failed');
    return out;
  }

  window.OIQ_HOSTED = { changePassword: () => showChangePassword(false), fileUrl, adminUsers, refreshUsers: () => changed('access/x'), supabase: sb };
  const services = { db, user, assets, sample };
  window.claude = { use: async name => { await ready; return services[name] || null; } };
})();

// Tell the person when a newer version of the app has been deployed.
(() => {
  const mine = window.OIQ_CONFIG && window.OIQ_CONFIG.build;
  if (!mine) return;
  let shown = false, last = 0;
  const check = async () => {
    if (shown || Date.now() - last < 60000) return;
    last = Date.now();
    try {
      const r = await fetch('/version.json', { cache: 'no-store' });
      if (!r.ok) return;
      const { build } = await r.json();
      if (!build || build === mine) return;
      shown = true;
      const bar = document.createElement('div');
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;background:#111;color:#fff;padding:8px 10px 8px 14px;border-radius:8px;font:13px system-ui,sans-serif;display:flex;gap:10px;align-items:center;box-shadow:0 4px 16px rgba(0,0,0,.25)';
      bar.innerHTML = '<span>A new version of OperatorIQ is available.</span>';
      const b = document.createElement('button');
      b.textContent = 'Reload';
      b.style.cssText = 'background:#d6372b;color:#fff;border:0;border-radius:6px;padding:5px 12px;font:inherit;cursor:pointer';
      b.onclick = () => location.reload();
      bar.append(b);
      document.body.append(bar);
    } catch (e) { /* offline: try again later */ }
  };
  setInterval(check, 5 * 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('focus', check);
})();
