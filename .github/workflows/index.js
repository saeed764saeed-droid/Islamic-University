const cors = { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers':'Content-Type,Authorization,Range,If-Range,X-File-Size,X-Operation-Id', 'Access-Control-Expose-Headers':'Content-Length,Content-Range,Accept-Ranges,ETag', 'Access-Control-Max-Age':'86400' };
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json; charset=utf-8'}});
const htmlEscape=s=>String(s??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c]));
const enc=s=>new TextEncoder().encode(s);
function makeSixDigitCode(){const range=0x100000000,limit=range-(range%1000000);const word=new Uint32Array(1);do{crypto.getRandomValues(word);}while(word[0]>=limit);return String(word[0]%1000000).padStart(6,'0');}
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
async function hashPassword(password,salt){const key=await crypto.subtle.importKey('raw',enc(password),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc(salt),iterations:100000,hash:'SHA-256'},key,256);return b64u(bits);}
let _authSchemaReady=false; async function ensureAuthSchema(env){if(_authSchemaReady)return;await env.DB.prepare('CREATE TABLE IF NOT EXISTS email_verifications (email TEXT PRIMARY KEY COLLATE NOCASE, uid TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_sent_at INTEGER NOT NULL, created_at TEXT NOT NULL)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS otp_ip_limits (ip TEXT PRIMARY KEY, last_sent_at INTEGER NOT NULL)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS qa_guest_limits (ip TEXT PRIMARY KEY, last_submitted_at INTEGER NOT NULL)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS premium_course_access (course_id TEXT NOT NULL, uid TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE, max_plays INTEGER NOT NULL, play_count INTEGER NOT NULL DEFAULT 0, expires_at INTEGER, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(course_id,uid))').run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_premium_access_uid ON premium_course_access(uid,active)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS premium_play_events (id TEXT PRIMARY KEY, course_id TEXT NOT NULL, uid TEXT NOT NULL, email TEXT NOT NULL, lesson_id TEXT NOT NULL, media_id TEXT, played_at TEXT NOT NULL)').run();await env.DB.prepare(`CREATE TABLE IF NOT EXISTS approval_requests (id TEXT PRIMARY KEY, kind TEXT NOT NULL, actor_uid TEXT NOT NULL, actor_email TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT, decision_note TEXT)`).run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON approval_requests(status,created_at)').run();const cols=await env.DB.prepare('PRAGMA table_info(users)').all();if(!(cols.results||[]).some(c=>c.name==='email_verified')){try{await env.DB.prepare('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0').run();}catch(e){if(!/duplicate column/i.test(String(e?.message||e)))throw e;}}await env.DB.prepare(`CREATE TABLE IF NOT EXISTS temporary_staff (uid TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL, created_at TEXT NOT NULL)`).run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_temporary_staff_active ON temporary_staff(active)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS temporary_staff_login_limits (ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, window_started_at INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS qa_manual_refresh_limits (uid TEXT PRIMARY KEY, refreshed_at TEXT NOT NULL)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS qa_answer_downloads (question_id TEXT NOT NULL, uid TEXT NOT NULL, media_id TEXT NOT NULL, downloaded_at TEXT NOT NULL, PRIMARY KEY(question_id,uid,media_id))').run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_qa_answer_downloads_question_media ON qa_answer_downloads(question_id,media_id)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS bootstrap_lock (id INTEGER PRIMARY KEY CHECK(id=1), completed_at TEXT NOT NULL)').run();
// Additive read-optimization indexes. They do not modify or delete existing rows.
await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_documents_collection_updated ON documents(collection_name, updated_at DESC)').run();
await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_documents_collection_docid ON documents(collection_name, doc_id ASC)').run();
// Incremental public-library sync: append-only change log with delete tombstones.
await env.DB.prepare(`CREATE TABLE IF NOT EXISTS library_changes (change_id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, collection_name TEXT NOT NULL, doc_id TEXT NOT NULL, operation TEXT NOT NULL CHECK(operation IN ('insert','update','delete')), data TEXT, changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) )`).run();
await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_library_changes_collection_id ON library_changes(collection_name, change_id)').run();
await env.DB.prepare(`CREATE TABLE IF NOT EXISTS push_tokens (token TEXT PRIMARY KEY, uid TEXT NOT NULL, platform TEXT NOT NULL DEFAULT 'unknown', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`).run();
await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_push_tokens_active ON push_tokens(active, uid)').run();
// Triggers also capture writes made through batch statements, plus physical deletes.
await env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS trg_documents_change_insert AFTER INSERT ON documents BEGIN INSERT INTO library_changes(path,collection_name,doc_id,operation,data) VALUES(NEW.path,NEW.collection_name,NEW.doc_id,'insert',NEW.data); END`).run();
await env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS trg_documents_change_update AFTER UPDATE ON documents WHEN OLD.data <> NEW.data BEGIN INSERT INTO library_changes(path,collection_name,doc_id,operation,data) VALUES(NEW.path,NEW.collection_name,NEW.doc_id,'update',NEW.data); END`).run();
await env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS trg_documents_change_delete AFTER DELETE ON documents BEGIN INSERT INTO library_changes(path,collection_name,doc_id,operation,data) VALUES(OLD.path,OLD.collection_name,OLD.doc_id,'delete',OLD.data); END`).run();

await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_documents_collection_status_docid ON documents(collection_name, JSON_EXTRACT(data, '$.status'), doc_id ASC)").run();
await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_documents_collection_scope_status_docid ON documents(collection_name, JSON_EXTRACT(data, '$.scopeKey'), JSON_EXTRACT(data, '$.status'), doc_id ASC)").run();
await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_documents_sitta_lookup ON documents(collection_name, JSON_EXTRACT(data, '$.item.contentType'), JSON_EXTRACT(data, '$.item.sittaBookId'), JSON_EXTRACT(data, '$.item.sittaKitabName'), JSON_EXTRACT(data, '$.status'), doc_id ASC)").run();
_authSchemaReady=true;}
async function otpSignature(email,code,expiresAt,secret){const key=await crypto.subtle.importKey('raw',enc(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);const message=enc(`${email}|${code}|${expiresAt}`);return {key,message,signature:await crypto.subtle.sign('HMAC',key,message)};}
async function sendVerificationCode(env,email,code){if(!env.RESEND_API_KEY||!env.MAIL_FROM)return {ok:false,error:'د ایمیل خدمت تنظیمات نیمګړي دي. RESEND_API_KEY او MAIL_FROM برابر کړئ.'};const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:env.MAIL_FROM,to:[email],subject:'د میراث اسلام د حساب تایید',text:`ستاسو د میراث اسلام د حساب تایید کوډ: ${code}\nدا کوډ ۱۰ دقیقې اعتبار لري. که دا غوښتنه ستاسو نه وي، له پامه یې وغورځوئ.`,html:`<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.9"><h2>د میراث اسلام حساب تایید</h2><p>ستاسو د تایید شپږ عددي کوډ:</p><div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:12px;background:#f4f1e8;display:inline-block">${code}</div><p>دا کوډ ۱۰ دقیقې اعتبار لري. که دا غوښتنه ستاسو نه وي، له پامه یې وغورځوئ.</p></div>`})});const result=await response.json().catch(()=>({}));return response.ok?{ok:true}:{ok:false,error:result.message||'Gmail ته د تایید کوډ ونه لېږل شو.'};}
async function sign(payload,secret){const body=b64u(enc(JSON.stringify(payload)));const key=await crypto.subtle.importKey('raw',enc(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);const sig=await crypto.subtle.sign('HMAC',key,enc(body));return `${body}.${b64u(sig)}`;}
async function verify(token,secret){try{const [body,sig]=token.split('.');const key=await crypto.subtle.importKey('raw',enc(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);const ok=await crypto.subtle.verify('HMAC',key,unb64u(sig),enc(body));if(!ok)return null;const p=JSON.parse(new TextDecoder().decode(unb64u(body)));return p.exp>Date.now()/1000?p:null;}catch{return null;}}
async function body(req){try{return await req.json();}catch{return {};}}
function makeApprovalId(req){const supplied=String(req.headers.get('X-Operation-Id')||'');return /^[A-Za-z0-9_-]{8,100}$/.test(supplied)?supplied:`apr_${Date.now()}_${crypto.randomUUID().slice(0,12)}`;}
function cleanPath(path){const p=decodeURIComponent(path).replace(/^\/+|\/+$/g,'');if(!p||p.split('/').some(x=>!x||x==='.'||x==='..'))throw Error('Invalid document path');return p;}
async function userFor(req,env){const h=req.headers.get('Authorization')||'';const p=await verify(h.replace(/^Bearer\s+/i,''),env.AUTH_SECRET);if(!p)return null;if(p.guest===true&&String(p.sub||'').startsWith('guest_'))return {uid:p.sub,email:'',role:'guest',roleData:{guest:true}};if(p.temporaryStaff===true){const staff=await env.DB.prepare('SELECT uid,username,display_name,active FROM temporary_staff WHERE uid=?').bind(p.sub).first();if(!staff||Number(staff.active)!==1)return null;const roleData=await docGet(env,`userRoles/${p.sub}`)||{};return {uid:p.sub,email:'',username:staff.username,displayName:staff.display_name,role:roleData.active===false?'user':(roleData.role||'user'),roleData,temporaryStaff:true};}const account=await env.DB.prepare('SELECT email_verified FROM users WHERE uid=?').bind(p.sub).first();if(!account||Number(account.email_verified)!==1)return null;const roleData=await docGet(env,`userRoles/${p.sub}`)||{};return {uid:p.sub,email:p.email,role:roleData.active===false?'user':(roleData.role||'user'),roleData};}
const admin=u=>u&&['superadmin','admin'].includes(u.role);
const can=(u,permission)=>{if(!u||u.roleData?.active===false)return false;if(u.role==='superadmin')return true;const p=u.roleData?.permissions||{};return p[permission]===true;};
const canApproveChanges=u=>!!u&&(u.role==='superadmin'||(u.roleData?.active!==false&&u.roleData?.approvalAuthority===true));
async function docGet(env,path){const row=await env.DB.prepare('SELECT data FROM documents WHERE path=?').bind(path).first();return row?JSON.parse(row.data):null;}
function publicDocument(path,data){if(!data)return data;if(path.startsWith('formalCourses/')){const copy=JSON.parse(JSON.stringify(data));if(Array.isArray(copy.examQuestions))copy.examQuestions=copy.examQuestions.map(q=>{const item={...q};delete item.correctIndex;delete item.answer;delete item.explanationInternal;return item;});return copy;}return data;}
function resolveSentinels(value){if(Array.isArray(value))return value.map(resolveSentinels);if(value&&typeof value==='object'){if(value.__serverTimestamp)return value.value||new Date().toISOString();const out={};for(const [k,v] of Object.entries(value))out[k]=resolveSentinels(v);return out;}return value;}
async function logAction(env,u,action,target,details={}){const id=`log_${Date.now()}_${crypto.randomUUID().slice(0,8)}`;await docPut(env,`auditLogs/${id}`,{actorUid:u.uid,actorEmail:u.email,action,target,details,createdAt:new Date().toISOString()});}


function academicName(v){return String(v?.name??v??'').trim().slice(0,200);}
function mergeAcademicRows(...lists){
 let rows=[];
 for(const list of lists){
  const incoming=(Array.isArray(list)?list:[]).map(raw=>({raw,name:academicName(raw),src:typeof raw==='object'&&raw?raw:{}})).filter(x=>x.name);
  const incomingNames=incoming.map(x=>x.name),existingNames=rows.map(x=>academicName(x));
  // When one side renamed an item but its legacy child row has no stable ID,
  // retain the same positional identity instead of resurrecting the old name.
  const positionalRename=rows.length===incoming.length&&rows.every((old,index)=>{
   const oldName=academicName(old),newName=incomingNames[index];
   return oldName===newName||(!existingNames.includes(newName)&&!incomingNames.includes(oldName));
  });
  incoming.forEach((entry,index)=>{
   const {name,src}=entry;
   const id=String(src.id||'');
   let match=rows.findIndex(old=>(id&&String(old?.id||'')===id)||academicName(old)===name);
   if(match<0&&positionalRename)match=index;
   if(match<0){
    rows.push({...src,name,id:id||`academic-${encodeURIComponent(name)}`,
     children:mergeAcademicRows(src.children),books:mergeAcademicRows(src.books)});
    return;
   }
   const old=rows[match]||{};
   rows[match]={...src,...old,name:old.name||name,id:old.id||id||`academic-${encodeURIComponent(name)}`,
    children:mergeAcademicRows(old.children,src.children),books:mergeAcademicRows(old.books,src.books)};
  });
 }
 return rows;
}
function sameJson(a,b){return JSON.stringify(a??null)===JSON.stringify(b??null);}
// هره علمي ونه د یوه ثابت ID او منظم ترتیب سره ساتل کېږي؛ همدا ID د علمي برخې او د عالم د کتابتون ترمنځ شریکېږي.
function ensureAcademicRowIds(rows,prefix){
 // د نوم/ثابت ID له مخې duplicate roots او children د D1 په canonical tree کې یوځای کړه.
 const unique=mergeAcademicRows(Array.isArray(rows)?rows:[]);
 return unique.map((raw,index)=>{
  const src=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const name=academicName(raw);if(!name)return null;
  const id=String(src.id||`academic-${encodeURIComponent(prefix)}-${encodeURIComponent(name)}`).slice(0,240);
  return {...src,name,id,sortOrder:index,
   children:ensureAcademicRowIds(src.children,`${prefix}/${id}/child`),
   books:ensureAcademicRowIds(src.books,`${prefix}/${id}/book`)};
 }).filter(Boolean);
}
async function reconcileAcademicStructure(env, cfg, previous){
 cfg=cfg&&typeof cfg==='object'?cfg:{};
 previous=previous&&typeof previous==='object'?previous:{};
 const incomingFolder=cfg.folderAdmin?.sectionFolders||{};
 const priorFolder=previous.folderAdmin?.sectionFolders||{};
 const incomingTax=cfg.scholarTaxonomy||{};
 const priorTax=previous.scholarTaxonomy||{};
 const folderChanged=!sameJson(incomingFolder,priorFolder);
 const taxonomyChanged=!sameJson(incomingTax,priorTax);
 const sectionFolders={...incomingFolder};
 const taxonomy={...incomingTax};
 for(const scholar of (Array.isArray(cfg.scholarNames)?cfg.scholarNames:[])){if(scholar&&!taxonomy[scholar])taxonomy[scholar]={};}
 // نوي عالم ته د taxonomy تش/نوی ریکارډ جوړېدل باید د علمي برخې د حذف په توګه تعبیر نه شي.
 // یوازې هغه عالم د سرچینې په توګه حسابېږي چې پخوانی مرکزي ریکارډ یې موجود و او ونې یې واقعاً بدله شوې وي.
 const changedScholars=Object.keys(incomingTax).filter(name=>Object.prototype.hasOwnProperty.call(priorTax,name)&&!sameJson(incomingTax[name],priorTax[name]));
 const sections=new Set([...Object.keys(incomingFolder),...Object.values(incomingTax).flatMap(t=>Object.keys(t||{}))]);
 let changed=Object.keys(taxonomy).length!==Object.keys(incomingTax).length;
 for(const section of sections){
  let canonical=Array.isArray(sectionFolders[section])?sectionFolders[section]:[];
  if(taxonomyChanged&&!folderChanged){
   // د موجود عالم د ونې یو اړخیز بدلون علمي برخې ته بېرته لېږدول کېږي؛ د نوي عالم تشه ونه هېڅکله پخوانی جوړښت نه حذفوي.
   // که څو عالمان په یو وخت کې بدلون ولري، د دواړو خواوو ونې د ثابت ID/نوم له مخې یوځای کېږي.
   // د یوه عالم taxonomy کېدای شي زوړ/نیمګړی snapshot وي (لکه یوازې څلور فولډرونه).
   // د taxonomy بدلون باید د مرکزي علمي فولډرونو پاتې ریکارډونه هېڅکله حذف نه کړي؛
   // یوازې نوي/موجود نومونه او ماشومان له دواړو سرچینو سره یوځای کوو.
   canonical=mergeAcademicRows(canonical,...changedScholars.map(name=>taxonomy[name]?.[section]));
  } else if(folderChanged){
   // مرکزي فولډر ونه د rename/create/delete لپاره اصلي سرچینه ده؛ د عالم زوړ snapshot باید زاړه نومونه بېرته راونه ګرځوي.
   canonical=canonical.map((r,i)=>({...r,sortOrder:i}));
  } else {
   // Concurrent edits from both sides are merged by stable name/ID; no branch is silently overwritten.
   canonical=mergeAcademicRows(canonical,...Object.values(taxonomy).map(t=>t?.[section]));
  }
  canonical=ensureAcademicRowIds(canonical,section);
  if(!sameJson(sectionFolders[section],canonical)){sectionFolders[section]=canonical;changed=true;}
  for(const scholar of Object.keys(taxonomy)){
   const tree={...(taxonomy[scholar]||{})};
   const nextRows=canonical.map(row=>({...row}));
   if(!sameJson(tree[section],nextRows)){tree[section]=nextRows;taxonomy[scholar]=tree;changed=true;}
  }
 }
 if(!changed)return cfg;
 const next={...cfg,folderAdmin:{...(cfg.folderAdmin||{}),sectionFolders},scholarTaxonomy:taxonomy,
  academicStructureRevision:Number(cfg.academicStructureRevision||0)+1,academicStructureUpdatedAt:new Date().toISOString()};
 await env.DB.prepare('INSERT INTO documents(path,collection_name,doc_id,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at')
  .bind('appConfig/public','appConfig','public',JSON.stringify(next),new Date().toISOString()).run();
 return next;
}
async function sendLibraryPush(env, payload){
 try {
  const rows=await env.DB.prepare('SELECT token FROM push_tokens WHERE active=1').all();
  const tokens=(rows.results||[]).map(r=>r.token).filter(Boolean);
  for(let i=0;i<tokens.length;i+=100){
   const messages=tokens.slice(i,i+100).map(to=>({to,sound:'default',title:'میراث اسلام — نوی معلومات',body:String(payload.body||'په کتابتون کې نوي بدلونونه خپاره شول.').slice(0,160),data:{type:'library_delta',revision:payload.revision||0,lessonId:payload.lessonId||null}}));
   const response=await fetch('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(messages)});
   const result=await response.json().catch(()=>({}));
   const tickets=Array.isArray(result.data)?result.data:[];
   for(let j=0;j<tickets.length;j++) if(tickets[j]?.details?.error==='DeviceNotRegistered') await env.DB.prepare('UPDATE push_tokens SET active=0,updated_at=? WHERE token=?').bind(new Date().toISOString(),messages[j].to).run();
  }
 } catch(error){ console.warn('Expo push delivery skipped:',error?.message||error); }
}
async function docPut(env,path,data,merge=false){data=resolveSentinels(data);let next=data;const previous=(path.startsWith('publishedLessons/')||path==='appConfig/public')?await docGet(env,path):null;if(merge){const old=previous||await docGet(env,path);next={...(old||{}),...data};}await env.DB.prepare('INSERT INTO documents(path,collection_name,doc_id,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at').bind(path,path.split('/').slice(0,-1).join('/'),path.split('/').pop(),JSON.stringify(next),new Date().toISOString()).run();if(path==='appConfig/public')next=await reconcileAcademicStructure(env,next,previous);if(path.startsWith('publishedLessons/')&&next?.status==='approved'&&!next?.isPrivate&&!next?.isPremium&&!next?.item?.isPrivate&&!next?.item?.isPremium&&JSON.stringify(previous)!==JSON.stringify(next)){const rev=await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first();await sendLibraryPush(env,{revision:Number(rev?.revision||0),lessonId:path.split('/').pop(),body:'نوی درس یا تازه شوی درس په کتابتون کې خپور شو.'});}return next;}
function docUpsertStatement(env,path,data){
 const next=resolveSentinels(data);
 return env.DB.prepare('INSERT INTO documents(path,collection_name,doc_id,data,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at')
  .bind(path,path.split('/').slice(0,-1).join('/'),path.split('/').pop(),JSON.stringify(next),new Date().toISOString());
}
async function authorizeDocRead(u,path){const c=path.split('/')[0];if(c==='library_sync_v1')return can(u,'manageLibrary');if(c==='formalCourses'&&path.split('/').length===2){const course=await docGetForAuth(path);if(!course?.isPremium)return true;if(admin(u))return true;if(!u)return false;const grant=await _authEnv.DB.prepare('SELECT active,expires_at,max_plays,play_count FROM premium_course_access WHERE course_id=? AND uid=?').bind(path.split('/')[1],u.uid).first();return !!grant&&Number(grant.active)===1&&(!grant.expires_at||Number(grant.expires_at)>Date.now());}if(c==='publishedLessons'&&path.split('/').length===2){const pub=await docGetForAuth(path);if(!pub?.isPrivate&&!pub?.item?.isPrivate)return true;if(admin(u))return true;if(!u)return false;const courseId=pub.premiumCourseId||pub.item?.premiumCourseId;if(!courseId)return false;const grant=await _authEnv.DB.prepare('SELECT active,expires_at,max_plays,play_count FROM premium_course_access WHERE course_id=? AND uid=?').bind(courseId,u.uid).first();return !!grant&&Number(grant.active)===1&&(!grant.expires_at||Number(grant.expires_at)>Date.now())&&(Number(grant.max_plays)===-1||Number(grant.play_count)<Number(grant.max_plays));}if(c==='publishedLessons'&&path.split('/').length===1)return true;if(c==='appConfig')return true;if(c==='formalCourses'&&path.split('/').length===1)return true;if(!u)return false;if(c==='userRoles')return can(u,'manageUsers')||path===`userRoles/${u.uid}`;if(c==='courseEnrollments')return admin(u)||path.split('/').length===1||path.split('/').pop().startsWith(u.uid+'_');if(c==='auditLogs')return can(u,'viewAudit');if(c==='pendingLessons')return can(u,'review');if(c==='mediaAssets'){if(can(u,'manageAudio')||can(u,'upload'))return true;const d=await docGetForAuth(path);return d?.ownerUid===u.uid;}return admin(u);}
let _authEnv; async function docGetForAuth(path){if(!_authEnv)return null;return docGet(_authEnv,path);}
function folderRowName(row){return String(row?.name??row?.folderName??row?.title??row??'').trim();}
function folderRows(value){return Array.isArray(value)?value:(value&&typeof value==='object'?Object.entries(value).map(([name,row])=>row&&typeof row==='object'?{...row,name:folderRowName(row)||name}:{name}):[]);}
function compareFolderRows(oldValue,newValue,required){
 const oldRows=folderRows(oldValue),newRows=folderRows(newValue);
 const oldNames=oldRows.map(folderRowName).filter(Boolean),newNames=newRows.map(folderRowName).filter(Boolean);
 const oldSet=new Set(oldNames),newSet=new Set(newNames);
 const removed=oldNames.filter(name=>!newSet.has(name)),added=newNames.filter(name=>!oldSet.has(name));
 if(removed.length&&added.length){
  const oldById=new Map(oldRows.filter(x=>x&&typeof x==='object'&&x.id).map(x=>[String(x.id),x]));
  const newById=new Map(newRows.filter(x=>x&&typeof x==='object'&&x.id).map(x=>[String(x.id),x]));
  const idRenames=[...oldById.keys()].filter(id=>newById.has(id)&&folderRowName(oldById.get(id))!==folderRowName(newById.get(id)));
  const positionalRename=oldNames.length===newNames.length&&oldNames.every((name,index)=>name===newNames[index]||(!oldSet.has(newNames[index])&&!newSet.has(name)));
  if(idRenames.length||positionalRename)required.add('renameFolders');
  else {required.add('manageFolders');required.add('deleteFolders');}
 } else if(added.length)required.add('manageFolders');
 else if(removed.length)required.add('deleteFolders');
 const commonOld=oldNames.filter(name=>newSet.has(name)),commonNew=newNames.filter(name=>oldSet.has(name));
 const oldIds=oldRows.map(row=>String(row?.id||'')).filter(id=>id&&newRows.some(row=>String(row?.id||'')===id));
 const newIds=newRows.map(row=>String(row?.id||'')).filter(id=>id&&oldRows.some(row=>String(row?.id||'')===id));
 if(JSON.stringify(commonOld)!==JSON.stringify(commonNew)||JSON.stringify(oldIds)!==JSON.stringify(newIds))required.add('reorderFolders');
 if(!added.length&&!removed.length&&oldNames.length===newNames.length&&oldNames.some((name,index)=>name!==newNames[index])&&!required.has('renameFolders'))required.add('reorderFolders');
 const matched=[];
 for(const oldRow of oldRows){
  const oldName=folderRowName(oldRow),oldId=String(oldRow?.id||'');
  const nextRow=newRows.find(row=>(oldId&&String(row?.id||'')===oldId)||folderRowName(row)===oldName);
  if(nextRow)matched.push([oldRow,nextRow]);
 }
 for(const [oldRow,nextRow] of matched){
  if(folderRowName(oldRow)!==folderRowName(nextRow))required.add('renameFolders');
  compareFolderRows(oldRow?.children,nextRow?.children,required);
  compareFolderRows(oldRow?.books,nextRow?.books,required);
 }
}
function folderAdminRequiredPermissions(oldValue,newValue){
 const old=oldValue&&typeof oldValue==='object'?oldValue:{},next=newValue&&typeof newValue==='object'?newValue:{},required=new Set();
 const sections=new Set([...Object.keys(old.sectionFolders||{}),...Object.keys(next.sectionFolders||{})]);
 for(const section of sections)compareFolderRows(old.sectionFolders?.[section],next.sectionFolders?.[section],required);
 const quranKeys=new Set([...Object.keys(old.quranExtra||{}),...Object.keys(next.quranExtra||{})]);
 for(const key of quranKeys)compareFolderRows(old.quranExtra?.[key],next.quranExtra?.[key],required);
 compareFolderRows(old.allahNames,next.allahNames,required);
 if(!sameJson(old.sectionOrder,next.sectionOrder))required.add('reorderFolders');
 if(!sameJson(old.deletedFolders,next.deletedFolders)){
  const before=Array.isArray(old.deletedFolders)?old.deletedFolders:[],after=Array.isArray(next.deletedFolders)?next.deletedFolders:[];
  required.add(after.length>before.length?'deleteFolders':'manageFolders');
 }
 if(!required.size&&!sameJson(old,next))required.add('manageFolders');
 return [...required];
}
async function authorizeDocWrite(u,path,data,operation='PUT'){
 if(!u)return false;
 const c=path.split('/')[0];
 if(u.role==='superadmin')return true;
 if(c==='userRoles'||c==='auditLogs')return false;
 if(c==='appConfig'){if(path==='appConfig/rolePermissions')return false;if(!data||typeof data!=='object')return false;const checks=[];const allowedMeta=['updatedBy','updatedAt','folderAdminPermission'];for(const key of Object.keys(data)){if(key==='folderAdmin'){const current=await docGetForAuth(path)||{};const oldFolderAdmin=current.folderAdmin||{};const nextFolderAdmin=data.folderAdmin||{};if(!sameJson(oldFolderAdmin.emptyFolderVisibility,nextFolderAdmin.emptyFolderVisibility)&&u.role!=='superadmin')return false;const required=folderAdminRequiredPermissions(oldFolderAdmin,nextFolderAdmin);checks.push(required.length>0&&required.every(permission=>can(u,permission)));}else if(key==='homeDesign')checks.push(can(u,'editHomeDesign'));else if(key==='visualSettings')checks.push(can(u,'editSettings'));else if(key==='scholarNames'||key==='scholarTaxonomy')checks.push(can(u,'manageFolders'));else if(!allowedMeta.includes(key))return false;}return checks.length>0&&checks.every(Boolean);}
 if(c==='library_sync_v1')return can(u,'manageLibrary');
 if(c==='publishedLessons')return operation==='DELETE'?can(u,'deleteContent'):(can(u,'publish')||can(u,'editContent'));
 if(c==='formalCourses')return operation==='DELETE'?can(u,'deleteContent'):(can(u,'createContent')||can(u,'editContent'));
 if(c==='pendingLessons'){
   if(operation==='DELETE'&&!can(u,'deleteContent'))return false;
   if(operation!=='DELETE'&&!can(u,'createContent')&&!can(u,'editContent')&&!can(u,'review')&&!can(u,'upload')&&!can(u,'manageAudio'))return false;
   if(data?.ownerUid!==u.uid && !can(u,'editContent') && !can(u,'deleteContent') && !can(u,'review'))return false;
   if(['sectionAdmin','uploader'].includes(u.role)){
     const sk=u.roleData?.sectionKeys||[],fk=u.roleData?.folderKeys||[];
     if(!(sk.includes(data.section)||fk.includes(`${data.section}::${data.folder}`)))return false;
   }
   return true;
 }
 if(c==='mediaAssets'){
   if(operation==='DELETE'){const ownDraft=can(u,'upload')&&data?.ownerUid===u.uid&&['uploading','pending','rejected'].includes(data?.status);if(!can(u,'deleteContent')&&!can(u,'manageAudio')&&!ownDraft)return false;}
   else if(!can(u,'upload')&&!can(u,'manageAudio'))return false;
   if(!can(u,'manageAudio')&&!can(u,'deleteContent')&&data?.ownerUid!==u.uid)return false;
   if(['sectionAdmin','uploader'].includes(u.role)){
     const sk=u.roleData?.sectionKeys||[],fk=u.roleData?.folderKeys||[];
     if(!(sk.includes(data?.section)||fk.includes(`${data?.section}::${data?.folder}`)))return false;
   }
   return true;
 }
 if(c==='courseEnrollments')return !data?.uid||data.uid===u.uid;
 return false;
}
async function getRole(env,uid){const d=await docGet(env,`userRoles/${uid}`);return d?.active===false?'user':(d?.role||'user');}
async function issueSession(env,row){const role=await getRole(env,row.uid);const payload={sub:row.uid,email:row.email,role,exp:Math.floor(Date.now()/1000)+60*60*24*30};return {token:await sign(payload,env.AUTH_SECRET),user:{uid:row.uid,email:row.email,role,displayName:row.display_name||''}};}
async function authRoute(req,url,env){const path=url.pathname;if(path==='/v1/qa/guest-session'&&req.method==='POST'){if(!env.AUTH_SECRET||String(env.AUTH_SECRET).length<32)return json({error:'د سرور AUTH_SECRET نشته یا ډېر لنډ دی.'},503);const uid=`guest_${crypto.randomUUID()}`;const exp=Math.floor(Date.now()/1000)+60*60*24*30;return json({token:await sign({sub:uid,email:'',role:'guest',guest:true,exp},env.AUTH_SECRET),user:{uid,role:'guest',isGuest:true}},201);}if(!['/v1/auth/register','/v1/auth/verify-email','/v1/auth/resend-code','/v1/auth/login','/v1/auth/me'].includes(path))return null;if(!env.AUTH_SECRET||String(env.AUTH_SECRET).length<32)return json({error:'د سرور AUTH_SECRET نشته یا ډېر لنډ دی؛ په Cloudflare کې لږ تر لږه ۳۲ توري لرونکی پټ کلید برابر کړئ.'},503);const b=req.method==='GET'?{}:await body(req);
  if(path==='/v1/auth/register'&&req.method==='POST'){const email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||(password.length<8||password.length>128))return json({error:'معتبر ایمیل او له ۸ تر ۱۲۸ تورو پورې پاسورډ ولیکئ.'},400);const exists=await env.DB.prepare('SELECT uid FROM users WHERE email=?').bind(email).first();if(exists)return json({error:'دا ایمیل له مخکې ثبت شوی دی؛ د ننوتلو لاره وکاروئ.'},409);await env.DB.prepare('DELETE FROM email_verifications WHERE expires_at<?').bind(Date.now()).run();const pending=await env.DB.prepare('SELECT last_sent_at FROM email_verifications WHERE email=?').bind(email).first();if(pending&&Date.now()-Number(pending.last_sent_at)<60000)return json({error:'نوی کوډ یوازې له یوې دقیقې وروسته غوښتل کېدای شي.'},429);const ip=req.headers.get('CF-Connecting-IP')||'unknown';const ipLimit=await env.DB.prepare('SELECT last_sent_at FROM otp_ip_limits WHERE ip=?').bind(ip).first();if(ipLimit&&Date.now()-Number(ipLimit.last_sent_at)<30000)return json({error:'د امنیت لپاره له دې شبکې څخه هر ۳۰ ثانیو کې یوازې یو کوډ غوښتل کېدای شي.'},429);const code=makeSixDigitCode();const expiresAt=Date.now()+10*60*1000;const salt=b64u(crypto.getRandomValues(new Uint8Array(16)));const passwordHash=await hashPassword(password,salt);const sig=await otpSignature(email,code,expiresAt,env.AUTH_SECRET);const codeHash=b64u(sig.signature);const sent=await sendVerificationCode(env,email,code);if(!sent.ok)return json({error:sent.error},503);await env.DB.prepare('INSERT INTO otp_ip_limits(ip,last_sent_at) VALUES(?,?) ON CONFLICT(ip) DO UPDATE SET last_sent_at=excluded.last_sent_at').bind(ip,Date.now()).run();const uid=crypto.randomUUID();await env.DB.prepare('INSERT INTO email_verifications(email,uid,password_hash,password_salt,code_hash,expires_at,attempts,last_sent_at,created_at) VALUES(?,?,?,?,?,?,0,?,?) ON CONFLICT(email) DO UPDATE SET uid=excluded.uid,password_hash=excluded.password_hash,password_salt=excluded.password_salt,code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,last_sent_at=excluded.last_sent_at,created_at=excluded.created_at').bind(email,uid,passwordHash,salt,codeHash,expiresAt,Date.now(),new Date().toISOString()).run();return json({success:true,pendingVerification:true,email,expiresInSeconds:600},202);}
  if(path==='/v1/auth/resend-code'&&req.method==='POST'){const email=String(b.email||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:'معتبر ایمیل ولیکئ.'},400);const existingUser=await env.DB.prepare('SELECT uid FROM users WHERE email=?').bind(email).first();if(existingUser)return json({error:'دا ایمیل له مخکې تایید شوی حساب لري؛ د ننوتلو لاره وکاروئ.'},409);const pending=await env.DB.prepare('SELECT uid,password_hash,password_salt,last_sent_at FROM email_verifications WHERE email=?').bind(email).first();if(!pending)return json({error:'د دې ایمیل لپاره د تایید غوښتنه ونه موندل شوه؛ بیا حساب جوړ کړئ.'},404);if(Date.now()-Number(pending.last_sent_at)<60000)return json({error:'نوی کوډ یوازې له یوې دقیقې وروسته غوښتل کېدای شي.'},429);const ip=req.headers.get('CF-Connecting-IP')||'unknown';const ipLimit=await env.DB.prepare('SELECT last_sent_at FROM otp_ip_limits WHERE ip=?').bind(ip).first();if(ipLimit&&Date.now()-Number(ipLimit.last_sent_at)<30000)return json({error:'د امنیت لپاره له دې شبکې څخه هر ۳۰ ثانیو کې یوازې یو کوډ غوښتل کېدای شي.'},429);const code=makeSixDigitCode();const expiresAt=Date.now()+10*60*1000;const sig=await otpSignature(email,code,expiresAt,env.AUTH_SECRET);const sent=await sendVerificationCode(env,email,code);if(!sent.ok)return json({error:sent.error},503);await env.DB.prepare('INSERT INTO otp_ip_limits(ip,last_sent_at) VALUES(?,?) ON CONFLICT(ip) DO UPDATE SET last_sent_at=excluded.last_sent_at').bind(ip,Date.now()).run();await env.DB.prepare('UPDATE email_verifications SET code_hash=?,expires_at=?,attempts=0,last_sent_at=? WHERE email=?').bind(b64u(sig.signature),expiresAt,Date.now(),email).run();return json({success:true,expiresInSeconds:600});}
  if(path==='/v1/auth/verify-email'&&req.method==='POST'){const email=String(b.email||'').trim().toLowerCase(),code=String(b.code||'').trim();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\d{6}$/.test(code))return json({error:'ایمیل او شپږ عددي کوډ په سمه بڼه ولیکئ.'},400);const pending=await env.DB.prepare('SELECT * FROM email_verifications WHERE email=?').bind(email).first();if(!pending)return json({error:'د تایید غوښتنه ونه موندل شوه؛ بیا حساب جوړ کړئ.'},404);if(Date.now()>Number(pending.expires_at))return json({error:'د تایید کوډ وخت تېر شوی؛ نوی کوډ وغواړئ.'},410);if(Number(pending.attempts)>=5)return json({error:'پنځه ناسمې هڅې شوې؛ نوی کوډ وغواړئ.'},429);const sig=await otpSignature(email,code,Number(pending.expires_at),env.AUTH_SECRET);const valid=await crypto.subtle.verify('HMAC',sig.key,unb64u(pending.code_hash),sig.message);if(!valid){await env.DB.prepare('UPDATE email_verifications SET attempts=attempts+1 WHERE email=?').bind(email).run();return json({error:'شپږ عددي کوډ ناسم دی.'},401);}const exists=await env.DB.prepare('SELECT uid FROM users WHERE email=?').bind(email).first();if(exists){await env.DB.prepare('DELETE FROM email_verifications WHERE email=?').bind(email).run();return json({error:'دا ایمیل له مخکې ثبت شوی دی.'},409);}await env.DB.prepare('INSERT INTO users(uid,email,password_hash,password_salt,display_name,created_at,email_verified) VALUES(?,?,?,?,?,?,1)').bind(pending.uid,email,pending.password_hash,pending.password_salt,'',new Date().toISOString()).run();await docPut(env,`userRoles/${pending.uid}`,{uid:pending.uid,email,role:'user',active:true,emailVerified:true,createdAt:new Date().toISOString()});await env.DB.prepare('DELETE FROM email_verifications WHERE email=?').bind(email).run();const row={uid:pending.uid,email,display_name:''};return json(await issueSession(env,row),201);}
  if(path==='/v1/auth/login'&&req.method==='POST'){const email=String(b.email||'').trim().toLowerCase();let row=await env.DB.prepare('SELECT uid,email,password_hash,password_salt,display_name,email_verified FROM users WHERE email=?').bind(email).first();if(row){if(await hashPassword(String(b.password||''),row.password_salt)!==row.password_hash)return json({error:'ایمیل/کارن نوم یا پاسورډ ناسم دی.'},401);if(Number(row.email_verified)!==1)return json({error:'لومړی خپل Gmail د شپږ عددي کوډ له لارې تایید کړئ.'},403);return json(await issueSession(env,row));}const ip=req.headers.get('CF-Connecting-IP')||'unknown',limit=await env.DB.prepare('SELECT attempts,window_started_at,blocked_until FROM temporary_staff_login_limits WHERE ip=?').bind(ip).first();if(limit&&Number(limit.blocked_until)>Date.now())return json({error:'د امنیت لپاره ننوتل لنډمهاله بند دي؛ ۱۵ دقیقې وروسته بیا هڅه وکړئ.'},429);const staff=await env.DB.prepare('SELECT uid,username,display_name,password_hash,password_salt,active FROM temporary_staff WHERE username=? COLLATE NOCASE').bind(email).first();if(!staff||Number(staff.active)!==1||await hashPassword(String(b.password||''),staff.password_salt)!==staff.password_hash){const started=limit&&Date.now()-Number(limit.window_started_at)<15*60*1000?Number(limit.window_started_at):Date.now(),attempts=(limit&&started===Number(limit.window_started_at)?Number(limit.attempts):0)+1,blocked=attempts>=10?Date.now()+15*60*1000:0;await env.DB.prepare('INSERT INTO temporary_staff_login_limits(ip,attempts,window_started_at,blocked_until) VALUES(?,?,?,?) ON CONFLICT(ip) DO UPDATE SET attempts=excluded.attempts,window_started_at=excluded.window_started_at,blocked_until=excluded.blocked_until').bind(ip,attempts,started,blocked).run();return json({error:'ایمیل/کارن نوم یا پاسورډ ناسم دی.'},401);}await env.DB.prepare('DELETE FROM temporary_staff_login_limits WHERE ip=?').bind(ip).run();const role=await getRole(env,staff.uid);const payload={sub:staff.uid,email:'',role,temporaryStaff:true,exp:Math.floor(Date.now()/1000)+60*60*24*30};return json({token:await sign(payload,env.AUTH_SECRET),user:{uid:staff.uid,email:'',username:staff.username,displayName:staff.display_name,role,temporaryStaff:true}});}
  if(path==='/v1/auth/me'&&req.method==='GET'){const u=await userFor(req,env);if(!u)return json({error:'ناسته پای ته رسېدلې؛ بیا ننوتل وکړئ.'},401);if(u.temporaryStaff)return json({user:{uid:u.uid,email:'',username:u.username,display_name:u.displayName||'',role:u.role,temporaryStaff:true,emailVerified:true}});const row=await env.DB.prepare('SELECT uid,email,display_name,email_verified FROM users WHERE uid=?').bind(u.uid).first();return row&&Number(row.email_verified)===1?json({user:{...row,role:await getRole(env,u.uid),emailVerified:true}}):json({error:'حساب تایید شوی نه دی.'},403);}
  return null;}
function queryFieldPath(field) {
  if (field === '__name__') return null;
  const parts = String(field || '').split('.');
  if (!parts.length || parts.some(part => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part))) return null;
  return '$.' + parts.join('.');
}
function sqlValue(value) {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null || ['string', 'number'].includes(typeof value)) return value;
  return undefined;
}
async function queryDocs(req, env, u) {
  const b = await body(req);
  const path = cleanPath(b.path);
  if (!await authorizeDocRead(u, path)) return json({error:'اجازه نشته.'},403);
  if (['pendingLessons','mediaAssets'].includes(path.split('/')[0]) && !admin(u) ||
      path.split('/')[0] === 'auditLogs' && !can(u,'viewAudit')) return json({error:'اجازه نشته.'},403);

  const constraints = Array.isArray(b.constraints) ? b.constraints : [];
  let maxRows = 100;
  for (const c of constraints) {
    if (c?.type === 'limit') maxRows = Math.max(0, Math.min(1000, Number(c.count) || 0));
  }

  const predicates = ['collection_name = ?'];
  const bindings = [path];
  let allWherePushed = true;
  for (const c of constraints) {
    if (c?.type !== 'where') continue;
    const field = String(c.field || '');
    const isName = field === '__name__';
    const jsonPath = queryFieldPath(field);
    const value = sqlValue(c.value);
    // queryFieldPath() accepts identifier-only segments, so embedding this
    // generated JSON path is safe and lets SQLite match expression indexes.
    // Binding the JSON path as a parameter prevents SQLite from using those indexes.
    const column = isName ? 'doc_id' : (jsonPath ? `JSON_EXTRACT(data, '${jsonPath}')` : null);
    if (!column || (value === undefined && c.value !== null)) {
      allWherePushed = false;
      continue;
    }
    const args = [];
    switch (c.op) {
      case '==':
        if (c.value === null && !isName) {
          predicates.push(`JSON_TYPE(data, '${jsonPath}') = 'null'`);
        } else {
          predicates.push(`${column} = ?`);
          bindings.push(...args, value);
        }
        break;
      case '!=':
        if (isName) {
          predicates.push('doc_id != ?');
          bindings.push(value);
        } else if (c.value === null) {
          predicates.push(`(JSON_TYPE(data, '${jsonPath}') IS NULL OR JSON_TYPE(data, '${jsonPath}') <> 'null')`);
        } else {
          predicates.push(`(JSON_TYPE(data, '${jsonPath}') IS NULL OR JSON_TYPE(data, '${jsonPath}') = 'null' OR ${column} != ?)`);
          bindings.push(value);
        }
        break;
      case '>': case '>=': case '<': case '<=':
        if (value === null) { allWherePushed = false; break; }
        predicates.push(`${column} ${c.op} ?`);
        bindings.push(...args, value);
        break;
      case 'array-contains':
        if (isName || !jsonPath) { allWherePushed = false; break; }
        predicates.push('EXISTS (SELECT 1 FROM json_each(documents.data, ?) AS item WHERE item.value = ?)');
        bindings.push(jsonPath, value);
        break;
      default:
        allWherePushed = false;
    }
  }

  const order = constraints.find(c => c?.type === 'orderBy');
  const cursor = constraints.find(c => c?.type === 'startAfter');
  const nameOrdered = order?.field === '__name__';
  const orderJsonPath = order && !nameOrdered ? queryFieldPath(order.field) : null;
  const orderColumn = nameOrdered ? 'doc_id' : (orderJsonPath ? `JSON_EXTRACT(data, '${orderJsonPath}')` : 'updated_at');
  const direction = order?.direction === 'desc' ? 'DESC' : 'ASC';
  let cursorPushed = false;
  if (cursor && cursor.id !== undefined && cursor.id !== null && nameOrdered) {
    predicates.push(`doc_id ${direction === 'DESC' ? '<' : '>'} ?`);
    bindings.push(String(cursor.id)); cursorPushed = true;
  } else if (cursor && orderJsonPath && cursor.value !== null && cursor.value !== undefined && Object.prototype.hasOwnProperty.call(cursor,'value')) {
    const cmp = direction === 'DESC' ? '<' : '>';
    predicates.push(`(${orderColumn} ${cmp} ? OR (${orderColumn} = ? AND doc_id > ?))`);
    bindings.push(sqlValue(cursor.value),sqlValue(cursor.value),String(cursor.id||'')); cursorPushed = true;
  } else if (cursor) { allWherePushed = false; }

  const sqlOrder = nameOrdered
    ? ` ORDER BY doc_id ${direction}`
    : orderJsonPath ? ` ORDER BY ${orderColumn} ${direction}, doc_id ASC`
    : ' ORDER BY updated_at DESC';
  // Never scan/return 10,000 rows for an unsupported post-filter. Callers must paginate.
  const sqlLimit = ' LIMIT ?';
  bindings.push(maxRows);
  const sql = `SELECT path, data FROM documents WHERE ${predicates.join(' AND ')}${sqlOrder}${sqlLimit}`;
  const result = await env.DB.prepare(sql).bind(...bindings).all();
  let docs = (result.results || []).map(row => ({
    path: row.path,
    data: publicDocument(row.path, JSON.parse(row.data))
  }));

  if (path.split('/')[0] === 'courseEnrollments' && !admin(u)) {
    docs = docs.filter(doc => doc.data?.uid === u.uid);
  }
  for (const c of constraints) {
    if (c?.type === 'where') {
      docs = docs.filter(doc => {
        const value = c.field === '__name__' ? doc.path.split('/').pop() : doc.data?.[c.field];
        switch (c.op) {
          case '==': return value === c.value;
          case '!=': return value !== c.value;
          case '>': return value > c.value;
          case '>=': return value >= c.value;
          case '<': return value < c.value;
          case '<=': return value <= c.value;
          case 'array-contains': return Array.isArray(value) && value.includes(c.value);
          default: return false;
        }
      });
    } else if (c?.type === 'orderBy') {
      docs.sort((a, b) => {
        const x = c.field === '__name__' ? a.path.split('/').pop() : a.data?.[c.field];
        const y = c.field === '__name__' ? b.path.split('/').pop() : b.data?.[c.field];
        return (x > y ? 1 : x < y ? -1 : 0) * (c.direction === 'desc' ? -1 : 1);
      });
    } else if (c?.type === 'startAfter' && !cursorPushed) {
      const index = docs.findIndex(doc => doc.path.split('/').pop() === c.id);
      if (index >= 0) docs = docs.slice(index + 1);
    }
  }
  docs = docs.slice(0, maxRows);
  let visibleDocs=docs;
  // د عام درسونو په ټولګه کې خصوصي او قیمتي اسناد یوازې د فعالې اجازې لرونکو زده کوونکو ته ښکاره کېږي.
  if(path==='publishedLessons'&&!admin(u)){
   const grants=u?await env.DB.prepare('SELECT course_id,expires_at,max_plays,play_count FROM premium_course_access WHERE uid=? AND active=1').bind(u.uid).all():{results:[]};
   const allowed=new Set((grants.results||[]).filter(g=>(!g.expires_at||Number(g.expires_at)>Date.now())&&(Number(g.max_plays)===-1||Number(g.play_count)<Number(g.max_plays))).map(g=>String(g.course_id)));
   visibleDocs=docs.filter(d=>{
    const data=d.data||{},item=data.item||{};
    const protectedRow=!!(data.isPrivate||data.isPremium||item.isPrivate||item.isPremium);
    if(!protectedRow)return true;
    const courseId=String(data.premiumCourseId||item.premiumCourseId||'');
    return !!u&&!!courseId&&allowed.has(courseId);
   });
  }
  if(path==='formalCourses'&&!admin(u)){
   const grants=u?await env.DB.prepare('SELECT course_id,expires_at,max_plays,play_count FROM premium_course_access WHERE uid=? AND active=1').bind(u.uid).all():{results:[]};
   const allowed=new Set((grants.results||[]).filter(g=>(!g.expires_at||Number(g.expires_at)>Date.now())&&(Number(g.max_plays)===-1||Number(g.play_count)<Number(g.max_plays))).map(g=>String(g.course_id)));
   visibleDocs=docs.filter(d=>!d.data?.isPremium||(!!u&&allowed.has(String(d.path.split('/').pop()))));
  }
  return json({docs:visibleDocs});
}
async function approvalFingerprint(value){const bytes=enc(JSON.stringify(value??null));const digest=await crypto.subtle.digest('SHA-256',bytes);return b64u(digest);}
async function approvalState(env,kind,payload){
 if(kind==='document')return docGet(env,payload.path);
 if(kind==='r2-delete')return docGet(env,`mediaAssets/${payload.mediaId}`);
 if(kind==='call'){
  if(payload.name==='setScholarAnswerPublication')return docGet(env,`scholarQuestions/${String(payload.body?.questionId||'')}`); if(payload.name==='savePremiumArchiveCourse'){const ids=Array.isArray(payload.body?.mediaIds)?payload.body.mediaIds.map(String):[];const out=[];for(const mediaId of ids){const data=await docGet(env,`mediaAssets/${mediaId}`);out.push({mediaId,data:data||null});}return out;}
  if(payload.name==='setScholarQASettings')return docGet(env,'appConfig/scholarQASettings');
  return null;
 }
 if(kind==='admin'){
  const {action,body={}}=payload;
  if(['updatePendingLesson','reviewPendingLesson'].includes(action))return docGet(env,`pendingLessons/${String(body.lessonId||'')}`);
  if(action==='softDeletePublishedLesson')return docGet(env,`publishedLessons/${String(body.lessonId||'')}`);
  if(action==='movePublishedLessons'){const ids=[...new Set((Array.isArray(body.lessonIds)?body.lessonIds:[]).map(String))].slice(0,100);const out=[];for(const id of ids){const data=await docGet(env,`publishedLessons/${id}`);out.push({id,data:data||null});}return out;} if(['copyPublishedLessons','reusePublishedLessons','softDeletePublishedLessons'].includes(action)){const ids=[...new Set((Array.isArray(body.lessonIds)?body.lessonIds:[]).map(String))].slice(0,100);const out=[];for(const id of ids){const data=await docGet(env,`publishedLessons/${id}`);out.push({id,data:data||null});}return out;}
  if(['restoreDeletedLesson','hardDeleteDeletedLesson'].includes(action))return docGet(env,`deletedLessons/${String(body.lessonId||'')}`);
  if(action==='reorderPublishedLessons'){
   const rows=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='publishedLessons' ORDER BY path").all();
   return (rows.results||[]).map(r=>({path:r.path,data:JSON.parse(r.data)})).filter(x=>{const i=x.data.item||{};return i.section===body.section&&i.folder===body.folder&&(i.folderParent||'')===(body.folderParent||'')}).map(x=>({path:x.path,sortOrder:x.data.sortOrder??x.data.item?.sortOrder??null,folderSortOrder:x.data.folderSortOrder??x.data.item?.folderSortOrder??null}));
  }
  if(action==='copyPublishedLessons'){
  if(!can(u,'editContent')||!can(u,'createContent'))return json({error:'د درسونو د کاپي کولو اجازه نشته.'},403);
  const ids=[...new Set((Array.isArray(b.lessonIds)?b.lessonIds:[]).map(x=>String(x||'').trim()).filter(x=>x&&!x.includes('/')))].slice(0,100);
  if(!ids.length)return json({error:'د کاپي لپاره درسونه وټاکئ.'},400);
  const copies=[];
  for(const id of ids){
   const published=await docGet(env,`publishedLessons/${id}`);
   if(!published)return json({error:`درس ونه موندل شو: ${id}`},404);
   const item=published.item||{};
   if(published.isPrivate||published.isPremium||item.isPrivate||item.isPremium||item.premiumOnly||item.premiumCourseId)return json({error:'خصوصي او قیمتي درسونه د دې عام کاپي له لارې نه شي کاپي کېدای.'},403);
   const copyId=crypto.randomUUID().replace(/-/g,'');
   const now=new Date().toISOString();
   const copyItem={...item,id:copyId,title:`${String(item.title||'درس')} (کاپي)`,createdAt:now,updatedAt:now,copiedFromLessonId:id,copiedAt:now,copiedBy:u.uid};
   const copyDoc={...published,item:copyItem,createdAt:now,updatedAt:now,copiedFromLessonId:id,copiedBy:u.uid,status:'approved'};
   copies.push(docUpsertStatement(env,`publishedLessons/${copyId}`,copyDoc));
  }
  await env.DB.batch(copies);
  await sendLibraryPush(env,{revision:Number((await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first())?.revision||0),body:'نوي درسونه په کتابتون کې اضافه شول.'});
  await logAction(env,u,'published_lessons_bulk_copied','batch',{lessonIds:ids,count:copies.length});
  return json({success:true,copied:copies.length});
 }
 if(action==='reusePublishedLessons'){
  if(!can(u,'editContent')||!can(u,'createContent'))return json({error:'د درسونو د دوهم استعمال اجازه نشته.'},403);
  const ids=[...new Set((Array.isArray(b.lessonIds)?b.lessonIds:[]).map(x=>String(x||'').trim()).filter(x=>x&&!x.includes('/')))].slice(0,100);
  const targetSection=String(b.targetSection||'').trim().slice(0,200),targetFolder=String(b.targetFolder||'').trim().slice(0,200),targetFolderParent=String(b.targetFolderParent||'').trim().slice(0,200);
  if(!ids.length||!targetSection||!targetFolder)return json({error:'درسونه او د دوهم استعمال موخه په سمه توګه وټاکئ.'},400);
  const writes=[],now=new Date().toISOString();
  for(const id of ids){
   const published=await docGet(env,`publishedLessons/${id}`);
   if(!published)return json({error:`درس ونه موندل شو: ${id}`},404);
   const item=published.item||{};
   if(published.isPrivate||published.isPremium||item.isPrivate||item.isPremium||item.premiumOnly||item.premiumCourseId)return json({error:'خصوصي او قیمتي کورسونه د عام دوهم استعمال له لارې نه شي کارېدلی.'},403);
   const reuseId=crypto.randomUUID().replace(/-/g,'');
   const reusedItem={...item,id:reuseId,section:targetSection,folder:targetFolder,folderParent:targetFolderParent,reusedFromLessonId:id,reusedAt:now,reusedBy:u.uid,createdAt:now,updatedAt:now};
   const reusedDoc={...published,id:reuseId,item:reusedItem,section:targetSection,folder:targetFolder,folderParent:targetFolderParent,reusedFromLessonId:id,reusedBy:u.uid,createdAt:now,updatedAt:now,status:'approved'};
   writes.push(docUpsertStatement(env,`publishedLessons/${reuseId}`,reusedDoc));
  }
  for(let i=0;i<writes.length;i+=50)await env.DB.batch(writes.slice(i,i+50));
  await sendLibraryPush(env,{revision:Number((await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first())?.revision||0),body:'درسونه په نوو فولډرونو کې هم خپاره شول.'});
  await logAction(env,u,'published_lessons_bulk_reused','batch',{lessonIds:ids,targetSection,targetFolder,targetFolderParent,count:writes.length,mediaReused:true});
  return json({success:true,reused:writes.length,targetSection,targetFolder,targetFolderParent,mediaReused:true});
 }
 if(action==='softDeletePublishedLessons'){
  if(!can(u,'deleteContent'))return json({error:'د ډله‌ییز حذف اجازه نشته.'},403);
  const ids=[...new Set((Array.isArray(b.lessonIds)?b.lessonIds:[]).map(x=>String(x||'').trim()).filter(x=>x&&!x.includes('/')))].slice(0,100);
  if(!ids.length)return json({error:'د حذف لپاره درسونه وټاکئ.'},400);
  const now=new Date().toISOString(),updates=[],deletes=[];
  for(const id of ids){
   const path=`publishedLessons/${id}`,pub=await docGet(env,path);
   if(!pub)return json({error:`درس ونه موندل شو: ${id}`},404);
   const item=pub.item||{};
   if(pub.isPrivate||pub.isPremium||item.isPrivate||item.isPremium||item.premiumOnly||item.premiumCourseId)return json({error:'خصوصي او قیمتي درسونه د دې عام ډله‌ییز حذف له لارې نه حذفېږي.'},403);
   updates.push(docUpsertStatement(env,`deletedLessons/${id}`,{...pub,deletedAt:now,deletedBy:u.uid,deletedByEmail:u.email,originalStatus:pub.status||'approved',bulkDeleted:true}));
   deletes.push(env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path));
  }
  for(let i=0;i<updates.length;i+=50)await env.DB.batch([...updates.slice(i,i+50),...deletes.slice(i,i+50)]);
  await sendLibraryPush(env,{revision:Number((await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first())?.revision||0),body:'له عام کتابتون څخه ځینې درسونه لرې شول.'});
  await logAction(env,u,'published_lessons_bulk_soft_deleted','batch',{lessonIds:ids,count:ids.length,mediaRetained:true});
  return json({success:true,deleted:ids.length,mediaRetained:true});
 }
 if(action==='updateScholarFolders'){
   const out={config:await docGet(env,'appConfig/public')};
   for(const c of ['publishedLessons','pendingLessons','deletedLessons']){const rows=await env.DB.prepare('SELECT path,data FROM documents WHERE collection_name=? ORDER BY path').bind(c).all();out[c]=(rows.results||[]).map(r=>({path:r.path,data:JSON.parse(r.data)}));}
   return out;
  }
 }
 return null;
}
function adminMutationAuthorized(action,u,b){if(!u)return false;switch(action){case 'softDeletePublishedLesson':case 'restoreDeletedLesson':case 'hardDeleteDeletedLesson':return can(u,'deleteContent');case 'reorderPublishedLessons':return can(u,'editContent')||can(u,'publish');case 'movePublishedLessons':return can(u,'editContent');case 'copyPublishedLessons':case 'reusePublishedLessons':return can(u,'editContent')&&can(u,'createContent');case 'softDeletePublishedLessons':return can(u,'deleteContent');case 'updateScholarFolders':return (b.mode==='rename'&&can(u,'renameFolders'))||(b.mode==='reorder'&&can(u,'reorderFolders'))||(b.mode==='delete'&&can(u,'deleteFolders'))||(b.mode==='sync'&&can(u,'manageFolders'));case 'syncAcademicStructure':return can(u,'manageFolders');case 'updatePendingLesson':return can(u,'review');case 'reviewPendingLesson':return can(u,'review')||(admin(u)&&can(u,'publish'));default:return false;}}
async function adminRoute(req,url,env,u,internal={}){const action=decodeURIComponent(url.pathname.split('/').pop());const b=await body(req);const approvalActions=['softDeletePublishedLesson','restoreDeletedLesson','hardDeleteDeletedLesson','reorderPublishedLessons','movePublishedLessons','copyPublishedLessons','reusePublishedLessons','softDeletePublishedLessons','updateScholarFolders','syncAcademicStructure','updatePendingLesson','reviewPendingLesson'];const readActions=['listDeletedLessons','listPendingLessons','listUserRoles','getRolePermissionMatrix','listApprovalRequests','getAcademicStructure'];const reviewer=can(u,'review');
 if(action==='getCloudflareUsage'){
  if(!u||u.role!=='superadmin')return json({error:'د Cloudflare د مصرف معلومات یوازې ستر اډمین لیدلای شي.'},403);
  if(!env.CF_ACCOUNT_ID||!env.CF_ANALYTICS_TOKEN)return json({error:'په Worker کې CF_ACCOUNT_ID او CF_ANALYTICS_TOKEN Secrets برابر کړئ.'},503);
  const now=new Date(),day=now.toISOString().slice(0,10),start=`${day}T00:00:00.000Z`,end=`${day}T23:59:59.999Z`;
  const query=`query Usage($accountTag:String!,$dateStart:Date!,$dateEnd:Date!,$datetimeStart:Time!,$datetimeEnd:Time!){
   viewer{accounts(filter:{accountTag:$accountTag}){
    workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:$datetimeStart,datetime_leq:$datetimeEnd}){sum{requests}}
    d1AnalyticsAdaptiveGroups(limit:10000,filter:{date_geq:$dateStart,date_leq:$dateEnd}){sum{rowsRead rowsWritten}}
    d1StorageAdaptiveGroups(limit:10000,filter:{date_geq:$dateStart,date_leq:$dateEnd}){max{databaseSizeBytes} dimensions{databaseId}}
   }}
  }`;
  const response=await fetch('https://api.cloudflare.com/client/v4/graphql',{method:'POST',headers:{Authorization:`Bearer ${env.CF_ANALYTICS_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify({query,variables:{accountTag:env.CF_ACCOUNT_ID,dateStart:day,dateEnd:day,datetimeStart:start,datetimeEnd:end}})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok||payload.errors?.length||!payload.data?.viewer?.accounts?.[0])return json({error:'د Cloudflare Analytics معلومات ترلاسه نه شول.',detail:payload.errors?.[0]?.message||`HTTP ${response.status}`},502);
  const account=payload.data.viewer.accounts[0],sumRows=(rows,key)=>rows.reduce((total,row)=>total+Number(row?.sum?.[key]||0),0);
  const workerRequests=(account.workersInvocationsAdaptive||[]).reduce((total,row)=>total+Number(row?.sum?.requests||0),0);
  const d1RowsRead=sumRows(account.d1AnalyticsAdaptiveGroups||[],'rowsRead'),d1RowsWritten=sumRows(account.d1AnalyticsAdaptiveGroups||[],'rowsWritten');
  const storageByDb=new Map();for(const row of account.d1StorageAdaptiveGroups||[]){const id=String(row?.dimensions?.databaseId||'unknown');storageByDb.set(id,Math.max(storageByDb.get(id)||0,Number(row?.max?.databaseSizeBytes||0)));}
  const d1StorageBytes=[...storageByDb.values()].reduce((a,b)=>a+b,0);
  const metric=(used,limit)=>({used,limit,remaining:Math.max(0,limit-used),percent:Math.min(100,Number((used/limit*100).toFixed(2)))});
  return json({dateUtc:day,approximate:true,workersRequests:metric(workerRequests,100000),d1RowsRead:metric(d1RowsRead,5000000),d1RowsWritten:metric(d1RowsWritten,100000),d1Storage:metric(d1StorageBytes,5*1024*1024*1024),note:'Workers او D1 Analytics ځینې شمېرې د Cloudflare د Analytics د نمونې/ځنډ له امله اټکلي کېدای شي.'});
 }
 if(['approveChange','rejectChange'].includes(action)){if(!u||!canApproveChanges(u))return json({error:'د بدلون د منظورۍ صلاحیت نه لرئ.'},403);const id=String(b.id||'');if(!id)return json({error:'د غوښتنې پېژندپاڼه نشته.'},400);const row=await env.DB.prepare(`SELECT * FROM approval_requests WHERE id=? AND status='pending'`).bind(id).first();if(!row)return json({error:'دا غوښتنه ونه موندل شوه یا مخکې پرېکړه شوې ده.'},404);if(u.role!=='superadmin'&&u.uid===row.actor_uid)return json({error:'استازی د خپل ثبت کړي بدلون د منظورۍ اجازه نه لري.'},403);if(action==='rejectChange'){await env.DB.prepare(`UPDATE approval_requests SET status='rejected',decided_at=?,decided_by=?,decision_note=? WHERE id=? AND status='pending'`).bind(new Date().toISOString(),u.uid,String(b.note||''),id).run();await logAction(env,u,'approval_rejected',id,{actorUid:row.actor_uid,note:String(b.note||'')});return json({success:true,status:'rejected'});}const payload=JSON.parse(row.payload);if(payload.baseHash){const currentState=await approvalState(env,row.kind,payload);const currentHash=await approvalFingerprint(currentState);if(currentHash!==payload.baseHash)return json({error:'د دې غوښتنې له ثبت وروسته هماغه معلومات بل چا بدل کړي دي. دا غوښتنه pending پاتې ده؛ د شخړې له حل او بیاکتنې پرته نه تطبیقېږي.'},409);}const actorRole=await docGet(env,`userRoles/${row.actor_uid}`)||{};let account=await env.DB.prepare('SELECT email FROM users WHERE uid=?').bind(row.actor_uid).first();if(!account){const tempAccount=await env.DB.prepare('SELECT username AS email,active FROM temporary_staff WHERE uid=?').bind(row.actor_uid).first();if(tempAccount&&Number(tempAccount.active)===1)account=tempAccount;}if(!account||actorRole.active===false)return json({error:'د غوښتونکي حساب بند یا حذف شوی؛ غوښتنه نه شي منظورېدای.'},403);const actor={uid:row.actor_uid,email:row.actor_email||account?.email||'',role:actorRole.active===false?'user':(actorRole.role||'user'),roleData:actorRole};let result;if(row.kind==='r2-delete'){const asset=await docGet(env,`mediaAssets/${payload.mediaId}`);if(!asset||(!can(actor,'deleteContent')&&!can(actor,'manageAudio')))return json({error:'د اصلي غوښتونکي د حذف صلاحیت نور معتبر نه دی.'},403);await env.MY_BUCKET.delete(`media/${payload.mediaId}`);await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(`mediaAssets/${payload.mediaId}`).run();result={success:true};}else if(row.kind==='document'){const {path,data,operation,merge}=payload;if(!await authorizeDocWrite(actor,path,data,operation))return json({error:'د اصلي غوښتونکي صلاحیت نور معتبر نه دی؛ غوښتنه نه شي منظورېدای.'},403);if(operation==='DELETE'){const existing=await docGet(env,path);if(!existing)return json({error:'اصلي سند نور موجود نه دی.'},409);await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path).run();}else await docPut(env,path,data||{},!!merge);result={success:true};}else if(row.kind==='call'){const replayReq=new Request(`https://internal/v1/call/${encodeURIComponent(payload.name)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload.body||{})});result=await formalCall(replayReq,new URL(replayReq.url),env,actor,{skipApproval:true});if(!result.ok)return json({error:'د بدلون اجرا ناکامه شوه؛ غوښتنه pending پاتې شوه.'},409);}else if(row.kind==='admin'){const replayReq=new Request(`https://internal/admin/${encodeURIComponent(payload.action)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload.body||{})});result=await adminRoute(replayReq,new URL(replayReq.url),env,actor,{skipApproval:true});if(!result.ok)return json({error:'د بدلون اجرا ناکامه شوه؛ غوښتنه pending پاتې شوه.'},409);}else return json({error:'د غوښتنې ډول نه پېژندل کېږي.'},400);await env.DB.prepare(`UPDATE approval_requests SET status='approved',decided_at=?,decided_by=? WHERE id=? AND status='pending'`).bind(new Date().toISOString(),u.uid,id).run();await logAction(env,u,'approval_approved',id,{actorUid:row.actor_uid,kind:row.kind});return json({success:true,status:'approved'});}
 if(action==='listApprovalRequests'){if(!u||!canApproveChanges(u))return json({error:'د منظورۍ کتلو صلاحیت نه لرئ.'},403);const rows=await env.DB.prepare(`SELECT id,kind,actor_uid,actor_email,payload,status,created_at FROM approval_requests WHERE status='pending' ORDER BY created_at ASC LIMIT 500`).all();return json({requests:(rows.results||[]).map(r=>({id:r.id,kind:r.kind,actorUid:r.actor_uid,actorEmail:r.actor_email,payload:JSON.parse(r.payload),createdAt:r.created_at}))});}
 if(action==='setApprovalDelegate'){if(!u||u.role!=='superadmin')return json({error:'یوازې ستر اډمین استازی ټاکلی شي.'},403);const uid=String(b.uid||'');if(!uid||uid===u.uid)return json({error:'د استازي حساب ناسم دی.'},400);const p=`userRoles/${uid}`,d=await docGet(env,p);if(!d)return json({error:'کارن ونه موندل شو.'},404);await docPut(env,p,{...d,approvalAuthority:b.enabled===true,approvalAuthorityUpdatedAt:new Date().toISOString(),approvalAuthorityUpdatedBy:u.uid});await logAction(env,u,'approval_delegate_changed',uid,{enabled:b.enabled===true});return json({success:true,approvalAuthority:b.enabled===true});}
 if(!internal.skipApproval&&u&&u.role!=='superadmin'&&approvalActions.includes(action)){if(!await adminMutationAuthorized(action,u,b))return json({error:'د دې بدلون د غوښتلو صلاحیت نه لرئ.'},403);const id=makeApprovalId(req);await env.DB.prepare(`INSERT OR IGNORE INTO approval_requests(id,kind,actor_uid,actor_email,payload,status,created_at) VALUES(?,?,?,?,?,'pending',?)`).bind(id,'admin',u.uid,u.email,JSON.stringify({action,body:b,baseHash:await approvalFingerprint(await approvalState(env,'admin',{action,body:b}))}),new Date().toISOString()).run();await logAction(env,u,'approval_requested',id,{action});return json({success:true,queued:true,approvalId:id,message:'بدلون د منظورۍ لپاره ثبت شو؛ تر منظورۍ مخکې کاروونکو ته نه ښکاري.'},202);}
 if(!reviewer&&!(action==='reviewPendingLesson'&&admin(u)&&can(u,'publish'))&&!['listDeletedLessons','softDeletePublishedLesson','restoreDeletedLesson','hardDeleteDeletedLesson','reorderPublishedLessons','movePublishedLessons','copyPublishedLessons','reusePublishedLessons','softDeletePublishedLessons','updateScholarFolders','syncAcademicStructure','getAcademicStructure','updatePendingLesson','listApprovalRequests','getCloudflareUsage','createTemporaryStaff','setTemporaryStaffStatus','setTemporaryStaffRole'].includes(action))return json({error:'دا کار یوازې د کتونکي/اډمین صلاحیت لري.'},403);if(action==='getCloudflareUsage'&&(!u||u.role!=='superadmin'))return json({error:'یوازې ستر اډمین.'},403);if(['listUserRoles','setUserRoleStatus','setUserRoleByEmail','getRolePermissionMatrix','setRolePermissionMatrix','createTemporaryStaff','setTemporaryStaffStatus','setTemporaryStaffRole'].includes(action)&&(!u||u.role!=='superadmin'))return json({error:'دا صلاحیت یوازې ستر اډمین لري.'},403);
 if(action==='getAcademicStructure'){const data=await docGet(env,'appConfig/academicStructure');return json({structure:data||{sections:[],scholarFolders:{},revision:0},revision:Number(data?.revision||0)});}
 if(action==='syncAcademicStructure'){
  if(!can(u,'manageFolders'))return json({error:'د علمي جوړښت د همغږۍ اجازه نشته.'},403);
  const sections=Array.isArray(b.sections)?b.sections:[],scholarFolders=b.scholarFolders&&typeof b.scholarFolders==='object'?b.scholarFolders:{};
  if(sections.length>100||Object.keys(scholarFolders).length>500)return json({error:'د علمي جوړښت اندازه له ټاکلي حد لوړه ده.'},400);
  const cleanSections=sections.map((x,i)=>({id:String(x.id||`section-${i}`).slice(0,160),name:String(x.name||'').trim().slice(0,200),sortOrder:i,folders:Array.isArray(x.folders)?x.folders.slice(0,300).map((f,j)=>({id:String(f.id||`${x.id||i}-folder-${j}`).slice(0,160),name:String(f.name||'').trim().slice(0,200),sortOrder:j,books:Array.isArray(f.books)?f.books.slice(0,500).map((book,k)=>({id:String(book.id||`${f.id||j}-book-${k}`).slice(0,160),name:String(book.name||'').trim().slice(0,200),sortOrder:k})):[]})):[]})).filter(x=>x.name);
  const current=await docGet(env,'appConfig/academicStructure')||{revision:0,history:[]};const expected=Number(b.expectedRevision??current.revision??0);if(expected!==Number(current.revision||0))return json({error:'علمي جوړښت د بل مدیر له خوا بدل شوی؛ تازه لېست واخلئ او بدلون بیاکتنه کړئ.',conflict:true,currentRevision:Number(current.revision||0)},409);
  const now=new Date().toISOString(),next={sections:cleanSections,scholarFolders,revision:Number(current.revision||0)+1,updatedAt:now,updatedBy:u.uid,history:[...(current.history||[]),{revision:Number(current.revision||0)+1,by:u.uid,at:now,sectionCount:cleanSections.length}].slice(-100)};
  await docPut(env,'appConfig/academicStructure',next);await logAction(env,u,'academic_structure_synced','academicStructure',{revision:next.revision,sections:cleanSections.length,scholarCount:Object.keys(scholarFolders).length});return json({success:true,revision:next.revision,structure:next});
 }
 if(action==='listDeletedLessons'){if(!can(u,'deleteContent'))return json({error:'د حذف شوو درسونو د کتنې اجازه نشته.'},403);const rows=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='deletedLessons' ORDER BY updated_at DESC LIMIT 500").all();return json({items:(rows.results||[]).map(r=>({id:r.path.split('/').pop(),...JSON.parse(r.data)}))});}
 if(action==='softDeletePublishedLesson'){if(!can(u,'deleteContent'))return json({error:'د درس د حذف اجازه نشته.'},403);const id=String(b.lessonId||'');if(!id||id.includes('/'))return json({error:'د درس پېژندپاڼه ناسمه ده.'},400);const path=`publishedLessons/${id}`;const pub=await docGet(env,path);if(!pub)return json({error:'خپور شوی درس ونه موندل شو.'},404);if(pub.isPrivate||pub.isPremium||pub.item?.isPrivate||pub.item?.isPremium)return json({error:'خصوصي/قیمتي درسونه له دې عام حذف څخه نه شي حذف کېدای.'},403);const now=new Date().toISOString();await docPut(env,`deletedLessons/${id}`,{...pub,deletedAt:now,deletedBy:u.uid,deletedByEmail:u.email,originalStatus:pub.status||'approved'});await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path).run();await sendLibraryPush(env,{revision:Number((await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first())?.revision||0),lessonId:id,body:'یو درس له عام کتابتون څخه لرې شو.'});const mediaIds=new Set(Array.isArray(pub.mediaIds)?pub.mediaIds.map(String):[]);const addMedia=value=>{const m=String(value||'').match(/\/media\/([^/?#]+)/);if(m)mediaIds.add(decodeURIComponent(m[1]));};const item=pub.item||{};for(const field of ['audioMediaId','pdfMediaId','videoMediaId','pdfCoverMediaId'])if(item[field])mediaIds.add(String(item[field]));addMedia(item.audio);addMedia(item.pdf);addMedia(item.pdfCoverUri);addMedia(item.audioCoverUri);for(const group of ['audioTracks','attachments','audioFiles','pdfFiles','linkedSharedResources'])for(const file of (item[group]||[])){if(file.mediaId)mediaIds.add(String(file.mediaId));addMedia(file.uri||file.downloadUrl);}const allPublished=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name IN ('publishedLessons','deletedLessons') AND path<>?").bind(`deletedLessons/${id}`).all();for(const mediaId of mediaIds){let shared=false;for(const otherRow of (allPublished.results||[])){const other=JSON.parse(otherRow.data),oi=other.item||{};const refs=new Set((other.mediaIds||[]).map(String));for(const field of ['audioMediaId','pdfMediaId','videoMediaId','pdfCoverMediaId'])if(oi[field])refs.add(String(oi[field]));const addRef=value=>{const m=String(value||'').match(/\/media\/([^/?#]+)/);if(m)refs.add(decodeURIComponent(m[1]));};addRef(oi.audio);addRef(oi.pdf);addRef(oi.pdfCoverUri);addRef(oi.audioCoverUri);for(const group of ['audioTracks','attachments','audioFiles','pdfFiles','linkedSharedResources'])for(const file of (oi[group]||[])){if(file.mediaId)refs.add(String(file.mediaId));addRef(file.uri||file.downloadUrl);}if(refs.has(mediaId)){shared=true;break;}}if(!shared){const asset=await docGet(env,`mediaAssets/${mediaId}`);if(asset)await docPut(env,`mediaAssets/${mediaId}`,{...asset,preTrashStatus:asset.status,status:'trashed',trashedByLessonId:id,trashedAt:now});}}await logAction(env,u,'published_lesson_soft_deleted',id,{title:pub.item?.title||'',mediaCount:mediaIds.size});return json({success:true,id});}
 if(action==='restoreDeletedLesson'){if(!can(u,'deleteContent'))return json({error:'د درس د بېرته راګرځولو اجازه نشته.'},403);const id=String(b.lessonId||'');if(!id||id.includes('/'))return json({error:'د درس پېژندپاڼه ناسمه ده.'},400);const path=`deletedLessons/${id}`;const deleted=await docGet(env,path);if(!deleted)return json({error:'حذف شوی درس ونه موندل شو.'},404);const restored={...deleted,status:'approved',restoredAt:new Date().toISOString(),restoredBy:u.uid};delete restored.deletedAt;delete restored.deletedBy;delete restored.deletedByEmail;delete restored.originalStatus;await docPut(env,`publishedLessons/${id}`,restored);await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path).run();const mediaIds=new Set(Array.isArray(restored.mediaIds)?restored.mediaIds.map(String):[]);const addMedia=value=>{const m=String(value||'').match(/\/media\/([^/?#]+)/);if(m)mediaIds.add(decodeURIComponent(m[1]));};const item=restored.item||{};for(const field of ['audioMediaId','pdfMediaId','videoMediaId','pdfCoverMediaId'])if(item[field])mediaIds.add(String(item[field]));addMedia(item.audio);addMedia(item.pdf);addMedia(item.pdfCoverUri);addMedia(item.audioCoverUri);for(const group of ['audioTracks','attachments','audioFiles','pdfFiles','linkedSharedResources'])for(const file of (item[group]||[])){if(file.mediaId)mediaIds.add(String(file.mediaId));addMedia(file.uri||file.downloadUrl);}for(const mediaId of mediaIds){const asset=await docGet(env,`mediaAssets/${mediaId}`);if(asset?.status==='trashed'&&asset.trashedByLessonId===id){const next={...asset,status:asset.preTrashStatus||'approved'};delete next.preTrashStatus;delete next.trashedByLessonId;delete next.trashedAt;await docPut(env,`mediaAssets/${mediaId}`,next);}}await logAction(env,u,'published_lesson_restored',id,{title:restored.item?.title||'',mediaCount:mediaIds.size});return json({success:true,id});}
 if(action==='hardDeleteDeletedLesson'){
  if(!can(u,'deleteContent'))return json({error:'د تل لپاره د حذف اجازه نشته.'},403);
  const id=String(b.lessonId||'');if(!id||id.includes('/'))return json({error:'د درس پېژندپاڼه ناسمه ده.'},400);
  const path=`deletedLessons/${id}`;const deleted=await docGet(env,path);if(!deleted)return json({error:'حذف شوی درس ونه موندل شو.'},404);
  const mediaIds=new Set(Array.isArray(deleted.mediaIds)?deleted.mediaIds.map(String):[]);const item=deleted.item||{};
  const addMedia=value=>{const m=String(value||'').match(/\/media\/([^/?#]+)/);if(m)mediaIds.add(decodeURIComponent(m[1]));};
  for(const field of ['audioMediaId','pdfMediaId','videoMediaId','pdfCoverMediaId'])if(item[field])mediaIds.add(String(item[field]));
  addMedia(item.audio);addMedia(item.pdf);addMedia(item.pdfCoverUri);addMedia(item.audioCoverUri);
  for(const group of ['audioTracks','attachments','audioFiles','pdfFiles','linkedSharedResources'])for(const file of (item[group]||[])){if(file.mediaId)mediaIds.add(String(file.mediaId));addMedia(file.uri||file.downloadUrl);if(file.coverMediaId)mediaIds.add(String(file.coverMediaId));}
  const deletedResult=await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path).run();
  let removedMedia=0,keptSharedMedia=0;
  for(const mediaId of mediaIds){
   const assetPath=`mediaAssets/${mediaId}`;
   const mention=await env.DB.prepare('SELECT path FROM documents WHERE path NOT IN (?,?) AND data LIKE ? LIMIT 1').bind(path,assetPath,`%${mediaId}%`).first();
   if(mention){keptSharedMedia++;continue;}
   try{await env.MY_BUCKET.delete(`media/${mediaId}`);}catch(error){console.warn('Permanent R2 delete failed:',mediaId,error?.message||error);}
   await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(assetPath).run();removedMedia++;
  }
  await logAction(env,u,'published_lesson_permanently_deleted',id,{title:item.title||'',removedMedia,keptSharedMedia});
  return json({success:true,id,removedMedia,keptSharedMedia});
 }
 if(action==='movePublishedLessons'){
  if(!can(u,'editContent'))return json({error:'د ډله‌ییز انتقال اجازه نشته.'},403);
  const ids=[...new Set((Array.isArray(b.lessonIds)?b.lessonIds:[]).map(x=>String(x||'').trim()).filter(x=>x&&!x.includes('/')))].slice(0,100);
  const targetSection=String(b.targetSection||'').trim().slice(0,200),targetFolder=String(b.targetFolder||'').trim().slice(0,200),targetFolderParent=String(b.targetFolderParent||'').trim().slice(0,200);
  if(!ids.length||!targetSection||!targetFolder)return json({error:'درسونه او د انتقال موخه په سمه توګه وټاکئ.'},400);
  if(ids.length>100)return json({error:'په یو ځل تر ۱۰۰ ډېر درسونه نه شي انتقالېدای.'},400);
  const updates=[];
  for(const id of ids){
   const path=`publishedLessons/${id}`,published=await docGet(env,path);
   if(!published)return json({error:`درس ونه موندل شو: ${id}`},404);
   const item=published.item||{};
   if(published.isPrivate||published.isPremium||item.isPrivate||item.isPremium||item.premiumOnly||item.premiumCourseId)return json({error:'خصوصي او قیمتي کورسونه د دې عام ډله‌ییز انتقال له لارې نه شي لېږدېدای.'},403);
   const nextItem={...item,section:targetSection,folder:targetFolder,folderParent:targetFolderParent,bulkMovedAt:new Date().toISOString(),bulkMovedBy:u.uid};
   updates.push({path,data:{...published,section:targetSection,folder:targetFolder,folderParent:targetFolderParent,item:nextItem,updatedAt:new Date().toISOString(),lastBulkMove:{by:u.uid,at:new Date().toISOString()}}});
  }
  await env.DB.batch(updates.map(x=>docUpsertStatement(env,x.path,x.data)));
  await logAction(env,u,'published_lessons_bulk_moved','batch',{lessonIds:ids,targetSection,targetFolder,targetFolderParent,count:updates.length});
  return json({success:true,moved:updates.length,targetSection,targetFolder});
 }
 if(action==='updateScholarFolders'){
  const mode=String(b.mode||'');
  if(mode==='rename'&&!can(u,'renameFolders'))return json({error:'د علماوو د نوم بدلولو اجازه نشته.'},403);
  if(mode==='reorder'&&!can(u,'reorderFolders'))return json({error:'د علماوو د ترتیب بدلولو اجازه نشته.'},403);
  if(mode==='delete'&&!can(u,'deleteFolders'))return json({error:'د علماوو د فولډر د حذف اجازه نشته.'},403);
  if(mode==='sync'&&!can(u,'manageFolders'))return json({error:'د علماوو د فولډرونو د همغږۍ اجازه نشته.'},403);
  if(!['rename','reorder','delete','sync'].includes(mode))return json({error:'د بدلون ډول ناسم دی.'},400);
  if(mode==='delete'){
   const target=String(b.name||'').trim();
   if(!target)return json({error:'د حذف لپاره د عالم نوم نشته.'},400);
   const refs=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name IN ('publishedLessons','pendingLessons','deletedLessons')").all();
   const used=(refs.results||[]).some(r=>{const d=JSON.parse(r.data),it=d.item||{};return String(it.scholar||d.scholar||'').trim()===target;});
   if(used)return json({error:'دا د عالم فولډر لا درسونه لري. لومړی درسونه بل عالم ته انتقال کړئ؛ بیا فولډر حذف کړئ.'},409);
   const cfg=await docGet(env,'appConfig/public')||{};
   const names=(Array.isArray(cfg.scholarNames)?cfg.scholarNames:[]).filter(n=>String(n)!==target);
   await docPut(env,'appConfig/public',{...cfg,scholarNames:names,updatedBy:u.uid,updatedAt:new Date().toISOString()});
   await logAction(env,u,'scholar_folder_deleted',target,{remaining:names.length});
   return json({success:true,scholarNames:names});
  }
  const orderedNames=Array.isArray(b.orderedNames)?b.orderedNames.map(v=>String(v||'').trim()).filter(Boolean):[];
  if(orderedNames.length>1000||new Set(orderedNames).size!==orderedNames.length)return json({error:'د علماوو لېست ناسم دی.'},400);
  let changed=0;
  if(mode==='rename'){
   const oldName=String(b.oldName||'').trim(),newName=String(b.newName||'').trim();
   if(!oldName||!newName||oldName===newName)return json({error:'زوړ او نوی نوم سم ولیکئ.'},400);
   if(orderedNames.includes(oldName)||!orderedNames.includes(newName))return json({error:'د نومونو لېست د بدلون سره برابر نه دی.'},400);
   for(const collectionName of ['publishedLessons','pendingLessons','deletedLessons']){
    const rows=await env.DB.prepare('SELECT path,data FROM documents WHERE collection_name=?').bind(collectionName).all();
    const writes=[];
    for(const row of (rows.results||[])){
     const data=JSON.parse(row.data),item=data.item||{};
     if(String(item.scholar||data.scholar||'')!==oldName)continue;
     const nextItem={...item,scholar:newName};
     writes.push(docUpsertStatement(env,row.path,{...data,scholar:newName,item:nextItem}));changed++;
    }
    for(let i=0;i<writes.length;i+=50)await env.DB.batch(writes.slice(i,i+50));
   }
  }
  const config=await docGet(env,'appConfig/public')||{};
  const scholarTaxonomy={...(config.scholarTaxonomy||{})};
  if(mode==='rename'){
   const oldKey=String(b.oldName||'').trim(),newKey=String(b.newName||'').trim();
   if(scholarTaxonomy[oldKey]&&!scholarTaxonomy[newKey])scholarTaxonomy[newKey]=scholarTaxonomy[oldKey];
   delete scholarTaxonomy[oldKey];
  } else if(mode==='delete') {
   delete scholarTaxonomy[String(b.name||'').trim()];
  }
  await docPut(env,'appConfig/public',{...config,scholarNames:orderedNames,scholarTaxonomy,updatedBy:u.uid,updatedAt:new Date().toISOString()});
  await logAction(env,u,mode==='rename'?'scholar_folder_renamed':'scholar_folders_reordered',mode==='rename'?String(b.oldName||''): 'all',{newName:b.newName||'',count:changed,orderedNames});
  return json({success:true,updated:changed,scholarNames:orderedNames});
 }
 if(action==='reorderPublishedLessons'){if(!can(u,'editContent')&&!can(u,'publish'))return json({error:'د درسونو د ترتیب بدلولو اجازه نشته.'},403);const section=String(b.section||''),folder=String(b.folder||''),folderParent=String(b.folderParent||''),ids=Array.isArray(b.orderedIds)?b.orderedIds.map(String):[];if(!section||!folder||!ids.length||ids.length>1000||new Set(ids).size!==ids.length)return json({error:'د ترتیب معلومات ناسم دي.'},400);const writes=[];const scholarCounters=new Map();for(let i=0;i<ids.length;i++){const id=ids[i];if(!id||id.includes('/'))return json({error:'د درس پېژندپاڼه ناسمه ده.'},400);const pub=await docGet(env,`publishedLessons/${id}`);if(!pub||pub.status!=='approved'||pub.isPrivate||pub.isPremium||pub.item?.isPrivate||pub.item?.isPremium)continue;const item=pub.item||{};if(item.section!==section||item.folder!==folder||(item.folderParent||'')!==folderParent)continue;const scholar=String(item.scholar||'');const scholarOrder=scholarCounters.get(scholar)||0;scholarCounters.set(scholar,scholarOrder+1);writes.push(docUpsertStatement(env,`publishedLessons/${id}`,{...pub,sortOrder:i,folderSortOrder:i,scholarSortOrder:scholarOrder,item:{...item,sortOrder:i,folderSortOrder:i,scholarSortOrder:scholarOrder},orderUpdatedAt:new Date().toISOString(),orderUpdatedBy:u.uid}));}for(let i=0;i<writes.length;i+=50)await env.DB.batch(writes.slice(i,i+50));await logAction(env,u,'published_lessons_reordered',`${section}::${folder}::${folderParent}`,{count:writes.length});return json({success:true,updated:writes.length});}

 if(action==='getRolePermissionMatrix'){const saved=await docGet(env,'appConfig/rolePermissions')||{};return json({matrix:saved});}
 if(action==='setRolePermissionMatrix'){
   const roles=['admin','sectionAdmin','uploader','user'];
   const keys=['upload','manageAudio','createContent','editContent','deleteContent','publish','manageFolders','renameFolders','deleteFolders','reorderFolders','manageLibrary','editSettings','editHomeDesign','review','qaAnswer','viewAudit'];
   const incoming=b.matrix&&typeof b.matrix==='object'?b.matrix:{};
   const matrix={};
   for(const role of roles){matrix[role]={};for(const key of keys)matrix[role][key]=incoming[role]?.[key]===true;}
   await docPut(env,'appConfig/rolePermissions',matrix);
   const rows=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='userRoles'").all();
   const statements=[];
   for(const row of rows.results||[]){const roleData=JSON.parse(row.data);if(roles.includes(roleData.role)){roleData.permissions={...matrix[roleData.role]};roleData.updatedAt=new Date().toISOString();statements.push(docUpsertStatement(env,row.path,roleData));}}
   for(let i=0;i<statements.length;i+=50)await env.DB.batch(statements.slice(i,i+50));
   await logAction(env,u,'role_permission_matrix_updated','all_roles',{matrix,updatedUsers:statements.length});
   return json({success:true,matrix,updatedUsers:statements.length});
 }
 if(action==='updatePendingLesson'){
  if(!can(u,'review'))return json({error:'د انتظار درسونو د اصلاح اجازه نشته.'},403);
  const lessonId=String(b.lessonId||'');
  if(!lessonId||lessonId.includes('/'))return json({error:'د درس پېژندپاڼه ناسمه ده.'},400);
  const p=`pendingLessons/${lessonId}`;
  const d=await docGet(env,p);
  if(!d||!['pending','admin_review'].includes(d.status))return json({error:'دا درس نور د کتنې په لېست کې نشته.'},404);
  const title=String(b.title||'').trim(),section=String(b.section||d.section||'').trim(),folder=String(b.folder||d.folder||'').trim();
  if(u.role==='sectionAdmin'){
   const sk=u.roleData?.sectionKeys||[],fk=u.roleData?.folderKeys||[];
   if(!(sk.includes(d.section)||fk.includes(`${d.section}::${d.folder}`)))return json({error:'دا درس ستاسې د ټاکل شوې برخې نه دی.'},403);
   if(!(sk.includes(section)||fk.includes(`${section}::${folder}`)))return json({error:'نوی ټاکل شوی ځای ستاسې د صلاحیت په حدودو کې نه دی.'},403);
  }
  if(!title||!section||!folder)return json({error:'د درس نوم، علمي برخه او فولډر اړین دي.'},400);
  const item={...(d.item||{}),title,scholar:String(b.scholar||'').trim(),description:String(b.description||''),section,folder,folderParent:String(b.folderParent||''),bookTitle:String(b.bookTitle||''),chapterTitle:String(b.chapterTitle||'')};
  const next={...d,item,section,folder,scopeKey:`${section}::${folder}`,updatedAt:new Date().toISOString(),correctedBy:u.uid,correctedAt:new Date().toISOString()};
  await docPut(env,p,next);
  const mediaIds=new Set(Array.isArray(d.mediaIds)?d.mediaIds.map(String):[]);
  for(const track of (item.audioTracks||[])){if(track?.mediaId)mediaIds.add(String(track.mediaId));if(track?.coverMediaId)mediaIds.add(String(track.coverMediaId));}
  for(const file of (item.attachments||[])){if(file?.mediaId)mediaIds.add(String(file.mediaId));}
  if(item.pdfMediaId)mediaIds.add(String(item.pdfMediaId));
  if(item.pdfCoverMediaId)mediaIds.add(String(item.pdfCoverMediaId));
  for(const f of (Array.isArray(item.linkedSharedResources)?item.linkedSharedResources:[])){if(f?.mediaId)mediaIds.add(String(f.mediaId));}
  const mediaWrites=[];
  for(const mediaId of mediaIds){const asset=await docGet(env,`mediaAssets/${mediaId}`);if(asset&&asset.ownerUid===d.ownerUid)mediaWrites.push(docUpsertStatement(env,`mediaAssets/${mediaId}`,{...asset,section,folder,updatedAt:new Date().toISOString()}));}
  for(let i=0;i<mediaWrites.length;i+=50)await env.DB.batch(mediaWrites.slice(i,i+50));
  await logAction(env,u,'pending_lesson_corrected',lessonId,{title,section,folder,folderParent:item.folderParent});
  return json({success:true,lesson:next});
 }
 if(action==='listPendingLessons'){const r=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='pendingLessons' ORDER BY updated_at DESC LIMIT 500").all();let lessons=(r.results||[]).map(x=>({id:x.path.split('/').pop(),...JSON.parse(x.data)})).filter(x=>['pending','admin_review'].includes(x.status));if(u.role==='sectionAdmin'){const sk=u.roleData?.sectionKeys||[],fk=u.roleData?.folderKeys||[];lessons=lessons.filter(x=>x.status==='pending'&&(sk.includes(x.section)||fk.includes(`${x.section}::${x.folder}`)));}else lessons=lessons.filter(x=>x.status==='admin_review'||x.status==='pending');return json({lessons});}
 if(action==='listUserRoles'){const r=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='userRoles' ORDER BY updated_at DESC LIMIT 1000").all();const users=(r.results||[]).map(x=>({uid:x.path.split('/').pop(),...JSON.parse(x.data)}));const staff=await env.DB.prepare('SELECT uid,username,display_name,active,created_at FROM temporary_staff ORDER BY created_at DESC LIMIT 500').all();for(const x of (staff.results||[])){const role=await docGet(env,`userRoles/${x.uid}`)||{};const tempRow={uid:x.uid,username:x.username,displayName:x.display_name,temporaryStaff:true,active:Number(x.active)===1,createdAt:x.created_at,...role};const existingIndex=users.findIndex(item=>item.uid===x.uid);if(existingIndex>=0)users[existingIndex]={...users[existingIndex],...tempRow};else users.push(tempRow);}return json({users});}
 if(action==='createTemporaryStaff'){const username=String(b.username||'').trim().toLowerCase(),displayName=String(b.displayName||'').trim().slice(0,100),password=String(b.password||'');if(!/^[a-z0-9._-]{4,32}$/.test(username))return json({error:'کارن نوم باید ۴ تر ۳۲ انګلیسي توري، شمېرې یا . _ - ولري.'},400);if(password.length<10||password.length>128)return json({error:'پاسورډ لږ تر لږه ۱۰ توري ولري.'},400);if(!displayName)return json({error:'د همکار نوم ولیکئ.'},400);if(!['admin','sectionAdmin','uploader','user'].includes(b.role))return json({error:'د همکار لپاره دا رول اجازه نه لري.'},400);const exists=await env.DB.prepare('SELECT uid FROM temporary_staff WHERE username=? COLLATE NOCASE').bind(username).first();if(exists)return json({error:'دا کارن نوم له مخکې کارول شوی.'},409);const now=new Date().toISOString();const uid=`staff_${crypto.randomUUID()}`,salt=b64u(crypto.getRandomValues(new Uint8Array(16))),passwordHash=await hashPassword(password,salt);await env.DB.prepare('INSERT INTO temporary_staff(uid,username,display_name,password_hash,password_salt,active,created_by,created_at) VALUES(?,?,?,?,?,1,?,?)').bind(uid,username,displayName,passwordHash,salt,u.uid,now).run();const allowedPermissions=['upload','manageAudio','createContent','editContent','deleteContent','publish','manageFolders','renameFolders','deleteFolders','reorderFolders','manageLibrary','editSettings','editHomeDesign','review','qaAnswer','viewAudit'];const matrix=await docGet(env,'appConfig/rolePermissions')||{},permissions={};for(const key of allowedPermissions)permissions[key]=b.role==='superadmin'?true:(b.permissions&&Object.prototype.hasOwnProperty.call(b.permissions,key)?b.permissions[key]===true:matrix[b.role]?.[key]===true);await docPut(env,`userRoles/${uid}`,{uid,username,displayName,temporaryStaff:true,role:b.role,active:true,permissions,folderKeys:Array.isArray(b.folderKeys)?b.folderKeys:[],sectionKeys:Array.isArray(b.sectionKeys)?b.sectionKeys:[],qaPermissions:b.qaPermissions&&typeof b.qaPermissions==='object'?b.qaPermissions:{},createdBy:u.uid,createdAt:now,updatedAt:now});if(b.qaScholar===true){const sections=[...new Set((Array.isArray(b.sectionKeys)?b.sectionKeys:[]).map(x=>String(x||'').trim()).filter(Boolean))];const specialties=[...new Set((Array.isArray(b.specialties)?b.specialties:[]).map(x=>String(x||'').trim()).filter(Boolean))];const canAnswer=b.qaPermissions?.answer!==false,canPublish=b.qaPermissions?.publish!==false;await docPut(env,`scholarQAProfiles/${uid}`,{uid,username,displayName,active:true,section:sections[0]||'',sections,specialties,canAnswer,canPublish,createdBy:u.uid,createdAt:now,temporaryStaff:true});}await logAction(env,u,'temporary_staff_created',uid,{username,displayName,role:b.role});return json({success:true,uid,username,displayName,role:b.role});}
 if(action==='setTemporaryStaffRole'){const username=String(b.username||'').trim().toLowerCase();if(!['admin','sectionAdmin','uploader','user'].includes(b.role))return json({error:'موقتي همکار ته د ستر اډمین رول نه شي ورکول کېدای.'},400);const staff=await env.DB.prepare('SELECT uid FROM temporary_staff WHERE username=? COLLATE NOCASE').bind(username).first();if(!staff)return json({error:'موقتي همکار ونه موندل شو.'},404);const path=`userRoles/${staff.uid}`,old=await docGet(env,path)||{},allowed=['upload','manageAudio','createContent','editContent','deleteContent','publish','manageFolders','renameFolders','deleteFolders','reorderFolders','manageLibrary','editSettings','editHomeDesign','review','qaAnswer','viewAudit'],matrix=await docGet(env,'appConfig/rolePermissions')||{},permissions={};for(const key of allowed)permissions[key]=b.permissions&&Object.prototype.hasOwnProperty.call(b.permissions,key)?b.permissions[key]===true:matrix[b.role]?.[key]===true;const sectionKeys=Array.isArray(b.sectionKeys)?b.sectionKeys:[],folderKeys=Array.isArray(b.folderKeys)?b.folderKeys:[];await docPut(env,path,{...old,role:b.role,permissions,sectionKeys,folderKeys,active:old.active!==false,updatedAt:new Date().toISOString()});const profile=await docGet(env,`scholarQAProfiles/${staff.uid}`);if(profile)await docPut(env,`scholarQAProfiles/${staff.uid}`,{...profile,sections:sectionKeys,active:old.active!==false,updatedAt:new Date().toISOString()});await logAction(env,u,'temporary_staff_role_updated',staff.uid,{role:b.role,sectionKeys,folderKeys,permissions});return json({success:true,uid:staff.uid});}
 if(action==='setTemporaryStaffStatus'){const uid=String(b.uid||'');const staff=await env.DB.prepare('SELECT uid FROM temporary_staff WHERE uid=?').bind(uid).first();if(!staff)return json({error:'موقتي همکار ونه موندل شو.'},404);await env.DB.prepare('UPDATE temporary_staff SET active=? WHERE uid=?').bind(b.active===true?1:0,uid).run();const role=await docGet(env,`userRoles/${uid}`)||{};await docPut(env,`userRoles/${uid}`,{...role,active:b.active===true,updatedAt:new Date().toISOString()});await logAction(env,u,'temporary_staff_status_changed',uid,{active:b.active===true});return json({success:true});}
 if(action==='setUserRoleStatus'){const temporary=await env.DB.prepare('SELECT uid FROM temporary_staff WHERE uid=?').bind(String(b.uid||'')).first();if(temporary){await env.DB.prepare('UPDATE temporary_staff SET active=? WHERE uid=?').bind(b.active?1:0,b.uid).run();const td=await docGet(env,`userRoles/${b.uid}`)||{};await docPut(env,`userRoles/${b.uid}`,{...td,active:!!b.active,updatedAt:new Date().toISOString()});await logAction(env,u,'temporary_staff_status_changed',b.uid,{active:!!b.active});return json({success:true});}const p=`userRoles/${b.uid}`;const d=await docGet(env,p);if(!d)return json({error:'کارن ونه موندل شو.'},404);if(d.role==='superadmin'&&b.active===false)return json({error:'د ستر اډمین حساب له دې لارې نه شي بندېدای.'},409);await docPut(env,p,{...d,active:!!b.active,updatedAt:new Date().toISOString()});await logAction(env,u,'user_status_changed',b.uid,{active:!!b.active});return json({success:true});}
 if(action==='setUserRoleByEmail'){const email=String(b.email||'').toLowerCase();const row=await env.DB.prepare('SELECT uid,email FROM users WHERE email=?').bind(email).first();if(!row)return json({error:'دا ایمیل لرونکی حساب تر اوسه نه دی جوړ شوی.'},404);if(!['superadmin','admin','sectionAdmin','uploader','user'].includes(b.role))return json({error:'ناسم رول.'},400);const oldRole=await docGet(env,`userRoles/${row.uid}`);if(oldRole?.role==='superadmin'&&b.role!=='superadmin'){const all=await env.DB.prepare("SELECT data FROM documents WHERE collection_name='userRoles'").all();const active=(all.results||[]).filter(x=>{const d=JSON.parse(x.data);return d.role==='superadmin'&&d.active!==false;});if(active.length<=1)return json({error:'وروستی ستر اډمین نه شي عادي کارن ته بدل کېدای.'},409);}const allowedPermissions=['upload','manageAudio','createContent','editContent','deleteContent','publish','manageFolders','renameFolders','deleteFolders','reorderFolders','manageLibrary','editSettings','editHomeDesign','review','qaAnswer','viewAudit'];const roleMatrix=await docGet(env,'appConfig/rolePermissions')||{};const permissions={};for(const key of allowedPermissions)permissions[key]=b.role==='superadmin'?true:(b.permissions&&Object.prototype.hasOwnProperty.call(b.permissions,key)?b.permissions[key]===true:roleMatrix[b.role]?.[key]===true);await docPut(env,`userRoles/${row.uid}`,{uid:row.uid,email,role:b.role,active:true,permissions,folderKeys:Array.isArray(b.folderKeys)?b.folderKeys:[],sectionKeys:Array.isArray(b.sectionKeys)?b.sectionKeys:[],approvalAuthority:oldRole?.approvalAuthority===true,updatedAt:new Date().toISOString()});await logAction(env,u,'role_assigned',row.uid,{email,role:b.role,folderKeys:b.folderKeys||[],sectionKeys:b.sectionKeys||[],permissions});return json({success:true,uid:row.uid});}

 if(action==='reviewPendingLesson'){
  const p=`pendingLessons/${b.lessonId}`;
  const d=await docGet(env,p);
  if(!d)return json({error:'درس ونه موندل شو.'},404);
  const decision=String(b.decision||'');
  if(!['forward','approve','reject'].includes(decision))return json({error:'ناسمه پرېکړه.'},400);

  if(decision==='forward'){
   if(u.role!=='sectionAdmin')return json({error:'یوازې د برخې اډمین درس عمومي اډمین ته لېږلای شي.'},403);
   const sk=u.roleData?.sectionKeys||[],fk=u.roleData?.folderKeys||[];
   if(!(sk.includes(d.section)||fk.includes(`${d.section}::${d.folder}`)))return json({error:'دا علمي برخه ستاسې په واک کې نه ده.'},403);
   if(d.status!=='pending')return json({error:'دا درس د لېږلو لپاره په مناسب حالت کې نه دی.'},409);
   await docPut(env,p,{...d,status:'admin_review',forwardedBy:u.uid,forwardedAt:new Date().toISOString()});
   await logAction(env,u,'lesson_forwarded_to_admin',b.lessonId,{section:d.section,folder:d.folder});
   return json({success:true,forwarded:true});
  }

  if(!admin(u)||!can(u,'publish'))return json({error:'وروستی تایید یوازې د خپرولو واک لرونکی عمومي اډمین لري.'},403);
  if(!['pending','admin_review'].includes(d.status))return json({error:'دا درس د وروستۍ پرېکړې لپاره په مناسب حالت کې نه دی.'},409);
  if(decision==='approve'&&d.item?.contentType==='sittaKitabMedia'){
   const currentPublished=await docGet(env,`publishedLessons/${String(d.item?.id||b.lessonId)}`);
   const incomingRevision=Number(d.item?.revision||0),currentRevision=Number(currentPublished?.revision||currentPublished?.item?.revision||0);
   if(currentPublished&&incomingRevision&&currentRevision>incomingRevision)return json({error:'د دې Kitab نوی بدلون مخکې منظور شوی؛ دا زوړ Pending بدلون نه شي خپرېدای.',staleRevision:true},409);
  }
  if(u.role==='admin'&&d.status==='pending'&&!(await docGet(env,`publishedLessons/${String(d.item?.id||'')}`))){
   const rs=await env.DB.prepare("SELECT data FROM documents WHERE collection_name='userRoles'").all();
   const hasSectionAdmin=(rs.results||[]).some(x=>{
    const r=JSON.parse(x.data);
    return r.active!==false&&r.role==='sectionAdmin'&&(r.sectionKeys||[]).includes(d.section);
   });
   if(hasSectionAdmin)return json({error:'د دې برخې اډمین باید لومړی درس وڅېړي.'},409);
  }

  const item=JSON.parse(JSON.stringify(d.item||{}));
  const referencedIds=new Set(Array.isArray(d.mediaIds)?d.mediaIds.map(String):[]);
  const addRef=value=>{if(value)referencedIds.add(String(value));};
  for(const f of (Array.isArray(item.audioTracks)?item.audioTracks:[])){addRef(f?.mediaId);addRef(f?.coverMediaId);}
  for(const f of (Array.isArray(item.attachments)?item.attachments:[]))addRef(f?.mediaId);
  addRef(item.audioMediaId);addRef(item.pdfMediaId);addRef(item.videoMediaId);addRef(item.pdfCoverMediaId);
  const addMediaFromUri=value=>{const match=String(value||'').match(/\/media\/([^/?#]+)/);if(match)addRef(decodeURIComponent(match[1]));};
  addMediaFromUri(item.audio);addMediaFromUri(item.pdf);addMediaFromUri(item.video);addMediaFromUri(item.pdfCoverUri);addMediaFromUri(item.audioCoverUri);
  for(const f of (Array.isArray(item.linkedSharedResources)?item.linkedSharedResources:[]))addRef(f?.mediaId);
  const ids=[...referencedIds].filter(Boolean);
  if(ids.length>50)return json({error:'د فایلونو شمېر له حد څخه زیات دی.'},400);

  // ردول باید د ورک یا نیمګړي فایل له امله بند نه شي.
  if(decision==='reject'){
   // یوازې نوي Pending اپلوډونه رد او پاکېږي؛ له مخکې خپاره شوي شریک فایلونه هېڅکله نه حذف کېږي.
   const rejectIds=[...new Set(Array.isArray(d.mediaIds)?d.mediaIds.map(String):[])];
   const mediaRows=await Promise.all(rejectIds.map(id=>docGet(env,`mediaAssets/${id}`)));
   const writes=[],ownedIds=[];
   for(let i=0;i<rejectIds.length;i++){
    const m=mediaRows[i];
    if(m&&m.ownerUid===d.ownerUid&&m.storageProvider==='cloudflare-r2'&&m.status==='pending'){
     ownedIds.push(rejectIds[i]);
     writes.push(docUpsertStatement(env,`mediaAssets/${rejectIds[i]}`,{...m,status:'rejected',reviewedBy:u.uid,reviewedAt:new Date().toISOString()}));
    }
   }
   writes.push(docUpsertStatement(env,p,{...d,status:'rejected',reviewedBy:u.uid,reviewedAt:new Date().toISOString()}));
   await env.DB.batch(writes);
   const cleanupResults=await Promise.allSettled(ownedIds.map(id=>env.MY_BUCKET.delete(`media/${id}`)));
   const cleanupFailed=cleanupResults.map((r,i)=>r.status==='rejected'?ownedIds[i]:null).filter(Boolean);
   try{await logAction(env,u,'lesson_rejected',b.lessonId,{section:d.section,folder:d.folder,cleanupFailed});}
   catch(e){console.warn('Rejected lesson audit log failed:',e?.message||e);}
   return json({success:true,status:'rejected',cleanupMediaIds:cleanupFailed,cleanupFailed});
  }

  // د تایید لپاره باید D1 metadata او اصلي R2 object دواړه موجود او سم وي.
  const mediaRows=await Promise.all(ids.map(id=>docGet(env,`mediaAssets/${id}`)));
  const invalid=[];
  for(let i=0;i<ids.length;i++){
   const m=mediaRows[i];
   if(!m){invalid.push({id:ids[i],reason:'د فایل معلومات په ډیټابېس کې نشته'});continue;}
   if(m.storageProvider!=='cloudflare-r2'){
    invalid.push({id:ids[i],name:m.fileName||ids[i],reason:'د فایل ذخیره‌کوونکی برابر نه دی'});continue;
   }
   // نوي Pending فایلونه باید د همدې سپارونکي او همدې درس وي؛ خو له مخکې خپاره شوي عام فایلونه د نورو درسونو لپاره شریکېدای شي.
   if(m.status==='pending' && m.ownerUid!==d.ownerUid){
    invalid.push({id:ids[i],name:m.fileName||ids[i],reason:'د نوي فایل مالک برابر نه دی'});continue;
   }
   if(!['pending','approved'].includes(m.status)){
    invalid.push({id:ids[i],name:m.fileName||ids[i],reason:`د فایل حالت ${m.status||'نامعلوم'} دی`});continue;
   }
   if(m.itemId&&item.id&&String(m.itemId)!==String(item.id)&&m.status!=='approved'){
    invalid.push({id:ids[i],name:m.fileName||ids[i],reason:'نوی فایل د بل درس پورې تړلی دی'});continue;
   }
   if(m.status==='approved'&&(m.isPrivate||m.isPremium||m.premiumCourseId)){
    invalid.push({id:ids[i],name:m.fileName||ids[i],reason:'خصوصي فایل په عام درس کې نه شي شریکېدای'});continue;
   }
  }
  if(invalid.length){
   const details=invalid.map(x=>`${x.name||x.id}: ${x.reason}`).join('؛ ');
   return json({error:`د تایید مخه ونیول شوه. ستونزمن فایلونه: ${details}. درس ردولای شئ یا اصلي فایل بیا پورته کړئ.`,incompleteFiles:invalid},409);
  }

  const heads=await Promise.all(ids.map(id=>env.MY_BUCKET.head(`media/${id}`)));
  const missing=[];
  for(let i=0;i<ids.length;i++){
   const m=mediaRows[i],h=heads[i];
   if(!h)missing.push({id:ids[i],name:m.fileName||ids[i],reason:'اصلي فایل په Cloudflare R2 کې نشته'});
   else if(Number(m.size)>0&&Number(h.size)!==Number(m.size))
    missing.push({id:ids[i],name:m.fileName||ids[i],reason:`د فایل اندازه نه برابریږي (ثبت: ${m.size}، موجود: ${h.size})`});
  }
  if(missing.length){
   const details=missing.map(x=>`${x.name}: ${x.reason}`).join('؛ ');
   return json({error:`درس نه شي تاییدېدای. ${details}. اصلي فایل بیا پورته کړئ یا درس رد کړئ.`,incompleteFiles:missing},409);
  }

  const urls={};
  for(const id of ids)urls[id]=`${url.origin}/media/${encodeURIComponent(id)}`;
  const replace=file=>{
   if(!file)return file;
   const uri=urls[file.mediaId],cover=urls[file.coverMediaId];
   return {...file,...(uri?{uri,reviewStatus:'approved'}:{}),...(cover?{coverUri:cover,coverReviewStatus:'approved'}:{})};
  };
  item.audioTracks=Array.isArray(item.audioTracks)?item.audioTracks.map(replace):[];
  item.attachments=Array.isArray(item.attachments)?item.attachments.map(replace):[];
  item.linkedSharedResources=Array.isArray(item.linkedSharedResources)?item.linkedSharedResources.map(replace):[];
  if(item.audioMediaId&&urls[item.audioMediaId])item.audio=urls[item.audioMediaId];
  if(item.videoMediaId&&urls[item.videoMediaId])item.video=urls[item.videoMediaId];
  if(item.pdfMediaId&&urls[item.pdfMediaId]){item.pdf=urls[item.pdfMediaId];item.pdfReviewStatus='approved';}
  if(item.pdfCoverMediaId&&urls[item.pdfCoverMediaId]){item.pdfCoverUri=urls[item.pdfCoverMediaId];item.pdfCoverReviewStatus='approved';}
  if(item.audioTracks.length)item.audio=item.audioTracks[0].uri;
  item.cloudReviewStatus='approved';

  const now=new Date().toISOString();
  const writes=[];
  for(let i=0;i<ids.length;i++){
   writes.push(docUpsertStatement(env,`mediaAssets/${ids[i]}`,{
    ...mediaRows[i],status:'approved',uploadComplete:true,downloadUrl:urls[ids[i]],reviewedBy:u.uid,reviewedAt:now
   }));
  }
  const publishedId=String(item.id||b.lessonId);
  writes.push(docUpsertStatement(env,`publishedLessons/${publishedId}`,{
   item,ownerUid:d.ownerUid,section:d.section,folder:d.folder,folderParent:d.folderParent||item.folderParent||'',
   scopeKey:d.scopeKey||`${d.section}::${d.folder}`,
   scopeKeys:Array.isArray(d.scopeKeys)&&d.scopeKeys.length?d.scopeKeys:[d.scopeKey||`${d.section}::${d.folder}`],
   folderRefs:Array.isArray(d.folderRefs)?d.folderRefs:(Array.isArray(item.folderRefs)?item.folderRefs:[]),
   status:item.isArchived===true?'archived':'approved',revision:Number(item.revision||0),mediaIds:ids,approvedBy:u.uid,approvedAt:now
  }));
  writes.push(docUpsertStatement(env,p,{...d,status:'approved',reviewedBy:u.uid,reviewedAt:now}));
  await env.DB.batch(writes);
  await sendLibraryPush(env,{revision:Number((await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first())?.revision||0),lessonId:publishedId,body:'نوی درس تایید او په کتابتون کې خپور شو.'});
  try{await logAction(env,u,'lesson_published',b.lessonId,{section:d.section,folder:d.folder,mediaCount:ids.length});}
  catch(e){console.warn('Published lesson audit log failed:',e?.message||e);}
  return json({success:true,status:'approved',cleanupMediaIds:[]});
 }
 return json({error:'ناپېژندل شوی admin action'},404);}
function formalMutationAuthorized(name,u,b){if(!u)return false;if(name==='saveFormalCourse')return ((admin(u)&&can(u,'createContent'))||can(u,'courseUpload'))&&b.isPremium!==true;if(name==='savePremiumArchiveCourse')return u.role==='superadmin'||(can(u,'premiumCourseUpload')&&can(u,'upload'));if(name==='setScholarQASettings')return admin(u)&&can(u,'editSettings');if(name==='setScholarAnswerPublication'){return u.role!=='superadmin'&&!!u.roleData?.scholarQA;}return false;}
async function ensureQAMediaLinkTable(env){
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS qa_media_links (media_id TEXT NOT NULL, question_id TEXT NOT NULL, media_role TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(media_id,question_id,media_role))`).run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_qa_media_links_media ON qa_media_links(media_id,question_id)').run();
}
async function syncQAMediaLinks(env, question){
  if(!question?.id)return;
  await ensureQAMediaLinkTable(env);
  await env.DB.prepare('DELETE FROM qa_media_links WHERE question_id=?').bind(String(question.id)).run();
  const links=[];
  if(question.voiceMediaId)links.push([String(question.voiceMediaId),'question_voice']);
  for(const f of (question.attachments||[]))if(f?.mediaId)links.push([String(f.mediaId),'question_attachment']);
  if(question.answer?.voiceMediaId)links.push([String(question.answer.voiceMediaId),'answer_voice']);
  for(const f of (question.answer?.attachments||[]))if(f?.mediaId)links.push([String(f.mediaId),'answer_attachment']);
  for(const [mediaId,role] of links)await env.DB.prepare('INSERT OR IGNORE INTO qa_media_links(media_id,question_id,media_role,created_at) VALUES(?,?,?,?)').bind(mediaId,String(question.id),role,new Date().toISOString()).run();
}
async function formalCall(req,url,env,u,internal={}){const name=decodeURIComponent(url.pathname.split('/').pop());const b=await body(req);if(!u&&!['getScholarQASettings'].includes(name))return json({error:'لومړی حساب ته ننوځئ.'},401);if(!internal.skipApproval&&u&&u.role!=='superadmin'&&['saveFormalCourse','savePremiumArchiveCourse','setScholarQASettings','setScholarAnswerPublication'].includes(name)&&formalMutationAuthorized(name,u,b)){const id=makeApprovalId(req);await env.DB.prepare(`INSERT OR IGNORE INTO approval_requests(id,kind,actor_uid,actor_email,payload,status,created_at) VALUES(?,?,?,?,?,'pending',?)`).bind(id,'call',u.uid,u.email,JSON.stringify({name,body:b,baseHash:await approvalFingerprint(await approvalState(env,'call',{name,body:b}))}),new Date().toISOString()).run();await logAction(env,u,'approval_requested',id,{call:name});return json({success:true,queued:true,approvalId:id,message:'بدلون د ستر اډمین د منظورۍ لپاره ثبت شو.'},202);}if(name==='recordScholarQADownload'){
  const questionId=String(b.questionId||''),mediaId=String(b.mediaId||''),q=await docGet(env,`scholarQuestions/${questionId}`);
  if(!q||q.answer?.voiceMediaId!==mediaId)return json({error:'د ډاونلوډ ځواب ونه موندل شو.'},404);
  const profile=await docGet(env,`scholarQAProfiles/${u.uid}`);
  const allowed=admin(u)||q.askerUid===u.uid||(profile?.active&&(q.assignedScholarUid===u.uid||q.assignedHelperUid===u.uid))||(q.status==='published'&&q.answer?.publicAllowed===true&&q.answer?.audience==='public');
  if(!allowed)return json({error:'د دې ځواب د ډاونلوډ اجازه نشته.'},403);
  await env.DB.prepare('INSERT INTO qa_answer_downloads(question_id,uid,media_id,downloaded_at) VALUES(?,?,?,?) ON CONFLICT(question_id,uid,media_id) DO UPDATE SET downloaded_at=excluded.downloaded_at').bind(questionId,u.uid,mediaId,new Date().toISOString()).run();
  await logAction(env,u,'scholar_answer_audio_downloaded',questionId,{mediaId});
  return json({success:true});
 }
 if(name==='getScholarQAMediaTicket'){const mediaId=String(b.mediaId||''),media=await docGet(env,`scholarQAMedia/${mediaId}`);if(!media)return json({error:'فایل ونه موندل شو.'},404);await ensureQAMediaLinkTable(env);const link=await env.DB.prepare('SELECT question_id FROM qa_media_links WHERE media_id=? ORDER BY created_at DESC LIMIT 1').bind(mediaId).first();const q=link?await docGet(env,`scholarQuestions/${link.question_id}`):null;const profile=await docGet(env,`scholarQAProfiles/${u.uid}`);const allowed=admin(u)||media.ownerUid===u.uid||(q&&((q.askerUid===u.uid)||(profile?.active&&(q.assignedScholarUid===u.uid||q.assignedHelperUid===u.uid))||u.roleData?.qaPermissions?.helperFor===q.assignedScholarUid||(q.status==='published'&&q.answer?.publicAllowed===true&&q.answer?.audience==='public')));if(!allowed)return json({error:'د دې فایل د لیدلو اجازه نشته.'},403);
await env.DB.prepare('CREATE TABLE IF NOT EXISTS qa_media_tickets(nonce TEXT PRIMARY KEY, uid TEXT NOT NULL, media_id TEXT NOT NULL, expires_at INTEGER NOT NULL)').run();
  await env.DB.prepare('DELETE FROM qa_media_tickets WHERE expires_at<?').bind(Math.floor(Date.now()/1000)).run();
  const nonce=crypto.randomUUID(),expires=Math.floor(Date.now()/1000)+300;
  const ticket=await sign({qaMedia:true,sub:u.uid,mediaId,nonce,exp:expires,download:b.download===true},env.AUTH_SECRET);
  return json({url:`/v1/qa-media/${encodeURIComponent(mediaId)}?ticket=${encodeURIComponent(ticket)}`});}if(name==='getScholarQASettings'){const settings=await docGet(env,'appConfig/scholarQASettings')||{};const maxUploadKB=Math.max(1,Math.min(100000,Math.floor(Number(settings.maxUploadKB)||(Number(settings.maxUploadMB)?Number(settings.maxUploadMB)*1024:25600))));return json({maxUploadKB,maxUploadMB:maxUploadKB/1024,allowedFileTypes:Array.isArray(settings.allowedFileTypes)?settings.allowedFileTypes:['audio','image','document'],allowGuestAttachments:settings.allowGuestAttachments!==false,audioOutputRoute:['default','earpiece','speaker','bluetooth'].includes(settings.audioOutputRoute)?settings.audioOutputRoute:'default',qaAudioOutputRoute:['default','earpiece','speaker','bluetooth'].includes(settings.qaAudioOutputRoute)?settings.qaAudioOutputRoute:(['default','earpiece','speaker','bluetooth'].includes(settings.audioOutputRoute)?settings.audioOutputRoute:'default'),premiumAudioOutputRoute:['default','earpiece','speaker','bluetooth'].includes(settings.premiumAudioOutputRoute)?settings.premiumAudioOutputRoute:(['default','earpiece','speaker','bluetooth'].includes(settings.audioOutputRoute)?settings.audioOutputRoute:'default')});}if(name==='setScholarQASettings'){if(!admin(u)||!can(u,'editSettings'))return json({error:'د فایلونو د تنظیم اجازه نشته.'},403);const currentSettings=await docGet(env,'appConfig/scholarQASettings')||{};const rawKB=b.maxUploadKB===undefined?Number(currentSettings.maxUploadKB)||(Number(currentSettings.maxUploadMB)||25)*1024:Number(b.maxUploadKB);if(!Number.isFinite(rawKB)||rawKB<1||rawKB>100000)return json({error:'د فایل اندازه باید له ۱ KB څخه تر ۱۰۰٬۰۰۰ KB پورې وي.'},400);const maxUploadKB=Math.floor(rawKB);const allowedFileTypes=Array.isArray(b.allowedFileTypes)?b.allowedFileTypes.filter(x=>['audio','image','document'].includes(x)):(Array.isArray(currentSettings.allowedFileTypes)?currentSettings.allowedFileTypes:['audio','image','document']);const allowGuestAttachments=u.role==='superadmin'?(b.allowGuestAttachments===undefined?currentSettings.allowGuestAttachments!==false:b.allowGuestAttachments!==false):(currentSettings.allowGuestAttachments!==false);const validRoute=value=>['default','earpiece','speaker','bluetooth'].includes(value);const legacyRoute=validRoute(b.audioOutputRoute)?b.audioOutputRoute:(validRoute(currentSettings.audioOutputRoute)?currentSettings.audioOutputRoute:'default');const qaAudioOutputRoute=validRoute(b.qaAudioOutputRoute)?b.qaAudioOutputRoute:(validRoute(currentSettings.qaAudioOutputRoute)?currentSettings.qaAudioOutputRoute:legacyRoute);const premiumAudioOutputRoute=validRoute(b.premiumAudioOutputRoute)?b.premiumAudioOutputRoute:(validRoute(currentSettings.premiumAudioOutputRoute)?currentSettings.premiumAudioOutputRoute:legacyRoute);const audioOutputRoute=validRoute(b.audioOutputRoute)?b.audioOutputRoute:legacyRoute;await docPut(env,'appConfig/scholarQASettings',{...currentSettings,maxUploadKB,maxUploadMB:maxUploadKB/1024,allowedFileTypes,allowGuestAttachments,audioOutputRoute,qaAudioOutputRoute,premiumAudioOutputRoute,updatedBy:u.uid,updatedAt:new Date().toISOString()});return json({success:true,maxUploadKB,allowedFileTypes,allowGuestAttachments,audioOutputRoute,qaAudioOutputRoute,premiumAudioOutputRoute});}
if(name==='deleteScholarQAHistory'){
  if(!admin(u)||!can(u,'deleteContent'))return json({error:'د سوال او جواب د تاریخچې د حذف اجازه یوازې مجاز اډمین لري.'},403);
  if(b.scope!=='scholarQuestions')return json({error:'د حذف ساحه باید یوازې scholarQuestions وي؛ د اپلیکیشن عمومي معلومات نه حذفېږي.'},400);
  const ids=[...new Set((Array.isArray(b.questionIds)?b.questionIds:[]).map(x=>String(x||'').trim()).filter(x=>x&&!x.includes('/')))].slice(0,1000);
  const allRows=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='scholarQuestions'").all();
  const referenced=new Set((allRows.results||[]).map(r=>{try{return JSON.parse(r.data).answerReferenceId||'';}catch(_){return '';}}).filter(Boolean));
  const candidates=b.all===true?(allRows.results||[]).map(r=>r.path):ids.map(id=>`scholarQuestions/${id}`);
  if(b.all!==true&&!ids.length)return json({error:'د حذف لپاره پوښتنې وټاکئ.'},400);
  const protectedPaths=candidates.filter(path=>referenced.has(path.split('/').pop()));
  const paths=candidates.filter(path=>!referenced.has(path.split('/').pop()));
  for(let i=0;i<paths.length;i+=50)await env.DB.batch(paths.slice(i,i+50).map(path=>env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path)));
  await logAction(env,u,'scholar_qa_history_deleted',b.all===true?'all':'selected',{count:paths.length,protected:protectedPaths.length});
  return json({success:true,deleted:paths.length,protected:protectedPaths.length,all:b.all===true});
 }
 if(name==='listScholarQAGuests'){
  if(!admin(u))return json({error:'د مېلمنو د څار اجازه یوازې اډمین لري.'},403);
  const rows=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='scholarQuestions' ORDER BY updated_at DESC LIMIT 1000").all();
  const guests=new Map();
  for(const row of (rows.results||[])){
   const q=JSON.parse(row.data),uid=String(q.askerUid||'');
   if(!uid.startsWith('guest_'))continue;
   if(!guests.has(uid))guests.set(uid,{uid,questionCount:0,lastQuestionAt:q.createdAt||'',lastQuestionId:q.id||row.path.split('/').pop(),lastQuestionText:String(q.text||'').slice(0,240)});
   const item=guests.get(uid);item.questionCount++;
   if(String(q.createdAt||'')>String(item.lastQuestionAt||'')){item.lastQuestionAt=q.createdAt||'';item.lastQuestionId=q.id||row.path.split('/').pop();item.lastQuestionText=String(q.text||'').slice(0,240);}
  }
  const items=[];
  for(const item of guests.values()){const state=await docGet(env,`qaGuestModeration/${item.uid}`)||{};items.push({...item,held:state.held===true,reason:state.reason||'',updatedAt:state.updatedAt||null});}
  items.sort((a,b)=>String(b.lastQuestionAt).localeCompare(String(a.lastQuestionAt)));
  return json({items});
 }
 if(name==='setScholarQAGuestHold'){
  if(!admin(u))return json({error:'د مېلمه د بندولو یا خلاصولو اجازه نشته.'},403);
  const guestUid=String(b.guestUid||'').trim(),held=b.held===true,reason=String(b.reason||'').trim().slice(0,300);
  if(!guestUid.startsWith('guest_')||guestUid.length>100)return json({error:'د مېلمه پېژندپاڼه ناسمه ده.'},400);
  const existing=await docGet(env,`qaGuestModeration/${guestUid}`)||{};
  const next={...existing,uid:guestUid,held,reason:held?reason:'',updatedBy:u.uid,updatedByEmail:u.email||'',updatedAt:new Date().toISOString()};
  await docPut(env,`qaGuestModeration/${guestUid}`,next);
  await logAction(env,u,held?'scholar_qa_guest_held':'scholar_qa_guest_released',guestUid,{reason:held?reason:''});
  return json({success:true,held});
 }
 if(name==='submitScholarQuestion'){
  if(u.role==='guest'){
   const moderation=await docGet(env,`qaGuestModeration/${u.uid}`);
   if(moderation?.held===true)return json({error:moderation.reason?`ستاسې د پوښتنې لېږل د اډمین له خوا درول شوي. دلیل: ${String(moderation.reason).slice(0,300)}؛ د بیا فعالېدو لپاره د اډمین پرېکړې ته انتظار وکړئ.`:'ستاسې د پوښتنې لېږل د اډمین له خوا درول شوي؛ د بیا فعالېدو لپاره د اډمین پرېکړې ته انتظار وکړئ.'},403);
  }
  const guestIp=req.headers.get('CF-Connecting-IP')||'unknown';if(u.role==='guest'){const limit=await env.DB.prepare('SELECT last_submitted_at FROM qa_guest_limits WHERE ip=?').bind(guestIp).first();if(limit&&Date.now()-Number(limit.last_submitted_at)<30000)return json({error:'د سپم مخنیوي لپاره په هر ۳۰ ثانیو کې یوازې یوه مېلمه پوښتنه منل کېږي.'},429);}
  const text=String(b.text||'').trim(),voiceMediaId=String(b.voiceMediaId||''),attachments=Array.isArray(b.attachments)?b.attachments.slice(0,10):[],section=String(b.section||'').trim(),visibility=['private','family','public'].includes(b.visibility)?b.visibility:'private';
  const qaSettings=await docGet(env,'appConfig/scholarQASettings')||{};
  if(u.role==='guest'&&attachments.length&&qaSettings.allowGuestAttachments===false)return json({error:'د مېلمه حساب لپاره د عکس او سند پورته کول د ستر اډمین له خوا بند دي.'},403);
  if((!text&&!voiceMediaId&&!attachments.length)||text.length>12000||!section)return json({error:'متن، غږیزه پوښتنه یا ضمیمه او علمي برخه اړین دي.'},400);
  if(voiceMediaId){const voice=await docGet(env,`scholarQAMedia/${voiceMediaId}`);if(!voice||voice.ownerUid!==u.uid||voice.uploadComplete!==true)return json({error:'غږیز فایل ناسم دی یا بشپړ نه دی پورته شوی.'},400);}for(const f of attachments){const asset=await docGet(env,`scholarQAMedia/${String(f.mediaId||'')}`);if(!asset||asset.ownerUid!==u.uid||asset.uploadComplete!==true)return json({error:'یو ضمیمه فایل ناسم دی یا بشپړ نه دی پورته شوی.'},400);}
  const id=crypto.randomUUID(),now=new Date().toISOString();
  const profiles=await env.DB.prepare("SELECT data FROM documents WHERE collection_name='scholarQAProfiles'").all();
  const matching=(profiles.results||[]).map(x=>JSON.parse(x.data)).filter(x=>x.active&&(Array.isArray(x.sections)?x.sections:x.section?[x.section]:[]).includes(section));
  const requestedScholarUid=String(b.scholarUid||'').trim();
  const matched=requestedScholarUid?matching.find(x=>x.uid===requestedScholarUid):(matching.length===1?matching[0]:null);
  if(requestedScholarUid&&!matched)return json({error:'ټاکل شوی عالم د همدې علمي برخې لپاره فعال نه دی.'},400);
  if(matching.length>1&&!matched)return json({error:'د دې علمي برخې لپاره څو عالمان شته؛ له لېسته یو عالم وټاکئ.'},400);
  const roles=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='userRoles'").all();const helper=(roles.results||[]).map(x=>({uid:x.path.split('/').pop(),...JSON.parse(x.data)})).find(x=>x.qaPermissions?.helperFor===matched?.uid&&x.qaPermissions?.answer===true&&x.active!==false);
  const normalized=text.toLowerCase().replace(/[ًٌٍَُِّْـ]/g,'').replace(/[\s\p{P}\p{S}]+/gu,' ').trim();const recent=await env.DB.prepare("SELECT data FROM documents WHERE collection_name='scholarQuestions' AND updated_at>=? ORDER BY updated_at DESC LIMIT 1000").bind(new Date(Date.now()-90*86400000).toISOString()).all();const duplicate=(recent.results||[]).map(x=>JSON.parse(x.data)).find(x=>x.askerUid===u.uid&&x.section===section&&normalized&&String(x.normalizedText||String(x.text||'').toLowerCase().replace(/[ًٌٍَُِّْـ]/g,'').replace(/[\s\p{P}\p{S}]+/gu,' ').trim())===normalized);if(duplicate)return json({error:'دا پوښتنه ورته متن سره مخکې ثبت شوې ده.',duplicateId:duplicate.id,duplicateStatus:duplicate.status},409);
  const q={id,askerUid:u.uid,askerEmail:u.email||null,text,normalizedText:normalized,voiceMediaId:voiceMediaId||null,attachments,section,visibility,status:'waiting',createdAt:now,updatedAt:now,answer:null,assignedScholarUid:matched?.uid||null,assignedScholarName:matched?.displayName||'',assignedHelperUid:helper?.uid||null,history:[{event:'submitted',by:u.uid,at:now,details:{section,visibility}}]};
  await docPut(env,`scholarQuestions/${id}`,q);await syncQAMediaLinks(env,q);if(u.role==='guest')await env.DB.prepare('INSERT INTO qa_guest_limits(ip,last_submitted_at) VALUES(?,?) ON CONFLICT(ip) DO UPDATE SET last_submitted_at=excluded.last_submitted_at').bind(guestIp,Date.now()).run();await logAction(env,u,'scholar_question_submitted',id,{section,visibility});return json({success:true,id,status:'waiting'});
 }
 if(name==='listScholarQA'){
  if(b.manualRefresh===true){
   // Atomic per-account daily quota: concurrent requests cannot both pass the limit.
   const now=new Date().toISOString();
   const allowed=await env.DB.prepare("INSERT INTO qa_manual_refresh_limits(uid,refreshed_at) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET refreshed_at=excluded.refreshed_at WHERE julianday(excluded.refreshed_at)>=julianday(qa_manual_refresh_limits.refreshed_at)+1 RETURNING uid").bind(u.uid,now).first();
   if(!allowed)return json({error:'د پوښتنو او ځوابونو تازه کول په ۲۴ ساعتونو کې یو ځل اجازه لري.'},429);
  }
  const search=String(b.search||'').trim().slice(0,160).toLowerCase(),limit=Math.max(1,Math.min(100,Math.floor(Number(b.limit)||25))),offset=Math.max(0,Math.min(1000000,Math.floor(Number(b.offset)||0)));
  const pageQuery=search?await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='scholarQuestions' AND data LIKE ? ORDER BY updated_at DESC LIMIT ? OFFSET ?").bind(`%${search}%`,limit,offset).all():await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='scholarQuestions' ORDER BY updated_at DESC LIMIT ? OFFSET ?").bind(limit,offset).all();
  const pageRows=pageQuery.results||[],allQuestions=pageRows.map(x=>({id:x.path.split('/').pop(),...JSON.parse(x.data)}));
  const referenceIds=[...new Set(allQuestions.map(q=>String(q.answerReferenceId||'')).filter(Boolean))].slice(0,100);
  let referencedRows=[];if(referenceIds.length){const placeholders=referenceIds.map(()=>'?').join(',');const rr=await env.DB.prepare(`SELECT path,data FROM documents WHERE collection_name='scholarQuestions' AND doc_id IN (${placeholders})`).bind(...referenceIds).all();referencedRows=rr.results||[];}
  const questionMap=new Map([...allQuestions,...referencedRows.map(x=>({id:x.path.split('/').pop(),...JSON.parse(x.data)}))].map(x=>[x.id,x]));
  const pageIds=allQuestions.map(q=>q.id);let downloadRows={results:[]};if(pageIds.length){const placeholders=pageIds.map(()=>'?').join(',');downloadRows=await env.DB.prepare(`SELECT question_id,media_id,COUNT(*) AS total,MAX(CASE WHEN uid=? THEN 1 ELSE 0 END) AS downloaded_by_me FROM qa_answer_downloads WHERE question_id IN (${placeholders}) GROUP BY question_id,media_id`).bind(u.uid,...pageIds).all();}
  const downloadMap=new Map((downloadRows.results||[]).map(x=>[`${x.question_id}:${x.media_id}`,{total:Number(x.total||0),mine:Number(x.downloaded_by_me||0)===1}]));
  const isScholar=u.roleData?.scholarQA===true||!!u.roleData?.qaPermissions?.helperFor||u.roleData?.permissions?.qaAnswer===true;
  const statusFilter=String(b.status||'all'),items=allQuestions.map(q=>{if(q.answerReferenceId){const original=questionMap.get(q.answerReferenceId),effective=original?.answer&&(original.answer.approvalStatus==='approved'||(!original.answer.approvalStatus&&['answered','published'].includes(original.status)))?original.answer:original?.previousApprovedAnswer;if(effective)return {...q,answer:effective,answerReferenceId:q.answerReferenceId};}if(!admin(u)&&q.previousApprovedAnswer&&q.answer?.approvalStatus!=='approved')return {...q,answer:q.previousApprovedAnswer};return q;}).filter(q=>{
   if(admin(u))return true;
   if(q.askerUid===u.uid)return true;
   if(isScholar&&(q.assignedScholarUid===u.uid||q.assignedHelperUid===u.uid||(u.roleData?.permissions?.qaAnswer===true&&q.status==='waiting')))return true;
   return q.status==='published'&&q.answer?.publicAllowed===true&&q.answer?.audience==='public';
  }).filter(q=>(statusFilter==='all'||(statusFilter==='assigned'?q.status==='waiting'&&!!q.assignedScholarUid:q.status===statusFilter))&&(!search||[q.text,q.answer?.text,q.section,q.id].some(v=>String(v||'').toLowerCase().includes(search)))).map(q=>{const own=q.askerUid===u.uid;const mediaId=q.answer?.voiceMediaId||'';const visible={...q,canAnswer:admin(u)||u.roleData?.permissions?.qaAnswer===true||((q.assignedScholarUid===u.uid||q.assignedHelperUid===u.uid)&&(q.status==='waiting'||['needs_revision','rejected'].includes(q.answer?.approvalStatus))),canPublish:u.role==='superadmin'||q.assignedScholarUid===u.uid};if(mediaId&&visible.answer){const downloads=downloadMap.get(`${q.id}:${mediaId}`)||{total:0,mine:false};visible.answer={...visible.answer,downloadCount:downloads.total,downloadedByMe:downloads.mine};}if(!admin(u)&&visible.answer?.approvalStatus!=='approved'&&!(visible.answer&&!visible.answer.approvalStatus&&['answered','published'].includes(q.status))){delete visible.answer;}if(!admin(u))delete visible.previousApprovedAnswer;if(!admin(u)&&!own){delete visible.askerEmail;delete visible.askerUid;if(q.visibility!=='public'){delete visible.text;delete visible.voiceMediaId;delete visible.attachments;}}return visible;});
  return json({items,nextOffset:offset+pageRows.length,hasMore:pageRows.length===limit,limit,offset});
 }
 if(name==='listScholarQAExperts'){
  const r=await env.DB.prepare("SELECT data FROM documents WHERE collection_name='scholarQAProfiles' ORDER BY updated_at DESC LIMIT 500").all();
  return json({items:(r.results||[]).map(x=>JSON.parse(x.data)).filter(p=>p.active===true).map(p=>({uid:p.uid,displayName:p.displayName||p.username||'عالم',sections:Array.isArray(p.sections)?p.sections:(p.section?[p.section]:[]),active:true}))});
 }
 if(name==='listScholarQAProfiles'){
  if(!admin(u))return json({error:'د علماوو د فولډرونو لېست یوازې اډمین لیدلای شي.'},403);const r=await env.DB.prepare("SELECT data FROM documents WHERE collection_name='scholarQAProfiles' ORDER BY updated_at DESC LIMIT 500").all();return json({items:(r.results||[]).map(x=>JSON.parse(x.data))});
 }
 if(name==='setScholarQAProfileStatus'){
  if(u.role!=='superadmin')return json({error:'د عالم د فعالولو یا غیرفعالولو اجازه یوازې ستر اډمین لري.'},403);
  const scholarUid=String(b.scholarUid||'').trim(),active=b.active===true;
  if(!scholarUid||scholarUid.length>160)return json({error:'د عالم پېژندپاڼه ناسمه ده.'},400);
  const profile=await docGet(env,`scholarQAProfiles/${scholarUid}`);
  if(!profile)return json({error:'د عالم پروفایل ونه موندل شو.'},404);
  const now=new Date().toISOString();
  await docPut(env,`scholarQAProfiles/${scholarUid}`,{...profile,active,updatedAt:now,updatedBy:u.uid});
  const roleData=await docGet(env,`userRoles/${scholarUid}`)||{};
  const qaPermissions={...(roleData.qaPermissions||{}),answer:active?(profile.canAnswer!==false):false,publish:active?(profile.canPublish!==false):false,manageFolder:active};
  if(!active)delete qaPermissions.helperFor;
  await docPut(env,`userRoles/${scholarUid}`,{...roleData,scholarQA:active,qaPermissions,updatedAt:now});
  await logAction(env,u,active?'scholar_qa_profile_activated':'scholar_qa_profile_deactivated',scholarUid,{displayName:profile.displayName||'',section:profile.section||''});
  return json({success:true,uid:scholarUid,active});
 }
 if(name==='assignScholarQA'){
  if(u.role!=='superadmin')return json({error:'د علماوو د فولډر او صلاحیتونو اداره یوازې ستر اډمین کولای شي.'},403);
  const email=String(b.email||'').trim().toLowerCase(),displayName=String(b.displayName||'').trim(),sections=[...new Set((Array.isArray(b.sections)?b.sections:[b.section]).map(x=>String(x||'').trim()).filter(Boolean))],section=sections[0]||'';
  const specialties=[...new Set((Array.isArray(b.specialties)?b.specialties:[]).map(x=>String(x||'').trim()).filter(Boolean))];
  const row=await env.DB.prepare('SELECT uid,email FROM users WHERE email=? COLLATE NOCASE AND email_verified=1').bind(email).first();
  if(!row||!displayName||!sections.length||sections.length>12||specialties.length>20)return json({error:'د عالم تایید شوی ایمیل، نوم او لږ تر لږه یوه علمي برخه اړین دي.'},400);
  const old=await docGet(env,`userRoles/${row.uid}`)||{};await docPut(env,`userRoles/${row.uid}`,{...old,uid:row.uid,email:row.email,role:old.role||'user',active:true,scholarQA:true,qaPermissions:{answer:b.canAnswer!==false,publish:b.canPublish!==false,manageFolder:true},updatedAt:new Date().toISOString()});
  await docPut(env,`scholarQAProfiles/${row.uid}`,{uid:row.uid,email:row.email,displayName,section,sections,specialties,folderKey:`${section}::${row.uid}`,active:true,canAnswer:b.canAnswer!==false,canPublish:b.canPublish!==false,createdBy:u.uid,createdAt:new Date().toISOString()});
  await logAction(env,u,'scholar_qa_profile_created',row.uid,{email,displayName,section});return json({success:true,uid:row.uid,folderKey:`${section}::${row.uid}`});
 }
 if(name==='assignScholarQuestion'){
  if(!admin(u))return json({error:'د پوښتنو د وېش اجازه یوازې اډمین لري.'},403);const id=String(b.questionId||''),scholarUid=String(b.scholarUid||''),q=await docGet(env,`scholarQuestions/${id}`),profile=await docGet(env,`scholarQAProfiles/${scholarUid}`);if(!q||q.status!=='waiting'||!profile?.active||!(Array.isArray(profile.sections)?profile.sections:[profile.section]).includes(q.section))return json({error:'د انتظار پوښتنه یا د همدې علمي برخې عالم ونه موندل شو.'},404);await docPut(env,`scholarQuestions/${id}`,{...q,assignedScholarUid:scholarUid,assignedScholarName:profile.displayName||profile.username||'',updatedAt:new Date().toISOString(),history:[...(q.history||[]),{event:'assigned',by:u.uid,at:new Date().toISOString(),details:{scholarUid}}]});await logAction(env,u,'scholar_question_assigned',id,{scholarUid});return json({success:true});
 }
 if(name==='assignScholarQAHelper'){
  if(u.role!=='superadmin')return json({error:'د همکار ټاکل یوازې ستر اډمین کولای شي.'},403);const scholarUid=String(b.scholarUid||''),email=String(b.email||'').trim().toLowerCase(),profile=await docGet(env,`scholarQAProfiles/${scholarUid}`),row=await env.DB.prepare('SELECT uid,email FROM users WHERE email=? COLLATE NOCASE AND email_verified=1').bind(email).first();if(!profile?.active||!row)return json({error:'عالم یا د همکار تایید شوی ایمیل ونه موندل شو.'},404);const old=await docGet(env,`userRoles/${row.uid}`)||{};await docPut(env,`userRoles/${row.uid}`,{...old,qaPermissions:{...(old.qaPermissions||{}),answer:true,helperFor:scholarUid},updatedAt:new Date().toISOString()});const r=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='scholarQuestions'").all();for(const x of (r.results||[])){const q=JSON.parse(x.data);if(q.assignedScholarUid===scholarUid&&q.status==='waiting')await docPut(env,x.path,{...q,assignedHelperUid:row.uid,updatedAt:new Date().toISOString()});}await logAction(env,u,'scholar_qa_helper_assigned',row.uid,{scholarUid});return json({success:true});
 }
 if(name==='answerScholarQuestion'){
  const id=String(b.questionId||''),text=String(b.text||'').trim(),answerVoiceMediaId=String(b.answerVoiceMediaId||''),answerAttachments=Array.isArray(b.answerAttachments)?b.answerAttachments.slice(0,10):[],q=await docGet(env,`scholarQuestions/${id}`);if(!q)return json({error:'پوښتنه ونه موندل شوه.'},404);
  const profile=await docGet(env,`scholarQAProfiles/${u.uid}`),allowed=admin(u)||u.roleData?.permissions?.qaAnswer===true||(profile?.active&&q.assignedScholarUid===u.uid&&u.roleData?.qaPermissions?.answer!==false)||(q.assignedHelperUid===u.uid&&u.roleData?.qaPermissions?.answer===true);
  if(!allowed)return json({error:'یوازې ټاکل شوی عالم، د هغه مجاز همکار یا اډمین ځواب ورکولای شي.'},403);
  const revise=b.revise===true,reuseAnswerId=String(b.reuseAnswerId||'').trim();
  if(reuseAnswerId){
   const source=await docGet(env,`scholarQuestions/${reuseAnswerId}`);
   if(!source||!source.answer||!(source.answer.approvalStatus==='approved'||(!source.answer.approvalStatus&&['answered','published'].includes(source.status))))return json({error:'یوازې پخوانی تایید شوی ځواب بیا کارول کېدای شي.'},409);
   const now=new Date().toISOString();
   await docPut(env,`scholarQuestions/${id}`,{...q,answer:null,answerReferenceId:reuseAnswerId,status:'answered',updatedAt:now,history:[...(q.history||[]),{event:'answer_reused',by:u.uid,at:now,details:{sourceQuestionId:reuseAnswerId}}]});
   if(q.askerUid&&q.askerUid!==u.uid){const npath=`userNotifications/${q.askerUid}`,prior=await docGet(env,npath)||{items:[]},note={id:crypto.randomUUID(),type:'scholar_answer',title:'ستاسې پوښتنې ته تایید شوی ځواب وموندل شو',body:String(q.text||'').slice(0,180),questionId:id,createdAt:now,read:false};await docPut(env,npath,{items:[note,...(prior.items||[])].slice(0,100)});}
   await logAction(env,u,'scholar_question_answer_reused',id,{sourceQuestionId:reuseAnswerId});return json({success:true,reused:true,sourceQuestionId:reuseAnswerId});
  }
  if((q.status!=='waiting'&&!revise)||(revise&&!q.answer&&!q.answerReferenceId))return json({error:'د ځواب د ثبت یا اصلاح حالت ناسم دی.'},409);
  if((!text&&!answerVoiceMediaId&&!answerAttachments.length&&!String(b.answerSource?.lessonId||'').trim()&&!(revise&&b.clearAnswerSource!==true&&(q.answer?.answerSource||q.answerReferenceId)))||text.length>20000)return json({error:'ځواب ولیکئ، غږیز فایل یا ضمیمه ورزیاته کړئ.'},400);
  if(answerVoiceMediaId){const asset=await docGet(env,`scholarQAMedia/${answerVoiceMediaId}`);if(!asset||asset.ownerUid!==u.uid||asset.uploadComplete!==true||!String(asset.mimeType||'').startsWith('audio/'))return json({error:'د عالم غږیز ځواب ناسم دی یا بشپړ نه دی پورته شوی.'},400);}
  for(const f of answerAttachments){const asset=await docGet(env,`scholarQAMedia/${String(f.mediaId||'')}`);if(!asset||asset.ownerUid!==u.uid||asset.uploadComplete!==true)return json({error:'د عالم یوه ضمیمه ناسم ده یا بشپړه نه ده پورته شوې.'},400);}
  const linkedOriginalForRevision=revise&&q.answerReferenceId?await docGet(env,`scholarQuestions/${q.answerReferenceId}`):null;
  const priorAnswer=q.answer||linkedOriginalForRevision?.answer||null;
  const rawSource=b.answerSource&&typeof b.answerSource==='object'?b.answerSource:null;
  let answerSource=null;
  if(rawSource&&String(rawSource.lessonId||'').trim()){
   const lessonId=String(rawSource.lessonId).trim();if(lessonId.length>160||lessonId.includes('/'))return json({error:'د درس پېژندپاڼه ناسمه ده.'},400);
   const published=await docGet(env,`publishedLessons/${lessonId}`),lesson=published?.item||{};
   const isPublicLesson=!!published&&published.status==='approved'&&!published.deletedAt&&!published.isPrivate&&!published.isPremium&&!published.premiumCourseId&&published.visibility!=='private'&&published.accessType!=='private'&&published.courseAccess!=='private'&&!lesson.isPrivate&&!lesson.isPremium&&!lesson.premiumOnly&&!lesson.premiumCourseId&&lesson.visibility!=='private'&&lesson.accessType!=='private'&&lesson.courseAccess!=='private';
   if(!isPublicLesson)return json({error:'یوازې هغه عام، تایید شوی او غیر Premium درس د ځواب سرچینه کېدای شي چې په کتابتون کې خپور وي.'},403);
   const sourceType=rawSource.sourceType==='time_range'?'time_range':'full_lesson',startSeconds=Math.max(0,Number(rawSource.startSeconds)||0),endSeconds=sourceType==='time_range'?Number(rawSource.endSeconds):null;
   const durationSeconds=Math.max(0,Number(lesson.durationSeconds||lesson.duration||lesson.audioDurationSeconds||0));
   if(sourceType==='time_range'&&(!(lesson.audio||lesson.audioUrl||(Array.isArray(lesson.audioTracks)&&lesson.audioTracks.length))||!Number.isFinite(endSeconds)||endSeconds<=startSeconds||endSeconds>86400||(durationSeconds>0&&endSeconds>durationSeconds)))return json({error:'د درس د ټاکل شوې برخې وختونه ناسم دي یا د درس له اوږدوالي زیات دي.'},400);
   answerSource={lessonId,lessonTitle:String(lesson.title||rawSource.lessonTitle||'').slice(0,300),scholar:String(lesson.scholar||'').slice(0,200),section:String(lesson.section||'').slice(0,200),folder:String(lesson.folder||'').slice(0,200),folderParent:String(lesson.folderParent||lesson.folder_parent||'').slice(0,200),bookId:String(lesson.bookId||'').slice(0,160),bookTitle:String(lesson.bookTitle||lesson.bookName||'').slice(0,200),sourceType,startSeconds,endSeconds};
  } else if(revise&&b.clearAnswerSource!==true){answerSource=q.answer?.answerSource||priorAnswer?.answerSource||linkedOriginalForRevision?.previousApprovedAnswer?.answerSource||null;}
  const answerVoiceAsset=answerVoiceMediaId?await docGet(env,`scholarQAMedia/${answerVoiceMediaId}`):null,now=new Date().toISOString(),references=Array.isArray(b.references)?b.references.slice(0,30).map(r=>({type:['quran','hadith','book'].includes(r.type)?r.type:'book',title:String(r.title||'').slice(0,300),author:String(r.author||'').slice(0,200),volume:String(r.volume||'').slice(0,50),page:String(r.page||'').slice(0,50),edition:String(r.edition||'').slice(0,300),detail:String(r.detail||'').slice(0,1000),url:String(r.url||'').slice(0,1000)})).filter(r=>r.title||r.detail):[],previous=priorAnswer,previousApprovedAnswer=(previous&&(previous.approvalStatus==='approved'||(!previous.approvalStatus&&['answered','published'].includes(q.status))))?previous:(q.previousApprovedAnswer||linkedOriginalForRevision?.previousApprovedAnswer||null),answerData={text,transcript:String(b.transcript||'').slice(0,50000),voiceMediaId:answerVoiceMediaId||previous?.voiceMediaId||'',voiceSize:Number(answerVoiceAsset?.size||previous?.voiceSize||0),voiceMimeType:String(answerVoiceAsset?.mimeType||previous?.voiceMimeType||'audio/mp4'),attachments:answerAttachments.length?answerAttachments:(previous?.attachments||[]),references,answerSource,audience:b.audience==='public'?'public':'private',maxListens:Number(b.maxListens)===1?1:-1,authorUid:u.uid,authorEmail:u.email,authorName:profile?.displayName||u.roleData?.displayName||u.email,answeredAt:previous?.answeredAt||now,lastEditedAt:revise?now:null,approvalStatus:'pending_review',publicAllowed:false},next={...q,previousApprovedAnswer,answer:answerData,answerReferenceId:null,status:'pending_review',updatedAt:now,history:[...(q.history||[]),{event:revise?'answer_revised_pending_review':'answer_submitted_pending_review',by:u.uid,at:now,details:{referenceCount:references.length,hasLessonSource:!!answerSource}}]};
  await docPut(env,`scholarQuestions/${id}`,next);await syncQAMediaLinks(env,next);await logAction(env,u,revise?'scholar_question_answer_revised_pending_review':'scholar_question_answer_submitted',id,{referenceCount:references.length,hasLessonSource:!!answerSource});return json({success:true,notificationCreated:false,revision:revise,approvalRequired:true});
 }
 if(name==='reviewScholarQAAnswer'){
  if(!admin(u))return json({error:'د ځواب د تایید، رد یا اصلاح اجازه یوازې اډمین او ستر اډمین لري.'},403);
  const id=String(b.questionId||''),decision=String(b.decision||''),q=await docGet(env,`scholarQuestions/${id}`);if(!q?.answer)return json({error:'د بیاکتنې لپاره ځواب ونه موندل شو.'},404);
  if(!['approve','reject','needs_revision'].includes(decision))return json({error:'د بیاکتنې پرېکړه ناسمه ده.'},400);
  const now=new Date().toISOString(),approvalStatus=decision==='approve'?'approved':decision==='reject'?'rejected':'needs_revision',status=decision==='approve'?(q.answer.audience==='public'?'answered':'answered'):decision==='reject'?'waiting':'answered';
  const answer={...q.answer,approvalStatus,approvedBy:decision==='approve'?u.uid:null,approvedAt:decision==='approve'?now:null,reviewedBy:u.uid,reviewedAt:now};
  await docPut(env,`scholarQuestions/${id}`,{...q,answer,previousApprovedAnswer:decision==='approve'?null:q.previousApprovedAnswer,status,updatedAt:now,history:[...(q.history||[]),{event:`answer_${approvalStatus}`,by:u.uid,at:now,details:{}}]});
  if(decision==='approve'&&q.askerUid&&q.askerUid!==u.uid){const path=`userNotifications/${q.askerUid}`,prior=await docGet(env,path)||{items:[]},note={id:crypto.randomUUID(),type:'scholar_answer',title:'ستاسې پوښتنه تایید او ځواب شوه',body:String(q.text||'').slice(0,180),questionId:id,createdAt:now,read:false};await docPut(env,path,{items:[note,...(prior.items||[])].slice(0,100)});}
  await logAction(env,u,`scholar_answer_${approvalStatus}`,id,{});return json({success:true,approvalStatus});
 }
 if(name==='setScholarAnswerPublication'){
  const id=String(b.questionId||''),q=await docGet(env,`scholarQuestions/${id}`);if(!q?.answer)return json({error:'د خپرولو لپاره ځواب ونه موندل شو.'},404);
  if(!admin(u))return json({error:'د عام نشر اجازه یوازې اډمین او ستر اډمین لري.'},403);if(q.answer?.approvalStatus!=='approved')return json({error:'لومړی ځواب د اډمین له خوا تایید کړئ.'},409);
  if(q.answer?.audience!=='public')return json({error:'یوازې هغه ځواب عام خپرېدای شي چې عالم یې د عام ځواب په توګه ټاکلی وي.'},409);
  const allow=b.allowPublic===true;await docPut(env,`scholarQuestions/${id}`,{...q,answer:{...q.answer,publicAllowed:allow},status:allow?'published':'answered',updatedAt:new Date().toISOString(),history:[...(q.history||[]),{event:allow?'published':'publication_denied',by:u.uid,at:new Date().toISOString(),details:{allowPublic:allow}}]});await logAction(env,u,allow?'scholar_answer_published':'scholar_answer_kept_private',id,{});return json({success:true,publicAllowed:allow});
 }
 if(name==='saveFormalCourse'){
  if(!((admin(u)&&can(u,'createContent'))||can(u,'courseUpload')))return json({error:'د کورس جوړولو اجازه نشته؛ ستر اډمین باید د عالم حساب ته د کورس اپلوډ صلاحیت ورکړي.'},403);
  if(!String(b.title||'').trim()||!Array.isArray(b.lessonIds)||!b.lessonIds.length)return json({error:'د کورس نوم او درسونه اړین دي.'},400);
  const premium=b.isPremium===true;if(premium&&u.role!=='superadmin')return json({error:'خصوصي کورس یوازې ستر اډمین جوړولای شي.'},403);
  const selectedPubs=[];const selectedMedia=new Set();
  if(premium){
   for(const lessonId of b.lessonIds){const pub=await docGet(env,`publishedLessons/${lessonId}`);if(!pub?.item)return json({error:`د کورس درس ونه موندل شو: ${lessonId}`},404);const item=pub.item;const tracks=Array.isArray(item.audioTracks)&&item.audioTracks.length?item.audioTracks:[{uri:item.audio||'',mediaId:item.audioMediaId||''}];if(!tracks.some(t=>t.mediaId||/\/media\//.test(String(t.uri||t.downloadUrl||''))))return json({error:`«${item.title||lessonId}» کې د Cloudflare R2 آډیو نشته. خصوصي کورس ته یوازې د R2 له لارې خوندي شوې آډیو اضافه کړئ.`},400);if(item.pdf||item.pdfMediaId||item.pdfFiles?.length||item.video||item.videoMediaId||item.attachments?.length)return json({error:`«${item.title||lessonId}» کې PDF، ویډیو یا ضمیمې شته. د خصوصي کورس لپاره اوس یوازې R2 آډیو درسونه وټاکئ؛ څو عام لینکونه خوندي پاتې نه شي.`},400);
    const ids=new Set();const add=(id)=>{if(id)ids.add(String(id));};const addUri=value=>{const m=String(value||'').match(/\/media\/([^/?#]+)/);if(m)add(decodeURIComponent(m[1]));};for(const t of tracks){add(t.mediaId);addUri(t.uri||t.downloadUrl);}add(item.audioMediaId);addUri(item.audio);if(!ids.size)return json({error:'د خصوصي آډیو R2 پېژند شمېره ونه موندل شوه.'},400);const assets=[];for(const id of ids){const asset=await docGet(env,`mediaAssets/${id}`);if(!asset)return json({error:`د R2 آډیو ثبت ونه موندل شو: ${id}`},404);assets.push({mediaId:id,asset});selectedMedia.add(id);}selectedPubs.push({lessonId,pub,item,assets});
   }
   const all=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='publishedLessons'").all();const selectedSet=new Set(b.lessonIds.map(String));for(const row of (all.results||[])){if(selectedSet.has(row.path.split('/').pop()))continue;const other=JSON.parse(row.data),oi=other.item||{};const refs=new Set();const add=(id)=>{if(id)refs.add(String(id));};const addUri=value=>{const m=String(value||'').match(/\/media\/([^/?#]+)/);if(m)add(decodeURIComponent(m[1]));};add(oi.audioMediaId);addUri(oi.audio);for(const t of (oi.audioTracks||[])){add(t.mediaId);addUri(t.uri||t.downloadUrl);}for(const id of selectedMedia)if(refs.has(id))return json({error:'یو آډیو فایل له بل عام درس سره هم شریک دی. د خصوصي کورس لپاره یې جلا کاپي پورته کړئ، څو عام درس خراب یا ناڅاپه خصوصي نه شي.'},409);}
  }
  const id=crypto.randomUUID();const course={...b,isPremium:premium,createdBy:u.uid,createdAt:new Date().toISOString(),published:true};
  await docPut(env,`formalCourses/${id}`,course);
  if(premium){for(const row of selectedPubs){const path=`publishedLessons/${row.lessonId}`;await docPut(env,path,{...row.pub,isPrivate:true,isPremium:true,premiumCourseId:id,item:{...row.item,isPrivate:true,isPremium:true,premiumCourseId:id}});for(const entry of row.assets){await docPut(env,`mediaAssets/${entry.mediaId}`,{...entry.asset,isPrivate:true,isPremium:true,premiumCourseId:id});}}}
  await logAction(env,u,premium?'premium_course_created':'formal_course_created',id,{title:course.title,lessonCount:b.lessonIds.length});return json({success:true,id});
 }
 if(name==='savePremiumArchiveCourse'){
  if(u.role!=='superadmin'&&!(can(u,'premiumCourseUpload')&&can(u,'upload')))return json({error:'د ZIP خصوصي کورس اپلوډ لپاره د ستر اډمین ځانګړې اجازه او د فایل اپلوډ صلاحیت اړین دي.'},403);
  const title=String(b.title||'').trim(), lessons=Array.isArray(b.archiveLessons)?b.archiveLessons:[], ids=Array.isArray(b.mediaIds)?b.mediaIds.map(String):[];
  if(!title||!lessons.length||lessons.length>100||ids.length!==lessons.length)return json({error:'د کورس نوم او له ۱ تر ۱۰۰ پورې آډیو درسونه اړین دي.'},400);
  const seen=new Set();
  for(const lesson of lessons){
   const lessonId=String(lesson.id||''),mediaId=String(lesson.mediaId||lesson.audioMediaId||'');
   if(!lessonId||!mediaId||seen.has(mediaId)||!ids.includes(mediaId)||!String(lesson.audio||'').includes(`/media/${mediaId}`))return json({error:'د ZIP د درسونو معلومات ناسم یا تکراري دي.'},400);
   seen.add(mediaId);
   const asset=await docGet(env,`mediaAssets/${mediaId}`);
   if(!asset||asset.ownerUid!==u.uid||asset.uploadComplete!==true||!['uploading','pending'].includes(asset.status)||asset.mediaType!=='audio')return json({error:`د ${lesson.title||lessonId} آډیو لا په بشپړ ډول پورته شوې نه ده.`},409);
  }
  const id=crypto.randomUUID(),now=new Date().toISOString();
  const safeLessons=lessons.map(x=>({id:String(x.id),title:String(x.title||'آډیو درس').slice(0,180),audio:`${url.origin}/media/${encodeURIComponent(String(x.mediaId||x.audioMediaId))}`,audioMediaId:String(x.mediaId||x.audioMediaId),mediaId:String(x.mediaId||x.audioMediaId),mediaType:'audio',isPrivate:true,isPremium:true}));
  const course={title,description:String(b.description||''),passPercent:70,examQuestions:[],lessonIds:safeLessons.map(x=>x.id),archiveLessons:safeLessons,isPremium:true,archiveUpload:true,createdBy:u.uid,createdAt:now,published:true};
  await docPut(env,`formalCourses/${id}`,course);
  for(const lesson of safeLessons){const mediaId=lesson.mediaId,asset=await docGet(env,`mediaAssets/${mediaId}`);await docPut(env,`mediaAssets/${mediaId}`,{...asset,status:'approved',isPrivate:true,isPremium:true,premiumCourseId:id,courseLessonId:lesson.id,approvedBy:u.uid,approvedAt:now});}
  await logAction(env,u,'premium_archive_course_created',id,{title,lessonCount:safeLessons.length});
  return json({success:true,id,lessonCount:safeLessons.length});
 }
 if(name==='setPremiumCourseAccess'){
  if(u.role!=='superadmin')return json({error:'یوازې اډمین د خصوصي کورس اجازه ورکولای شي.'},403);
  const course=await docGet(env,`formalCourses/${b.courseId}`);if(!course?.isPremium)return json({error:'خصوصي کورس ونه موندل شو.'},404);
  const email=String(b.email||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:'سم Gmail یا ایمیل ولیکئ.'},400);
  const account=await env.DB.prepare('SELECT uid,email FROM users WHERE email=? COLLATE NOCASE AND email_verified=1').bind(email).first();if(!account)return json({error:'دا ایمیل لا ثبت او تایید شوی نه دی؛ کاروونکی دې لومړی حساب جوړ او ایمیل تایید کړي.'},404);
  const max=Number(b.maxPlays);if(!(max===-1||(Number.isInteger(max)&&max>=1&&max<=1000)))return json({error:'د اورېدو شمېر ۱ تر ۱۰۰۰ یا -۱ (نامحدود) وټاکئ.'},400);
  let expiresAt=null;if(b.expiresAt){const parsed=Date.parse(b.expiresAt);if(!Number.isFinite(parsed)||parsed<=Date.now())return json({error:'د ختمېدو نېټه باید راتلونکې نېټه وي.'},400);expiresAt=parsed;}
  const now=new Date().toISOString();await env.DB.prepare('INSERT INTO premium_course_access(course_id,uid,email,max_plays,play_count,expires_at,active,created_at,updated_at) VALUES(?,?,?,?,0,?,1,?,?) ON CONFLICT(course_id,uid) DO UPDATE SET email=excluded.email,max_plays=excluded.max_plays,play_count=0,expires_at=excluded.expires_at,active=1,updated_at=excluded.updated_at').bind(b.courseId,account.uid,account.email,max,expiresAt,now,now).run();
  await logAction(env,u,'premium_access_granted',`${b.courseId}:${account.uid}`,{email:account.email,maxPlays:max,expiresAt});return json({success:true,email:account.email,maxPlays:max,expiresAt});
 }
 if(name==='listPremiumCourseAccess'){
  if(u.role!=='superadmin')return json({error:'اجازه نشته.'},403);const courseId=String(b.courseId||'');const rows=await env.DB.prepare('SELECT uid,email,max_plays,play_count,expires_at,active,created_at,updated_at FROM premium_course_access WHERE course_id=? ORDER BY created_at DESC').bind(courseId).all();const history=await env.DB.prepare('SELECT email,lesson_id,played_at FROM premium_play_events WHERE course_id=? ORDER BY played_at DESC LIMIT 50').bind(courseId).all();return json({items:rows.results||[],history:history.results||[]});
 }
 if(name==='revokePremiumCourseAccess'){
  if(u.role!=='superadmin')return json({error:'اجازه نشته.'},403);await env.DB.prepare('UPDATE premium_course_access SET active=0,updated_at=? WHERE course_id=? AND uid=?').bind(new Date().toISOString(),String(b.courseId||''),String(b.uid||'')).run();await logAction(env,u,'premium_access_revoked',`${b.courseId}:${b.uid}`,{});return json({success:true});
 }
 if(name==='extendPremiumCourseAccess'){
  if(u.role!=='superadmin')return json({error:'اجازه نشته.'},403);const parsed=Date.parse(b.expiresAt||'');if(!Number.isFinite(parsed)||parsed<=Date.now())return json({error:'د ختمېدو نوې نېټه باید راتلونکې نېټه وي.'},400);const now=new Date().toISOString();const result=await env.DB.prepare('UPDATE premium_course_access SET expires_at=?,active=1,updated_at=? WHERE course_id=? AND uid=?').bind(parsed,now,String(b.courseId||''),String(b.uid||'')).run();if(!result.meta?.changes)return json({error:'د دې کاروونکي اجازه ونه موندل شوه.'},404);await logAction(env,u,'premium_access_extended',`${b.courseId}:${b.uid}`,{expiresAt:parsed});return json({success:true});
 }
 if(name==='startPremiumPlayback'){
  const courseId=String(b.courseId||''),lessonId=String(b.lessonId||''),mediaId=String(b.mediaId||'');if(!mediaId)return json({error:'د خصوصي آډیو د رسنیز فایل پېژند شمېره ونه موندل شوه.'},400);const course=await docGet(env,`formalCourses/${courseId}`);if(!course?.isPremium||!course.published||!Array.isArray(course.lessonIds)||!course.lessonIds.includes(lessonId))return json({error:'دا خصوصي درس یا کورس معتبر نه دی.'},403);
  const asset=await docGet(env,`mediaAssets/${mediaId}`);if(!asset||asset.premiumCourseId!==courseId||!(asset.isPrivate||asset.isPremium))return json({error:'د خصوصي آډیو فایل ونه موندل شو.'},403);
  if(admin(u)){const adminTicket=await sign({sub:u.uid,courseId,lessonId,mediaId,exp:Math.floor(Date.now()/1000)+1800},env.AUTH_SECRET);return json({success:true,ticket:adminTicket,remaining:-1});}
  const grant=await env.DB.prepare('SELECT * FROM premium_course_access WHERE course_id=? AND uid=?').bind(courseId,u.uid).first();if(!grant||Number(grant.active)!==1)return json({error:'د دې خصوصي کورس اجازه نه لرئ.'},403);if(grant.expires_at&&Number(grant.expires_at)<=Date.now())return json({error:'ستاسې د کورس اجازه ختمه شوې ده.'},403);const now=new Date().toISOString();const update=await env.DB.prepare('UPDATE premium_course_access SET play_count=play_count+1,updated_at=? WHERE course_id=? AND uid=? AND active=1 AND (expires_at IS NULL OR expires_at>?) AND (max_plays=-1 OR play_count<max_plays)').bind(now,courseId,u.uid,Date.now()).run();if(!update.meta?.changes)return json({error:'د اورېدو ټاکل شوی شمېر مو بشپړ کړی دی.'},403);
  const eventId=crypto.randomUUID();await env.DB.prepare('INSERT INTO premium_play_events(id,course_id,uid,email,lesson_id,media_id,played_at) VALUES(?,?,?,?,?,?,?)').bind(eventId,courseId,u.uid,u.email,lessonId,mediaId,now).run();
  const ticket=await sign({sub:u.uid,courseId,lessonId,mediaId,exp:Math.floor(Date.now()/1000)+1800},env.AUTH_SECRET);
  const refreshed=await env.DB.prepare('SELECT max_plays,play_count FROM premium_course_access WHERE course_id=? AND uid=?').bind(courseId,u.uid).first();return json({success:true,ticket,remaining:refreshed.max_plays===-1?-1:Math.max(0,Number(refreshed.max_plays)-Number(refreshed.play_count))});
 }
 const course=await docGet(env,`formalCourses/${b.courseId}`);if(!course||course.published!==true)return json({error:'کورس ونه موندل شو یا خپور شوی نه دی.'},404);if(course.isPremium){const grant=await env.DB.prepare('SELECT active,expires_at,max_plays,play_count FROM premium_course_access WHERE course_id=? AND uid=?').bind(b.courseId,u.uid).first();if(!admin(u)&&(!grant||Number(grant.active)!==1||(grant.expires_at&&Number(grant.expires_at)<=Date.now())))return json({error:'د دې خصوصي کورس فعاله اجازه نه لرئ.'},403);}
 const path=`courseEnrollments/${u.uid}_${b.courseId}`;let enrollment=await docGet(env,path)||{uid:u.uid,courseId:b.courseId,completedLessonIds:[],createdAt:new Date().toISOString()};
 if(name==='enrollFormalCourse'){enrollment.updatedAt=new Date().toISOString();await docPut(env,path,enrollment);return json({success:true});}
 if(name==='completeFormalLesson'){if(!Array.isArray(course.lessonIds)||!course.lessonIds.includes(b.lessonId))return json({error:'دا درس د دې کورس برخه نه ده.'},403);if(!enrollment.completedLessonIds.includes(b.lessonId))enrollment.completedLessonIds.push(b.lessonId);enrollment.updatedAt=new Date().toISOString();await docPut(env,path,enrollment);return json({success:true});}
 if(name==='submitFormalExam'){if(!Array.isArray(course.lessonIds)||!course.lessonIds.every(id=>enrollment.completedLessonIds.includes(id)))return json({error:'لومړی د کورس ټول درسونه بشپړ کړئ.'},403);const qs=course.examQuestions||[];if(!qs.length||!Array.isArray(b.answers)||b.answers.length!==qs.length)return json({error:'د ازموینې ځوابونه نیمګړي دي.'},400);let score=0;qs.forEach((q,i)=>{if(Number(b.answers[i])===Number(q.correctIndex))score++;});const percent=Math.round(score/qs.length*100);const passed=percent>=Number(course.passPercent||70);const submissionId=crypto.randomUUID();const certificate=passed?{id:crypto.randomUUID(),certificateNumber:`MI-${Date.now().toString(36).toUpperCase()}`,uid:u.uid,email:u.email,courseId:b.courseId,courseTitle:course.title,score:percent,issuedAt:new Date().toISOString()}:null;await docPut(env,`formalSubmissions/${submissionId}`,{uid:u.uid,courseId:b.courseId,answers:b.answers,score:percent,passed,submittedAt:new Date().toISOString()});if(certificate){await docPut(env,`formalCertificates/${certificate.id}`,certificate);enrollment.certificateId=certificate.id;await docPut(env,path,enrollment);}return json({score:percent,passed,certificate});}
 return json({error:'ناپېژندل شوی formal action'},404);}

export default {async fetch(req,env){if(req.method==='OPTIONS')return new Response(null,{headers:cors});const url=new URL(req.url);try{
 _authEnv=env; if(url.pathname==='/health')return json({status:'online',service:'Mirath Islam Cloudflare',d1:!!env.DB,r2:!!env.MY_BUCKET,authSecret:!!env.AUTH_SECRET,emailConfigured:!!(env.RESEND_API_KEY&&env.MAIL_FROM),mode:'cloudflare-only'});await ensureAuthSchema(env);
 const lessonShareMatch=url.pathname.match(/^\/lesson\/([^/]+)$/);
 if(lessonShareMatch&&req.method==='GET'){
  const lessonId=decodeURIComponent(lessonShareMatch[1]);
  const published=await docGet(env,`publishedLessons/${lessonId}`);
  if(!published||published.status!=='approved'||!published.item||published.isPrivate||published.isPremium||published.item?.isPrivate||published.item?.isPremium)return new Response('<!doctype html><html lang="ps"><meta charset="utf-8"><title>درس ونه موندل شو</title><body style="font-family:sans-serif;background:#101713;color:#f5f0e4;text-align:center;padding:40px"><h2>دا درس لا خپور شوی نه دی یا ونه موندل شو.</h2></body></html>',{status:404,headers:{...cors,'Content-Type':'text/html; charset=utf-8'}});
  const item=published.item,tracks=Array.isArray(item.audioTracks)&&item.audioTracks.length?item.audioTracks:(item.audio?[{name:item.title||'آډیو',uri:item.audio}]:[]);
  const audioRows=tracks.map((track,i)=>{const src=String(track.uri||track.downloadUrl||(track.mediaId?`${url.origin}/media/${encodeURIComponent(track.mediaId)}`:''));return src?`<section class="track"><h3>${htmlEscape(track.name||item.title||`آډیو ${i+1}`)}</h3><audio controls preload="metadata" controlsList="nodownload" src="${htmlEscape(src)}"></audio></section>`:''}).join('');
  const rangeStart=Math.max(0,Number(url.searchParams.get('start'))||0),rangeEnd=Math.max(0,Number(url.searchParams.get('end'))||0);
  const hasSharedRange=Number.isFinite(rangeStart)&&Number.isFinite(rangeEnd)&&rangeEnd>rangeStart;
  const hasSharedStart=url.searchParams.has('start')&&Number.isFinite(rangeStart);
  const title=htmlEscape(item.title||'درس'),scholar=htmlEscape(item.scholar||''),section=htmlEscape(item.section||''),folder=htmlEscape(item.folder||'');
  const page=`<!doctype html><html lang="ps" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta property="og:title" content="${title} | میراث اسلام"><meta property="og:description" content="${scholar} · ${section}"><meta name="theme-color" content="#123d2a"><title>${title} | میراث اسلام</title><style>*{box-sizing:border-box}body{margin:0;background:#101713;color:#f5f0e4;font-family:system-ui,sans-serif;padding:24px}.wrap{max-width:680px;margin:25px auto;background:#1b2921;border:1px solid #526044;border-radius:18px;padding:24px}h1{color:#f0ddaa;font-size:25px}.meta{color:#b9b6a9;line-height:1.9}.track{margin:18px 0;padding:14px;background:#24352a;border-radius:12px}audio{width:100%;margin-top:8px}.brand{color:#d6b56d;font-weight:bold}</style></head><body><main class="wrap"><div class="brand">میراث اسلام</div><h1>${title}</h1><div class="meta">${scholar}${scholar&&section?' · ':''}${section}${folder?' · '+folder:''}</div>${audioRows||'<p>د دې درس لپاره د اورېدو وړ آډیو نشته.</p>'}<p class="meta">${hasSharedRange?`دا ځانګړی لینک د ${Math.floor(rangeStart/60)}:${String(rangeStart%60).padStart(2,'0')} څخه تر ${Math.floor(rangeEnd/60)}:${String(rangeEnd%60).padStart(2,'0')} پورې برخه غږوي.`:(hasSharedStart?`دا ځانګړی لینک له ${Math.floor(rangeStart/60)}:${String(rangeStart%60).padStart(2,'0')} څخه غږ پیلوي.`:'د درس اورېدو لپاره پورته پلی تڼۍ کېکاږئ. د فایل جلا ډاونلوډ ته اړتیا نشته.')}</p></main><script>(()=>{const start=${hasSharedStart?rangeStart:0},end=${hasSharedRange?rangeEnd:0};if(!(start>0)&&!(end>start))return;const audio=document.querySelector('audio');if(!audio)return;audio.addEventListener('loadedmetadata',()=>{audio.currentTime=Math.min(start,audio.duration||start);});if(end>start)audio.addEventListener('timeupdate',()=>{if(audio.currentTime>=end){audio.pause();audio.currentTime=Math.min(end,audio.duration||end);}});})();</script></body></html>`;
  return new Response(page,{headers:{...cors,'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=60'}});
 }
 const authResponse=await authRoute(req,url,env);if(authResponse)return authResponse;
 if(url.pathname==='/v1/search/published'&&req.method==='GET'){
  const u=await userFor(req,env),phrase=String(url.searchParams.get('q')||'').trim().slice(0,160),take=Math.max(1,Math.min(30,Math.floor(Number(url.searchParams.get('limit'))||30)));
  if(phrase.length<3)return json({items:[]});
  // This route is only invoked after an explicit tap; result rows are bounded and private/premium lessons are excluded.
  const rows=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='publishedLessons' AND lower(data) LIKE ? ORDER BY updated_at DESC LIMIT ?").bind(`%${phrase.toLowerCase()}%`,take).all();
  const items=(rows.results||[]).map(row=>({id:row.path.split('/').pop(),...JSON.parse(row.data)})).filter(row=>row.status==='approved'&&!row.deletedAt&&!row.isPrivate&&!row.isPremium&&!row.item?.isPrivate&&!row.item?.isPremium).map(row=>({id:row.id,item:row.item||{}}));
  return json({items});
 }
 if(url.pathname==='/v1/query'&&req.method==='POST')return queryDocs(req,env,await userFor(req,env));
 if(url.pathname==='/v1/sync/revision'&&req.method==='GET'){
  const row=await env.DB.prepare('SELECT COALESCE(MAX(change_id),0) AS revision FROM library_changes').first();
  return json({revision:Number(row?.revision||0)});
 }
 if(url.pathname==='/v1/sync/published-delta'&&req.method==='GET'){
  const rawAfter=Number(url.searchParams.get('after')||0),rawTake=Number(url.searchParams.get('limit')||300);
  const after=Number.isFinite(rawAfter)?Math.max(0,Math.floor(rawAfter)):0;
  const take=Number.isFinite(rawTake)?Math.max(1,Math.min(500,Math.floor(rawTake))):300;
  const rows=await env.DB.prepare("SELECT change_id,path,doc_id,operation,data,changed_at FROM library_changes WHERE collection_name='publishedLessons' AND change_id>? ORDER BY change_id ASC LIMIT ?").bind(after,take+1).all();
  const items=rows.results||[],hasMore=items.length>take,page=items.slice(0,take);
  const changes=page.map(row=>{
   let data=null;try{data=row.data?JSON.parse(row.data):null;}catch{}
   const item=data?.item||{};
   const privateRow=!!(data?.isPrivate||data?.isPremium||item?.isPrivate||item?.isPremium);
   const publicApproved=data?.status==='approved'&&!privateRow&&!!data?.item;
   return {revision:Number(row.change_id),id:String(row.doc_id),operation:(row.operation==='delete'||!publicApproved)?'remove':'upsert',data:publicApproved?publicDocument(row.path,data):null,changedAt:row.changed_at};
  });
  const current=await env.DB.prepare('SELECT COALESCE(MAX(change_id),0) AS revision FROM library_changes').first();
  const revision=hasMore?Number(page[page.length-1]?.change_id||after):Number(current?.revision||after);
  return json({changes,revision,hasMore});
 }
 if(url.pathname==='/v1/push/register'&&req.method==='POST'){
  const u=await userFor(req,env);if(!u)return json({error:'د Push خبرتیاوو لپاره لومړی حساب ته ننوځئ.'},401);
  const b=await body(req),pushToken=String(b.token||'').trim();
  if(!/^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/.test(pushToken))return json({error:'د Expo Push Token بڼه ناسمه ده.'},400);
  const now=new Date().toISOString();
  await env.DB.prepare('INSERT INTO push_tokens(token,uid,platform,active,created_at,updated_at) VALUES(?,?,?,1,?,?) ON CONFLICT(token) DO UPDATE SET uid=excluded.uid,platform=excluded.platform,active=1,updated_at=excluded.updated_at').bind(pushToken,u.uid,String(b.platform||'unknown').slice(0,20),now,now).run();
  return json({success:true});
 }
 if(url.pathname==='/v1/push/unregister'&&req.method==='POST'){
  const u=await userFor(req,env);if(!u)return json({error:'اجازه نشته.'},401);const b=await body(req);
  await env.DB.prepare('UPDATE push_tokens SET active=0,updated_at=? WHERE token=? AND uid=?').bind(new Date().toISOString(),String(b.token||''),u.uid).run();return json({success:true});
 }

 if(url.pathname.startsWith('/v1/docs/')){const path=cleanPath(url.pathname.slice('/v1/docs/'.length));const u=await userFor(req,env);if(req.method==='GET'){if(!await authorizeDocRead(u,path))return json({error:'اجازه نشته.'},403);const data=await docGet(env,path);return json({data:publicDocument(path,data)??null,exists:!!data});}if(req.method==='PUT'){const b=await body(req);if(!await authorizeDocWrite(u,path,b.data,'PUT'))return json({error:'د دې معلوماتو د ثبت اجازه نشته.'},403);const oldMediaAsset=path.startsWith('mediaAssets/')?await docGet(env,path):null;const mediaNeedsApproval=path.startsWith('mediaAssets/')&&(['approved','published'].includes(String(b.data?.status||''))||['approved','published'].includes(String(oldMediaAsset?.status||'')));if(u&&u.role!=='superadmin'&&(['publishedLessons','formalCourses','appConfig','library_sync_v1'].includes(path.split('/')[0])||mediaNeedsApproval)){const id=makeApprovalId(req);await env.DB.prepare(`INSERT OR IGNORE INTO approval_requests(id,kind,actor_uid,actor_email,payload,status,created_at) VALUES(?,?,?,?,?,'pending',?)`).bind(id,'document',u.uid,u.email,JSON.stringify({path,data:b.data||{},operation:'PUT',merge:!!b.merge,baseHash:await approvalFingerprint(await docGet(env,path))}),new Date().toISOString()).run();await logAction(env,u,'approval_requested',id,{path,operation:'PUT'});return json({success:true,queued:true,approvalId:id,message:'بدلون د منظورۍ لپاره ثبت شو.'},202);}await docPut(env,path,b.data||{},b.merge);return json({success:true});}if(req.method==='DELETE'){const existing=await docGet(env,path);if(!existing||!await authorizeDocWrite(u,path,existing,'DELETE'))return json({error:'اجازه نشته.'},403);if(!admin(u)&&existing.ownerUid!==u.uid&&existing.uid!==u.uid)return json({error:'اجازه نشته.'},403);if(u&&u.role!=='superadmin'&&(['publishedLessons','formalCourses','appConfig','library_sync_v1'].includes(path.split('/')[0])||(path.startsWith('mediaAssets/')&&['approved','published'].includes(String(existing.status||''))))){const id=makeApprovalId(req);await env.DB.prepare(`INSERT OR IGNORE INTO approval_requests(id,kind,actor_uid,actor_email,payload,status,created_at) VALUES(?,?,?,?,?,'pending',?)`).bind(id,'document',u.uid,u.email,JSON.stringify({path,data:existing,operation:'DELETE',baseHash:await approvalFingerprint(existing)}),new Date().toISOString()).run();await logAction(env,u,'approval_requested',id,{path,operation:'DELETE'});return json({success:true,queued:true,approvalId:id,message:'حذف د منظورۍ لپاره ثبت شو.'},202);}await env.DB.prepare('DELETE FROM documents WHERE path=?').bind(path).run();if(path.startsWith('publishedLessons/'))await sendLibraryPush(env,{revision:Number((await env.DB.prepare('SELECT MAX(change_id) AS revision FROM library_changes').first())?.revision||0),lessonId:path.split('/').pop(),body:'له کتابتون څخه یو درس حذف یا لرې شو.'});return json({success:true});}}
 const reviewPreviewMatch=url.pathname.match(/^\/admin\/media-preview\/([^/]+)$/);
 if(reviewPreviewMatch&&req.method==='GET'){
  const u=await userFor(req,env);
  if(!u||!can(u,'review'))return json({error:'د انتظار فایلونو د کتنې اجازه نشته.'},403);
  const id=decodeURIComponent(reviewPreviewMatch[1]);
  const asset=await docGet(env,`mediaAssets/${id}`);
  if(!asset||!['pending','uploading','approved'].includes(asset.status))return json({error:'د کتنې فایل ونه موندل شو.'},404);
  if(u.role==='sectionAdmin'){
   const sk=u.roleData?.sectionKeys||[],fk=u.roleData?.folderKeys||[];
   if(!(sk.includes(asset.section)||fk.includes(`${asset.section}::${asset.folder}`)))return json({error:'دا فایل ستاسې د کتنې په صلاحیت کې نه دی.'},403);
  }
  const obj=await env.MY_BUCKET.get(`media/${id}`);
  if(!obj)return json({error:'اصلي فایل په Cloudflare R2 کې نشته.'},404);
  return new Response(obj.body,{headers:{...cors,'Content-Type':obj.httpMetadata?.contentType||asset.mimeType||'application/octet-stream','Cache-Control':'no-store','Content-Disposition':'inline'}});
 }
 if(url.pathname.startsWith('/v1/qa-media/')){
  const u=await userFor(req,env);if(req.method==='PUT'&&!u)return json({error:'د پوښتنې مېلمه حساب فعال نه دی؛ بیا هڅه وکړئ.'},401);const id=decodeURIComponent(url.pathname.split('/').pop());
  if(req.method==='PUT'){const qaSettings=await docGet(env,'appConfig/scholarQASettings')||{};const maxKB=Math.max(1,Math.min(100000,Math.floor(Number(qaSettings.maxUploadKB)||(Number(qaSettings.maxUploadMB)?Number(qaSettings.maxUploadMB)*1024:25600))));const size=Number(req.headers.get('X-File-Size')||req.headers.get('Content-Length')||0);if(size<=0||size>maxKB*1024)return json({error:`فایل باید تر ${maxKB} KB زیات نه وي.`},413);const mime=req.headers.get('Content-Type')||'audio/mpeg';const kinds=Array.isArray(qaSettings.allowedFileTypes)?qaSettings.allowedFileTypes:['audio','image','document'];const kind=/^audio\//i.test(mime)?'audio':/^image\//i.test(mime)?'image':(/^(application\/pdf|text\/|application\/msword|application\/vnd\.)/i.test(mime)?'document':'');if(!kind||!kinds.includes(kind))return json({error:'د دې ډول فایل لېږلو اجازه د اډمین له خوا فعاله نه ده.'},415);if(u.role==='guest'&&kind!=='audio'&&qaSettings.allowGuestAttachments===false)return json({error:'د مېلمه حساب لپاره د عکس او سند پورته کول د ستر اډمین له خوا بند دي.'},403);const key=`qa/${id}`;await env.MY_BUCKET.put(key,req.body,{httpMetadata:{contentType:mime}});const head=await env.MY_BUCKET.head(key);if(!head||Number(head.size)!==size){try{await env.MY_BUCKET.delete(key)}catch{}return json({error:'د غږیز فایل بشپړتیا تایید نه شوه.'},409);}await docPut(env,`scholarQAMedia/${id}`,{id,ownerUid:u.uid,mimeType:mime,size,uploadComplete:true,createdAt:new Date().toISOString()});return json({success:true,id,size});}
  if(req.method==='GET'){const media=await docGet(env,`scholarQAMedia/${id}`);if(!media)return json({error:'فایل ونه موندل شو.'},404);const ticket=await verify(new URL(req.url).searchParams.get('ticket')||'',env.AUTH_SECRET);await ensureQAMediaLinkTable(env);const link=await env.DB.prepare('SELECT question_id FROM qa_media_links WHERE media_id=? ORDER BY created_at DESC LIMIT 1').bind(id).first();const q=link?await docGet(env,`scholarQuestions/${link.question_id}`):null;const profile=u?await docGet(env,`scholarQAProfiles/${u.uid}`):null;const validTicket=ticket?.qaMedia===true&&ticket.mediaId===id&&typeof ticket.sub==='string'&&!!ticket.sub&&!!ticket.nonce;
    if(!validTicket)return json({error:'د غږ د اورېدو خوندي ټکټ ناسم یا ختم شوی دی.'},403);
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS qa_media_tickets(nonce TEXT PRIMARY KEY, uid TEXT NOT NULL, media_id TEXT NOT NULL, expires_at INTEGER NOT NULL)').run();
    const used=await env.DB.prepare('INSERT OR IGNORE INTO qa_media_tickets(nonce,uid,media_id,expires_at) VALUES(?,?,?,?)').bind(ticket.nonce,ticket.sub,id,Number(ticket.exp||0)).run();
    if(Number(used.meta?.changes||0)===0)return json({error:'دا د اورېدو لینک مخکې کارول شوی؛ نوی لینک ترلاسه کړئ.'},403);
    if(q?.answer?.voiceMediaId===id&&Number(q.answer.maxListens)>0&&!ticket.download){
     await env.DB.prepare('CREATE TABLE IF NOT EXISTS qa_answer_listens(question_id TEXT NOT NULL, uid TEXT NOT NULL, play_count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY(question_id,uid))').run();
     const limit=Math.max(1,Math.min(100,Number(q.answer.maxListens)||1));
     const quota=await env.DB.prepare('INSERT INTO qa_answer_listens(question_id,uid,play_count,updated_at) VALUES(?,?,1,?) ON CONFLICT(question_id,uid) DO UPDATE SET play_count=play_count+1,updated_at=excluded.updated_at WHERE play_count<?').bind(q.id,ticket.sub,new Date().toISOString(),limit).run();
     if(Number(quota.meta?.changes||0)===0)return json({error:'د دې عالم د ځواب د اورېدو ټاکل شوی شمېر مو بشپړ کړی دی.'},403);
    }
    const obj=await env.MY_BUCKET.get(`qa/${id}`);if(!obj)return json({error:'غږیز فایل ونه موندل شو.'},404);return new Response(obj.body,{headers:{...cors,'Content-Type':media.mimeType||'audio/mpeg','Content-Disposition':ticket.download?'attachment; filename="scholar-answer-audio"':'inline','Cache-Control':'private, no-store'}});}
  return json({error:'Method not allowed'},405);
 }
  if(url.pathname.startsWith('/share/qa/')&&req.method==='GET'){
   const id=decodeURIComponent(url.pathname.split('/').pop()),q=await docGet(env,`scholarQuestions/${id}`);
   if(!q||q.status!=='published'||q.answer?.publicAllowed!==true||q.answer?.audience!=='public')return new Response('دا ځواب عام نه دی یا نور د شریکولو لپاره موجود نه دی.',{status:404,headers:{...cors,'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
   const esc=value=>String(value||'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
   const audio=q.answer.voiceMediaId?'<p>غږیز ځواب د اورېدو د ټاکل شوي محدودیت د ساتلو لپاره یوازې د میراث اسلام اپلیکیشن کې واورئ.</p>':'';
   const refs=(q.answer.references||[]).map(r=>`<li>${esc(r.title)}${r.author?` — ${esc(r.author)}`:''}${r.volume?`، جلد ${esc(r.volume)}`:''}${r.page?`، مخ ${esc(r.page)}`:''}</li>`).join('');
   const app='https://play.google.com/store/apps/details?id=com.bookstore13579.mirathislam';
   const html=`<!doctype html><html lang="ps"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>د میراث اسلام – د عالم ځواب</title><style>body{margin:0;padding:22px;background:#17231b;color:#fff8e8;font-family:system-ui,sans-serif;line-height:1.9}main{max-width:760px;margin:auto;background:#20372a;border:1px solid #53634e;border-radius:16px;padding:20px}h1,h2{color:#e4c879}audio{width:100%;margin:14px 0}a{display:inline-block;background:#e4c879;color:#18231b;padding:10px 16px;border-radius:9px;text-decoration:none;font-weight:bold}</style><main><h1>د میراث اسلام علمي ځواب</h1><h2>${esc(q.section)}</h2><p>${esc(q.answer.authorName||'د عالم ځواب')}</p><p>${esc(q.answer.text).replace(/\n/g,'<br>')}</p>${audio}${q.answer.transcript?`<h2>د غږ متن</h2><p>${esc(q.answer.transcript).replace(/\n/g,'<br>')}</p>`:''}${refs?`<h2>حوالې</h2><ul>${refs}</ul>`:''}<p><a href="${app}">د میراث اسلام اپلیکیشن ترلاسه کړئ</a></p></main></html>`;
   return new Response(html,{headers:{...cors,'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=60','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; media-src 'self';"}});
  }
  if(url.pathname==='/bootstrap/temporary-superadmin'&&req.method==='POST')return json({error:'د ستر اډمین جوړول د دې لارې بند دي؛ ستر اډمین یوازې د Gmail له موجوده حساب څخه ننوتلای شي.'},410);
  if(url.pathname.startsWith('/admin/'))return adminRoute(req,url,env,await userFor(req,env));
 if(url.pathname.startsWith('/v1/call/'))return formalCall(req,url,env,await userFor(req,env));
 if(url.pathname==='/bootstrap/superadmin'&&req.method==='POST'){if(!env.BOOTSTRAP_ADMIN_EMAIL)return json({error:'په Cloudflare کې BOOTSTRAP_ADMIN_EMAIL Secret نه دی برابر شوی.'},503);const u=await userFor(req,env);if(!u||u.email.toLowerCase()!==String(env.BOOTSTRAP_ADMIN_EMAIL).trim().toLowerCase())return json({error:'دا حساب د BOOTSTRAP_ADMIN_EMAIL له ټاکل شوي Gmail سره برابر نه دی؛ هماغه تایید شوی Gmail وکاروئ.'},403);const verified=await env.DB.prepare('SELECT email_verified FROM users WHERE uid=?').bind(u.uid).first();if(!verified||Number(verified.email_verified)!==1)return json({error:'لومړی Gmail تایید کړئ.'},403);const roles=await env.DB.prepare("SELECT path,data FROM documents WHERE collection_name='userRoles'").all();const existing=(roles.results||[]).map(x=>({path:x.path,...JSON.parse(x.data)})).filter(x=>x.role==='superadmin'&&x.active!==false);if(existing.some(x=>x.path!==`userRoles/${u.uid}`))return json({error:'ستر اډمین له مخکې ټاکل شوی؛ د دویم لومړني ستر اډمین جوړول بند دي.'},409);const already=existing.some(x=>x.path===`userRoles/${u.uid}`);await docPut(env,`userRoles/${u.uid}`,{uid:u.uid,email:u.email,role:'superadmin',active:true,emailVerified:true,permissions:{},updatedAt:new Date().toISOString()});if(!already)await logAction(env,u,'superadmin_bootstrap',u.uid,{});return json({success:true,alreadyConfigured:already});}
 if(url.pathname.startsWith('/upload-multipart/')){
  const u=await userFor(req,env);
  if(!u)return json({error:'لومړی حساب ته ننوځئ.'},401);
  const parts=url.pathname.split('/').filter(Boolean);
  const id=decodeURIComponent(parts[1]||'');
  const asset=await docGet(env,`mediaAssets/${id}`);
  if(!asset)return json({error:'د فایل معلومات په D1 کې ونه موندل شول؛ د اپلوډ ثبت بشپړ نه دی.'},404);
  if(!can(u,'upload')&&!can(u,'manageAudio'))return json({error:'ستاسې د حساب لپاره د upload یا manageAudio صلاحیت په سرور کې فعال نه دی.'},403);
  if(!admin(u)&&asset.ownerUid!==u.uid)return json({error:'د فایل ثبت شوی مالک او اوسنی حساب یو شان نه دي.'},403);
  if(!['uploading','pending'].includes(asset.status))return json({error:'د فایل حالت د اپلوډ اجازه نه لري.'},409);
  const op=parts[2]||'';
  if(op==='init'&&req.method==='POST'){
   const size=Number(asset.size||0);
   if(!size||size>5*1024*1024*1024)return json({error:'د فایل اندازه باید تر ۵ GB کمه وي.'},413);
   if(asset.multipartUploadId)return json({success:true,uploadId:asset.multipartUploadId,reused:true});
   const upload=await env.MY_BUCKET.createMultipartUpload(`media/${id}`,{httpMetadata:{contentType:asset.mimeType||'application/octet-stream'}});
   await docPut(env,`mediaAssets/${id}`,{...asset,multipartUploadId:upload.uploadId,multipartStartedAt:new Date().toISOString()});
   return json({success:true,uploadId:upload.uploadId});
  }
  if(op==='part'&&req.method==='PUT'){
   const uploadId=String(parts[3]||''),partNumber=Number(parts[4]||0);
   if(!uploadId||uploadId!==asset.multipartUploadId||!Number.isInteger(partNumber)||partNumber<1||partNumber>10000)return json({error:'د multipart برخه ناسم ده.'},400);
   const upload=env.MY_BUCKET.resumeMultipartUpload(`media/${id}`,uploadId);
   const result=await upload.uploadPart(partNumber,req.body);
   return json({success:true,partNumber,etag:result.etag});
  }
  if(op==='complete'&&req.method==='POST'){
   const b=await body(req),uploadId=String(b.uploadId||'');
   if(!uploadId||uploadId!==asset.multipartUploadId||!Array.isArray(b.parts)||!b.parts.length)return json({error:'د بشپړولو معلومات ناسم دي.'},400);
   const upload=env.MY_BUCKET.resumeMultipartUpload(`media/${id}`,uploadId);
   await upload.complete(b.parts.map(p=>({partNumber:Number(p.partNumber),etag:String(p.etag)})));
   const head=await env.MY_BUCKET.head(`media/${id}`);
   if(!head||Number(head.size)!==Number(asset.size)){
    try{await env.MY_BUCKET.delete(`media/${id}`);}catch(e){}
    return json({error:'د فایل بشپړتیا تایید نه شوه.',expectedSize:Number(asset.size),actualSize:head?.size??null},409);
   }
   const next={...asset,status:'pending',uploadComplete:true,uploadedSize:Number(head.size),uploadedAt:new Date().toISOString()};
   delete next.multipartUploadId;
   await docPut(env,`mediaAssets/${id}`,next);
   return json({success:true,id,size:Number(head.size),verified:true,multipart:true});
  }
  if(op==='abort'&&req.method==='POST'){
   const b=await body(req),uploadId=String(b.uploadId||asset.multipartUploadId||'');
   if(uploadId&&uploadId===asset.multipartUploadId){try{await env.MY_BUCKET.resumeMultipartUpload(`media/${id}`,uploadId).abort();}catch(e){}}
   const next={...asset};delete next.multipartUploadId;await docPut(env,`mediaAssets/${id}`,next);
   return json({success:true});
  }
  return json({error:'د multipart اپلوډ غوښتنه ناسمه ده.'},405);
 }
 if(url.pathname.startsWith('/upload/')&&req.method==='PUT'){
  const u=await userFor(req,env);
  if(!u)return json({error:'لومړی حساب ته ننوځئ.'},401);
  const id=decodeURIComponent(url.pathname.split('/').pop());
  const asset=await docGet(env,`mediaAssets/${id}`);
  if(!asset)return json({error:'د فایل معلومات په D1 کې ونه موندل شول؛ د اپلوډ ثبت بشپړ نه دی.'},404);
  if(!can(u,'upload')&&!can(u,'manageAudio'))return json({error:'ستاسې د حساب لپاره د upload یا manageAudio صلاحیت په سرور کې فعال نه دی.'},403);
  if(!admin(u)&&asset.ownerUid!==u.uid)return json({error:'د فایل ثبت شوی مالک او اوسنی حساب یو شان نه دي.'},403);
  if(!['uploading','pending'].includes(asset.status))return json({error:'د دې فایل د اپلوډ حالت اجازه نه لري.'},409);
  const size=Number(req.headers.get('X-File-Size')||req.headers.get('Content-Length')||0);
  const contentLength=Number(req.headers.get('Content-Length')||size);
  if(size<=0||size>100*1024*1024||contentLength>100*1024*1024)return json({error:'فایل له ۱۰۰ MB څخه لوی دی.'},413);
  const key=`media/${id}`;
  await env.MY_BUCKET.put(key,req.body,{httpMetadata:{contentType:req.headers.get('Content-Type')||asset.mimeType||'application/octet-stream'}});
  const head=await env.MY_BUCKET.head(key);
  if(!head||Number(head.size)!==size){
   try{await env.MY_BUCKET.delete(key);}catch(e){}
   return json({error:'د فایل بشپړتیا تایید نه شوه؛ فایل بیا پورته کړئ.',expectedSize:size,actualSize:head?.size??null},409);
  }
  await docPut(env,`mediaAssets/${id}`,{
   ...asset,status:'pending',uploadComplete:true,uploadedSize:Number(head.size),uploadedAt:new Date().toISOString()
  });
  return json({success:true,id,size:Number(head.size),verified:true});
 }
 if(url.pathname.startsWith('/media/')){const u=await userFor(req,env);const id=decodeURIComponent(url.pathname.split('/').pop());if(req.method==='DELETE'){if(!u)return json({error:'اجازه نشته.'},403);const asset=await docGet(env,`mediaAssets/${id}`);const permitted=can(u,'deleteContent')||can(u,'manageAudio');const ownDraft=asset&&asset.ownerUid===u.uid&&['uploading','pending','rejected'].includes(asset.status)&&can(u,'upload');if(!asset||(!permitted&&!ownDraft))return json({error:'د آډیو فایل د حذف اجازه نشته.'},403);if(u.role!=='superadmin'&&!ownDraft){const requestId=makeApprovalId(req);await env.DB.prepare(`INSERT OR IGNORE INTO approval_requests(id,kind,actor_uid,actor_email,payload,status,created_at) VALUES(?,?,?,?,?,'pending',?)`).bind(requestId,'r2-delete',u.uid,u.email,JSON.stringify({mediaId:id,baseHash:await approvalFingerprint(asset)}),new Date().toISOString()).run();await logAction(env,u,'approval_requested',requestId,{mediaId:id,operation:'R2_DELETE'});return json({success:true,queued:true,approvalId:requestId,message:'د فایل حذف د ستر اډمین منظورۍ ته ولېږل شو.'},202);}await env.MY_BUCKET.delete(`media/${id}`);return json({success:true});}if(req.method==='GET'){const asset=await docGet(env,`mediaAssets/${id}`);if(!asset)return json({error:'فایل ونه موندل شو.'},404);if((asset.isPrivate||asset.isPremium)&&!admin(u)){const ticket=await verify(url.searchParams.get('ticket')||'',env.AUTH_SECRET);if(!u||!ticket||ticket.sub!==u.uid||ticket.mediaId!==id||ticket.courseId!==asset.premiumCourseId||ticket.exp<=Date.now()/1000)return json({error:'د خصوصي فایل د اورېدو اجازه نشته یا موده یې ختمه شوې ده.'},403);const grant=await env.DB.prepare('SELECT active,expires_at FROM premium_course_access WHERE course_id=? AND uid=?').bind(ticket.courseId,u.uid).first();if(!grant||Number(grant.active)!==1||(grant.expires_at&&Number(grant.expires_at)<=Date.now()))return json({error:'د خصوصي کورس اجازه لغوه شوې یا ختمه شوې ده.'},403);}else if(!admin(u)&&!['published','approved'].includes(asset.status))return json({error:'فایل ونه موندل شو.'},404);const objectKey=`media/${id}`;const rangeHeaders=req.headers.has('If-Range')?undefined:req.headers;let obj;try{obj=await env.MY_BUCKET.get(objectKey,{range:rangeHeaders});}catch(rangeError){if(rangeError instanceof Error&&String(rangeError.message||'').endsWith('(10039)')){const head=await env.MY_BUCKET.head(objectKey);if(!head)return json({error:'فایل په R2 کې نشته.'},404);return new Response(null,{status:416,headers:{...cors,'Content-Range':`bytes */${head.size}`,'Accept-Ranges':'bytes'}});}throw rangeError;}if(!obj)return json({error:'فایل په R2 کې نشته.'},404);const responseHeaders=new Headers(cors);obj.writeHttpMetadata(responseHeaders);responseHeaders.set('Cache-Control',(asset.isPrivate||asset.isPremium)?'private, no-store':(asset.status==='approved'||asset.status==='published'?'public, max-age=300, s-maxage=300':'private, no-store'));responseHeaders.set('Accept-Ranges','bytes');if(obj.httpEtag)responseHeaders.set('ETag',obj.httpEtag);if(obj.size!=null)responseHeaders.set('Content-Length',String(obj.size));const returnedRange=obj.range;if(returnedRange&&typeof returnedRange.offset==='number'&&typeof returnedRange.length==='number'&&returnedRange.length>0&&returnedRange.length<obj.size){const rangeEnd=returnedRange.offset+returnedRange.length-1;responseHeaders.set('Content-Range',`bytes ${returnedRange.offset}-${rangeEnd}/${obj.size}`);responseHeaders.set('Content-Length',String(returnedRange.length));return new Response(obj.body,{status:206,headers:responseHeaders});}return new Response(obj.body,{headers:responseHeaders});}}
 return json({error:'Not found'},404);
 }catch(e){console.error('Worker request failed:',e?.message||e);return json({error:'سیستم کې لنډمهاله ستونزه رامنځته شوه. مهرباني وکړئ لږ وروسته بیا هڅه وکړئ.'},500);}}};
