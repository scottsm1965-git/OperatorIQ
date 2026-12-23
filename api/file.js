// Opens an original file. Checks the signed-in person can view that project,
// then redirects to a link that works for five minutes.
import { caller, userClient, send } from './_auth.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const id = url.searchParams.get('id') || '', token = url.searchParams.get('t') || '';
  const who = await caller(token);
  if (!who) return send(res, 401, { error: 'Please sign in again.' });
  // Signing as the person means the storage rules decide, not this code.
  const { data, error } = await userClient(token).storage.from('files').createSignedUrl(id, 300);
  if (error || !data?.signedUrl) return send(res, 404, { error: 'File not found.' });
  res.statusCode = 302;
  res.setHeader('location', data.signedUrl);
  res.setHeader('cache-control', 'no-store');
  res.end();
}
