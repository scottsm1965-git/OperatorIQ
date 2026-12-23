// Admin only: add people with a temporary password, reset a password, or delete someone.
import { adminClient, bearer, caller, send, readJson } from './_auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const who = await caller(bearer(req));
  if (!who) return send(res, 401, { error: 'Please sign in again.' });
  if (!who.profile.is_admin) return send(res, 403, { error: 'Only the admin can manage people.' });
  let b;
  try { b = await readJson(req); } catch { return send(res, 400, { error: 'Bad request' }); }
  const admin = adminClient();

  if (b.action === 'create') {
    const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim(), password = String(b.password || '');
    if (!email || !password) return send(res, 400, { error: 'Email and temporary password are required.' });
    if (password.length < 8) return send(res, 400, { error: 'Use a temporary password of at least 8 characters.' });
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
    if (error) return send(res, 400, { error: /already/i.test(error.message) ? 'Someone with that email already exists.' : error.message });
    // The new-user trigger made the profile; set the name and force a password change.
    const up = await admin.from('profiles').update({ name, must_change_password: true, is_admin: false }).eq('id', data.user.id);
    if (up.error) return send(res, 500, { error: up.error.message });
    return send(res, 200, { id: data.user.id });
  }
  if (b.action === 'reset') {
    const id = String(b.id || ''), password = String(b.password || '');
    if (!id || password.length < 8) return send(res, 400, { error: 'Pick a temporary password of at least 8 characters.' });
    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (error) return send(res, 400, { error: error.message });
    await admin.from('profiles').update({ must_change_password: true }).eq('id', id);
    return send(res, 200, { ok: true });
  }
  if (b.action === 'delete') {
    const id = String(b.id || '');
    if (!id || id === who.user.id) return send(res, 400, { error: 'You can’t remove yourself.' });
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) return send(res, 400, { error: error.message });
    return send(res, 200, { ok: true });
  }
  return send(res, 400, { error: 'Unknown action' });
}
