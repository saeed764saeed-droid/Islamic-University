import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { unzip } from 'react-native-zip-archive';
import { collection, getDocs, query, where, doc, setDoc, deleteDoc, getFunctions, httpsCallable, auth, db, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from './cloudflareClient';

const GOLD = '#E4C879';
const BG = '#17231B';
const CARD = '#20372A';
const WHITE = '#FFF8E8';
const MUTED = '#D0C9B5';
const MEDIA_WORKER_URL = 'https://islamic-university-storage.saeed764saeed.workers.dev';

export default function FormalLearning({ user, role, localPublishedLessons = [], canUploadCourses = false, canUploadPremiumCourses = false, canManageAudioRoute = false, onBack, onSettings, onOpenLesson }) {
  const [courses, setCourses] = useState([]);
  const [publishedLessons, setPublishedLessons] = useState([]);
  const [enrollments, setEnrollments] = useState({});
  const [selected, setSelected] = useState(null);
  const [certificate, setCertificate] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [studentPassword, setStudentPassword] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [passPercent, setPassPercent] = useState('70');
  const [isPremium, setIsPremium] = useState(false);
  const [archiveCourseTitle, setArchiveCourseTitle] = useState('');
  const [archiveCourseDescription, setArchiveCourseDescription] = useState('');
  const [accessCourseId, setAccessCourseId] = useState('');
  const [accessEmail, setAccessEmail] = useState('');
  const [accessLimit, setAccessLimit] = useState('1');
  const [accessExpiry, setAccessExpiry] = useState('');
  const [accessRows, setAccessRows] = useState([]);
  const [accessHistory, setAccessHistory] = useState([]);
  const [selectedLessonIds, setSelectedLessonIds] = useState([]);
  const [lessonPickerSection, setLessonPickerSection] = useState('');
  const [lessonPickerFolder, setLessonPickerFolder] = useState('');
  const [lessonPickerLimit, setLessonPickerLimit] = useState(40);
  const [questionsJson, setQuestionsJson] = useState('[\n  {"question":"د ازموینې پوښتنه ولیکئ","options":["لومړی ځواب","دویم ځواب","درېیم ځواب","څلورم ځواب"],"correctIndex":0}\n]');
  const [answers, setAnswers] = useState({});
  const [premiumAudioOutputRoute, setPremiumAudioOutputRoute] = useState('default');
  const isAdmin = ['superadmin', 'admin'].includes(role) || canUploadCourses;
  const isSuperAdmin = role === 'superadmin';
  const functions = getFunctions();
  const call = name => httpsCallable(functions, name);

  // د کورس د درسونو ټاکنه د اپ له محلي کتابتون څخه کېږي؛ د هر ځل پرانیستلو پر مهال ټول publishedLessons له D1 نه لوستل نه کېږي.
  const courseCacheKey = 'mirath_formal_courses_cache_v1';
  const courseRefreshKey = `mirath_formal_courses_refresh_v1:${String(user?.uid||'guest')}`;
  const audioRouteCacheKey = 'mirath_premium_audio_route_cache_v1';
  const enrollmentCacheKey = `mirath_course_enrollments_cache_v1:${String(user?.uid||'guest')}`;
  useEffect(() => {
    let active = true;
    setPublishedLessons((Array.isArray(localPublishedLessons) ? localPublishedLessons : [])
      .filter(item => item && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId && item.cloudReviewStatus === 'approved'));
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(courseCacheKey);
        const cached = raw ? JSON.parse(raw) : [];
        if (active && Array.isArray(cached)) setCourses(cached.filter(course => course && course.isPremium !== true && course.isPrivate !== true));
        const savedRoute = await AsyncStorage.getItem(audioRouteCacheKey);
        if (active && ['default','earpiece','speaker','bluetooth'].includes(savedRoute)) setPremiumAudioOutputRoute(savedRoute);
      } catch (_) {}
      if (active) setLoading(false);
    })();
    return () => { active = false; };
  }, [localPublishedLessons]);

  // د زده‌کوونکي پرمختګ هم د سکرین پرانیستلو پر مهال یوازې له محلي Cache څخه لوستل کېږي.
  // سروري Sync د لاسي تازه کولو یا د همدې سکرین د اړین بدلون پر مهال ترسره کېږي.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(enrollmentCacheKey);
        const cached = raw ? JSON.parse(raw) : {};
        if (active && cached && typeof cached === 'object' && !Array.isArray(cached)) setEnrollments(cached);
      } catch (_) {}
    })();
    return () => { active = false; };
  }, [enrollmentCacheKey]);

  async function persistEnrollment(courseId, patch) {
    const updated = { ...enrollments, [courseId]: { ...(enrollments[courseId] || {}), uid: user?.uid, courseId, completedLessonIds: [], ...patch } };
    setEnrollments(updated);
    await AsyncStorage.setItem(enrollmentCacheKey, JSON.stringify(updated)).catch(() => {});
  }

  async function refreshEnrollments() {
    if (!user?.uid) return;
    const snap = await getDocs(query(collection(db, 'courseEnrollments'), where('uid', '==', user.uid)));
    const next = {};
    snap.docs.forEach(d => { const value = d.data(); next[value.courseId] = { id: d.id, ...value }; });
    setEnrollments(next);
    await AsyncStorage.setItem(enrollmentCacheKey, JSON.stringify(next)).catch(() => {});
  }

  async function registerStudent() {
    if (!studentEmail.trim() || studentPassword.length < 8) { setMessage('معتبر ایمیل او لږ تر لږه ۸ توري پاسورډ ولیکئ.'); return; }
    setBusy(true); setMessage('');
    try {
      const credential = await createUserWithEmailAndPassword(auth, studentEmail.trim(), studentPassword);
      await signOut(auth);
      setStudentPassword('');
      setMessage('د زده‌کوونکي حساب جوړ شو. اوس د خپل ایمیل او پاسورډ له لارې ننوتل وکړئ.');
    } catch (e) { setMessage(e.message || 'د زده کوونکي حساب جوړ نه شو.'); }
    finally { setBusy(false); }
  }
  async function loginStudent() {
    if (!studentEmail.trim() || !studentPassword) { setMessage('ایمیل او پاسورډ ولیکئ.'); return; }
    setBusy(true); setMessage('');
    try {
      const credential = await signInWithEmailAndPassword(auth, studentEmail.trim(), studentPassword);
      await credential.user.getIdToken(true); setStudentPassword(''); setMessage('رسمي زده‌کوونکي حساب ته ننوتل بریالي شول.');
    } catch (e) { setMessage(e.message || 'ننوتل ناکام شول.'); }
    finally { setBusy(false); }
  }

  async function refreshCourses() {
    const snap = await getDocs(query(collection(db, 'formalCourses'), where('published', '==', true)));
    const next = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    setCourses(next);
    // Private/premium course metadata must not survive in a shared device cache.
    const publicOnly = next.filter(course => course && course.isPremium !== true && course.isPrivate !== true);
    await AsyncStorage.setItem(courseCacheKey, JSON.stringify(publicOnly)).catch(() => {});
    return next;
  }
  async function manualRefreshCourses() {
    const last = Number(await AsyncStorage.getItem(courseRefreshKey).catch(() => 0)) || 0;
    const remaining = 24 * 60 * 60 * 1000 - (Date.now() - last);
    if (last && remaining > 0) {
      setMessage(`د کورسونو تازه کول په ۲۴ ساعتونو کې یو ځل اجازه لري؛ شاوخوا ${Math.ceil(remaining / 3600000)} ساعته وروسته بیا هڅه وکړئ.`);
      return;
    }
    setLoading(true);
    try {
      await refreshCourses();
      await refreshEnrollments();
      try {
        const settings = await call('getScholarQASettings')({});
        const route = settings.data?.premiumAudioOutputRoute || settings.data?.audioOutputRoute || 'default';
        if (['default','earpiece','speaker','bluetooth'].includes(route)) {
          setPremiumAudioOutputRoute(route);
          await AsyncStorage.setItem(audioRouteCacheKey, route).catch(() => {});
        }
      } catch (_) {}
      await AsyncStorage.setItem(courseRefreshKey, String(Date.now()));
      setMessage('د کورسونو محلي معلومات تازه شول.');
    } catch (e) {
      setMessage(`د کورسونو تازه کول ناکام شول: ${e.message || e}`);
    } finally { setLoading(false); }
  }
  async function enroll(course) {
    if (!user) { Alert.alert('رسمي زده کړه', 'د رسمي کورس لپاره لومړی د ایمیل او پاسورډ له لارې حساب جوړ او ننوتل وکړئ.', [{ text: 'تنظیمات', onPress: onSettings }, { text: 'بېرته' }]); return; }
    setBusy(true); setMessage('');
    try { await call('enrollFormalCourse')({ courseId: course.id }); await persistEnrollment(course.id, { ...(enrollments[course.id] || {}), uid: user.uid, courseId: course.id, completedLessonIds: enrollments[course.id]?.completedLessonIds || [], updatedAt: new Date().toISOString() }); setMessage('په رسمي کورس کې ثبت شوئ.'); }
    catch (e) { setMessage(e.message || 'ثبت ناکام شو.'); }
    finally { setBusy(false); }
  }
  async function completeLesson(course, lessonId) {
    setBusy(true); setMessage('');
    try { await call('completeFormalLesson')({ courseId: course.id, lessonId }); const prior = enrollments[course.id] || {}; const completedLessonIds = [...new Set([...(prior.completedLessonIds || []), lessonId])]; await persistEnrollment(course.id, { ...prior, uid: user?.uid, courseId: course.id, completedLessonIds, updatedAt: new Date().toISOString() }); setMessage('د درس بشپړېدل ثبت شول.'); }
    catch (e) { setMessage(e.message || 'د درس ثبت ناکام شو.'); }
    finally { setBusy(false); }
  }
  async function submitExam(course) {
    const questions = Array.isArray(course.examQuestions) ? course.examQuestions : [];
    const missing = questions.some((q, i) => !Number.isInteger(answers[i]));
    if (missing) { setMessage('مهرباني وکړئ ټولو پوښتنو ته ځواب ورکړئ.'); return; }
    setBusy(true); setMessage('');
    try {
      const result = await call('submitFormalExam')({ courseId: course.id, answers: questions.map((_, i) => answers[i]) });
      if (result.data?.passed) { setCertificate(result.data.certificate); await persistEnrollment(course.id, { ...(enrollments[course.id] || {}), uid: user?.uid, courseId: course.id, certificateId: result.data.certificate?.id, updatedAt: new Date().toISOString() }); }
      setMessage(`ستاسې نمرې: ${result.data.score}% — ${result.data.passed ? 'ازموینه مو بریالۍ کړه.' : 'دا ځل بریالي نه شوئ؛ بیا هڅه کولای شئ.'}`);
    } catch (e) { setMessage(e.message || 'ازموینه ثبت نه شوه.'); }
    finally { setBusy(false); }
  }
  async function saveAudioOutputRoute(value) {
    if (!canManageAudioRoute) { setMessage('د غږ مسیر د بدلولو اجازه نه لرئ.'); return; }
    setBusy(true); setMessage('');
    try { const result = await call('setScholarQASettings')({ premiumAudioOutputRoute: value }); if (result.data?.queued) { setMessage('د غږ مسیر بدلون د ستر اډمین د منظورۍ لپاره واستول شو؛ تر منظورۍ مخکې پخوانی مسیر فعال پاتې کېږي.'); } else { setPremiumAudioOutputRoute(value); await AsyncStorage.setItem(audioRouteCacheKey,value).catch(()=>{}); setMessage('د خصوصي او قیمتي کورسونو د غږ مسیر خوندي شو؛ د زده‌کوونکو په پلی‌بک کې به د همدې تنظیم له مخې تطبیق شي.'); } }
    catch (error) { setMessage(error.message || 'د غږ مسیر خوندي نه شو.'); }
    finally { setBusy(false); }
  }

  async function createCourse() {
    if (!title.trim() || selectedLessonIds.length === 0) { setMessage('د کورس نوم او لږ تر لږه یو تایید شوی درس وټاکئ.'); return; }
    let examQuestions;
    try { examQuestions = JSON.parse(questionsJson); } catch (_) { setMessage('د ازموینې پوښتنې سم JSON نه دي.'); return; }
    setBusy(true); setMessage('');
    try {
      const created = await call('saveFormalCourse')({ title: title.trim(), description: description.trim(), passPercent: Number(passPercent), lessonIds: selectedLessonIds, examQuestions, published: true, isPremium });
      setTitle(''); setDescription(''); setSelectedLessonIds([]); setIsPremium(false); await refreshCourses(); if (isPremium) setAccessCourseId(created.data.id); setMessage(isPremium ? 'خصوصي کورس جوړ شو. اوس د Gmail حسابونو لپاره د اورېدو اجازه وټاکئ.' : 'رسمي کورس جوړ او خپور شو.');
    } catch (e) { setMessage(e.message || 'کورس جوړ نه شو.'); }
    finally { setBusy(false); }
  }
  async function loadAccessRows(courseId) {
    if (!courseId) { setAccessRows([]); setAccessHistory([]); return; }
    try { const result = await call('listPremiumCourseAccess')({ courseId }); setAccessRows(result.data?.items || []); setAccessHistory(result.data?.history || []); }
    catch (e) { setMessage(e.message || 'د اجازو لېست ونه لوستل شو.'); }
  }
  async function grantPremiumAccess() {
    if (!accessCourseId || !accessEmail.trim()) { setMessage('خصوصي کورس او د کاروونکي Gmail ولیکئ.'); return; }
    const limitValue = accessLimit.trim().toLowerCase() === 'unlimited' || accessLimit.trim() === '-1' ? -1 : Number(accessLimit);
    if (!(limitValue === -1 || (Number.isInteger(limitValue) && limitValue >= 1 && limitValue <= 1000))) { setMessage('د اورېدو شمېر ۱ تر ۱۰۰۰ یا unlimited ولیکئ.'); return; }
    let expiry = null;
    if (accessExpiry.trim()) { if (!/^\d{4}-\d{2}-\d{2}$/.test(accessExpiry.trim())) { setMessage('د ختمېدو نېټه د YYYY-MM-DD په بڼه ولیکئ.'); return; } expiry = `${accessExpiry.trim()}T23:59:59.000Z`; }
    setBusy(true); setMessage('');
    try { await call('setPremiumCourseAccess')({ courseId: accessCourseId, email: accessEmail.trim(), maxPlays: limitValue, expiresAt: expiry }); setAccessEmail(''); await loadAccessRows(accessCourseId); setMessage('د Gmail لپاره خصوصي اجازه فعاله شوه.'); }
    catch (e) { setMessage(e.message || 'اجازه ورنه کړل شوه.'); } finally { setBusy(false); }
  }
  async function revokePremiumAccess(uid) {
    setBusy(true); try { await call('revokePremiumCourseAccess')({ courseId: accessCourseId, uid }); await loadAccessRows(accessCourseId); setMessage('د کاروونکي اجازه لغوه شوه.'); } catch (e) { setMessage(e.message || 'اجازه لغوه نه شوه.'); } finally { setBusy(false); }
  }
  async function extendPremiumAccess(uid) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(accessExpiry.trim())) { setMessage('لومړی د نوې ختمېدو نېټه د YYYY-MM-DD په بڼه ولیکئ.'); return; }
    setBusy(true); try { await call('extendPremiumCourseAccess')({ courseId: accessCourseId, uid, expiresAt: `${accessExpiry.trim()}T23:59:59.000Z` }); await loadAccessRows(accessCourseId); setMessage('د اجازې موده وغځول شوه؛ د مخکې اورېدلو شمېر ساتل شوی.'); } catch (e) { setMessage(e.message || 'موده ونه غځېده.'); } finally { setBusy(false); }
  }

  async function collectAudioFiles(folderUri, output = []) {
    const names = await FileSystem.readDirectoryAsync(folderUri);
    for (const name of names) {
      const uri = `${folderUri.replace(/\/$/, '')}/${name}`;
      const info = await FileSystem.getInfoAsync(uri);
      if (info.isDirectory) await collectAudioFiles(uri, output);
      else if (/\.(mp3|m4a|aac|wav|ogg)$/i.test(name)) output.push({ uri, name, size: Number(info.size || 0) });
    }
    return output;
  }

  async function uploadPrivateArchive() {
    if (!isSuperAdmin && !canUploadPremiumCourses) { setMessage('د خصوصي کورس اپلوډ لپاره د ستر اډمین ځانګړې اجازه اړینه ده.'); return; }
    if (!auth.currentUser) { setMessage('لومړی د ستر اډمین تایید شوي حساب ته ننوزئ.'); return; }
    if (!archiveCourseTitle.trim()) { setMessage('د خصوصي کورس نوم ولیکئ.'); return; }
    setBusy(true); setMessage('');
    let extractDir = '';
    const uploadedIds = [];
    const createdMediaIds = [];
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.[0]) { setBusy(false); return; }
      const archive = picked.assets[0];
      const archiveName = String(archive.name || archive.uri || '');
      const isZip = /\.zip$/i.test(archiveName);
      const isAudio = /\.(mp3|m4a|aac|wav|ogg)$/i.test(archiveName);
      if (/\.rar$/i.test(archiveName)) throw new Error('د RAR فایل مستقیم نه خلاصیږي؛ په WinRAR کې یې ZIP کړئ.');
      if (!isZip && !isAudio) throw new Error('د خصوصي کورس لپاره ZIP یا MP3، M4A، AAC، WAV او OGG فایل وټاکئ.');
      if (Number(archive.size || 0) > 5 * 1024 * 1024 * 1024) throw new Error('فایل له ۵ GB څخه لوی دی.');
      let files;
      if (isZip) {
        extractDir = `${FileSystem.cacheDirectory}premium-archive-${Date.now()}`;
        await FileSystem.makeDirectoryAsync(extractDir, { intermediates: true });
        setMessage('ZIP فایل خلاصیږي...');
        await unzip(archive.uri, extractDir);
        files = await collectAudioFiles(extractDir);
      } else {
        files = [{ uri: archive.uri, name: archive.name, size: Number(archive.size || 0) }];
      }
      if (!files.length) throw new Error('په ZIP کې MP3، M4A، AAC، WAV یا OGG آډیو ونه موندل شوه.');
      if (files.length > 100) throw new Error('په یوه کورس کې تر ۱۰۰ آډیو فایلونو پورې اجازه ده؛ آرشیفونه جلا کړئ.');
      const expandedAudioBytes = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
      if (expandedAudioBytes > 5 * 1024 * 1024 * 1024) throw new Error('د کورس ټول فایلونه له ۵ GB زیات دي؛ په جلا کورسونو یې ووېشئ.');
      const lessons = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file.size || file.size > 5 * 1024 * 1024 * 1024) throw new Error(`${file.name}: فایل له ۵ GB څخه لوی دی.`);
        setMessage(`آډیو پورته کېږي: ${i + 1}/${files.length} — ${file.name}`);
        const mediaId = `pm_${Date.now()}_${Math.random().toString(36).slice(2,10)}_${i}`;
        const lessonId = `pl_${Date.now()}_${i}_${Math.random().toString(36).slice(2,7)}`;
        const ext = (file.name.match(/\.[^.]+$/) || ['.mp3'])[0].toLowerCase();
        const mimeType = ({'.mp3':'audio/mpeg','.m4a':'audio/mp4','.aac':'audio/aac','.wav':'audio/wav','.ogg':'audio/ogg'})[ext] || 'application/octet-stream';
        const storagePath = `pending/${auth.currentUser.uid}/${mediaId}/${file.name.replace(/[\\/]/g,'_').slice(-100)}`;
        const assetData = { mediaId, ownerUid: auth.currentUser.uid, itemId: lessonId, section: 'خصوصي کورسونه', folder: archiveCourseTitle.trim(), mediaType: 'audio', fileName: file.name, mimeType, size: file.size, storagePath, status: 'uploading', uploadComplete: false, isPrivate: true, isPremium: true, createdAt: new Date().toISOString(), storageProvider: 'cloudflare-r2' };
        await setDoc(doc(db, 'mediaAssets', mediaId), assetData);
        createdMediaIds.push(mediaId);
        const localResponse = await fetch(file.uri);
        if (!localResponse.ok && localResponse.status !== 0) throw new Error(`${file.name}: د موبایل فایل لوستل ناکام شول.`);
        const blob = await localResponse.blob();
        const token = await auth.currentUser.getIdToken();
        let response, result;
        if (file.size > 90 * 1024 * 1024) {
          const base = `${MEDIA_WORKER_URL}/upload-multipart/${encodeURIComponent(mediaId)}`;
          const initRes = await fetch(`${base}/init`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
          const init = await initRes.json().catch(() => ({}));
          if (!initRes.ok || !init.uploadId) throw new Error(init.error || 'د لوی فایل اپلوډ پیل نه شو.');
          const parts = [], chunkSize = 8 * 1024 * 1024;
          try {
            for (let offset = 0, partNumber = 1; offset < file.size; offset += chunkSize, partNumber++) {
              const partRes = await fetch(`${base}/part/${encodeURIComponent(init.uploadId)}/${partNumber}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: blob.slice(offset, Math.min(offset + chunkSize, file.size)) });
              const part = await partRes.json().catch(() => ({}));
              if (!partRes.ok || !part.etag) throw new Error(part.error || `د فایل ${partNumber} برخه پورته نه شوه.`);
              parts.push({ partNumber, etag: part.etag });
            }
            response = await fetch(`${base}/complete`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ uploadId: init.uploadId, parts }) });
            result = await response.json().catch(() => ({}));
          } catch (e) {
            try { await fetch(`${base}/abort`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ uploadId: init.uploadId }) }); } catch (_) {}
            throw e;
          }
        } else {
          response = await fetch(`${MEDIA_WORKER_URL}/upload/${encodeURIComponent(mediaId)}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType, 'X-File-Size': String(file.size) }, body: blob });
          result = await response.json().catch(() => ({}));
        }
        try { blob.close?.(); } catch (_) {}
        if (!response.ok || result.success !== true) throw new Error(`${file.name}: ${result.error || 'R2 اپلوډ ناکام شو'}`);
        uploadedIds.push(mediaId);
        lessons.push({ id: lessonId, title: file.name.replace(/\.[^.]+$/, ''), audio: `${MEDIA_WORKER_URL}/media/${encodeURIComponent(mediaId)}`, audioMediaId: mediaId, mediaId, mediaType: 'audio', isPrivate: true, isPremium: true });
      }
      setMessage('آرشیف پورته شو؛ اوس یې خصوصي کورس ته ثبتوم...');
      const created = await call('savePremiumArchiveCourse')({ title: archiveCourseTitle.trim(), description: archiveCourseDescription.trim(), archiveLessons: lessons, mediaIds: uploadedIds, passPercent: 70, examQuestions: [] });
      setArchiveCourseTitle(''); setArchiveCourseDescription('');
      if (created.data?.queued) { setMessage(`خصوصي کورس او ${lessons.length} آډیو درسونه د ستر اډمین د منظورۍ لپاره ثبت شول. تر منظورۍ مخکې زده‌کوونکو ته نه ښکاري.`); }
      else { await refreshCourses(); setAccessCourseId(created.data.id); setMessage(`خصوصي کورس جوړ شو. ${lessons.length} آډیو درسونه په خوندي ډول پورته شول. اوس د Gmail اجازه ورکړئ.`); }
    } catch (error) {
      for (const mediaId of createdMediaIds) {
        try { const token = await auth.currentUser?.getIdToken?.(); if (token) await fetch(`${MEDIA_WORKER_URL}/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }); } catch (_) {}
        try { await deleteDoc(doc(db, 'mediaAssets', mediaId)); } catch (_) {}
      }
      setMessage(error?.message || 'د ZIP آرشیف اپلوډ ناکام شو.');
    } finally {
      if (extractDir) { try { await FileSystem.deleteAsync(extractDir, { idempotent: true }); } catch (_) {} }
      setBusy(false);
    }
  }

  const currentEnrollment = selected ? enrollments[selected.id] : null;
  const selectedLessons = useMemo(() => selected ? (Array.isArray(selected.archiveLessons) && selected.archiveLessons.length ? selected.archiveLessons : (selected.lessonIds || []).map(id => publishedLessons.find(x => x.id === id)).filter(Boolean)) : [], [selected, publishedLessons]);
  const done = currentEnrollment?.completedLessonIds || [];
  const questions = selected?.examQuestions || [];

  return <View style={s.root}>
    <View style={s.header}><TouchableOpacity onPress={onBack}><Text style={s.back}>‹ بېرته</Text></TouchableOpacity><Text style={s.heading}>رسمي زده کړې او سند</Text></View>
    <ScrollView contentContainerStyle={s.content}>
      {canManageAudioRoute && <View style={s.card}><Text style={s.title}>د خصوصي او قیمتي کورسونو د غږ مسیر</Text><Text style={s.muted}>دا تنظیم د خصوصي کورسونو د آډیو لپاره د زده‌کوونکو په موبایل کې کارول کېږي. د Bluetooth لپاره باید وسیله وصل او د Android اړوند اجازه ورکړل شوې وي.</Text><View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:7}}>{[['default','عادي مسیر'],['earpiece','د غوږ داخلي سپیکر'],['speaker','لاؤډسپیکر'],['bluetooth','Bluetooth']].map(([value,label])=><TouchableOpacity key={value} onPress={()=>saveAudioOutputRoute(value)} disabled={busy} style={[s.pickerChip,premiumAudioOutputRoute===value&&s.pickerChipActive]}><Text style={s.pickerChipText}>{premiumAudioOutputRoute===value?'☑ ':'□ '}{label}</Text></TouchableOpacity>)}</View></View>}
      <Text style={s.intro}>دا برخه د ثبت شوي ایمیل حساب لرونکو رسمي زده‌کوونکو لپاره ده. د کورس ټول درسونه بشپړ کړئ، وروستۍ ازموینه پاس کړئ او بیا خپل ډیجیټلي سند ترلاسه کړئ.</Text>
      {!user && <View style={s.card}>
        <Text style={s.text}>د رسمي زده کړو لپاره خپل ایمیل او لږ تر لږه ۸ توري پاسورډ ثبت کړئ. بې له حسابه کاروونکي د عام کتابتون آډیو او PDF کارولی شي.</Text>
        <TextInput style={s.input} autoCapitalize="none" keyboardType="email-address" placeholder="ایمیل" placeholderTextColor={MUTED} value={studentEmail} onChangeText={setStudentEmail}/>
        <TextInput style={s.input} secureTextEntry placeholder="پاسورډ (لږ تر لږه ۸ توري)" placeholderTextColor={MUTED} value={studentPassword} onChangeText={setStudentPassword}/>
        <Action title="نوی رسمي حساب جوړول" onPress={registerStudent} disabled={busy}/>
        <Action title="موجود حساب ته ننوتل" onPress={loginStudent} disabled={busy}/>
      </View>}
      {user && !user.emailVerified && <View style={s.card}>
        <Text style={s.text}>د رسمي کورس لپاره ثبت شوی حساب اړین دی.</Text>
        <Text style={s.muted}>د حساب ننوتل د ایمیل او پاسورډ له لارې دي؛ د ایمیل تایید خدمت لا نه دی فعال.</Text>
      </View>}
      {!!message && <Text style={s.message}>{message}</Text>}
      {loading ? <ActivityIndicator color={GOLD} size="large"/> : selected ? <>
        <View style={s.card}><Text style={s.title}>{selected.title}</Text><Text style={s.text}>{selected.description || 'رسمي علمي کورس'}</Text><Text style={s.muted}>د بریا حد: {selected.passPercent || 70}% · درسونه: {selectedLessons.length}</Text>
          {!currentEnrollment ? <Action title="په کورس کې ثبت نام" onPress={() => enroll(selected)} disabled={!user || busy}/> : <>
            <Text style={s.progress}>بشپړ شوي درسونه: {done.length}/{selectedLessons.length}</Text>
            {selectedLessons.map((lesson, i) => <View key={lesson.id} style={s.lesson}><View style={{flex:1}}><Text style={s.text}>{i+1}. {lesson.title || 'بې نومه درس'}</Text><Text style={s.muted}>{lesson.audio ? 'آډیو' : ''}{lesson.audio && lesson.pdf ? ' · ' : ''}{lesson.pdf ? 'PDF' : ''}</Text></View><Action small title={done.includes(lesson.id) ? 'بشپړ شو ✓' : 'درس پرانیزه'} onPress={() => onOpenLesson({ ...lesson, isPrivate: selected.isPremium === true, isPremium: selected.isPremium === true, premiumCourseId: selected.isPremium === true ? selected.id : undefined, premiumLessonId: lesson.id })} disabled={done.includes(lesson.id) || busy}/><Action small title="بشپړ مې کړ" onPress={() => completeLesson(selected, lesson.id)} disabled={done.includes(lesson.id) || busy}/></View>)}
            {done.length === selectedLessons.length && <>
              <Text style={s.title}>وروستۍ ازموینه</Text>
              {questions.map((q, i) => <View key={q.id || i} style={s.question}><Text style={s.text}>{i+1}. {q.question}</Text>{(q.options || []).map((option, j) => <TouchableOpacity key={j} style={[s.option, answers[i] === j && s.optionSelected]} onPress={() => setAnswers(old => ({...old, [i]:j}))}><Text style={s.text}>{String.fromCharCode(65+j)}. {option}</Text></TouchableOpacity>)}</View>)}
              <Action title="ازموینه وسپاره" onPress={() => submitExam(selected)} disabled={busy || questions.length === 0}/>
            </>}
          </>}
        </View>
        <Action title="د کورسونو لېست ته ستنېدل" onPress={() => {setSelected(null); setAnswers({}); setCertificate(null);}}/>
        {certificate && <View style={s.certificate}><Text style={s.certTitle}>د زده کړې د بشپړېدو سند</Text><Text style={s.text}>دا تصدیق کېږي چې {certificate.studentName || user?.email} د «{certificate.courseTitle}» کورس ټول درسونه بشپړ کړي او وروستۍ ازموینه یې بریالۍ کړې ده.</Text><Text style={s.certId}>د سند شمېره: {certificate.certificateId}</Text><Action title="سند شریک کړئ" onPress={() => Share.share({message:`د زده کړې سند\nزده‌کوونکی: ${certificate.studentName || user?.email}\nکورس: ${certificate.courseTitle}\nنمرې: ${certificate.score}%\nد سند شمېره: ${certificate.certificateId}\nد تصدیق کوډ: ${certificate.verificationCode}`})}/></View>}
      </> : <>
        <View style={{flexDirection:"row-reverse",alignItems:"center",justifyContent:"space-between"}}><Text style={s.section}>خپر شوي رسمي کورسونه</Text><Action small title="لاسي تازه کول · ورځ کې ۱ ځل" onPress={manualRefreshCourses} disabled={loading||busy}/></View>
        {courses.map(course => <TouchableOpacity key={course.id} style={s.card} onPress={() => {setSelected(course);setAnswers({});setCertificate(null);}}><Text style={s.title}>{course.title}</Text><Text style={s.text}>{course.description || 'د کورس تفصیل نشته.'}</Text><Text style={s.muted}>{(course.lessonIds || []).length} درسونه · د بریا حد {course.passPercent || 70}% {enrollments[course.id] ? '· ثبت شوی' : ''}</Text></TouchableOpacity>)}
        {courses.length === 0 && <Text style={s.muted}>اوس مهال رسمي کورس نه دی خپور شوی.</Text>}
        {isAdmin && <View style={s.card}><Text style={s.title}>د اډمین/مجاز عالم لپاره: نوی رسمي کورس</Text><TextInput style={s.input} placeholder="د کورس نوم" placeholderTextColor={MUTED} value={title} onChangeText={setTitle}/><TextInput style={[s.input,{minHeight:70}]} multiline placeholder="د کورس لنډ معلومات" placeholderTextColor={MUTED} value={description} onChangeText={setDescription}/><TextInput style={s.input} keyboardType="number-pad" placeholder="د بریا سلنه (لکه 70)" placeholderTextColor={MUTED} value={passPercent} onChangeText={setPassPercent}/>{isSuperAdmin && <TouchableOpacity style={s.lesson} onPress={() => setIsPremium(v => !v)}><Text style={s.text}>{isPremium ? '☑ خصوصي/قیمتي کورس (یوازې د ټاکل شوي Gmail لپاره)' : '□ عام کورس'}</Text></TouchableOpacity>}<Text style={s.text}>له تایید شویو درسونو څخه د علمي برخې او فولډر له مخې انتخاب کړئ:</Text>
          <Text style={s.muted}>لومړی علمي برخه، بیا فولډر وټاکئ؛ ټول کتابتون په یوه اوږده لېست کې نه ښکاري.</Text>
          <View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:6}}>{Array.from(new Set(publishedLessons.map(x => String(x.section || 'نورې علمي برخې').trim()).filter(Boolean))).sort((a,b)=>a.localeCompare(b)).map(sectionName => <TouchableOpacity key={`course-section-${sectionName}`} onPress={() => {setLessonPickerSection(sectionName);setLessonPickerFolder('');setLessonPickerLimit(40);}} style={[s.pickerChip,lessonPickerSection===sectionName&&s.pickerChipActive]}><Text style={s.pickerChipText}>{sectionName} · {publishedLessons.filter(x=>String(x.section||'نورې علمي برخې').trim()===sectionName).length}</Text></TouchableOpacity>)}</View>
          {!!lessonPickerSection && <>
            <Text style={s.muted}>د {lessonPickerSection} فولډرونه:</Text>
            <View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:6}}>{Array.from(new Set(publishedLessons.filter(x=>String(x.section||'نورې علمي برخې').trim()===lessonPickerSection).map(x=>String(x.folder||'نور پخواني مواد').trim()||'نور پخواني مواد'))).sort((a,b)=>a.localeCompare(b)).map(folderName => <TouchableOpacity key={`course-folder-${folderName}`} onPress={() => {setLessonPickerFolder(folderName);setLessonPickerLimit(40);}} style={[s.pickerChip,lessonPickerFolder===folderName&&s.pickerChipActive]}><Text style={s.pickerChipText}>{folderName} · {publishedLessons.filter(x=>String(x.section||'نورې علمي برخې').trim()===lessonPickerSection&&(String(x.folder||'نور پخواني مواد').trim()||'نور پخواني مواد')===folderName).length}</Text></TouchableOpacity>)}</View>
          </>}
          {!!lessonPickerSection && !!lessonPickerFolder && (() => { const rows=publishedLessons.filter(x=>String(x.section||'نورې علمي برخې').trim()===lessonPickerSection&&(String(x.folder||'نور پخواني مواد').trim()||'نور پخواني مواد')===lessonPickerFolder); return <>
            <Text style={s.muted}>د ټاکلي فولډر درسونه: {rows.length} · انتخاب شوي: {selectedLessonIds.length}</Text>
            {rows.slice(0,lessonPickerLimit).map(lesson => <TouchableOpacity key={lesson.id} style={s.lesson} onPress={() => setSelectedLessonIds(old => old.includes(lesson.id) ? old.filter(x=>x!==lesson.id) : [...old,lesson.id])}><Text style={s.text}>{selectedLessonIds.includes(lesson.id) ? '☑' : '□'} {lesson.title || lesson.id}</Text></TouchableOpacity>)}
            {rows.length>lessonPickerLimit&&<Action small title={`نور درسونه وښایئ (${rows.length-lessonPickerLimit} پاتې)`} onPress={()=>setLessonPickerLimit(v=>v+40)}/>}
          </>; })()}
          <Text style={s.muted}>ټاکل شوي ټول درسونه: {selectedLessonIds.length}</Text><Text style={s.text}>د ازموینې پوښتنې (JSON):</Text><TextInput style={[s.input,{minHeight:150,fontFamily:'monospace'}]} multiline value={questionsJson} onChangeText={setQuestionsJson}/><Action title="کورس جوړ او خپور کړه" onPress={createCourse} disabled={busy}/></View>}
        {(isSuperAdmin || canUploadPremiumCourses) && <View style={s.card}><Text style={s.title}>د مجاز اډمین/عالم لپاره: د ZIP آرشیف څخه خصوصي کورس</Text><Text style={s.muted}>یو ZIP فایل وټاکئ؛ اپلیکیشن به یې خلاص کړي او دننه MP3، M4A، AAC، WAV او OGG آډیوګانې به په جلا ډول خصوصي R2 ته پورته کړي. هر فایل تر ۱۰۰ MB پورې او په یوه ZIP کې تر ۱۰۰ آډیوګانو پورې.</Text><TextInput style={s.input} placeholder="د خصوصي کورس نوم" placeholderTextColor={MUTED} value={archiveCourseTitle} onChangeText={setArchiveCourseTitle}/><TextInput style={[s.input,{minHeight:65}]} multiline placeholder="د کورس لنډ معلومات (اختیاري)" placeholderTextColor={MUTED} value={archiveCourseDescription} onChangeText={setArchiveCourseDescription}/><Text style={s.muted}>د WinRAR .RAR فایل مستقیم نه خلاصیږي؛ په WinRAR کې یې ZIP ته واړوئ، بیا یې دلته وټاکئ.</Text><Action title="ZIP وټاکئ، خلاص او خصوصي کورس ته یې پورته کړئ" onPress={uploadPrivateArchive} disabled={busy || !archiveCourseTitle.trim()}/></View>}
        {isSuperAdmin && <View style={s.card}><Text style={s.title}>د ستر اډمین لپاره: د خصوصي کورس د اورېدو اجازې</Text><Text style={s.muted}>یوازې تایید شوي ایمیل حسابونه ټاکل کېدای شي. هر ځل د آډیو له پیل سره یو اورېدنه حسابېږي.</Text>{courses.filter(c => c.isPremium).map(c => <TouchableOpacity key={c.id} style={[s.lesson, accessCourseId === c.id && {backgroundColor:'#35583E'}]} onPress={() => {setAccessCourseId(c.id);loadAccessRows(c.id);}}><Text style={s.text}>{accessCourseId === c.id ? '● ' : '○ '}{c.title}</Text></TouchableOpacity>)}<TextInput style={s.input} autoCapitalize="none" keyboardType="email-address" placeholder="د زده‌کوونکي Gmail" placeholderTextColor={MUTED} value={accessEmail} onChangeText={setAccessEmail}/><Text style={s.text}>د اورېدو اجازه وټاکئ:</Text><View style={{flexDirection:"row-reverse",flexWrap:"wrap",gap:7}}>{["1","2","3","5","10","unlimited"].map(value => <TouchableOpacity key={value} onPress={() => setAccessLimit(value)} style={[s.action,{paddingVertical:8,paddingHorizontal:13,backgroundColor:accessLimit===value?"#8A6A2E":"#3D704D"}]}><Text style={s.actionText}>{value==="unlimited"?"نامحدود":`${value} ځله`}</Text></TouchableOpacity>)}</View><TextInput style={s.input} placeholder="د ختمېدو نېټه اختیاري: 2027-12-31" placeholderTextColor={MUTED} value={accessExpiry} onChangeText={setAccessExpiry}/><Action title="Gmail ته اجازه ورکړه" onPress={grantPremiumAccess} disabled={busy || !accessCourseId}/>{accessRows.map(row => <View key={row.uid} style={s.lesson}><View style={{flex:1}}><Text style={s.text}>{row.email}</Text><Text style={s.muted}>اورېدلي: {row.play_count} · اجازه: {row.max_plays === -1 ? 'نامحدود' : row.max_plays} · {row.active ? 'فعاله' : 'لغوه شوې'}</Text><Text style={s.muted}>پاتې: {row.max_plays === -1 ? 'نامحدود' : Math.max(0,row.max_plays-row.play_count)} · ختمېدل: {row.expires_at ? new Date(row.expires_at).toLocaleDateString() : 'نه لري'}</Text></View><View><Action small title="موده وغځوه" onPress={() => extendPremiumAccess(row.uid)} disabled={busy}/>{row.active ? <Action small title="لغوه" onPress={() => revokePremiumAccess(row.uid)} disabled={busy}/> : null}</View></View>)}{accessHistory.length ? <><Text style={s.title}>د اورېدو وروستۍ تاریخچه</Text>{accessHistory.slice(0,15).map((entry,index) => <Text key={`${entry.played_at}-${index}`} style={s.muted}>{entry.email} · {entry.lesson_id} · {new Date(entry.played_at).toLocaleString()}</Text>)}</> : <Text style={s.muted}>د دې کورس د اورېدو تاریخچه لا نشته.</Text>}</View>}
      </>}
    </ScrollView>
    {busy && <View style={s.busy}><ActivityIndicator color={GOLD}/></View>}
  </View>;
}
function Action({title,onPress,disabled,small}) { return <TouchableOpacity disabled={disabled} onPress={onPress} style={[s.action,small&&{paddingVertical:7,paddingHorizontal:9},disabled&&{opacity:.45}]}><Text style={s.actionText}>{title}</Text></TouchableOpacity>; }
const s=StyleSheet.create({root:{flex:1,backgroundColor:BG},header:{padding:16,borderBottomWidth:1,borderColor:'#718052',flexDirection:'row',justifyContent:'space-between',alignItems:'center'},back:{color:GOLD,fontSize:16},heading:{color:GOLD,fontSize:19,fontWeight:'bold'},content:{padding:14,gap:12},intro:{color:MUTED,lineHeight:24,textAlign:'right'},card:{backgroundColor:CARD,borderRadius:12,padding:14,marginBottom:10,gap:9},title:{color:GOLD,fontSize:18,fontWeight:'bold',textAlign:'right'},text:{color:WHITE,fontSize:14,textAlign:'right',lineHeight:22},muted:{color:MUTED,fontSize:12,textAlign:'right'},message:{color:GOLD,textAlign:'right',padding:8},section:{color:GOLD,fontSize:17,fontWeight:'bold',textAlign:'right'},action:{backgroundColor:'#3D704D',padding:12,borderRadius:9,alignItems:'center',marginTop:6},actionText:{color:WHITE,fontWeight:'bold'},progress:{color:GOLD,textAlign:'right',fontWeight:'bold'},pickerChip:{paddingVertical:7,paddingHorizontal:10,borderRadius:9,borderWidth:1,borderColor:'#718052',backgroundColor:'#20372A'},pickerChipActive:{backgroundColor:'#8A6A2E',borderColor:GOLD},pickerChipText:{color:WHITE,fontSize:12},lesson:{flexDirection:'row-reverse',alignItems:'center',gap:7,paddingVertical:8,borderBottomWidth:1,borderColor:'#526044'},question:{paddingVertical:10,gap:7},option:{padding:9,borderWidth:1,borderColor:'#718052',borderRadius:8},optionSelected:{backgroundColor:'#35583E'},input:{backgroundColor:'#17231B',color:WHITE,borderWidth:1,borderColor:'#718052',borderRadius:8,padding:10,textAlign:'right'},certificate:{backgroundColor:'#f7f0d7',padding:18,borderRadius:12,gap:12},certTitle:{color:'#35583E',fontSize:22,fontWeight:'bold',textAlign:'center'},certId:{color:'#35583E',textAlign:'center',fontWeight:'bold'},busy:{position:'absolute',bottom:20,alignSelf:'center',backgroundColor:CARD,padding:12,borderRadius:30}});
