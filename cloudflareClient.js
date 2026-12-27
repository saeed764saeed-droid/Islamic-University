// Cloudflare D1/R2 client compatibility layer for the existing React Native UI.
// This module communicates only with the Cloudflare Worker API.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const API_BASE_URL = 'https://islamic-university-storage.saeed764saeed.workers.dev';
const TOKEN_KEY = 'mirath_cf_session_v1';
const QA_GUEST_TOKEN_KEY = 'mirath_qa_guest_session_v1';
const OFFLINE_QUEUE_KEY = 'mirath_offline_write_queue_v1';
let queueFlushPromise = null;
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
async function readOfflineQueue(){try{return JSON.parse((await AsyncStorage.getItem(OFFLINE_QUEUE_KEY))||'[]');}catch(_){return [];}}
async function writeOfflineQueue(items){await AsyncStorage.setItem(OFFLINE_QUEUE_KEY,JSON.stringify(items));}
function isNetworkFailure(error){return error instanceof TypeError || /network request failed|network error|failed to fetch|internet connection|offline/i.test(String(error?.message||''));}
async function flushOfflineWrites(){if(queueFlushPromise)return queueFlushPromise;queueFlushPromise=(async()=>{await loadSession();let queue=await readOfflineQueue();if(!currentUser)return {remaining:queue.length};while(true){const index=queue.findIndex(item=>item.uid===currentUser.uid);if(index<0)break;const item=queue[index];try{await api(item.path,{method:item.method,headers:{'X-Operation-Id':item.id},...(item.body===undefined?{}:{body:item.body})});queue.splice(index,1);await writeOfflineQueue(queue);}catch(error){if(isNetworkFailure(error))break;item.lastError=String(error?.message||error);item.attempts=(item.attempts||0)+1;queue[index]=item;await writeOfflineQueue(queue);break;}}return {remaining:queue.filter(item=>item.uid===currentUser.uid).length,totalPending:queue.length};})().finally(()=>{queueFlushPromise=null;});return queueFlushPromise;}
async function writeWithOfflineQueue(path,method,body){await loadSession();if((await readOfflineQueue()).length){await flushOfflineWrites();if((await readOfflineQueue()).some(item=>item.uid===currentUser?.uid)){const queuedId=`op_${Date.now()}_${Math.random().toString(36).slice(2,12)}`;const pending=await readOfflineQueue();pending.push({id:queuedId,uid:currentUser?.uid||'',path,method,body:body===undefined?undefined:JSON.stringify(body),createdAt:new Date().toISOString(),attempts:0});await writeOfflineQueue(pending);return {success:true,queuedOffline:true,operationId:queuedId};}}const id=`op_${Date.now()}_${Math.random().toString(36).slice(2,12)}`;try{return await api(path,{method,headers:{'X-Operation-Id':id},...(body===undefined?{}:{body:JSON.stringify(body)})});}catch(error){if(!isNetworkFailure(error))throw error;const queue=await readOfflineQueue();queue.push({id,uid:currentUser?.uid||'',path,method,body:body===undefined?undefined:JSON.stringify(body),createdAt:new Date().toISOString(),attempts:0});await writeOfflineQueue(queue);return {success:true,queuedOffline:true,operationId:id};}}
// آفلاین لیکنې یوازې د اپ د پرانیستلو یا د کاروونکي د لاسي تازه کولو پر مهال لېږل کېږي؛
// په شالید او هر ۳۰ ثانیو کې د سرور تکراري غوښتنې نه جوړېږي.
export async function getOfflineSyncStatus(){const q=await readOfflineQueue();return {pending:q.length,items:q.map(x=>({id:x.id,path:x.path,method:x.method,createdAt:x.createdAt,attempts:x.attempts||0,lastError:x.lastError||''}))};}
export async function retryOfflineSync(){return flushOfflineWrites();}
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

