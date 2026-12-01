// Cloudflare D1/R2 client compatibility layer for the existing React Native UI.
// This module communicates only with the Cloudflare Worker API.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const API_BASE_URL = 'https://islamic-university-storage.saeed764saeed.workers.dev';
const TOKEN_KEY = 'mirath_cf_session_v1';
const QA_GUEST_TOKEN_KEY = 'mirath_qa_guest_session_v1';
let guestToken = null;
let token = null;
let currentUser = null;
const listeners = new Set();
let ready = null;

async function loadSession() {
  if (!ready) ready = (async () => {
    try { token = await AsyncStorage.getItem(TOKEN_KEY); guestToken = await AsyncStorage.getItem(QA_GUEST_TOKEN_KEY); if (token) { const response = await fetch(`${API_BASE_URL}/v1/auth/me`, {headers:{Authorization:`Bearer ${token}`}}); const r=await response.json(); if(!response.ok) throw new Error(r.error||'Session expired'); currentUser = withToken(r.user); } }
    catch (_) { token = null; currentUser = null; await AsyncStorage.removeItem(TOKEN_KEY).catch(()=>{}); }
    return currentUser;
  })();
  return ready;
}
async function api(path, options = {}, useGuestToken = false) {
  await (ready || Promise.resolve());
  const headers = { ...(options.headers || {}) };
  if (token || (useGuestToken && guestToken)) headers.Authorization = `Bearer ${token || guestToken}`;
  if (options.body && !(typeof Blob !== 'undefined' && options.body instanceof Blob)) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `Server error ${response.status}`);
  return data;
}
function notify() { listeners.forEach(fn => { try { fn(currentUser); } catch (_) {} }); }
export const auth = {
  get currentUser() { return currentUser; },
  async signOut() { await loadSession(); token = null; currentUser = null; await AsyncStorage.removeItem(TOKEN_KEY); notify(); }
};
export const db = { __cloudflare: true };
export function onAuthStateChanged(_auth, callback) {
  let active = true; loadSession().then(() => { if (active) callback(currentUser); });
  listeners.add(callback); return () => { active = false; listeners.delete(callback); };
}
async function authRequest(path, email, password) {
  await loadSession();
  const result = await api(path, { method: 'POST', body: JSON.stringify({ email: String(email).trim().toLowerCase(), password }) });
  token = result.token; currentUser = withToken(result.user); await AsyncStorage.setItem(TOKEN_KEY, token); notify();
  return { user: currentUser };
}
export const signInWithEmailAndPassword = (_auth,email,password) => authRequest('/v1/auth/login',email,password);
export const createUserWithEmailAndPassword = async (_auth,email,password) => {
  await loadSession();
  return api('/v1/auth/register', { method:'POST', body:JSON.stringify({email:String(email).trim().toLowerCase(),password}) });
};
export async function confirmEmailVerification(email,code) {
  await loadSession();
  const result=await api('/v1/auth/verify-email',{method:'POST',body:JSON.stringify({email:String(email).trim().toLowerCase(),code:String(code).trim()})});
  token=result.token; currentUser=withToken(result.user); await AsyncStorage.setItem(TOKEN_KEY,token); notify();
  return {user:currentUser};
}
export async function resendEmailVerificationCode(email) {
  await loadSession();
  return api('/v1/auth/resend-code',{method:'POST',body:JSON.stringify({email:String(email).trim().toLowerCase()})});
}
export async function signOut(_auth) { return auth.signOut(); }
export async function sendEmailVerification() { throw new Error('د ایمیل تایید د شپږ عددي کوډ له لارې ترسره کېږي.'); }

