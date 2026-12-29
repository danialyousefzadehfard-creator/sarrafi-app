// Sets a new password for someone who has their recovery code. The code is 100 random bits, so
// it cannot be guessed. A wrong address and a wrong code get the same answer.
import { createClient } from 'npm:@supabase/supabase-js@2';
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, content-type, authorization', 'Content-Type': 'application/json' };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return answer(405, { error_code: 'method' });
  let email, hash, password;
  try { ({ email, hash, password } = await req.json()); } catch (_) { return answer(400, { error_code: 'bad_code' }); }
  if (typeof email !== 'string' || typeof hash !== 'string' || typeof password !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return answer(400, { error_code: 'bad_code' });
  if (password.length < 8 || password.length > 72) return answer(400, { error_code: 'weak_password' });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: user, error } = await db.rpc('recovery_user', { p_email: email.trim(), p_hash: hash });
  if (error) return answer(500, { error_code: 'http' });
  if (!user) return answer(400, { error_code: 'bad_code' });
  const { error: failed } = await db.auth.admin.updateUserById(user, { password });
  if (failed) return answer(400, { error_code: failed.code ?? 'weak_password' });
  const { error: left } = await db.rpc('recovery_done', { p_user: user });
  return left ? answer(500, { error_code: 'http' }) : answer(200, { ok: true });
});