// Firebase-compatible auth exports used by App.js. These were missing from the
// Cloudflare client, so the login/register buttons attempted to call undefined.
export async function signInWithEmailAndPassword(_auth, email, password) {
  return authRequest('/v1/auth/login', email, password);
}
export async function createUserWithEmailAndPassword(_auth, email, password) {
  await loadSession();
  const result = await api('/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: String(email).trim().toLowerCase(), password })
  });
  return { user: null, pendingVerification: result.pendingVerification === true, email: result.email };
}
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
export function startAfter(snapshot) { const data=typeof snapshot?.data==='function'?snapshot.data():null; return { type:'startAfter', id:snapshot?.id || snapshot, ...(data&&typeof data==='object'?{value:data}: {}) }; }
export function query(ref, ...constraints) { const order=constraints.find(c=>c?.type==='orderBy'); const cursor=constraints.find(c=>c?.type==='startAfter'); if(order&&cursor?.value&&typeof cursor.value==='object'){ const field=String(order.field||''); const parts=field.split('.'); let v=cursor.value; for(const part of parts) v=v?.[part]; cursor.value=v; } return { ...ref, constraints }; }
function snapDoc(path, data) { const id = path.split('/').pop(); return { id, ref:{kind:'document',path}, exists:()=>data!==undefined&&data!==null, data:()=>data??undefined, get:(key)=>data?.[key] }; }
export async function getDoc(ref) { await loadSession(); const r=await api(`/v1/docs/${encodeURIComponent(ref.path)}`); return snapDoc(ref.path,r.exists?r.data:undefined); }
export async function getDocs(ref) { await loadSession(); const r=await api('/v1/query',{method:'POST',body:JSON.stringify({path:ref.path,constraints:ref.constraints||[]})}); const docs=(r.docs||[]).map(x=>snapDoc(x.path,x.data)); return {docs,empty:docs.length===0,size:docs.length,forEach:fn=>docs.forEach(fn)}; }
// Critical moderation records must be written to D1 immediately. Unlike ordinary
// metadata writes, they must never be reported as successful while only queued locally.
export async function setDocOnline(ref, data, options={}) {
  await loadSession();
  const payload = { data, merge: !!options.merge };
  return api(`/v1/docs/${encodeURIComponent(ref.path)}`, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
}

export async function setDoc(ref, data, options={}) {
  const payload = { data, merge: !!options.merge };
  // Media metadata must exist in D1 before the binary upload request reaches R2.
  // Do not place mediaAssets writes in the offline queue: the caller immediately
  // follows this write with /upload or /upload-multipart.
  if (String(ref?.path || '').startsWith('mediaAssets/')) {
    await loadSession();
    return api(`/v1/docs/${encodeURIComponent(ref.path)}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }
  return writeWithOfflineQueue(`/v1/docs/${encodeURIComponent(ref.path)}`,'PUT',payload);
}
export async function deleteDoc(ref) { return writeWithOfflineQueue(`/v1/docs/${encodeURIComponent(ref.path)}`,'DELETE'); }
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
  // دا Listener یوازې د کوچنیو اداري اسنادو (لکه userRoles/appConfig/courseEnrollments) لپاره دی؛
  // د درسونو live listener لرې شوی، نو لوی publishedLessons جدول په تکراري polling نه لوستل کېږي.
  read();
  const timer = setInterval(() => { if (active) read(); }, 6 * 60 * 60 * 1000);
  return () => { active = false; clearInterval(timer); };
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
export async function adminRequest(action, data = {}) { await loadSession(); return api(`/v1/admin/${encodeURIComponent(action)}`, { method:'POST', body:JSON.stringify(data || {}) }); }
export async function getMediaAuthHeaders() { await loadSession(); if(!token) await ensureScholarGuestSession(); return (token||guestToken) ? { Authorization: `Bearer ${token||guestToken}` } : {}; }

// د خصوصي پوښتنو او قیمتي کورسونو لپاره د اډمین له خوا ټاکل شوی آډیو مسیر.
export async function getScholarAudioOutputRoute(kind = 'premium') {
  await loadSession();
  const result = await api('/v1/call/getScholarQASettings', { method: 'POST', body: '{}' });
  const value = kind === 'qa' ? result.qaAudioOutputRoute : result.premiumAudioOutputRoute;
  return ['default','earpiece','speaker','bluetooth'].includes(value) ? value : (['default','earpiece','speaker','bluetooth'].includes(result.audioOutputRoute) ? result.audioOutputRoute : 'default');
}


// Server revision + append-only delta feed; does not download the full library.
export async function getPublishedLibraryRevision(){ await loadSession(); return api('/v1/sync/revision'); }
export async function getPublishedLessonDelta(after=0,limit=300){ await loadSession(); return api(`/v1/sync/published-delta?after=${encodeURIComponent(after)}&limit=${encodeURIComponent(limit)}`); }
export async function registerPushToken(tokenValue,platform='unknown'){ await loadSession(); return api('/v1/push/register',{method:'POST',body:JSON.stringify({token:tokenValue,platform})}); }
export async function unregisterPushToken(tokenValue){ await loadSession(); return api('/v1/push/unregister',{method:'POST',body:JSON.stringify({token:tokenValue})}); }


// د عامو منظور شوو درسونو سروري لټون؛ یوازې د کارن د Search تڼۍ په کېکاږلو اجرا کېږي.
export async function searchPublicLessons(fullTitle) {
  const q = String(fullTitle || '').trim();
  if (q.length < 2) return [];
  const result = await api(`/v1/library/search?q=${encodeURIComponent(q)}`);
  return Array.isArray(result.items) ? result.items : [];
}