function withToken(user){ return user ? {...user, getIdToken:async()=>token, reload:async()=>{}, emailVerified:true} : null; }
const ts = () => new Date().toISOString();
export const serverTimestamp = () => ({ __serverTimestamp: true, value: ts() });
export const documentId = () => '__name__';
export function collection(_db, ...segments) { return { kind:'collection', path:segments.join('/').replace(/^\/|\/$/g,'') }; }
export function doc(_db, ...segments) { return { kind:'document', path:segments.join('/').replace(/^\/|\/$/g,'') }; }
export function where(field, op, value) { return { type:'where', field, op, value }; }
export function orderBy(field, direction='asc') { return { type:'orderBy', field, direction }; }
export function limit(count) { return { type:'limit', count }; }
export function startAfter(snapshot) { return { type:'startAfter', id:snapshot?.id || snapshot }; }
export function query(ref, ...constraints) { return { ...ref, constraints }; }
function snapDoc(path, data) { const id = path.split('/').pop(); return { id, ref:{kind:'document',path}, exists:()=>data!==undefined&&data!==null, data:()=>data??undefined, get:(key)=>data?.[key] }; }
export async function getDoc(ref) { await loadSession(); const r=await api(`/v1/docs/${encodeURIComponent(ref.path)}`); return snapDoc(ref.path,r.exists?r.data:undefined); }
export async function getDocs(ref) { await loadSession(); const r=await api('/v1/query',{method:'POST',body:JSON.stringify({path:ref.path,constraints:ref.constraints||[]})}); const docs=(r.docs||[]).map(x=>snapDoc(x.path,x.data)); return {docs,empty:docs.length===0,size:docs.length,forEach:fn=>docs.forEach(fn)}; }
export async function setDoc(ref, data, options={}) { await loadSession(); return api(`/v1/docs/${encodeURIComponent(ref.path)}`,{method:'PUT',body:JSON.stringify({data,merge:!!options.merge})}); }
export async function deleteDoc(ref) { await loadSession(); return api(`/v1/docs/${encodeURIComponent(ref.path)}`,{method:'DELETE'}); }
export function onSnapshot(ref, next, error) {
  let active = true;
  let inFlight = false;
  let last = '';
  const read = async () => {
    // د ورو شبکې پر مهال د پخوانۍ غوښتنې تر ختمېدو مخکې بله غوښتنه مه پیلوئ.
    if (!active || inFlight) return;
    inFlight = true;
    try {
      const snapshot = ref.kind === 'document' ? await getDoc(ref) : await getDocs(ref);
      const signature = ref.kind === 'document'
        ? JSON.stringify(snapshot.data())
        : JSON.stringify(snapshot.docs.map(item => [item.id, item.data()]));
      if (signature !== last) {
        last = signature;
        if (active) next(snapshot);
      }
    } catch (err) {
      if (active && error) error(err);
    } finally {
      inFlight = false;
    }
  };
  read();
  // د پنځو پر ځای هر ۱۵ ثانیې؛ د شبکې او بیټرۍ غیرضروري مصرف کموي.
  const timer = setInterval(read, 15000);
  return () => {
    active = false;
    clearInterval(timer);
  };
}
export async function ensureScholarGuestSession() {
  await loadSession();
  if (token) return;
  if (guestToken) {
    // Expired guest tokens are refreshed when the API rejects them.
    return;
  }
  const response = await fetch(`${API_BASE_URL}/v1/qa/guest-session`, { method:'POST', headers:{'Content-Type':'application/json'}, body:'{}' });
  const result = await response.json().catch(()=>({}));
  if (!response.ok || !result.token) throw new Error(result.error || 'مېلمه حساب جوړ نه شو.');
  guestToken = result.token;
  await AsyncStorage.setItem(QA_GUEST_TOKEN_KEY, guestToken);
}
export function getFunctions(){ return { __cloudflare:true }; }
export function httpsCallable(_functions,name){
  return async data => {
    await loadSession();
    if (String(name).startsWith('ScholarQA') || ['submitScholarQuestion','listScholarQA','getScholarQASettings','getScholarQAMediaTicket'].includes(name)) {
      if (!token) await ensureScholarGuestSession();
    }
    try {
      return {data:await api(`/v1/call/${encodeURIComponent(name)}`,{method:'POST',body:JSON.stringify(data||{})},!token && ['submitScholarQuestion','listScholarQA','getScholarQASettings','getScholarQAMediaTicket'].includes(name))};
    } catch (error) {
      if (!token && guestToken && /401|ناسته|حساب ته ننوځئ|مېلمه حساب/.test(error.message||'')) {
        guestToken = null;
        await AsyncStorage.removeItem(QA_GUEST_TOKEN_KEY).catch(()=>{});
        await ensureScholarGuestSession();
        return {data:await api(`/v1/call/${encodeURIComponent(name)}`,{method:'POST',body:JSON.stringify(data||{})},!token && ['submitScholarQuestion','listScholarQA','getScholarQASettings','getScholarQAMediaTicket'].includes(name))};
      }
      throw error;
    }
  };
}

// Starts one server-authorized premium listening session; quota is enforced by Cloudflare D1.
export async function startPremiumPlayback(data) { await loadSession(); return api('/v1/call/startPremiumPlayback', { method:'POST', body:JSON.stringify(data || {}) }); }
export async function getMediaAuthHeaders() { await loadSession(); if(!token) await ensureScholarGuestSession(); return (token||guestToken) ? { Authorization: `Bearer ${token||guestToken}` } : {}; }
