      
import React, { useState, useEffect, useRef, useMemo } from 'react';

import {
  View,
  Image,
  Text as NativeText,
  ScrollView,
  TouchableOpacity,
  TextInput as NativeTextInput,
  StyleSheet,
  StatusBar,
  Alert,
  Modal,
  Share,
  Switch,
  Platform,
  ActivityIndicator,
  BackHandler,
  AppState,
  KeyboardAvoidingView,
  NativeModules,
  PermissionsAndroid
} from 'react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, confirmEmailVerification, resendEmailVerificationCode, signOut, collection, doc, getDoc, getDocs, onSnapshot, query, where, orderBy, documentId, startAfter, limit, setDoc, setDocOnline, deleteDoc, serverTimestamp, startPremiumPlayback, getMediaAuthHeaders, adminRequest, getScholarAudioOutputRoute, getOfflineSyncStatus, retryOfflineSync } from './cloudflareClient';
import FormalLearning from './FormalLearning';
import { localizeAcademicName, translateAppText } from './i18n';
import ScholarQA from './ScholarQA';

import * as DocumentPicker from 'expo-document-picker';
import * as Font from 'expo-font';
import * as Sharing from 'expo-sharing';
import * as Notifications from 'expo-notifications';
import * as Location from 'expo-location';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import ReactNativeBlobUtil from 'react-native-blob-util';
import * as Crypto from 'expo-crypto';
import { zip, unzip } from 'react-native-zip-archive';
import Pdf from 'react-native-pdf';
import { Ionicons } from '@expo/vector-icons';

import {
  PrayerTimes,
  Coordinates,
  CalculationMethod,
  Madhab
} from 'adhan';

// Cloudflare R2 Worker: د رسنیو فایلونه له دې لارې اپلوډ او پاکېږي.
const MEDIA_WORKER_URL = 'https://islamic-university-storage.saeed764saeed.workers.dev';

// د ټولو برخو د درسونو اپلوډونه په یوه مرکزي نوبتي لړۍ کې ساتل کېږي.
let lessonUploadQueueChain = Promise.resolve();

// د عمومي فونټ انتخاب په ټول اپلیکیشن کې پر متنونو او د لیکلو په ساحو تطبیقېږي.
const AppFontContext = React.createContext('System');
function Text(props) {
  const fontFamily = React.useContext(AppFontContext);
  const style = fontFamily && fontFamily !== 'System'
    ? [props.style, { fontFamily }]
    : props.style;
  return <NativeText {...props} style={style} />;
}
function TextInput(props) {
  const fontFamily = React.useContext(AppFontContext);
  const style = fontFamily && fontFamily !== 'System'
    ? [props.style, { fontFamily }]
    : props.style;
  return <NativeTextInput {...props} style={style} />;
}

// ==================================================
// 01 - د خبرتیاوو تنظیمات
// ==================================================

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true
  })
});

// ==================================================
// 02 - د اپلیکیشن رنګونه
// ==================================================

const COLORS = {
  background: '#17231B',
  background2: '#1B2B20',
  card: '#20372A',
  card2: '#2A4934',
  card3: '#35583E',
  gold: '#E4C879',
  goldLight: '#F5E5B1',
  green: '#3D704D',
  greenLight: '#56865D',
  white: '#FFF8E8',
  muted: '#D0C9B5',
  red: '#C56A5B',
  border: '#718052',
  black: '#090D0A'
};

// ==================================================
// 03 - د ذخیره کولو ثابت نومونه
// دا نومونه د پخوانیو معلوماتو د ساتلو لپاره دي
// ==================================================

const STORAGE = {
  settings: 'app_settings',
  books: 'library_books',
  notes: 'library_notes',
  global: 'global_library',
  reminders: 'lesson_reminders',
  adhkar: 'adhkar_data',
  favorites: 'library_favorites',
  audioMarks: 'audio_bookmarks_v1',
  pdfMarks: 'pdf_bookmarks_v1',
  audioProgress: 'audio_playback_progress_v1',
  audioPlaylist: 'audio_personal_playlist_v1',
  audioHistory: 'audio_listening_history_v1',
  pdfProgress: 'pdf_reading_progress_v1',
  learningProgress: 'learning_progress_v1',
  sitta: 'sihah_sitta_folders_v1',
  adhkarReminders: 'adhkar_reminders_v1',
  scholarNames: 'scholar_names_v1',
  folderAdmin: 'folder_admin_v1',
  sharedResources: 'shared_academic_resources_v1',
  customSittaBooks: 'custom_hadith_books_v1',
  scholarTaxonomy: 'scholar_taxonomy_v1',
  offlineMedia: 'offline_media_v1',
  offlineDownloadResume: 'offline_download_resume_v1'
};

// د عمومي کتابتون لوی JSON د SQLite/AsyncStorage پر ځای د اپ په فایلونو کې ساتل کېږي.
// دا د SQLITE_FULL خطر کموي او د پخوانیو نسخو د معلوماتو خوندي مهاجرت ملاتړ کوي.
const GLOBAL_STORAGE_META = `${STORAGE.global}__chunks_v1_meta`;
const GLOBAL_STORAGE_CHUNK_PREFIX = `${STORAGE.global}__chunks_v1_`;
const GLOBAL_STORAGE_DIR = `${FileSystem.documentDirectory}mirath-data/`;
const GLOBAL_STORAGE_FILE = `${GLOBAL_STORAGE_DIR}global-library-v1.json`;

async function getGlobalStorageRaw() {
  // نوې فایل‌محوره ذخیره تل لومړیتوب لري.
  try {
    const info = await FileSystem.getInfoAsync(GLOBAL_STORAGE_FILE);
    if (info.exists && !info.isDirectory) return await FileSystem.readAsStringAsync(GLOBAL_STORAGE_FILE);
  } catch (error) {
    console.warn('Global library file read failed; trying legacy storage:', error?.message || error);
  }

  // د پخوانۍ chunked AsyncStorage نسخې د لوستلو ملاتړ.
  const metaRaw = await AsyncStorage.getItem(GLOBAL_STORAGE_META);
  if (metaRaw) {
    const meta = JSON.parse(metaRaw);
    const count = Number(meta?.count);
    if (!Number.isInteger(count) || count < 1 || count > 100000) throw new Error('د کتابتون د پخوانیو برخو معلومات ناسم دي.');
    const parts = await AsyncStorage.multiGet(Array.from({ length: count }, (_, index) => `${GLOBAL_STORAGE_CHUNK_PREFIX}${index}`));
    let raw = '';
    for (let index = 0; index < count; index += 1) {
      const part = parts[index]?.[1];
      if (typeof part !== 'string') throw new Error(`د کتابتون ${index + 1} پخوانۍ برخه نشته.`);
      raw += part;
    }
    return raw;
  }
  // تر دې پخوانۍ نسخه یو واحد SQLite row کاروي؛ یوازې لوستل کېږي، تر فایل خوندي کېدو مخکې نه حذفېږي.
  return await AsyncStorage.getItem(STORAGE.global);
}

async function cleanupLegacyGlobalStorage() {
  // د فایل له بریالي تایید وروسته زړې SQLite کاپۍ لرې کوو؛ د پاکولو ناکامي د نوي خوندي فایل اعتبار نه خرابوي.
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const oldKeys = allKeys.filter(key => key === STORAGE.global || key === GLOBAL_STORAGE_META || key.startsWith(GLOBAL_STORAGE_CHUNK_PREFIX));
    for (let index = 0; index < oldKeys.length; index += 40) {
      await AsyncStorage.multiRemove(oldKeys.slice(index, index + 40));
    }
  } catch (error) {
    console.warn('Legacy SQLite library cleanup deferred:', error?.message || error);
  }
}

async function setGlobalStorageRaw(raw) {
  if (typeof raw !== 'string') throw new Error('د کتابتون معلومات باید متن وي.');
  await FileSystem.makeDirectoryAsync(GLOBAL_STORAGE_DIR, { intermediates: true });
  const tempFile = `${GLOBAL_STORAGE_FILE}.tmp-${Date.now()}`;
  const backupFile = `${GLOBAL_STORAGE_FILE}.previous`;
  let movedOldFile = false;
  try {
    // لومړی بشپړ نوی فایل جلا لیکو؛ اصلي فایل تر تایید مخکې نه بدلېږي.
    await FileSystem.writeAsStringAsync(tempFile, raw, { encoding: FileSystem.EncodingType.UTF8 });
    const tempInfo = await FileSystem.getInfoAsync(tempFile);
    if (!tempInfo.exists || tempInfo.isDirectory || tempInfo.size <= 0) throw new Error('د کتابتون نوی فایل په بشپړ ډول ونه لیکل شو.');

    const currentInfo = await FileSystem.getInfoAsync(GLOBAL_STORAGE_FILE);
    const backupInfo = await FileSystem.getInfoAsync(backupFile);
    if (backupInfo.exists) await FileSystem.deleteAsync(backupFile, { idempotent: true });
    if (currentInfo.exists) {
      await FileSystem.moveAsync({ from: GLOBAL_STORAGE_FILE, to: backupFile });
      movedOldFile = true;
    }
    try {
      await FileSystem.moveAsync({ from: tempFile, to: GLOBAL_STORAGE_FILE });
    } catch (commitError) {
      if (movedOldFile) {
        await FileSystem.moveAsync({ from: backupFile, to: GLOBAL_STORAGE_FILE }).catch(() => {});
        movedOldFile = false;
      }
      throw commitError;
    }
    const committedInfo = await FileSystem.getInfoAsync(GLOBAL_STORAGE_FILE);
    if (!committedInfo.exists || committedInfo.isDirectory || committedInfo.size !== tempInfo.size) {
      throw new Error('د کتابتون د فایل د تایید اندازه سمه نه ده؛ پخوانی فایل خوندي ساتل شوی.');
    }
    if (movedOldFile) await FileSystem.deleteAsync(backupFile, { idempotent: true }).catch(() => {});
    await cleanupLegacyGlobalStorage();
  } catch (error) {
    await FileSystem.deleteAsync(tempFile, { idempotent: true }).catch(() => {});
    // که نوې لیکنه ناکامه شي، د پخواني فایل بېرته راوستل هڅه کېږي.
    const targetInfo = await FileSystem.getInfoAsync(GLOBAL_STORAGE_FILE).catch(() => ({ exists: false }));
    const backupInfo = await FileSystem.getInfoAsync(backupFile).catch(() => ({ exists: false }));
    if (movedOldFile && backupInfo.exists) {
      if (targetInfo.exists) await FileSystem.deleteAsync(GLOBAL_STORAGE_FILE, { idempotent: true }).catch(() => {});
      await FileSystem.moveAsync({ from: backupFile, to: GLOBAL_STORAGE_FILE }).catch(() => {});
    } else if (!targetInfo.exists && backupInfo.exists) {
      await FileSystem.moveAsync({ from: backupFile, to: GLOBAL_STORAGE_FILE }).catch(() => {});
    }
    throw error;
  }
}


// د اپلیکیشن د نورو محلي معلوماتو لپاره هم فایل‌محوره fallback کاروو.
// AsyncStorage د کوچنیو compatibility reads لپاره پاتې دی، خو نوې لیکنې د SQLite پر DB بار نه اچوي.
const LOCAL_FILE_STORAGE_DIR = `${FileSystem.documentDirectory}mirath-data/kv/`;
function getLocalStorageFile(key) {
  return `${LOCAL_FILE_STORAGE_DIR}${encodeURIComponent(String(key))}.json`;
}
async function getLocalStorageRaw(key) {
  if (key === STORAGE.global) return await getGlobalStorageRaw();
  const file = getLocalStorageFile(key);
  try {
    const info = await FileSystem.getInfoAsync(file);
    if (info.exists && !info.isDirectory) return await FileSystem.readAsStringAsync(file);
  } catch (error) {
    console.warn(`File storage read failed for ${key}; trying legacy AsyncStorage:`, error?.message || error);
  }
  return await AsyncStorage.getItem(key);
}
const localStorageWriteChains = new Map();
async function setLocalStorageRaw(key, raw) {
  const storageKey = String(key);
  const previous = localStorageWriteChains.get(storageKey) || Promise.resolve();
  const task = previous.catch(() => {}).then(() => writeLocalStorageRaw(storageKey, raw));
  localStorageWriteChains.set(storageKey, task);
  try { return await task; }
  finally { if (localStorageWriteChains.get(storageKey) === task) localStorageWriteChains.delete(storageKey); }
}
async function removeLocalStorageRaw(key) {
  if (key === STORAGE.global) {
    await FileSystem.deleteAsync(GLOBAL_STORAGE_FILE, { idempotent: true }).catch(() => {});
    await AsyncStorage.removeItem(STORAGE.global).catch(() => {});
    return;
  }
  await FileSystem.deleteAsync(getLocalStorageFile(key), { idempotent: true }).catch(() => {});
  await AsyncStorage.removeItem(key).catch(() => {});
}
async function writeLocalStorageRaw(key, raw) {
  if (key === STORAGE.global) return await setGlobalStorageRaw(raw);
  if (typeof raw !== 'string') throw new Error('د محلي معلوماتو ارزښت باید متن وي.');
  await FileSystem.makeDirectoryAsync(LOCAL_FILE_STORAGE_DIR, { intermediates: true });
  const target = getLocalStorageFile(key);
  const temp = `${target}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const backup = `${target}.previous`;
  let movedOld = false;
  try {
    await FileSystem.writeAsStringAsync(temp, raw, { encoding: FileSystem.EncodingType.UTF8 });
    const tempInfo = await FileSystem.getInfoAsync(temp);
    if (!tempInfo.exists || tempInfo.isDirectory || tempInfo.size <= 0) throw new Error(`د ${key} فایل بشپړ ونه لیکل شو.`);
    let oldInfo = await FileSystem.getInfoAsync(target);
    const backupInfo = await FileSystem.getInfoAsync(backup);
    if (!oldInfo.exists && backupInfo.exists) {
      await FileSystem.moveAsync({ from: backup, to: target });
      oldInfo = await FileSystem.getInfoAsync(target);
    } else if (backupInfo.exists) {
      await FileSystem.deleteAsync(backup, { idempotent: true });
    }
    if (oldInfo.exists) { await FileSystem.moveAsync({ from: target, to: backup }); movedOld = true; }
    try { await FileSystem.moveAsync({ from: temp, to: target }); }
    catch (error) {
      if (movedOld) { await FileSystem.moveAsync({ from: backup, to: target }).catch(() => {}); movedOld = false; }
      throw error;
    }
    const savedInfo = await FileSystem.getInfoAsync(target);
    if (!savedInfo.exists || savedInfo.isDirectory || savedInfo.size !== tempInfo.size) throw new Error(`د ${key} فایل تایید نه شو.`);
    if (movedOld) await FileSystem.deleteAsync(backup, { idempotent: true }).catch(() => {});
    // زوړ SQLite row یوازې د تایید شوي فایل له جوړېدو وروسته پاکېږي.
    await AsyncStorage.removeItem(key).catch(() => {});
  } catch (error) {
    await FileSystem.deleteAsync(temp, { idempotent: true }).catch(() => {});
    const targetInfo = await FileSystem.getInfoAsync(target).catch(() => ({ exists: false }));
    const backupInfo = await FileSystem.getInfoAsync(backup).catch(() => ({ exists: false }));
    if (movedOld && backupInfo.exists) {
      if (targetInfo.exists) await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
      await FileSystem.moveAsync({ from: backup, to: target }).catch(() => {});
    } else if (!targetInfo.exists && backupInfo.exists) await FileSystem.moveAsync({ from: backup, to: target }).catch(() => {});
    throw error;
  }
}

// د علماوو فولډرونه د اډمین له خوا جوړېږي او د اپلوډ شوو درسونو له نومونو سره په اتومات ډول زیاتېږي.

// ==================================================
// 05 - د علمي برخو نومونه
// ==================================================

const SECTIONS = [
  'قرآن کریم او علوم القرآن',
  'حدیث او علوم الحدیث',
  'فقه او فروع',
  'عقیده او توحید',
  'اصول الفقه او قواعد',
  'سیرت او شمائل نبوي ﷺ',
  'اسلامي تاریخ او تمدن',
  'د صحابه‌وو او علماوو ژوندلیکونه',
  'عربي ژبه او ادبیات',
  'اخلاق، تزکیه او سلوک',
  'دعوت، تبلیغ او خطابت',
  'فتاوی او معاصرې مسئلې',
  'اسلامي زده کړې او درسي نصاب',
  'دعاوې، اذکار او عبادتي لارښود',
  'اسلام، کورنۍ او ټولنه',
  'اسلام او معاصر علوم'
];

// د هرې علمي برخې ځانګړي فرعي فولډرونه. اته عمومي فولډرونه په HOME_SECTION_GROUPS کې پر خپل ځای پاتې دي.
// هغه فولډرونه چې children لري، لومړی د منځنۍ کچې په توګه ښکاري؛ بیا یې فرعي فولډرونه پرانیستل کېږي.
const ALLAH_NAMES = 'الله|الرحمن|الرحيم|الملك|القدوس|السلام|المؤمن|المهيمن|العزيز|الجبار|المتكبر|الخالق|البارئ|المصور|الغفار|القهار|الوهاب|الرزاق|الفتاح|العليم|القابض|الباسط|الخافض|الرافع|المعز|المذل|السميع|البصير|الحكم|العدل|اللطيف|الخبير|الحليم|العظيم|الغفور|الشكور|العلي|الكبير|الحفيظ|المقيت|الحسيب|الجليل|الكريم|الرقيب|المجيب|الواسع|الحكيم|الودود|المجيد|الباعث|الشهيد|الحق|الوكيل|القوي|المتين|الولي|الحميد|المحصي|المبدئ|المعيد|المحيي|المميت|الحي|القيوم|الواجد|الماجد|الواحد|الصمد|القادر|المقتدر|المقدم|المؤخر|الأول|الآخر|الظاهر|الباطن|الوالي|المتعالي|البر|التواب|المنتقم|العفو|الرؤوف|مالك الملك|ذو الجلال والإكرام|المقسط|الجامع|الغني|المغني|المانع|الضار|النافع|النور|الهادي|البديع|الباقي|الوارث|الرشيد|الصبور'.split('|');

const QURAN_SURAH_FOLDER_NAMES = 'الفاتحة|البقرة|آل عمران|النساء|المائدة|الأنعام|الأعراف|الأنفال|التوبة|يونس|هود|يوسف|الرعد|إبراهيم|الحجر|النحل|الإسراء|الكهف|مريم|طه|الأنبياء|الحج|المؤمنون|النور|الفرقان|الشعراء|النمل|القصص|العنكبوت|الروم|لقمان|السجدة|الأحزاب|سبأ|فاطر|يس|الصافات|ص|الزمر|غافر|فصلت|الشورى|الزخرف|الدخان|الجاثية|الأحقاف|محمد|الفتح|الحجرات|ق|الذاريات|الطور|النجم|القمر|الرحمن|الواقعة|الحديد|المجادلة|الحشر|الممتحنة|الصف|الجمعة|المنافقون|التغابن|الطلاق|التحريم|الملك|القلم|الحاقة|المعارج|نوح|الجن|المزمل|المدثر|القيامة|الإنسان|المرسلات|النبأ|النازعات|عبس|التكوير|الانفطار|المطففين|الانشقاق|البروج|الطارق|الأعلى|الغاشية|الفجر|البلد|الشمس|الليل|الضحى|الشرح|التين|العلق|القدر|البينة|الزلزلة|العاديات|القارعة|التكاثر|العصر|الهمزة|الفيل|قريش|الماعون|الكوثر|الكافرون|النصر|المسد|الإخلاص|الفلق|الناس'.split('|');

const QURAN_LEARNING_ROOT = 'د قرآنکریم زده کړه';
const QURAN_SURAH_CATEGORIES = [
  'د قرانکریم د سورتونو تلاوت',
  'د قرانکریم د سورتونو تفسیر',
  'د قرانکریم د سورتونو لفظی ترجمه',
  'د قرانکریم مشکلات القران دوره'
];
const QURAN_JUZ_CATEGORIES = [
  'د قرانکریم د سیپارو تلاوت',
  'د قرانکریم د سیپارو لفظی ترجمه'
];
const QURAN_JUZ_FOLDER_NAMES = Array.from({ length: 30 }, (_, index) =>
  `${String(index + 1).padStart(2, '0')} - ${['لومړۍ','دویمه','درېیمه','څلورمه','پنځمه','شپږمه','اوومه','اتمه','نهمه','لسمه','یوولسمه','دولسمه','دیارلسمه','څوارلسمه','پنځلسمه','شپاړسمه','اوولسمه','اتلسمه','نولسمه','شلمه','یوویشتمه','دوه ویشتمه','درې ویشتمه','څلور ویشتمه','پنځه ویشتمه','شپږ ویشتمه','اووه ویشتمه','اته ویشتمه','نهه ویشتمه','دېرشمه'][index]} سیپاره`
);


const SECTION_FOLDER_TREE = {
  'قرآن کریم او علوم القرآن': [
    { name: 'قرآن کریم' },
    { name: 'تلاوت او حفظ' },
    { name: 'تجوید او قرائتونه' },
    { name: 'تفسیر' },
    { name: 'ژباړه او ترجمه' },
    { name: 'علوم القرآن' },
    // نوی مستقل درې-برخیز قرآن کتابتون؛ پخوانی قرآن/تفسیر/ژباړې سیستم نه بدلوي.
    { id: 'quran-recitation-library', name: 'تلاوت قرآن کریم', children: QURAN_SURAH_FOLDER_NAMES },
    { id: 'quran-tafsir-library', name: 'قرآن کریم تفسیر', children: QURAN_SURAH_FOLDER_NAMES },
    { id: 'quran-word-translation-library', name: 'لفظي ترجمه', children: QURAN_SURAH_FOLDER_NAMES },
    // منظم درې-پوړیز کتابتون: اصلي فولډر > د زده کړې ډول > سورت/سیپاره > درسونه.
    { id: 'quran-learning-library-v1', name: QURAN_LEARNING_ROOT, children: [...QURAN_SURAH_CATEGORIES, ...QURAN_JUZ_CATEGORIES] },
    { name: 'نور پخواني مواد' }
  ],
  'حدیث او علوم الحدیث': [
    // نوی مستقل فولډري کتابتون؛ پخوانی «کتب الحدیث» سیستم قصداً نه بدلېږي.
    { id: 'hadith-lessons-library-v1', name: 'کتب الحدیث درسونه', children: ['صحیح البخاري', 'صحیح مسلم', 'سنن أبي داود', 'جامع الترمذي', 'سنن النسائي', 'سنن ابن ماجه', 'موطأ الإمام مالك', 'مسند الإمام أحمد', 'سنن الدارمي', 'مشكاة المصابيح'] },
    { name: 'کتب الحدیث', children: ['ټول حدیثي کتابونه', 'نور حدیثي کتابونه'] },
    { name: 'علوم الحدیث', children: ['مصطلح الحدیث', 'علم الرجال', 'جرح او تعدیل', 'تخریج الحدیث', 'علل الحدیث', 'مختلف الحدیث', 'غریب الحدیث', 'شرح الحدیث'] },
    { name: 'نور پخواني مواد' }
  ],
  'فقه او فروع': [
    { name: 'عبادات' }, { name: 'معاملات' }, { name: 'نکاح او کورنۍ' }, { name: 'طلاق' }, { name: 'میراث' },
    { name: 'مذاهب فقهي', children: ['حنفي', 'مالکي', 'شافعي', 'حنبلي'] },
    { name: 'فقه مقارن او دلایل' }, { name: 'نور پخواني مواد' }
  ],
  'عقیده او توحید': [
    { name: 'توحید' }, { name: 'ایمان' }, { name: 'اسماء او صفات', children: ALLAH_NAMES }, { name: 'فرقې او مذاهب' }, { name: 'ردود او مناقشې' }, { name: 'نور پخواني مواد' }
  ],
  'اصول الفقه او قواعد': [
    { name: 'اصول الفقه' }, { name: 'قواعد فقهیه' }, { name: 'مقاصد الشریعة' }, { name: 'دلیل او استنباط' }, { name: 'نور پخواني مواد' }
  ],
  'سیرت او شمائل نبوي ﷺ': [
    {
      id: 'prophets-seerah-library-v1',
      name: 'د انبیاء کرامو علیهم السلام سیرت',
      children: [
        '01 - د آدم علیه السلام سیرت',
        '02 - د ادریس علیه السلام سیرت',
        '03 - د نوح علیه السلام سیرت',
        '04 - د هود علیه السلام سیرت',
        '05 - د صالح علیه السلام سیرت',
        '06 - د ابراهیم علیه السلام سیرت',
        '07 - د لوط علیه السلام سیرت',
        '08 - د اسماعیل علیه السلام سیرت',
        '09 - د اسحاق علیه السلام سیرت',
        '10 - د یعقوب علیه السلام سیرت',
        '11 - د یوسف علیه السلام سیرت',
        '12 - د ایوب علیه السلام سیرت',
        '13 - د شعیب علیه السلام سیرت',
        '14 - د موسی علیه السلام سیرت',
        '15 - د هارون علیه السلام سیرت',
        '16 - د ذوالکفل علیه السلام سیرت',
        '17 - د داود علیه السلام سیرت',
        '18 - د سلیمان علیه السلام سیرت',
        '19 - د الیاس علیه السلام سیرت',
        '20 - د الیسع علیه السلام سیرت',
        '21 - د یونس علیه السلام سیرت',
        '22 - د زکریا علیه السلام سیرت',
        '23 - د یحیی علیه السلام سیرت',
        '24 - د عیسی علیه السلام سیرت',
        '25 - د محمد رسول الله ﷺ سیرت'
      ]
    },
    { name: 'سیرت النبی ﷺ', children: ['مکي ژوند', 'مدني ژوند', 'غزوات او سریې', 'شمائل او خصائص'] },
    { name: 'نور پخواني مواد' }
  ],
  'اسلامي تاریخ او تمدن': [
    { name: 'د نبوي دورې تاریخ' }, { name: 'خلافت راشده' }, { name: 'اسلامي دولتونه' }, { name: 'تمدن او کلتور' }, { name: 'نور پخواني مواد' }
  ],
  'د صحابه‌وو او علماوو ژوندلیکونه': [
    { name: 'صحابه کرام' }, { name: 'تابعین' }, { name: 'محدثین' }, { name: 'فقهاء' }, { name: 'معاصر علماء' }, { name: 'نور پخواني مواد' }
  ],
  'عربي ژبه او ادبیات': [
    { name: 'نحو' }, { name: 'صرف' }, { name: 'بلاغت' }, { name: 'لغت' }, { name: 'ادب او انشاء' }, { name: 'نور پخواني مواد' }
  ],
  'اخلاق، تزکیه او سلوک': [
    { name: 'اخلاق' }, { name: 'تزکیه نفس' }, { name: 'رقائق' }, { name: 'آداب' }, { name: 'نور پخواني مواد' }
  ],
  'دعوت، تبلیغ او خطابت': [
    { name: 'دعوت اصول' }, { name: 'خطابت' }, { name: 'مناظره' }, { name: 'دعوتي تجربې' }, { name: 'نور پخواني مواد' }
  ],
  'فتاوی او معاصرې مسئلې': [
    { name: 'عبادات' }, { name: 'اقتصادي مسئلې' }, { name: 'طبي مسئلې' }, { name: 'ټولنیزې مسئلې' }, { name: 'معاصرې فتاوی' }, { name: 'نور پخواني مواد' }
  ],
  'اسلامي زده کړې او درسي نصاب': [
    { name: 'ابتدایي نصاب' }, { name: 'منځنی نصاب' }, { name: 'عالي نصاب' }, { name: 'ازموینې او تمرینونه' }, { name: 'نور پخواني مواد' }
  ],
  'دعاوې، اذکار او عبادتي لارښود': [
    { name: 'د سهار او ماښام اذکار' }, { name: 'د لمانځه لارښود' }, { name: 'حج او عمره' }, { name: 'روژه' }, { name: 'دعاوې' }, { name: 'نور پخواني مواد' }
  ],
  'اسلام، کورنۍ او ټولنه': [
    { name: 'حقوق الزوجین' }, { name: 'د اولاد روزنه' }, { name: 'کورنۍ' }, { name: 'ټولنیز اخلاق' }, { name: 'نور پخواني مواد' }
  ],
  'اسلام او معاصر علوم': [
    { name: 'اقتصاد' }, { name: 'ساینس' }, { name: 'ټکنالوژي' }, { name: 'معاصر فکري بحثونه' }, { name: 'نور پخواني مواد' }
  ]
};

// د پخوانیو ګډو فولډرونو مواد په «نور پخواني مواد» کې لوستل کېږي؛ هېڅ زوړ ثبت نه حذفېږي.
const LEGACY_COMMON_FOLDERS = [
  'کتابونه او متون', 'اصلي کتابونه', 'شروح او حواشي', 'PDF کتابونه',
  'درسونه او بیانونه', 'غږیز درسونه', 'ویډیو درسونه',
  'زده کړه او نصاب', 'ابتدایي', 'منځنۍ', 'متوسط', 'تخصصي', 'ازموینې',
  'څېړنې او مقالې', 'پوښتنې او ځوابونه', 'سرچینې او مراجع'
];

const LEARNING_LEVELS = [
  'تمهیدي او ابتدایي',
  'متوسطه',
  'عالیه',
  'تخصص',
  'څېړنه او تکمیل'
];

function canonicalLearningLevel(level) {
  const value = String(level || '').trim();
  if (['ابتدایي', 'تمهیدي', 'تمهیدي او ابتدایي', ''].includes(value)) return 'تمهیدي او ابتدایي';
  if (['منځنۍ', 'منځنی', 'متوسط', 'متوسطه'].includes(value)) return 'متوسطه';
  if (['عالي', 'عالیه'].includes(value)) return 'عالیه';
  if (['تخصصي', 'تخصص'].includes(value)) return 'تخصص';
  if (['څېړنه', 'تکمیل', 'څېړنه او تکمیل'].includes(value)) return 'څېړنه او تکمیل';
  return LEARNING_LEVELS.includes(value) ? value : 'تمهیدي او ابتدایي';
}

// د پخوانیو نسخو د برخو نومونه ساتل کېږي، څو زاړه کتابونه او درسونه ورک نه شي.
const LEGACY_SECTION_MAP = {
  'د قرآن کریم زده کړې': 'قرآن کریم او علوم القرآن',
  'د احادیثو زده کړې': 'حدیث او علوم الحدیث',
  'تاریخ او سیرت': 'سیرت او شمائل نبوي ﷺ',
  'اسلامي علوم او فنون': 'اسلامي زده کړې او درسي نصاب',
  'سوالونه او ځوابونه': 'فتاوی او معاصرې مسئلې',
  'عمومي درسونه او کتابونه': 'اسلامي زده کړې او درسي نصاب'
};
const LEGACY_SECTIONS = Object.keys(LEGACY_SECTION_MAP);

// ==================================================
// 06 - د ژبو نومونه
// ==================================================

const LANGUAGES = [
  'پښتو',
  'العربية',
  'اردو',
  'فارسی',
  'English'
];

// ==================================================
// 07 - د لمانځه د محاسبې طریقې
// ==================================================

const PRAYER_METHODS = [
  { label: 'ام القری', value: 'UmmAlQura' },
  { label: 'کراچي', value: 'Karachi' },
  { label: 'اسلامي نړۍ', value: 'MuslimWorldLeague' },
  { label: 'مصر', value: 'Egyptian' },
  { label: 'شمالي امریکا', value: 'NorthAmerica' }
];

// ==================================================
// 08 - د لمانځه نومونه
// ==================================================

const PRAYERS = [
  { key: 'fajr', title: 'سهار', icon: '🌅' },
  { key: 'sunrise', title: 'لمر ختل', icon: '☀️' },
  { key: 'dhuhr', title: 'ماسپښین', icon: '🌤️' },
  { key: 'asr', title: 'مازدیګر', icon: '🌇' },
  { key: 'maghrib', title: 'ماښام', icon: '🌆' },
  { key: 'isha', title: 'ماخستن', icon: '🌙' }
];

// ==================================================
// 09 - د اذکارو کټګورۍ
// ==================================================

const DHIKR_CATEGORIES = [
  'د سهار اذکار',
  'د ماښام اذکار',
  'د خوب اذکار',
  'له لمانځه وروسته اذکار',
  'عمومي اذکار'
];

// د قرآن کریم ۱۱۴ سورتونه او د آیتونو شمېر.
const QURAN_SURAHS = QURAN_SURAH_FOLDER_NAMES.map((name, index) => ({ number: index + 1, name, ayahCount: [7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6][index] }));

// کتب تسعه: نه حدیثي ټولګې، له انټرنېټ پرته.
const SIHAH_SITTA = [
  { id: 'bukhari', name: 'صحیح البخاري', author: 'الإمام محمد بن إسماعيل البخاري' },
  { id: 'muslim', name: 'صحیح مسلم', author: 'الإمام مسلم بن الحجاج' },
  { id: 'abudawud', name: 'سنن أبي داود', author: 'الإمام أبو داود السجستاني' },
  { id: 'tirmidhi', name: 'جامع الترمذي', author: 'الإمام محمد بن عيسى الترمذي' },
  { id: 'nasai', name: 'سنن النسائي', author: 'الإمام أحمد بن شعيب النسائي' },
  { id: 'ibnmajah', name: 'سنن ابن ماجه', author: 'الإمام محمد بن يزيد ابن ماجه' },
  { id: 'muwatta', name: 'موطأ الإمام مالك', author: 'الإمام مالك بن أنس' },
  { id: 'musnadahmad', name: 'مسند الإمام أحمد', author: 'الإمام أحمد بن حنبل' },
  { id: 'darimi', name: 'سنن الدارمي', author: 'الإمام عبد الله الدارمي' }
];

const MISHKAT_BOOK = { id: 'mishkat', name: 'مشكاة المصابيح', author: 'الخطيب التبريزي' };
const MISHKAT_KITAB_TITLES = ['كتاب الإيمان','كتاب العلم','كتاب الطهارة','كتاب الصلاة','كتاب الجنائز','كتاب الزكاة','كتاب الصوم','كتاب الحج','كتاب البيوع','كتاب النكاح','كتاب الطلاق','كتاب العتق','كتاب الحدود','كتاب الإمارة والقضاء','كتاب الجهاد','كتاب الصيد والذبائح','كتاب الأطعمة','كتاب اللباس','كتاب الطب','كتاب الرؤيا','كتاب الآداب','كتاب الدعوات','كتاب الرقاق','كتاب الفتن','كتاب علامات الساعة','كتاب المناقب والفضائل','كتاب فضائل القرآن','كتاب الاعتصام بالكتاب والسنة'];
// د صحاح سته د کتابونو اصلي عربي نومونه په App.js کې دننه دي؛
// ټول فولډرونه له انټرنېټ پرته هم ښکاري. د نومونو سرچینه: د هر کتاب عربي فهرست.
const SIHAH_SITTA_KITAB_TITLES = {
  bukhari: [
    'المقدمة', 'كتاب بدء الوحي', 'كتاب الإيمان', 'كتاب العلم', 'كتاب الوضوء', 'كتاب الغسل', 'كتاب الحيض', 'كتاب التيمم', 'كتاب الصلاة', 'كتاب مواقيت الصلاة', 'كتاب الأذان', 'كتاب الجمعة', 'كتاب صلاة الخوف', 'كتاب العيدين', 'كتاب الوتر', 'كتاب الاستسقاء', 'كتاب الكسوف', 'كتاب سجود القرآن', 'كتاب التقصير', 'كتاب التهجد', 'كتاب فضل الصلاة في مسجد مكة والمدينة', 'كتاب العمل في الصلاة', 'كتاب السهو', 'كتاب الجنائز', 'كتاب الزكاة', 'كتاب الحج', 'كتاب العمرة', 'كتاب المحصر', 'كتاب جزاء الصيد', 'كتاب فضائل المدينة', 'كتاب الصوم', 'كتاب صلاة التراويح', 'كتاب فضل ليلة القدر', 'كتاب الاعتكاف', 'كتاب البيوع', 'كتاب السلم', 'كتاب الشفعة', 'كتاب الإجارة', 'كتاب الحوالات', 'كتاب الكفالة', 'كتاب الوكالة', 'كتاب المزارعة', 'كتاب المساقاة', 'كتاب في الاستقراض', 'كتاب الخصومات', 'كتاب في اللقطة', 'كتاب المظالم', 'كتاب الشركة', 'كتاب الرهن', 'كتاب العتق', 'كتاب المكاتب', 'كتاب الهبة وفضلها والتحريض عليها', 'كتاب الشهادات', 'كتاب الصلح', 'كتاب الشروط', 'كتاب الوصايا', 'كتاب الجهاد والسير', 'كتاب فرض الخمس', 'كتاب الجزية والموادعة', 'كتاب بدء الخلق', 'كتاب أحاديث الأنبياء', 'كتاب المناقب', 'كتاب فضائل أصحاب النبي صلى الله عليه وسلم', 'كتاب مناقب الأنصار', 'كتاب المغازي', 'كتاب التفسير', 'كتاب فضائل القرآن', 'كتاب النكاح', 'كتاب الطلاق', 'كتاب النفقات', 'كتاب الأطعمة', 'كتاب العقيقة', 'كتاب الذبائح والصيد', 'كتاب الأضاحي', 'كتاب الأشربة', 'كتاب المرضى', 'كتاب الطب', 'كتاب اللباس', 'كتاب الأدب', 'كتاب الاستئذان', 'كتاب الدعوات', 'كتاب الرقاق', 'كتاب القدر', 'كتاب الأيمان والنذور', 'كتاب كفارات الأيمان', 'كتاب الفرائض', 'كتاب الحدود', 'كتاب الديات', 'كتاب استتابة المرتدين والمعاندين وقتالهم', 'كتاب الإكراه', 'كتاب الحيل', 'كتاب التعبير', 'كتاب الفتن', 'كتاب الأحكام', 'كتاب التمني', 'كتاب أخبار الآحاد', 'كتاب الاعتصام بالكتاب والسنة', 'كتاب التوحيد'
  ],
  muslim: [
    'المقدمة', 'كتاب الإيمان', 'كتاب الطهارة', 'كتاب الحيض', 'كتاب الصلاة', 'كتاب المساجد ومواضع الصلاة', 'كتاب صلاة المسافرين وقصرها', 'كتاب الجمعة', 'كتاب صلاة العيدين', 'كتاب صلاة الاستسقاء', 'كتاب الكسوف', 'كتاب الجنائز', 'كتاب الزكاة', 'كتاب الصيام', 'كتاب الاعتكاف', 'كتاب الحج', 'كتاب النكاح', 'كتاب الرضاع', 'كتاب الطلاق', 'كتاب اللعان', 'كتاب العتق', 'كتاب البيوع', 'كتاب المساقاة', 'كتاب الفرائض', 'كتاب الهبات', 'كتاب الوصية', 'كتاب النذر', 'كتاب الأيمان', 'كتاب القسامة والمحاربين والقصاص والديات', 'كتاب الحدود', 'كتاب الأقضية', 'كتاب اللقطة', 'كتاب الجهاد والسير', 'كتاب الإمارة', 'كتاب الصيد والذبائح وما يؤكل من الحيوان', 'كتاب الأضاحي', 'كتاب الأشربة', 'كتاب اللباس والزينة', 'كتاب الآداب', 'كتاب السلام', 'كتاب الألفاظ من الأدب وغيرها', 'كتاب الشعر', 'كتاب الرؤيا', 'كتاب الفضائل', 'كتاب فضائل الصحابة رضي الله تعالى عنهم', 'كتاب البر والصلة والآداب', 'كتاب القدر', 'كتاب العلم', 'كتاب الذكر والدعاء والتوبة والاستغفار', 'كتاب الرقاق', 'كتاب التوبة', 'كتاب صفات المنافقين وأحكامهم', 'كتاب صفة القيامة والجنة والنار', 'كتاب الجنة وصفة نعيمها وأهلها', 'كتاب الفتن وأشراط الساعة', 'كتاب الزهد والرقائق', 'كتاب التفسير'
  ],
  abudawud: [
    'كتاب الطهارة', 'كتاب الصلاة', 'كتاب الاستسقاء', 'كتاب صلاة السفر', 'كتاب التطوع', 'كتاب شهر رمضان', 'كتاب سجود القرآن', 'كتاب الوتر', 'كتاب الزكاة', 'كتاب اللقطة', 'كتاب المناسك', 'كتاب النكاح', 'كتاب الطلاق', 'كتاب الصوم', 'كتاب الجهاد', 'كتاب الضحايا', 'كتاب الصيد', 'كتاب الوصايا', 'كتاب الفرائض', 'كتاب الخراج والإمارة والفيء', 'كتاب الجنائز', 'كتاب الأيمان والنذور', 'كتاب البيوع', 'كتاب الإجارة', 'كتاب الأقضية', 'كتاب العلم', 'كتاب الأشربة', 'كتاب الأطعمة', 'كتاب الطب', 'كتاب الكهانة والتطير', 'كتاب العتق', 'كتاب الحروف والقراءات', 'كتاب الحمام', 'كتاب اللباس', 'كتاب الترجل', 'كتاب الخاتم', 'كتاب الفتن والملاحم', 'كتاب المهدي', 'كتاب الملاحم', 'كتاب الحدود', 'كتاب الديات', 'كتاب السنة', 'كتاب الأدب'
  ],
  tirmidhi: [
    'كتاب الطهارة عن رسول الله صلى الله عليه وسلم', 'كتاب الصلاة', 'أبواب الوتر', 'كتاب الجمعة عن رسول الله صلى الله عليه وسلم', 'أبواب العيدين عن رسول الله صلى الله عليه وسلم', 'أبواب السفر', 'كتاب الزكاة عن رسول الله صلى الله عليه وسلم', 'كتاب الصوم عن رسول الله صلى الله عليه وسلم', 'كتاب الحج عن رسول الله صلى الله عليه وسلم', 'كتاب الجنائز عن رسول الله صلى الله عليه وسلم', 'كتاب النكاح عن رسول الله صلى الله عليه وسلم', 'كتاب الرضاع', 'كتاب الطلاق واللعان عن رسول الله صلى الله عليه وسلم', 'كتاب البيوع عن رسول الله صلى الله عليه وسلم', 'كتاب الأحكام عن رسول الله صلى الله عليه وسلم', 'كتاب الديات عن رسول الله صلى الله عليه وسلم', 'كتاب الحدود عن رسول الله صلى الله عليه وسلم', 'كتاب الصيد والذبائح عن رسول الله صلى الله عليه وسلم', 'كتاب الأضاحي', 'كتاب النذور والأيمان عن رسول الله صلى الله عليه وسلم', 'كتاب السير عن رسول الله صلى الله عليه وسلم', 'كتاب فضائل الجهاد عن رسول الله صلى الله عليه وسلم', 'كتاب الجهاد عن رسول الله صلى الله عليه وسلم', 'كتاب اللباس', 'كتاب الأطعمة عن رسول الله صلى الله عليه وسلم', 'كتاب الأشربة عن رسول الله صلى الله عليه وسلم', 'كتاب البر والصلة عن رسول الله صلى الله عليه وسلم', 'كتاب الطب عن رسول الله صلى الله عليه وسلم', 'كتاب الفرائض عن رسول الله صلى الله عليه وسلم', 'كتاب الوصايا عن رسول الله صلى الله عليه وسلم', 'كتاب الولاء والهبة عن رسول الله صلى الله عليه وسلم', 'كتاب القدر عن رسول الله صلى الله عليه وسلم', 'كتاب الفتن عن رسول الله صلى الله عليه وسلم', 'كتاب الرؤيا عن رسول الله صلى الله عليه وسلم', 'كتاب الشهادات عن رسول الله صلى الله عليه وسلم', 'كتاب الزهد عن رسول الله صلى الله عليه وسلم', 'كتاب صفة القيامة والرقائق والورع عن رسول الله صلى الله عليه وسلم', 'كتاب صفة الجنة عن رسول الله صلى الله عليه وسلم', 'كتاب صفة جهنم عن رسول الله صلى الله عليه وسلم', 'كتاب الإيمان عن رسول الله صلى الله عليه وسلم', 'كتاب العلم عن رسول الله صلى الله عليه وسلم', 'كتاب الاستئذان والآداب عن رسول الله صلى الله عليه وسلم', 'كتاب الأدب عن رسول الله صلى الله عليه وسلم', 'كتاب الأمثال عن رسول الله صلى الله عليه وسلم', 'كتاب ثواب القرآن عن رسول الله صلى الله عليه وسلم', 'كتاب القراءات عن رسول الله صلى الله عليه وسلم', 'كتاب تفسير القرآن عن رسول الله صلى الله عليه وسلم', 'كتاب الدعوات عن رسول الله صلى الله عليه وسلم', 'كتاب المناقب عن رسول الله صلى الله عليه وسلم'
  ],
  nasai: [
    'المقدمة', 'كتاب الطهارة', 'كتاب المياه', 'كتاب الحيض والاستحاضة', 'كتاب الغسل والتيمم', 'كتاب الصلاة', 'كتاب المواقيت', 'كتاب الأذان', 'كتاب المساجد', 'كتاب القبلة', 'كتاب الإمامة', 'كتاب الافتتاح', 'كتاب التطبيق', 'كتاب السهو', 'كتاب الجمعة', 'كتاب تقصير الصلاة في السفر', 'كتاب الكسوف', 'كتاب الاستسقاء', 'كتاب صلاة الخوف', 'كتاب صلاة العيدين', 'كتاب قيام الليل وتطوع النهار', 'كتاب الجنائز', 'كتاب الصيام', 'كتاب الزكاة', 'كتاب مناسك الحج', 'كتاب الجهاد', 'كتاب النكاح', 'كتاب الطلاق', 'كتاب الخيل', 'كتاب الإحباس', 'كتاب الوصايا', 'كتاب النحل', 'كتاب الهبة', 'كتاب الرقبى', 'كتاب العمرى', 'كتاب المزارعة', 'كتاب عشرة النساء', 'كتاب تحريم الدم', 'كتاب قسم الفيء', 'كتاب البيعة', 'كتاب العقيقة', 'كتاب الفرع والعتيرة', 'كتاب الصيد والذبائح', 'كتاب الضحايا', 'كتاب البيوع', 'كتاب القسامة', 'كتاب قطع السارق', 'كتاب الإيمان وشرائعه', 'كتاب الزينة من السنن', 'كتاب آداب القضاة', 'كتاب الاستعاذة', 'كتاب الأشربة'
  ],
  ibnmajah: [
    'المقدمة', 'كتاب الطهارة وسننها', 'كتاب الصلاة', 'كتاب الأذان والسنة فيها', 'كتاب المساجد والجماعات', 'كتاب إقامة الصلاة والسنة فيها', 'كتاب الجنائز', 'كتاب الصيام', 'كتاب الزكاة', 'كتاب النكاح', 'كتاب الطلاق', 'كتاب الكفارات', 'كتاب التجارات', 'كتاب الأحكام', 'كتاب الهبات', 'كتاب الصدقات', 'كتاب الرهون', 'كتاب الشفعة', 'كتاب اللقطة', 'كتاب العتق', 'كتاب الحدود', 'كتاب الديات', 'كتاب الوصايا', 'كتاب الفرائض', 'كتاب الجهاد', 'كتاب المناسك', 'كتاب الأضاحي', 'كتاب الذبائح', 'كتاب الصيد', 'كتاب الأطعمة', 'كتاب الأشربة', 'كتاب الطب', 'كتاب اللباس', 'كتاب الأدب', 'كتاب الدعاء', 'كتاب تعبير الرؤيا', 'كتاب الفتن', 'كتاب الزهد',
  ],
  muwatta: ['كتاب وقوت الصلاة','كتاب الطهارة','كتاب الصلاة','كتاب السهو','كتاب الجمعة','كتاب الصلاة في رمضان','كتاب صلاة الليل','كتاب صلاة الجماعة','كتاب قصر الصلاة في السفر','كتاب العيدين','كتاب صلاة الخوف','كتاب الكسوف','كتاب الاستسقاء','كتاب القبلة','كتاب القرآن','كتاب الجنائز','كتاب الزكاة','كتاب الصيام','كتاب الاعتكاف','كتاب الحج','كتاب الجهاد','كتاب النذور والأيمان','كتاب الضحايا','كتاب الذبائح','كتاب الصيد','كتاب العقيقة','كتاب الفرائض','كتاب النكاح','كتاب الطلاق','كتاب الرضاع','كتاب البيوع','كتاب القراض','كتاب المساقاة','كتاب كراء الأرض','كتاب الشفعة','كتاب الأقضية','كتاب الوصية','كتاب العتق والولاء','كتاب المكاتب','كتاب المدبر','كتاب الحدود','كتاب الأشربة','كتاب العقول','كتاب القسامة','كتاب الجامع'],
  musnadahmad: ['مسند الخلفاء الراشدين','مسند العشرة المبشرين بالجنة','مسند أهل البيت','مسند المكثرين من الصحابة','مسند الأنصار','مسند باقي الصحابة'],
  darimi: ['المقدمة','كتاب الطهارة','كتاب الصلاة','كتاب الزكاة','كتاب الصوم','كتاب المناسك','كتاب الأضاحي','كتاب الصيد','كتاب الأطعمة','كتاب الأشربة','كتاب الرؤيا','كتاب النكاح','كتاب الطلاق','كتاب الحدود','كتاب الديات','كتاب الجهاد','كتاب السير','كتاب البيوع','كتاب الاستئذان','كتاب الرقاق','كتاب فضائل القرآن','كتاب النذور والأيمان','كتاب الفرائض','كتاب الوصايا','كتاب العلم']
};

// د کورپاڼې د ډیزاین د شخصي تنظیماتو اصلي ارزښتونه
const DEFAULT_HOME_DESIGN = {
  appTitle: 'ألجامعة الإسلامية',
  pageBackground: '#D9B43F',
  headerBackground: '#064B32',
  prayerBackground: '#075033',
  prayerTiles: {
    fajr: { background: '#F5F0DE', textColor: '#173B2B' },
    sunrise: { background: '#F5F0DE', textColor: '#173B2B' },
    dhuhr: { background: '#F5F0DE', textColor: '#173B2B' },
    asr: { background: '#F5F0DE', textColor: '#173B2B' },
    maghrib: { background: '#F5F0DE', textColor: '#173B2B' },
    isha: { background: '#D9B43F', textColor: '#173B2B' }
  },
  hideEmptyFoldersForPublic: false,
  audioPlayerBackground: '#064B32',
  audioPlayerTextColor: '#F8F4E8',
  audioPlayerIconColor: '#D6B56D',
  audioPlayerBorderColor: '#D6B56D',
  audioPlayerFontFamily: 'System',
  prayerGlobalBackground: '#075033',
  prayerGlobalTextColor: '#FFFFFF',
  prayerGlobalFontFamily: 'System',
  activePrayerBackground: '#D9B43F',
  activePrayerTextColor: '#123B2B',
  navBackground: '#03442D',
  folderBackground: '#075033',
  folderTextColor: '#FFFFFF',
  folderIconColor: '#E4C879',
  folderBorderColor: '#754321',
  folderBorderWidth: 2,
  folderBorderStyle: 'solid',
  folderRadius: 14,
  folderHeight: 58,
  titleSize: 12,
  iconSize: 22,
  fontFamily: 'System',
  gap: 2,
  navOffset: 48,
  perFolder: {},
  subFolderBackground: '#294A38',
  subFolderTextColor: '#F5E5B1',
  subFolderTitleSize: 16,
  scholarsTitle: 'دروس المشایخ',
  scholarsSubtitle: 'د علماوو او مشایخو علمي درسونه'
};

const HOME_SECTION_GROUPS = [
  { key: 'quran', title: 'قرآن او علوم القرآن', icon: 'book-outline', sections: ['قرآن کریم او علوم القرآن'] },
  { key: 'hadith', title: 'حدیث او علوم الحدیث', icon: 'library-outline', sections: ['حدیث او علوم الحدیث'] },
  { key: 'fiqh', title: 'فقه، فتاوی او مسائل', icon: 'scale-outline', sections: ['فقه او فروع', 'فتاوی او معاصرې مسئلې'] },
  { key: 'aqeedah', title: 'عقیده او اصول', icon: 'shield-checkmark-outline', sections: ['عقیده او توحید', 'اصول الفقه او قواعد'] },
  { key: 'seerah', title: 'سیرت او اسلامي تاریخ', icon: 'earth-outline', sections: ['سیرت او شمائل نبوي ﷺ', 'اسلامي تاریخ او تمدن', 'د صحابه‌وو او علماوو ژوندلیکونه'] },
  { key: 'language', title: 'عربي ژبه او زده کړې', icon: 'language-outline', sections: ['عربي ژبه او ادبیات', 'اسلامي زده کړې او درسي نصاب'] },
  { key: 'tazkiya', title: 'اخلاق، اذکار او دعوت', icon: 'heart-outline', sections: ['اخلاق، تزکیه او سلوک', 'دعوت، تبلیغ او خطابت', 'دعاوې، اذکار او عبادتي لارښود'] },
  { key: 'society', title: 'کورنۍ او معاصر علوم', icon: 'people-outline', sections: ['اسلام، کورنۍ او ټولنه', 'اسلام او معاصر علوم'] }
];

const HOME_FOLDER_OPTIONS = [
  ...HOME_SECTION_GROUPS.map(group => ({ key: `group_${group.key}`, label: group.title })),
  { key: 'scholars', label: 'دروس المشایخ' },
  { key: 'shortcut_0', label: 'خوښ شوي فایلونه' },
  { key: 'shortcut_1', label: 'سوالات او جوابات' },
  { key: 'shortcut_2', label: 'الکتب' },
  { key: 'shortcut_3', label: 'د زده کړې مسیر' },
  { key: 'search', label: 'د درسونو پلټنه' },
  { key: 'download_all', label: 'ټول عام درسونه دانلود' },
  { key: 'wide_0', label: 'د سهار او ماښام اذکار' },
  { key: 'wide_1', label: 'زما نوټونه' }
];

const HOME_COLOR_OPTIONS = [
  '#075033', '#064027', '#123D68', '#4A286B', '#743B22', '#303C49',
  '#7A2638', '#315B42', '#E8EEE8', '#17231B', '#FFFFFF', '#F1E4C5',
  '#FFFFFF', '#F5E5B1', '#E4C879', '#B8D8C0', '#222222', '#8BD3FF',
  '#D66B6B', '#A88BE8', '#79B98A', '#C7A2A2'
];

// ==================================================
// 10 - د اصلي اپلیکیشن پیل
// ==================================================


// د اپلیکیشن د پنځو ژبو د متنونو قاموس. د کارن له خوا داخل شوي کتابونه او بیانونه
// اصلي متن ساتي؛ یوازې د اپلیکیشن ثابتې تڼۍ او سرلیکونه ژباړل کېږي.


function Field({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
  keyboardType = 'default',
  textColor = COLORS.white
}) {
  return (
    <View style={styles.fieldContainer}>
      <Text style={[styles.fieldLabel, { color: textColor }]}>{label}</Text>
      <TextInput
        style={[styles.input, { color: textColor }, multiline && styles.multilineInput]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder || ''}
        placeholderTextColor={COLORS.muted}
        multiline={multiline}
        textAlign="right"
        keyboardType={keyboardType}
        showSoftInputOnFocus={true}
        editable={true}
        blurOnSubmit={false}
        underlineColorAndroid="transparent"
        autoCorrect={false}
        importantForAutofill="yes"
      />
    </View>
  );
}

function SecondsPicker({ label, value, onChange, maximum = 24 * 60 * 60 }) {
  const current = value === '' || value == null ? null : Math.max(0, Math.floor(Number(value) || 0));
  const shown = current == null ? 'نه دی ټاکل شوی' : `${Math.floor(current / 60)}:${String(current % 60).padStart(2, '0')}`;
  const change = amount => onChange(Math.max(0, Math.min(Math.floor(maximum), (current == null ? 0 : current) + amount)));
  const stepButton = (title, amount, positive = false) => (
    <TouchableOpacity onPress={() => change(amount)} style={{ minWidth: '22%', paddingVertical: 8, paddingHorizontal: 4, margin: 2, alignItems: 'center', backgroundColor: positive ? COLORS.green : COLORS.card3, borderRadius: 8 }}>
      <Text style={{ color: COLORS.white, fontSize: 12, fontWeight: '600' }}>{title}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={{ marginTop: 8, padding: 9, borderRadius: 10, backgroundColor: COLORS.card2 }}>
      <Text style={{ color: COLORS.white, textAlign: 'right', marginBottom: 7 }}>{label}: <Text style={{ color: COLORS.gold, fontWeight: 'bold', fontSize: 17 }}>{shown}</Text></Text>
      <Text style={{ color: COLORS.muted, textAlign: 'right', fontSize: 11, marginBottom: 3 }}>دقیقې</Text>
      <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        {stepButton('− ۱۰ دقیقې', -600)}{stepButton('− ۱ دقیقه', -60)}{stepButton('+ ۱ دقیقه', 60, true)}{stepButton('+ ۱۰ دقیقې', 600, true)}
      </View>
      <Text style={{ color: COLORS.muted, textAlign: 'right', fontSize: 11, marginTop: 5, marginBottom: 3 }}>ثانیې</Text>
      <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        {stepButton('− ۱۰ ثانیې', -10)}{stepButton('− ۱ ثانیه', -1)}{stepButton('+ ۱ ثانیه', 1, true)}{stepButton('+ ۱۰ ثانیې', 10, true)}
      </View>
      <TouchableOpacity onPress={() => onChange('')} style={{ alignSelf: 'flex-end', paddingTop: 7 }}><Text style={{ color: COLORS.muted }}>پاکول / اختیاري</Text></TouchableOpacity>
    </View>
  );
}

// د پښتو، عربي او ګډو نومونو لپاره محدود محلي املايي وړاندیزونه.
// دا د لغت‌لیک بشپړ بدیل نه دی؛ وړاندیزونه د کارن له تایید پرته نه خپرېږي.
const MEDIA_NAME_CORRECTIONS = {
  'قران': 'قرآن', 'القران': 'القرآن', 'قرآنکریم': 'قرآن کریم', 'قرانکریم': 'قرآن کریم',
  'احادیث': 'احادیث', 'احاديث': 'أحاديث', 'الاحادیث': 'الأحاديث', 'الاحاديث': 'الأحاديث',
  'حدیث': 'حدیث', 'الحدیث': 'الحديث', 'رسول الله': 'رسول الله ﷺ',
  'سیرت': 'سیرت', 'السیره': 'السيرة', 'السيره': 'السيرة', 'تفسیر': 'تفسير',
  'تفسیر': 'تفسیر', 'التفسیر': 'التفسير', 'فقه': 'فقه', 'الفقه': 'الفقه', 'عقیده': 'عقیده',
  'عقيده': 'عقیده', 'دعاګانی': 'دعاګانې', 'اذکار': 'أذكار', 'الاذکار': 'الأذكار',
  'صحابه': 'صحابه', 'صحابه کرام': 'صحابه کرام', 'علماء': 'علماء', 'علما': 'علماء',
  'قرآنی': 'قرآني', 'اسلامی': 'اسلامي', 'نبوی': 'نبوي', 'نبوي': 'نبوي'
};

function correctMixedMediaName(value) {
  let text = String(value || '').normalize('NFC').replace(/[\u064A]/g, 'ي').replace(/[\u0643]/g, 'ك');
  Object.keys(MEDIA_NAME_CORRECTIONS).sort((a,b) => b.length-a.length).forEach(key => {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`(^|[\\s_،-])${escaped}(?=$|[\\s_،-])`, 'g'), (m, prefix) => `${prefix}${MEDIA_NAME_CORRECTIONS[key]}`);
  });
  return text.replace(/\s+/g, ' ').trim();
}

function suggestCorrectedMediaFilename(inputName) {
  const raw = String(inputName || '').normalize('NFC');
  const dot = raw.lastIndexOf('.');
  const ext = dot > 0 ? raw.slice(dot).toLowerCase() : '';
  let base = dot > 0 ? raw.slice(0, dot) : raw;
  base = base.replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\/\\:*?"<>|]/g, ' ')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  base = correctMixedMediaName(base);
  return `${base || 'نوی درس'}${ext}`;
}

export default function App() {

  // ------------------------------------------------
  // 10.1 - د سکرینونو حالت
  // ------------------------------------------------

  const [screen, setScreen] = useState('home');
  const [previousScreen, setPreviousScreen] = useState('home');
  const navigationStackRef = useRef([]);
  const currentScreenRef = useRef('home');
  const skipNavigationCaptureRef = useRef(false);
  const [bookmarkEditor, setBookmarkEditor] = useState({ type: '', id: '', title: '', note: '' });
  const [designFolderKey, setDesignFolderKey] = useState('section_0');
  const [designBrowseSection, setDesignBrowseSection] = useState(SECTIONS[0] || '');
  const [designBrowseScholar, setDesignBrowseScholar] = useState('');
  const [designCustomColor, setDesignCustomColor] = useState('#E4C879');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState('');
  const [cloudflareEmail, setCloudflareEmail] = useState('');
  const [cloudflarePassword, setCloudflarePassword] = useState('');
  const [cloudflareOtp, setCloudflareOtp] = useState('');
  const [cloudflarePendingEmail, setCloudflarePendingEmail] = useState('');
  const [cloudflareUser, setCloudflareUser] = useState(null);
  const [cloudflareRole, setCloudflareRole] = useState('');
  const [cloudflareRoleData, setCloudflareRoleData] = useState(null);
  const [pendingLessons, setPendingLessons] = useState([]);
  const [pendingEditId, setPendingEditId] = useState('');
  const [pendingEditTitle, setPendingEditTitle] = useState('');
  const [pendingEditScholar, setPendingEditScholar] = useState('');
  const [pendingEditDescription, setPendingEditDescription] = useState('');
  const [pendingEditSection, setPendingEditSection] = useState('');
  const [pendingEditFolder, setPendingEditFolder] = useState('');
  const [pendingEditParent, setPendingEditParent] = useState('');
  const [pendingEditBook, setPendingEditBook] = useState('');
  const [pendingEditBab, setPendingEditBab] = useState('');
  const [pendingPreviewId, setPendingPreviewId] = useState('');
  const pendingPreviewPlayerRef = useRef(null);
  const [pdfPreviewHeaders, setPdfPreviewHeaders] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [managedUsers, setManagedUsers] = useState([]);
  const [approvalRequests, setApprovalRequests] = useState([]);
  const [rolePermissionMatrix, setRolePermissionMatrix] = useState({ admin:{}, sectionAdmin:{}, uploader:{}, user:{} });
  const [permissionEditorRole, setPermissionEditorRole] = useState('user');
  const [newRoleEmail, setNewRoleEmail] = useState('');
  const [temporaryStaffUsername, setTemporaryStaffUsername] = useState('');
  const [temporaryStaffName, setTemporaryStaffName] = useState('');
  const [temporaryStaffPassword, setTemporaryStaffPassword] = useState('');
  const [temporaryStaffQAScholar, setTemporaryStaffQAScholar] = useState(false);
  const [newRoleType, setNewRoleType] = useState('uploader');
  const [newRoleFolders, setNewRoleFolders] = useState('');
  const [newRoleSections, setNewRoleSections] = useState('');
  const [newRolePermissions, setNewRolePermissions] = useState({});
  const [cloudflareBusy, setCloudflareBusy] = useState(false);
  const [cloudflareStatus, setCloudflareStatus] = useState('');
  const [cloudflareLoginExpanded, setCloudflareLoginExpanded] = useState(false);
  const [bulkDownloadBusy, setBulkDownloadBusy] = useState(false);
  const [bulkDownloadStatus, setBulkDownloadStatus] = useState('');
  const [offlineDownloadProgress, setOfflineDownloadProgress] = useState(null);
  const offlineDownloadTasksRef = useRef(new Map());
  const [learningPathSection, setLearningPathSection] = useState('');
  const [learningPathFolder, setLearningPathFolder] = useState('');

  // ------------------------------------------------
  // 10.2 - د انتخاب شویو برخو معلومات
  // ------------------------------------------------

  const [selectedScholar, setSelectedScholar] = useState('');
  const [selectedScholarSubFolder, setSelectedScholarSubFolder] = useState('');
  const [openScholarSections, setOpenScholarSections] = useState({});
  const [openScholarFolders, setOpenScholarFolders] = useState({});
  const [scholarNames, setScholarNames] = useState([]);
  const [scholarTaxonomy, setScholarTaxonomy] = useState({});
  const [scholarTaxonomySection, setScholarTaxonomySection] = useState(SECTIONS[0]);
  const [sharedResources, setSharedResources] = useState([]);
  const [formSharedResourceIds, setFormSharedResourceIds] = useState([]);
  const [formSharedResourceSettings, setFormSharedResourceSettings] = useState({});
  const [sharedBrowserSection, setSharedBrowserSection] = useState('');
  const [sharedBrowserFolder, setSharedBrowserFolder] = useState('');
  const [sharedBrowserSubfolder, setSharedBrowserSubfolder] = useState('');
  const [showSharedBrowser, setShowSharedBrowser] = useState(false);
  const [sharedResourceTitle, setSharedResourceTitle] = useState('');
  const [sharedResourceKind, setSharedResourceKind] = useState('audio');
  const [sharedResourceSection, setSharedResourceSection] = useState(SECTIONS[0]);
  const [sharedResourceFolder, setSharedResourceFolder] = useState('');
  const [sharedResourceSubfolder, setSharedResourceSubfolder] = useState('');
  const [customSittaBooks, setCustomSittaBooks] = useState([]);
  const [editingSittaBookId, setEditingSittaBookId] = useState('');
  const [editingSittaBookName, setEditingSittaBookName] = useState('');
  const [newSittaBookName, setNewSittaBookName] = useState('');
  const [newSittaBookAuthor, setNewSittaBookAuthor] = useState('');
  const [newSittaBookKitabs, setNewSittaBookKitabs] = useState('');
  const [newSittaKitabName, setNewSittaKitabName] = useState('');
  const [editingSharedResourceId, setEditingSharedResourceId] = useState('');
  const [editingSharedResourceTitle, setEditingSharedResourceTitle] = useState('');
  const [newScholarName, setNewScholarName] = useState('');
  const [folderAdmin, setFolderAdmin] = useState({ allahNames: ALLAH_NAMES, quranExtra: {}, sectionOrder: {} });
  const folderAdminRef = useRef(folderAdmin);
  const folderAdminWriteQueueRef = useRef(Promise.resolve());
  useEffect(() => { folderAdminRef.current = folderAdmin; }, [folderAdmin]);
  // د آفلاین فولډر بدلونونه د زوړ Cloud snapshot له خوا مه بېرته اړوئ.
  const folderAdminPendingSyncRef = useRef(null);
  const [newAdminFolderName, setNewAdminFolderName] = useState('');
  const [newAllahName, setNewAllahName] = useState('');
  const [newSectionFolderName, setNewSectionFolderName] = useState('');
  const [newSubFolderName, setNewSubFolderName] = useState('');
  const [editingFolderKey, setEditingFolderKey] = useState('');
  const [editingFolderName, setEditingFolderName] = useState('');
  const [folderSequenceEdit, setFolderSequenceEdit] = useState(null);
  const [folderSequenceEditValue, setFolderSequenceEditValue] = useState('');
  const [newHomeCardTitle, setNewHomeCardTitle] = useState('');
  const [newHomeCardSubtitle, setNewHomeCardSubtitle] = useState('');
  const [newHomeCardSection, setNewHomeCardSection] = useState('');
  const [newHomeCardIcon, setNewHomeCardIcon] = useState('folder-outline');
  const [selectedHomeGroup, setSelectedHomeGroup] = useState(null);
  const [selectedSection, setSelectedSection] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('');
  const [selectedFolderParent, setSelectedFolderParent] = useState('');
  const [folderLessonVisibleLimit, setFolderLessonVisibleLimit] = useState(50);
  const [subfolderVisibleLimit, setSubfolderVisibleLimit] = useState(24);
  const [selectedItem, setSelectedItem] = useState(null);
  const [editingGlobalItemId, setEditingGlobalItemId] = useState('');
  const [fileNameEdit, setFileNameEdit] = useState(null);
  const [generalMaterialsScope, setGeneralMaterialsScope] = useState('');
  const [formFolderParentChoice, setFormFolderParentChoice] = useState('');
  const [formLinkedGeneralMaterialId, setFormLinkedGeneralMaterialId] = useState(''); // legacy compatibility
  const [formLinkedAudioMaterialId, setFormLinkedAudioMaterialId] = useState('');
  const [formLinkedPdfMaterialId, setFormLinkedPdfMaterialId] = useState('');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [showColorSettings, setShowColorSettings] = useState(false);
  const [selectedAcademicSurah, setSelectedAcademicSurah] = useState(null);
  const [selectedAcademicAyah, setSelectedAcademicAyah] = useState('');
  const [selectedAcademicType, setSelectedAcademicType] = useState('');
  const [selectedAcademicBook, setSelectedAcademicBook] = useState(null);
  const [selectedBook, setSelectedBook] = useState(null);
  const [selectedDhikr, setSelectedDhikr] = useState(null);
  const [mediaReturnScreen, setMediaReturnScreen] = useState('oldBook');

  // ------------------------------------------------
  // 10.3 - د کتابونو او نورو معلوماتو حالت
  // ------------------------------------------------

  const [books, setBooks] = useState({});
  const [notes, setNotes] = useState([]);
  const [globalItems, setGlobalItems] = useState([]);
  const [deletedLessons, setDeletedLessons] = useState([]);
  const [deletedLessonsBusy, setDeletedLessonsBusy] = useState(false);
  const [offlineLibraryRows, setOfflineLibraryRows] = useState([]);
  const [reminders, setReminders] = useState([]);
  // د بیانونو، اذکارو او دعاوو د تقسیم اوقات لپاره جلا فورم
  const [scheduleTitle, setScheduleTitle] = useState('');
  const [scheduleKind, setScheduleKind] = useState('بیان');
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleStartTime, setScheduleStartTime] = useState('08:00');
  const [scheduleEndTime, setScheduleEndTime] = useState('08:30');
  const [scheduleExtraTimes, setScheduleExtraTimes] = useState('');
  const [scheduleText, setScheduleText] = useState('');
  const [scheduleAudio, setScheduleAudio] = useState('');
  const [schedulePDF, setSchedulePDF] = useState('');
  const [adhkar, setAdhkar] = useState([]);
  const [adhkarReminders, setAdhkarReminders] = useState([]);
  const [adhkarReminderTitle, setAdhkarReminderTitle] = useState('');
  const [adhkarReminderDhikrId, setAdhkarReminderDhikrId] = useState('');
  const [adhkarReminderDate, setAdhkarReminderDate] = useState(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10));
  const [adhkarReminderEndDate, setAdhkarReminderEndDate] = useState('');
  const [adhkarReminderTime, setAdhkarReminderTime] = useState('06:00');
  const [adhkarReminderRepeat, setAdhkarReminderRepeat] = useState('daily');
  const [adhkarReminderSound, setAdhkarReminderSound] = useState(true);
  const [adhkarReminderEnabled, setAdhkarReminderEnabled] = useState(true);
  const [sittaData, setSittaData] = useState({});
  const [batchSittaRenameText, setBatchSittaRenameText] = useState('');
  const [selectedSittaBook, setSelectedSittaBook] = useState(null);
  const [sittaCollection, setSittaCollection] = useState('kutubTisah');
  const [selectedSittaKitab, setSelectedSittaKitab] = useState('');
  const [editingSittaKitabOriginal, setEditingSittaKitabOriginal] = useState('');
  const [editingSittaKitabName, setEditingSittaKitabName] = useState('');
  const [selectedSittaBab, setSelectedSittaBab] = useState(null);
  const [sittaBabName, setSittaBabName] = useState('');
  const [sittaHadithNumber, setSittaHadithNumber] = useState('');
  const [sittaHadithAudioTime, setSittaHadithAudioTime] = useState('');
  const [sittaHadithPdfPage, setSittaHadithPdfPage] = useState('');
  const [favorites, setFavorites] = useState([]);
  const [learningProgress, setLearningProgress] = useState([]);
  const [audioMarks, setAudioMarks] = useState([]);
  const [pdfMarks, setPdfMarks] = useState([]);
  const [audioStatus, setAudioStatus] = useState({ isLoaded: false, isPlaying: false, positionMillis: 0, durationMillis: 0, rate: 1 });
  const [audioBookmarkText, setAudioBookmarkText] = useState('');
  const [audioTrackWidth, setAudioTrackWidth] = useState(1);
  const [audioLoopRange, setAudioLoopRange] = useState({ startMillis: null, endMillis: null, enabled: false });
  const [sleepTimerLabel, setSleepTimerLabel] = useState('');
  const [audioPlaylist, setAudioPlaylist] = useState([]);
  const [playlistMode, setPlaylistMode] = useState(false);
  const playlistModeRef = useRef(false);
  const [audioHistory, setAudioHistory] = useState([]);
  const [audioScheduleDate, setAudioScheduleDate] = useState('');
  const [audioScheduleTime, setAudioScheduleTime] = useState('');
  const [audioScheduleLabel, setAudioScheduleLabel] = useState('');
  const [audioScheduleNotice, setAudioScheduleNotice] = useState('');
  const [audioPickerVisible, setAudioPickerVisible] = useState(false);
  const [audioPickerTab, setAudioPickerTab] = useState('date');
  const [audioPickerMonth, setAudioPickerMonth] = useState(new Date());
  const [audioPickerHour, setAudioPickerHour] = useState(18);
  const [audioPickerMinute, setAudioPickerMinute] = useState(30);
  const audioScheduleTimerRef = useRef(null);
  const audioLoopRef = useRef({ startMillis: null, endMillis: null, enabled: false });
  const audioLoopSeekingRef = useRef(false);
  const sleepTimerRef = useRef(null);
  const [pdfBookmarkText, setPdfBookmarkText] = useState('');
  const [pdfCurrentPage, setPdfCurrentPage] = useState(1);
  const [pdfPageInput, setPdfPageInput] = useState('');
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [pdfInitialPage, setPdfInitialPage] = useState(1);
  const [pdfSourceUri, setPdfSourceUri] = useState('');
  const audioSoundRef = useRef(null);
  const audioQueueRef = useRef([]);
  const audioItemRef = useRef(null);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(notification => {
      const data = notification?.request?.content?.data || {};
      if (data.type !== 'audioAutoStart' || !data.audioId) return;
      const scheduledItem = (globalItems || []).find(item => String(item.id) === String(data.audioId));
      if (scheduledItem) {
        startAudio(scheduledItem, 0);
        setScreen('audioPlayer');
      }
    });
    return () => subscription.remove();
  }, [globalItems]);

  // د سکرین‌شاټ او عادي سکرین‌ریکارډ مخنیوی یوازې د نښه شویو خصوصي/قیمتي موادو پر مهال.
  useEffect(() => {
    const activeItem = screen === 'audioPlayer' ? audioItemRef.current : selectedItem;
    const isPrivateLesson = !!(
      activeItem?.isPrivate === true ||
      activeItem?.isPremium === true ||
      activeItem?.premiumOnly === true ||
      activeItem?.accessType === 'private' ||
      activeItem?.visibility === 'private' ||
      activeItem?.courseAccess === 'private' ||
      !!activeItem?.premiumCourseId ||
      !!activeItem?.premiumLessonId
    );
    const protectedScreen = ['itemDetails', 'audioPlayer', 'pdfReader'].includes(screen);
    const shouldProtect = Platform.OS === 'android' && protectedScreen && isPrivateLesson;
    const security = NativeModules?.PremiumScreenSecurity;
    if (security?.setSecureMode) {
      security.setSecureMode(shouldProtect).catch(() => {});
    }
    return () => {
      if (security?.setSecureMode) security.setSecureMode(false).catch(() => {});
    };
  }, [screen, selectedItem]);
  const audioStartAtRef = useRef(null);
  const lastProgressSaveRef = useRef(0);
  const pendingAudioSeekRef = useRef(null);
  const audioFinishHandledRef = useRef(false);

  // ------------------------------------------------
  // 10.4 - د اپلیکیشن تنظیمات
  // ------------------------------------------------

  const [settings, setSettings] = useState({
    language: 'پښتو',
    fontFamily: 'System',
    headingColor: '#F0DDAA',
    textColor: '#F5F0E4',
    audioCoverBackground: '#123D2A',
    audioCoverText: 'میراث اسلام',
    audioCoverSubtitle: 'د قرآن او سنت د علمونو مرکز',
    audioCoverTextColor: '#E4C879',
    audioCoverImageUri: '',
    calculationMethod: 'Karachi',
    madhab: 'Hanafi',

    prayerAdjustments: {
      fajr: 0,
      sunrise: 0,
      dhuhr: 0,
      asr: 0,
      maghrib: 0,
      isha: 0
    },

    latitude: null,
    longitude: null,
    city: '',
    notificationsEnabled: true
  });

  const t = (value) => translateAppText(value, settings?.language || 'پښتو');

  useEffect(() => {
    if (String(settings?.fontFamily || '').startsWith('MirathCustomFont_') && settings?.customFontUri) Font.loadAsync({ [settings.fontFamily]: { uri: settings.customFontUri } }).catch(error => console.warn('Custom font load failed:', error?.message || error));
  }, [settings?.fontFamily, settings?.customFontUri]);

  // ------------------------------------------------
  // 10.5 - د فورمونو معلومات
  // ------------------------------------------------

  const [formTitle, setFormTitle] = useState('');
  const [formSequenceNumber, setFormSequenceNumber] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formText, setFormText] = useState('');
  const [formAudio, setFormAudio] = useState('');
  const [formAudioTracks, setFormAudioTracks] = useState([]);
  const [formAudioPreviewId, setFormAudioPreviewId] = useState('');
  const [batchAudioAsLessons, setBatchAudioAsLessons] = useState(false);
  const formAudioPreviewPlayerRef = useRef(null);
  useEffect(() => {
    let active = true;
    getLocalStorageRaw('mirath_pending_verification_email_v1').then(value => {
      if (active && value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) setCloudflarePendingEmail(value);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => () => { try { formAudioPreviewPlayerRef.current?.remove?.(); } catch (error) {} }, []);
  useEffect(() => () => { try { pendingPreviewPlayerRef.current?.remove?.(); } catch (error) {} }, []);
  const [formAttachments, setFormAttachments] = useState([]);
  const [formPDF, setFormPDF] = useState('');
  const [formPDFSize, setFormPDFSize] = useState(0);
  const [formPDFName, setFormPDFName] = useState('');
  const [formPDFCoverUri, setFormPDFCoverUri] = useState('');
  const [formVideo, setFormVideo] = useState('');
  const [formAudioStartSeconds, setFormAudioStartSeconds] = useState('');
  const [formAudioEndSeconds, setFormAudioEndSeconds] = useState('');
  const [formPdfPage, setFormPdfPage] = useState('');
  const [formLinkedAudioStartSeconds, setFormLinkedAudioStartSeconds] = useState('');
  const [formLinkedPdfPage, setFormLinkedPdfPage] = useState('');
  const [formLanguage, setFormLanguage] = useState('پښتو');
  const [formReuseSourceId, setFormReuseSourceId] = useState('');
  const [bulkMoveLessonIds, setBulkMoveLessonIds] = useState([]);
  const [showBatchLessonRename, setShowBatchLessonRename] = useState(false);
  const [showFolderQuickTools, setShowFolderQuickTools] = useState(false);
  const [showSubfolderManager, setShowSubfolderManager] = useState(false);
  const [batchLessonNamesText, setBatchLessonNamesText] = useState('');
  const [bulkMoveSearch, setBulkMoveSearch] = useState('');
  const [bulkMoveTargetSection, setBulkMoveTargetSection] = useState('');
  const [bulkMoveTargetFolder, setBulkMoveTargetFolder] = useState('');
  const [bulkMoveTargetFolderParent, setBulkMoveTargetFolderParent] = useState('');
  const [bulkMoveBusy, setBulkMoveBusy] = useState(false);
  const [showBulkActionModal, setShowBulkActionModal] = useState(false);
  const [sequenceEditItem, setSequenceEditItem] = useState(null);
  const [sequenceEditValue, setSequenceEditValue] = useState('');
  const [sequenceEditBusy, setSequenceEditBusy] = useState(false);
  const [bulkActionMode, setBulkActionMode] = useState('move');
  const [reusePickerSection, setReusePickerSection] = useState('');
  const [reusePickerFolder, setReusePickerFolder] = useState('');
  const [reusePickerSubfolder, setReusePickerSubfolder] = useState('');
  const [reusePickerScholar, setReusePickerScholar] = useState('');
  const [reusePickerSearch, setReusePickerSearch] = useState('');
  const [formMadhhab, setFormMadhhab] = useState('');
  const [formResourceType, setFormResourceType] = useState('درس');
  const [formSource, setFormSource] = useState('');
  const [formPermission, setFormPermission] = useState('');
  const [formDate, setFormDate] = useState('');
  const [formTime, setFormTime] = useState('');
  const [formCount, setFormCount] = useState('');
  const [formScholar, setFormScholar] = useState('');
  const [formLevel, setFormLevel] = useState('تمهیدي او ابتدایي');
  const [formSurah, setFormSurah] = useState('');
  const [formAyah, setFormAyah] = useState('');
  const [formPageMap, setFormPageMap] = useState('');
  const [formAudioMap, setFormAudioMap] = useState('');
  const [quranTargetAyah, setQuranTargetAyah] = useState('');
  const [quranTargetSurah, setQuranTargetSurah] = useState('');
  const [quranSearch, setQuranSearch] = useState('');
  const [quranSelectedSurah, setQuranSelectedSurah] = useState(null);
  const [quranMode, setQuranMode] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [allLessonsSearch, setAllLessonsSearch] = useState('');
  const [allLessonsSelectedScholar, setAllLessonsSelectedScholar] = useState('');
  const [allLessonsSelectedSection, setAllLessonsSelectedSection] = useState('');
  const [allLessonsSelectedFolder, setAllLessonsSelectedFolder] = useState('');
  const [allLessonsSelectedChild, setAllLessonsSelectedChild] = useState('');
  const [allLessonsFolderVisibleLimit, setAllLessonsFolderVisibleLimit] = useState(30);
  const [allLessonsVisibleLimit, setAllLessonsVisibleLimit] = useState(40);
  const [searchEditingKey, setSearchEditingKey] = useState('');
  const [searchEditValue, setSearchEditValue] = useState('');
  const [noteSearch, setNoteSearch] = useState('');
  const [resumeEntry, setResumeEntry] = useState(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [audioRaw, pdfRaw] = await Promise.all([getLocalStorageRaw(STORAGE.audioProgress), getLocalStorageRaw(STORAGE.pdfProgress)]);
        const audioMap = audioRaw ? JSON.parse(audioRaw) : {};
        const pdfMap = pdfRaw ? JSON.parse(pdfRaw) : {};
        const audio = audioMap?._last || (audioMap?.resourceId ? audioMap : null);
        const pdf = pdfMap?._last || (pdfMap?.resourceId ? pdfMap : null);
        const latest = [audio && { ...audio, type: 'audio' }, pdf && { ...pdf, type: 'pdf' }]
          .filter(Boolean).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
        if (mounted && latest) setResumeEntry(latest);
      } catch (error) {}
    })();
    return () => { mounted = false; };
  }, []);

  // ------------------------------------------------
  // 10.6 - د کتابونو د څپرکو او درسونو فورمونه
  // ------------------------------------------------

  const [chapterName, setChapterName] = useState('');
  const [lessonName, setLessonName] = useState('');
  const [chapterAudioStart, setChapterAudioStart] = useState('');
  const [chapterPdfPage, setChapterPdfPage] = useState('');
  const [lessonAudioStart, setLessonAudioStart] = useState('');
  const [lessonPdfPage, setLessonPdfPage] = useState('');
  const [editorType, setEditorType] = useState('');

  // ------------------------------------------------
  // 10.7 - د لمانځه معلومات
  // ------------------------------------------------

  const [prayerTimes, setPrayerTimes] = useState(null);
  const [prayerDate, setPrayerDate] = useState(new Date());
  const [locationLoading, setLocationLoading] = useState(false);

  // ==================================================
  // 11 - د معلوماتو لوستل
  // ==================================================

  useEffect(() => {
    loadAllData();
    const openFromNotification = response => {
      const data = response?.notification?.request?.content?.data || {};
      if (data.type === 'adhkar-reminder-end' && data.reminderId) {
        getLocalStorageRaw(STORAGE.adhkarReminders).then(raw => {
          const rows = raw ? JSON.parse(raw) : [];
          const updated = rows.map(row => row.id === data.reminderId ? { ...row, enabled: false, notificationIds: [] } : row);
          setLocalStorageRaw(STORAGE.adhkarReminders, JSON.stringify(updated)).then(() => setAdhkarReminders(updated)).catch(() => {});
        }).catch(() => {});
      }
      if (data.type === 'adhkar-reminder') {
        if (!data.dhikrId) { setScreen('adhkarHome'); return; }
        getLocalStorageRaw(STORAGE.adhkar).then(raw => {
          const rows = raw ? JSON.parse(raw) : [];
          const match = rows.find(row => row.id === data.dhikrId);
          if (match) { setSelectedDhikr(match); setScreen('dhikrDetails'); }
          else setScreen('adhkarHome');
        }).catch(() => setScreen('adhkarHome'));
      }
      if (data.scheduleId) {
        getLocalStorageRaw(STORAGE.reminders).then(raw => {
          const rows = raw ? JSON.parse(raw) : [];
          const plan = rows.find(row => row.id === data.scheduleId);
          if (plan) {
            if (plan.audio) startAudio({ ...plan, section: plan.kind || 'بیان', scholar: '' }, 0);
            else if (plan.pdf) openPdf({ ...plan, title: plan.title, pdf: plan.pdf }, 1);
            else setScreen('schedulePlanner');
          } else setScreen('schedulePlanner');
        }).catch(() => setScreen('schedulePlanner'));
      }
    };
    Notifications.getLastNotificationResponseAsync().then(openFromNotification).catch(() => {});
    const subscription = Notifications.addNotificationResponseReceivedListener(openFromNotification);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let roleUnsubscribe = null;
    const unsubscribe = onAuthStateChanged(auth, user => {
      if (roleUnsubscribe) { roleUnsubscribe(); roleUnsubscribe = null; }
      setCloudflareUser(user || null);
      setCloudflareRole('');
      setCloudflareRoleData(null);
      setPendingLessons([]);
      if (!user) {
        setCloudflareStatus('Cloudflare حساب ته ننوتل نه دي شوي.');
        return;
      }
      roleUnsubscribe = onSnapshot(doc(db, 'userRoles', user.uid), roleSnap => {
        const roleData = roleSnap.exists() ? roleSnap.data() : null;
        if (!roleData || roleData.active === false) {
          setCloudflareRole('');
          setCloudflareRoleData(null);
          setCloudflareStatus('حساب وصل دی، خو د اپلېکېشن مدیر/اپلوډر اجازه ورته نه ده ټاکل شوې.');
          return;
        }
        // د پخواني Super Admin سندونه چې active پکې نه وي، د فعال حساب په توګه عیارېږي.
        const normalizedRoleData = roleData.role === 'superadmin' && roleData.active == null ? { ...roleData, active: true } : roleData;
        setCloudflareRole(normalizedRoleData.role || 'user');
        setCloudflareRoleData(normalizedRoleData);
        const roleLabels = { superadmin: 'ستر اډمین', admin: 'عمومي اډمین', sectionAdmin: 'د برخې اډمین', uploader: 'اپلوډر', user: 'عادي کارن' };
        setCloudflareStatus(`حساب وصل دی — ${roleLabels[roleData.role] || 'عادي کارن'}`);
      }, error => {
        console.error('Role listener error:', error);
        setCloudflareStatus('حساب وصل دی، خو د اجازې معلومات ونه لوستل شول. د Cloudflare Worker او D1 تنظیمات وګورئ.');
      });
    });
    return () => { unsubscribe(); if (roleUnsubscribe) roleUnsubscribe(); };
  }, []);

  // ټول رولونه د ستر اډمین له صریح اجازې پرته مدیریتي صلاحیت نه لري.
  // یوازې ستر اډمین تل بشپړ واک لري؛ د نورو رولونو لپاره تش/ناټاکل شوی واک بند دی.
  const ROLE_PERMISSION_OPTIONS = [
    ['upload','آډیو فایلونه اپلوډول'],
    ['courseUpload','رسمي کورسونه جوړول او اپلوډول'],
    ['premiumCourseUpload','خصوصي/قیمتي کورسونه اپلوډول (د ستر اډمین تایید اړین دی)'],
    ['manageAudio','آډیو درسونه اداره کول'],
    ['createContent','نوي درسونه ثبتول'],
    ['editContent','موجود درسونه او معلومات اصلاح کول'],
    ['deleteContent','درسونه او فایلونه حذفول'],
    ['publish','درسونه تایید او خپرول'],
    ['manageFolders','نوي فولډرونه جوړول او د فولډر جوړښت اداره کول'],
    ['renameFolders','د فولډرونو نوم بدلول'],
    ['deleteFolders','فولډرونه حذفول'],
    ['reorderFolders','د فولډرونو ترتیب بدلول'],
    ['manageLibrary','ګډ علمي کتابتون او آنلاین کتابتون اداره کول'],
    ['editSettings','د اپلیکیشن عمومي تنظیمات بدلول'],
    ['editHomeDesign','د کورپاڼې ډیزاین او بڼه بدلول'],
    ['review','د درسونو کتنه او ارزونه'],
    ['qaAnswer','د سوال او جواب په برخه کې د عالم په توګه ځواب ورکول'],
    ['viewAudit','د فعالیتونو تاریخچه لیدل']
  ];
  function hasPermission(permission) {
    if (cloudflareRole === 'superadmin') return true;
    return cloudflareRoleData?.permissions?.[permission] === true;
  }
  const isGlobalAdmin = ['superadmin', 'admin'].includes(cloudflareRole);
  const isReviewer = hasPermission('review');

  useEffect(() => {
    if (screen === 'sharedLibrary' && !hasPermission('manageLibrary')) {
      setScreen('home');
      Alert.alert('اجازه نشته', 'ګډ علمي کتابتون یوازې ستر اډمین او مجاز مدیران پرانیستلای شي.');
      return;
    }
    if (screen === 'pendingLessonEditor' && !hasPermission('review')) {
      setScreen('settings');
      Alert.alert('اجازه نشته', 'د انتظار درسونو د کتنې او اصلاح اجازه نه لرئ.');
      return;
    }
    if (screen === 'homeDesign' && !hasPermission('editHomeDesign')) {
      setScreen('settings');
      Alert.alert('اجازه نشته', 'د کورپاڼې د ډیزاین او فونټونو د بدلولو اجازه یوازې مجاز اډمینان لري.');
      return;
    }
    if (['lessonEditor','arabicBookEditor','quranEditor','dhikrEditor'].includes(screen) &&
        !(editingGlobalItemId ? hasPermission('editContent') : hasPermission('createContent'))) {
      setScreen('home');
      Alert.alert('اجازه نشته', 'دا د موادو د ثبت او اصلاح برخه یوازې د اړوندې اجازې لرونکو اډمینانو لپاره ده.');
    }
  }, [screen, cloudflareRole, cloudflareRoleData, editingGlobalItemId]);

  useEffect(() => {
    if (cloudflareUser && isReviewer) loadPendingLessons();
  }, [cloudflareUser, cloudflareRole, cloudflareRoleData]);

  async function workerAdminCall(action, data = {}) {
    if (!auth.currentUser) throw new Error('لومړی خپل حساب ته ننوځئ.');
    const token = await auth.currentUser.getIdToken();
    const response = await fetch(`${MEDIA_WORKER_URL}/admin/${encodeURIComponent(action)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const serverMessage = [result.error, result.detail].filter(Boolean).join(' — ');
      throw new Error(`${serverMessage || `د سرور غوښتنه ناکامه شوه`} (${response.status})`);
    }
    return result;
  }

  async function loadPendingLessons() {
    if (!auth.currentUser || !isReviewer) return;
    try {
      const result = await workerAdminCall('listPendingLessons');
      const rows = Array.isArray(result.lessons) ? result.lessons : [];
      setPendingLessons(rows);
      setCloudflareStatus(`د انتظار درسونو لېست تازه شو؛ ${rows.length} درسونه وموندل شول.`);
    } catch (error) {
      console.error('Pending lesson callable error:', error);
      const code = error?.code ? String(error.code) : 'unknown';
      const message = error?.message || 'ناپېژندل شوې ستونزه';
      setCloudflareStatus(`د انتظار درسونو لېست ونه لوستل شو (${code}): ${message}`);
    }
  }


  async function loadApprovalRequests() {
    if (!auth.currentUser || !(cloudflareRole === 'superadmin' || cloudflareRoleData?.active !== false && cloudflareRoleData?.approvalAuthority === true)) return;
    try { const result = await workerAdminCall('listApprovalRequests'); setApprovalRequests(Array.isArray(result.requests) ? result.requests : []); }
    catch (error) { Alert.alert('د منظورۍ ستونزه', error?.message || 'د انتظار غوښتنې ونه لوستل شوې.'); }
  }
  async function decideApprovalRequest(id, decision) {
    try { setCloudflareBusy(true); await workerAdminCall(decision === 'approve' ? 'approveChange' : 'rejectChange', { id }); await loadApprovalRequests(); Alert.alert('بشپړ شو', decision === 'approve' ? 'بدلون منظور او تطبیق شو.' : 'بدلون رد شو.'); }
    catch (error) { Alert.alert('عملیه ناکامه شوه', error?.message || 'بدلون ونه منل شو.'); } finally { setCloudflareBusy(false); }
  }
  async function toggleApprovalDelegate(user, enabled) {
    if (cloudflareRole !== 'superadmin') return;
    try { setCloudflareBusy(true); await workerAdminCall('setApprovalDelegate', { uid: user.uid, enabled }); await loadManagedUsers(); Alert.alert('بشپړ شو', enabled ? 'دا کارن د بدلونونو د منظورۍ استازی شو.' : 'د دې کارن د منظورۍ استازیتوب لغوه شو.'); }
    catch (error) { Alert.alert('ستونزه', error?.message || 'د استازي صلاحیت بدل نه شو.'); } finally { setCloudflareBusy(false); }
  }

  async function loadManagedUsers() {
    if (!auth.currentUser || cloudflareRole !== 'superadmin') return;
    try {
      setCloudflareBusy(true);
      const result = await workerAdminCall('listUserRoles');
      setManagedUsers(Array.isArray(result.users) ? result.users : []);
    } catch (error) {
      console.error('Managed users load error:', error);
      Alert.alert('د حسابونو ستونزه', error?.message || 'د کارنانو لېست ونه لوستل شو.');
    } finally { setCloudflareBusy(false); }
  }

  useEffect(() => {
    if (cloudflareRole === 'superadmin') loadRolePermissionMatrix();
  }, [cloudflareRole]);

  async function loadRolePermissionMatrix() {
    if (!auth.currentUser || cloudflareRole !== 'superadmin') return;
    try {
      const result = await workerAdminCall('getRolePermissionMatrix');
      setRolePermissionMatrix(result.matrix || { admin:{}, sectionAdmin:{}, uploader:{}, user:{} });
    } catch (error) {
      console.error('Role permission matrix load error:', error);
      Alert.alert('د صلاحیتونو ستونزه', error?.message || 'د رولونو عمومي صلاحیتونه ونه لوستل شول.');
    }
  }

  async function saveRolePermissionMatrix() {
    if (cloudflareRole !== 'superadmin') return;
    try {
      setCloudflareBusy(true);
      await workerAdminCall('setRolePermissionMatrix', { matrix: rolePermissionMatrix });
      await loadRolePermissionMatrix();
      await loadManagedUsers();
      Alert.alert('بریالی شو', 'د ټاکل شوو رولونو عمومي صلاحیتونه ثبت شول او د هماغه رول کاروونکو ته تطبیق شول.');
    } catch (error) {
      console.error('Role permission matrix save error:', error);
      Alert.alert('ثبت ونه شو', error?.message || 'د رولونو صلاحیتونه ثبت نه شول.');
    } finally { setCloudflareBusy(false); }
  }

  async function changeManagedUserStatus(user, active) {
    if (cloudflareRole !== 'superadmin') return;
    try {
      setCloudflareBusy(true);
      await workerAdminCall('setUserRoleStatus', { uid: user.uid, active });
      await loadManagedUsers();
      Alert.alert('بشپړ شو', active ? 'حساب فعال شو.' : 'حساب بند شو.');
    } catch (error) {
      console.error('Account status update error:', error);
      Alert.alert('بدلون ونه شو', error?.message || 'د حساب حالت بدل نه شو.');
    } finally { setCloudflareBusy(false); }
  }

  function editManagedUser(user) {
    setNewRoleEmail(user.email || user.username || '');
    setNewRoleType(user.role || 'user');
    setNewRoleFolders(Array.isArray(user.folderKeys) ? user.folderKeys.join('\n') : '');
    setNewRoleSections(Array.isArray(user.sectionKeys) ? user.sectionKeys.join('\n') : '');
    setNewRolePermissions(user.permissions || {});
    Alert.alert('د حساب معلومات', 'د حساب Gmail یا موقتي کارن نوم او اوسني واکونه د رول د سمون په برخه کې واچول شول. د بدلون لپاره د رول اجازه ثبت کړئ.');
  }

  async function loadAuditLogs() {
    if (!auth.currentUser || !hasPermission('viewAudit')) return;
    try {
      const snapshot = await getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(30)));
      setAuditLogs(snapshot.docs.map(row => ({ id: row.id, ...row.data() })));
    } catch (error) {
      console.error('Audit log load error:', error);
      Alert.alert('د ثبتونو ستونزه', 'د فعالیتونو تاریخچه ونه لوستل شوه. د Cloudflare D1 او Worker تنظیمات وګورئ.');
    }
  }

  async function assignCloudflareRole() {
    if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د کارنانو او رولونو اداره یوازې ستر اډمین کولی شي.'); return; }
    if (cloudflareRole === 'admin' && ['superadmin', 'admin'].includes(newRoleType)) { Alert.alert('اجازه نشته', 'عمومي اډمین بل عمومي اډمین یا ستر اډمین نه شي ټاکلی.'); return; }
    const email = String(newRoleEmail || '').trim().toLowerCase();
    if (!email) { Alert.alert('ایمیل/کارن نوم اړین دی', 'د کارن ایمیل یا د موقتي همکار کارن نوم ولیکئ.'); return; }
    const folderKeys = ['superadmin','admin'].includes(newRoleType) ? [] : String(newRoleFolders || '').split(/[\n,،]+/).map(value => value.trim()).filter(Boolean);
    const sectionKeys = ['superadmin','admin'].includes(newRoleType) ? [] : String(newRoleSections || '').split(/[\n,،]+/).map(value => value.trim()).filter(Boolean);
    try {
      setCloudflareBusy(true);
      if(email.includes('@')) await workerAdminCall('setUserRoleByEmail', { email, role: newRoleType, folderKeys, sectionKeys, permissions: newRolePermissions }); else await workerAdminCall('setTemporaryStaffRole', { username: email, role: newRoleType, folderKeys, sectionKeys, permissions: newRolePermissions });
      setNewRoleEmail(''); setNewRoleFolders(''); setNewRoleSections(''); setNewRolePermissions({});
      Alert.alert('بریالی شو', 'د کارن رول او ټاکل شوې اجازې ثبت شوې.');
    } catch (error) {
      console.error('Role assignment error:', error);
      Alert.alert('رول ونه ټاکل شو', error?.message || 'د رول ټاکلو پر مهال ستونزه رامنځته شوه.');
    } finally { setCloudflareBusy(false); }
  }

  async function createTemporaryStaffAccount() {
    if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'موقتي همکاران یوازې ستر اډمین جوړولای شي.'); return; }
    const username=String(temporaryStaffUsername||'').trim().toLowerCase(), displayName=String(temporaryStaffName||'').trim(), password=String(temporaryStaffPassword||'');
    if(!username||!displayName||!password){Alert.alert('اړین معلومات','د همکار نوم، کارن نوم او پاسورډ بشپړ کړئ.');return;}
    const folderKeys=['superadmin','admin'].includes(newRoleType)?[]:String(newRoleFolders||'').split(/[\n,،]+/).map(v=>v.trim()).filter(Boolean);
    const sectionKeys=['superadmin','admin'].includes(newRoleType)?[]:String(newRoleSections||'').split(/[\n,،]+/).map(v=>v.trim()).filter(Boolean);
    if(temporaryStaffQAScholar&&!sectionKeys.length){Alert.alert('علمي برخه اړینه ده','د عالم لپاره لږ تر لږه یوه علمي برخه ولیکئ، څو پوښتنې ورته په سمه توګه ولېږدول شي.');return;}
    try { setCloudflareBusy(true); const result=await workerAdminCall('createTemporaryStaff',{username,displayName,password,role:newRoleType,folderKeys,sectionKeys,permissions:newRolePermissions,qaScholar:temporaryStaffQAScholar}); setTemporaryStaffPassword(''); setTemporaryStaffUsername(''); setTemporaryStaffName(''); setTemporaryStaffQAScholar(false); await loadManagedUsers(); Alert.alert('همکار جوړ شو',`کارن نوم: ${result.username}\nرول: ${({admin:'عمومي اډمین',sectionAdmin:'د برخې اډمین',uploader:'اپلوډر',user:'عادي کارن'})[result.role]||result.role}\nپاسورډ په خوندي ځای کې وساتئ او یوازې له ټاکلي همکار سره یې شریک کړئ.`); } catch(error) { Alert.alert('همکار جوړ نه شو',error?.message||'د موقتي حساب جوړولو ستونزه.'); } finally { setCloudflareBusy(false); }
  }

  function openPendingLessonEditor(row) {
    if (!isReviewer || !row?.item) return;
    const item = row.item || {};
    setPendingEditId(row.id);
    setPendingEditTitle(item.title || '');
    setPendingEditScholar(item.scholar || '');
    setPendingEditDescription(item.description || '');
    setPendingEditSection(row.section || item.section || '');
    setPendingEditFolder(row.folder || item.folder || '');
    setPendingEditParent(item.folderParent || '');
    setPendingEditBook(item.bookTitle || item.bookName || item.book || '');
    setPendingEditBab(item.chapterTitle || item.babName || item.bab || '');
    setScreen('pendingLessonEditor');
  }

  async function savePendingLessonCorrections() {
    if (!pendingEditId || !isReviewer) return;
    if (!String(pendingEditTitle || '').trim()) {
      Alert.alert('د درس نوم اړین دی', 'د درس لپاره سم نوم ولیکئ.');
      return;
    }
    if (!pendingEditSection || !pendingEditFolder) {
      Alert.alert('ځای وټاکئ', 'علمي برخه او اصلي/فرعي فولډر دواړه وټاکئ.');
      return;
    }
    try {
      setCloudflareBusy(true);
      await workerAdminCall('updatePendingLesson', {
        lessonId: pendingEditId,
        title: pendingEditTitle.trim(),
        scholar: pendingEditScholar.trim(),
        description: pendingEditDescription.trim(),
        section: pendingEditSection,
        folder: pendingEditFolder,
        folderParent: pendingEditParent,
        bookTitle: pendingEditBook.trim(),
        chapterTitle: pendingEditBab.trim()
      });
      await loadPendingLessons();
      navigationStackRef.current = [];
      currentScreenRef.current = 'settings';
      skipNavigationCaptureRef.current = true;
      setScreen('settings');
      setPendingEditId('');
      Alert.alert('اصلاحات خوندي شوې', 'د درس نوم، عالم او ځای اصلاح شول. اوس یې بیا واورئ/وګورئ او بیا یې تایید یا رد کړئ.');
    } catch (error) {
      Alert.alert('اصلاح ونه شوه', error?.message || 'د درس اصلاحات ثبت نه شول.');
    } finally { setCloudflareBusy(false); }
  }

  async function previewPendingAudio(row, track) {
    const mediaId = track?.mediaId;
    if (!mediaId) {
      Alert.alert('آډیو ونه موندل شوه', 'د دې فایل لپاره د Cloudflare رسنیز ID نشته.');
      return;
    }
    try {
      if (pendingPreviewId === mediaId && pendingPreviewPlayerRef.current) {
        pendingPreviewPlayerRef.current.pause?.();
        pendingPreviewPlayerRef.current.remove?.();
        pendingPreviewPlayerRef.current = null;
        setPendingPreviewId('');
        return;
      }
      try { pendingPreviewPlayerRef.current?.remove?.(); } catch (e) {}
      const token = await auth.currentUser.getIdToken();
      const player = createAudioPlayer({ uri: `${MEDIA_WORKER_URL}/admin/media-preview/${encodeURIComponent(mediaId)}`, headers: { Authorization: `Bearer ${token}` } }, { updateInterval: 500, downloadFirst: false });
      pendingPreviewPlayerRef.current = player;
      setPendingPreviewId(mediaId);
      player.play();
    } catch (error) {
      setPendingPreviewId('');
      Alert.alert('اورېدل ممکن نه شول', error?.message || 'د درس آډیو ونه غږېده.');
    }
  }

  async function previewPendingPdf(row) {
    const item = row?.item || {};
    if (!item.pdfMediaId) {
      Alert.alert('PDF ونه موندل شو', 'د دې درس لپاره PDF فایل نه دی ثبت شوی.');
      return;
    }
    try {
      const token = await auth.currentUser.getIdToken();
      setPdfPreviewHeaders({ Authorization: `Bearer ${token}` });
      const uri = `${MEDIA_WORKER_URL}/admin/media-preview/${encodeURIComponent(item.pdfMediaId)}`;
      setPdfSourceUri(uri);
      setPdfInitialPage(1);
      setPdfTotalPages(0);
      setSelectedItem({ ...item, id: `pending-preview-${row.id}`, pdf: uri, title: `${item.title || 'درس'} – د کتنې PDF` });
      setMediaReturnScreen('settings');
      setScreen('pdfReader');
    } catch (error) {
      Alert.alert('PDF نه پرانیستل کېږي', error?.message || 'د PDF کتنه ممکنه نه شوه.');
    }
  }

  async function reviewPendingLesson(lessonId, decision) {
    if (!isReviewer) return;
    if (decision === 'forward' && hasPermission('publish')) return;
    if (['approve','reject'].includes(decision) && !hasPermission('publish')) return;
    try {
      setCloudflareBusy(true);
      const reviewResult = await workerAdminCall('reviewPendingLesson', { lessonId, decision });
      if (decision === 'reject' && Array.isArray(reviewResult.cleanupMediaIds)) {
        const token = await auth.currentUser.getIdToken();
        for (const mediaId of reviewResult.cleanupMediaIds) {
          try { await fetch(`${MEDIA_WORKER_URL}/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }); }
          catch (cleanupError) { console.warn('R2 rejected media cleanup pending:', mediaId, cleanupError); }
        }
      }
      await loadPendingLessons();
      if (decision === 'approve' && !reviewResult?.queued) await syncAllPublishedLessons(true);
      const messages = reviewResult?.queued ? { approve: 'غوښتنه د ستر اډمین د منظورۍ لپاره ثبت شوه؛ تر منظورۍ مخکې درس نه خپرېږي.', reject: 'د رد غوښتنه د ستر اډمین د منظورۍ لپاره ثبت شوه.', forward: 'د لېږلو غوښتنه د ستر اډمین د منظورۍ لپاره ثبت شوه.' } : { approve: 'درس تایید او خپور شو.', reject: 'درس رد شو.', forward: 'درس د عمومي اډمین وروستۍ کتنې ته ولېږل شو.' };
      Alert.alert(reviewResult?.queued ? 'منظورۍ ته ولېږل شو' : 'بشپړ شو', messages[decision] || 'عملیه بشپړه شوه.');
    } catch (error) {
      console.error('Lesson review error:', error);
      try { await loadPendingLessons(); } catch (refreshError) { console.warn('Pending list refresh after review failure:', refreshError); }
      Alert.alert('ستونزه', error?.message || 'د درس د بیاکتنې پر مهال ستونزه رامنځته شوه.');
    } finally { setCloudflareBusy(false); }
  }

  function uploaderCanUseFolder(section, folder) {
    const canUploadMedia = hasPermission('upload') || hasPermission('manageAudio');
    if (cloudflareRole === 'superadmin' || (cloudflareRole === 'admin' && canUploadMedia)) return true;
    if (!canUploadMedia) return false;
    const sectionKeys = Array.isArray(cloudflareRoleData?.sectionKeys) ? cloudflareRoleData.sectionKeys : [];
    const folderKeys = Array.isArray(cloudflareRoleData?.folderKeys) ? cloudflareRoleData.folderKeys : [];
    return sectionKeys.includes(section) || folderKeys.includes(`${section}::${folder}`);
  }

  async function uploadLocalMediaFile(file, mediaType, itemId, section, folder, identitySuffix = '') {
    if (!file?.uri || /^https?:\/\//i.test(file.uri)) return file;
    if (file.storageProvider === 'cloudflare-r2' && file.mediaId && file.storagePath) return file;
    if (/^pending\//i.test(String(file.uri))) throw new Error('دا د پخواني سرور Pending فایل دی؛ اصلي فایل له موبایل څخه بیا انتخاب کړئ.');
    if (!auth.currentUser || !(hasPermission('upload') || hasPermission('manageAudio'))) {
      throw new Error('د آنلاین فایل پورته کولو لپاره مجاز اداري حساب ته ننوزئ.');
    }
    if (!uploaderCanUseFolder(section, folder)) throw new Error('ستاسو حساب دې فولډر ته د اپلوډ اجازه نه لري.');
    const sourceName = String(file.approvedName || file.name || file.originalName || `${mediaType}.bin`).trim();
    const originalExt = String(file.originalName || file.name || '').match(/\.[^.]+$/)?.[0] || '';
    const approvedWithExt = /\.[^.]+$/.test(sourceName) ? sourceName : `${sourceName}${originalExt}`;
    const fileName = suggestCorrectedMediaFilename(approvedWithExt).replace(/[\/\\]/g, '_').slice(-120) || `${mediaType}.bin`;
    const uid = auth.currentUser.uid;
    // د هماغه فایل د بیا انتخاب پر مهال ثابت mediaId، څو نیمګړی multipart اپلوډ وموندل او بشپړ شي.
    const uploadIdentity = `${uid}|${String(itemId)}|${section}|${folder}|${fileName}|${Number(file.size || 0)}|${String(identitySuffix || '')}`;
    const uploadHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, uploadIdentity);
    const mediaId = `m_${uploadHash.slice(0, 32)}`;
    const storagePath = `pending/${uid}/${mediaId}/${fileName}`;
    const mediaRef = doc(db, 'mediaAssets', mediaId);
    let blob = null;
    let metadataCreated = false;
    let resumableMultipart = false;
    let uploadStage = 'د موبایل له حافظې څخه د فایل لوستل';
    try {
      const response = await fetch(file.uri);
      if (!response.ok && response.status !== 0) throw new Error('محلي فایل ونه لوستل شو.');
      blob = await response.blob();
      const size = Number(blob.size || file.size || 0);
      if (!size) throw new Error('د فایل اندازه ونه پېژندل شوه.');
      if (size > 5 * 1024 * 1024 * 1024) throw new Error('د فایل اندازه له ۵ GB څخه زیاته ده.');
      const mimeType = file.mimeType || 'application/octet-stream';
      uploadStage = 'په Cloudflare D1 کې د فایل معلومات ثبتول';
      const existingMedia = await getDoc(mediaRef);
      if (existingMedia.exists()) {
        const existingData = existingMedia.data() || {};
        if (Number(existingData.size || 0) !== size || existingData.ownerUid !== uid) throw new Error('د همدې فایل د اپلوډ پېژندنه له بل فایل سره ټکر لري؛ د فایل نوم یا اړوند درس تایید کړئ.');
        if (existingData.uploadComplete === true) return { ...file, mediaId, storagePath: existingData.storagePath || storagePath, storageProvider: 'cloudflare-r2', reviewStatus: existingData.status === 'approved' ? 'approved' : 'pending' };
      } else {
        await setDoc(mediaRef, {
          mediaId, ownerUid: uid, itemId: String(itemId), section, folder, mediaType,
          fileName, mimeType, size, storagePath, status: 'uploading', uploadComplete: false,
          createdAt: serverTimestamp(), reviewedBy: null, storageProvider: 'cloudflare-r2'
        });
      }
      metadataCreated = true;
      uploadStage = 'Cloudflare R2 ته د فایل اصلي معلومات پورته کول';
      const token = await auth.currentUser.getIdToken();
      let uploadResponse, uploadResult;
      if (size > 90 * 1024 * 1024) {
        const multipartBase = `${MEDIA_WORKER_URL}/upload-multipart/${encodeURIComponent(mediaId)}`;
        const resumeKey = `mirath_multipart_resume_v1_${mediaId}`;
        const savedResume = await getLocalStorageRaw(resumeKey).then(raw => raw ? JSON.parse(raw) : null).catch(() => null);
        const initResponse = await fetch(`${multipartBase}/init`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
        const initResult = await initResponse.json().catch(() => ({}));
        if (!initResponse.ok || !initResult.uploadId) throw new Error(initResult.error || 'د لوی فایل multipart اپلوډ پیل نه شو.');
        resumableMultipart = true;
        const chunkSize = 8 * 1024 * 1024;
        const sameUpload = savedResume?.uploadId === initResult.uploadId && Number(savedResume?.size) === size && Number(savedResume?.chunkSize) === chunkSize;
        const partsByNumber = new Map((sameUpload && Array.isArray(savedResume.parts) ? savedResume.parts : []).map(part => [Number(part.partNumber), part]));
        const parts = [];
        try {
          const totalParts = Math.ceil(size / chunkSize);
          for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
            const savedPart = partsByNumber.get(partNumber);
            if (savedPart?.etag) { parts.push({ partNumber, etag: savedPart.etag }); continue; }
            const offset = (partNumber - 1) * chunkSize;
            const chunk = blob.slice(offset, Math.min(offset + chunkSize, size));
            const partResponse = await fetch(`${multipartBase}/part/${encodeURIComponent(initResult.uploadId)}/${partNumber}`, {
              method: 'PUT',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
              body: chunk
            });
            const partResult = await partResponse.json().catch(() => ({}));
            if (!partResponse.ok || !partResult.etag) throw new Error(partResult.error || `د فایل ${partNumber} برخه پورته نه شوه.`);
            const completedPart = { partNumber, etag: partResult.etag };
            parts.push(completedPart);
            partsByNumber.set(partNumber, completedPart);
            await setLocalStorageRaw(resumeKey, JSON.stringify({ uploadId: initResult.uploadId, size, chunkSize, parts: [...partsByNumber.values()] }));
          }
          uploadResponse = await fetch(`${multipartBase}/complete`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId: initResult.uploadId, parts })
          });
          uploadResult = await uploadResponse.json().catch(() => ({}));
          if (uploadResponse.ok && uploadResult.success) await AsyncStorage.removeItem(resumeKey);
        } catch (multipartError) {
          // د انټرنېټ لنډمهاله پرې کېدو پر مهال multipart مه لغوه کوئ؛ په بل ځل له ثبت شوو برخو دوام کوي.
          await setLocalStorageRaw(resumeKey, JSON.stringify({ uploadId: initResult.uploadId, size, chunkSize, parts: [...partsByNumber.values()] })).catch(() => {});
          throw multipartError;
        }
      } else {
        uploadResponse = await fetch(`${MEDIA_WORKER_URL}/upload/${encodeURIComponent(mediaId)}`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType, 'X-File-Size': String(size) },
          body: blob
        });
        uploadResult = await uploadResponse.json().catch(() => ({}));
      }
      if (!uploadResponse.ok || uploadResult.success !== true) {
        const detail = uploadResult.detail ? ` — ${uploadResult.detail}` : '';
        throw new Error(`${uploadResult.error || 'Cloudflare R2 اپلوډ ناکام شو'} (${uploadResponse.status})${detail}`);
      }
      try { blob.close?.(); } catch (error) {}
      return { ...file, storagePath, mediaId, reviewStatus: 'pending', storageProvider: 'cloudflare-r2' };
    } catch (error) {
      if (metadataCreated && !resumableMultipart) {
        try {
          const token = await auth.currentUser.getIdToken();
          await fetch(`${MEDIA_WORKER_URL}/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
        } catch (cleanupError) {}
        try { await deleteDoc(mediaRef); } catch (cleanupError) {}
      }
      try { blob?.close?.(); } catch (closeError) {}
      console.error('R2 media upload error:', error);
      throw new Error(`د ${file.name || mediaType} فایل پورته نه شو. پړاو: ${uploadStage}. ${error.message || 'ناپېژندل شوې ستونزه'}`);
    }
  }

  function canEditContentInFolder(section, folder) {
    if (!hasPermission('editContent')) return false;
    if (['superadmin','admin'].includes(cloudflareRole)) return true;
    const sectionKeys = Array.isArray(cloudflareRoleData?.sectionKeys) ? cloudflareRoleData.sectionKeys : [];
    const folderKeys = Array.isArray(cloudflareRoleData?.folderKeys) ? cloudflareRoleData.folderKeys : [];
    if (!sectionKeys.length && !folderKeys.length) return true;
    return sectionKeys.includes(section) || folderKeys.includes(`${section}::${folder}`);
  }

  async function uploadLessonMedia(item) {
    // د هر درس ټول اړوند فایلونه یو واحد job دی؛ jobونه په ترتیب اجرا کېږي.
    // دا د اپ دننه ټکر ختموي، خو د Android د پروسې له وژل کېدو وروسته د دوام بدیل نه دی.
    const queueId = `${String(item?.id || 'lesson')}_${Date.now()}`;
    try {
      const raw = await getLocalStorageRaw('mirath_lesson_upload_queue_v1');
      const queue = raw ? JSON.parse(raw) : [];
      queue.push({ id: queueId, itemId: String(item?.id || ''), section: item?.section || selectedSection, folder: item?.folder || selectedFolder, status: 'queued', createdAt: Date.now() });
      await setLocalStorageRaw('mirath_lesson_upload_queue_v1', JSON.stringify(queue.slice(-100)));
    } catch (e) {}
    const run = async () => {
      try {
        const raw = await getLocalStorageRaw('mirath_lesson_upload_queue_v1');
        const queue = raw ? JSON.parse(raw) : [];
        await setLocalStorageRaw('mirath_lesson_upload_queue_v1', JSON.stringify(queue.map(job => job.id === queueId ? { ...job, status: 'uploading' } : job)));
      } catch (e) {}
      try {
        const result = await uploadLessonMediaNow(item);
        try {
          const raw = await getLocalStorageRaw('mirath_lesson_upload_queue_v1');
          const queue = raw ? JSON.parse(raw) : [];
          await setLocalStorageRaw('mirath_lesson_upload_queue_v1', JSON.stringify(queue.filter(job => job.id !== queueId)));
        } catch (e) {}
        return result;
      } catch (error) {
        try {
          const raw = await getLocalStorageRaw('mirath_lesson_upload_queue_v1');
          const queue = raw ? JSON.parse(raw) : [];
          await setLocalStorageRaw('mirath_lesson_upload_queue_v1', JSON.stringify(queue.map(job => job.id === queueId ? { ...job, status: 'failed', error: String(error?.message || error) } : job)));
        } catch (e) {}
        throw error;
      }
    };
    const task = lessonUploadQueueChain.then(run, run);
    lessonUploadQueueChain = task.catch(() => null);
    return task;
  }

  async function uploadLessonMediaNow(item) {
    const itemId = String(item.id);
    const section = item.section || selectedSection;
    const folder = item.folder || selectedFolder;
    if (!uploaderCanUseFolder(section, folder) && !canEditContentInFolder(section, folder)) throw new Error('ستاسو حساب دې برخې/فولډر ته د درس د سپارلو یا اصلاح اجازه نه لري.');
    setCloudflareBusy(true);
    const audioTracks = [];
    const attachments = [];
    const coverFiles = [];
    const linkedSharedResources = [];
    let pdfFile = null;
    let pdfCoverFile = null;
    const pendingId = `${auth.currentUser.uid}_${itemId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const sourceTracks = Array.isArray(item.audioTracks) && item.audioTracks.length
        ? item.audioTracks
        : (item.audio ? [{ id: 'main', name: item.title || 'آډیو', uri: item.audio }] : []);
      if (sourceTracks.some(track => track?.nameApprovalStatus === 'pending')) {
        throw new Error('د هر نوي آډیو فایل نوم لومړی په فورم کې تایید کړئ، بیا یې وسپارئ.');
      }
      for (const track of sourceTracks) {
        const uploadedTrack = await uploadLocalMediaFile({ ...track, name: track.approvedName || track.name }, 'audio', itemId, section, folder);
        audioTracks.push(uploadedTrack);
        if (track.coverUri) {
          const uploadedCover = await uploadLocalMediaFile({ uri: track.coverUri, name: `${track.approvedName || track.name || 'audio'}-cover.jpg`, mimeType: 'image/jpeg' }, 'cover', itemId, section, folder);
          coverFiles.push(uploadedCover);
          uploadedTrack.coverMediaId = uploadedCover.mediaId || '';
          uploadedTrack.coverStoragePath = uploadedCover.storagePath || '';
        }
      }
      for (const file of (item.attachments || [])) attachments.push(await uploadLocalMediaFile({ ...file, name: file.approvedName || file.name }, 'attachment', itemId, section, folder));
      const pdfUploadName = String(item.pdfName || 'lesson').trim();
      const pdfUploadFilename = /\.pdf$/i.test(pdfUploadName) ? pdfUploadName : `${pdfUploadName}.pdf`;
      pdfFile = item.pdf ? await uploadLocalMediaFile({ uri: item.pdf, name: pdfUploadFilename, originalName: pdfUploadFilename, mimeType: 'application/pdf', size: item.pdfSize || 0, mediaId: item.pdfMediaId, storagePath: item.pdfStoragePath, reviewStatus: item.pdfReviewStatus }, 'pdf', itemId, section, folder) : null;
      if (item.pdfCoverUri) {
        pdfCoverFile = await uploadLocalMediaFile({ uri: item.pdfCoverUri, name: `${item.pdfName || item.title || 'pdf'}-cover.jpg`, mimeType: 'image/jpeg' }, 'cover', itemId, section, folder);
        coverFiles.push(pdfCoverFile);
      }
      // د ګډ کتابتون ټاکل شوې سرچینې هم د همدې درس له فایلونو سره R2 ته پورته کېږي؛
      // یوازې ID نه لېږو، ځکه د نورو کاروونکو موبایلونو کې محلي URI نه وي.
      for (const resourceId of (item.sharedResourceIds || [])) {
        const resource = sharedResources.find(row => String(row.id) === String(resourceId));
        if (!resource) throw new Error(`د ګډ کتابتون سرچینه ونه موندل شوه: ${resourceId}`);
        const setting = item.sharedResourceSettings?.[resourceId] || {};
        const displayTitle = String(setting.displayTitle || resource.title || resource.originalName || 'علمي فایل').trim();
        const mediaType = resource.kind === 'audio' ? 'audio' : (resource.kind === 'pdf' ? 'pdf' : 'attachment');
        const uploaded = await uploadLocalMediaFile({
          ...resource,
          name: displayTitle || resource.name || resource.originalName,
          originalName: resource.originalName || resource.name,
          mimeType: resource.mimeType || (resource.kind === 'audio' ? 'audio/mpeg' : (resource.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream'))
        }, mediaType, itemId, section, folder);
        linkedSharedResources.push({
          id: resource.id,
          title: displayTitle,
          kind: resource.kind,
          section: item.section || section,
          folder: item.folder || folder,
          subfolder: resource.subfolder || '',
          uri: uploaded.uri,
          mediaId: uploaded.mediaId || '',
          storagePath: uploaded.storagePath || '',
          reviewStatus: uploaded.reviewStatus || '',
          audioStartSeconds: setting.audioStartSeconds ?? null,
          audioEndSeconds: setting.audioEndSeconds ?? null,
          pdfPage: setting.pdfPage ?? null,
          pdfEndPage: setting.pdfEndPage ?? null,
          size: uploaded.size || resource.size || 0,
          mimeType: uploaded.mimeType || resource.mimeType || ''
        });
      }
      // یوازې نوي Pending فایلونه د بیاکتنې له پرېکړې سره تړل کېږي؛ مخکې تایید شوي فایلونه نه حذفېږي.
      const allFiles = [...audioTracks, ...attachments, ...(pdfFile ? [pdfFile] : []), ...coverFiles,
        ...linkedSharedResources.filter(file => file.mediaId)];
      const mediaIds = [...new Set(allFiles.filter(file => file?.mediaId && file?.storagePath && file?.reviewStatus === 'pending').map(file => file.mediaId))];
      if (mediaIds.length > 50) throw new Error('په یوه درس کې تر ۵۰ ډېر فایلونه مه پورته کوئ؛ درسونه په څو برخو ووېشئ.');
      if (cloudflareRole === 'uploader' && mediaIds.length === 0) {
        throw new Error('د اپلوډر لپاره لږ تر لږه یو نوی MP3 یا PDF فایل اړین دی.');
      }
      const pendingUri = file => file?.reviewStatus === 'pending' && file?.storagePath ? file.storagePath : file?.uri;
      const cloudItem = {
        ...item,
        audioTracks: audioTracks.map(file => ({ ...file, uri: pendingUri(file) })),
        audio: audioTracks[0] ? pendingUri(audioTracks[0]) : (item.audio || ''),
        attachments: attachments.map(file => ({ ...file, uri: pendingUri(file) })),
        pdf: pdfFile ? (pdfFile.reviewStatus === 'pending' && pdfFile.storagePath ? pdfFile.storagePath : pdfFile.uri) : (item.pdf || ''),
        pdfMediaId: pdfFile?.mediaId || item.pdfMediaId || '',
        pdfCoverUri: pdfCoverFile?.storagePath || item.pdfCoverUri || '',
        pdfCoverMediaId: pdfCoverFile?.mediaId || item.pdfCoverMediaId || '',
        mediaIds,
        linkedSharedResources: linkedSharedResources.map(file => ({
          ...file,
          uri: file.reviewStatus === 'pending' && file.storagePath ? file.storagePath : file.uri
        })),
        cloudReviewStatus: 'pending'
      };
      const pendingWrite = await setDocOnline(doc(db, 'pendingLessons', pendingId), {
        item: cloudItem, ownerUid: auth.currentUser.uid, section, folder, scopeKey: `${section}::${folder}`,
        status: 'pending', mediaIds, updatedAt: serverTimestamp()
      });
      if (pendingWrite?.queuedOffline || pendingWrite?.queued || pendingWrite?.success !== true) {
        throw new Error('د درس د کتنې غوښتنه په Cloudflare D1 کې ثبت نه شوه؛ درس یوازې محلي مه ګڼئ. انټرنېټ او د سرور ځواب وګورئ.');
      }
      if (isReviewer) await loadPendingLessons();
      setCloudflareStatus(`«${item.title || 'نوی درس'}» د تایید په تمه آنلاین ثبت شو.`);
      // په همدې موبایل کې اصلي محلي فایلونه ساتل کېږي؛ عام URL د تایید وروسته راځي.
      return { ...item, audioTracks, attachments, linkedSharedResources, mediaIds, pdfCoverMediaId: pdfCoverFile?.mediaId || item.pdfCoverMediaId || '', pdfCoverStoragePath: pdfCoverFile?.storagePath || item.pdfCoverStoragePath || '', cloudReviewStatus: 'pending', _pendingLessonId: pendingId };
    } catch (error) {
      // که د یوه فایل یا د pending metadata ثبت ناکام شي، د همدې درس نیمګړي اپلوډونه پاکېږي.
      const uploaded = [...audioTracks, ...attachments, ...(pdfFile ? [pdfFile] : []), ...coverFiles,
        ...linkedSharedResources].filter(file => file?.mediaId && file?.storagePath && file?.reviewStatus === 'pending');
      for (const file of uploaded) {
        try {
          const token = await auth.currentUser.getIdToken();
          await fetch(`${MEDIA_WORKER_URL}/media/${encodeURIComponent(file.mediaId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
        } catch (cleanupError) {}
        try { await deleteDoc(doc(db, 'mediaAssets', file.mediaId)); } catch (cleanupError) {}
      }
      try { await deleteDoc(doc(db, 'pendingLessons', pendingId)); } catch (cleanupError) {}
      throw error;
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function syncPublishedLessonsForScope(section, folder, force = false) {
    if (!section || !folder) return;
    const normalizedSection = canonicalSection(section);
    const normalizedFolder = getFolderNameValue(folder);
    const scopeKey = `${normalizedSection}::${normalizedFolder}`;
    try {
      const rawSync = await getLocalStorageRaw('published_scope_sync_v1');
      const syncMap = rawSync ? JSON.parse(rawSync) : {};
      const lastSync = Number(syncMap[scopeKey] || 0);
      // د هر فولډر معلومات محلي cache کېږي؛ بې ضرورته د ټول کتابتون لوستل نه کېږي.
      if (!force && Date.now() - lastSync < 30 * 1000) return;
      const snapshot = await getDocs(query(collection(db, 'publishedLessons'), where('scopeKey', '==', scopeKey), where('status', '==', 'approved')));
      const incoming = snapshot.docs.map(row => row.data()?.item).filter(item => item && item.id).sort((a, b) => (Number(a.sortOrder ?? Number.MAX_SAFE_INTEGER) - Number(b.sortOrder ?? Number.MAX_SAFE_INTEGER))).map(item => ({ ...item, cloudReviewStatus: 'approved' }));
      {
        const incomingIds = new Set(incoming.map(item => String(item.id)));
        const removed = [...globalItems].filter(row => row?.cloudReviewStatus === 'approved' && canonicalSection(row.section) === normalizedSection && getFolderNameValue(row.folder) === normalizedFolder && getFolderNameValue(row.folderParent) === getFolderNameValue(selectedFolderParent) && !incomingIds.has(String(row.id)));
        const latest = [...globalItems].filter(row => !removed.includes(row));
        const indexById = new Map();
        latest.forEach((row, index) => {
          if (row?.id !== undefined && row?.id !== null) indexById.set(String(row.id), index);
        });
        const additions = [];
        for (const item of incoming) {
          const key = String(item.id);
          const index = indexById.get(key);
          if (index !== undefined) {
            if (index < latest.length) latest[index] = { ...latest[index], ...item };
            else {
              const additionIndex = index - latest.length;
              additions[additionIndex] = { ...additions[additionIndex], ...item };
            }
          } else {
            indexById.set(key, latest.length + additions.length);
            additions.push(item);
          }
        }
        const merged = [...additions.reverse(), ...latest];
        setGlobalItems(merged);
        await saveData(STORAGE.global, merged);
        if (removed.length) await removeOfflineFilesForRemovedLessons(removed, merged);
      }
      syncMap[scopeKey] = Date.now();
      await setLocalStorageRaw('published_scope_sync_v1', JSON.stringify(syncMap));
    } catch (error) {
      // عام کارن چې انټرنېټ نه لري، خپل افلاین کتابتون عادي کاروي.
      console.warn('Published folder sync skipped:', error?.message || error);
    }
  }

  // عام کاروونکي ته د آنلاین عامو موادو لپاره حساب ته اړتیا نشته:
  // publishedLessons د Cloudflare Worker له مخې عامه لوستلو ته اجازه لري.
  // د اپلیکیشن له پیل سره ټول خپاره شوي درسونه اخلو، څو په نوي موبایل کې
  // تش محلي کتابتون د آنلاین کتابتون د نه شتون سبب نه شي.
  async function syncAllPublishedLessons(force = false) {
    try {
      const lastSync = Number(await getLocalStorageRaw('published_all_sync_v1') || 0);
      const localRaw = await getGlobalStorageRaw();
      // خراب محلي JSON باید د ټول Cloudflare کتابتون د تازه کولو مخه ونه نیسي.
      // اصلي raw ارزښت نه حذفوو؛ یوازې د همغږۍ لپاره تش لېست کاروو.
      let localItems = [];
      if (localRaw) {
        try {
          const parsedLocalItems = JSON.parse(localRaw);
          localItems = Array.isArray(parsedLocalItems) ? parsedLocalItems : [];
        } catch (localParseError) {
          console.warn('Local lesson cache is invalid; attempting full Cloudflare restore:', localParseError?.message || localParseError);
        }
      }
      const hasLocalLibrary = localItems.length > 0;
      // محلي کتابتون یوازې cache دی، مرکزي سرچینه نه ده. د زړو ۱۲ ساعته واټن له امله
      // د وړیا Cloudflare پلان او ډېرو کارکوونکو لپاره بشپړ کتابتون یوازې هر ۱ ساعت لوستل کېږي.
      // د یوې برخې/فولډر د پرانیستلو پر مهال جلا محدود scope sync ترسره کېږي.
      if (!force && hasLocalLibrary && Date.now() - lastSync < 60 * 60 * 1000) return;
      // د ټولو تایید شویو درسونو پاڼه په پاڼه لوستل؛ یوازې لومړني ۵۰۰ درسونه مه محدودوه.
      const incoming = [];
      let cursor = null;
      while (true) {
        const constraints = [
          collection(db, 'publishedLessons'),
          where('status', '==', 'approved'),
          orderBy(documentId()),
          limit(500)
        ];
        if (cursor) constraints.push(startAfter(cursor));
        const snapshot = await getDocs(query(...constraints));
        incoming.push(...snapshot.docs
          .map(row => row.data()?.item)
          .filter(item => item && item.id !== undefined && item.id !== null).map(item => ({ ...item, cloudReviewStatus: 'approved' })));
        if (snapshot.docs.length < 500) break;
        cursor = snapshot.docs[snapshot.docs.length - 1];
      }
      incoming.sort((a, b) => {
        const ao = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : Number.MAX_SAFE_INTEGER;
        const bo = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : Number.MAX_SAFE_INTEGER;
        return ao - bo;
      });
      {
        const incomingIds = new Set(incoming.map(item => String(item.id)));
        const removed = (Array.isArray(localItems) ? [...localItems] : []).filter(row => row?.cloudReviewStatus === 'approved' && !incomingIds.has(String(row.id)));
        const latest = (Array.isArray(localItems) ? [...localItems] : []).filter(row => !removed.includes(row));
        const indexById = new Map();
        latest.forEach((row, index) => {
          if (row?.id !== undefined && row?.id !== null) indexById.set(String(row.id), index);
        });
        const additions = [];
        for (const item of incoming) {
          const key = String(item.id);
          const index = indexById.get(key);
          if (index !== undefined) {
            if (index < latest.length) latest[index] = { ...latest[index], ...item };
            else {
              const additionIndex = index - latest.length;
              additions[additionIndex] = { ...additions[additionIndex], ...item };
            }
          } else {
            indexById.set(key, latest.length + additions.length);
            additions.push(item);
          }
        }
        const merged = [...additions.reverse(), ...latest];
        setGlobalItems(merged);
        await setGlobalStorageRaw(JSON.stringify(merged));
        if (removed.length) await removeOfflineFilesForRemovedLessons(removed, merged);
      }
      await setLocalStorageRaw('published_all_sync_v1', String(Date.now()));
      console.log(`Public library sync completed: ${incoming.length} approved lessons`);
    } catch (error) {
      // د عام کاروونکي لپاره Auth نه غوښتل کېږي؛ که لوستل ناکام شول،
      // خطا په log کې ساتو او پخوانی محلي کتابتون نه حذفوو.
      console.warn('Public library sync failed:', error?.code || error?.message || error);
    }
  }

  useEffect(() => {
    if (!loading) syncAllPublishedLessons();
  }, [loading]);

  useEffect(() => {
    if (!loading && screen === 'allLessons') syncAllPublishedLessons(false);
  }, [loading, screen]);

  // په بل موبایل کې د هماغه Gmail له ننوتلو وروسته او د اپ د بېرته فعالېدو پر مهال
  // مرکزي Cloudflare کتابتون د یو ساعت د حد په رعایت بیا ولوله؛ محلي AsyncStorage د موبایلونو ترمنځ نه شریکېږي.
  useEffect(() => {
    if (loading) return undefined;
    const refresh = () => {
      if (AppState.currentState === 'active') syncAllPublishedLessons(false).catch(error => {
        console.warn('Foreground public library sync failed:', error?.message || error);
      });
    };
    const timer = setInterval(refresh, 60 * 60 * 1000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => { clearInterval(timer); subscription?.remove?.(); };
  }, [loading]);

  useEffect(() => {
    if (!loading && ['sectionFolder', 'scholarSection', 'generalMaterials', 'quran', 'quranAcademicSurahs', 'quranAcademicAyahs', 'quranAcademicAyahDetails', 'arabicBookDetails'].includes(screen)) {
      syncPublishedLessonsForScope(selectedSection, selectedFolder);
    }
  }, [loading, screen, selectedSection, selectedFolder, selectedFolderParent]);

  useEffect(() => {
    if (loading || screen !== 'sittaKitabLessons' || !selectedSittaBook?.id || !selectedSittaKitab) return undefined;
    const sync = () => {
      if (AppState.currentState !== 'active') return;
      syncPublishedSittaKitabMedia(selectedSittaBook.id, selectedSittaKitab).catch(error => {
        console.warn('Published hadith Kitab sync failed:', error?.message || error);
      });
    };
    sync();
    const timer = setInterval(sync, 60 * 60 * 1000);
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') sync();
    });
    return () => {
      clearInterval(timer);
      appStateSubscription?.remove?.();
    };
  }, [loading, screen, selectedSittaBook?.id, selectedSittaKitab, sittaData]);

  // فعال علمي فولډر په هر ۱ ساعت کې د سرور له تازه خپرو شوو درسونو سره همغږی کېږي.
  // دا د عادي کاروونکو لپاره د اډمین د اصلاح، انتقال او حذف بدلونونه ژر ښکاره کوي.
  useEffect(() => {
    if (loading || !selectedSection || !selectedFolder || !['sectionFolder', 'scholarSection', 'generalMaterials', 'quran', 'quranAcademicSurahs', 'quranAcademicAyahs', 'quranAcademicAyahDetails', 'arabicBookDetails'].includes(screen)) return undefined;
    const section = canonicalSection(selectedSection);
    const folder = getFolderNameValue(selectedFolder);
    const scopeKey = `${section}::${folder}`;
    const subscription = onSnapshot(
      query(collection(db, 'publishedLessons'), where('scopeKey', '==', scopeKey), where('status', '==', 'approved'), limit(500)),
      snapshot => {
        const incoming = snapshot.docs.map(row => row.data()?.item).filter(item => item && item.id !== undefined && item.id !== null).map(item => ({ ...item, cloudReviewStatus: 'approved' }));
        const incomingById = new Map(incoming.map(item => [String(item.id), item]));
        const incomingIds = new Set(incomingById.keys());
        setGlobalItems(current => {
          const inScope = row => canonicalSection(row?.section) === section && getFolderNameValue(row?.folder) === folder;
          const removed = current.filter(row => inScope(row) && row?.cloudReviewStatus === 'approved' && !incomingIds.has(String(row.id)));
          const base = current.filter(row => !removed.includes(row));
          const present = new Set();
          const merged = base.map(row => {
            const key = String(row?.id ?? '');
            if (!incomingById.has(key)) return row;
            present.add(key);
            return { ...row, ...incomingById.get(key) };
          });
          for (const item of incoming) if (!present.has(String(item.id))) merged.unshift(item);
          setGlobalStorageRaw(JSON.stringify(merged)).catch(() => {});
          if (removed.length) removeOfflineFilesForRemovedLessons(removed, merged).catch(() => {});
          return merged;
        });
      },
      error => console.warn('Live published lesson refresh failed:', error?.message || error)
    );
    return () => subscription?.();
  }, [loading, screen, selectedSection, selectedFolder]);

  async function bootstrapMySuperAdminAccess() {
    if (!auth.currentUser) { Alert.alert('اجازه نشته', 'لومړی خپل حساب ته ننوځئ.'); return; }
    try {
      setCloudflareBusy(true);
      const token = await auth.currentUser.getIdToken(true);
      const response = await fetch(`${MEDIA_WORKER_URL}/bootstrap/superadmin`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true) {
        const detail = [result.error, result.detail].filter(Boolean).join(' — ');
        throw new Error(detail || `د Super Admin تنظیم ناکام شو (${response.status})`);
      }
      setCloudflareStatus('د ستر اډمین واک په بریالیتوب ثبت شو؛ د حساب معلومات تازه کېږي.');
      Alert.alert('بریالی شو', result.alreadyConfigured
        ? 'دا حساب له مخکې ستر اډمین دی.'
        : 'ستا حساب د ستر اډمین په توګه فعال شو. څو شېبې انتظار وکړه چې اجازه تازه شي.');
    } catch (error) {
      console.error('Super Admin bootstrap error:', error);
      Alert.alert('د ستر اډمین ستونزه', error?.message || 'د ستر اډمین واک ثبت نه شو.');
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function cloudflareCreateAccount() {
    const email = cloudflareEmail.trim().toLowerCase();
    if (!email || !cloudflarePassword) {
      Alert.alert('اړین معلومات', 'خپل ایمیل او نوی پاسورډ ولیکئ.');
      return;
    }
    if (cloudflarePassword.length < 8) {
      Alert.alert('کمزوری پاسورډ', 'پاسورډ باید لږ تر لږه ۸ توري ولري.');
      return;
    }
    try {
      setCloudflareBusy(true);
      const result = await createUserWithEmailAndPassword(auth, email, cloudflarePassword);
      if (result?.pendingVerification) {
        setCloudflarePendingEmail(email);
        await setLocalStorageRaw('mirath_pending_verification_email_v1', email);
        setCloudflareOtp('');
        setCloudflarePassword('');
        setCloudflareStatus(`د تایید شپږ عددي کوډ ${email} ته ولېږل شو. د کوډ وخت ۱۰ دقیقې دی.`);
        Alert.alert('کوډ ولېږل شو', 'خپل Gmail خلاص کړه، شپږ عددي کوډ واخله او دلته یې ولیکه.');
      } else {
        throw new Error('د تایید غوښتنه په سمه توګه ثبت نه شوه.');
      }
    } catch (error) {
      console.error('Cloudflare account creation error:', error);
      if (/نوی کوډ|۳۰ ثانیو|له یوې دقیقې/.test(String(error?.message || ''))) {
        setCloudflarePendingEmail(email);
        await setLocalStorageRaw('mirath_pending_verification_email_v1', email).catch(() => {});
        setCloudflareStatus('د تایید غوښتنه مخکې ثبت شوې؛ که کوډ دې ترلاسه کړی وي، شپږ عددي کوډ ولیکه یا د بیا لېږلو تڼۍ وکاروه.');
      }
      Alert.alert('د حساب جوړولو ستونزه', error?.message || 'حساب جوړ نه شو. د ایمیل خدمت او Cloudflare تنظیمات وګورئ.');
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function verifyCloudflareEmailCode() {
    const email = cloudflarePendingEmail || cloudflareEmail.trim().toLowerCase();
    if (!email || !/^\d{6}$/.test(cloudflareOtp.trim())) {
      Alert.alert('ناسم کوډ', 'د Gmail شپږ عددي کوډ ولیکئ.');
      return;
    }
    try {
      setCloudflareBusy(true);
      await confirmEmailVerification(email, cloudflareOtp.trim());
      setCloudflareOtp('');
      setCloudflarePendingEmail('');
      await AsyncStorage.removeItem('mirath_pending_verification_email_v1').catch(() => {});
      setCloudflareStatus('Gmail تایید شو او حساب فعال شو. اوس د ستر اډمین فعالولو تڼۍ وکاروئ.');
      Alert.alert('حساب تایید شو', 'ستاسو Gmail تایید او حساب فعال شو.');
    } catch (error) {
      Alert.alert('د تایید ستونزه', error?.message || 'کوډ تایید نه شو.');
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function resendCloudflareEmailCode() {
    const email = cloudflarePendingEmail || cloudflareEmail.trim().toLowerCase();
    if (!email) return;
    try {
      setCloudflareBusy(true);
      await resendEmailVerificationCode(email);
      setCloudflareStatus(`نوی شپږ عددي کوډ ${email} ته ولېږل شو.`);
      Alert.alert('کوډ ولېږل شو', 'نوی کوډ خپل Gmail کې وګوره.');
    } catch (error) {
      Alert.alert('د کوډ لېږلو ستونزه', error?.message || 'نوی کوډ ونه لېږل شو.');
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function cloudflareAdminLogin() {
    if (!cloudflareEmail.trim() || !cloudflarePassword) {
      Alert.alert('اړین معلومات', 'د مدیر/اپلوډر Gmail یا موقتي کارن نوم او پاسورډ ولیکئ.');
      return;
    }
    try {
      setCloudflareBusy(true);
      await signInWithEmailAndPassword(auth, cloudflareEmail.trim(), cloudflarePassword);
      setCloudflarePassword('');
      setCloudflareLoginExpanded(false);
      Alert.alert('بریالی', 'حساب ته ننوتل بریالي شول؛ د مدیریت اسانتیاوې به د ټاکل شوې اجازې له مخې ښکاره شي.');
    } catch (error) {
      console.error('Cloudflare login error:', error);
      Alert.alert('د ننوتلو ستونزه', error?.message || 'ایمیل یا پاسورډ سم نه دی.');
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function cloudflareAdminLogout() {
    try {
      await signOut(auth);
      setCloudflareStatus('له Cloudflare څخه وتل وشول.');
    } catch (error) {
      Alert.alert('ستونزه', 'له Cloudflare څخه وتل بریالي نه شول.');
    }
  }

  // یوازې د ګډ علمي کتابتون معلومات همغږي کېږي؛ شخصي نوټونه، خوښې او د زده کړې پرمختګ نه پورته کېږي.
  const CLOUDFLARE_LIBRARY_KEYS = [
    STORAGE.books, STORAGE.global, STORAGE.adhkar, STORAGE.sitta,
    STORAGE.scholarNames, STORAGE.folderAdmin, STORAGE.sharedResources,
    STORAGE.customSittaBooks, STORAGE.scholarTaxonomy
  ];


  async function retryPendingCloudSync() {
    try {
      setCloudflareBusy(true);
      await retryOfflineSync();
      const status = await getOfflineSyncStatus();
      const pending = Number(status?.pending || 0);
      Alert.alert(
        pending ? 'ځینې بدلونونه لا پاتې دي' : 'همغږي بشپړه شوه',
        pending ? `${pending} آنلاین بدلونونه لا د شبکې یا سرور د ځواب په تمه دي. اپلیکیشن آنلاین وساتئ او بیا هڅه وکړئ.` : 'د انتظار په کتار کې پاتې بدلونونه له سرور سره همغږي شول.'
      );
    } catch (error) {
      Alert.alert('د همغږۍ ستونزه', error?.message || 'د آنلاین بدلونونو بیا لېږل ناکام شول.');
    } finally {
      setCloudflareBusy(false);
    }
  }

  async function uploadLibraryToCloudflare() {
    if (!auth.currentUser || !hasPermission('manageLibrary')) {
      Alert.alert('اجازه نشته', 'ستاسو حساب د عمومي کتابتون د مدیریت اجازه نه لري.');
      return;
    }
    Alert.alert(
      'آنلاین کتابتون ته لېږل',
      'د دې موبایل د ګډ کتابتون معلومات به Cloudflare ته پورته شي. شخصي نوټونه، خوښې او د زده کړې پرمختګ نه پورته کېږي. د آډیو او PDF اصلي فایلونه هم په دې پړاو کې نه پورته کېږي. دوام ورکړو؟',
      [
        { text: 'لغوه', style: 'cancel' },
        { text: 'هو، پورته یې کړه', onPress: async () => {
          try {
            setCloudflareBusy(true);
            setCloudflareStatus('د کتابتون معلومات چمتو کېږي...');
            const manifest = { schemaVersion: 1, projectId: 'mirath-islam-cloudflare', updatedAt: new Date().toISOString(), updatedBy: auth.currentUser.uid, keys: CLOUDFLARE_LIBRARY_KEYS, chunkCounts: {} };
            for (const key of CLOUDFLARE_LIBRARY_KEYS) {
              const raw = await getLocalStorageRaw(key);
              let value = raw == null ? 'null' : raw;
              if (key === STORAGE.global && raw != null) {
                const rows = JSON.parse(raw);
                value = JSON.stringify(Array.isArray(rows) ? rows.filter(row => row?.cloudReviewStatus !== 'pending') : rows);
              }
              const chunks = value.match(/[\s\S]{1,100000}/g) || [''];
              manifest.chunkCounts[key] = chunks.length;
              for (let index = 0; index < chunks.length; index++) {
                const chunkId = `${encodeURIComponent(key)}_${index}`;
                await setDoc(doc(db, 'library_sync_v1', 'payloads', 'chunks', chunkId), { key, index, data: chunks[index], updatedAt: manifest.updatedAt });
              }
            }
            await setDoc(doc(db, 'library_sync_v1', 'manifest'), manifest);
            setCloudflareStatus(`کتابتون آنلاین خوندي شو: ${new Date().toLocaleString()}`);
            Alert.alert('بریالی', 'د کتابتون معلومات Cloudflare ته پورته شول. آډیو او PDF اصلي فایلونه په دې پړاو کې نه دي پورته شوي.');
          } catch (error) {
            console.error('Cloudflare upload error:', error);
            Alert.alert('اپلوډ ناکام شو', 'Cloudflare Worker ته د معلوماتو لېږلو ستونزه رامنځته شوه. انټرنېټ او D1 تنظیمات وګورئ.');
          } finally {
            setCloudflareBusy(false);
          }
        }}
      ]
    );
  }

  async function restoreLibraryFromCloudflare() {
    if (!auth.currentUser || !hasPermission('manageLibrary')) {
      Alert.alert('اجازه نشته', 'ستاسو حساب د عمومي کتابتون د بیا راوستلو اجازه نه لري.');
      return;
    }
    Alert.alert(
      'له آنلاین کتابتون څخه بیا راوستل',
      'دا کار به د دې موبایل اوسني ګډ کتابتون معلومات د Cloudflare له نسخې سره بدل کړي. مخکې له دوام څخه د ZIP بیک‌اپ لرل اړین دي. شخصي نوټونه او خوښې به نه بدلېږي.',
      [
        { text: 'لغوه', style: 'cancel' },
        { text: 'هو، بیا یې راوړه', style: 'destructive', onPress: async () => {
          try {
            setCloudflareBusy(true);
            const manifestSnap = await getDoc(doc(db, 'library_sync_v1', 'manifest'));
            if (!manifestSnap.exists()) throw new Error('No cloud library manifest');
            const manifest = manifestSnap.data();
            if (manifest.projectId !== 'mirath-islam-cloudflare') throw new Error('Cloud project mismatch');
            const pairs = [];
            for (const key of (manifest.keys || [])) {
              if (!CLOUDFLARE_LIBRARY_KEYS.includes(key)) continue;
              const count = Number(manifest.chunkCounts?.[key] || 0);
              if (!count || count > 10000) throw new Error('Invalid chunk count');
              let raw = '';
              for (let index = 0; index < count; index++) {
                const chunkId = `${encodeURIComponent(key)}_${index}`;
                const chunkSnap = await getDoc(doc(db, 'library_sync_v1', 'payloads', 'chunks', chunkId));
                if (!chunkSnap.exists() || chunkSnap.data().key !== key || chunkSnap.data().index !== index) throw new Error(`Missing data chunk for ${key}`);
                raw += chunkSnap.data().data || '';
              }
              if (raw !== 'null') JSON.parse(raw);
              pairs.push([key, raw === 'null' ? null : raw]);
            }
            const validPairs = pairs.filter(([, value]) => value !== null);
            if (!validPairs.length) throw new Error('No library data to restore');
            for (const [key, value] of validPairs) {
              await setLocalStorageRaw(key, value);
            }
            await loadAllData();
            setCloudflareStatus(`آنلاین کتابتون بېرته راوستل شو: ${manifest.updatedAt || ''}`);
            Alert.alert('بشپړ شو', 'د آنلاین کتابتون معلومات دې موبایل ته راوستل شول. که د آډیو یا PDF فایلونه په دې موبایل کې نه وي، د هغوی فایلونه به لا جلا انتقال ته اړتیا ولري.');
          } catch (error) {
            console.error('Cloudflare restore error:', error);
            Alert.alert('بیا راوستل ناکام شول', 'آنلاین معلومات بشپړ نه شول راوستل کېدای. د موبایل اوسني معلومات مو نه دي پاک شوي.');
          } finally {
            setCloudflareBusy(false);
          }
        }}
      ]
    );
  }

  async function loadAllData() {
    try {
      setLoading(true);
      const storageEntries = [
        ['settings', STORAGE.settings, {}],
        ['books', STORAGE.books, {}],
        ['notes', STORAGE.notes, []],
        ['global', STORAGE.global, []],
        ['reminders', STORAGE.reminders, []],
        ['adhkar', STORAGE.adhkar, []],
        ['favorites', STORAGE.favorites, []],
        ['audioMarks', STORAGE.audioMarks, []],
        ['audioPlaylist', STORAGE.audioPlaylist, []],
        ['audioHistory', STORAGE.audioHistory, []],
        ['pdfMarks', STORAGE.pdfMarks, []],
        ['learningProgress', STORAGE.learningProgress, []],
        ['sitta', STORAGE.sitta, {}],
        ['adhkarReminders', STORAGE.adhkarReminders, []],
        ['scholarNames', STORAGE.scholarNames, []],
        ['folderAdmin', STORAGE.folderAdmin, {}],
        ['sharedResources', STORAGE.sharedResources, []],
        ['customSittaBooks', STORAGE.customSittaBooks, []],
        ['scholarTaxonomy', STORAGE.scholarTaxonomy, {}]
      ];
      const globalRawResult = await getGlobalStorageRaw().then(value => ({ value, error: null })).catch(error => ({ value: null, error }));
      const nonGlobalEntries = storageEntries.filter(entry => entry[0] !== 'global');
      const nonGlobalRawValues = await Promise.all(nonGlobalEntries.map(async entry => [entry[1], await getLocalStorageRaw(entry[1])]));
      const rawByKey = new Map(nonGlobalRawValues);
      rawByKey.set(STORAGE.global, globalRawResult.value);
      const values = {};
      const damaged = [];

      // هره ذخیره شوې برخه جلا لوستل کېږي؛ د یوې خرابې JSON کلیمې له امله
      // نور درسونه، فولډرونه او کتابتونونه نور د لوستلو له بهیره نه پاتې کېږي.
      for (let index = 0; index < storageEntries.length; index += 1) {
        const [name, key, fallback] = storageEntries[index];
        const raw = rawByKey.get(key);
        if (name === 'global' && globalRawResult.error) {
          values[name] = fallback;
          damaged.push({ name, key, message: globalRawResult.error?.message || String(globalRawResult.error) });
          console.error('Global library storage read failed:', globalRawResult.error);
          continue;
        }
        if (raw == null || raw === '') {
          values[name] = fallback;
          continue;
        }
        try {
          const parsed = JSON.parse(raw);
          const expectedArray = Array.isArray(fallback);
          const expectedObject = !expectedArray && fallback && typeof fallback === 'object';
          if ((expectedArray && !Array.isArray(parsed)) ||
              (expectedObject && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)))) {
            throw new Error('د معلوماتو جوړښت ناسم دی');
          }
          values[name] = parsed;
        } catch (parseError) {
          values[name] = fallback;
          damaged.push({ name, key, message: parseError?.message || String(parseError) });
          console.error(`Local storage JSON read failed (${name}/${key}):`, parseError);
        }
      }

      if (values.settings) setSettings(old => ({ ...old, ...values.settings }));
      setBooks(values.books || {});
      setNotes(values.notes || []);
      setGlobalItems(values.global || []);
      setReminders(values.reminders || []);
      setAdhkar(values.adhkar || []);
      setFavorites(values.favorites || []);
      setAudioMarks(values.audioMarks || []);
      setAudioPlaylist(values.audioPlaylist || []);
      setAudioHistory(values.audioHistory || []);
      setPdfMarks(values.pdfMarks || []);
      setLearningProgress(values.learningProgress || []);
      setSittaData(values.sitta || {});
      setAdhkarReminders(values.adhkarReminders || []);
      setScholarNames(values.scholarNames || []);
      setFolderAdmin(old => ({ ...old, ...(values.folderAdmin || {}) }));
      setSharedResources(values.sharedResources || []);
      setCustomSittaBooks(values.customSittaBooks || []);
      setScholarTaxonomy(values.scholarTaxonomy || {});

      if (damaged.length) {
        const damagedNames = damaged.map(item => item.name).join('، ');
        Alert.alert(
          'د ځینو معلوماتو د لوستلو ستونزه',
          `داخلي ذخیره کې د ${damagedNames} معلومات سم JSON نه وو. نورې برخې او درسونه ولوستل شول؛ خراب اصلي معلومات مو نه دي حذف کړي. د بشپړ تشخیص لپاره د اپلیکیشن لاګ وګورئ.`
        );
      }
    } catch (error) {
      console.error('loadAllData storage read failed:', error);
      Alert.alert('د معلوماتو لوستل ناکام شول', error?.message || 'د موبایل له ذخیرې څخه معلومات ونه لوستل شول.');
    } finally {
      setLoading(false);
    }
  }

  // ==================================================
  // 12 - د معلوماتو خوندي کول
  // ==================================================

  async function saveData(key, value) {
    try {
      setSaving(true);

      const serialized = JSON.stringify(value);
      await setLocalStorageRaw(key, serialized);

      return true;

    } catch (error) {
      const detail = String(error?.message || error || 'ناپېژندل شوې ستونزه').slice(0, 280);
      console.error(`Local storage save failed for ${key}:`, error);
      const sqliteFull = /SQLITE_FULL|database or disk is full|code\s*13/i.test(detail);
      const advice = sqliteFull
        ? '\n\nد SQLite د ډیټابېس د لیکلو خطا وه. نوې نسخه به د اپلیکیشن د فایلونو په ذخیره کې معلومات ثبت کړي، څو د AsyncStorage ډیټابېس محدودیت تکرار نه شي. د اپ Clear Data مه کوئ.'
        : '';
      Alert.alert('معلومات خوندي نه شول', `د موبایل په حافظه کې د معلوماتو ثبت ناکام شو.\n\nد معلوماتو برخه: ${key}\nتخنیکي علت: ${detail}${advice}`);
      return false;

    } finally {
      setSaving(false);
    }
  }

  async function chooseCustomFont() {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: ['font/ttf', 'font/otf', 'application/x-font-ttf', 'application/x-font-opentype', 'application/octet-stream'], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const asset = picked.assets[0];
      const extension = String(asset.name || '').toLowerCase().endsWith('.otf') ? 'otf' : 'ttf';
      const directory = `${FileSystem.documentDirectory}custom-fonts/`;
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true }).catch(() => {});
      const destination = `${directory}mirath-custom-${Date.now()}.${extension}`;
      await FileSystem.copyAsync({ from: asset.uri, to: destination });
      const customFamily = `MirathCustomFont_${Date.now()}`;
      await Font.loadAsync({ [customFamily]: { uri: destination } });
      await updateSettings({ fontFamily: customFamily, customFontFamily: customFamily, customFontUri: destination, customFontName: asset.name || 'Custom font' });
      Alert.alert(t('فونټ فعال شو'), t('دا فونټ په همدې موبایل کې د اپلیکیشن پر متنونو تطبیق شو. په نورو موبایلونو کې باید همدا فونټ جلا وارد شي.'));
    } catch (error) { Alert.alert(t('فونټ فعال نه شو'), error?.message || t('د TTF/OTF فونټ فایل لوستل ناکام شول.')); }
  }

  async function updateSettings(newSettings) {
    const updated = {
      ...settings,
      ...newSettings
    };

    setSettings(updated);
    await saveData(STORAGE.settings, updated);
    if (cloudflareUser && hasPermission('editSettings') && ['headingColor', 'textColor', 'fontFamily'].some(key => Object.prototype.hasOwnProperty.call(newSettings, key))) {
      try {
        const visualSettings = { headingColor: updated.headingColor, textColor: updated.textColor };
        // د موبایل له حافظې څخه وارد شوی فونټ یوازې په همدې وسیله موجود وي؛ سرور ته یې نوم مه لېږئ.
        if (!String(updated.fontFamily || '').startsWith('MirathCustomFont_')) visualSettings.fontFamily = updated.fontFamily;
        await setDoc(doc(db, 'appConfig', 'public'), { visualSettings, updatedBy: cloudflareUser.uid, updatedAt: serverTimestamp() }, { merge: true });
      } catch (error) { console.warn('Global visual settings sync failed:', error?.message || error); }
    }
  }


  // د محلي فولډرونو یو ځل خوندي انتقال Cloudflare ته؛ د سرور ترتیب ساتي او ورکې محلي ونې ورزیاتوي.
  function mergeFolderRowsForCloud(remoteRows, localRows) {
    const result = [];
    const addRows = rows => {
      const normalized = (Array.isArray(rows) ? rows : []).map(raw =>
        raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { name: getFolderNameValue(raw) }
      ).map(row => ({ ...row, name: getFolderNameValue(row.name ?? row.folderName ?? row.title ?? row) })).filter(row => row.name);
      const incomingNames = normalized.map(row => row.name);
      const existingNames = result.map(row => row.name);
      const positionalRename = result.length === normalized.length && result.every((old, index) =>
        old.name === incomingNames[index] || (!existingNames.includes(incomingNames[index]) && !incomingNames.includes(old.name))
      );
      normalized.forEach((row, rowIndex) => {
        const rowId = row.id == null ? '' : String(row.id);
        let index = result.findIndex(item => (rowId && item.id != null && String(item.id) === rowId) || item.name === row.name);
        if (index < 0 && positionalRename) index = rowIndex;
        if (index < 0) {
          result.push({ ...row, children: mergeFolderRowsForCloud([], Array.isArray(row.children) ? row.children : []) });
        } else {
          const previous = result[index];
          // The incoming list is the newer edit; keep its title/metadata while retaining older child rows.
          result[index] = { ...previous, ...row, children: mergeFolderRowsForCloud(previous.children || [], row.children || []) };
        }
      });
    };
    addRows(remoteRows);
    addRows(localRows);
    return result;
  }

  function mergeFolderAdminForCloud(remoteValue, localValue) {
    const remote = remoteValue && typeof remoteValue === 'object' ? remoteValue : {};
    const local = localValue && typeof localValue === 'object' ? localValue : {};
    const remoteSections = remote.sectionFolders || {};
    const localSections = local.sectionFolders || {};
    const sectionFolders = { ...remoteSections };
    for (const section of new Set([...Object.keys(remoteSections), ...Object.keys(localSections)])) {
      sectionFolders[section] = mergeFolderRowsForCloud(remoteSections[section], localSections[section]);
    }
    const quranExtra = { ...(local.quranExtra || {}), ...(remote.quranExtra || {}) };
    for (const key of new Set([...Object.keys(local.quranExtra || {}), ...Object.keys(remote.quranExtra || {})])) {
      quranExtra[key] = [...new Set([...(remote.quranExtra?.[key] || []), ...(local.quranExtra?.[key] || [])].map(getFolderNameValue).filter(Boolean))];
    }
    return {
      ...local, ...remote, sectionFolders,
      allahNames: [...new Set([...(remote.allahNames || []), ...(local.allahNames || [])].map(getFolderNameValue).filter(Boolean))],
      deletedDefaultAllahNames: [...new Set([...(remote.deletedDefaultAllahNames || []), ...(local.deletedDefaultAllahNames || [])].map(getFolderNameValue).filter(Boolean))],
      deletedDefaultFolders: Object.fromEntries([...new Set([...Object.keys(remote.deletedDefaultFolders || {}), ...Object.keys(local.deletedDefaultFolders || {})])].map(section => {
        const r = remote.deletedDefaultFolders?.[section] || {}, l = local.deletedDefaultFolders?.[section] || {};
        const children = {};
        for (const parent of new Set([...Object.keys(r.children || {}), ...Object.keys(l.children || {})])) children[parent] = [...new Set([...(r.children?.[parent] || []), ...(l.children?.[parent] || [])].map(getFolderNameValue).filter(Boolean))];
        return [section, { roots: [...new Set([...(r.roots || []), ...(l.roots || [])].map(getFolderNameValue).filter(Boolean))], children }];
      })),
      quranExtra,
      deletedFolders: [...new Map([...(Array.isArray(local.deletedFolders) ? local.deletedFolders : []), ...(Array.isArray(remote.deletedFolders) ? remote.deletedFolders : [])].filter(x => x && x.id).map(x => [x.id, x])).values()],
      sectionOrder: { ...(local.sectionOrder || {}), ...(remote.sectionOrder || {}) },
      generalMaterialAssignments: { ...(local.generalMaterialAssignments || {}), ...(remote.generalMaterialAssignments || {}) }
    };
  }

  async function hasPendingFolderAdminWrite() {
    try {
      const status = await getOfflineSyncStatus();
      return (status?.items || []).some(item =>
        item.path === '/v1/docs/appConfig%2Fpublic' && item.method === 'PUT'
      );
    } catch (_) { return false; }
  }

  async function syncGlobalAppConfig() {
    try {
      const configSnap = await getDoc(doc(db, 'appConfig', 'public'));
      if (!configSnap.exists()) return;
      let config = configSnap.data() || {};

      // د پخوانۍ نسخې محلي فولډرونه یوازې یو ځل د ستر اډمین له خوا Cloudflare ته انتقالېږي.
      if (cloudflareRole === 'superadmin' && hasPermission('manageFolders')) {
        const migrationKey = 'folder_admin_cloud_migration_v2';
        const migrated = await getLocalStorageRaw(migrationKey);
        if (!migrated) {
          const localRaw = await getLocalStorageRaw(STORAGE.folderAdmin);
          const localFolderAdmin = localRaw ? JSON.parse(localRaw) : folderAdmin;
          const mergedFolderAdmin = mergeFolderAdminForCloud(config.folderAdmin || {}, localFolderAdmin || {});
          if (JSON.stringify(mergedFolderAdmin) !== JSON.stringify(config.folderAdmin || {})) {
            const writeResult = await setDoc(doc(db, 'appConfig', 'public'), {
              folderAdmin: mergedFolderAdmin,
              folderAdminPermission: 'manageFolders',
              updatedBy: cloudflareUser?.uid || auth.currentUser?.uid || '',
              updatedAt: serverTimestamp()
            }, { merge: true });
            if (writeResult?.queued === true) {
              console.warn('Local folder migration is waiting for approval.');
            } else {
              if (writeResult?.queuedOffline === true) folderAdminPendingSyncRef.current = mergedFolderAdmin;
              config = { ...config, folderAdmin: mergedFolderAdmin };
              setFolderAdmin(mergedFolderAdmin);
              await saveData(STORAGE.folderAdmin, mergedFolderAdmin);
              await setLocalStorageRaw(migrationKey, '1');
            }
          } else {
            await setLocalStorageRaw(migrationKey, '1');
          }
        }

        const scholarMigrationKey = 'scholar_names_cloud_migration_v1';
        if (!(await getLocalStorageRaw(scholarMigrationKey))) {
          try {
            const localNamesRaw = await getLocalStorageRaw(STORAGE.scholarNames);
            const localNames = localNamesRaw ? JSON.parse(localNamesRaw) : [];
            const localItemsRaw = await getGlobalStorageRaw();
            const localItemsForScholars = localItemsRaw ? JSON.parse(localItemsRaw) : [];
            const mergedScholarNames = [...new Set([
              ...(Array.isArray(config.scholarNames) ? config.scholarNames : []),
              ...(Array.isArray(localNames) ? localNames : []),
              ...(Array.isArray(localItemsForScholars) ? localItemsForScholars.map(row => row?.scholar) : [])
            ].map(value => String(value || '').trim()).filter(Boolean))];
            if (mergedScholarNames.length && JSON.stringify(mergedScholarNames) !== JSON.stringify(config.scholarNames || [])) {
              const scholarResult = await workerAdminCall('updateScholarFolders', { mode: 'sync', orderedNames: mergedScholarNames });
              if (scholarResult?.success) {
                config = { ...config, scholarNames: scholarResult.scholarNames || mergedScholarNames };
                setScholarNames(config.scholarNames);
                await saveData(STORAGE.scholarNames, config.scholarNames);
              } else {
                throw new Error('د علماوو نوملړ سرور ته ونه لېږل شو.');
              }
            }
            await setLocalStorageRaw(scholarMigrationKey, '1');
          } catch (scholarMigrationError) {
            console.warn('Scholar name cloud migration skipped:', scholarMigrationError?.message || scholarMigrationError);
          }
        }
      }

      const visualSettings = config.visualSettings || {};
      const updated = {
        ...settings,
        ...(Object.keys(visualSettings).length ? visualSettings : {}),
        ...(config.homeDesign ? { homeDesign: { ...(settings.homeDesign || {}), ...config.homeDesign } } : {})
      };
      if (String(settings.fontFamily || '').startsWith('MirathCustomFont_') && settings.customFontUri) {
        updated.fontFamily = settings.fontFamily;
        updated.customFontUri = settings.customFontUri;
        updated.customFontName = settings.customFontName || '';
      }
      setSettings(updated);
      await saveData(STORAGE.settings, updated);
      if (config.folderAdmin) {
        const pendingFolderWrite = await hasPendingFolderAdminWrite();
        if (pendingFolderWrite) {
          const localRaw = await getLocalStorageRaw(STORAGE.folderAdmin);
          const localPending = localRaw ? JSON.parse(localRaw) : folderAdmin;
          folderAdminPendingSyncRef.current = localPending;
          setFolderAdmin(localPending);
        } else {
          folderAdminPendingSyncRef.current = null;
          setFolderAdmin(config.folderAdmin);
          await saveData(STORAGE.folderAdmin, config.folderAdmin);
        }
      }
      if (Array.isArray(config.scholarNames)) { setScholarNames(config.scholarNames); await saveData(STORAGE.scholarNames, config.scholarNames); }
      if (config.scholarTaxonomy) { setScholarTaxonomy(config.scholarTaxonomy); await saveData(STORAGE.scholarTaxonomy, config.scholarTaxonomy); }
    } catch (error) {
      console.warn('Global app config sync skipped:', error?.message || error);
    }
  }
  useEffect(() => {
    if (!loading) syncGlobalAppConfig();
  }, [loading, cloudflareUser, cloudflareRole]);

  // د ستر اډمین نړیوال بدلونونه ټولو فعالو کارنانو ته په اتومات ډول رسېږي.
  // Worker-backed onSnapshot په ټاکلي واټن کې بدلونونه څاري؛ د اپ بیا نصب ته اړتیا نشته.
  useEffect(() => {
    if (loading) return undefined;
    const unsubscribe = onSnapshot(doc(db, 'appConfig', 'public'), async snapshot => {
      if (!snapshot?.exists?.()) return;
      const config = snapshot.data() || {};
      if (config.folderAdmin) {
        const pendingFolderWrite = await hasPendingFolderAdminWrite();
        if (pendingFolderWrite) {
          let pendingValue = folderAdminPendingSyncRef.current;
          if (!pendingValue) {
            try {
              const localRaw = await getLocalStorageRaw(STORAGE.folderAdmin);
              pendingValue = localRaw ? JSON.parse(localRaw) : null;
              if (pendingValue) folderAdminPendingSyncRef.current = pendingValue;
            } catch (_) {}
          }
          if (pendingValue) {
            setFolderAdmin(pendingValue);
            saveData(STORAGE.folderAdmin, pendingValue);
          } else {
            setFolderAdmin(old => JSON.stringify(old) === JSON.stringify(config.folderAdmin) ? old : config.folderAdmin);
            saveData(STORAGE.folderAdmin, config.folderAdmin);
          }
        } else {
          folderAdminPendingSyncRef.current = null;
          setFolderAdmin(old => JSON.stringify(old) === JSON.stringify(config.folderAdmin) ? old : config.folderAdmin);
          saveData(STORAGE.folderAdmin, config.folderAdmin);
        }
      }
      if (Array.isArray(config.scholarNames)) {
        setScholarNames(old => JSON.stringify(old) === JSON.stringify(config.scholarNames) ? old : config.scholarNames);
        saveData(STORAGE.scholarNames, config.scholarNames);
      }
      if (config.scholarTaxonomy) { setScholarTaxonomy(config.scholarTaxonomy); saveData(STORAGE.scholarTaxonomy, config.scholarTaxonomy); }
      if (config.homeDesign || config.visualSettings) {
        setSettings(old => {
          const next = { ...old, ...(config.visualSettings || {}), ...(config.homeDesign ? { homeDesign: { ...(old.homeDesign || {}), ...config.homeDesign } } : {}) };
          saveData(STORAGE.settings, next);
          return next;
        });
      }
    }, error => console.warn('Global configuration live sync failed:', error?.message || error));
    return unsubscribe;
  }, [loading]);

  const homeDesign = { ...DEFAULT_HOME_DESIGN, ...(settings.homeDesign || {}) };

  function getHomeFolderDesign(key) {
    return { ...homeDesign, ...(homeDesign.perFolder?.[key] || {}) };
  }

  // د علمي برخو او د مشایخو د فولډرونو لپاره جلا ډیزاین کیلي؛ ټول تنظیمات په homeDesign کې خوندي کېږي.
  function academicFolderDesignKey(section, folder, scholar = '') {
    return `academic::${String(section || '').trim()}::${String(scholar || '').trim()}::${String(folder || '').trim()}`;
  }

  function getAcademicFolderDesign(section, folder, scholar = '') {
    const sectionWide = homeDesign.perFolder?.[academicFolderDesignKey(section, '__ALL__', scholar)] || {};
    const exact = homeDesign.perFolder?.[academicFolderDesignKey(section, folder, scholar)] || {};
    return { ...homeDesign, ...sectionWide, ...exact };
  }

  async function updateHomeDesign(patch, folderKey = null) {
    if (cloudflareUser && !hasPermission('editHomeDesign')) {
      Alert.alert('اجازه نشته', 'ستاسو حساب د کورپاڼې ډیزاین د بدلولو اجازه نه لري.');
      return;
    }
    const current = { ...DEFAULT_HOME_DESIGN, ...(settings.homeDesign || {}) };
    let next;
    if (folderKey) {
      next = {
        ...current,
        perFolder: {
          ...(current.perFolder || {}),
          [folderKey]: { ...(current.perFolder?.[folderKey] || {}), ...patch }
        }
      };
    } else {
      next = { ...current, ...patch };
    }
    await updateSettings({ homeDesign: next });
    if (cloudflareUser && hasPermission('editHomeDesign')) {
      try {
        const cloudResult = await setDocOnline(doc(db, 'appConfig', 'public'), {
          homeDesign: next,
          updatedBy: cloudflareUser.uid,
          updatedAt: serverTimestamp()
        }, { merge: true });
        if (cloudResult?.queuedOffline || cloudResult?.queued || cloudResult?.success === false) {
          throw new Error('د نړیوال ډیزاین بدلون لا تر اوسه په D1 کې نه دی ثبت شوی.');
        }
      } catch (error) {
        const detail = String(error?.message || error || 'ناپېژندل شوې ستونزه').slice(0, 260);
        Alert.alert('د نړیوال ډیزاین ستونزه', `ډیزاین په دې موبایل کې خوندي شو، خو نړیوال تنظیم ته ونه لېږل شو. د سرور خطا: ${detail}`);
      }
    }
  }

  function homeFolderCardStyle(key, baseStyle) {
    const d = getHomeFolderDesign(key);
    return [baseStyle, {
      backgroundColor: d.folderBackground,
      borderColor: d.folderBorderColor,
      borderWidth: d.folderBorderWidth,
      borderStyle: d.folderBorderStyle,
      borderRadius: d.folderRadius,
      minHeight: d.folderHeight,
      marginBottom: d.gap
    }];
  }

  function homeFolderTitleStyle(key, baseStyle) {
    const d = getHomeFolderDesign(key);
    return [baseStyle, { color: d.folderTextColor, fontSize: d.titleSize, fontFamily: d.fontFamily }];
  }

  function homeFolderIconStyle(key, baseStyle) {
    const d = getHomeFolderDesign(key);
    return [baseStyle, { color: d.folderIconColor, fontSize: d.iconSize }];
  }

  function applyCustomHomeColor(target, folderKey = null) {
    const color = designCustomColor.trim();
    if (!/^#[0-9A-Fa-f]{6}$/.test(color)) {
      Alert.alert('ناسم رنګ', 'مهرباني وکړئ رنګ د #RRGGBB په بڼه ولیکئ، لکه #12A4EF.');
      return;
    }
    updateHomeDesign({ [target]: color }, folderKey);
  }

  function adjustCustomColor(amount) {
    const raw = designCustomColor.trim();
    if (!/^#[0-9A-Fa-f]{6}$/.test(raw)) {
      Alert.alert('ناسم رنګ', 'لومړی د رنګ HEX کوډ ولیکئ، لکه #12A4EF.'); return;
    }
    const rgb = [1, 3, 5].map(index => parseInt(raw.slice(index, index + 2), 16));
    const adjusted = rgb.map(channel => Math.max(0, Math.min(255, Math.round(amount > 0 ? channel + (255 - channel) * amount : channel * (1 + amount)))));
    setDesignCustomColor('#' + adjusted.map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase());
  }

  async function saveBooks(updated) {
    setBooks(updated);
    await saveData(STORAGE.books, updated);
  }

  async function saveNotes(updated) {
    setNotes(updated);
    await saveData(STORAGE.notes, updated);
  }

  async function syncScholarFolderFromAcademicRecord(scholarName) {
    const name = String(scholarName || '').trim();
    if (!name || !cloudflareUser || !hasPermission('manageFolders')) return false;
    const merged = [...new Set([...(Array.isArray(scholarNames) ? scholarNames : []), name])];
    const result = await workerAdminCall('updateScholarFolders', { mode: 'sync', orderedNames: merged });
    const canonical = Array.isArray(result.scholarNames) ? result.scholarNames : merged;
    setScholarNames(canonical);
    await saveData(STORAGE.scholarNames, canonical);
    return true;
  }

  async function saveGlobalItems(updated) {
    // لومړی په محلي ذخیره کې بشپړ ثبت تاییدوو؛ یوازې React state ته لیکل دایمي Save نه دی.
    const saved = await saveData(STORAGE.global, updated);
    if (!saved) return false;
    setGlobalItems(updated);
    return true;
  }

  async function saveReminders(updated) {
    setReminders(updated);
    await saveData(STORAGE.reminders, updated);
  }

  async function saveAdhkar(updated) {
    setAdhkar(updated);
    await saveData(STORAGE.adhkar, updated);
  }

  async function saveFavorites(updated) {
    setFavorites(updated);
    await saveData(STORAGE.favorites, updated);
  }

  async function saveAudioMarks(updated) {
    setAudioMarks(updated);
    await saveData(STORAGE.audioMarks, updated);
  }

  async function savePdfMarks(updated) {
    setPdfMarks(updated);
    await saveData(STORAGE.pdfMarks, updated);
  }

  // ==================================================
  // 13 - د سکرینونو بدلول
  // ==================================================

  // د ټولو سکرینونو واقعي مسیر ثبتوي؛ که setScreen مستقیم هم وکارول شي، شاته تګ منظم پاتې کېږي.
  useEffect(() => {
    if (skipNavigationCaptureRef.current) {
      skipNavigationCaptureRef.current = false;
      currentScreenRef.current = screen;
      return;
    }
    if (currentScreenRef.current !== screen) {
      navigationStackRef.current.push(currentScreenRef.current);
      currentScreenRef.current = screen;
    }
  }, [screen]);

  function navigate(nextScreen) {
    if (nextScreen === screen) return;
    setPreviousScreen(screen);
    setScreen(nextScreen);
  }

  function goBack() {
    if (screen === 'audioPlayer' || screen === 'pdfReader') {
      if (mediaReturnScreen === 'oldBook' && selectedBook) setSelectedItem(selectedBook);
      if (screen === 'pdfReader' && String(selectedItem?.id || '').startsWith('pending-preview-')) { setPdfPreviewHeaders(null); setPdfSourceUri(''); }
    }
    const previous = navigationStackRef.current.pop();
    if (previous && previous !== screen) {
      skipNavigationCaptureRef.current = true;
      currentScreenRef.current = previous;
      setScreen(previous);
      return;
    }
    const parents = {
      scholars: 'home',
      scholar: 'scholars',
      oldCategory: 'scholar',
      oldBook: 'oldCategory',
      section: 'home',
      sectionSubFolders: 'section',
      sectionFolder: selectedFolderParent ? 'sectionSubFolders' : 'section',
      quranAcademicSurahs: 'sectionFolder',
      quranAcademicAyahs: 'quranAcademicSurahs',
      quranAcademicAyahDetails: 'quranAcademicAyahs',
      arabicBookEditor: 'sectionFolder',
      arabicBookDetails: 'sectionFolder',
      itemDetails: selectedAcademicBook ? 'arabicBookDetails' : (selectedAcademicType ? (selectedAcademicAyah ? 'quranAcademicAyahDetails' : 'quranAcademicAyahs') : 'sectionFolder'),
      lessonEditor: selectedAcademicBook ? 'arabicBookDetails' : (selectedAcademicType ? (selectedAcademicAyah ? 'quranAcademicAyahDetails' : 'quranAcademicAyahs') : 'sectionFolder'),
      notes: 'home',
      allLessons: 'home',
      noteEditor: 'notes',
      reminders: 'home',
      reminderEditor: 'reminders',
      schedulePlanner: 'reminders',
      scheduleEditor: 'schedulePlanner',
      adhkarHome: 'home',
      adhkarReminders: 'adhkarHome',
      adhkarFolder: 'adhkarHome',
      quranSurah: 'quran',
      sittaBooks: 'sectionFolder',
      sittaKitabs: 'sittaBooks',
      sittaKitabLessons: 'sittaKitabs',
      sittaBabs: 'sittaKitabs',
      sittaBabDetails: 'sittaBabs',
      dhikrDetails: 'adhkarFolder',
      dhikrEditor: 'adhkarFolder',
      prayer: 'home',
      settings: 'home',
      search: 'home',
      favorites: 'home',
      quran: 'section',
      quranEditor: 'quran',
      learningPath: 'home',
      audioPlayer: 'itemDetails',
      pdfReader: mediaReturnScreen || 'itemDetails',
      pendingLessonEditor: 'settings',
      audioMarks: 'notes',
      pdfMarks: 'notes'
    };

    const fallback = screen === 'audioPlayer' || screen === 'pdfReader'
      ? (mediaReturnScreen || 'oldBook')
      : (parents[screen] || 'home');
    skipNavigationCaptureRef.current = true;
    currentScreenRef.current = fallback;
    setScreen(fallback);
  }

  useEffect(() => {
    const backAction = () => {
      if (screen !== 'home') {
        goBack();
        return true;
      }

      return false;
    };

    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      backAction
    );

    return () => subscription.remove();
  }, [screen]);

  // ==================================================
  // 14 - د فورمونو پاکول
  // ==================================================

  function clearForm() {
    setFormTitle('');
    setFormSequenceNumber('');
    setFormDescription('');
    setFormText('');
    setFormAudio('');
    setFormAudioTracks([]);
    setFormAudioPreviewId('');
    setBatchAudioAsLessons(false);
    try { formAudioPreviewPlayerRef.current?.remove?.(); } catch (error) {}
    formAudioPreviewPlayerRef.current = null;
    setFormAttachments([]);
    setFormPDF('');
    setFormPDFSize(0);
    setFormPDFName('');
    setFormPDFCoverUri('');
    setFormVideo('');
    setFormAudioStartSeconds('');
    setFormAudioEndSeconds('');
    setFormPdfPage('');
    setFormLinkedGeneralMaterialId('');
    setFormLinkedAudioMaterialId('');
    setFormLinkedPdfMaterialId('');
    setFormLinkedAudioStartSeconds('');
    setFormLinkedPdfPage('');
    setFormSharedResourceIds([]);
    setFormSharedResourceSettings({});
    setSharedBrowserSection('');
    setSharedBrowserFolder('');
    setSharedBrowserSubfolder('');
    setShowSharedBrowser(false);
    setFormLanguage('پښتو');
    setFormReuseSourceId('');
    setReusePickerSection(''); setReusePickerFolder(''); setReusePickerSubfolder(''); setReusePickerScholar(''); setReusePickerSearch('');
    setFormMadhhab('');
    setFormResourceType('درس');
    setFormSource('');
    setFormPermission('');
    setFormDate('');
    setFormTime('');
    setFormCount('');
    setFormScholar('');
    setFormLevel('تمهیدي او ابتدایي');
    setFormSurah('');
    setFormAyah('');
    setFormPageMap('');
    setFormAudioMap('');
    setFormFolderParentChoice('');
    setQuranTargetAyah('');
    setQuranTargetSurah('');
    setQuranMode(false);
  }

  // ==================================================
  // 15 - د نوټونو سیستم
  // ==================================================

  function openNewNote() {
    clearForm();
    setSelectedItem(null);
    navigate('noteEditor');
  }

  function openNote(note) {
    setSelectedItem(note);
    setFormTitle(note.title || '');
    setFormText(note.text || '');
    navigate('noteEditor');
  }

  async function saveNote() {
    if (!formTitle.trim() && !formText.trim()) {
      Alert.alert('خبرتیا', 'د نوټ متن ولیکئ.');
      return;
    }

    let updated;

    if (selectedItem?.id) {
      updated = notes.map(note =>
        note.id === selectedItem.id
          ? {
              ...note,
              title: formTitle,
              text: formText,
              updatedAt: new Date().toISOString()
            }
          : note
      );
    } else {
      updated = [
        {
          id: Date.now().toString(),
          title: formTitle.trim() || 'بې نومه نوټ',
          text: formText,
          createdAt: new Date().toISOString()
        },
        ...notes
      ];
    }

    await saveNotes(updated);

    clearForm();
    setSelectedItem(null);
    setScreen('notes');
  }

  async function deleteNote(id) {
    Alert.alert('د نوټ حذف', 'ایا دا نوټ حذف کول غواړئ؟', [
      { text: 'نه', style: 'cancel' },
      {
        text: 'هو، حذف یې کړه',
        style: 'destructive',
        onPress: async () => {
          await saveNotes(
            notes.filter(note => note.id !== id)
          );
        }
      }
    ]);
  }

  // ==================================================
  // 16 - د شریکولو سیستم
  // ==================================================

  async function shareText(title, text) {
    try {
      await Share.share({
        title: title || 'میراث اسلام',
        message: `${title || 'میراث اسلام'}\n\n${text || ''}`
      });
    } catch (error) {
      Alert.alert('ستونزه', 'شریکول ترسره نه شول.');
    }
  }

  async function shareLessonLink(item = selectedItem) {
    if (!item?.id) { Alert.alert('خبرتیا', 'درس ونه موندل شو.'); return; }
    if (item.cloudReviewStatus === 'pending' || item.reviewStatus === 'pending') {
      Alert.alert('لا خپور شوی نه دی', 'د درس لینک یوازې د ستر اډمین له تایید او خپرېدو وروسته کار کوي.');
      return;
    }
    const link = `${MEDIA_WORKER_URL}/lesson/${encodeURIComponent(String(item.id))}`;
    try {
      const response = await fetch(link, { method: 'GET' });
      if (!response.ok) {
        Alert.alert('لینک چمتو نه شو', 'دا درس په عامه کتابتون کې تایید شوی نه دی. لومړی یې خپور کړئ، بیا لینک شریک کړئ.');
        return;
      }
      await Share.share({ title: item.title || 'میراث اسلام', message: `${item.title || 'درس'}\n${link}\n\nد اورېدو لپاره لینک پرانیزئ؛ د فایل ډاونلوډ ته اړتیا نشته.` });
    } catch (error) {
      Alert.alert('ستونزه', 'د درس لینک شریک نه شو. انټرنیټ وګورئ.');
    }
  }

  async function shareFile(uri, mimeType) {
    try {
      if (!uri) {
        Alert.alert('خبرتیا', 'لومړی فایل وټاکئ.');
        return;
      }

      const available = await Sharing.isAvailableAsync();

      if (!available) {
        Alert.alert('خبرتیا', 'د فایل شریکول فعال نه دي.');
        return;
      }

      await Sharing.shareAsync(uri, {
        mimeType: mimeType || undefined,
        dialogTitle: 'د میراث اسلام فایل شریکول'
      });

    } catch (error) {
      Alert.alert('ستونزه', 'فایل شریک نه شو.');
    }
  }

  // ==================================================
  // د انتخاب شويو آډیو او PDF فایلونو دایمي کاپي
  // ==================================================

  async function keepPickedFile(file, kind) {
    if (!file?.uri) return file?.uri || '';
    try {
      const base = FileSystem.documentDirectory;
      if (!base) return file.uri;
      const safeName = (file.name || `${kind}-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const destination = `${base}${kind}-${Date.now()}-${safeName}`;
      await FileSystem.copyAsync({ from: file.uri, to: destination });
      return destination;
    } catch (error) {
      // که کاپي ممکنه نه وه، د DocumentPicker URI وساتئ.
      return file.uri;
    }
  }

  // ==================================================
  // 17 - د آډیو فایل ټاکل
  // ==================================================

  async function readAudioDurationSeconds(uri) {
    if (!uri) return null;
    return new Promise(resolve => {
      let settled = false;
      let subscription = null;
      let player = null;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        try { subscription?.remove?.(); } catch (error) {}
        try { player?.remove?.(); } catch (error) {}
        resolve(Number(value) > 0 ? Number(value) : null);
      };
      const timeout = setTimeout(() => finish(null), 7000);
      try {
        player = createAudioPlayer(uri, { updateInterval: 500, downloadFirst: false });
        subscription = player.addListener('playbackStatusUpdate', status => {
          if (status?.isLoaded && Number(status.duration) > 0) finish(status.duration);
          else if (status?.error) finish(null);
        });
        const initial = player.currentStatus;
        if (initial?.isLoaded && Number(initial.duration) > 0) finish(initial.duration);
      } catch (error) { finish(null); }
    });
  }

  async function pickAudio() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
        multiple: true
      });

      if (!result.canceled && result.assets?.length) {
        const added = [];
        for (const file of result.assets) {
          const stableUri = await keepPickedFile(file, 'audio');
          const durationSeconds = Number(file.duration) > 0 ? Number(file.duration) : await readAudioDurationSeconds(stableUri);
          added.push({
            id: `audio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${added.length}`,
            name: suggestCorrectedMediaFilename(file.name || `غږیز فایل ${added.length + 1}`).replace(/\.[^.]+$/, ''),
            suggestedName: suggestCorrectedMediaFilename(file.name || `غږیز فایل ${added.length + 1}`).replace(/\.[^.]+$/, ''),
            approvedName: '',
            nameApprovalStatus: 'pending',
            originalName: file.name || '',
            coverUri: '',
            uri: stableUri,
            mimeType: file.mimeType || 'audio/*',
            size: file.size || 0,
            durationSeconds
          });
        }
        setFormAudioTracks(previous => [...previous, ...added]);
        if (!formAudioTracks.length && added.length) setFormAudio(added[0].uri);
        if (!formTitle.trim() && added[0]?.name) setFormTitle(added[0].name);
        if (!formDescription && added[0]?.name) setFormDescription(added[0].name);
        Alert.alert('فایلونه انتخاب شول', `${added.length} غږیز فایلونه اضافه شول.`);
      }
    } catch (error) {
      Alert.alert('ستونزه', 'غږیز فایلونه انتخاب نه شول.');
    }
  }

  async function previewPickedAudioTrack(track) {
    if (!track?.uri) return;
    try {
      if (formAudioPreviewId === track.id && formAudioPreviewPlayerRef.current) {
        formAudioPreviewPlayerRef.current.pause?.();
        formAudioPreviewPlayerRef.current.remove?.();
        formAudioPreviewPlayerRef.current = null;
        setFormAudioPreviewId('');
        return;
      }
      try { formAudioPreviewPlayerRef.current?.remove?.(); } catch (error) {}
      const player = createAudioPlayer(track.uri, { updateInterval: 500, downloadFirst: false });
      formAudioPreviewPlayerRef.current = player;
      setFormAudioPreviewId(track.id);
      player.play();
    } catch (error) {
      Alert.alert('د اورېدو ستونزه', 'دا فایل په ازمایښتي ډول ونه غږېد.');
      setFormAudioPreviewId('');
    }
  }

  function renameFormAudioTrack(trackId, name) {
    setFormAudioTracks(previous => previous.map(track => track.id === trackId ? { ...track, name, approvedName: '', nameApprovalStatus: 'pending' } : track));
  }

  function confirmFormAudioTrackName(trackId) {
    setFormAudioTracks(previous => previous.map(track => track.id === trackId
      ? { ...track, approvedName: String(track.name || '').trim(), nameApprovalStatus: 'approved' }
      : track));
    Alert.alert('نوم تایید شو', 'دا نوم به د خپرېدو/ډاونلوډ لپاره د وروستي نوم په توګه وکارول شي.');
  }

  async function pickFormAudioTrackCover(trackId) {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['image/*'], copyToCacheDirectory: true, multiple: false });
      if (result.canceled || !result.assets?.length) return;
      const uri = await keepPickedFile(result.assets[0], 'lesson-audio-cover');
      setFormAudioTracks(previous => previous.map(track => track.id === trackId ? { ...track, coverUri: uri } : track));
    } catch (error) { Alert.alert('ستونزه', 'د دې آډیو پوښ عکس انتخاب نه شو.'); }
  }

  function removeFormAudioTrack(trackId) {
    if (formAudioPreviewId === trackId) {
      try { formAudioPreviewPlayerRef.current?.remove?.(); } catch (error) {}
      formAudioPreviewPlayerRef.current = null;
      setFormAudioPreviewId('');
    }
    setFormAudioTracks(previous => {
      const next = previous.filter(track => track.id !== trackId);
      setFormAudio(next[0]?.uri || '');
      return next;
    });
  }

  function moveFormAudioTrack(index, direction) {
    const target = index + direction;
    if (target < 0 || target >= formAudioTracks.length) return;
    const next = [...formAudioTracks];
    [next[index], next[target]] = [next[target], next[index]];
    setFormAudioTracks(next);
    setFormAudio(next[0]?.uri || '');
  }

  async function removeSavedAudioTrack(item, trackId) {
    if (!requireCloudflarePermission('deleteContent', 'د آډیو کلیپ د حذف اجازه نه لرئ.')) return;
    const tracks = (item.audioTracks || []).filter(track => track.id !== trackId);
    const updatedItem = { ...item, audioTracks: tracks, audio: tracks[0]?.uri || '' };
    await saveGlobalItems(globalItems.map(row => row.id === item.id ? updatedItem : row));
    setSelectedItem(updatedItem);
  }

  async function pickLessonAttachments() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: true
      });
      if (result.canceled || !result.assets?.length) return;
      const added = [];
      for (const file of result.assets) {
        const stableUri = await keepPickedFile(file, 'attachment');
        added.push({
          id: `attachment-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${added.length}`,
          name: file.name || `ضمیمه ${added.length + 1}`,
          uri: stableUri,
          mimeType: file.mimeType || 'application/octet-stream',
          size: file.size || 0
        });
      }
      setFormAttachments(previous => [...previous, ...added]);
      if (!formTitle.trim() && added[0]?.name) setFormTitle(added[0].name);
      Alert.alert('فایلونه انتخاب شول', `${added.length} اضافي فایلونه د درس لپاره ټاکل شول.`);
    } catch (error) {
      Alert.alert('ستونزه', 'اضافي فایلونه انتخاب نه شول.');
    }
  }

  function removeFormAttachment(id) {
    setFormAttachments(previous => previous.filter(file => file.id !== id));
  }

  async function removeSavedAttachment(item, attachmentId) {
    if (!requireCloudflarePermission('deleteContent', 'د ضمیمې د حذف اجازه نه لرئ.')) return;
    const attachments = (item.attachments || []).filter(file => file.id !== attachmentId);
    const updatedItem = { ...item, attachments };
    await saveGlobalItems(globalItems.map(row => row.id === item.id ? updatedItem : row));
    setSelectedItem(updatedItem);
  }

  async function saveRenamedMediaFile() {
    if (!requireCloudflarePermission('editContent', 'د فایل د نوم بدلولو اجازه نه لرئ.')) return;
    if (!fileNameEdit) return;
    const newName = String(fileNameEdit.value || '').trim();
    if (!newName) { Alert.alert('خبرتیا', 'د فایل نوی نوم ولیکئ.'); return; }

    // د کتب تسعه، مشکاة، باب او حدیث فایلونو لپاره د ښکاره کېدونکي نوم اصلاح.
    // اصلي URI، تخنیکي نوم او فایل نه بدلېږي.
    if (fileNameEdit.type === 'sittaMedia') {
      const bookId = selectedSittaBook?.id;
      if (!bookId) return;
      const bookRows = { ...(sittaData[bookId] || {}) };
      const kind = fileNameEdit.kind;
      const updateRecord = record => {
        const current = getSittaMediaFiles(record, kind);
        const files = current.map((file, index) => {
          const key = file.id || String(index);
          if (key !== fileNameEdit.fileId) return file;
          return { ...file, originalName: file.originalName || file.name || `${kind} ${index + 1}`, name: newName, displayName: newName };
        });
        return { ...record, [`${kind}Files`]: files, [kind]: files[0]?.uri || '' };
      };
      if (fileNameEdit.level === 'book') {
        bookRows.__bookMedia = updateRecord(bookRows.__bookMedia || {});
      } else if (fileNameEdit.level === 'kitab') {
        const mediaRows = { ...(bookRows.__kitabMedia || {}) };
        mediaRows[selectedSittaKitab] = updateRecord(mediaRows[selectedSittaKitab] || {});
        bookRows.__kitabMedia = mediaRows;
      } else {
        const babRows = (bookRows[selectedSittaKitab] || []).map(bab => {
          if (bab.id !== fileNameEdit.targetId) return bab;
          if (fileNameEdit.level === 'bab') return updateRecord(bab);
          const hadithNumbers = (bab.hadithNumbers || []).map(row => {
            const oldNumber = typeof row === 'object' ? row.number : row;
            return String(oldNumber) === String(fileNameEdit.number)
              ? updateRecord(typeof row === 'object' ? row : { number: oldNumber })
              : row;
          });
          return { ...bab, hadithNumbers };
        });
        bookRows[selectedSittaKitab] = babRows;
      }
      const updatedData = { ...sittaData, [bookId]: bookRows };
      const saved = await saveSittaData(updatedData);
      if (saved && fileNameEdit.level === 'kitab') {
        try {
          const cloudRecord = await submitSittaKitabMediaForApproval(selectedSittaBook, selectedSittaKitab, bookRows.__kitabMedia?.[selectedSittaKitab] || {});
          const nextBookRows = { ...(updatedData[bookId] || {}), __kitabMedia: { ...(updatedData[bookId]?.__kitabMedia || {}), [selectedSittaKitab]: cloudRecord } };
          const nextData = { ...updatedData, [bookId]: nextBookRows };
          setSittaData(nextData); await saveData(STORAGE.sitta, nextData);
        } catch (cloudError) {
          Alert.alert('نوم محلي بدل شو؛ آنلاین تایید ته ونه لېږل شو', cloudError?.message || 'Cloudflare ته د بدلون لېږل ناکام شول.');
        }
      }
      if (fileNameEdit.level !== 'kitab' && fileNameEdit.level !== 'book') {
        const updatedBab = (bookRows[selectedSittaKitab] || []).find(row => row.id === fileNameEdit.targetId);
        if (updatedBab?.id === selectedSittaBab?.id) setSelectedSittaBab(updatedBab);
      }
      setFileNameEdit(null);
      Alert.alert('بریالی شو', 'د فایل ښکاره کېدونکی نوم بدل شو؛ اصلي فایل او لاره یې خوندي پاتې شول.');
      return;
    }

    if (!selectedItem?.id) return;
    const updatedItem = { ...selectedItem };
    if (fileNameEdit.type === 'audio') {
      updatedItem.audioTracks = (selectedItem.audioTracks || []).map((track, index) => {
        const key = track.id || String(index);
        if (key !== fileNameEdit.fileId) return track;
        return { ...track, originalName: track.originalName || track.name || `غږیز کلیپ ${index + 1}`, name: newName };
      });
    } else if (fileNameEdit.type === 'attachment') {
      updatedItem.attachments = (selectedItem.attachments || []).map((file, index) => {
        const key = file.id || String(index);
        if (key !== fileNameEdit.fileId) return file;
        return { ...file, originalName: file.originalName || file.name || `ضمیمه ${index + 1}`, name: newName };
      });
    } else if (fileNameEdit.type === 'pdf') {
      updatedItem.pdfOriginalName = updatedItem.pdfOriginalName || updatedItem.pdfDisplayName || 'PDF فایل';
      updatedItem.pdfDisplayName = newName;
    }
    await saveGlobalItems(globalItems.map(row => row.id === updatedItem.id ? updatedItem : row));
    setSelectedItem(updatedItem);
    setFileNameEdit(null);
    Alert.alert('بریالی شو', 'د فایل ښکاره کېدونکی نوم بدل شو؛ اصلي فایل او URI یې هماغسې خوندي پاتې شول.');
  }

  // ==================================================
  // 18 - د PDF فایل ټاکل
  // ==================================================

  async function saveBatchSittaKitabNames() {
    if (!requireCloudflarePermission('editContent', 'د درسونو د نومونو د اصلاح اجازه نه لرئ.')) return;
    if (!selectedSittaBook?.id || !selectedSittaKitab) return;
    const record = getSittaKitabMedia() || {};
    const audioFiles = getSittaMediaFiles(record, 'audio');
    const pdfFiles = getSittaMediaFiles(record, 'pdf');
    const current = [...audioFiles, ...pdfFiles];
    const names = String(batchSittaRenameText || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (!current.length) { Alert.alert('خبرتیا', 'په دې فرعي فولډر کې د نوم بدلولو لپاره فایل نشته.'); return; }
    if (names.length !== current.length) {
      Alert.alert('د نومونو شمېر ناسم دی', `ټول ${current.length} فایلونه شته؛ همدومره نومونه، هر نوم په جلا کرښه، ولیکئ.`);
      return;
    }
    const nextRecord = {
      ...record,
      audioFiles: audioFiles.map((file, index) => ({ ...file, originalName: file.originalName || file.name || `audio ${index + 1}`, name: names[index], displayName: names[index] })),
      pdfFiles: pdfFiles.map((file, index) => ({ ...file, originalName: file.originalName || file.name || `pdf ${index + 1}`, name: names[audioFiles.length + index], displayName: names[audioFiles.length + index] }))
    };
    const bookRows = { ...(sittaData[selectedSittaBook.id] || {}) };
    bookRows.__kitabMedia = { ...(bookRows.__kitabMedia || {}), [selectedSittaKitab]: nextRecord };
    const updatedData = { ...sittaData, [selectedSittaBook.id]: bookRows };
    const saved = await saveSittaData(updatedData, 'editContent');
    if (saved) {
      try {
        const cloudRecord = await submitSittaKitabMediaForApproval(selectedSittaBook, selectedSittaKitab, nextRecord);
        const nextBookRows = { ...(updatedData[selectedSittaBook.id] || {}), __kitabMedia: { ...(updatedData[selectedSittaBook.id]?.__kitabMedia || {}), [selectedSittaKitab]: cloudRecord } };
        const nextData = { ...updatedData, [selectedSittaBook.id]: nextBookRows };
        setSittaData(nextData); await saveData(STORAGE.sitta, nextData);
      } catch (cloudError) {
        Alert.alert('نومونه محلي بدل شول؛ آنلاین تایید ته ونه لېږل شول', cloudError?.message || 'Cloudflare ته د بدلون لېږل ناکام شول.');
      }
    }
    setBatchSittaRenameText('');
    Alert.alert('بشپړ شو', `د ${current.length} درسونو نومونه په یوه ځل اصلاح شول.`);
  }


  async function pickPDF() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
        multiple: false
      });

      if (!result.canceled && result.assets?.length) {
        const file = result.assets[0];

        const stableUri = await keepPickedFile(file, 'pdf');
        setFormPDF(stableUri);
        setFormPDFSize(Number(file.size || 0));
        setFormPDFName(suggestCorrectedMediaFilename(file.name || 'کتاب.pdf').replace(/\.[^.]+$/, ''));
        if (!formTitle.trim() && file.name) setFormTitle(suggestCorrectedMediaFilename(file.name).replace(/\.[^.]+$/, ''));

        if (!formDescription) {
          setFormDescription(file.name || '');
        }
      }

    } catch (error) {
      Alert.alert('ستونزه', 'PDF فایل انتخاب نه شو.');
    }
  }


  async function pickFormPdfCover() {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['image/*'], copyToCacheDirectory: true, multiple: false });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      const uri = await keepPickedFile(asset, 'lesson-pdf-cover');
      setFormPDFCoverUri(uri);
    } catch (error) { Alert.alert('ستونزه', 'د PDF د پوښ عکس انتخاب نه شو.'); }
  }

  async function pickAudioCoverImage() {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['image/*'], copyToCacheDirectory: true, multiple: false });
      if (!result.canceled && result.assets?.length) {
        const asset = result.assets[0];
        const uri = await keepPickedFile(asset, 'audio-cover');
        await updateSettings({ audioCoverImageUri: uri });
      }
    } catch (error) { Alert.alert('ستونزه', 'د پوښ عکس انتخاب نه شو.'); }
  }

  async function pickVideo() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['video/*'],
        copyToCacheDirectory: true,
        multiple: false
      });
      if (!result.canceled && result.assets?.length) {
        const file = result.assets[0];
        const stableUri = await keepPickedFile(file, 'video');
        setFormVideo(stableUri);
        if (!formDescription) setFormDescription(file.name || '');
      }
    } catch (error) {
      Alert.alert('ستونزه', 'ویډیو فایل انتخاب نه شو.');
    }
  }

  // ==================================================
  // 19 - د عمومي درسونو اضافه کول
  // ==================================================

  // د PDF د مخونو نقشه: 2:1-5=2; 2:6-10=3; 3:1-4=4
  // که د سورت شمېره ورنه کړل شي، نقشه د ټاکلي سورت لپاره کار کوي.
  function parseQuranPageMap(raw) {
    return String(raw || '')
      .split(/[;،,\n]+/)
      .map(part => {
        const match = part.trim().match(/^(?:(\d+)\s*:\s*)?(\d+)\s*-\s*(\d+)\s*=\s*(\d+)$/);
        if (!match) return null;
        const surah = match[1] ? Number(match[1]) : null;
        const fromAyah = Number(match[2]);
        const toAyah = Number(match[3]);
        const page = Number(match[4]);
        if ((surah !== null && (surah < 1 || surah > 114)) || fromAyah < 1 || toAyah < fromAyah || page < 1) return null;
        return { surah, fromAyah, toAyah, page };
      })
      .filter(Boolean);
  }

  // د قرآن د آیتونو او د یوې ګډې آډیو د پیل وخت نقشه.
  // بېلګه: 2:15=16:20 یا 2:16=17:45؛ وخت د دقیقو:ثانیو په بڼه دی.
  function parseQuranAudioMap(raw) {
    const digitMap = { '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9' };
    return String(raw || '')
      .replace(/[۰-۹٠-٩]/g, digit => digitMap[digit] || digit)
      .split(/[;،,\n]+/)
      .map(part => {
        const match = part.trim().match(/^(\d+)\s*:\s*(\d+)\s*=\s*(?:(\d+):)?(\d{1,2})$/);
        if (!match) return null;
        const surah = Number(match[1]);
        const ayah = Number(match[2]);
        const minutes = match[3] == null ? 0 : Number(match[3]);
        const seconds = Number(match[4]);
        if (surah < 1 || surah > 114 || ayah < 1 || seconds > 59) return null;
        return { surah, ayah, startSeconds: minutes * 60 + seconds };
      })
      .filter(Boolean);
  }

  function findQuranAudioStart(item, ayahNumber, surahNumber) {
    const ayah = Number(ayahNumber);
    const surah = Number(surahNumber);
    if (!Number.isInteger(ayah) || ayah < 1 || !Number.isInteger(surah) || surah < 1) return null;
    const entry = (item?.audioMap || []).find(row => Number(row.surah) === surah && Number(row.ayah) === ayah);
    return entry ? Number(entry.startSeconds) * 1000 : null;
  }

  function findQuranPdfPage(item, ayahNumber, surahNumber) {
    const ayah = Number(ayahNumber);
    const surah = Number(surahNumber);
    if (!Number.isInteger(ayah) || ayah < 1) return null;
    const entry = (item?.pageMap || []).find(row => {
      const surahMatches = row.surah == null
        ? (!item?.surah || String(item.surah).trim() === String(surahNumber).trim())
        : Number(row.surah) === surah;
      return surahMatches && ayah >= Number(row.fromAyah) && ayah <= Number(row.toAyah);
    });
    return entry?.page || null;
  }

  async function openQuranPdfAtAyah(item, ayahNumber, surahNumber) {
    if (!item?.pdf) {
      Alert.alert('PDF نشته', 'د دې تفسیر یا کتاب PDF نه دی ثبت شوی.');
      return;
    }
    const page = findQuranPdfPage(item, ayahNumber, surahNumber);
    if (!page) {
      Alert.alert(
        'د مخ نقشه نشته',
        'د دې سورت او آیت لپاره د PDF مخ نه دی ثبت شوی. بشپړ کتاب لوستلی شئ؛ د دقیق مخ لپاره د اډمین له خوا د سورت، آیتونو او PDF مخ نقشه ثبت کړئ.'
      );
      await openPdf(item, 1);
      return;
    }
    await openPdf(item, page);
  }

  // ګډ علمي کتابتون: اصلي فایل یو ځل ساتل کېږي، درسونه یوازې د سرچینې ID سره تړل کېږي.
  async function saveSharedResources(rows) {
    if (!hasPermission('manageLibrary')) {
      Alert.alert('اجازه نشته', 'د ګډ علمي کتابتون د بدلون اجازه نه لرئ.');
      return false;
    }
    setSharedResources(rows);
    await saveData(STORAGE.sharedResources, rows);
    return true;
  }

  // د ګډ کتابتون د فایلونو د تکرار پېژندنه: SHA-256 د فایل د منځپانګې پر بنسټ.
  async function getSharedResourceFingerprint(resource) {
    const size = Number(resource?.size || 0);
    const kind = resource?.kind || 'other';
    const uri = resource?.uri || '';
    if (resource?.sha256) return { type: 'content', value: resource.sha256 };
    // د ډېر لوی فایل د لوستلو له امله د حافظې د ډکېدو مخنیوی؛ تر 50MB پورې بشپړ hash.
    if (uri && size > 0 && size <= 50 * 1024 * 1024) {
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (info?.exists) {
          const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
          const sha256 = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, base64);
          return { type: 'content', value: sha256 };
        }
      } catch (error) {
        // که فایل د لاسرسي وړ نه وي، لاندې د نوم او اندازې له مخې احتمالي پرتله کېږي.
      }
    }
    const rawName = String(resource?.originalName || resource?.title || '').trim().toLowerCase();
    const normalizedName = rawName.normalize ? rawName.normalize('NFKC').replace(/[\s._-]+/g, '') : rawName.replace(/[\s._-]+/g, '');
    if (normalizedName && size > 0) return { type: 'metadata', value: `${kind}|${size}|${normalizedName}` };
    return null;
  }

  async function scanSharedResourceDuplicates() {
    if (sharedResources.length < 2) {
      Alert.alert('د تکراري فایلونو پلټنه', 'په ګډ کتابتون کې د پرتله کولو لپاره لږ تر لږه دوه فایلونه پکار دي.');
      return;
    }
    try {
      const fingerprints = [];
      const updatedRows = [];
      for (const resource of sharedResources) {
        const fingerprint = await getSharedResourceFingerprint(resource);
        fingerprints.push({ resource, fingerprint });
        updatedRows.push(fingerprint?.type === 'content' ? { ...resource, sha256: fingerprint.value } : resource);
      }
      // hash د راتلونکو پلټنو لپاره ساتل کېږي؛ د پخوانیو فایلونو URI او ID نه بدلېږي.
      if (updatedRows.some((row, i) => row.sha256 !== sharedResources[i]?.sha256)) {
        await saveSharedResources(updatedRows);
      }
      const groups = [];
      const used = new Set();
      for (let i = 0; i < fingerprints.length; i++) {
        if (used.has(i) || !fingerprints[i].fingerprint) continue;
        const matches = [];
        for (let j = i + 1; j < fingerprints.length; j++) {
          if (used.has(j) || !fingerprints[j].fingerprint) continue;
          const a = fingerprints[i].fingerprint;
          const b = fingerprints[j].fingerprint;
          if (a.type === b.type && a.value === b.value && fingerprints[i].resource.kind === fingerprints[j].resource.kind) {
            matches.push(fingerprints[j].resource);
            used.add(j);
          }
        }
        if (matches.length) {
          used.add(i);
          groups.push({ first: fingerprints[i].resource, matches, exact: fingerprints[i].fingerprint.type === 'content' });
        }
      }
      if (!groups.length) {
        Alert.alert('د پلټنې پایله', 'د ګډ کتابتون په فایلونو کې تکراري فایل ونه موندل شو.');
        return;
      }
      const lines = groups.map((group, index) => {
        const names = [group.first, ...group.matches].map(row => `${row.title || row.originalName || 'بې نومه'} (${formatFileSize(row.size)})`).join(' ↔ ');
        return `${index + 1}. ${group.exact ? 'د منځپانګې له مخې یو شان' : 'احتمالي تکرار'}: ${names}`;
      });
      Alert.alert('تکراري فایلونه وموندل شول', `د تکرار ډلې: ${groups.length}\n\n${lines.slice(0, 8).join('\n\n')}${lines.length > 8 ? `\n\n... او ${lines.length - 8} نورې ډلې` : ''}\n\nهیڅ فایل په اتومات ډول نه دی حذف شوی.`);
    } catch (error) {
      Alert.alert('د پلټنې ستونزه', 'فایلونه په بشپړ ډول پرتله نه شول. مهرباني وکړئ بیا هڅه وکړئ.');
    }
  }

  function countSharedResourceReferences(value, resourceId) {
    let count = 0;
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (Array.isArray(node.sharedResourceIds) && node.sharedResourceIds.includes(resourceId)) count += 1;
      Object.entries(node).forEach(([key, child]) => { if (key !== 'sharedResourceIds') walk(child); });
    };
    walk(value);
    return count;
  }

  function showSharedLibraryUsageReport() {
    const rows = sharedResources.map(resource => {
      const lessons = globalItems.filter(item => (item.sharedResourceIds || []).includes(resource.id));
      const hadith = countSharedResourceReferences(sittaData || {}, resource.id);
      return { resource, lessons, hadith, total: lessons.length + hadith };
    });
    const used = rows.filter(row => row.total > 0);
    const unused = rows.filter(row => row.total === 0);
    const lines = rows.map((row, index) => `${index + 1}. ${row.resource.title || row.resource.originalName || 'بې نومه'} — ټول ${row.total} تړاوونه (درسونه: ${row.lessons.length}، حدیثي برخې: ${row.hadith})`);
    Alert.alert('د ګډ کتابتون عمومي راپور', `ټول فایلونه: ${rows.length}\nکارول شوي فایلونه: ${used.length}\nنه کارول شوي فایلونه: ${unused.length}\nټول تړاوونه: ${rows.reduce((sum, row) => sum + row.total, 0)}\n\n${lines.slice(0, 12).join('\n')}${lines.length > 12 ? `\n... او ${lines.length - 12} نور فایلونه` : ''}${unused.length ? `\n\nنه کارول شوي: ${unused.slice(0, 8).map(row => row.resource.title || row.resource.originalName || 'بې نومه').join('، ')}` : ''}`);
  }

  function normalizeSharedOriginalName(value) {
    const name = String(value || '').trim();
    return name.normalize ? name.normalize('NFKC').toLocaleLowerCase() : name.toLowerCase();
  }

  async function addSharedAcademicResource() {
    if (!hasPermission('manageLibrary')) {
      Alert.alert('اجازه نشته', 'یوازې د ګډ علمي کتابتون مجاز اډمینان فایلونه ورزیاتولای شي.');
      return;
    }
    try {
      const kind = sharedResourceKind;
      const picked = await DocumentPicker.getDocumentAsync({ type: kind === 'audio' ? ['audio/*'] : (kind === 'pdf' ? 'application/pdf' : '*/*'), copyToCacheDirectory: true, multiple: true });
      if (picked.canceled || !picked.assets?.length) return;

      const additions = [];
      const duplicateRows = [];
      const seenInThisSelection = new Set();
      const existingByKey = new Map();

      // د ګډ کتابتون ټول پخواني فایلونه د اصلي فایل نوم + دقیقې اندازې له مخې ثبتوو.
      for (const row of sharedResources) {
        const originalName = normalizeSharedOriginalName(row.originalName || row.fileName || '');
        const size = Number(row.size || 0);
        if (!originalName || !Number.isFinite(size) || size <= 0) continue;
        const key = `${originalName}::${size}`;
        if (!existingByKey.has(key)) existingByKey.set(key, []);
        existingByKey.get(key).push(row);
      }

      for (const asset of picked.assets) {
        const originalName = String(asset.name || '').trim();
        const normalizedName = normalizeSharedOriginalName(originalName);
        const size = Number(asset.size || 0);
        const key = normalizedName && Number.isFinite(size) && size > 0 ? `${normalizedName}::${size}` : '';

        // که نوم او اندازه دواړه یو شان وي، فایل نه کاپي کېږي او نه ثبتېږي.
        const existingMatches = key ? (existingByKey.get(key) || []) : [];
        const sameSelection = key ? seenInThisSelection.has(key) : false;
        if (existingMatches.length || sameSelection) {
          const first = existingMatches[0] || additions.find(row => normalizeSharedOriginalName(row.originalName) === normalizedName && Number(row.size || 0) === size);
          duplicateRows.push({
            name: originalName || 'بې نومه فایل',
            size,
            existingTitle: first?.title || first?.originalName || '',
            existingSection: first?.section || sharedResourceSection,
            existingFolder: first?.folder || sharedResourceFolder || ''
          });
          continue;
        }
        if (key) seenInThisSelection.add(key);

        const uri = await keepPickedFile(asset, `shared-${kind}`);
        const title = (sharedResourceTitle.trim() && picked.assets.length === 1) ? sharedResourceTitle.trim() : originalName.replace(/\.[^.]+$/, '') || 'بې نومه سرچینه';
        const newResource = { id: `shared-${Date.now()}-${Math.random().toString(36).slice(2,8)}`, title, uri, kind, originalName, size, durationSeconds: kind === 'audio' ? (Number(asset.duration) || await readAudioDurationSeconds(uri)) : null, section: sharedResourceSection, folder: sharedResourceFolder || '', folderParent: sharedResourceSubfolder ? (sharedResourceFolder || '') : '', subfolder: sharedResourceSubfolder || '', createdAt: new Date().toISOString() };
        const fingerprint = await getSharedResourceFingerprint(newResource);
        if (fingerprint?.type === 'content') newResource.sha256 = fingerprint.value;
        additions.push(newResource);
      }

      if (additions.length) {
        const saved = await saveSharedResources([...additions, ...sharedResources]);
        if (!saved) return;
      }
      setSharedResourceTitle('');

      if (duplicateRows.length) {
        const duplicateText = duplicateRows.slice(0, 8).map((row, index) =>
          `${index + 1}. ${row.name} (${formatFileSize(row.size)}) — له مخکې ثبت شوی: ${row.existingTitle}${row.existingFolder ? ` · ${row.existingFolder}` : ''}`
        ).join('\n');
        const extra = duplicateRows.length > 8 ? `\n... او ${duplicateRows.length - 8} نور تکراري فایلونه` : '';
        Alert.alert(
          additions.length ? 'ځینې فایلونه تکراري وو' : 'تکراري فایلونه وپېژندل شول',
          `دا فایلونه د نوم او اندازې له مخې له مخکې په ګډ علمي کتابتون کې شته؛ دوهم ځل ثبت نه شول:\n\n${duplicateText}${extra}\n\nنوي ثبت شوي فایلونه: ${additions.length} · تکراري فایلونه: ${duplicateRows.length}`
        );
      } else {
        Alert.alert('بریالی شو', `ټول ${additions.length} فایلونه په ګډ علمي کتابتون کې ثبت شول.`);
      }
    } catch (e) {
      Alert.alert('ستونزه', 'فایل کتابتون ته اضافه نه شو. مهرباني وکړئ بیا هڅه وکړئ.');
    }
  }

  async function renameSharedAcademicResource(id, title) {
    const clean = String(title || '').trim();
    if (!clean) { Alert.alert('خبرتیا', 'نوی ښکاره کېدونکی نوم ولیکئ.'); return; }
    await saveSharedResources(sharedResources.map(row => row.id === id ? { ...row, title: clean } : row));
  }

  async function removeSharedAcademicResource(id) {
    const linkedLessons = globalItems.filter(item => (item.sharedResourceIds || []).includes(id)).length;
    const linkedHadith = JSON.stringify(sittaData || {}).includes(String(id));
    if (linkedLessons || linkedHadith) {
      Alert.alert('سرچینه تړلې ده', `دا فایل ${linkedLessons} درسونو${linkedHadith ? ' او لږ تر لږه یوه حدیثي برخه' : ''} سره تړلی دی. د لینکونو له لرې کولو مخکې یې له کتابتون څخه نه شو حذفولای.`);
      return;
    }
    Alert.alert('د سرچینې لرې کول', 'دا فایل له ګډ کتابتون څخه لرې شي؟ اصلي فایل به د موبایل له زېرمتون څخه نه حذف کېږي.', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، لرې یې کړه', style: 'destructive', onPress: () => saveSharedResources(sharedResources.filter(row => row.id !== id)) }
    ]);
  }

  function showSharedResourceUsage(resource) {
    const linkedLessons = globalItems.filter(item => (item.sharedResourceIds || []).includes(resource.id));
    const hadithMatches = [];
    const walk = (value, path = 'حدیثي کتابتون') => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        value.forEach((entry, index) => walk(entry, `${path} · ${index + 1}`));
        return;
      }
      if (Array.isArray(value.sharedResourceIds) && value.sharedResourceIds.includes(resource.id)) {
        const label = [value.bookTitle, value.kitabTitle, value.babTitle, value.title, value.name, value.number != null ? `حدیث ${value.number}` : ''].filter(Boolean).join(' · ');
        hadithMatches.push(label || path);
      }
      Object.entries(value).forEach(([key, child]) => {
        if (key !== 'sharedResourceIds') walk(child, `${path} · ${key}`);
      });
    };
    walk(sittaData || {});
    const lines = [];
    linkedLessons.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.title || 'بې نومه درس'} — ${item.scholar || 'عالم نه دی ټاکل شوی'} (${item.section || 'برخه نه ده ثبت شوې'})`);
    });
    hadithMatches.forEach((label, index) => lines.push(`حدیثي تړاو ${index + 1}: ${label}`));
    const total = linkedLessons.length + hadithMatches.length;
    Alert.alert(
      'د فایل د کارونې راپور',
      `${resource.title}\n\nټول تړاوونه: ${total}\nپه درسونو کې: ${linkedLessons.length}\nپه حدیثي برخو کې: ${hadithMatches.length}\n\n${lines.length ? lines.slice(0, 12).join('\n') + (lines.length > 12 ? `\n... او ${lines.length - 12} نور تړاوونه` : '') : 'دا فایل تر اوسه له کوم درس یا حدیثي برخې سره نه دی تړل شوی.'}`
    );
  }

  async function replaceSharedAcademicResource(resource) {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: resource.kind === 'audio' ? ['audio/*'] : (resource.kind === 'pdf' ? 'application/pdf' : '*/*'), copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      const uri = await keepPickedFile(asset, `shared-${resource.kind}`);
      const durationSeconds = resource.kind === 'audio'
        ? (Number(asset.duration) || await readAudioDurationSeconds(uri))
        : null;
      const updated = sharedResources.map(row => row.id === resource.id
        ? { ...row, uri, originalName: asset.name || row.originalName, size: Number(asset.size || 0), durationSeconds, replacedAt: new Date().toISOString() }
        : row);
      await saveSharedResources(updated);
      Alert.alert('بریالی شو', 'د سرچینې فایل بدل شو؛ نوم او تړاوونه یې خوندي پاتې شول.');
    } catch (e) { Alert.alert('ستونزه', 'فایل بدل نه شو.'); }
  }

  function toggleSharedResourceLink(id) {
    setFormSharedResourceIds(old => old.includes(id) ? old.filter(value => value !== id) : [...old, id]);
    setFormSharedResourceSettings(old => ({ ...old, [id]: old[id] || { audioStartSeconds: '', audioEndSeconds: '', pdfPage: '', pdfEndPage: '' } }));
  }

  function updateSharedResourceSetting(id, field, value) {
    setFormSharedResourceSettings(old => ({ ...old, [id]: { ...(old[id] || {}), [field]: value } }));
  }

  function previewSharedAudio(resource, setting, lessonId = 'new-lesson-preview', scholar = '') {
    if (!resource?.uri) {
      Alert.alert('آډیو نشته', 'د ازمایښتي اورېدو لپاره د آډیو فایل ونه موندل شو.');
      return;
    }
    const startSeconds = setting?.audioStartSeconds == null || setting.audioStartSeconds === '' ? 0 : Number(setting.audioStartSeconds);
    const endSeconds = setting?.audioEndSeconds == null || setting.audioEndSeconds === '' ? null : Number(setting.audioEndSeconds);
    if (!Number.isFinite(startSeconds) || startSeconds < 0 || (endSeconds != null && (!Number.isFinite(endSeconds) || endSeconds <= startSeconds))) {
      Alert.alert('ناسم وخت', 'د آډیو د پیل او پای وختونه سم وټاکئ؛ پای باید له پیل وروسته وي.');
      return;
    }
    startAudio({
      id: `preview::${lessonId}::${resource.id}`,
      progressKey: `preview::${lessonId}::${resource.id}`,
      title: `ازمایښتي اورېدل – ${resource.title}`,
      audio: resource.uri,
      section: resource.section,
      scholar,
      audioStartSeconds: startSeconds,
      audioEndSeconds: endSeconds,
      stopAfterTrack: true,
      previewOnly: true
    }, startSeconds * 1000);
  }

  function parseOptionalSharedAudioStart(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    const parts = raw.split(':');
    const seconds = parts.length === 2 ? Number(parts[0]) * 60 + Number(parts[1]) : Number(raw);
    if (!Number.isFinite(seconds) || seconds < 0 || (parts.length === 2 && (!/^\d+$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || Number(parts[1]) > 59))) return NaN;
    return seconds;
  }


  function ensureScholarTaxonomy(name) {
    if (!name) return;
    // د پخواني taxonomy شتون باید د نویو علمي فولډرونو د ورزیاتېدو مخه ونه نیسي.
    const existingTree = scholarTaxonomy[name] || {};
    const tree = { ...existingTree };
    SECTIONS.forEach((section, sectionIndex) => {
      const existingRoots = Array.isArray(existingTree[section]) ? existingTree[section] : [];
      const rootMap = new Map(existingRoots.map(row => [getFolderNameValue(row.name), row]));
      const sourceFolders = getSectionFolders(section).map(folder => ({
        ...folder,
        children: section === 'عقیده او اصول' && getFolderNameValue(folder.name) === 'اسماء او صفات'
          ? [...new Set([...(folder.children || []), ...getAllahNames()])]
          : (folder.children || [])
      }));
      sourceFolders.forEach((folder, folderIndex) => {
        const key = getFolderNameValue(folder.name);
        const prior = rootMap.get(key);
        const priorChildren = Array.isArray(prior?.children) ? prior.children : [];
        const childMap = new Map(priorChildren.map(child => [getFolderNameValue(child.name || child), child]));
        const children = [...new Set([...(folder.children || []).map(getFolderNameValue), ...priorChildren.map(child => getFolderNameValue(child.name || child))].filter(Boolean))]
          .map((child, childIndex) => {
            const old = childMap.get(child);
            return old && typeof old === 'object' ? old : {
              id: `sch-${encodeURIComponent(name)}-sec-${sectionIndex}-child-${encodeURIComponent(folder.name)}-${encodeURIComponent(child)}`,
              name: child,
              sortOrder: childIndex
            };
          });
        rootMap.set(key, prior ? { ...prior, name: folder.name, children } : {
          id: `sch-${encodeURIComponent(name)}-sec-${sectionIndex}-folder-${encodeURIComponent(folder.name)}`,
          name: folder.name, children, sortOrder: folderIndex
        });
      });
      tree[section] = [...rootMap.values()];
    });
    const updated = { ...scholarTaxonomy, [name]: tree };
    setScholarTaxonomy(updated);
    saveData(STORAGE.scholarTaxonomy, updated);
  }

  function getScholarTaxonomyPath(scholar, section, folder, child) {
    if (!scholar) return null;
    const tree = scholarTaxonomy[scholar] || {};
    const sectionId = `scholar-section-${SECTIONS.indexOf(section) >= 0 ? SECTIONS.indexOf(section) : section}`;
    const roots = tree[section] || [];
    const root = roots.find(row => row.name === folder);
    const childRow = root?.children?.find(row => row.name === child);
    return { sectionId, sectionName: section, folderId: root?.id || `sch-${encodeURIComponent(scholar)}-sec-${Math.max(0, SECTIONS.indexOf(section))}-folder-${encodeURIComponent(folder || '')}`, folderName: folder || '', childId: childRow?.id || (child ? `sch-${encodeURIComponent(scholar)}-sec-${Math.max(0, SECTIONS.indexOf(section))}-child-${encodeURIComponent(folder || '')}-${encodeURIComponent(child)}` : ''), childName: child || '' };
  }

  function getSittaBookAdminRecord(bookId) {
    return customSittaBooks.find(row => row.id === bookId) || {};
  }

  function getSittaBooksForCollection(collection = sittaCollection) {
    const builtins = collection === 'mishkat' ? [MISHKAT_BOOK]
      : collection === 'kutubTisah' ? SIHAH_SITTA
      : collection === 'all' ? [...SIHAH_SITTA, MISHKAT_BOOK] : [];
    const systemRows = builtins.map(book => {
      const override = getSittaBookAdminRecord(book.id);
      return { ...book, ...override, id: book.id, systemBook: true, custom: false, collection: book.id === 'mishkat' ? 'mishkat' : 'kutubTisah' };
    }).filter(book => !book.hidden);
    const customRows = customSittaBooks.filter(book => !book.systemBookOverride && !book.hidden && (
      collection === 'all' || (collection === 'mishkat' ? book.collection === 'mishkat' : book.collection !== 'mishkat')
    ));
    return [...systemRows, ...customRows];
  }

  async function saveSittaBookAdminRecord(bookId, patch) {
    const existing = getSittaBookAdminRecord(bookId);
    const isBuiltIn = SIHAH_SITTA.some(row => row.id === bookId) || MISHKAT_BOOK.id === bookId || !!existing.systemBookOverride;
    const nextRecord = { ...existing, id: bookId, ...(isBuiltIn ? { systemBookOverride: true, custom: false } : { custom: true }), ...patch };
    const updated = [...customSittaBooks.filter(row => row.id !== bookId), nextRecord];
    setCustomSittaBooks(updated);
    await saveData(STORAGE.customSittaBooks, updated);
    return updated;
  }

  async function deleteSittaBook(book) {
    if (book?.systemBook) {
      if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د اصلي حدیثي کتابونو پټول یوازې ستر اډمین کولای شي.'); return; }
      Alert.alert('د حدیثي کتاب پټول', `«${book.name}» له ګډ لېست څخه پټ شي؟ د کتاب بابونه، حدیثونه او فایلونه به نه حذف کېږي.`, [
        { text: 'نه', style: 'cancel' },
        { text: 'هو، پټ یې کړه', style: 'destructive', onPress: () => saveSittaBookAdminRecord(book.id, { hidden: true }) }
      ]);
      return;
    }
    if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د حدیثي کتاب حذف یا پټول یوازې ستر اډمین کولای شي.'); return; }
    Alert.alert('د حدیثي کتاب پټول', `«${book.name}» له لېسته پټ شي؟ د کتاب اصلي معلومات او رسنۍ به خوندي پاتې شي.`, [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، پټ یې کړه', style: 'destructive', onPress: async () => {
        const updated = customSittaBooks.map(row => row.id === book.id ? { ...row, hidden: true } : row);
        setCustomSittaBooks(updated); await saveData(STORAGE.customSittaBooks, updated);
      } }
    ]);
  }

  function getSittaKitabDisplayName(book, storageTitle) {
    const override = getSittaBookAdminRecord(book?.id);
    return override.kitabNames?.[storageTitle] || storageTitle;
  }

  async function renameSittaKitab(book, oldTitle, newTitle) {
    if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د حدیثي کتابونو د داخلي فولډرونو نوم بدلول یوازې ستر اډمین کولای شي.'); return; }
    const name = String(newTitle || '').trim();
    if (!name) { Alert.alert('خبرتیا', 'نوی نوم ولیکئ.'); return; }
    const currentTitles = getSittaKitabTitles(book).map(title => getSittaKitabDisplayName(book, title));
    if (currentTitles.some(title => title === name && title !== getSittaKitabDisplayName(book, oldTitle))) { Alert.alert('خبرتیا', 'دا نوم له مخکې شته.'); return; }
    const override = getSittaBookAdminRecord(book.id);
    await saveSittaBookAdminRecord(book.id, { kitabNames: { ...(override.kitabNames || {}), [oldTitle]: name } });
    setEditingSittaKitabOriginal(''); setEditingSittaKitabName('');
  }

  async function hideSittaKitab(book, storageTitle) {
    if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د داخلي فولډر پټول یوازې ستر اډمین کولای شي.'); return; }
    Alert.alert('د کتاب داخلي فولډر پټول', `«${getSittaKitabDisplayName(book, storageTitle)}» له لېسته پټ شي؟ د دې فولډر حدیثونه او فایلونه به خوندي پاتې شي.`, [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، پټ یې کړه', style: 'destructive', onPress: async () => {
        const override = getSittaBookAdminRecord(book.id);
        await saveSittaBookAdminRecord(book.id, { hiddenKitabs: [...new Set([...(override.hiddenKitabs || []), storageTitle])] });
      } }
    ]);
  }

  async function moveSittaKitab(book, storageTitle, direction) {
    if (cloudflareRole !== 'superadmin') return;
    const titles = getSittaKitabTitles(book);
    const index = titles.indexOf(storageTitle);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= titles.length) return;
    [titles[index], titles[nextIndex]] = [titles[nextIndex], titles[index]];
    const override = getSittaBookAdminRecord(book.id);
    await saveSittaBookAdminRecord(book.id, { kitabOrder: titles });
  }

  async function addCustomSittaBook() {
    if (!requireCloudflarePermission('createContent', 'د نوي حدیثي کتاب د جوړولو اجازه نه لرئ.')) return;
    const name = newSittaBookName.trim();
    if (!name) { Alert.alert('خبرتیا', 'د حدیثي کتاب نوم ولیکئ.'); return; }
    const kitabs = newSittaBookKitabs.split(/[\n،,;]+/).map(x => x.trim()).filter(Boolean);
    const book = { id: `custom-hadith-${Date.now()}`, name, author: newSittaBookAuthor.trim() || 'مؤلف نه دی ثبت شوی', collection: sittaCollection === 'all' ? 'general' : sittaCollection, custom: true, kitabs };
    const updated = [book, ...customSittaBooks];
    setCustomSittaBooks(updated);
    await saveData(STORAGE.customSittaBooks, updated);
    setNewSittaBookName(''); setNewSittaBookAuthor(''); setNewSittaBookKitabs('');
    Alert.alert('بریالی شو', 'نوی حدیثي کتاب جوړ شو.');
  }

  async function copySittaBook(book) {
    if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د اصلي حدیثي کتابونو کاپي کول یوازې ستر اډمین کولای شي.'); return; }
    if (!book?.id) return;
    const copyId = `custom-hadith-copy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const siblings = getSittaBooksForCollection(book.collection === 'mishkat' ? 'mishkat' : 'kutubTisah').map(row => row.name);
    const copiedBook = { ...JSON.parse(JSON.stringify(book)), id: copyId, name: makeCopyName(book.name, siblings), custom: true, collection: book.collection, kitabs: [...getSittaKitabTitles(book)] };
    const dataCopy = JSON.parse(JSON.stringify(sittaData?.[book.id] || {}));
    const reIdMedia = record => {
      const clone = { ...record };
      for (const kind of ['audio', 'pdf']) {
        const filesKey = `${kind}Files`;
        if (Array.isArray(clone[filesKey])) clone[filesKey] = clone[filesKey].map(file => ({ ...file, id: `copy-media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }));
        clone[kind] = clone[filesKey]?.[0]?.uri || clone[kind] || '';
      }
      return clone;
    };
    if (dataCopy.__bookMedia) dataCopy.__bookMedia = reIdMedia(dataCopy.__bookMedia);
    if (dataCopy.__kitabMedia) Object.keys(dataCopy.__kitabMedia).forEach(key => { dataCopy.__kitabMedia[key] = reIdMedia(dataCopy.__kitabMedia[key]); });
    Object.keys(dataCopy).filter(key => !key.startsWith('__')).forEach(kitab => {
      dataCopy[kitab] = (dataCopy[kitab] || []).map(bab => {
        const clonedBab = reIdMedia({ ...bab, id: `copy-bab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
        clonedBab.hadithNumbers = (bab.hadithNumbers || []).map(raw => reIdMedia(typeof raw === 'object' ? { ...raw } : { number: raw }));
        return clonedBab;
      });
    });
    const updatedCustom = [copiedBook, ...customSittaBooks];
    setCustomSittaBooks(updatedCustom);
    await saveData(STORAGE.customSittaBooks, updatedCustom);
    await saveSittaData({ ...sittaData, [copyId]: dataCopy }, 'createContent');
    Alert.alert('کاپي جوړه شوه', `«${book.name}» د «${copiedBook.name}» په نوم کاپي شو؛ کتابونه، بابونه او فایلونه یې هم نقل شول.`);
  }

  async function saveSittaBookRename(book) {
    const newName = editingSittaBookName.trim();
    if (!newName) { Alert.alert('خبرتیا', 'نوی نوم ولیکئ.'); return; }
    if (book.systemBook) {
      if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د اصلي حدیثي کتاب نوم یوازې ستر اډمین بدلولای شي.'); return; }
      const siblings = getSittaBooksForCollection(sittaCollection).filter(row => row.id !== book.id);
      if (siblings.some(row => row.name === newName)) { Alert.alert('خبرتیا', 'دا نوم له مخکې شته.'); return; }
      await saveSittaBookAdminRecord(book.id, { name: newName });
    } else {
      if (cloudflareRole !== 'superadmin') { Alert.alert('اجازه نشته', 'د حدیثي کتاب نوم یوازې ستر اډمین بدلولای شي.'); return; }
      if (customSittaBooks.some(row => row.id !== book.id && row.name === newName && row.collection === book.collection)) { Alert.alert('خبرتیا', 'دا نوم په همدې ټولګه کې له مخکې شته.'); return; }
      const updated = customSittaBooks.map(row => row.id === book.id ? { ...row, name: newName } : row);
      setCustomSittaBooks(updated); await saveData(STORAGE.customSittaBooks, updated);
    }
    setEditingSittaBookId(''); setEditingSittaBookName('');
  }

  function getSittaKitabTitles(book) {
    if (!book) return [];
    const sourceTitles = book.custom ? (Array.isArray(book.kitabs) ? book.kitabs : [])
      : (book.id === 'mishkat' ? MISHKAT_KITAB_TITLES : (SIHAH_SITTA_KITAB_TITLES[book.id] || []));
    const override = getSittaBookAdminRecord(book.id);
    const hidden = override.hiddenKitabs || [];
    const visible = sourceTitles.filter(title => !hidden.includes(title));
    const savedOrder = Array.isArray(override.kitabOrder) ? override.kitabOrder : [];
    return visible.sort((a, b) => {
      const ai = savedOrder.indexOf(a), bi = savedOrder.indexOf(b);
      if (ai < 0 && bi < 0) return sourceTitles.indexOf(a) - sourceTitles.indexOf(b);
      if (ai < 0) return 1;
      if (bi < 0) return -1;
      return ai - bi;
    });
  }

  async function addGlobalItem() {
    if (editingGlobalItemId ? !requireCloudflarePermission('editContent', 'د موجودو موادو د اصلاح اجازه نه لرئ.') : !requireCloudflarePermission('createContent', 'د نویو موادو د ثبت اجازه نه لرئ.')) return;
    // Never silently save a new lesson as a local-only record when the Cloudflare session is missing.
    if (!auth.currentUser) {
      Alert.alert('Cloudflare حساب وصل نه دی', 'نوی درس یوازې هغه وخت ثبتېږي چې اداري حساب مو Cloudflare سره وصل وي. مهرباني وکړئ بیا ننوځئ او وروسته اپلوډ وکړئ.');
      return;
    }
    if (cloudflareUser && cloudflareRole === 'sectionAdmin' && !uploaderCanUseFolder(selectedSection, selectedFolder)) {
      Alert.alert('اجازه نشته', 'تاسو یوازې خپلې ټاکل شوې علمي برخې کې درس ثبتولای شئ.');
      return;
    }
    if (cloudflareUser && editingGlobalItemId && !hasPermission('editContent')) {
      Alert.alert('اجازه نشته', 'ستاسو حساب د موجود درس د اصلاح اجازه نه لري.');
      return;
    }
    const savedAsQuran = quranMode;
    const parsedPageMap = savedAsQuran ? parseQuranPageMap(formPageMap) : [];
    const enteredPageMapParts = String(formPageMap || '').split(/[;،,\n]+/).filter(part => part.trim());
    if (savedAsQuran && enteredPageMapParts.length && parsedPageMap.length !== enteredPageMapParts.length) {
      Alert.alert('د مخونو نقشه ناسمه ده', 'مهرباني وکړئ دا بڼه وکاروئ: 2:1-5=2; 2:6-10=3. لومړۍ شمېره سورت، منځنۍ د آیتونو حدود او وروستۍ شمېره د PDF مخ دی.');
      return;
    }
    const parsedAudioMap = savedAsQuran ? parseQuranAudioMap(formAudioMap) : [];
    const enteredAudioMapParts = String(formAudioMap || '').split(/[;،,\n]+/).filter(part => part.trim());
    if (savedAsQuran && enteredAudioMapParts.length && parsedAudioMap.length !== enteredAudioMapParts.length) {
      Alert.alert('د آډیو وختونو نقشه ناسمه ده', 'دا بڼه وکاروئ: 2:15=16:20; 2:16=17:45. لومړی سورت:آیت او بیا د آډیو د پیل وخت (دقیقې:ثانیې).');
      return;
    }
    const inferredFileTitle = formAudioTracks[0]?.name || ((formPDF || formVideo) ? String(formDescription || '').trim() : '') || formAttachments[0]?.name || '';
    const existingForTitle = editingGlobalItemId ? globalItems.find(item => item.id === editingGlobalItemId) : null;
    const sameFolderItems = globalItems.filter(item => item.id !== editingGlobalItemId && item.section === selectedSection && item.folder === selectedFolder && (item.folderParent || '') === (formFolderParentChoice || '') && (item.scholar || '') === (formScholar || existingForTitle?.scholar || ''));
    const automaticTitle = `بیان ${String(sameFolderItems.length + 1).padStart(3, '0')}`;
    // د اصلاح پر مهال تش نوم پخوانی نوم ساتي؛ د نوي درس لپاره تش نوم اتومات شمېره اخلي.
    const effectiveFormTitle = String(formTitle || '').trim() || inferredFileTitle || existingForTitle?.title || automaticTitle;
    if (!quranMode && formFolderParentChoice && !selectedFolder) {
      Alert.alert('فولډر وټاکئ', 'د ټاکلي اصلي فولډر له لېست څخه یو فرعي فولډر هم وټاکئ.');
      return;
    }
    const audioStartRaw = String(formAudioStartSeconds || '').trim();
    let parsedOptionalAudioStart = null;
    if (audioStartRaw) {
      const timeParts = audioStartRaw.split(':');
      parsedOptionalAudioStart = timeParts.length === 2
        ? Number(timeParts[0]) * 60 + Number(timeParts[1])
        : Number(audioStartRaw);
      if (!Number.isFinite(parsedOptionalAudioStart) || parsedOptionalAudioStart < 0 || (timeParts.length === 2 && (!/^\d+$/.test(timeParts[0]) || !/^\d{1,2}$/.test(timeParts[1]) || Number(timeParts[1]) > 59))) {
        Alert.alert('ناسم د آډیو وخت', 'وخت په ثانیو یا د دقیقې:ثانیې په بڼه ولیکئ؛ لکه 95 یا 01:35.');
        return;
      }
    }
    const parsedOptionalAudioEnd = parseOptionalSharedAudioStart(formAudioEndSeconds);
    if (Number.isNaN(parsedOptionalAudioEnd) || (parsedOptionalAudioEnd != null && parsedOptionalAudioEnd <= (parsedOptionalAudioStart ?? 0))) {
      Alert.alert(t('ناسم د آډیو پای وخت'), t('د آډیو پای وخت باید د پیل له وخت څخه وروسته وي.'));
      return;
    }
    const pdfPageRaw = String(formPdfPage || '').trim();
    const parsedOptionalPdfPage = pdfPageRaw ? Number(pdfPageRaw) : null;
    if (pdfPageRaw && (!Number.isInteger(parsedOptionalPdfPage) || parsedOptionalPdfPage < 1)) {
      Alert.alert('ناسم PDF مخ', 'د PDF مخ باید مثبت بشپړ عدد وي، لکه 12.');
      return;
    }
    const linkedAudioRaw = String(formLinkedAudioStartSeconds || '').trim();
    const linkedAudioParts = linkedAudioRaw.split(':');
    const parsedLinkedAudioStart = linkedAudioRaw ? (linkedAudioParts.length === 2 ? Number(linkedAudioParts[0]) * 60 + Number(linkedAudioParts[1]) : Number(linkedAudioRaw)) : null;
    if (linkedAudioRaw && (!Number.isFinite(parsedLinkedAudioStart) || parsedLinkedAudioStart < 0 || (linkedAudioParts.length === 2 && (!/^\d+$/.test(linkedAudioParts[0]) || !/^\d{1,2}$/.test(linkedAudioParts[1]) || Number(linkedAudioParts[1]) > 59)))) {
      Alert.alert('ناسم آډیو وخت', 'د تړلي فایل وخت په ثانیو یا دقیقې:ثانیې ولیکئ؛ لکه 01:35.'); return;
    }
    const linkedPdfRaw = String(formLinkedPdfPage || '').trim();
    const parsedLinkedPdfPage = linkedPdfRaw ? Number(linkedPdfRaw) : null;
    if (linkedPdfRaw && (!Number.isInteger(parsedLinkedPdfPage) || parsedLinkedPdfPage < 1)) {
      Alert.alert('ناسم PDF مخ', 'د تړلي PDF مخ باید مثبت عدد وي.'); return;
    }

    const parsedSharedResourceSettings = {};
    for (const resourceId of formSharedResourceIds) {
      const setting = formSharedResourceSettings[resourceId] || {};
      const audioStartSeconds = parseOptionalSharedAudioStart(setting.audioStartSeconds);
      const audioEndSeconds = parseOptionalSharedAudioStart(setting.audioEndSeconds);
      const pdfPageRaw = String(setting.pdfPage || '').trim();
      const pdfPage = pdfPageRaw ? Number(pdfPageRaw) : null;
      const pdfEndPageRaw = String(setting.pdfEndPage || '').trim();
      const pdfEndPage = pdfEndPageRaw ? Number(pdfEndPageRaw) : null;
      const resource = sharedResources.find(row => row.id === resourceId);
      if (Number.isNaN(audioStartSeconds) || Number.isNaN(audioEndSeconds) || (audioStartSeconds != null && audioEndSeconds != null && audioEndSeconds <= audioStartSeconds)) { Alert.alert('ناسم آډیو وخت', `د «${resource?.title || 'فایل'}» د پیل او پای وختونه سم وټاکئ؛ پای باید له پیل وروسته وي.`); return; }
      if (pdfPageRaw && (!Number.isInteger(pdfPage) || pdfPage < 1)) { Alert.alert('ناسم PDF مخ', `د «${resource?.title || 'فایل'}» د PDF مخ مثبته شمېره ولیکئ.`); return; }
      if (pdfEndPageRaw && (!Number.isInteger(pdfEndPage) || pdfEndPage < 1 || (pdfPage != null && pdfEndPage < pdfPage))) { Alert.alert('ناسم PDF مخ', `د «${resource?.title || 'فایل'}» پای مخ باید د پیل له مخ سره برابر یا ترې وروسته وي.`); return; }
      parsedSharedResourceSettings[resourceId] = {
        audioStartSeconds, audioEndSeconds, pdfPage, pdfEndPage,
        displayTitle: String(setting.displayTitle || '').trim()
      };
    }

    if (screen === 'arabicBookEditor') {
      const existingBook = editingGlobalItemId ? globalItems.find(item => item.id === editingGlobalItemId) : null;
      if (cloudflareRole === 'uploader' && existingBook) {
        Alert.alert('اجازه نشته', 'اپلوډر یوازې نوی درس/کتاب سپارلی شي؛ د موجودو خپرو شویو موادو سمون د لوی مدیر کار دی.');
        return;
      }
      const book = {
        ...(existingBook || {}),
        id: existingBook?.id || `arabic-book-${Date.now()}`, 
        title: effectiveFormTitle,
        description: formDescription,
        scholar: formScholar.trim(),
        source: formSource.trim(),
        permission: formPermission.trim(),
        pdf: formPDF,
        pdfName: formPDFName || effectiveFormTitle,
        pdfCoverUri: formPDFCoverUri,
        audio: formAudio,
        audioTracks: formAudioTracks.length ? formAudioTracks : (formAudio ? [{ id: `audio-${Date.now()}`, name: 'آډیو', uri: formAudio }] : []),
        attachments: formAttachments,
        sharedResourceIds: [...new Set(formSharedResourceIds)],
        sharedResourceSettings: parsedSharedResourceSettings,
        audioStartSeconds: parsedOptionalAudioStart,
        pdfPage: parsedOptionalPdfPage,
        section: selectedSection,
        folder: selectedFolder,
        folderParent: formFolderParentChoice || '',
        resourceType: 'arabicAcademicBook',
        createdAt: existingBook?.createdAt || new Date().toISOString()
      };
      let bookToSave = book;
      if (auth.currentUser && hasPermission('createContent')) {
        try { bookToSave = await uploadLessonMedia(book); }
        catch (error) { Alert.alert('اپلوډ ناکام شو', error.message || 'د کتاب فایلونه پورته نه شول.'); return; }
      }
      const updatedBooks = existingBook ? globalItems.map(item => item.id === existingBook.id ? bookToSave : item) : [bookToSave, ...globalItems];
      await saveGlobalItems(updatedBooks);
      setEditingGlobalItemId('');
      clearForm();
      setScreen('sectionFolder');
      if (auth.currentUser && hasPermission('createContent')) Alert.alert('کتاب ثبت شو', 'فایلونه د اډمین د وروستي تایید په تمه دي.');
      return;
    }

    const existingItem = editingGlobalItemId ? globalItems.find(item => item.id === editingGlobalItemId) : null;
    if (existingItem && !hasPermission('editContent')) {
      Alert.alert('اجازه نشته', 'ستاسو حساب د موجودو خپرو شویو موادو د اصلاح اجازه نه لري.');
      return;
    }
    const linkedAudioMaterial = formLinkedAudioMaterialId
      ? getLessonLinkableAudioMaterials().find(row => row.id === formLinkedAudioMaterialId)
      : null;
    const linkedPdfMaterial = formLinkedPdfMaterialId
      ? getLessonLinkablePdfMaterials().find(row => row.id === formLinkedPdfMaterialId)
      : null;
    if ((formLinkedAudioMaterialId && !linkedAudioMaterial) || (formLinkedPdfMaterialId && !linkedPdfMaterial)) {
      Alert.alert('عمومي مواد ونه موندل شول', 'د آډیو یا PDF سرچینه له ټاکلي فولډر څخه بیا وټاکئ.');
      return;
    }


    const newItem = {
      ...(existingItem || {}),
      id: existingItem?.id || Date.now().toString(),
      title: effectiveFormTitle,
      description: formDescription,
      text: formText,
      audio: formAudioTracks[0]?.uri || formAudio,
      audioTracks: formAudioTracks.length ? formAudioTracks : (formAudio ? [{ id: `audio-${Date.now()}`, name: 'آډیو', uri: formAudio }] : []),
      attachments: formAttachments,
      pdf: formPDF,
      pdfName: formPDFName || effectiveFormTitle,
      pdfCoverUri: formPDFCoverUri || existingItem?.pdfCoverUri || '',
      pdfSize: formPDFSize || existingItem?.pdfSize || 0,
      video: formVideo,
      audioStartSeconds: parsedOptionalAudioStart,
      audioEndSeconds: parsedOptionalAudioEnd,
      pdfPage: parsedOptionalPdfPage,
      linkedGeneralMaterialId: linkedAudioMaterial?.sourceId || formLinkedPdfMaterialId || '',
      linkedAudioMaterialId: linkedAudioMaterial?.sourceId || '',
      linkedAudioTrackId: linkedAudioMaterial?.trackId || '',
      linkedPdfMaterialId: formLinkedPdfMaterialId || '',
      linkedAudioStartSeconds: parsedLinkedAudioStart,
      linkedPdfPage: parsedLinkedPdfPage,
      sharedResourceIds: [...new Set(formSharedResourceIds)],
      sharedResourceSettings: parsedSharedResourceSettings,
      scholar: formScholar.trim() || existingItem?.scholar || '',
      scholarTaxonomyPath: getScholarTaxonomyPath(formScholar.trim() || existingItem?.scholar || '', quranMode ? 'قرآن کریم او علوم القرآن' : selectedSection, quranMode ? 'قرآن کریم' : (formFolderParentChoice || selectedFolder), formFolderParentChoice ? selectedFolder : ''),
      language: formLanguage,
      madhhab: formMadhhab.trim(),
      resourceCategory: formResourceType,
      source: formSource.trim(),
      permission: formPermission.trim(),
      section: quranMode ? 'قرآن کریم او علوم القرآن' : selectedSection,
      folder: quranMode ? 'قرآن کریم' : selectedFolder,
      folderParent: quranMode ? '' : (formFolderParentChoice || ''),
      isGeneralMaterial: !!generalMaterialsScope || !!existingItem?.isGeneralMaterial,
      generalScope: generalMaterialsScope || existingItem?.generalScope || '',
      generalParentFolder: generalMaterialsScope === 'subfolder' ? (formFolderParentChoice || selectedFolderParent || '') : '',
      level: canonicalLearningLevel(formLevel),
      surah: quranMode ? formSurah.trim() : '',
      ayah: quranMode ? formAyah.trim() : '',
      pageMap: parsedPageMap,
      audioMap: parsedAudioMap,
      resourceType: quranMode ? 'quran' : formResourceType,
      academicQuran: !!selectedAcademicType,
      academicType: selectedAcademicType || '',
      academicSurahNumber: selectedAcademicType && selectedAcademicSurah ? selectedAcademicSurah.number : '',
      academicSurahName: selectedAcademicType && selectedAcademicSurah ? selectedAcademicSurah.name : '',
      academicAyahNumber: selectedAcademicType ? selectedAcademicAyah : '',
      bookId: selectedAcademicBook?.id || '',
      createdAt: existingItem?.createdAt || new Date().toISOString()
    };

    const isPublicNumbered = row => row && !row.isPrivate && !row.isPremium && !row.premiumOnly && !row.premiumCourseId && !row.premiumLessonId && row.accessType !== 'private' && row.visibility !== 'private' && !row.isGeneralMaterial && row.resourceType !== 'arabicAcademicBook';
    const maxOrder = (rows, field) => rows.reduce((max, row, index) => Math.max(max, Number(row[field] ?? row.sortOrder ?? index)), -1);
    const sameSectionScope = !!existingItem && canonicalSection(existingItem.section) === canonicalSection(newItem.section);
    const sameFolderScope = sameSectionScope && String(existingItem.folder || '') === String(newItem.folder || '') && String(existingItem.folderParent || '') === String(newItem.folderParent || '');
    const sameScholarScope = sameFolderScope && String(existingItem.scholar || '') === String(newItem.scholar || '');
    const targetSectionRows = globalItems.filter(row => isPublicNumbered(row) && String(row.id) !== String(newItem.id) && canonicalSection(row.section) === canonicalSection(newItem.section));
    const targetFolderRows = targetSectionRows.filter(row => String(row.folder || '') === String(newItem.folder || '') && String(row.folderParent || '') === String(newItem.folderParent || ''));
    const targetScholarRows = targetFolderRows.filter(row => String(row.scholar || '') === String(newItem.scholar || ''));
    newItem.sectionSortOrder = sameFolderScope ? Number(existingItem.sectionSortOrder ?? existingItem.sortOrder ?? 0) : maxOrder(targetSectionRows, 'sectionSortOrder') + 1;
    newItem.folderSortOrder = sameFolderScope ? Number(existingItem.folderSortOrder ?? existingItem.sortOrder ?? 0) : maxOrder(targetFolderRows, 'folderSortOrder') + 1;
    newItem.scholarSortOrder = sameScholarScope ? Number(existingItem.scholarSortOrder ?? existingItem.sortOrder ?? 0) : maxOrder(targetScholarRows, 'scholarSortOrder') + 1;
    const requestedSequence = Number.parseInt(String(formSequenceNumber || '').trim(), 10);
    if (Number.isFinite(requestedSequence) && requestedSequence > 0) {
      newItem.sectionSortOrder = requestedSequence - 1;
      newItem.folderSortOrder = requestedSequence - 1;
      newItem.scholarSortOrder = requestedSequence - 1;
    }
    newItem.sortOrder = newItem.folderSortOrder;
    if (formReuseSourceId) newItem.reusedFromLessonId = formReuseSourceId;

    if (batchAudioAsLessons && formAudioTracks.length > 1 && !existingItem) {
      const uploadTracks = newItem.audioTracks?.length ? newItem.audioTracks : formAudioTracks;
      let separateLessons = uploadTracks.map((track, index) => ({
        ...newItem,
        id: `batch-audio-${Date.now()}-${index}-${Math.random().toString(36).slice(2,7)}`,
        title: String(track.name || '').trim() || `درس ${index + 1}`,
        audio: track.uri,
        audioTracks: [{ ...track, id: `batch-track-${Date.now()}-${index}` }],
        description: formDescription,
        section: track.batchSection || newItem.section,
        folderParent: track.batchFolderParent || newItem.folderParent,
        folder: track.batchFolder || newItem.folder,
        scholar: track.batchScholar || newItem.scholar,
        scholarTaxonomyPath: getScholarTaxonomyPath(track.batchScholar || newItem.scholar, track.batchSection || newItem.section, track.batchFolderParent || newItem.folderParent, track.batchFolder || newItem.folder),
        surah: (track.batchSurahNumber ? String(track.batchSurahNumber) : newItem.surah),
        surahNumber: (track.batchSurahNumber ? String(track.batchSurahNumber) : newItem.surah),
        surahName: track.batchSurahName || newItem.surahName || '',
        ayah: track.batchAyah || newItem.ayah,
        resourceType: (track.batchSection || newItem.section) === 'قرآن کریم او علوم القرآن' ? 'quran' : formResourceType,
        bookId: track.batchBookId || '',
        chapterName: track.batchBabName || '',
        createdAt: new Date().toISOString()
      }));
      if (auth.currentUser && hasPermission('createContent')) {
        try {
          const uploadedLessons = [];
          for (let lessonIndex = 0; lessonIndex < separateLessons.length; lessonIndex++) {
            setCloudflareStatus(`د ${lessonIndex + 1} / ${separateLessons.length} درسونو فایل پورته کېږي: ${separateLessons[lessonIndex].title}`);
            try {
              const uploaded = await uploadLessonMedia(separateLessons[lessonIndex]);
              if (cloudflareRole === 'superadmin' && uploaded?._pendingLessonId) {
                await workerAdminCall('reviewPendingLesson', { lessonId: uploaded._pendingLessonId, decision: 'approve' });
              }
              uploadedLessons.push(uploaded);
            } catch (uploadError) {
              throw new Error(`${uploadedLessons.length} درسونه د آنلاین ثبت/تایید پړاو ته رسېدلي؛ د بل درس اپلوډ یا خپرول ناکام شول. ${uploadError?.message || ''}`);
            }
          }
          separateLessons = uploadedLessons.map(row => { const clean = { ...row, ...(cloudflareRole === 'superadmin' ? { cloudReviewStatus: 'approved' } : {}) }; delete clean._pendingLessonId; return clean; });
        } catch (error) {
          Alert.alert('اپلوډ ناکام شو', error.message || 'د درسونو فایلونه پورته نه شول.');
          return;
        }
      }
      const batchLocallySaved = await saveGlobalItems([...separateLessons, ...globalItems]);
      if (!batchLocallySaved) {
        Alert.alert('درسونه آنلاین د تایید په کتار کې دي', 'د درسونو آنلاین غوښتنې ثبت شوې، خو په دې موبایل کې یې دایمي محلي ثبت ناکام شو. د تایید قطار کې یې وګورئ؛ تر حل مخکې همدا فایلونه بیا مه پورته کوئ، څو نقل جوړ نه شي.');
        return;
      }
      if (cloudflareRole === 'superadmin') await syncAllPublishedLessons(true);
      if (hasPermission('editContent') && newItem.scholar && !scholarTaxonomy[newItem.scholar]) ensureScholarTaxonomy(newItem.scholar);
      if (hasPermission('editContent') && newItem.scholar) {
        if (!scholarNames.includes(newItem.scholar)) {
          const updatedScholarNames = [...scholarNames, newItem.scholar];
          setScholarNames(updatedScholarNames);
          await saveData(STORAGE.scholarNames, updatedScholarNames);
        }
        try { await syncScholarFolderFromAcademicRecord(newItem.scholar); } catch (syncError) { console.warn('Scholar folder central sync failed:', syncError?.message || syncError); }
      }
      setEditingGlobalItemId('');
      clearForm();
      if (generalMaterialsScope) setScreen('generalMaterials');
      else if (selectedAcademicBook) setScreen('arabicBookDetails');
      else if (selectedAcademicType) setScreen(selectedAcademicAyah ? 'quranAcademicAyahDetails' : 'quranAcademicAyahs');
      else setScreen(savedAsQuran ? 'quran' : 'sectionFolder');
      Alert.alert('درسونه ثبت شول', `${separateLessons.length} آډیو فایلونه د مستقلو درسونو په توګه ثبت شول. د هر فایل نوم د درس سرلیک شو.`);
      return;
    }

    let pendingLessonId = '';
    if (auth.currentUser && (hasPermission('createContent') || (existingItem && hasPermission('editContent')))) {
      try {
        const uploadedItem = await uploadLessonMedia(newItem);
        pendingLessonId = uploadedItem?._pendingLessonId || '';
        delete uploadedItem._pendingLessonId;
        Object.assign(newItem, uploadedItem);
      } catch (error) {
        Alert.alert('اپلوډ ناکام شو', error.message || 'د درس فایلونه پورته نه شول.');
        return;
      }
    }

    const updatedGlobalItems = existingItem
      ? globalItems.map(item => item.id === existingItem.id ? newItem : item)
      : [newItem, ...globalItems];
    const locallySaved = await saveGlobalItems(updatedGlobalItems);
    if (!locallySaved) {
      Alert.alert('درس آنلاین د تایید په کتار کې پاتې شو', 'د درس فایلونه او د تایید غوښتنه آنلاین ثبت شوي، خو د موبایل په حافظه کې دایمي ثبت ناکام شو. د تایید قطار وګورئ او تر حل مخکې درس بیا مه پورته کوئ، څو دوه ځله ثبت نه شي.');
      return;
    }
    let publishedImmediately = false;
    if (!existingItem && cloudflareRole === 'superadmin' && pendingLessonId) {
      try {
        await workerAdminCall('reviewPendingLesson', { lessonId: pendingLessonId, decision: 'approve' });
        newItem.cloudReviewStatus = 'approved';
        publishedImmediately = true;
      } catch (publishError) {
        Alert.alert('درس آنلاین ثبت شو، خو خپرول ناکام شول', publishError?.message || 'درس د کتنې په کتار کې پاتې دی؛ د سرور ستونزه حل او بیا یې تایید کړئ.');
      }
    } else if (existingItem?.cloudReviewStatus === 'approved' && pendingLessonId && ['admin', 'superadmin'].includes(cloudflareRole) && hasPermission('publish')) {
      try {
        await workerAdminCall('reviewPendingLesson', { lessonId: pendingLessonId, decision: 'approve' });
        await syncAllPublishedLessons(true);
        publishedImmediately = true;
      } catch (publishError) {
        Alert.alert('اصلاحات خوندي شوې، خو لا نه دي خپرې شوې', publishError?.message || 'د سرور تایید ناکام شو؛ درس د کتنې په کتار کې پاتې دی.');
      }
    }
    if (publishedImmediately) await syncAllPublishedLessons(true);
    if (existingItem) {
      setSelectedItem(newItem);
      if (favorites.some(favorite => favorite.id === existingItem.id)) {
        await saveFavorites(favorites.map(favorite => favorite.id === existingItem.id ? { ...favorite, ...newItem } : favorite));
      }
    }
    if (hasPermission('editContent') && newItem.scholar && !scholarTaxonomy[newItem.scholar]) ensureScholarTaxonomy(newItem.scholar);
    if (hasPermission('editContent') && newItem.scholar) {
      if (!scholarNames.includes(newItem.scholar)) {
        const updatedScholarNames = [...scholarNames, newItem.scholar];
        setScholarNames(updatedScholarNames);
        await saveData(STORAGE.scholarNames, updatedScholarNames);
      }
      try { await syncScholarFolderFromAcademicRecord(newItem.scholar); } catch (syncError) { console.warn('Scholar folder central sync failed:', syncError?.message || syncError); }
    }

    setEditingGlobalItemId('');
    clearForm();
    if (generalMaterialsScope || existingItem?.isGeneralMaterial) { setScreen('generalMaterials'); }
    else if (selectedAcademicBook) { setScreen('arabicBookDetails'); }
    else if (selectedAcademicType) { setScreen(selectedAcademicAyah ? 'quranAcademicAyahDetails' : 'quranAcademicAyahs'); }
    else { setScreen(savedAsQuran ? 'quran' : 'sectionFolder'); }
    if (auth.currentUser && hasPermission('createContent')) {
      if (publishedImmediately) Alert.alert('اصلاحات خپاره شول', 'د موجود درس بدلونونه سرور ته ولېږدول شول او د کاروونکو په کتابتون کې به تر نږدې ۱۵ ثانیو پورې تازه شي.');
      else if (!(existingItem?.cloudReviewStatus === 'approved' && pendingLessonId && ['admin', 'superadmin'].includes(cloudflareRole) && hasPermission('publish'))) Alert.alert('درس ثبت شو', 'فایلونه آنلاین ته پورته شول او د اډمین د وروستي تایید په تمه دي. تر تایید مخکې عامو کاروونکو ته نه ښکاري.');
    }
  }

  
  async function saveBatchLessonNames() {
    if (!requireCloudflarePermission('editContent', 'د درسونو د نومونو د اصلاح اجازه نه لرئ.')) return;
    const rows = (visibleFolderItems || []).filter(item => item && item.resourceType !== 'arabicAcademicBook');
    const names = String(batchLessonNamesText || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (!rows.length) { Alert.alert('خبرتیا', 'په دې فولډر کې د نوم بدلولو لپاره درسونه نشته.'); return; }
    if (names.length !== rows.length) {
      Alert.alert('د نومونو شمېر ناسم دی', `په دې فولډر کې ${rows.length} درسونه دي؛ همدومره نومونه، هر نوم په جلا کرښه، ولیکئ.`);
      return;
    }
    const nameById = new Map(rows.map((item, index) => [String(item.id), names[index]]));
    const updated = globalItems.map(item => nameById.has(String(item.id)) ? { ...item, title: nameById.get(String(item.id)) } : item);
    await saveGlobalItems(updated);
    setBatchLessonNamesText('');
    setShowBatchLessonRename(false);
    Alert.alert('بشپړ شو', `د ${rows.length} درسونو نومونه اصلاح شول.`);
  }

async function deleteGlobalItem(id) {
    if (!requireCloudflarePermission('deleteContent', 'د درسونو او فایلونو د حذف اجازه نه لرئ.')) return;
    Alert.alert('د درس حذف', 'دا درس به د کاروونکو له عام لېست څخه لرې او د اډمین د بېرته راګرځولو لپاره په حذف شوو درسونو کې خوندي شي. آډیو فایلونه به لا نه حذف کېږي.', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، حذف یې کړه', style: 'destructive', onPress: async () => {
        try {
          await workerAdminCall('softDeletePublishedLesson', { lessonId: String(id) });
          const remaining = globalItems.filter(item => String(item.id) !== String(id));
          await saveGlobalItems(remaining);
          const removed = globalItems.filter(item => String(item.id) === String(id));
          await removeOfflineFilesForRemovedLessons(removed, remaining);
          Alert.alert('حذف شو', 'درس د کاروونکو له آنلاین کتابتون څخه لرې شو؛ اډمین یې بېرته راګرځولای شي.');
        } catch (error) {
          Alert.alert('حذف ونه شو', error?.message || 'د درس حذف ناکام شو. که دا پخوانی یوازې محلي درس وي، د سرور خپور شوی ریکارډ نه لري.');
        }
      }}
    ]);
  }

  async function loadDeletedLessons() {
    if (!requireCloudflarePermission('deleteContent', 'د حذف شوو درسونو د کتلو اجازه نه لرئ.')) return;
    try {
      setDeletedLessonsBusy(true);
      const result = await workerAdminCall('listDeletedLessons');
      setDeletedLessons(Array.isArray(result.items) ? result.items : []);
      setScreen('deletedLessons');
    } catch (error) { Alert.alert('ستونزه', error?.message || 'د حذف شوو درسونو لېست ترلاسه نه شو.'); }
    finally { setDeletedLessonsBusy(false); }
  }

  async function permanentlyDeleteLesson(id) {
    const row = deletedLessons.find(item => String(item.id) === String(id));
    Alert.alert(t('تل لپاره حذف'), `«${row?.item?.title || id}» به د حذف شوو درسونو له لېسته هم پاک شي. دا عمل بېرته نه راګرځي. شریک شوي فایلونه به یوازې هغه وخت وساتل شي چې بل درس یې کاروي.`, [
      { text: 'لغوه', style: 'cancel' },
      { text: t('تل لپاره حذف'), style: 'destructive', onPress: async () => {
        try {
          setDeletedLessonsBusy(true);
          await workerAdminCall('hardDeleteDeletedLesson', { lessonId: String(id) });
          const result = await workerAdminCall('listDeletedLessons');
          setDeletedLessons(Array.isArray(result.items) ? result.items : []);
          Alert.alert(t('تل لپاره حذف'), 'درس او هغه ځانګړي فایلونه چې بل درس یې نه کاروي، له سرور څخه پاک شول.');
        } catch (error) { Alert.alert('حذف ناکام شو', error?.message || 'درس تل لپاره حذف نه شو.'); }
        finally { setDeletedLessonsBusy(false); }
      }}
    ]);
  }

  async function restoreDeletedLesson(id) {
    try {
      setDeletedLessonsBusy(true);
      await workerAdminCall('restoreDeletedLesson', { lessonId: String(id) });
      const result = await workerAdminCall('listDeletedLessons');
      setDeletedLessons(Array.isArray(result.items) ? result.items : []);
      await syncAllPublishedLessons(true);
      Alert.alert('بېرته راوګرځېد', 'درس بېرته د کاروونکو په عام کتابتون کې خپور شو.');
    } catch (error) { Alert.alert('بېرته راوستل ونه شول', error?.message || 'درس بېرته خپور نه شو.'); }
    finally { setDeletedLessonsBusy(false); }
  }

  // ==================================================
  // 20 - د خوښې درسونه
  // ==================================================

  function isFavorite(id) {
    return favorites.some(item => item.id === id);
  }

  async function toggleFavorite(item) {
    if (!item?.id) return;

    let updated;

    if (isFavorite(item.id)) {
      updated = favorites.filter(
        favorite => favorite.id !== item.id
      );
    } else {
      updated = [
        ...favorites,
        {
          ...item,
          savedAt: new Date().toISOString()
        }
      ];
    }

    await saveFavorites(updated);
  }

  // ==================================================
  // 20.1 - پرمختللی آډیو پلیر او د نقطو نښه کول
  // ==================================================

  function getAudioQueue(anchorItem = audioItemRef.current || selectedItem) {
    const baseId = String(anchorItem?.id || '').split('::')[0];
    const anchor = globalItems.find(row => String(row.id) === baseId) || anchorItem;
    const isPublic = item => item && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId && !item.premiumLessonId && item.accessType !== 'private' && item.visibility !== 'private' && item.courseAccess !== 'private' && !item.isGeneralMaterial;
    let orderedRows = globalItems.map((item, index) => ({ item, index })).filter(({ item }) => isPublic(item));
    if (anchor?.section && anchor?.folder) {
      orderedRows = orderedRows.filter(({ item }) => canonicalSection(item.section) === canonicalSection(anchor.section) && String(item.folder || '') === String(anchor.folder || '') && String(item.folderParent || '') === String(anchor.folderParent || ''));
      orderedRows.sort((a, b) => {
        const av = a.item.folderSortOrder ?? a.item.sortOrder;
        const bv = b.item.folderSortOrder ?? b.item.sortOrder;
        const ao = av !== undefined && av !== null && Number.isFinite(Number(av)) ? Number(av) : a.index;
        const bo = bv !== undefined && bv !== null && Number.isFinite(Number(bv)) ? Number(bv) : b.index;
        return ao - bo || a.index - b.index;
      });
    } else {
      orderedRows.sort((a, b) => {
        const av = a.item.sortOrder;
        const bv = b.item.sortOrder;
        const ao = av !== undefined && av !== null && Number.isFinite(Number(av)) ? Number(av) : a.index;
        const bo = bv !== undefined && bv !== null && Number.isFinite(Number(bv)) ? Number(bv) : b.index;
        return ao - bo || a.index - b.index;
      });
    }
    return orderedRows.flatMap(({ item }) => {
      const tracks = Array.isArray(item.audioTracks) && item.audioTracks.length
        ? item.audioTracks
        : (item.audio ? [{ id: 'main', name: item.title || 'آډیو', uri: item.audio }] : []);
      return tracks.filter(track => !!track?.uri).map((track, index) => ({
        ...item,
        id: tracks.length > 1 || track.id !== 'main' ? `${item.id}::${track.id || index}` : item.id,
        title: tracks.length > 1 ? `${item.title} – ${track.name || `کلیپ ${index + 1}`}` : item.title,
        audio: track.uri,
        audioTrackName: track.name || '',
        approvedAudioFilename: track.approvedName || track.name || '',
        audioCoverUri: track.coverUri || item.audioCoverUri || ''
      }));
    });
  }

  async function persistAudioProgress(item, positionMillis) {
    if (!item?.id) return;
    try {
      const resourceId = item.progressKey || String(item.id).split('::')[0];
      const progress = {
        resourceId, title: item.title || '', uri: item.audio,
        positionMillis: Math.max(0, Math.floor(positionMillis || 0)),
        updatedAt: new Date().toISOString()
      };
      const raw = await getLocalStorageRaw(STORAGE.audioProgress);
      let saved = raw ? JSON.parse(raw) : {};
      // د زړې نسخې یو واحد progress record په map بدلوي.
      if (!saved || Array.isArray(saved) || typeof saved !== 'object') saved = {};
      if (saved.resourceId) { const legacy = saved; saved = { [legacy.resourceId]: legacy }; }
      saved[resourceId] = progress;
      saved._last = progress;
      await setLocalStorageRaw(STORAGE.audioProgress, JSON.stringify(saved));
      setResumeEntry({ ...progress, type: 'audio' });
      setAudioHistory(previous => { const next = previous.map(row => row.id === resourceId ? { ...row, lastPositionMillis: progress.positionMillis, playedAt: progress.updatedAt } : row); setLocalStorageRaw(STORAGE.audioHistory, JSON.stringify(next)).catch(() => {}); return next; });
    } catch (error) {}
  }

  function getOfflineMediaKey(remoteUri) {
    const value = String(remoteUri || '');
    const mediaMatch = value.match(/\/media\/([^/?#]+)/i);
    // د Cloudflare د یوه R2 فایل پېژندپاڼه د ټولو علمي برخو لپاره ثابته ده؛
    // نو د URL د نورو توپیرونو باوجود فایل یوازې یو ځل ساتل کېږي.
    if (!mediaMatch) return value;
    let mediaId = mediaMatch[1];
    try { mediaId = decodeURIComponent(mediaId); } catch (_) {}
    return `__mirath_media__:${mediaId}`;
  }

  async function getOfflineMediaUri(remoteUri) {
    if (!remoteUri) return null;
    try {
      const raw = await getLocalStorageRaw(STORAGE.offlineMedia);
      const saved = raw ? JSON.parse(raw) : {};
      const localUri = saved[getOfflineMediaKey(remoteUri)] || saved[remoteUri];
      if (!localUri) return null;
      const info = await FileSystem.getInfoAsync(localUri);
      return info.exists ? localUri : null;
    } catch (error) { return null; }
  }

  async function removeOfflineFilesForRemovedLessons(removedItems, remainingItems = []) {
    try {
      const collect = item => {
        const values = [];
        if (!item) return values;
        for (const key of ['audio', 'pdf', 'video', 'remotePdfUri']) if (item[key]) values.push(String(item[key]));
        for (const group of ['audioTracks', 'attachments', 'audioFiles', 'pdfFiles']) for (const file of (item[group] || [])) if (file?.uri || file?.downloadUrl) values.push(String(file.uri || file.downloadUrl));
        return values;
      };
      const remainingUris = new Set(remainingItems.flatMap(collect));
      const removedUris = new Set(removedItems.flatMap(collect).filter(uri => !remainingUris.has(uri)));
      if (!removedUris.size) return;
      const raw = await getLocalStorageRaw(STORAGE.offlineMedia);
      const saved = raw ? JSON.parse(raw) : {};
      let changed = false;
      for (const uri of removedUris) {
        const local = saved[uri];
        if (local) { try { await FileSystem.deleteAsync(local, { idempotent: true }); } catch (_) {} delete saved[uri]; changed = true; }
        const cover = saved[`${uri}::cover`];
        if (cover) { try { await FileSystem.deleteAsync(cover, { idempotent: true }); } catch (_) {} delete saved[`${uri}::cover`]; changed = true; }
      }
      if (changed) await setLocalStorageRaw(STORAGE.offlineMedia, JSON.stringify(saved));
    } catch (error) { console.warn('Offline files cleanup skipped:', error?.message || error); }
  }

  async function downloadMediaForOffline(remoteUri, displayName, mimeType, companionCoverUri = '', options = {}) {
    if (!remoteUri || !/^https?:\/\//i.test(remoteUri)) {
      Alert.alert('فایل نشته', 'دا فایل آنلاین URI نه لري؛ افلاین کاپي نه شي ډاونلوډ کېدای.');
      return null;
    }
    const silent = options?.silent === true;
    const mediaKey = getOfflineMediaKey(remoteUri);
    const activeTask = offlineDownloadTasksRef.current.get(mediaKey);
    if (activeTask) return activeTask;
    const task = (async () => {
      let destination = '';
      let tempChunk = '';
      try {
        const existingOffline = await getOfflineMediaUri(remoteUri);
        if (existingOffline && !companionCoverUri) {
          if (!silent) Alert.alert('مخکې ډاونلوډ شوی', 'دا فایل له مخکې په موبایل کې د افلاین کارونې لپاره خوندي دی.');
          return existingOffline;
        }
        const existingCoverOffline = companionCoverUri ? await getOfflineMediaUri(`${remoteUri}::cover`) : null;
        if (existingOffline && existingCoverOffline) {
          if (!silent) Alert.alert('مخکې ډاونلوډ شوی', 'آډیو او پوښ دواړه له مخکې په موبایل کې خوندي دي.');
          return existingOffline;
        }
        const directory = `${FileSystem.documentDirectory}offline-media/`;
        const dirInfo = await FileSystem.getInfoAsync(directory);
        if (!dirInfo.exists) await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
        const safeName = String(displayName || 'media-file').normalize('NFC').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(-100);
        const extension = mimeType === 'application/pdf' ? (/\.pdf$/i.test(safeName) ? '' : '.pdf') : (/\.[a-z0-9]{2,5}$/i.test(safeName) ? '' : '.mp3');
        const stableId = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, mediaKey);
        destination = `${directory}${stableId}${extension}`;
        tempChunk = `${directory}${stableId}.download-part`;
        const existingPart = await FileSystem.getInfoAsync(destination);
        let offset = existingPart.exists ? Number(existingPart.size || 0) : 0;
        const resumeRaw = await getLocalStorageRaw(STORAGE.offlineDownloadResume);
        const resumeStore = resumeRaw ? JSON.parse(resumeRaw) : {};
        const savedResume = resumeStore[mediaKey] || {};
        let totalBytes = Number(savedResume.totalBytes || 0);
        if (totalBytes > 0 && offset > totalBytes) {
          // د سرچینې فایل بدل شوی یا پخوانۍ نیمګړې کاپي ناسمه ده؛ ناسمه tail نه ورزیاتوو.
          await FileSystem.deleteAsync(destination, { idempotent: true });
          offset = 0;
          totalBytes = 0;
        }
        const chunkSize = 1024 * 1024; // هره برخه ۱ MB؛ د پرې کېدو پر مهال یوازې روانه برخه بیا غوښتل کېږي.
        const destinationPath = destination.replace(/^file:\/\//, '');

        // که اپ د وروستي chunk له لیکلو وروسته، خو د manifest له ثبت مخکې بند شوی وي، فایل بشپړ پېژنو.
        if (totalBytes > 0 && offset === totalBytes) {
          const rawOffline = await getLocalStorageRaw(STORAGE.offlineMedia);
          const offlineMap = rawOffline ? JSON.parse(rawOffline) : {};
          offlineMap[mediaKey] = destination;
          offlineMap[remoteUri] = destination;
          offlineMap[`${mediaKey}::filename`] = `${safeName}${extension}`;
          offlineMap[`${remoteUri}::filename`] = `${safeName}${extension}`;
          await setLocalStorageRaw(STORAGE.offlineMedia, JSON.stringify(offlineMap));
          delete resumeStore[mediaKey];
          await setLocalStorageRaw(STORAGE.offlineDownloadResume, JSON.stringify(resumeStore));
          return destination;
        }

        setCloudflareStatus(offset > 0 ? `ډاونلوډ له ${formatFileSize(offset)} څخه دوام کوي...` : 'فایل د افلاین کارونې لپاره ډاونلوډ کېږي...');
        setOfflineDownloadProgress({ mediaKey, name: safeName, written: offset, expected: totalBytes, percent: totalBytes > 0 ? Math.floor(offset / totalBytes * 100) : null, complete: false, resumed: offset > 0 });

        if (!existingOffline) while (totalBytes === 0 || offset < totalBytes) {
          await FileSystem.deleteAsync(tempChunk, { idempotent: true }).catch(() => {});
          const end = totalBytes > 0 ? Math.min(offset + chunkSize - 1, totalBytes - 1) : offset + chunkSize - 1;
          const chunkResult = await FileSystem.downloadAsync(remoteUri, tempChunk, { headers: { Range: `bytes=${offset}-${end}` } });
          if (!chunkResult || chunkResult.status < 200 || chunkResult.status >= 300) throw new Error(`HTTP ${chunkResult?.status || 'unknown'}`);
          const headerEntries = Object.entries(chunkResult.headers || {}).map(([key, value]) => [String(key).toLowerCase(), String(value)]);
          const responseHeaders = Object.fromEntries(headerEntries);
          const contentRange = responseHeaders['content-range'] || '';
          const rangeMatch = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
          if (chunkResult.status === 206 && rangeMatch) {
            const responseStart = Number(rangeMatch[1]);
            const responseEnd = Number(rangeMatch[2]);
            totalBytes = Number(rangeMatch[3]);
            if (responseStart !== offset || responseEnd < responseStart || responseEnd > end || !Number.isFinite(totalBytes)) throw new Error('د سرور Range ځواب ناسم دی.');
          } else if (chunkResult.status === 200 && offset === 0) {
            totalBytes = Number(responseHeaders['content-length'] || (await FileSystem.getInfoAsync(tempChunk)).size || 0);
          } else {
            throw new Error('سرور د نیمګړي فایل د دوام Range غوښتنه ونه منله؛ د فایل بشپړتیا خوندي وساتل شوه.');
          }
          const tempInfo = await FileSystem.getInfoAsync(tempChunk);
          if (!tempInfo.exists || !Number(tempInfo.size)) throw new Error('د ډاونلوډ برخه تشه ده.');
          // د فایل ټولیزه اندازه تر append مخکې خوندي کوو؛ که برېښنا د append پر مهال پرې شي، په بل ځل به offset له فایل څخه ولوستل شي.
          resumeStore[mediaKey] = { fileUri: destination, totalBytes, downloadedBytes: offset, displayName: safeName, mimeType, updatedAt: Date.now() };
          await setLocalStorageRaw(STORAGE.offlineDownloadResume, JSON.stringify(resumeStore));
          const base64Chunk = await FileSystem.readAsStringAsync(tempChunk, { encoding: FileSystem.EncodingType.Base64 });
          await ReactNativeBlobUtil.fs.appendFile(destinationPath, base64Chunk, 'base64');
          offset += Number(tempInfo.size || 0);
          await FileSystem.deleteAsync(tempChunk, { idempotent: true }).catch(() => {});
          if (totalBytes > 0 && offset > totalBytes) throw new Error('د فایل اندازه له ټاکل شوې اندازې زیاته شوه؛ ډاونلوډ ودرول شو.');
          const percent = totalBytes > 0 ? Math.min(100, Math.floor(offset / totalBytes * 100)) : null;
          setOfflineDownloadProgress({ mediaKey, name: safeName, written: offset, expected: totalBytes, percent, complete: false, resumed: offset > Number(tempInfo.size || 0) });
          resumeStore[mediaKey] = { fileUri: destination, totalBytes, downloadedBytes: offset, displayName: safeName, mimeType, updatedAt: Date.now() };
          await setLocalStorageRaw(STORAGE.offlineDownloadResume, JSON.stringify(resumeStore));
          if (chunkResult.status === 200) break; // سرور ټول فایل په یوه ځواب کې ورکړی.
          if (!tempInfo.size || tempInfo.size < chunkSize) break;
        }

        const finalUri = existingOffline || destination;
        const finalInfo = await FileSystem.getInfoAsync(finalUri);
        if (!finalInfo.exists || !Number(finalInfo.size) || (!existingOffline && totalBytes > 0 && Number(finalInfo.size) !== totalBytes)) throw new Error('فایل لا بشپړ نه دی؛ پاتې برخه به د بلې هڅې پر مهال دوام وکړي.');
        const raw = await getLocalStorageRaw(STORAGE.offlineMedia);
        const saved = raw ? JSON.parse(raw) : {};
        saved[mediaKey] = finalUri;
        saved[remoteUri] = finalUri;
        saved[`${mediaKey}::filename`] = `${safeName}${extension}`;
        saved[`${remoteUri}::filename`] = `${safeName}${extension}`;
        let offlineCoverUri = '';
        if (companionCoverUri && !existingCoverOffline) {
          try {
            const coverDestination = `${directory}${stableId}_cover.jpg`;
            if (/^https?:\/\//i.test(companionCoverUri)) {
              const coverResult = await FileSystem.downloadAsync(companionCoverUri, coverDestination);
              if (coverResult.status >= 200 && coverResult.status < 300) offlineCoverUri = coverResult.uri;
            } else {
              const coverInfo = await FileSystem.getInfoAsync(companionCoverUri);
              if (coverInfo.exists) { await FileSystem.copyAsync({ from: companionCoverUri, to: coverDestination }); offlineCoverUri = coverDestination; }
            }
            if (offlineCoverUri) saved[`${remoteUri}::cover`] = offlineCoverUri;
          } catch (coverError) { console.warn('Offline cover download skipped:', coverError?.message || coverError); }
        }
        await setLocalStorageRaw(STORAGE.offlineMedia, JSON.stringify(saved));
        delete resumeStore[mediaKey];
        await setLocalStorageRaw(STORAGE.offlineDownloadResume, JSON.stringify(resumeStore));
        setOfflineDownloadProgress({ mediaKey, name: safeName, written: totalBytes || finalInfo.size, expected: totalBytes || finalInfo.size, percent: 100, complete: true });
        setTimeout(() => setOfflineDownloadProgress(current => current?.mediaKey === mediaKey ? null : current), 2500);
        setCloudflareStatus('فایل په دې موبایل کې د افلاین کارونې لپاره خوندي شو.');
        if (!silent) Alert.alert('ډاونلوډ بشپړ شو', 'فایل بشپړ او د افلاین کارونې لپاره خوندي شو.');
        return finalUri;
      } catch (error) {
        if (tempChunk) await FileSystem.deleteAsync(tempChunk, { idempotent: true }).catch(() => {});
        console.error('Offline chunk download error:', error);
        setCloudflareStatus('ډاونلوډ ودرېد؛ نیمګړی فایل ساتل شوی. له انټرنېټ بېرته وصلېدو وروسته هماغه تڼۍ کېکاږئ.');
        if (!silent) Alert.alert('ډاونلوډ ودرېد', 'د فایل بشپړې شوې برخې په موبایل کې خوندي دي. انټرنېټ بېرته وصل کړئ او هماغه ډاونلوډ تڼۍ کېکاږئ؛ یوازې پاتې برخه به ښکته شي.');
        return null;
      }
    })();
    offlineDownloadTasksRef.current.set(mediaKey, task);
    try { return await task; } finally { offlineDownloadTasksRef.current.delete(mediaKey); }
  }

  async function downloadCurrentAudioOffline() {
    const item = audioItemRef.current;
    if (!item?.audio) return;
    const approved = String(item.approvedAudioFilename || '').trim();
    const name = approved || item.title || item.audio.split('/').pop() || 'audio.mp3';
    await downloadMediaForOffline(item.audio, name, 'audio/mpeg', item.audioCoverUri || settings.audioCoverImageUri || '');
  }

  async function downloadSelectedPdfOffline() {
    if (!selectedItem?.pdf) return;
    await downloadMediaForOffline(selectedItem.remotePdfUri || selectedItem.pdf, `${selectedItem.pdfName || selectedItem.pdfDisplayName || selectedItem.title || 'کتاب'}.pdf`, 'application/pdf', selectedItem.pdfCoverUri || '');
  }

  async function downloadLessonAudioOffline(item) {
    if (!item || item.isPrivate || item.isPremium || item.premiumOnly) {
      Alert.alert('خصوصي درس', 'دا درس د عام آف‌لاین ډاونلوډ برخه نه ده.');
      return;
    }
    const tracks = Array.isArray(item.audioTracks) && item.audioTracks.length
      ? item.audioTracks.filter(track => track?.uri || track?.downloadUrl || track?.mediaId).map(track => ({ uri: track.uri || track.downloadUrl || (track.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(track.mediaId)}` : ''), name: track.name || item.title || 'آډیو' }))
      : [{ uri: item.audio || (item.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.audioMediaId)}` : ''), name: item.audioFilename || item.title || 'آډیو' }];
    const available = tracks.filter(track => track.uri);
    if (!available.length) { Alert.alert('آډیو نشته', 'د دې درس لپاره د ډاونلوډ وړ آډیو فایل نشته.'); return; }
    for (let i = 0; i < available.length; i++) await downloadMediaForOffline(available[i].uri, `${String(i + 1).padStart(2, '0')}-${available[i].name}.mp3`, 'audio/mpeg');
  }

  async function downloadLessonPdfOffline(item) {
    if (!item || item.isPrivate || item.isPremium || item.premiumOnly) {
      Alert.alert('خصوصي درس', 'دا PDF د عام آف‌لاین ډاونلوډ برخه نه ده.');
      return;
    }
    const uri = item.remotePdfUri || item.pdf || item.pdfUrl;
    if (!uri) { Alert.alert('PDF نشته', 'د دې درس لپاره د ډاونلوډ وړ PDF فایل نشته.'); return; }
    const name = item.pdfName || item.pdfDisplayName || item.title || 'کتاب';
    await downloadMediaForOffline(uri, `${name}.pdf`, 'application/pdf', item.pdfCoverUri || '');
  }

  async function downloadAllPublicAudioOffline() {
    if (bulkDownloadBusy) return;
    const candidates = [];
    const seen = new Set();
    for (const item of globalItems) {
      if (!item || item.isPrivate || item.isPremium || item.premiumOnly || item.premiumCourseId || item.premiumLessonId || item.accessType === 'private' || item.visibility === 'private' || item.courseAccess === 'private' || item.isGeneralMaterial) continue;
      const tracks = Array.isArray(item.audioTracks) && item.audioTracks.length
        ? item.audioTracks.map((track, index) => ({ uri: track?.uri || track?.downloadUrl || (track?.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(track.mediaId)}` : ''), name: track?.name || `${item.title || 'درس'} - آډیو ${index + 1}` }))
        : [{ uri: item.audio || (item.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.audioMediaId)}` : ''), name: item.audioFilename || item.title || 'آډیو' }];
      for (const track of tracks) if (track.uri && /^https?:\/\//i.test(track.uri) && !seen.has(track.uri)) { seen.add(track.uri); candidates.push({ ...track, title: item.title || track.name }); }
    }
    if (!candidates.length) { Alert.alert('آډیو نشته', 'د عام آف‌لاین ډاونلوډ لپاره آډیو درسونه ونه موندل شول.'); return; }
    Alert.alert('د ټولو عامو آډیوګانو ډاونلوډ', `په دې موبایل کې به ${candidates.length} آډیو فایلونه خوندي شي. دا کار حافظه او انټرنېټ مصرفوي؛ قیمتي/خصوصي کورسونه نه شاملېږي. دوام ورکړو؟`, [
      { text: 'لغوه', style: 'cancel' },
      { text: 'هو، ډاونلوډ یې کړه', onPress: async () => {
        setBulkDownloadBusy(true);
        let success = 0, failed = 0;
        try {
          const directory = `${FileSystem.documentDirectory}offline-media/`;
          await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
          for (let i = 0; i < candidates.length; i++) {
            const row = candidates[i];
            try {
              const existing = await getOfflineMediaUri(row.uri);
              if (existing) { success++; continue; }
              const safe = `${String(row.name || row.title).normalize('NFC').replace(/[\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 90) || `audio-${i + 1}`}.mp3`;
              const localUri = await downloadMediaForOffline(row.uri, safe, 'audio/mpeg', '', { silent: true });
              if (!localUri) throw new Error('ډاونلوډ نیمګړی پاتې شو؛ په بل ځل به له هماغه ځایه دوام وکړي.');
              success++;
            } catch (error) { failed++; console.warn('Offline bulk audio download failed:', row.uri, error?.message || error); }
            setBulkDownloadStatus(`آف‌لاین خوندي کېږي: ${i + 1}/${candidates.length} · بریالي ${success} · ناکام ${failed}`);
          }
          Alert.alert('ډاونلوډ بشپړ شو', `${success} آډیو فایلونه په موبایل کې خوندي شول.${failed ? ` ${failed} فایلونه د شبکې یا سرور د ستونزې له امله پاتې شول.` : ''}`);
        } catch (error) { Alert.alert('ډاونلوډ ناکام شو', error?.message || 'آف‌لاین فایلونه خوندي نه شول.'); }
        finally { setBulkDownloadBusy(false); setBulkDownloadStatus(''); }
      }}
    ]);
  }

  async function loadOfflineLibrary() {
    try {
      const raw = await getLocalStorageRaw(STORAGE.offlineMedia);
      const saved = raw ? JSON.parse(raw) : {};
      const seenLocalFiles = new Set();
      const rows = Object.entries(saved || {}).filter(([remote, local]) => !remote.startsWith('__mirath_media__:') && !remote.endsWith('::cover') && !remote.endsWith('::filename') && typeof local === 'string').filter(([remoteUri, localUri]) => { if (seenLocalFiles.has(localUri)) return false; seenLocalFiles.add(localUri); return true; }).map(([remoteUri, localUri]) => {
        const item = globalItems.find(row => row.audio === remoteUri || row.pdf === remoteUri || (row.audioTracks || []).some(track => track.uri === remoteUri || track.downloadUrl === remoteUri || (track.mediaId && remoteUri.includes(`/media/${track.mediaId}`))));
        return { remoteUri, localUri, title: item?.title || remoteUri.split('/').pop() || 'آف‌لاین فایل', item };
      }).sort((a, b) => {
        const ai = a.item ? globalItems.findIndex(row => row.id === a.item.id) : Number.MAX_SAFE_INTEGER;
        const bi = b.item ? globalItems.findIndex(row => row.id === b.item.id) : Number.MAX_SAFE_INTEGER;
        return ai - bi;
      });
      setOfflineLibraryRows(rows);
      setScreen('offlineLibrary');
    } catch (error) { Alert.alert('ستونزه', 'آف‌لاین کتابتون ونه لوستل شو.'); }
  }

  async function playOfflineQueue(index) {
    const queue = offlineLibraryRows.filter(row => /\.(mp3|m4a|aac|wav|ogg|opus)(?:$|\?)/i.test(row.localUri) || /audio/i.test(row.remoteUri)).map((row, i) => ({ id: `offline-${row.remoteUri}`, title: row.title, audio: row.localUri, section: row.item?.section || '', folder: row.item?.folder || '' }));
    if (!queue.length) { Alert.alert('آډیو نشته', 'په آف‌لاین کتابتون کې د اورېدو آډیو فایل نشته.'); return; }
    audioQueueRef.current = queue;
    const selected = queue[Math.max(0, Math.min(index, queue.length - 1))];
    await startAudio(selected, 0);
  }

  async function removeOfflineLibraryFile(row) {
    try {
      await FileSystem.deleteAsync(row.localUri, { idempotent: true });
      const raw = await getLocalStorageRaw(STORAGE.offlineMedia);
      const saved = raw ? JSON.parse(raw) : {};
      for (const [key, value] of Object.entries(saved)) { if (value === row.localUri || key === row.remoteUri || key === `${row.remoteUri}::cover`) delete saved[key]; }
      await setLocalStorageRaw(STORAGE.offlineMedia, JSON.stringify(saved));
      setOfflineLibraryRows(current => current.filter(item => item.remoteUri !== row.remoteUri));
    } catch (error) { Alert.alert('حذف ونه شو', error?.message || 'فایل له موبایل څخه لرې نه شو.'); }
  }

  function collectBulkDownloadFiles(items) {
    const files = [];
    const add = (uri, name, mimeType) => {
      if (!uri) return;
      let source = String(uri);
      if (source.startsWith('/')) source = `${MEDIA_WORKER_URL}${source}`;
      if (!/^https?:\/\//i.test(source) && !/^file:\/\//i.test(source) && !/^content:\/\//i.test(source)) return;
      files.push({ uri: source, name: String(name || 'درس').normalize('NFC'), mimeType: mimeType || '' });
    };
    const visit = (item, parentTitle = '') => {
      if (!item || typeof item !== 'object') return;
      if (item.isPrivate === true || item.isPremium === true || item.premiumOnly === true || item.accessType === 'private' || item.visibility === 'private' || item.courseAccess === 'private' || !!item.premiumCourseId || !!item.premiumLessonId) return;
      const title = item.title || item.name || parentTitle || 'درس';
      const tracks = Array.isArray(item.audioTracks) ? item.audioTracks : [];
      if (tracks.length) tracks.forEach((track, index) => add(track.uri || track.downloadUrl || (track.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(track.mediaId)}` : ''), track.name || `${title} - آډیو ${index + 1}.mp3`, track.mimeType || 'audio/mpeg'));
      else add(item.audio || (item.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.audioMediaId)}` : ''), item.audioFilename || `${title}.mp3`, 'audio/mpeg');
      add(item.remotePdfUri || item.pdf || (item.pdfMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.pdfMediaId)}` : ''), item.pdfName || item.pdfDisplayName || `${title}.pdf`, 'application/pdf');
      (Array.isArray(item.attachments) ? item.attachments : []).forEach((file, index) => add(file.uri || file.downloadUrl || (file.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(file.mediaId)}` : ''), file.name || `${title} - ضمیمه ${index + 1}`, file.mimeType));
      add(item.video || (item.videoMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.videoMediaId)}` : ''), item.videoName || `${title}.mp4`, 'video/mp4');
      (Array.isArray(item.audioFiles) ? item.audioFiles : []).forEach((file, index) => add(file.uri || file.downloadUrl || (file.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(file.mediaId)}` : ''), file.name || `${title} - آډیو ${index + 1}.mp3`, file.mimeType || 'audio/mpeg'));
      (Array.isArray(item.pdfFiles) ? item.pdfFiles : []).forEach((file, index) => add(file.uri || file.downloadUrl || (file.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(file.mediaId)}` : ''), file.name || `${title} - PDF ${index + 1}.pdf`, file.mimeType || 'application/pdf'));
      (Array.isArray(item.chapters) ? item.chapters : []).forEach(chapter => visit(chapter, title));
      (Array.isArray(item.lessons) ? item.lessons : []).forEach(lesson => visit(lesson, title));
      (Array.isArray(item.hadithNumbers) ? item.hadithNumbers : []).forEach(entry => visit(typeof entry === 'object' ? entry : {}, `${title} - حدیث ${typeof entry === 'object' ? entry.number : entry}`));
    };
    (items || []).forEach(item => visit(item));
    const seen = new Set();
    return files.filter(file => {
      const key = `${file.uri}|${file.name}`;
      if (seen.has(key)) return false;
      seen.add(key); return true;
    });
  }

  function getAllDownloadableItems() {
    const legacyBooks = Object.values(books || {}).flatMap(rows => Array.isArray(rows) ? rows : []);
    const sittaMediaRows = Object.values(sittaData || {}).flatMap(bookRows => {
      if (!bookRows || typeof bookRows !== 'object') return [];
      const rows = [bookRows.__bookMedia, ...Object.values(bookRows.__kitabMedia || {})];
      Object.entries(bookRows).forEach(([key, value]) => {
        if (key.startsWith('__') || !Array.isArray(value)) return;
        value.forEach(bab => rows.push(bab));
      });
      return rows.filter(Boolean);
    });
    return [...(globalItems || []), ...legacyBooks, ...(adhkar || []), ...sittaMediaRows];
  }

  // یوازې د ټولو درسونو د ډاونلوډ سکرین لپاره: پخواني کتابونه/حدیثي ثبتونه هم د فولډر ونې ته ورزیاتوي.
  // د اپلیکیشن عمومي فولډر مدیریت او نور سکرینونه په خپل اصلي globalItems جوړښت پاتې کېږي.
  function getDownloadSectionFolders(section) {
    const rows = getOrderedSectionFolders(section).map(row => ({ ...row, children: [...(row.children || [])] }));
    const byName = new Map(rows.map(row => [getFolderNameValue(row.name), row]));
    for (const item of allLessonsCatalogItems || []) {
      if (!item || item.deletedFolderId || canonicalSection(item.section) !== canonicalSection(section)) continue;
      const folder = getFolderNameValue(item.folder ?? item.folderName ?? item.folder_name);
      const parent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      if (parent) {
        if (!byName.has(parent)) {
          const row = { name: parent, children: [] };
          rows.push(row); byName.set(parent, row);
        }
        const root = byName.get(parent);
        if (folder && folder !== parent && !root.children.some(name => getFolderNameValue(name) === folder)) root.children.push(folder);
      } else if (folder && !byName.has(folder)) {
        const row = { name: folder, children: [] };
        rows.push(row); byName.set(folder, row);
      }
    }
    const order = normalizeFolderOrder(rows.map(row => row.name), folderAdmin.sectionOrder?.[canonicalSection(section)] || folderAdmin.sectionOrder?.[section]);
    const rank = new Map(order.map((name, index) => [name, index]));
    return rows.sort((a, b) => (rank.get(getFolderNameValue(a.name)) ?? Number.MAX_SAFE_INTEGER) - (rank.get(getFolderNameValue(b.name)) ?? Number.MAX_SAFE_INTEGER));
  }

  function getDownloadItemFolder(item) {
    return getFolderNameValue(item?.folder ?? item?.folderName ?? item?.folder_name);
  }

  function getDownloadItemParent(item) {
    return getFolderNameValue(item?.folderParent ?? item?.folder_parent ?? item?.parentFolder ?? item?.parent_folder ?? item?.folderParentName ?? item?.generalParentFolder);
  }

  function getDownloadSubFolders(section, parent) {
    const base = getOrderedSubFolders(section, parent).map(getFolderNameValue).filter(Boolean);
    for (const item of allLessonsCatalogItems || []) {
      if (!item || item.deletedFolderId || canonicalSection(item.section) !== canonicalSection(section)) continue;
      const folder = getFolderNameValue(item.folder ?? item.folderName ?? item.folder_name);
      const itemParent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      if (folder && folder !== getFolderNameValue(parent) && itemParent === getFolderNameValue(parent) && !base.includes(folder)) base.push(folder);
    }
    const key = `${canonicalSection(section)}::${getFolderNameValue(parent)}`;
    const order = normalizeFolderOrder(base, folderAdmin.sectionOrder?.[key]);
    const rank = new Map(order.map((name, index) => [name, index]));
    return base.sort((a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER));
  }

  function buildBulkLessonIndex(items) {
    const rows = [];
    const seen = new Set();
    const visit = (item, parentTitle = '') => {
      if (!item || typeof item !== 'object') return;
      if (item.isPrivate === true || item.isPremium === true || item.premiumOnly === true || item.accessType === 'private' || item.visibility === 'private' || item.courseAccess === 'private' || !!item.premiumCourseId || !!item.premiumLessonId) return;
      const title = item.title || item.name || parentTitle || 'بې نومه درس';
      const key = item.id || `${title}|${item.section || ''}|${item.folder || ''}|${item.chapterTitle || ''}`;
      if (!seen.has(key) && (item.id || item.title || item.description || item.content || item.audio || item.pdf || item.audioTracks?.length)) {
        seen.add(key);
        const details = [
          `${rows.length + 1}. ${title}`,
          item.scholar ? `عالم: ${item.scholar}` : '',
          item.section ? `علمي برخه: ${item.section}` : '',
          item.folder ? `فولډر: ${item.folder}` : '',
          item.folderParent ? `فرعي فولډر: ${item.folderParent}` : '',
          item.bookTitle ? `کتاب: ${item.bookTitle}` : '',
          item.chapterTitle ? `څپرکی: ${item.chapterTitle}` : '',
          item.description ? `لنډ معلومات: ${item.description}` : '',
          typeof item.content === 'string' && item.content.trim() ? `متن: ${item.content}` : '',
          typeof item.body === 'string' && item.body.trim() ? `درس: ${item.body}` : '',
          item.source ? `سرچینه: ${item.source}` : '',
          item.pdf ? 'PDF: شته' : '',
          item.audio || item.audioTracks?.length ? 'آډیو: شته' : ''
        ].filter(Boolean);
        rows.push(details.join('\n'));
      }
      (Array.isArray(item.chapters) ? item.chapters : []).forEach(chapter => visit(chapter, title));
      (Array.isArray(item.lessons) ? item.lessons : []).forEach(lesson => visit(lesson, title));
      (Array.isArray(item.hadithNumbers) ? item.hadithNumbers : []).forEach(entry => {
        if (entry && typeof entry === 'object') visit(entry, `${title} - حدیث`);
      });
    };
    (items || []).forEach(item => visit(item));
    return `میراث اسلام — د درسونو فهرست\n\n${rows.join('\n\n------------------------------\n\n')}`;
  }

  async function downloadItemsAsZip(items, archiveLabel) {
    if (bulkDownloadBusy) return;
    const sourceItems = (items || []).filter(Boolean);
    if (!sourceItems.length) { Alert.alert('درسونه نشته', 'په ټاکلې علمي برخه یا فولډر کې د ډاونلوډ لپاره درسونه ثبت نه دي.'); return; }
    const files = collectBulkDownloadFiles(sourceItems);
    Alert.alert('د درسونو ډاونلوډ', `په ZIP فایل کې به د ${sourceItems.length} درسونو فهرست او ${files.length} رسنیز فایلونه شامل وي. جوړول یې پیل شي؟ د ډېرو فایلونو لپاره لږ وخت او د موبایل خالي ځای ته اړتیا ده.`, [
      { text: 'لغوه', style: 'cancel' },
      { text: 'هو، پیل یې کړه', onPress: async () => {
        setBulkDownloadBusy(true); setBulkDownloadStatus('د فایلونو چمتو کول...');
        let workDir = '';
        try {
          const safeLabel = String(archiveLabel || 'Mirath-Islam-Lessons').normalize('NFC').replace(/[\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 60);
          workDir = `${FileSystem.cacheDirectory}bulk-${Date.now()}/`;
          await FileSystem.makeDirectoryAsync(workDir, { intermediates: true });
          const indexText = buildBulkLessonIndex(sourceItems);
          await FileSystem.writeAsStringAsync(`${workDir}د-درسونو-فهرست.txt`, indexText, { encoding: FileSystem.EncodingType.UTF8 });
          let downloaded = 0, failed = 0;
          const usedNames = new Set(['د-درسونو-فهرست.txt'.toLowerCase()]);
          for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const rawName = String(file.name || `file-${i + 1}`).replace(/[\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(-110) || `file-${i + 1}`;
            const dot = rawName.lastIndexOf('.');
            const ext = dot > 0 ? rawName.slice(dot) : (file.mimeType === 'application/pdf' ? '.pdf' : file.mimeType.startsWith('audio/') ? '.mp3' : file.mimeType.startsWith('video/') ? '.mp4' : '.bin');
            const base = dot > 0 ? rawName.slice(0, dot) : rawName;
            let finalName = `${base}${ext}`, suffix = 2;
            while (usedNames.has(finalName.toLowerCase())) finalName = `${base}_${suffix++}${ext}`;
            usedNames.add(finalName.toLowerCase());
            const destination = `${workDir}${finalName}`;
            try {
              if (/^(file|content):\/\//i.test(file.uri)) await FileSystem.copyAsync({ from: file.uri, to: destination });
              else {
                const offlineUri = await downloadMediaForOffline(file.uri, finalName, file.mimeType || 'application/octet-stream', '', { silent: true });
                if (!offlineUri) throw new Error('فایل بشپړ نه شو؛ پاتې برخه به په بل ځل دوام وکړي.');
                await FileSystem.copyAsync({ from: offlineUri, to: destination });
              }
              downloaded++;
            } catch (error) { failed++; console.warn('Bulk file skipped:', file.uri, error?.message || error); }
            setBulkDownloadStatus(`فایلونه ډاونلوډ کېږي: ${i + 1}/${files.length} · بریالي ${downloaded} · ناکام ${failed}`);
          }
          setBulkDownloadStatus('ZIP فایل جوړېږي...');
          const archiveUri = `${FileSystem.cacheDirectory}${safeLabel}-${Date.now()}.zip`;
          const zipResult = await zip(workDir.replace(/\/$/, ''), archiveUri);
          const info = await FileSystem.getInfoAsync(zipResult || archiveUri);
          if (!info.exists || !info.size) throw new Error('ZIP archive is empty');
          if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available');
          await Sharing.shareAsync(zipResult || archiveUri, { mimeType: 'application/zip', dialogTitle: `${safeLabel} ZIP` });
          Alert.alert('ډاونلوډ چمتو شو', `د ${sourceItems.length} درسونو فهرست او ${downloaded} رسنیز فایلونه په ZIP کې شامل شول.${failed ? ` ${failed} فایلونه د نه موندل کېدو یا شبکې ستونزې له امله پرېښودل شول.` : ''}`);
        } catch (error) {
          console.error('Bulk download failed:', error);
          Alert.alert('ډاونلوډ ناکام شو', 'ZIP فایل جوړ نه شو. د انټرنېټ، موبایل د خالي ځای او د فایلونو د خپرېدو حالت وګورئ.');
        } finally {
          if (workDir) { try { await FileSystem.deleteAsync(workDir, { idempotent: true }); } catch (e) {} }
          setBulkDownloadBusy(false); setBulkDownloadStatus('');
        }
      }}
    ]);
  }

  async function startAudio(item, requestedPosition) {
    if (!item?.audio) {
      Alert.alert('آډیو نشته', 'د دې درس لپاره آډیو فایل نه دی ثبت شوی.');
      return;
    }
    try {
      if (item?.isPremium === true && item?.premiumCourseId) {
        const mediaMatch = String(item.audio).match(/\/media\/([^/?#]+)/);
        const mediaId = item.audioMediaId || item.mediaId || (mediaMatch ? decodeURIComponent(mediaMatch[1]) : '');
        const lessonId = item.premiumLessonId || item.lessonId || String(item.id || '').split('::')[0];
        const access = await startPremiumPlayback({ courseId: item.premiumCourseId, lessonId, mediaId });
        if (!access?.ticket) throw new Error('د خصوصي آډیو د امنیتي ټکټ جوړول ناکام شول.');
        const separator = String(item.audio).includes('?') ? '&' : '?';
        item = { ...item, audio: `${item.audio}${separator}ticket=${encodeURIComponent(access.ticket)}`, premiumSession: true };
      }
      if (audioSoundRef.current) {
        try { audioSoundRef.current.pause(); audioSoundRef.current.clearLockScreenControls(); audioSoundRef.current.remove(); } catch (error) {}
        audioSoundRef.current = null;
      }
      if (!String(item.id || '').startsWith('offline-')) audioQueueRef.current = getAudioQueue(item);
      audioFinishHandledRef.current = false;
      audioLoopRef.current = { startMillis: null, endMillis: null, enabled: false };
      setAudioLoopRange({ startMillis: null, endMillis: null, enabled: false });
      let startAt = Number.isFinite(requestedPosition) ? requestedPosition : Math.max(0, Number(item.audioStartSeconds || 0)) * 1000;
      const endAt = item.audioEndSeconds == null || item.audioEndSeconds === '' ? null : Math.max(0, Number(item.audioEndSeconds)) * 1000;
      if (!Number.isFinite(requestedPosition)) {
        const saved = await getLocalStorageRaw(STORAGE.audioProgress);
        if (saved) {
          const stored = JSON.parse(saved);
          const progressKey = item.progressKey || String(item.id).split('::')[0];
          const progress = stored?.[progressKey] || (stored?.resourceId === progressKey ? stored : null);
          if (progress && (!progress.uri || progress.uri === item.audio)) startAt = progress.positionMillis || 0;
          if (endAt != null && startAt >= endAt) startAt = Math.max(0, Number(item.audioStartSeconds || 0)) * 1000;
        }
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix'
      });
      // د خصوصي/قیمتي درسونو لپاره د ستر اډمین له خوا خوندي شوی آډیو مسیر وکاروه.
      try {
        const privateAudio = !!(item?.isPrivate || item?.isPremium || item?.premiumOnly || item?.accessType === 'private' || item?.visibility === 'private' || item?.courseAccess === 'private' || item?.premiumCourseId || item?.premiumLessonId);
        const route = privateAudio ? await getScholarAudioOutputRoute(item?.isPremium || item?.premiumCourseId || item?.premiumLessonId ? 'premium' : 'qa') : 'default';
        if (route === 'bluetooth' && Platform.OS === 'android' && Number(Platform.Version) >= 31 && PermissionsAndroid?.PERMISSIONS?.BLUETOOTH_CONNECT) {
          const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
          if (granted !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('د Bluetooth غږ مسیر لپاره د Android اجازه اړینه ده.');
        }
        await NativeModules?.PremiumScreenSecurity?.setAudioOutputRoute?.(route || 'default');
      } catch (routeError) {
        try { await NativeModules?.PremiumScreenSecurity?.setAudioOutputRoute?.('default'); } catch (_) {}
        console.warn('Audio output route was not applied:', routeError?.message || routeError);
      }
      if (endAt != null && (!Number.isFinite(endAt) || endAt <= startAt)) { Alert.alert('ناسم وخت', 'د آډیو پای وخت باید د پیل له وخت څخه وروسته وي.'); return; }
      pendingAudioSeekRef.current = startAt;
      const offlineUri = item?.isPremium === true ? null : await getOfflineMediaUri(item.audio);
      const offlineCoverUri = await getOfflineMediaUri(`${item.audio}::cover`);
      if (offlineCoverUri) item = { ...item, audioCoverUri: offlineCoverUri };
      audioItemRef.current = item;
      if (!item.previewOnly) {
        const historyRow = { id: String(item.id).split('::')[0], title: item.title || 'بې نومه بیان', scholar: item.scholar || '', section: item.section || '', lastPositionMillis: Math.max(0, startAt), playedAt: new Date().toISOString() };
        setAudioHistory(previous => { const next = [historyRow, ...previous.filter(row => row.id !== historyRow.id)].slice(0, 100); setLocalStorageRaw(STORAGE.audioHistory, JSON.stringify(next)).catch(() => {}); return next; });
      }
      const premiumHeaders = item?.premiumSession ? await getMediaAuthHeaders() : undefined;
      const audioSource = premiumHeaders ? { uri: item.audio, headers: premiumHeaders } : (offlineUri || item.audio);
      const player = createAudioPlayer(audioSource, { updateInterval: 500, downloadFirst: false });
      // عامه درس: پلې بیک سمدستي د stream له لارې پیلېږي؛ په شالید کې یې آفلاین کاپي هم خوندي کېږي.
      // خصوصي/پریمیم او preview درسونه په اوتومات ډول نه ډاونلوډوو.
      const isProtectedAudio = !!(item?.isPrivate || item?.isPremium || item?.premiumOnly || item?.accessType === 'private' || item?.visibility === 'private' || item?.courseAccess === 'private' || item?.premiumCourseId || item?.premiumLessonId || item?.previewOnly || item?.premiumSession);
      if (!isProtectedAudio && item?.audio) {
        const audioFileName = `${String(item.title || 'درس').replace(/[\\/:*?"<>|]/g, '_')}.mp3`;
        Promise.resolve().then(() => downloadMediaForOffline(item.audio, audioFileName, 'audio/mpeg', '', { silent: true }))
          .catch(error => console.warn('Background lesson download failed:', error?.message || error));
      }
      audioSoundRef.current = player;
      player.addListener('playbackStatusUpdate', status => {
        if (!status.isLoaded) return;
        const mapped = {
          isLoaded: status.isLoaded,
          isPlaying: status.playing,
          positionMillis: Math.floor((status.currentTime || 0) * 1000),
          durationMillis: Math.floor((status.duration || 0) * 1000),
          rate: status.playbackRate || 1
        };
        setAudioStatus(mapped);
        const loopRange = audioLoopRef.current;
        if (loopRange.enabled && Number.isFinite(loopRange.startMillis) && Number.isFinite(loopRange.endMillis) && loopRange.endMillis > loopRange.startMillis && mapped.positionMillis >= loopRange.endMillis && !audioLoopSeekingRef.current) {
          audioLoopSeekingRef.current = true;
          player.seekTo(loopRange.startMillis / 1000).catch(() => {}).finally(() => { audioLoopSeekingRef.current = false; });
        }
        if (pendingAudioSeekRef.current !== null) {
          const pending = pendingAudioSeekRef.current;
          pendingAudioSeekRef.current = null;
          const safePending = mapped.durationMillis > 0 ? Math.min(pending, mapped.durationMillis) : pending;
          if (safePending > 0) player.seekTo(safePending / 1000).then(() => player.play()).catch(() => player.play());
          else player.play();
          player.setActiveForLockScreen(true, {
            title: item.title || 'میراث اسلام',
            artist: item.scholar || 'میراث اسلام',
            albumTitle: item.section || 'د علمي بیانونو کتابتون',
            artworkUrl: item.audioCoverUri || settings.audioCoverImageUri || undefined
          }, { showSeekBackward: true, showSeekForward: true });
        }
        const boundedEndAt = endAt != null && mapped.durationMillis > 0
          ? Math.min(endAt, mapped.durationMillis)
          : endAt;
        if (boundedEndAt != null && mapped.positionMillis >= boundedEndAt && !audioFinishHandledRef.current) {
          audioFinishHandledRef.current = true;
          player.pause();
          player.seekTo(boundedEndAt / 1000).catch(() => {});
          if (!audioItemRef.current?.previewOnly) persistAudioProgress(audioItemRef.current, boundedEndAt);
          setAudioStatus(old => ({ ...old, isPlaying: false, positionMillis: boundedEndAt }));
          return;
        }
        if (mapped.positionMillis - lastProgressSaveRef.current >= 5000) {
          lastProgressSaveRef.current = mapped.positionMillis;
          if (!audioItemRef.current?.previewOnly) persistAudioProgress(audioItemRef.current, mapped.positionMillis);
        }
        if (status.didJustFinish && !audioFinishHandledRef.current) {
          audioFinishHandledRef.current = true;
          if (audioItemRef.current?.stopAfterTrack) {
            const finalPosition = mapped.durationMillis || mapped.positionMillis;
            if (!audioItemRef.current?.previewOnly) persistAudioProgress(audioItemRef.current, finalPosition);
            setAudioStatus(old => ({ ...old, isPlaying: false, positionMillis: finalPosition }));
            return;
          }
          if (!audioItemRef.current?.previewOnly) persistAudioProgress(audioItemRef.current, 0);
          if (!audioItemRef.current?.previewOnly) playNextAudio(false);
        }
      });
      setAudioStatus({ isLoaded: false, isPlaying: false, positionMillis: startAt, durationMillis: 0, rate: 1 });
      setScreen('audioPlayer');
    } catch (error) {
      Alert.alert('د غږ ستونزه', 'آډیو پرانیستل نه شوه. د فایل شتون او اجازه وګورئ.');
    }
  }

  async function toggleAudioPlayback() {
    try {
      const player = audioSoundRef.current;
      if (!player) return;
      if (audioStatus.isPlaying) {
        player.pause();
        if (audioItemRef.current) persistAudioProgress(audioItemRef.current, audioStatus.positionMillis);
      } else player.play();
    } catch (error) {
      Alert.alert('ستونزه', 'د غږ حالت بدل نه شو.');
    }
  }

  async function seekAudio(deltaMillis) {
    try {
      const player = audioSoundRef.current;
      if (!player) return;
      const next = Math.max(0, Math.min(audioStatus.durationMillis || 0, audioStatus.positionMillis + deltaMillis));
      await player.seekTo(next / 1000);
      await persistAudioProgress(audioItemRef.current, next);
    } catch (error) {}
  }

  async function seekAudioToFraction(fraction) {
    try {
      const duration = audioStatus.durationMillis || 0;
      if (audioSoundRef.current && duration > 0) {
        const next = Math.max(0, Math.min(duration, duration * fraction));
        await audioSoundRef.current.seekTo(next / 1000);
        await persistAudioProgress(audioItemRef.current, next);
      }
    } catch (error) {}
  }

  async function changeAudioRate(rate) {
    try {
      if (audioSoundRef.current) {
        audioSoundRef.current.setPlaybackRate(rate);
        setAudioStatus(old => ({ ...old, rate }));
      }
    } catch (error) {
      Alert.alert('خبرتیا', 'دا فایل د غږ د سرعت بدلون نه ملاتړ کوي.');
    }
  }

  async function playNextAudio(previous = false) {
    const current = audioItemRef.current;
    const isOfflineQueue = String(current?.id || '').startsWith('offline-');
    const playlistQueue = playlistModeRef.current ? audioPlaylist.map(row => globalItems.find(item => String(item.id) === row.id) || row).filter(row => row?.audio) : [];
    const queue = playlistQueue.length ? playlistQueue : (isOfflineQueue && audioQueueRef.current.length ? audioQueueRef.current : getAudioQueue(current));
    if (!isOfflineQueue) audioQueueRef.current = queue;
    const index = queue.findIndex(item => item.id === current?.id);
    const nextIndex = previous ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= queue.length) {
      if (playlistModeRef.current) { playlistModeRef.current = false; setPlaylistMode(false); }
      if (audioSoundRef.current) {
        try { await audioSoundRef.current.stopAsync(); } catch (error) {}
      }
      return;
    }
    await startAudio(queue[nextIndex], 0);
  }

  function setAudioLoopPoint(which) {
    const position = Math.max(0, audioStatus.positionMillis || 0);
    const current = audioLoopRef.current;
    let next = { ...current };
    if (which === 'start') {
      next.startMillis = position;
      if (next.endMillis != null && next.endMillis <= position) next.endMillis = null;
    } else {
      if (next.startMillis == null || position <= next.startMillis) {
        Alert.alert('ناسم پای ټکی', 'لومړی د A پیل ټکی وټاکئ، بیا تر هغه وروسته د B پای ټکی وټاکئ.');
        return;
      }
      next.endMillis = position;
      next.enabled = true;
    }
    audioLoopRef.current = next;
    setAudioLoopRange(next);
  }

  function clearAudioLoop() {
    const empty = { startMillis: null, endMillis: null, enabled: false };
    audioLoopRef.current = empty;
    setAudioLoopRange(empty);
  }

  function openSleepTimer() {
    Alert.alert('د خوب ټایمر', 'د آډیو د بندېدو وخت وټاکئ.', [
      { text: '۱۵ دقیقې', onPress: () => startSleepTimer(15 * 60 * 1000, '۱۵ دقیقې') },
      { text: '۳۰ دقیقې', onPress: () => startSleepTimer(30 * 60 * 1000, '۳۰ دقیقې') },
      { text: 'نور انتخابونه', onPress: () => Alert.alert('د ټایمر نور وختونه', 'وخت وټاکئ.', [
        { text: '۵ دقیقې', onPress: () => startSleepTimer(5 * 60 * 1000, '۵ دقیقې') },
        { text: '۱۰ دقیقې', onPress: () => startSleepTimer(10 * 60 * 1000, '۱۰ دقیقې') },
        { text: 'نور', onPress: () => Alert.alert('وروستي انتخابونه', 'وخت وټاکئ.', [
          { text: '۴۵ دقیقې', onPress: () => startSleepTimer(45 * 60 * 1000, '۴۵ دقیقې') },
          { text: '۶۰ دقیقې', onPress: () => startSleepTimer(60 * 60 * 1000, '۶۰ دقیقې') },
          { text: 'د دې درس تر پای', onPress: () => startSleepTimer(Math.max(1000, (audioStatus.durationMillis || 0) - (audioStatus.positionMillis || 0)), 'د درس تر پای') }
        ]) }
      ]) }
    ]);
  }

  function clearSleepTimer() {
    if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
    sleepTimerRef.current = null;
    setSleepTimerLabel('');
    try { if (audioSoundRef.current) audioSoundRef.current.volume = 1; } catch (_) {}
  }

  function startSleepTimer(milliseconds, label) {
    clearSleepTimer();
    setSleepTimerLabel(label);
    sleepTimerRef.current = setTimeout(async () => {
      const player = audioSoundRef.current;
      if (player) {
        // نرم بندول: په څو پړاوونو کې غږ کمېږي، بیا پلیر درول کېږي.
        for (let step = 4; step >= 0; step--) {
          try { player.volume = step / 4; } catch (_) {}
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        try { player.pause(); player.volume = 1; } catch (_) {}
        if (audioItemRef.current) persistAudioProgress(audioItemRef.current, audioStatus.positionMillis);
      }
      setSleepTimerLabel('');
      sleepTimerRef.current = null;
    }, Math.max(1000, milliseconds));
  }

  async function addCurrentAudioToPlaylist() {
    const active = audioItemRef.current;
    if (!active?.id) return;
    const original = globalItems.find(row => String(row.id) === String(active.id).split('::')[0]) || active;
    if (original.isPremium || original.isPrivate || original.premiumOnly || original.premiumCourseId) {
      Alert.alert('خصوصي درس', 'خصوصي درسونه په شخصي Playlist کې نه خوندي کېږي.');
      return;
    }
    const row = { id: String(original.id), title: original.title || 'بې نومه بیان', audio: original.audio || active.audio, scholar: original.scholar || '', section: original.section || '' };
    const next = [row, ...audioPlaylist.filter(item => item.id !== row.id)];
    setAudioPlaylist(next);
    await saveData(STORAGE.audioPlaylist, next);
    Alert.alert('Playlist', 'درس ستا شخصي لېست ته اضافه شو.');
  }

  async function showAudioPlaylist() {
    if (!audioPlaylist.length) { Alert.alert('شخصي لېست', 'تر اوسه دې Playlist ته درس نه دی اضافه کړی.'); return; }
    Alert.alert('زما د آډیو لېست', `په لېست کې ${audioPlaylist.length} درسونه دي. ټول درسونه به په ثبت شوي ترتیب واورېدل شي.`, [
      { text: '▶ ټول په ترتیب واوره', onPress: () => { playlistModeRef.current = true; setPlaylistMode(true); const first = audioPlaylist[0]; const item = globalItems.find(value => String(value.id) === first.id) || first; startAudio(item, 0); } },
      { text: 'وروستی اضافه شوی درس', onPress: () => { playlistModeRef.current = false; setPlaylistMode(false); const last = audioPlaylist[0]; const item = globalItems.find(value => String(value.id) === last.id) || last; startAudio(item, 0); } },
      { text: 'بند', style: 'cancel' }
    ]);
  }

  async function shareAudioTimestamp() {
    const item = audioItemRef.current;
    if (!item?.id) return;
    if (item.isPrivate || item.isPremium || item.premiumOnly || item.premiumCourseId || item.cloudReviewStatus === 'pending' || item.reviewStatus === 'pending') {
      Alert.alert('شریکول ممکن نه دي', 'خصوصي یا لا نه خپور شوی درس د عام لینک له لارې نه شریکېږي.');
      return;
    }
    const seconds = Math.floor((audioStatus.positionMillis || 0) / 1000);
    const id = encodeURIComponent(String(item.id).split('::')[0]);
    const base = `${MEDIA_WORKER_URL}/lesson/${id}`;
    try {
      const response = await fetch(base, { method: 'GET' });
      if (!response.ok) { Alert.alert('لینک چمتو نه شو', 'دا درس باید لومړی په عام کتابتون کې خپور شي.'); return; }
      await Share.share({ title: item.title || 'میراث اسلام', message: `${item.title || 'درس'} – له ${formatDuration(seconds * 1000)} څخه واورئ\n${base}?start=${seconds}` });
    } catch (error) { Alert.alert('ستونزه', 'د وخت لینک شریک نه شو.'); }
  }

  async function shareAudioRange() {
    const item = audioItemRef.current;
    const start = audioLoopRange.startMillis;
    const end = audioLoopRange.endMillis;
    if (!item?.id || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      Alert.alert('د لینک جوړول', 'لومړی د A پیل او B پای نقطې وټاکئ.');
      return;
    }
    if (item.isPrivate || item.isPremium || item.premiumOnly || item.premiumCourseId || item.cloudReviewStatus === 'pending' || item.reviewStatus === 'pending') {
      Alert.alert('شریکول ممکن نه دي', 'خصوصي یا لا نه خپور شوی درس د عام لینک له لارې نه شریکېږي.');
      return;
    }
    const link = `${MEDIA_WORKER_URL}/lesson/${encodeURIComponent(String(item.id).split('::')[0])}?start=${Math.floor(start / 1000)}&end=${Math.floor(end / 1000)}`;
    try {
      const response = await fetch(`${MEDIA_WORKER_URL}/lesson/${encodeURIComponent(String(item.id).split('::')[0])}`, { method: 'GET' });
      if (!response.ok) { Alert.alert('لینک چمتو نه شو', 'دا درس باید لومړی په عام کتابتون کې خپور شي.'); return; }
      await Share.share({ title: item.title || 'میراث اسلام', message: `${item.title || 'درس'}\n${formatDuration(start)} – ${formatDuration(end)}\n${link}` });
    } catch (error) { Alert.alert('ستونزه', 'د ځانګړي لینک شریکول ناکام شول؛ انټرنېټ وګورئ.'); }
  }

  async function saveAudioBookmark() {
    const item = audioItemRef.current || selectedItem;
    if (!item?.audio) return;
    const position = audioStatus.positionMillis || 0;
    const mark = {
      id: `audio-${Date.now()}`,
      resourceId: item.id,
      resourceTitle: item.title || 'بې نومه بیان',
      label: audioBookmarkText.trim() || `${item.title || 'بې نومه بیان'} – ${formatDuration(position)}`,
      uri: item.audio,
      positionMillis: Math.floor(position),
      note: audioBookmarkText.trim(),
      scholar: item.scholar || '',
      section: item.section || '',
      createdAt: new Date().toISOString()
    };
    await saveAudioMarks([mark, ...audioMarks]);
    setAudioBookmarkText('');
    Alert.alert('خوندي شو', `د بیان ${formatDuration(position)} ځای او یادښت خوندي شول.`);
  }

  async function openAudioMark(mark) {
    const item = globalItems.find(value => value.id === mark.resourceId) || {
      id: mark.resourceId, title: mark.resourceTitle, audio: mark.uri,
      scholar: mark.scholar, section: mark.section
    };
    setSelectedItem(item);
    await startAudio(item, mark.positionMillis || 0);
  }

  async function deleteAudioMark(id) {
    Alert.alert('نښه حذف', 'دا د آډیو نښه حذف کړئ؟', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، حذف', style: 'destructive', onPress: () => saveAudioMarks(audioMarks.filter(mark => mark.id !== id)) }
    ]);
  }

  async function persistPdfProgress(item, page) {
    if (!item?.id) return;
    try {
      const progress = { resourceId: item.id, title: item.title || 'کتاب', uri: item.pdf, page: Math.max(1, Number(page) || 1), updatedAt: new Date().toISOString() };
      const raw = await getLocalStorageRaw(STORAGE.pdfProgress);
      let saved = raw ? JSON.parse(raw) : {};
      if (!saved || Array.isArray(saved) || typeof saved !== 'object') saved = {};
      if (saved.resourceId) { const legacy = saved; saved = { [legacy.resourceId]: legacy }; }
      saved[item.id] = progress;
      saved._last = progress;
      await setLocalStorageRaw(STORAGE.pdfProgress, JSON.stringify(saved));
      setResumeEntry({ ...progress, type: 'pdf' });
    } catch (error) {}
  }

  async function resumeLastLearning() {
    if (!resumeEntry?.resourceId) return;
    const item = globalItems.find(row => row.id === resumeEntry.resourceId);
    if (!item) { Alert.alert('درس ونه موندل شو', 'دا پخوانی درس یا فایل نور په کتابتون کې نه ښکاري.'); return; }
    if (resumeEntry.type === 'audio') {
      const track = (item.audioTracks || []).find(row => row.uri === resumeEntry.uri);
      await startAudio(track ? { ...item, audio: track.uri, title: `${item.title || ''} – ${track.name || 'آډیو'}` } : item);
    } else await openPdf(item);
  }

  async function openPdf(item, page = null) {
    if (!item?.pdf) {
      Alert.alert('PDF نشته', 'د دې درس لپاره PDF فایل نه دی ثبت شوی.');
      return;
    }
    let targetPage = page || item.pdfPageStart || item.pdfPage || null;
    if (!page) {
      try {
        const saved = await getLocalStorageRaw(STORAGE.pdfProgress);
        if (saved) {
          const progressMap = JSON.parse(saved);
          const progress = progressMap?.[item.id] || (progressMap?.resourceId === item.id ? progressMap : null);
          if (progress?.uri && item.pdf && progress.uri !== item.pdf) { /* د بدل شوي فایل پخوانی مخ مه کاروه */ }
          else if (progress?.page) targetPage = progress.page;
        }
      } catch (error) {}
    }
    targetPage = Math.max(1, targetPage || 1);
    const offlinePdfUri = await getOfflineMediaUri(item.pdf);
    setPdfSourceUri(offlinePdfUri || item.pdf);
    setSelectedItem(item);
    setPdfInitialPage(targetPage);
    setPdfCurrentPage(targetPage);
    setPdfBookmarkText('');
    setScreen('pdfReader');
  }

  async function savePdfBookmark() {
    if (!selectedItem?.pdf) return;
    const mark = {
      id: `pdf-${Date.now()}`,
      resourceId: selectedItem.id,
      resourceTitle: selectedItem.title || 'بې نومه کتاب',
      label: pdfBookmarkText.trim() || `${selectedItem.title || 'بې نومه کتاب'} – مخ ${Math.max(1, pdfCurrentPage || 1)}`,
      uri: selectedItem.pdf,
      page: Math.max(1, pdfCurrentPage || 1),
      note: pdfBookmarkText.trim(),
      scholar: selectedItem.scholar || '',
      section: selectedItem.section || '',
      createdAt: new Date().toISOString()
    };
    await savePdfMarks([mark, ...pdfMarks]);
    setPdfBookmarkText('');
    Alert.alert('خوندي شو', `د کتاب ${mark.page} مخ او یادښت خوندي شول.`);
  }

  async function openPdfMark(mark) {
    const item = globalItems.find(value => value.id === mark.resourceId) || {
      id: mark.resourceId, title: mark.resourceTitle, pdf: mark.uri,
      scholar: mark.scholar, section: mark.section
    };
    openPdf(item, mark.page || 1);
  }

  async function deletePdfMark(id) {
    Alert.alert('نښه حذف', 'دا د کتاب نښه حذف کړئ؟', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، حذف', style: 'destructive', onPress: () => savePdfMarks(pdfMarks.filter(mark => mark.id !== id)) }
    ]);
  }

  function openBookmarkEditor(type, mark) {
    setBookmarkEditor({
      type,
      id: mark.id,
      title: mark.label || mark.note || `${mark.resourceTitle || 'مواد'}${type === 'audio' ? ` – ${formatDuration(mark.positionMillis)}` : ` – مخ ${mark.page || 1}`}`,
      note: mark.note || ''
    });
    navigate('bookmarkEditor');
  }

  async function saveBookmarkEditor() {
    const { type, id, title, note } = bookmarkEditor;
    if (!title.trim()) {
      Alert.alert('خبرتیا', 'د نښې نوم ولیکئ.');
      return;
    }
    if (type === 'audio') {
      await saveAudioMarks(audioMarks.map(mark => mark.id === id ? { ...mark, label: title.trim(), note: note.trim(), updatedAt: new Date().toISOString() } : mark));
    } else if (type === 'pdf') {
      await savePdfMarks(pdfMarks.map(mark => mark.id === id ? { ...mark, label: title.trim(), note: note.trim(), updatedAt: new Date().toISOString() } : mark));
    }
    setScreen(type === 'audio' ? 'audioMarks' : 'pdfMarks');
  }

  function formatDuration(milliseconds) {
    const total = Math.max(0, Math.floor((milliseconds || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
      : `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function formatFileSize(bytes) {
    const value = Number(bytes || 0);
    if (!Number.isFinite(value) || value <= 0) return 'اندازه نامعلوم';
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
    return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  }

  // ==================================================
  // بشپړ Backup او Restore: معلومات + د آډیو/PDF/نور محلي فایلونه
  // د ZIP آرشیف لپاره native react-native-zip-archive کارول کېږي.
  // ==================================================

  function walkAndCollectLocalUris(value, found = new Set()) {
    if (typeof value === 'string') {
      if (/^(file|content):\/\//i.test(value)) found.add(value);
      return found;
    }
    if (Array.isArray(value)) {
      value.forEach(item => walkAndCollectLocalUris(item, found));
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(item => walkAndCollectLocalUris(item, found));
    }
    return found;
  }

  function rewriteUrisDeep(value, uriMap) {
    if (typeof value === 'string') return uriMap[value] || value;
    if (Array.isArray(value)) return value.map(item => rewriteUrisDeep(item, uriMap));
    if (value && typeof value === 'object') {
      const next = {};
      Object.entries(value).forEach(([key, item]) => { next[key] = rewriteUrisDeep(item, uriMap); });
      return next;
    }
    return value;
  }

  function rewriteStoredRawValue(rawValue, uriMap) {
    if (typeof rawValue !== 'string') return rawValue;
    try {
      const parsed = JSON.parse(rawValue);
      return JSON.stringify(rewriteUrisDeep(parsed, uriMap));
    } catch (error) {
      return uriMap[rawValue] || rawValue;
    }
  }

  function safeExtension(uri, fallback = '.bin') {
    const clean = String(uri || '').split('?')[0].split('#')[0];
    const match = clean.match(/\.([a-zA-Z0-9]{1,8})$/);
    return match ? `.${match[1].toLowerCase()}` : fallback;
  }

  async function exportManualBackup() {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupStatus('د اپ معلومات راټولېږي...');
    let workDir = '';
    let archiveUri = '';
    try {
      const allKeys = Object.values(STORAGE).filter(key => key !== STORAGE.global);
      const entries = await Promise.all(allKeys.map(async key => [key, await getLocalStorageRaw(key)]));
      const storage = {};
      entries.forEach(([key, value]) => { if (value !== null) storage[key] = value; });
      const globalRaw = await getGlobalStorageRaw();
      if (globalRaw !== null) storage[STORAGE.global] = globalRaw;

      // د هر ذخیره شوي JSON دننه ټول محلي فایل URI ګانې پیدا کړه.
      const localUris = new Set();
      Object.values(storage).forEach(raw => {
        if (typeof raw !== 'string') return;
        try { walkAndCollectLocalUris(JSON.parse(raw), localUris); }
        catch (error) { walkAndCollectLocalUris(raw, localUris); }
      });

      workDir = `${FileSystem.cacheDirectory}mirath-backup-work-${Date.now()}/`;
      const mediaDir = `${workDir}media/`;
      await FileSystem.makeDirectoryAsync(mediaDir, { intermediates: true });

      const mediaMap = {};
      let index = 0;
      for (const originalUri of localUris) {
        index += 1;
        setBackupStatus(`د فایلونو کاپي: ${index} / ${localUris.size}`);
        const relativePath = `media/file-${String(index).padStart(5, '0')}${safeExtension(originalUri)}`;
        const destination = `${workDir}${relativePath}`;
        try {
          await FileSystem.copyAsync({ from: originalUri, to: destination });
          const copiedInfo = await FileSystem.getInfoAsync(destination);
          if (!copiedInfo.exists || copiedInfo.isDirectory) throw new Error('فایل کاپي نه شو');
          mediaMap[originalUri] = relativePath;
        } catch (copyError) {
          throw new Error(`د یوه ثبت شوي فایل کاپي ناکامه شوه: ${originalUri}`);
        }
      }

      const payload = {
        app: 'ميراث اسلام',
        format: 'mirath-islam-complete-backup',
        schemaVersion: 3,
        exportedAt: new Date().toISOString(),
        storage,
        media: mediaMap,
        mediaFilesCount: Object.keys(mediaMap).length,
        note: 'دا آرشیف د اپ ثبت شوي معلومات او موندل شوي محلي فایلونه لري.'
      };
      await FileSystem.writeAsStringAsync(`${workDir}backup.json`, JSON.stringify(payload));

      setBackupStatus('د ZIP بیک‌اپ جوړېږي...');
      archiveUri = `${FileSystem.cacheDirectory}mirath-islam-complete-backup-${Date.now()}.zip`;
      await zip(workDir.replace(/\/$/, ''), archiveUri);
      const archiveInfo = await FileSystem.getInfoAsync(archiveUri);
      if (!archiveInfo.exists || !archiveInfo.size) throw new Error('ZIP آرشیف جوړ نه شو');

      setBackupStatus('د بیک‌اپ فایل د شریکولو لپاره چمتو دی...');
      const available = await Sharing.isAvailableAsync();
      if (!available) throw new Error('د فایل شریکولو خدمت فعال نه دی');
      await Sharing.shareAsync(archiveUri, {
        mimeType: 'application/zip',
        dialogTitle: 'د میراث اسلام بشپړ بیک‌اپ خوندي کړئ'
      });
      Alert.alert('بیک‌اپ چمتو شو', `بشپړ ZIP بیک‌اپ جوړ شو. ${Object.keys(mediaMap).length} محلي فایل ورسره شامل شول. د شریکولو په کړکۍ کې یې په موبایل یا کلاوډ کې خوندي کړئ.`);
    } catch (error) {
      console.error('Full backup export error:', error);
      Alert.alert('د بیک‌اپ ستونزه', error?.message || 'بشپړ بیک‌اپ جوړ نه شو. حافظه او د فایلونو لاسرسی وګورئ.');
    } finally {
      if (workDir) { try { await FileSystem.deleteAsync(workDir, { idempotent: true }); } catch (error) {} }
      setBackupBusy(false);
      setBackupStatus('');
    }
  }

  async function importManualBackup() {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupStatus('د بیک‌اپ فایل لوستل کېږي...');
    let extractDir = '';
    const restoreMediaUris = [];
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/zip', 'application/x-zip-compressed', 'application/json'],
        copyToCacheDirectory: true,
        multiple: false
      });
      if (result.canceled || !result.assets?.length) { setBackupBusy(false); setBackupStatus(''); return; }

      const selectedBackup = result.assets[0];
      const selectedName = String(selectedBackup.name || '').toLowerCase();
      if (selectedName.endsWith('.json') || selectedBackup.mimeType === 'application/json') {
        const legacyBackup = JSON.parse(await FileSystem.readAsStringAsync(selectedBackup.uri));
        if (!legacyBackup || legacyBackup.app !== 'ميراث اسلام') throw new Error('دا د میراث اسلام معتبر JSON بیک‌اپ نه دی');
        const legacyStorage = legacyBackup.storage && typeof legacyBackup.storage === 'object' ? legacyBackup.storage : {
          [STORAGE.audioMarks]: JSON.stringify(legacyBackup.audioMarks || []),
          [STORAGE.pdfMarks]: JSON.stringify(legacyBackup.pdfMarks || []),
          [STORAGE.notes]: JSON.stringify(legacyBackup.notes || [])
        };
        const legacyEntries = Object.entries(legacyStorage).filter(([key, value]) => Object.values(STORAGE).includes(key) && typeof value === 'string');
        if (!legacyEntries.length) throw new Error('په JSON بیک‌اپ کې د اپ معلومات نشته');
        Alert.alert('زوړ JSON بیک‌اپ', 'دا پخوانی بیک‌اپ یوازې د اپ معلومات او د فایلونو پتې لري؛ اصلي آډیو او PDF فایلونه پکې نشته. غواړئ معلومات یې بېرته راوګرځوئ؟', [
          { text: 'لغوه', style: 'cancel', onPress: () => { setBackupBusy(false); setBackupStatus(''); } },
          { text: 'بېرته راوستل', style: 'destructive', onPress: async () => {
            try {
              for (const [key, value] of legacyEntries) {
                if (key === STORAGE.global) await setGlobalStorageRaw(value);
                else await setLocalStorageRaw(key, value);
              }
              await loadAllData();
              Alert.alert('بریالی شو', 'د JSON بیک‌اپ معلومات بېرته راوګرځېدل. د آډیو او PDF اصلي فایلونه په دې پخواني بیک‌اپ کې نه وو.');
            }
            catch (e) { Alert.alert('Restore ستونزه', 'د JSON بیک‌اپ معلومات بېرته خوندي نه شول.'); }
            finally { setBackupBusy(false); setBackupStatus(''); }
          } }
        ]);
        return;
      }

      extractDir = `${FileSystem.cacheDirectory}mirath-restore-${Date.now()}/`;
      await FileSystem.makeDirectoryAsync(extractDir, { intermediates: true });
      await unzip(result.assets[0].uri, extractDir);
      const manifestUri = `${extractDir}backup.json`;
      const manifestInfo = await FileSystem.getInfoAsync(manifestUri);
      if (!manifestInfo.exists) throw new Error('په ZIP کې backup.json ونه موندل شو');
      const backup = JSON.parse(await FileSystem.readAsStringAsync(manifestUri));
      if (!backup || backup.app !== 'ميراث اسلام' || backup.format !== 'mirath-islam-complete-backup' || !backup.storage || typeof backup.storage !== 'object') {
        throw new Error('دا د میراث اسلام بشپړ ZIP بیک‌اپ نه دی');
      }

      const validEntries = Object.entries(backup.storage).filter(([key, value]) =>
        Object.values(STORAGE).includes(key) && typeof value === 'string'
      );
      if (!validEntries.length) throw new Error('په بیک‌اپ کې د اپ معلومات نشته');

      // ټول میډیا فایلونه لومړی د اپ په دایمي فولډر کې راوباسه.
      // تر دې پړاو مخکې AsyncStorage نه بدلېږي.
      const uriMap = {};
      const mediaEntries = Object.entries(backup.media || {});
      let mediaIndex = 0;
      for (const [oldUri, relativePath] of mediaEntries) {
        mediaIndex += 1;
        setBackupStatus(`د فایلونو بېرته راوستل: ${mediaIndex} / ${mediaEntries.length}`);
        if (typeof oldUri !== 'string' || !/^(file|content):\/\//i.test(oldUri) || typeof relativePath !== 'string' || !/^media\/file-[0-9]{5}\.[a-zA-Z0-9]{1,8}$/.test(relativePath)) {
          throw new Error('د بیک‌اپ د فایلونو لاره ناسمه ده');
        }
        const source = `${extractDir}${relativePath}`;
        const sourceInfo = await FileSystem.getInfoAsync(source);
        if (!sourceInfo.exists || sourceInfo.isDirectory) throw new Error(`د بیک‌اپ یو فایل ورک دی: ${relativePath}`);
        const newUri = `${FileSystem.documentDirectory}restored-${Date.now()}-${mediaIndex}${safeExtension(relativePath)}`;
        await FileSystem.copyAsync({ from: source, to: newUri });
        const newInfo = await FileSystem.getInfoAsync(newUri);
        if (!newInfo.exists) throw new Error('د رسنیو فایل بېرته خوندي نه شو');
        uriMap[oldUri] = newUri;
        restoreMediaUris.push(newUri);
      }

      const restoredEntries = validEntries.map(([key, raw]) => [key, rewriteStoredRawValue(raw, uriMap)]);
      const missingStorageKeys = backup.schemaVersion >= 3
        ? Object.values(STORAGE).filter(key => !Object.prototype.hasOwnProperty.call(backup.storage, key))
        : [];
      Alert.alert(
        'بشپړ بیک‌اپ بېرته راوستل',
        `په دې بیک‌اپ کې ${restoredEntries.length} د معلوماتو برخې او ${mediaEntries.length} فایلونه شته. د اوسني اپ معلومات به د بیک‌اپ په معلوماتو بدل شي. مخکې له دوام څخه اوسنی بیک‌اپ خوندي کړئ. دوام ورکوئ؟`,
        [
          { text: 'لغوه', style: 'cancel', onPress: async () => {
            // د لغوه کولو پر مهال نوي کاپي شوي فایلونه هم پاک کړه.
            for (const uri of Object.values(uriMap)) { try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch (error) {} }
            if (extractDir) { try { await FileSystem.deleteAsync(extractDir, { idempotent: true }); } catch (error) {} }
            setBackupBusy(false); setBackupStatus('');
          } },
          { text: 'هو، بېرته یې راوړه', style: 'destructive', onPress: async () => {
            try {
              if (missingStorageKeys.length) await Promise.all(missingStorageKeys.map(key => removeLocalStorageRaw(key)));
              for (const [key, value] of restoredEntries) {
                if (key === STORAGE.global) await setGlobalStorageRaw(value);
                else await setLocalStorageRaw(key, value);
              }
              await loadAllData();
              Alert.alert('بریالی شو', `معلومات او ${mediaEntries.length} فایلونه بېرته راوګرځېدل.`);
            } catch (restoreError) {
              console.error('Backup restore error:', restoreError);
              Alert.alert('Restore ستونزه', 'معلومات په بشپړ ډول بېرته خوندي نه شول. پخوانی Backup وساتئ او اپ مه حذفوئ.');
            } finally {
              if (extractDir) { try { await FileSystem.deleteAsync(extractDir, { idempotent: true }); } catch (error) {} }
              setBackupBusy(false);
              setBackupStatus('');
            }
          } }
        ]
      );
    } catch (error) {
      console.error('Full backup import error:', error);
      Alert.alert('د بیک‌اپ ستونزه', error?.message || 'دا ZIP فایل د میراث اسلام معتبر بیک‌اپ نه دی یا لوستل نه شو.');
      for (const uri of restoreMediaUris) { try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch (cleanupError) {} }
      if (extractDir) { try { await FileSystem.deleteAsync(extractDir, { idempotent: true }); } catch (cleanupError) {} }
      setBackupBusy(false);
      setBackupStatus('');
    }
  }

  useEffect(() => {
    return () => {
      if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
      if (audioSoundRef.current) { try { audioSoundRef.current.pause(); audioSoundRef.current.clearLockScreenControls(); audioSoundRef.current.remove(); } catch (error) {} }
    };
  }, []);

  // د موقعیت او محاسبې د تنظیماتو له بدلېدو سره د لمانځه وختونه اتومات تازه کېږي.
  useEffect(() => {
    if (Number.isFinite(settings.latitude) && Number.isFinite(settings.longitude)) {
      calculatePrayerTimes(settings.latitude, settings.longitude);
    }
  }, [settings.latitude, settings.longitude, settings.calculationMethod, settings.madhab,
      settings.prayerAdjustments?.fajr, settings.prayerAdjustments?.sunrise,
      settings.prayerAdjustments?.dhuhr, settings.prayerAdjustments?.asr,
      settings.prayerAdjustments?.maghrib, settings.prayerAdjustments?.isha]);

  // د نېټې بدلېدو/نیمې شپې په ګډون وختونه تازه ساتي.
  useEffect(() => {
    const timer = setInterval(() => {
      if (Number.isFinite(settings.latitude) && Number.isFinite(settings.longitude)) {
        calculatePrayerTimes(settings.latitude, settings.longitude);
      }
    }, 60 * 1000);
    return () => clearInterval(timer);
  }, [settings.latitude, settings.longitude, settings.calculationMethod, settings.madhab]);

  // ==================================================
  // 21 - د لمانځه محاسبه
  // ==================================================

  function getCalculationParams() {
    switch (settings.calculationMethod) {
      case 'UmmAlQura':
        return CalculationMethod.UmmAlQura();

      case 'MuslimWorldLeague':
        return CalculationMethod.MuslimWorldLeague();

      case 'Egyptian':
        return CalculationMethod.Egyptian();

      case 'NorthAmerica':
        return CalculationMethod.NorthAmerica();

      default:
        return CalculationMethod.Karachi();
    }
  }

  async function calculatePrayerTimes(latitude, longitude) {
    try {
      const coordinates = new Coordinates(
        latitude,
        longitude
      );

      const params = getCalculationParams();

      params.madhab =
        settings.madhab === 'Shafi'
          ? Madhab.Shafi
          : Madhab.Hanafi;

      const date = new Date();

      const times = new PrayerTimes(
        coordinates,
        date,
        params
      );

      const adjustments = settings.prayerAdjustments || {};

      function adjustTime(value, minutes) {
        const result = new Date(value);
        result.setMinutes(
          result.getMinutes() + (minutes || 0)
        );
        return result;
      }

      const result = {
        fajr: adjustTime(times.fajr, adjustments.fajr),
        sunrise: adjustTime(times.sunrise, adjustments.sunrise),
        dhuhr: adjustTime(times.dhuhr, adjustments.dhuhr),
        asr: adjustTime(times.asr, adjustments.asr),
        maghrib: adjustTime(times.maghrib, adjustments.maghrib),
        isha: adjustTime(times.isha, adjustments.isha)
      };

      setPrayerTimes(result);
      setPrayerDate(new Date());

      // د ورځې محاسبه په موبایل کې ساتل کېږي؛ د بیا ښودلو لپاره انټرنېټ ته اړتیا نشته.
      const now = new Date();
      const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      setLocalStorageRaw('mirath_prayer_cache_v1', JSON.stringify({
        dateKey,
        latitude,
        longitude,
        calculationMethod: settings.calculationMethod || 'Karachi',
        madhab: settings.madhab || 'Hanafi',
        times: Object.fromEntries(Object.entries(result).map(([key, value]) => [key, value.toISOString()]))
      })).catch(() => {});

      return result;

    } catch (error) {
      // که د محاسبې پر مهال ستونزه وي، د همدې ورځې خوندي شوي وختونه وکاروه.
      try {
        const raw = await getLocalStorageRaw('mirath_prayer_cache_v1');
        const cached = raw ? JSON.parse(raw) : null;
        const now = new Date();
        const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        if (cached?.dateKey === dateKey &&
            cached?.latitude === latitude && cached?.longitude === longitude &&
            cached?.calculationMethod === (settings.calculationMethod || 'Karachi') &&
            cached?.madhab === (settings.madhab || 'Hanafi')) {
          const restored = Object.fromEntries(Object.entries(cached.times || {}).map(([key, value]) => [key, new Date(value)]));
          setPrayerTimes(restored);
          setPrayerDate(now);
          return restored;
        }
      } catch (cacheError) {}
      Alert.alert('ستونزه', 'د لمانځه وختونه محاسبه نه شول. خپل خوندي شوی موقعیت او د محاسبې طریقه وګورئ.');
      return null;
    }
  }

  // ==================================================
  // 22 - د موقعیت ترلاسه کول
  // ==================================================

  async function getPrayerLocation() {
    try {
      setLocationLoading(true);

      const permission =
        await Location.requestForegroundPermissionsAsync();

      if (permission.status !== 'granted') {
        Alert.alert(
          'اجازه اړینه ده',
          'د لمانځه د وختونو لپاره د موقعیت اجازه ورکړئ.'
        );
        return;
      }

      const location =
        await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced
        });

      const latitude = location.coords.latitude;
      const longitude = location.coords.longitude;

      // د ښار نوم یوازې د ښودلو لپاره دی؛ که انټرنېټ نه وي، هم موقعیت خوندي کېږي.
      let cityName = settings.city || 'خوندي شوی موقعیت';
      try {
        const address = await Location.reverseGeocodeAsync({ latitude, longitude });
        cityName = address?.[0]?.city || address?.[0]?.district || address?.[0]?.region || cityName;
      } catch (geocodeError) {}

      await updateSettings({ latitude, longitude, city: cityName });

      await calculatePrayerTimes(
        latitude,
        longitude
      );

    } catch (error) {
      Alert.alert('ستونزه', 'موقعیت ترلاسه نه شو.');
    } finally {
      setLocationLoading(false);
    }
  }

  async function refreshPrayerTimes() {
    if (
      settings.latitude !== null &&
      settings.longitude !== null
    ) {
      await calculatePrayerTimes(
        settings.latitude,
        settings.longitude
      );
    } else {
      await getPrayerLocation();
    }
  }

  // ==================================================
  // 23 - د خبرتیاوو اجازه
  // ==================================================

  async function requestNotificationPermission() {
    try {
      // په Android 8+ کې د خبرتیاوو چینل جوړول اړین دي.
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('lesson-reminders', {
          name: 'د درسونو، اذکارو او بیانونو خبرتیاوې',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: COLORS.gold
        });
        await Notifications.setNotificationChannelAsync('adhkar-reminders', {
          name: 'د اذکارو یادونې – له غږ سره',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: COLORS.gold,
          sound: 'default'
        });
        await Notifications.setNotificationChannelAsync('adhkar-reminders-silent', {
          name: 'د اذکارو یادونې – بې غږه',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [],
          lightColor: COLORS.gold,
          sound: null
        });
      }
      const permission =
        await Notifications.requestPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          'اجازه اړینه ده',
          'د خبرتیاوو لپاره اجازه فعاله کړئ.'
        );
        return false;
      }

      return true;

    } catch (error) {
      return false;
    }
  }

  // ==================================================
  // 23.5 - د تقسیم اوقات آډیو ټاکل
  // ==================================================

  async function pickScheduleAudio() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
        multiple: false
      });
      if (!result.canceled && result.assets?.length) {
        const file = result.assets[0];
        const stableUri = await keepPickedFile(file, 'schedule-audio');
        setScheduleAudio(stableUri);
      }
    } catch (error) {
      Alert.alert('ستونزه', 'آډیو فایل انتخاب نه شو.');
    }
  }

  async function pickSchedulePDF() {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
      if (!result.canceled && result.assets?.length) setSchedulePDF(await keepPickedFile(result.assets[0], 'schedule-pdf'));
    } catch (error) { Alert.alert('ستونزه', 'د بیان PDF انتخاب نه شو.'); }
  }


  function resetScheduleForm() {
    setScheduleTitle('');
    setScheduleKind('بیان');
    setScheduleDate('');
    setScheduleStartTime('08:00');
    setScheduleEndTime('08:30');
    setScheduleExtraTimes('');
    setScheduleText('');
    setScheduleAudio('');
    setSchedulePDF('');
  }

  function isValidClock(value) {
    return /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(String(value || '').trim());
  }

  // ==================================================
  // 23.6 - د بیان، ذکر او دعا تقسیم اوقات
  // ==================================================

  async function saveSchedulePlan() {
    if (!scheduleTitle.trim()) {
      Alert.alert('خبرتیا', 'د بیان، ذکر یا دعا نوم ولیکئ.');
      return;
    }
    if (!isValidClock(scheduleStartTime) || !isValidClock(scheduleEndTime)) {
      Alert.alert('ناسم وخت', 'د پیل او ختم وخت د 24 ساعته بڼې لکه 08:30 ولیکئ.');
      return;
    }
    const toMinutes = value => {
      const [h, m] = value.split(':').map(Number);
      return h * 60 + m;
    };
    if (toMinutes(scheduleEndTime) <= toMinutes(scheduleStartTime)) {
      Alert.alert('ناسم وخت', 'د ختم وخت باید د پیل له وخت څخه وروسته وي.');
      return;
    }
    if (scheduleDate.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(scheduleDate.trim())) {
      Alert.alert('ناسمه نېټه', 'نېټه د YYYY-MM-DD په بڼه ولیکئ، یا یې تشه پرېږدئ چې هره ورځ تکرار شي.');
      return;
    }

    const extraTimes = scheduleExtraTimes
      .split(/[,،\n]+/)
      .map(value => value.trim())
      .filter(Boolean);
    const allTimes = [scheduleStartTime.trim(), scheduleEndTime.trim(), ...extraTimes];
    if (allTimes.some(value => !isValidClock(value))) {
      Alert.alert('ناسم وخت', 'د اضافي وختونو بېلګه: 09:00، 13:30، 20:00');
      return;
    }
    const uniqueTimes = [...new Set(allTimes)];
    if (scheduleDate.trim()) {
      const dateCheck = new Date(`${scheduleDate.trim()}T${scheduleStartTime.trim()}:00`);
      if (Number.isNaN(dateCheck.getTime()) || dateCheck <= new Date()) {
        Alert.alert('ناسمه نېټه', 'د راتلونکې نېټې او وخت معلومات ولیکئ.');
        return;
      }
    }
    if (settings.notificationsEnabled === false) {
      Alert.alert('خبرتیاوې بندې دي', 'د تقسیم اوقات د خبرتیاوو لپاره لومړی خبرتیاوې فعالې کړئ.');
      return;
    }
    const allowed = await requestNotificationPermission();
    if (!allowed) return;

    const scheduledIds = [];
    const scheduleId = `plan-${Date.now()}`;
    try {
      for (const clock of uniqueTimes) {
        const [hour, minute] = clock.split(':').map(Number);
        let trigger;
        if (scheduleDate.trim()) {
          const date = new Date(`${scheduleDate.trim()}T${clock}:00`);
          if (date <= new Date()) continue;
          trigger = {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date
          };
        } else {
          trigger = {
            type: Notifications.SchedulableTriggerInputTypes.DAILY,
            hour,
            minute
          };
        }
        const isStart = clock === scheduleStartTime.trim();
        const isEnd = clock === scheduleEndTime.trim();
        const label = isStart ? 'د پیل وخت' : isEnd ? 'د ختم وخت' : 'د یادونې وخت';
        const notificationId = await Notifications.scheduleNotificationAsync({
          content: {
            title: `میراث اسلام – ${scheduleTitle.trim()}`,
            body: `${label}: ${scheduleKind} (${clock})`,
            sound: true,
            data: { scheduleId, kind: scheduleKind, clock },
            ...(Platform.OS === 'android' ? { channelId: 'lesson-reminders' } : {})
          },
          trigger
        });
        scheduledIds.push(notificationId);
      }

      if (!scheduledIds.length) {
        throw new Error('No future notification time was scheduled.');
      }
      const plan = {
        id: scheduleId,
        type: 'schedulePlan',
        title: scheduleTitle.trim(),
        kind: scheduleKind,
        date: scheduleDate.trim() || 'هره ورځ',
        startTime: scheduleStartTime.trim(),
        endTime: scheduleEndTime.trim(),
        extraTimes: uniqueTimes.filter(time => time !== scheduleStartTime.trim() && time !== scheduleEndTime.trim()),
        text: scheduleText.trim(),
        audio: scheduleAudio || '',
        pdf: schedulePDF || '',
        repeatDaily: !scheduleDate.trim(),
        notificationIds: scheduledIds,
        createdAt: new Date().toISOString()
      };
      await saveReminders([plan, ...reminders]);
      resetScheduleForm();
      setScreen('schedulePlanner');
      Alert.alert('بریالی شو', 'تقسیم اوقات ثبت شو او خبرتیاوې ورته تنظیم شوې.');
    } catch (error) {
      await Promise.all(scheduledIds.map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => null)));
      Alert.alert('ستونزه', 'تقسیم اوقات ثبت نه شو. د خبرتیاوو اجازه او وختونه بیا وګورئ.');
    }
  }

  async function deleteSchedulePlan(id) {
    const plan = reminders.find(item => item.id === id);
    try {
      const ids = plan?.notificationIds || (plan?.notificationId ? [plan.notificationId] : []);
      await Promise.all(ids.map(notificationId => Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => null)));
      await saveReminders(reminders.filter(item => item.id !== id));
    } catch (error) {
      Alert.alert('ستونزه', 'تقسیم اوقات حذف نه شو.');
    }
  }

  // ==================================================
  // 24 - د خبرتیا اضافه کول
  // ==================================================

  async function addReminder() {
    if (settings.notificationsEnabled === false) {
      Alert.alert('خبرتیاوې بندې دي', 'لومړی د تنظیماتو له برخې خبرتیاوې فعالې کړئ.');
      return;
    }
    if (
      !formTitle.trim() ||
      !formDate.trim() ||
      !formTime.trim()
    ) {
      Alert.alert(
        'خبرتیا',
        'د خبرتیا نوم، نېټه او وخت ولیکئ.'
      );
      return;
    }

    const allowed =
      await requestNotificationPermission();

    if (!allowed) return;

    const dateTime = new Date(
      `${formDate}T${formTime}:00`
    );

    if (
      Number.isNaN(dateTime.getTime()) ||
      dateTime <= new Date()
    ) {
      Alert.alert(
        'ناسم وخت',
        'راتلونکې نېټه او سم وخت ولیکئ.'
      );
      return;
    }

    try {
      const notificationId =
        await Notifications.scheduleNotificationAsync({
          content: {
            title: 'میراث اسلام',
            body: formTitle,
            sound: true
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: dateTime
          }
        });

      const newReminder = {
        id: Date.now().toString(),
        title: formTitle,
        date: formDate,
        time: formTime,
        notificationId
      };

      await saveReminders([
        newReminder,
        ...reminders
      ]);

      clearForm();
      setScreen('reminders');

      Alert.alert('بریالی شو', 'خبرتیا ثبت شوه.');

    } catch (error) {
      Alert.alert('ستونزه', 'خبرتیا ثبت نه شوه.');
    }
  }

  async function deleteReminder(id) {
    const reminder = reminders.find(
      item => item.id === id
    );

    try {
      const notificationIds = reminder?.notificationIds || (reminder?.notificationId ? [reminder.notificationId] : []);
      await Promise.all(notificationIds.map(notificationId =>
        Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => null)
      ));

      await saveReminders(
        reminders.filter(item => item.id !== id)
      );

    } catch (error) {
      Alert.alert('ستونزه', 'خبرتیا حذف نه شوه.');
    }
  }

  // ==================================================
  // 25 - د اذکارو سیستم
  // ==================================================

  // ==================================================
  // د صحاح سته محلي فولډرونه او د کارن خپل بابونه/شمېرې
  // ==================================================

  async function saveSittaData(updated, permission = 'editContent') {
    if (!requireCloudflarePermission(permission, 'د حدیثي کتابتون د بدلولو اجازه نه لرئ.')) return false;
    setSittaData(updated);
    return await saveData(STORAGE.sitta, updated);
  }

  // د Kitab مستقیم درسونه د یو ثابت اصلي ریکارډ په توګه Cloudflare ته سپارل کېږي.
  // اصلي آډیو/PDF په R2 کې او د درس/فولډر اړیکې په D1 کې ساتل کېږي.
  async function submitSittaKitabMediaForApproval(book, kitabName, record) {
    if (!auth.currentUser) throw new Error('د Cloudflare اپلوډ لپاره لومړی اداري حساب ته ننوځئ.');
    const section = 'حدیث او علوم الحدیث';
    const folder = 'کتب الحدیث';
    const folderParent = String(book?.name || '').trim();
    const subfolder = String(kitabName || '').trim();
    const displaySubfolder = getSittaKitabDisplayName(book, subfolder);
    if (!book?.id || !folderParent || !subfolder) throw new Error('د حدیثي کتاب او Kitab پېژندنه بشپړه نه ده.');

    const lessonHash = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `mirath-sitta-kitabs-v1|${book.id}|${subfolder}`
    );
    const lessonId = `sitta_${lessonHash.slice(0, 32)}`;
    const audioSource = getSittaMediaFiles(record, 'audio');
    const pdfSource = getSittaMediaFiles(record, 'pdf');
    const audioTracks = [];
    const attachments = [];
    for (const file of audioSource) {
      audioTracks.push(await uploadLocalMediaFile(
        { ...file, name: file.name || file.originalName || 'حدیثي آډیو' },
        'audio', lessonId, section, folder, file.id || `audio-${audioTracks.length}`
      ));
    }
    for (const file of pdfSource) {
      attachments.push(await uploadLocalMediaFile(
        { ...file, name: file.name || file.originalName || 'حدیثي PDF', mimeType: file.mimeType || 'application/pdf' },
        'pdf', lessonId, section, folder, file.id || `pdf-${attachments.length}`
      ));
    }

    const pendingId = `${auth.currentUser.uid}_${lessonId}_${Date.now()}`;
    const mediaIds = [...new Set([...audioTracks, ...attachments]
      .filter(file => file?.mediaId && file?.storagePath && file?.reviewStatus === 'pending')
      .map(file => String(file.mediaId)))];
    if (mediaIds.length > 50) throw new Error('په یوه Kitab کې تر ۵۰ ډېر نوي فایلونه مه سپارئ؛ په څو پړاوونو کې یې اپلوډ کړئ.');

    const pendingUri = file => file?.reviewStatus === 'pending' && file?.storagePath ? file.storagePath : file?.uri;
    const item = {
      id: lessonId,
      canonicalId: lessonId,
      revision: Date.now(),
      contentType: 'sittaKitabMedia',
      sittaBookId: String(book.id),
      sittaBookName: folderParent,
      sittaKitabName: subfolder,
      sittaKitabDisplayName: displaySubfolder,
      title: displaySubfolder,
      section,
      folder,
      folderParent,
      subfolder,
      audioTracks: audioTracks.map(file => ({ ...file, uri: pendingUri(file) })),
      audio: audioTracks[0] ? pendingUri(audioTracks[0]) : '',
      attachments: attachments.map(file => ({ ...file, kind: 'pdf', uri: pendingUri(file) })),
      cloudReviewStatus: 'pending',
      isArchived: audioTracks.length === 0 && attachments.length === 0,
      folderRefs: [{
        refId: `${section}::${folder}::${folderParent}::${subfolder}`,
        section, folder, folderParent, subfolder: displaySubfolder, subfolderId: subfolder, type: 'hadith-book-kitab'
      }]
    };

    const pendingWrite = await setDocOnline(doc(db, 'pendingLessons', pendingId), {
      item,
      ownerUid: auth.currentUser.uid,
      section,
      folder,
      folderParent,
      scopeKey: `${section}::${folder}`,
      scopeKeys: [`${section}::${folder}`, `${section}::${folder}::${folderParent}`, `${section}::${folder}::${folderParent}::${subfolder}`],
      folderRefs: item.folderRefs,
      status: 'pending',
      mediaIds,
      updatedAt: serverTimestamp()
    });
    if (pendingWrite?.queuedOffline || pendingWrite?.queued || pendingWrite?.success !== true) {
      throw new Error('د حدیثي Kitab د کتنې غوښتنه په Cloudflare D1 کې ثبت نه شوه.');
    }
    if (isReviewer) await loadPendingLessons();
    setCloudflareStatus(`«${folderParent}» د ستر اډمین/مجاز کتونکي د منظورۍ په تمه ثبت شو.`);
    return {
      ...record,
      audioFiles: audioTracks,
      pdfFiles: attachments,
      audio: audioTracks[0]?.uri || '',
      pdf: attachments[0]?.uri || '',
      cloudReviewStatus: 'pending',
      canonicalId: lessonId,
      pendingLessonId: pendingId
    };
  }

  async function syncPublishedSittaKitabMedia(bookId, kitabName) {
    if (!bookId || !kitabName) return false;
    const baseQuery = [
      collection(db, 'publishedLessons'),
      where('item.contentType', '==', 'sittaKitabMedia'),
      where('item.sittaBookId', '==', String(bookId)),
      where('item.sittaKitabName', '==', String(kitabName)),
      limit(10)
    ];
    const approvedSnapshot = await getDocs(query(...baseQuery, where('status', '==', 'approved')));
    const archivedSnapshot = approvedSnapshot.empty
      ? await getDocs(query(...baseQuery, where('status', '==', 'archived')))
      : null;
    const snapshot = approvedSnapshot.empty ? archivedSnapshot : approvedSnapshot;
    const publishedDoc = snapshot?.docs?.[0]?.data?.() || null;
    const published = publishedDoc?.item || null;
    if (!published) return false;

    const bookRows = { ...(sittaData[bookId] || {}) };
    const mediaRows = { ...(bookRows.__kitabMedia || {}) };
    const local = mediaRows[kitabName] || {};
    const mergeRemote = (kind, remoteRows) => {
      const localRows = getSittaMediaFiles(local, kind);
      const merged = new Map();
      localRows.filter(file =>
        file.reviewStatus === 'pending' || (!file.mediaId && file.storageProvider !== 'cloudflare-r2')
      ).forEach((file, index) => merged.set(String(file.id || `local-${kind}-${index}`), file));
      remoteRows.forEach((file, index) => {
        const id = String(file.id || file.mediaId || `remote-${kind}-${index}`);
        merged.set(id, {
          ...file,
          id: file.id || file.mediaId,
          storageProvider: 'cloudflare-r2',
          reviewStatus: 'approved'
        });
      });
      return [...merged.values()];
    };
    const nextRecord = published.isArchived ? {
      ...local,
      audioFiles: getSittaMediaFiles(local, 'audio').filter(file => file.reviewStatus === 'pending' || (!file.mediaId && file.storageProvider !== 'cloudflare-r2')),
      pdfFiles: getSittaMediaFiles(local, 'pdf').filter(file => file.reviewStatus === 'pending' || (!file.mediaId && file.storageProvider !== 'cloudflare-r2')),
      audio: '',
      pdf: '',
      canonicalId: published.canonicalId || published.id,
      cloudReviewStatus: 'approved',
      isArchived: true
    } : {
      ...local,
      audioFiles: mergeRemote('audio', Array.isArray(published.audioTracks) ? published.audioTracks : []),
      pdfFiles: mergeRemote('pdf', Array.isArray(published.attachments) ? published.attachments : []),
      audio: published.audioTracks?.[0]?.uri || '',
      pdf: published.attachments?.[0]?.uri || '',
      canonicalId: published.canonicalId || published.id,
      cloudReviewStatus: 'approved',
      isArchived: false
    };
    if (JSON.stringify(local) === JSON.stringify(nextRecord)) return false;
    mediaRows[kitabName] = nextRecord;
    bookRows.__kitabMedia = mediaRows;
    const updated = { ...sittaData, [bookId]: bookRows };
    setSittaData(updated);
    await saveData(STORAGE.sitta, updated);
    return true;
  }

  async function submitCurrentSittaKitabToCloud() {
    if (!selectedSittaBook?.id || !selectedSittaKitab) return;
    try {
      const record = getSittaKitabMedia();
      if (!getSittaMediaFiles(record, 'audio').length && !getSittaMediaFiles(record, 'pdf').length) {
        Alert.alert('خبرتیا', 'په دې Kitab کې لا آډیو یا PDF نشته.');
        return;
      }
      const cloudRecord = await submitSittaKitabMediaForApproval(selectedSittaBook, selectedSittaKitab, record);
      const bookId = selectedSittaBook.id;
      const bookRows = { ...(sittaData[bookId] || {}), __kitabMedia: { ...(sittaData[bookId]?.__kitabMedia || {}), [selectedSittaKitab]: cloudRecord } };
      const updated = { ...sittaData, [bookId]: bookRows };
      setSittaData(updated);
      await saveData(STORAGE.sitta, updated);
      Alert.alert('Cloudflare ته وسپارل شو', 'د دې Kitab آډیو او PDF فایلونه R2 ته پورته شول. د ستر اډمین له منظورۍ وروسته به په نورو وصلو اپلیکیشنونو کې ښکاره شي.');
    } catch (error) {
      Alert.alert('آنلاین ثبت ناکام شو', error?.message || 'د Kitab فایلونه Cloudflare ته ونه لېږل شول.');
    }
  }

  async function addCustomSittaKitab() {
    if (!requireCloudflarePermission('createContent', 'د نوي Kitab د جوړولو اجازه نه لرئ.')) return;
    const name = newSittaKitabName.trim();
    if (!name || !selectedSittaBook?.custom) { Alert.alert('خبرتیا', 'د نوي کتاب نوم ولیکئ.'); return; }
    const updated = customSittaBooks.map(book => book.id === selectedSittaBook.id ? { ...book, kitabs: [...(book.kitabs || []), name] } : book);
    setCustomSittaBooks(updated); await saveData(STORAGE.customSittaBooks, updated);
    setSelectedSittaBook(updated.find(book => book.id === selectedSittaBook.id)); setNewSittaKitabName('');
  }

  function getSittaBabRows() {
    if (!selectedSittaBook || !selectedSittaKitab) return [];
    return sittaData?.[selectedSittaBook.id]?.[selectedSittaKitab] || [];
  }

  function getSittaKitabMedia() {
    return sittaData?.[selectedSittaBook?.id]?.__kitabMedia?.[selectedSittaKitab] || {};
  }


  // د هر حدیثي کتاب د عمومي سرچینو زېرمتون؛ د کتابونو/بابونو له فایلونو جلا ساتل کېږي.
  function getSittaBookMedia(bookId = selectedSittaBook?.id) {
    return sittaData?.[bookId]?.__bookMedia || {};
  }

  async function pickAndSaveSittaMedia(level, targetId = null, number = null, kind = 'audio', replaceFileId = '') {
    if (!(hasPermission('manageAudio') || hasPermission('upload'))) { Alert.alert('اجازه نشته', 'د حدیثي کتابتون د رسنیو د اپلوډ اجازه نه لرئ.'); return; }
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: kind === 'audio' ? ['audio/*'] : 'application/pdf',
        copyToCacheDirectory: true,
        multiple: true
      });
      if (result.canceled || !result.assets?.length) return;
      const pickedFiles = [];
      for (const file of result.assets) {
        const uri = await keepPickedFile(file, `sitta-${kind}`);
        const durationSeconds = kind === 'audio' ? (Number(file.duration) > 0 ? Number(file.duration) : await readAudioDurationSeconds(uri)) : null;
        pickedFiles.push({ id: `sitta-${kind}-${Date.now()}-${pickedFiles.length}`, name: file.name || `${kind} ${pickedFiles.length + 1}`, uri, size: Number(file.size || 0), durationSeconds, mimeType: file.mimeType || (kind === 'audio' ? 'audio/*' : 'application/pdf') });
      }
      const bookId = selectedSittaBook.id;
      const bookRows = { ...(sittaData[bookId] || {}) };
      const appendMedia = (record) => {
        const oldList = Array.isArray(record[`${kind}Files`])
          ? record[`${kind}Files`]
          : (record[kind] ? [{ id: `legacy-${kind}-${record.id || selectedSittaKitab}`, name: `${kind} (پخوانی فایل)`, uri: record[kind] }] : []);
        let merged;
        if (replaceFileId) {
          let used = false;
          merged = oldList.map(oldFile => {
            if (oldFile.id !== replaceFileId || used) return oldFile;
            used = true;
            return pickedFiles[0] || oldFile;
          });
          if (!used) merged = [...oldList, ...pickedFiles];
          else if (pickedFiles.length > 1) merged = [...merged, ...pickedFiles.slice(1)];
        } else {
          merged = [...oldList, ...pickedFiles];
        }
        return { ...record, [`${kind}Files`]: merged, [kind]: merged[0]?.uri || '' };
      };
      if (level === 'book') {
        bookRows.__bookMedia = appendMedia(bookRows.__bookMedia || {});
      } else if (level === 'kitab') {
        const mediaRows = { ...(bookRows.__kitabMedia || {}) };
        mediaRows[selectedSittaKitab] = appendMedia(mediaRows[selectedSittaKitab] || {});
        bookRows.__kitabMedia = mediaRows;
      } else {
        const kitabRows = (bookRows[selectedSittaKitab] || []).map(bab => {
          if (bab.id !== targetId) return bab;
          if (level === 'bab') return appendMedia(bab);
          const hadithRows = (bab.hadithNumbers || []).map(row => {
            const oldNumber = typeof row === 'object' ? row.number : row;
            return String(oldNumber) === String(number)
              ? appendMedia(typeof row === 'object' ? row : { number: oldNumber })
              : row;
          });
          return { ...bab, hadithNumbers: hadithRows };
        });
        bookRows[selectedSittaKitab] = kitabRows;
      }
      const localUpdated = { ...sittaData, [bookId]: bookRows };
      const savedLocally = await saveSittaData(localUpdated, hasPermission('manageAudio') ? 'manageAudio' : 'upload');
      if (savedLocally && level === 'kitab') {
        try {
          const record = bookRows.__kitabMedia?.[selectedSittaKitab] || {};
          const cloudRecord = await submitSittaKitabMediaForApproval(selectedSittaBook, selectedSittaKitab, record);
          const latestBookRows = { ...(localUpdated[bookId] || {}), __kitabMedia: { ...(localUpdated[bookId]?.__kitabMedia || {}), [selectedSittaKitab]: cloudRecord } };
          const latestData = { ...localUpdated, [bookId]: latestBookRows };
          setSittaData(latestData);
          await saveData(STORAGE.sitta, latestData);
          Alert.alert('آنلاین ثبت شو', 'فایلونه R2 ته پورته شول او د خپرېدو لپاره د منظورۍ کتار ته ولېږل شول. تر منظورۍ مخکې نورو اپلیکیشنونو ته نه ښکاري.');
        } catch (cloudError) {
          Alert.alert('محلي ثبت شو؛ آنلاین اپلوډ ناکام شو', cloudError?.message || 'انټرنېټ، د اپلوډ اجازه او Cloudflare تنظیمات وګورئ. د فایلونو محلي نسخه خوندي ده.');
        }
      }
      if (level === 'bab' || level === 'hadith') {
        const updatedBab = (bookRows[selectedSittaKitab] || []).find(row => row.id === targetId);
        if (updatedBab?.id === selectedSittaBab?.id) setSelectedSittaBab(updatedBab);
      }
      if (level !== 'kitab') Alert.alert('بریالی شو', kind === 'audio' ? 'آډیو ثبت شوه.' : 'PDF ثبت شو.');
    } catch (error) { Alert.alert('ستونزه', 'فایل ثبت نه شو.'); }
  }

  async function removeSittaMediaFile(level, targetId, number, kind, fileId) {
    if (!requireCloudflarePermission('deleteContent', 'د حدیثي فایل د حذف اجازه نه لرئ.')) return;
    const bookId = selectedSittaBook?.id;
    if (!bookId || !fileId) return;
    const bookRows = { ...(sittaData[bookId] || {}) };
    const updateRecord = record => {
      const current = getSittaMediaFiles(record, kind);
      const remaining = current.filter(file => file.id !== fileId);
      return { ...record, [`${kind}Files`]: remaining, [kind]: remaining[0]?.uri || '' };
    };
    if (level === 'book') {
      bookRows.__bookMedia = updateRecord(bookRows.__bookMedia || {});
    } else if (level === 'kitab') {
      const mediaRows = { ...(bookRows.__kitabMedia || {}) };
      mediaRows[selectedSittaKitab] = updateRecord(mediaRows[selectedSittaKitab] || {});
      bookRows.__kitabMedia = mediaRows;
    } else {
      const kitabRows = (bookRows[selectedSittaKitab] || []).map(bab => {
        if (bab.id !== targetId) return bab;
        if (level === 'bab') return updateRecord(bab);
        const hadithNumbers = (bab.hadithNumbers || []).map(row => {
          const oldNumber = typeof row === 'object' ? row.number : row;
          return String(oldNumber) === String(number) ? updateRecord(typeof row === 'object' ? row : { number: oldNumber }) : row;
        });
        return { ...bab, hadithNumbers };
      });
      bookRows[selectedSittaKitab] = kitabRows;
    }
    const updatedData = { ...sittaData, [bookId]: bookRows };
    const saved = await saveSittaData(updatedData, 'deleteContent');
    if (saved && level === 'kitab') {
      try {
        const cloudRecord = await submitSittaKitabMediaForApproval(selectedSittaBook, selectedSittaKitab, bookRows.__kitabMedia?.[selectedSittaKitab] || {});
        const nextBookRows = { ...(updatedData[bookId] || {}), __kitabMedia: { ...(updatedData[bookId]?.__kitabMedia || {}), [selectedSittaKitab]: cloudRecord } };
        const nextData = { ...updatedData, [bookId]: nextBookRows };
        setSittaData(nextData); await saveData(STORAGE.sitta, nextData);
      } catch (cloudError) {
        Alert.alert('محلي حذف شو؛ آنلاین بدلون pending پاتې شو', cloudError?.message || 'Cloudflare ته د حذف غوښتنه ونه لېږل شوه.');
      }
    }
    if (level === 'bab' || level === 'hadith') {
      const updatedBab = (bookRows[selectedSittaKitab] || []).find(row => row.id === targetId);
      if (updatedBab?.id === selectedSittaBab?.id) setSelectedSittaBab(updatedBab);
    }
  }

  function getSittaMediaFiles(media, kind) {
    if (!media) return [];
    const list = Array.isArray(media[`${kind}Files`]) ? media[`${kind}Files`] : [];
    if (list.length) return list.filter(file => file && file.uri);
    return media[kind] ? [{ id: `legacy-${kind}`, name: `${kind} فایل`, uri: media[kind] }] : [];
  }

  function openSittaMediaFile(file, kind, title, id) {
    if (!file?.uri) return;
    if (kind === 'audio') startAudio({ id: `sitta-${id}-${file.id || 'audio'}`, title: `${title} – ${file.name || 'آډیو'}`, audio: file.uri, scholar: '', section: selectedSittaBook?.name || 'حدیث' }, 0);
    else openPdf({ id: `sitta-${id}-${file.id || 'pdf'}`, title: `${title} – ${file.name || 'PDF'}`, pdf: file.uri }, 1);
  }

  function openSittaMedia(media, title, id) {
    if (media?.audio) startAudio({ id: `sitta-${id}`, title, audio: media.audio, scholar: '', section: selectedSittaBook?.name || 'حدیث' }, 0);
    if (media?.pdf) openPdf({ id: `sitta-${id}`, title, pdf: media.pdf }, 1);
  }

  async function addSittaBab() {
    if (!requireCloudflarePermission('createContent', 'د حدیثي باب د جوړولو اجازه نه لرئ.')) return;
    if (!sittaBabName.trim() || !selectedSittaBook || !selectedSittaKitab) {
      Alert.alert('خبرتیا', 'د باب نوم ولیکئ.');
      return;
    }
    const bookRows = sittaData[selectedSittaBook.id] || {};
    const kitabRows = bookRows[selectedSittaKitab] || [];
    const bab = { id: `bab-${Date.now()}`, name: sittaBabName.trim(), hadithNumbers: [], audio: '', pdf: '', audioFiles: [], pdfFiles: [] };
    await saveSittaData({ ...sittaData, [selectedSittaBook.id]: { ...bookRows, [selectedSittaKitab]: [...kitabRows, bab] } }, 'createContent');
    setSittaBabName('');
  }

  async function addSittaHadithNumber() {
    if (!requireCloudflarePermission('createContent', 'د حدیث شمېرې د ثبت اجازه نه لرئ.')) return;
    const number = sittaHadithNumber.trim();
    if (!number || !selectedSittaBook || !selectedSittaKitab || !selectedSittaBab) {
      Alert.alert('خبرتیا', 'د حدیث شمېره ولیکئ.');
      return;
    }
    if (!/^[0-9۰-۹٠-٩]+$/.test(number)) {
      Alert.alert('ناسمه شمېره', 'یوازې د حدیث شمېره ولیکئ.');
      return;
    }
    const audioSeconds = sittaHadithAudioTime.trim() ? parseMediaStartTime(sittaHadithAudioTime) : null;
    const pdfPage = sittaHadithPdfPage.trim() ? Number(sittaHadithPdfPage) : null;
    if (audioSeconds === null && sittaHadithAudioTime.trim()) { Alert.alert('ناسم وخت', 'د آډیو وخت د دقیقې:ثانیې په بڼه ولیکئ، لکه 12:35.'); return; }
    if (sittaHadithPdfPage.trim() && (!Number.isInteger(pdfPage) || pdfPage < 1)) { Alert.alert('ناسم مخ', 'د PDF مخ مثبته شمېره ولیکئ.'); return; }
    const bookRows = sittaData[selectedSittaBook.id] || {};
    const kitabRows = bookRows[selectedSittaKitab] || [];
    const updatedBabRows = kitabRows.map(bab => bab.id === selectedSittaBab.id ? { ...bab, hadithNumbers: [...(bab.hadithNumbers || []), { number, audio: '', pdf: '', audioFiles: [], pdfFiles: [], audioStartSeconds: audioSeconds, pdfPage }] } : bab);
    await saveSittaData({ ...sittaData, [selectedSittaBook.id]: { ...bookRows, [selectedSittaKitab]: updatedBabRows } }, 'createContent');
    const updatedBab = updatedBabRows.find(bab => bab.id === selectedSittaBab.id);
    setSelectedSittaBab(updatedBab);
    setSittaHadithNumber('');
    setSittaHadithAudioTime('');
    setSittaHadithPdfPage('');
  }

  async function toggleSittaHadithSharedResource(babId, hadithNumber, resourceId) {
    if (!selectedSittaBook || !selectedSittaKitab) return;
    const bookRows = { ...(sittaData[selectedSittaBook.id] || {}) };
    const babRows = (bookRows[selectedSittaKitab] || []).map(bab => {
      if (bab.id !== babId) return bab;
      const hadithNumbers = (bab.hadithNumbers || []).map(raw => {
        const row = typeof raw === 'object' ? raw : { number: raw };
        if (String(row.number) !== String(hadithNumber)) return raw;
        const ids = Array.isArray(row.sharedResourceIds) ? row.sharedResourceIds : [];
        const nextIds = ids.includes(resourceId) ? ids.filter(id => id !== resourceId) : [...ids, resourceId];
        return { ...row, sharedResourceIds: nextIds };
      });
      return { ...bab, hadithNumbers };
    });
    bookRows[selectedSittaKitab] = babRows;
    await saveSittaData({ ...sittaData, [selectedSittaBook.id]: bookRows });
    const updatedBab = babRows.find(row => row.id === babId);
    if (updatedBab) setSelectedSittaBab(updatedBab);
  }

  async function deleteSittaBab(babId) {
    if (!requireCloudflarePermission('deleteContent', 'د حدیثي باب د حذف اجازه نه لرئ.')) return;
    const bookRows = sittaData[selectedSittaBook.id] || {};
    const kitabRows = bookRows[selectedSittaKitab] || [];
    await saveSittaData({ ...sittaData, [selectedSittaBook.id]: { ...bookRows, [selectedSittaKitab]: kitabRows.filter(bab => bab.id !== babId) } }, 'deleteContent');
    if (selectedSittaBab?.id === babId) {
      setSelectedSittaBab(null);
      setScreen('sittaBabs');
    }
  }

  async function saveAdhkarReminders(rows) {
    setAdhkarReminders(rows);
    await saveData(STORAGE.adhkarReminders, rows);
  }

  function resetAdhkarReminderForm() {
    setAdhkarReminderTitle('');
    setAdhkarReminderDhikrId('');
    setAdhkarReminderDate(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10));
    setAdhkarReminderEndDate('');
    setAdhkarReminderTime('06:00');
    setAdhkarReminderRepeat('daily');
    setAdhkarReminderSound(true);
    setAdhkarReminderEnabled(true);
  }

  async function scheduleAdhkarReminder(plan) {
    const allowed = await requestNotificationPermission();
    if (!allowed) throw new Error('Notification permission denied');
    const ids = [];
    const [hour, minute] = plan.time.split(':').map(Number);
    const start = new Date(`${plan.date}T${plan.time}:00`);
    if (!isValidClock(plan.time) || Number.isNaN(start.getTime()) || start <= new Date()) throw new Error('Invalid start date/time');
    const end = plan.endDate ? new Date(`${plan.endDate}T23:59:59`) : null;
    if (end && (Number.isNaN(end.getTime()) || end < start)) throw new Error('Invalid end date');
    const content = {
      title: `میراث اسلام – ${plan.title}`,
      body: 'د خپل ټاکلي ذکر او دعا د لوستلو وخت دی.',
      sound: plan.sound !== false,
      data: { type: 'adhkar-reminder', dhikrId: plan.dhikrId || '', reminderId: plan.id },
      ...(Platform.OS === 'android' ? { channelId: plan.sound !== false ? 'adhkar-reminders' : 'adhkar-reminders-silent' } : {})
    };
    const todayLocal = new Date();
    todayLocal.setHours(0, 0, 0, 0);
    const startDay = new Date(start);
    startDay.setHours(0, 0, 0, 0);
    const startsToday = startDay.getTime() === todayLocal.getTime();
    if (plan.repeat === 'once') {
      ids.push(await Notifications.scheduleNotificationAsync({ content, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: start } }));
    } else if (!end && startsToday) {
      const trigger = plan.repeat === 'weekly'
        ? { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: start.getDay() === 0 ? 1 : start.getDay() + 1, hour, minute }
        : { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute };
      ids.push(await Notifications.scheduleNotificationAsync({ content, trigger }));
    } else {
      // د ټاکلې پای نېټې یا راتلونکې پیل نېټې لپاره جلا وختونه ثبتېږي.
      // که پای نېټه نه وي، لومړنۍ 60 پېښې مخکې ثبتېږي.
      const scheduleEnd = end || new Date(start);
      if (!end) scheduleEnd.setDate(scheduleEnd.getDate() + 60);
      const cursor = new Date(start);
      let count = 0;
      while (cursor <= scheduleEnd && count < 60) {
        const matches = plan.repeat === 'weekly' ? cursor.getDay() === start.getDay() : true;
        if (matches) {
          const when = new Date(cursor);
          when.setHours(hour, minute, 0, 0);
          if (when > new Date()) ids.push(await Notifications.scheduleNotificationAsync({ content, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when } }));
          count++;
        }
        cursor.setDate(cursor.getDate() + 1);
      }
      if (end) {
        const finish = new Date(end);
        finish.setHours(21, 0, 0, 0);
        if (finish > new Date()) ids.push(await Notifications.scheduleNotificationAsync({
          content: { title: 'میراث اسلام – د یادونې پای', body: `${plan.title}: د یادونې ټاکلې موده پای ته ورسېده.`, sound: plan.sound !== false, data: { type: 'adhkar-reminder-end', reminderId: plan.id } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: finish }
        }));
      }
    }
    return ids;
  }

  async function addAdhkarReminder() {
    if (!adhkarReminderTitle.trim()) { Alert.alert('خبرتیا', 'د یادونې نوم ولیکئ.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(adhkarReminderDate) || !isValidClock(adhkarReminderTime)) { Alert.alert('ناسم معلومات', 'نېټه YYYY-MM-DD او وخت 24 ساعته لکه 06:30 ولیکئ.'); return; }
    if (adhkarReminderEndDate && !/^\d{4}-\d{2}-\d{2}$/.test(adhkarReminderEndDate)) { Alert.alert('ناسمه نېټه', 'د پای نېټه د YYYY-MM-DD په بڼه ولیکئ.'); return; }
    if (settings.notificationsEnabled === false) { Alert.alert('خبرتیاوې بندې دي', 'لومړی د اپلیکیشن عمومي خبرتیاوې فعالې کړئ.'); return; }
    const plan = { id: `adhkar-${Date.now()}`, title: adhkarReminderTitle.trim(), dhikrId: adhkarReminderDhikrId || '', date: adhkarReminderDate, endDate: adhkarReminderEndDate || '', time: adhkarReminderTime, repeat: adhkarReminderRepeat, sound: adhkarReminderSound, enabled: adhkarReminderEnabled, notificationIds: [] };
    try {
      if (plan.enabled) plan.notificationIds = await scheduleAdhkarReminder(plan);
      await saveAdhkarReminders([plan, ...adhkarReminders]);
      resetAdhkarReminderForm();
      Alert.alert('بریالی شو', 'د اذکارو خبرتیا ثبت شوه.');
    } catch (error) {
      await Promise.all((plan.notificationIds || []).map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => null)));
      Alert.alert('ستونزه', 'خبرتیا ثبت نه شوه؛ نېټه، وخت او د خبرتیا اجازه وګورئ.');
    }
  }

  async function toggleAdhkarReminder(plan) {
    try {
      if (plan.enabled) {
        await Promise.all((plan.notificationIds || []).map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => null)));
        await saveAdhkarReminders(adhkarReminders.map(row => row.id === plan.id ? { ...row, enabled: false, notificationIds: [] } : row));
      } else {
        const next = { ...plan, enabled: true, notificationIds: [] };
        const ids = await scheduleAdhkarReminder(next);
        await saveAdhkarReminders(adhkarReminders.map(row => row.id === plan.id ? { ...next, notificationIds: ids } : row));
      }
    } catch (error) { Alert.alert('ستونزه', 'د خبرتیا حالت بدل نه شو.'); }
  }

  async function deleteAdhkarReminder(plan) {
    await Promise.all((plan.notificationIds || []).map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => null)));
    await saveAdhkarReminders(adhkarReminders.filter(row => row.id !== plan.id));
  }

  function openAdhkarResourceEditor() {
    if (!requireCloudflarePermission('createContent', 'د اذکارو د کتابونو او فایلونو د ثبت اجازه نه لرئ.')) return;
    clearForm();
    setQuranMode(false);
    setSelectedSection('دعاوې، اذکار او عبادتي لارښود');
    setFormResourceType('کتاب / بیان');
    setScreen('lessonEditor');
  }

  async function addDhikr() {
    if (!requireCloudflarePermission('createContent', 'د نوي ذکر د ثبت اجازه نه لرئ.')) return;
    if (!formTitle.trim() || !formText.trim()) {
      Alert.alert(
        'خبرتیا',
        'د ذکر نوم او متن ولیکئ.'
      );
      return;
    }

    const newDhikr = {
      id: Date.now().toString(),
      title: formTitle.trim(),
      text: formText.trim(),
      translation: formDescription,
      audio: formAudio || '',
      pdf: formPDF || '',
      count: Number(formCount) || 1,
      category: selectedFolder || 'عمومي اذکار',
      createdAt: new Date().toISOString()
    };

    await saveAdhkar([
      newDhikr,
      ...adhkar
    ]);

    clearForm();
    setScreen('adhkarFolder');
  }

  async function deleteDhikr(id) {
    if (!requireCloudflarePermission('deleteContent', 'د ذکر د حذف اجازه نه لرئ.')) return;
    Alert.alert('حذف', 'دا ذکر حذف کړئ؟', [
      { text: 'نه', style: 'cancel' },
      {
        text: 'هو',
        style: 'destructive',
        onPress: async () => {
          await saveAdhkar(
            adhkar.filter(item => item.id !== id)
          );
        }
      }
    ]);
  }

  // ==================================================
  // 26 - د علماوو کتابونه
  // ==================================================

  function getBookKey() {
    return `${selectedScholar}|${selectedSection}`;
  }

  function getOldBooks() {
    return books[getBookKey()] || [];
  }

  // د ټولو دودیزو کتابونو درسونه په یوه مرکزي فهرست کې راټولوي.
  // شمېرې د کتاب له اوسني ترتیب څخه محاسبه کېږي؛ د درس ثابت ID نه بدلېږي.
  function getAllBookLessons() {
    const rows = [];
    Object.entries(books || {}).forEach(([bookGroup, bookList]) => {
      (bookList || []).forEach(book => {
        let bookSequence = 0;
        (book.chapters || []).forEach((chapter, chapterIndex) => {
          (chapter.lessons || []).forEach((lesson, chapterLessonIndex) => {
            bookSequence += 1;
            rows.push({
              id: lesson.id,
              title: lesson.title || lesson.name || 'بې نومه درس',
              lesson,
              chapter,
              book,
              bookGroup,
              chapterSequence: chapterLessonIndex + 1,
              bookSequence,
              chapterTitle: chapter.title || '',
              bookTitle: book.title || '',
              scholar: lesson.scholar || chapter.scholar || book.scholar || '',
              section: lesson.section || chapter.section || book.section || ''
            });
          });
        });
      });
    });
    // د مرکزي علمي کتابتون (global_library) ټول درسونه او تعلیمي مواد هم ورزیاتېږي.
    const globalBookCounters = {};
    const globalFolderCounters = {};
    (globalItems || []).forEach(item => {
      if (!item || item.resourceType === 'arabicAcademicBook') return;
      const groupKey = item.bookId ? `book:${item.bookId}` : `folder:${item.section || ''}|${item.folderParent || ''}|${item.folder || ''}`;
      globalBookCounters[groupKey] = (globalBookCounters[groupKey] || 0) + 1;
      const folderKey = `${groupKey}|${item.folderParent || ''}|${item.folder || ''}`;
      globalFolderCounters[folderKey] = (globalFolderCounters[folderKey] || 0) + 1;
      rows.push({
        id: item.id,
        title: item.title || item.displayTitle || 'بې نومه درس',
        item,
        source: 'global',
        bookTitle: item.bookTitle || item.bookName || item.folder || item.section || 'عمومي مواد',
        chapterTitle: item.folderParent ? `${item.folderParent} / ${item.folder || ''}` : (item.folder || item.section || ''),
        scholar: item.scholar || '',
        section: item.section || '',
        chapterSequence: globalFolderCounters[folderKey],
        bookSequence: globalBookCounters[groupKey]
      });
    });
    return rows;
  }

  function openCatalogLesson(row) {
    if (!row) return;
    if (row.source === 'global') {
      setSelectedItem(row.item);
      setScreen('itemDetails');
      return;
    }
    setSelectedScholar(row.scholar || '');
    setSelectedSection(row.section || '');
    setSelectedBook(row.book);
    setSelectedItem(row.book);
    setScreen('oldBook');
  }

  function openScholar(name) {
    setSelectedScholar(name);
    ensureScholarTaxonomy(name);
    setSelectedSection('');
    setScreen('scholar');
  }

  function openOldCategory(section) {
    setSelectedSection(section);
    setScreen('oldCategory');
  }

  function openOldBook(book) {
    setSelectedBook(book);
    setSelectedItem(book);
    setScreen('oldBook');
  }

  // د ګډې آډیو لپاره د پیل وخت په mm:ss یا hh:mm:ss بڼه ثانیو ته اړوي.
  function parseMediaStartTime(value) {
    const raw = String(value || '').trim().replace(/[۰-۹٠-٩]/g, digit => ({'۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'}[digit] || digit));
    if (!raw) return 0;
    const parts = raw.split(':').map(Number);
    if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isInteger(n) || n < 0)) return null;
    if (parts[parts.length - 1] > 59 || (parts.length === 3 && parts[1] > 59)) return null;
    return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  async function addOldBook() {
    if (!requireCloudflarePermission('createContent', 'د کتاب د ثبت اجازه نه لرئ.')) return;
    if (!formTitle.trim()) {
      Alert.alert('خبرتیا', 'د کتاب نوم ولیکئ.');
      return;
    }

    const key = getBookKey();
    const current = books[key] || [];

    const newBook = {
      id: Date.now().toString(),
      title: formTitle.trim(),
      scholar: selectedScholar,
      section: selectedSection,
      audio: formAudioTracks[0]?.uri || formAudio || '',
      audioTracks: formAudioTracks,
      pdf: formPDF || '',
      chapters: []
    };

    await saveBooks({
      ...books,
      [key]: [
        ...current,
        newBook
      ]
    });

    clearForm();
  }

  async function deleteOldBook(bookId) {
    if (!requireCloudflarePermission('deleteContent', 'د کتاب د حذف اجازه نه لرئ.')) return;
    Alert.alert('حذف', 'دا کتاب حذف کړئ؟', [
      { text: 'نه', style: 'cancel' },
      {
        text: 'هو',
        style: 'destructive',
        onPress: async () => {
          const key = getBookKey();

          await saveBooks({
            ...books,
            [key]: (books[key] || []).filter(
              item => item.id !== bookId
            )
          });
        }
      }
    ]);
  }

  // ==================================================
  // 27 - د کتاب څپرکي اضافه کول
  // ==================================================

  async function addOldChapter() {
    if (!requireCloudflarePermission('createContent', 'د څپرکي د ثبت اجازه نه لرئ.')) return;
    if (!chapterName.trim() || !selectedItem) {
      Alert.alert(
        'خبرتیا',
        'د څپرکي نوم ولیکئ.'
      );
      return;
    }

    const parsedChapterStart = parseMediaStartTime(chapterAudioStart);
    if (parsedChapterStart === null || (chapterPdfPage.trim() && (!Number.isInteger(Number(chapterPdfPage)) || Number(chapterPdfPage) < 1))) {
      Alert.alert('ناسم معلومات', 'د آډیو وخت mm:ss ولیکئ (لکه 16:20) او د PDF مخ مثبته شمېره وټاکئ.');
      return;
    }
    const key = getBookKey();

    const updatedBooks = (books[key] || []).map(book =>
      book.id === selectedItem.id
        ? {
            ...book,
            chapters: [
              ...(book.chapters || []),
              {
                id: Date.now().toString(),
                title: chapterName.trim(),
                audio: formAudioTracks[0]?.uri || formAudio || '',
                audioTracks: formAudioTracks,
                pdf: formPDF || '',
                audioStartSeconds: parsedChapterStart,
                pdfPage: chapterPdfPage.trim() ? Number.parseInt(chapterPdfPage, 10) : null,
                scholar: selectedScholar,
                section: selectedSection,
                lessons: []
              }
            ]
          }
        : book
    );

    await saveBooks({
      ...books,
      [key]: updatedBooks
    });

    const refreshedBook = updatedBooks.find(book => book.id === selectedItem.id);
    setSelectedBook(refreshedBook);
    setSelectedItem(refreshedBook);

    setChapterName('');
    setChapterAudioStart('');
    setChapterPdfPage('');
    setFormAudio('');
    setFormAudioTracks([]);
    setFormPDF('');
    setFormPDFName('');
    setFormPDFCoverUri('');
    setEditorType('');
  }

  // ==================================================
  // 28 - د کتاب درس اضافه کول
  // ==================================================

  async function addOldLesson(chapterId) {
    if (!requireCloudflarePermission('createContent', 'د کتابي درس د ثبت اجازه نه لرئ.')) return;
    if (!lessonName.trim() || !selectedItem) {
      Alert.alert(
        'خبرتیا',
        'د درس نوم ولیکئ.'
      );
      return;
    }

    const parsedLessonStart = parseMediaStartTime(lessonAudioStart);
    if (parsedLessonStart === null || (lessonPdfPage.trim() && (!Number.isInteger(Number(lessonPdfPage)) || Number(lessonPdfPage) < 1))) {
      Alert.alert('ناسم معلومات', 'د آډیو وخت mm:ss ولیکئ (لکه 16:20) او د PDF مخ مثبته شمېره وټاکئ.');
      return;
    }
    const key = getBookKey();

    const updatedBooks = (books[key] || []).map(book => {
      if (book.id !== selectedItem.id) {
        return book;
      }

      return {
        ...book,
        chapters: (book.chapters || []).map(chapter =>
          chapter.id === chapterId
            ? {
                ...chapter,
                lessons: (() => {
                  const existingLessons = [...(chapter.lessons || [])];
                  const lesson = {
                    id: Date.now().toString(), title: lessonName.trim(),
                    audio: formAudioTracks[0]?.uri || formAudio || '', audioTracks: formAudioTracks,
                    pdf: formPDF || '', audioStartSeconds: parsedLessonStart,
                    pdfPage: lessonPdfPage.trim() ? Number.parseInt(lessonPdfPage, 10) : null,
                    scholar: selectedScholar, section: selectedSection,
                    bookTitle: selectedItem.title, chapterTitle: chapter.title
                  };
                  const requested = Number.parseInt(String(formSequenceNumber || '').trim(), 10);
                  const target = Number.isFinite(requested) && requested > 0 ? Math.min(requested - 1, existingLessons.length) : existingLessons.length;
                  existingLessons.splice(target, 0, lesson);
                  return existingLessons;
                })()
              }
            : chapter
        )
      };
    });

    await saveBooks({
      ...books,
      [key]: updatedBooks
    });

    const refreshedBook = updatedBooks.find(book => book.id === selectedItem.id);
    setSelectedBook(refreshedBook);
    setSelectedItem(refreshedBook);

    setLessonName('');
    setFormSequenceNumber('');
    setLessonAudioStart('');
    setLessonPdfPage('');
    setFormAudio('');
    setFormAudioTracks([]);
    setFormPDF('');
    setFormPDFName('');
    setFormPDFCoverUri('');
    setEditorType('');
  }

  // ==================================================
  // 29 - د کتاب څپرکي حذف
  // ==================================================

  function openBookAudio(resource, parentBook = (selectedBook || selectedItem)) {
    const audioUri = resource?.audio || parentBook?.audio || selectedBook?.audio || '';
    if (!audioUri) {
      Alert.alert('آډیو نشته', 'د دې درس یا د کتاب ګډه آډیو نه ده ثبت شوې.');
      return;
    }
    const playable = {
      id: `book-audio-${resource.id || parentBook?.id}`,
      title: resource.title || parentBook?.title || 'کتابي درس',
      audio: audioUri,
      scholar: resource.scholar || parentBook?.scholar || selectedScholar,
      section: resource.section || parentBook?.section || selectedSection,
      folder: parentBook?.title || '',
      sharedAudio: !resource?.audio && !!parentBook?.audio
    };
    const startSeconds = Number(resource?.audioStartSeconds ?? parentBook?.audioStartSeconds ?? selectedBook?.audioStartSeconds ?? 0);
    setMediaReturnScreen('oldBook');
    setSelectedItem(playable);
    startAudio(playable, Math.max(0, startSeconds) * 1000);
  }

  function openBookPDF(resource, parentBook = (selectedBook || selectedItem)) {
    const pdfUri = resource?.pdf || parentBook?.pdf || selectedBook?.pdf || '';
    if (!pdfUri) {
      Alert.alert('PDF نشته', 'د دې درس یا د کتاب ګډ PDF نه دی ثبت شوی.');
      return;
    }
    const readable = {
      id: `book-pdf-${resource.id || parentBook?.id}`,
      title: resource.title || parentBook?.title || 'کتابي درس',
      pdf: pdfUri,
      scholar: resource.scholar || parentBook?.scholar || selectedScholar,
      section: resource.section || parentBook?.section || selectedSection,
      folder: parentBook?.title || ''
    };
    const mappedPage = resource?.pdfPage ?? parentBook?.pdfPage ?? selectedBook?.pdfPage;
    const targetPage = Number(mappedPage) > 0 ? Number(mappedPage) : 1;
    setMediaReturnScreen('oldBook');
    setSelectedItem(readable);
    openPdf(readable, targetPage);
  }

  async function deleteOldChapter(chapterId) {
    if (!requireCloudflarePermission('deleteContent', 'د څپرکي د حذف اجازه نه لرئ.')) return;
    if (!selectedItem) return;

    const key = getBookKey();

    const updatedBooks = (books[key] || []).map(book =>
      book.id === selectedItem.id
        ? {
            ...book,
            chapters: (book.chapters || []).filter(
              chapter => chapter.id !== chapterId
            )
          }
        : book
    );

    await saveBooks({
      ...books,
      [key]: updatedBooks
    });

    const refreshedBook = updatedBooks.find(book => book.id === selectedItem.id);
    setSelectedBook(refreshedBook);
    setSelectedItem(refreshedBook);
  }

  // ==================================================
  // 30 - د لټون سیستم
  // ==================================================

  function getSearchResults() {
    const query = searchText.trim().toLocaleLowerCase();
    if (!query) return [];
    const matches = [];
    const has = value => String(value || '').toLocaleLowerCase().includes(query);

    globalItems.forEach(item => {
      if (has(`${item.displayTitle || ''} ${item.title} ${item.description} ${item.text} ${item.scholar} ${item.section} ${item.folder} ${item.folderParent} ${(item.audioTracks || []).map(file => file.name).join(' ')} ${(item.attachments || []).map(file => file.name).join(' ')} ${item.pdfDisplayName || ''}`)) {
        matches.push({ ...item, title: item.displayTitle || item.title, _resultType: 'lesson' });
      }
    });
    notes.forEach(item => {
      if (has(`${item.title} ${item.text}`)) matches.push({ ...item, _resultType: 'note', _resultLabel: 'شخصي نوټ' });
    });
    adhkar.forEach(item => {
      if (has(`${item.title} ${item.text} ${item.description} ${item.category}`)) matches.push({ ...item, _resultType: 'dhikr', _resultLabel: 'ذکر' });
    });
    [...new Set([...scholarNames, ...globalItems.map(item => item.scholar).filter(Boolean)])].forEach(name => {
      if (has(name)) matches.push({ id: `scholar-${name}`, title: name, scholar: name, _resultType: 'scholar', _resultLabel: 'د عالم علمي کتابتون' });
    });
    Object.entries(books || {}).forEach(([bookGroup, groupBooks]) => {
      (Array.isArray(groupBooks) ? groupBooks : []).forEach(book => {
        if (has(`${book.title} ${book.name} ${book.description} ${bookGroup}`)) {
          matches.push({ id: book.id || `book-${book.title}`, title: book.title || book.name || 'کتاب', description: book.description || '', _resultType: 'book', _resultSubtype: 'book', _resultLabel: 'کتاب', _book: book, _bookGroup: bookGroup });
        }
        (book.chapters || []).forEach(chapter => {
          if (has(`${chapter.title} ${chapter.name} ${book.title}`)) {
            matches.push({ id: chapter.id, title: chapter.title || chapter.name || 'څپرکی', description: book.title || '', _resultType: 'book', _resultSubtype: 'chapter', _chapter: chapter, _resultLabel: 'د کتاب څپرکی', _book: book, _bookGroup: bookGroup });
          }
          (chapter.lessons || []).forEach(lesson => {
            if (has(`${lesson.title} ${lesson.name} ${book.title} ${chapter.title}`)) {
              matches.push({ id: lesson.id, title: lesson.title || lesson.name || 'درس', description: book.title || '', _resultType: 'book', _resultSubtype: 'lesson', _chapter: chapter, _lesson: lesson, _resultLabel: 'د کتاب درس', _book: book, _bookGroup: bookGroup });
            }
          });
        });
      });
    });
    // د کتب تسعه او مشکاة کتابونه، بابونه، حدیث شمېرې او ثبت شوي فایلونه هم په لټون کې شامل دي.
    const sittaBookCatalog = [...SIHAH_SITTA, MISHKAT_BOOK];
    sittaBookCatalog.forEach(book => {
      const rows = sittaData?.[book.id] || {};
      const collectionLabel = book.id === 'mishkat' ? 'مشکاة المصابيح' : 'کتب تسعه';
      const kitabTitles = book.id === 'mishkat' ? MISHKAT_KITAB_TITLES : (SIHAH_SITTA_KITAB_TITLES[book.id] || []);
      const rootMedia = rows.__bookMedia || {};
      ['audio','pdf'].forEach(kind => getSittaMediaFiles(rootMedia, kind).forEach(file => {
        if (has(`${file.name} ${book.name} ${collectionLabel} عمومي`)) matches.push({ id:`sitta-root-file-${book.id}-${file.id}`, title:file.name, _resultType:'sittaFile', _sittaLevel:'book', _sittaKind:kind, _sittaFile:file, _sittaBook:book, _resultLabel:`${collectionLabel} · ${book.name} · عمومي ${kind === 'audio' ? 'آډیو' : 'PDF'}` });
      }));
      kitabTitles.forEach(kitab => {
        const kitabMedia = rows.__kitabMedia?.[kitab] || {};
        if (has(`${book.name} ${kitab} ${collectionLabel} ${getSittaMediaFiles(kitabMedia, 'audio').map(f => f.name).join(' ')} ${getSittaMediaFiles(kitabMedia, 'pdf').map(f => f.name).join(' ')}`)) {
          matches.push({ id: `sitta-${book.id}-${kitab}`, title: kitab, _resultType: 'sitta', _sittaLevel: 'kitab', _sittaBook: book, _sittaKitab: kitab, _resultLabel: `${collectionLabel} · ${book.name}` });
        }
        ['audio', 'pdf'].forEach(kind => getSittaMediaFiles(kitabMedia, kind).forEach(file => {
          if (has(`${file.name} ${kitab} ${book.name}`)) matches.push({ id: `sitta-file-${book.id}-${kitab}-${file.id}`, title: file.name, _resultType: 'sittaFile', _sittaLevel: 'kitab', _sittaKind: kind, _sittaFile: file, _sittaBook: book, _sittaKitab: kitab, _resultLabel: `${collectionLabel} · ${book.name} · ${kitab} · ${kind === 'audio' ? 'آډیو' : 'PDF'}` });
        }));
        (rows[kitab] || []).forEach(bab => {
          const babMediaNames = [...getSittaMediaFiles(bab, 'audio'), ...getSittaMediaFiles(bab, 'pdf')].map(f => f.name).join(' ');
          if (has(`${book.name} ${kitab} ${bab.name} ${collectionLabel} ${babMediaNames}`)) matches.push({ id: bab.id, title: bab.name, _resultType: 'sitta', _sittaLevel: 'bab', _sittaBook: book, _sittaKitab: kitab, _sittaBab: bab, _resultLabel: `${collectionLabel} · ${book.name} · ${kitab}` });
          ['audio', 'pdf'].forEach(kind => getSittaMediaFiles(bab, kind).forEach(file => {
            if (has(`${file.name} ${bab.name} ${kitab} ${book.name}`)) matches.push({ id: `sitta-file-${book.id}-${bab.id}-${file.id}`, title: file.name, _resultType: 'sittaFile', _sittaLevel: 'bab', _sittaKind: kind, _sittaFile: file, _sittaBook: book, _sittaKitab: kitab, _sittaBab: bab, _resultLabel: `${collectionLabel} · ${book.name} · ${kitab} · ${bab.name} · ${kind === 'audio' ? 'آډیو' : 'PDF'}` });
          }));
          (bab.hadithNumbers || []).forEach(entry => {
            const number = typeof entry === 'object' ? entry.number : entry;
            const media = typeof entry === 'object' ? entry : {};
            const names = [...getSittaMediaFiles(media, 'audio'), ...getSittaMediaFiles(media, 'pdf')].map(f => f.name).join(' ');
            if (has(`${book.name} ${kitab} ${bab.name} ${number} حدیث ${collectionLabel} ${names}`)) matches.push({ id: `${bab.id}-${number}`, title: `حدیث ${number}`, _resultType: 'sitta', _sittaLevel: 'hadith', _sittaBook: book, _sittaKitab: kitab, _sittaBab: bab, _sittaHadithNumber: String(number), _resultLabel: `${collectionLabel} · ${book.name} · ${kitab} · ${bab.name}` });
            ['audio', 'pdf'].forEach(kind => getSittaMediaFiles(media, kind).forEach(file => {
              if (has(`${file.name} ${number} ${bab.name} ${kitab} ${book.name}`)) matches.push({ id: `sitta-file-${book.id}-${bab.id}-${number}-${file.id}`, title: file.name, _resultType: 'sittaFile', _sittaLevel: 'hadith', _sittaKind: kind, _sittaFile: file, _sittaBook: book, _sittaKitab: kitab, _sittaBab: bab, _sittaHadithNumber: String(number), _resultLabel: `${collectionLabel} · ${book.name} · ${kitab} · ${bab.name} · حدیث ${number} · ${kind === 'audio' ? 'آډیو' : 'PDF'}` });
            }));
          });
        });
      });
    });
    return matches.slice(0, 250);
  }

  function openSittaSearchFileManager(item) {
    if (!item?._sittaBook) return;
    setSelectedSittaBook(item._sittaBook);
    setSelectedSittaKitab(item._sittaKitab || '');
    setSittaCollection(item._sittaBook.id === 'mishkat' ? 'mishkat' : 'kutubTisah');
    if (item._sittaBab) setSelectedSittaBab(item._sittaBab);
    setScreen(item._sittaLevel === 'book' || item._sittaLevel === 'kitab' ? (item._sittaLevel === 'book' ? 'sittaKitabs' : 'sittaBabs') : 'sittaBabDetails');
  }

  async function saveSearchInlineEdit(item) {
    if (item?._resultType !== 'note' && !requireCloudflarePermission('editContent', 'د لټون له لارې د دې موادو د اصلاح اجازه نه لرئ.')) return;
    const value = searchEditValue.trim();
    if (!value) { Alert.alert('خبرتیا', 'نوی نوم یا شمېره ولیکئ.'); return; }
    if (item._resultType === 'lesson') {
      await saveGlobalItems(globalItems.map(row => row.id === item.id ? { ...row, title: value, displayTitle: value } : row));
    } else if (item._resultType === 'note') {
      await saveNotes(notes.map(row => row.id === item.id ? { ...row, title: value } : row));
    } else if (item._resultType === 'dhikr') {
      await saveAdhkar(adhkar.map(row => row.id === item.id ? { ...row, title: value } : row));
    } else if (item._resultType === 'book') {
      const group = item._bookGroup;
      const updated = (Array.isArray(books[group]) ? books[group] : []).map(book => {
        const sameBook = item._book?.id ? book.id === item._book.id : book.title === item._book?.title;
        if (!sameBook) return book;
        if (item._resultSubtype === 'book') return { ...book, title: value };
        const chapters = (book.chapters || []).map(chapter => {
          const sameChapter = item._chapter?.id ? chapter.id === item._chapter.id : chapter.title === item._chapter?.title;
          if (!sameChapter) return chapter;
          if (item._resultSubtype === 'chapter') return { ...chapter, title: value };
          return { ...chapter, lessons: (chapter.lessons || []).map(lesson => (item._lesson?.id ? lesson.id === item._lesson.id : lesson.title === item._lesson?.title) ? { ...lesson, title: value } : lesson) };
        });
        return { ...book, chapters };
      });
      await saveBooks({ ...books, [group]: updated });
    } else if (item._resultType === 'sitta') {
      const bookId = item._sittaBook?.id;
      const bookRows = { ...(sittaData[bookId] || {}) };
      const kitabRows = (bookRows[item._sittaKitab] || []).map(bab => {
        if (item._sittaLevel === 'bab' && bab.id === item._sittaBab?.id) return { ...bab, name: value };
        if (item._sittaLevel === 'hadith' && bab.id === item._sittaBab?.id) {
          const duplicate = (bab.hadithNumbers || []).some(row => String(typeof row === 'object' ? row.number : row) === value && String(typeof row === 'object' ? row.number : row) !== String(item._sittaHadithNumber));
          if (duplicate) { Alert.alert('تکراري شمېره', 'دا د حدیث شمېره په همدې باب کې شته.'); return bab; }
          return { ...bab, hadithNumbers: (bab.hadithNumbers || []).map(row => {
            const oldNumber = String(typeof row === 'object' ? row.number : row);
            return oldNumber === String(item._sittaHadithNumber) ? (typeof row === 'object' ? { ...row, number: value } : value) : row;
          }) };
        }
        return bab;
      });
      bookRows[item._sittaKitab] = kitabRows;
      await saveSittaData({ ...sittaData, [bookId]: bookRows });
    } else if (item._resultType === 'sittaFile') {
      const bookId = item._sittaBook?.id;
      const bookRows = { ...(sittaData[bookId] || {}) };
      const renameRecord = record => {
        const key = `${item._sittaKind}Files`;
        const list = Array.isArray(record[key]) && record[key].length ? record[key] : getSittaMediaFiles(record, item._sittaKind);
        return { ...record, [key]: list.map(file => file.id === item._sittaFile?.id ? { ...file, originalName: file.originalName || file.name || '', name: value, displayName: value } : file) };
      };
      if (item._sittaLevel === 'book') {
        bookRows.__bookMedia = renameRecord(bookRows.__bookMedia || {});
      } else if (item._sittaLevel === 'kitab') {
        const media = { ...(bookRows.__kitabMedia || {}) };
        media[item._sittaKitab] = renameRecord(media[item._sittaKitab] || {});
        bookRows.__kitabMedia = media;
      } else {
        bookRows[item._sittaKitab] = (bookRows[item._sittaKitab] || []).map(bab => {
          if (bab.id !== item._sittaBab?.id) return bab;
          if (item._sittaLevel === 'bab') return renameRecord(bab);
          return { ...bab, hadithNumbers: (bab.hadithNumbers || []).map(row => {
            const oldNumber = String(typeof row === 'object' ? row.number : row);
            if (oldNumber !== String(item._sittaHadithNumber)) return row;
            return renameRecord(typeof row === 'object' ? row : { number: oldNumber });
          }) };
        });
      }
      await saveSittaData({ ...sittaData, [bookId]: bookRows });
    }
    setSearchEditingKey('');
    setSearchEditValue('');
  }

  function openSearchResult(item) {
    if (item._resultType === 'note') { openNote(item); return; }
    if (item._resultType === 'scholar') { openScholar(item.scholar || item.title); return; }
    if (item._resultType === 'dhikr') { setSelectedDhikr(item); setScreen('dhikrDetails'); return; }
    if (item._resultType === 'sittaFile') {
      setSelectedSittaBook(item._sittaBook);
      setSelectedSittaKitab(item._sittaKitab);
      if (item._sittaBab) setSelectedSittaBab(item._sittaBab);
      setSittaCollection(item._sittaBook?.id === 'mishkat' ? 'mishkat' : 'kutubTisah');
      openSittaMediaFile(item._sittaFile, item._sittaKind, item._sittaKitab, item.id);
      return;
    }
    if (item._resultType === 'sitta') {
      setSelectedSittaBook(item._sittaBook);
      setSelectedSittaKitab(item._sittaKitab);
      if (item._sittaBab) setSelectedSittaBab(item._sittaBab);
      setSittaCollection(item._sittaBook?.id === 'mishkat' ? 'mishkat' : 'kutubTisah');
      setScreen(item._sittaLevel === 'book' ? 'sittaKitabs' : item._sittaLevel === 'kitab' ? 'sittaBabs' : 'sittaBabDetails');
      return;
    }
    if (item._resultType === 'book') {
      const [scholar, section] = String(item._bookGroup || '').split('|');
      setSelectedScholar(scholar || '');
      setSelectedSection(section || '');
      setSelectedItem(item._book || item);
      setScreen('oldBook');
      return;
    }
    openItem(item);
  }

  async function deleteSearchResult(item) {
    if (item?._resultType !== 'note' && !requireCloudflarePermission('deleteContent', 'د لټون له لارې د دې موادو د حذف اجازه نه لرئ.')) return;
    const kind = item._resultType === 'sittaFile' ? 'د فایل' : item._resultType === 'sitta' && item._sittaLevel === 'bab' ? 'باب' : item._resultType === 'sitta' && item._sittaLevel === 'hadith' ? 'حدیث' : item._resultType === 'lesson' ? 'درس' : item._resultType === 'note' ? 'نوټ' : item._resultType === 'dhikr' ? 'ذکر' : item._resultSubtype === 'chapter' ? 'څپرکی' : item._resultSubtype === 'lesson' ? 'د کتاب درس' : 'کتاب';
    Alert.alert(`${kind} حذف`, `ایا «${item.title}» حذف کول غواړئ؟`, [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، حذف یې کړه', style: 'destructive', onPress: async () => {
        if (item._resultType === 'lesson') { await saveGlobalItems(globalItems.filter(row => row.id !== item.id)); await saveFavorites(favorites.filter(row => row.id !== item.id)); }
        else if (item._resultType === 'note') await saveNotes(notes.filter(row => row.id !== item.id));
        else if (item._resultType === 'dhikr') await saveAdhkar(adhkar.filter(row => row.id !== item.id));
        else if (item._resultType === 'book') {
          const group = item._bookGroup;
          const list = Array.isArray(books[group]) ? books[group] : [];
          const updated = list.map(book => {
            const sameBook = item._book?.id ? book.id === item._book.id : book.title === item._book?.title;
            if (!sameBook) return book;
            if (item._resultSubtype === 'book') return null;
            const sameChapter = ch => item._chapter?.id ? ch.id === item._chapter.id : ch.title === item._chapter?.title;
            if (item._resultSubtype === 'chapter') return { ...book, chapters: (book.chapters || []).filter(ch => !sameChapter(ch)) };
            const sameLesson = ls => item._lesson?.id ? ls.id === item._lesson.id : ls.title === item._lesson?.title;
            return { ...book, chapters: (book.chapters || []).map(ch => !sameChapter(ch) ? ch : { ...ch, lessons: (ch.lessons || []).filter(ls => !sameLesson(ls)) }) };
          }).filter(Boolean);
          await saveBooks({ ...books, [group]: updated });
        } else if (item._resultType === 'sittaFile' || item._resultType === 'sitta') {
          const bookId = item._sittaBook?.id;
          const bookRows = { ...(sittaData[bookId] || {}) };
          if (item._resultType === 'sittaFile') {
            const kindKey = `${item._sittaKind}Files`;
            const removeFromRecord = record => {
              const current = Array.isArray(record[kindKey]) && record[kindKey].length ? record[kindKey] : getSittaMediaFiles(record, item._sittaKind);
              const remaining = current.filter(file => file.id !== item._sittaFile?.id);
              return { ...record, [kindKey]: remaining, [item._sittaKind]: remaining[0]?.uri || '' };
            };
            if (item._sittaLevel === 'book') {
              bookRows.__bookMedia = removeFromRecord(bookRows.__bookMedia || {});
            } else if (item._sittaLevel === 'kitab') {
              const media = { ...(bookRows.__kitabMedia || {}) };
              media[item._sittaKitab] = removeFromRecord(media[item._sittaKitab] || {});
              bookRows.__kitabMedia = media;
            } else {
              bookRows[item._sittaKitab] = (bookRows[item._sittaKitab] || []).map(bab => {
                if (bab.id !== item._sittaBab?.id) return bab;
                if (item._sittaLevel === 'bab') return removeFromRecord(bab);
                return { ...bab, hadithNumbers: (bab.hadithNumbers || []).map(row => {
                  const n = String(typeof row === 'object' ? row.number : row);
                  return n === String(item._sittaHadithNumber) ? removeFromRecord(typeof row === 'object' ? row : { number: n }) : row;
                }) };
              });
            }
          } else if (item._sittaLevel === 'bab') {
            bookRows[item._sittaKitab] = (bookRows[item._sittaKitab] || []).filter(bab => bab.id !== item._sittaBab?.id);
          } else if (item._sittaLevel === 'hadith') {
            bookRows[item._sittaKitab] = (bookRows[item._sittaKitab] || []).map(bab => bab.id !== item._sittaBab?.id ? bab : { ...bab, hadithNumbers: (bab.hadithNumbers || []).filter(row => String(typeof row === 'object' ? row.number : row) !== String(item._sittaHadithNumber)) });
          }
          await saveSittaData({ ...sittaData, [bookId]: bookRows });
        }
      }}
    ]);
  }

  function openItem(item) {
    setSelectedItem(item);
    setScreen('itemDetails');
  }

  function openEditGlobalItem(item) {
    if (!requireCloudflarePermission('editContent', 'د موجودو درسونو د اصلاح اجازه نه لرئ.')) return;
    if (!item?.id) return;
    setEditingGlobalItemId(item.id);
    setFormReuseSourceId('');
    setSelectedItem(item);
    setFormTitle(item.title || '');
    setFormSequenceNumber(String(Number(item.folderSortOrder ?? item.sortOrder ?? 0) + 1));
    setFormDescription(item.description || '');
    setFormText(item.text || '');
    const tracks = Array.isArray(item.audioTracks) && item.audioTracks.length
      ? item.audioTracks
      : (item.audio ? [{ id: `legacy-audio-${item.id}`, name: 'آډیو', uri: item.audio, mimeType: 'audio/*' }] : []);
    setFormAudioTracks(tracks);
    setFormAudio(tracks[0]?.uri || item.audio || '');
    setFormAttachments(Array.isArray(item.attachments) ? item.attachments : []);
    setFormPDF(item.pdf || '');
    setFormPDFSize(Number(item.pdfSize || 0));
    setFormPDFName(item.pdfName || item.pdfDisplayName || '');
    setFormPDFCoverUri(item.pdfCoverUri || '');
    setFormVideo(item.video || '');
    setFormAudioStartSeconds(item.audioStartSeconds != null ? String(item.audioStartSeconds) : '');
    setFormAudioEndSeconds(item.audioEndSeconds != null ? String(item.audioEndSeconds) : '');
    setFormPdfPage(item.pdfPage != null ? String(item.pdfPage) : '');
    setFormLinkedGeneralMaterialId(item.linkedGeneralMaterialId || '');
    const legacyLinkedSource = globalItems.find(row => row.id === item.linkedGeneralMaterialId);
    setFormLinkedAudioMaterialId(item.linkedAudioTrackId ? `${item.linkedAudioMaterialId}::track::${item.linkedAudioTrackId}` : (item.linkedAudioMaterialId || (legacyLinkedSource && (legacyLinkedSource.audio || legacyLinkedSource.audioTracks?.length) ? item.linkedGeneralMaterialId : '')));
    setFormLinkedPdfMaterialId(item.linkedPdfMaterialId || (legacyLinkedSource?.pdf ? item.linkedGeneralMaterialId : ''));
    setFormLinkedAudioStartSeconds(item.linkedAudioStartSeconds != null ? String(item.linkedAudioStartSeconds) : '');
    setFormLinkedPdfPage(item.linkedPdfPage != null ? String(item.linkedPdfPage) : '');
    setFormSharedResourceIds(Array.isArray(item.sharedResourceIds) ? item.sharedResourceIds : []);
    setFormSharedResourceSettings(item.sharedResourceSettings || {});
    setFormLanguage(item.language || 'پښتو');
    setFormMadhhab(item.madhhab || '');
    setFormResourceType(item.resourceCategory || item.resourceType || 'درس');
    setFormSource(item.source || '');
    setFormPermission(item.permission || '');
    setFormScholar(item.scholar || '');
    setFormLevel(item.level || 'تمهیدي او ابتدایي');
    setFormSurah(item.surah || '');
    setFormAyah(item.ayah || '');
    setFormPageMap((item.pageMap || []).map(row => `${row.surah ? `${row.surah}:` : ''}${row.fromAyah}-${row.toAyah}=${row.page}`).join('; '));
    setFormAudioMap((item.audioMap || []).map(row => `${row.surah}:${row.ayah}=${Math.floor(row.startSeconds / 60)}:${String(row.startSeconds % 60).padStart(2, '0')}`).join('; '));
    setSelectedSection(item.section || selectedSection);
    setSelectedFolder(item.folder || selectedFolder);
    setSelectedAcademicType(item.academicType || '');
    const editSurah = QURAN_SURAHS.find(row => row.number === Number(item.academicSurahNumber));
    setSelectedAcademicSurah(editSurah || null);
    setSelectedAcademicAyah(item.academicAyahNumber || '');
    setSelectedAcademicBook(item.bookId ? globalItems.find(row => row.id === item.bookId) || null : null);
    const inferredParent = item.folderParent || (item.folder === selectedFolder ? selectedFolderParent : '');
    setFormFolderParentChoice(inferredParent);
    setSelectedFolderParent(inferredParent);
    setGeneralMaterialsScope(item.generalScope || '');
    setQuranMode(item.resourceType === 'quran');
    setScreen(item.resourceType === 'arabicAcademicBook' ? 'arabicBookEditor' : 'lessonEditor');
  }

  function openGeneralMaterials() {
    setGeneralMaterialsScope(selectedFolderParent ? 'subfolder' : 'main');
    setScreen('generalMaterials');
  }

  function openAddGeneralMaterial() {
    if (!requireCloudflarePermission('createContent', 'د نویو عمومي موادو د ثبت اجازه نه لرئ.')) return;
    clearForm();
    setSelectedAcademicBook(null);
    setSelectedAcademicType('');
    setEditingGlobalItemId('');
    setGeneralMaterialsScope(selectedFolderParent ? 'subfolder' : 'main');
    setFormFolderParentChoice(selectedFolderParent || '');
    setScreen('lessonEditor');
  }

  function getGeneralAssignmentKey(section = selectedSection, parent = selectedFolderParent, child = selectedFolder) {
    return `${canonicalSection(section)}::${parent}::${child}`;
  }

  function getAssignedGeneralMaterialRows() {
    const rows = folderAdmin.generalMaterialAssignments?.[getGeneralAssignmentKey()] || [];
    return rows.map(row => typeof row === 'string' ? { itemId: row } : row).filter(row => row?.itemId);
  }

  function getAssignedGeneralMaterialIds() {
    return getAssignedGeneralMaterialRows().map(row => row.itemId);
  }

  function getGeneralMaterialAssignment(itemId) {
    return getAssignedGeneralMaterialRows().find(row => row.itemId === itemId) || null;
  }


  function getQuranAyahAssignmentKey(surahNumber, ayahNumber, type = selectedAcademicType) {
    return `${type}::${Number(surahNumber)}::${Number(ayahNumber)}`;
  }

  function getQuranAyahAssignedRows(surahNumber = selectedAcademicSurah?.number, ayahNumber = selectedAcademicAyah) {
    const key = getQuranAyahAssignmentKey(surahNumber, ayahNumber);
    const rows = folderAdmin.quranAcademicAssignments?.[key] || [];
    return rows.map(row => typeof row === 'string' ? { itemId: row } : row).filter(row => row?.itemId);
  }

  async function toggleQuranAyahAssignment(itemId, surahNumber = selectedAcademicSurah?.number, ayahNumber = selectedAcademicAyah) {
    const key = getQuranAyahAssignmentKey(surahNumber, ayahNumber);
    const assignments = { ...(folderAdmin.quranAcademicAssignments || {}) };
    const rows = getQuranAyahAssignedRows(surahNumber, ayahNumber);
    assignments[key] = rows.some(row => row.itemId === itemId)
      ? rows.filter(row => row.itemId !== itemId)
      : [...rows, { itemId, audioStartSeconds: null, pdfPage: null }];
    if (!assignments[key].length) delete assignments[key];
    await saveFolderAdmin({ ...folderAdmin, quranAcademicAssignments: assignments });
  }

  async function saveQuranAyahAssignmentPoint(itemId, field, rawValue, surahNumber = selectedAcademicSurah?.number, ayahNumber = selectedAcademicAyah) {
    const value = String(rawValue || '').trim();
    let parsed = null;
    if (value) {
      if (field === 'audioStartSeconds') {
        const parts = value.split(':');
        parsed = parts.length === 2 ? Number(parts[0]) * 60 + Number(parts[1]) : Number(value);
        if (!Number.isFinite(parsed) || parsed < 0 || (parts.length === 2 && (!/^\d+$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || Number(parts[1]) > 59))) {
          Alert.alert('ناسم آډیو وخت', 'وخت په ثانیو یا دقیقې:ثانیې ولیکئ؛ لکه 01:35.'); return;
        }
      } else {
        parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1) { Alert.alert('ناسم PDF مخ', 'د PDF مخ مثبت بشپړ عدد ولیکئ.'); return; }
      }
    }
    const key = getQuranAyahAssignmentKey(surahNumber, ayahNumber);
    const assignments = { ...(folderAdmin.quranAcademicAssignments || {}) };
    const rows = getQuranAyahAssignedRows(surahNumber, ayahNumber);
    assignments[key] = rows.map(row => row.itemId === itemId ? { ...row, [field]: parsed } : row);
    await saveFolderAdmin({ ...folderAdmin, quranAcademicAssignments: assignments });
  }

  async function toggleGeneralMaterialAssignment(itemId) {
    const key = getGeneralAssignmentKey();
    const assignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
    const current = getAssignedGeneralMaterialRows();
    assignments[key] = current.some(row => row.itemId === itemId)
      ? current.filter(row => row.itemId !== itemId)
      : [...current, { itemId, audioStartSeconds: null, pdfPage: null }];
    if (!assignments[key].length) delete assignments[key];
    await saveFolderAdmin({ ...folderAdmin, generalMaterialAssignments: assignments });
  }

  async function saveGeneralMaterialAssignmentPoint(itemId, field, rawValue) {
    const value = String(rawValue || '').trim();
    let parsed = null;
    if (value) {
      if (field === 'audioStartSeconds') {
        const parts = value.split(':');
        parsed = parts.length === 2 ? Number(parts[0]) * 60 + Number(parts[1]) : Number(value);
        if (!Number.isFinite(parsed) || parsed < 0 || (parts.length === 2 && (!/^\d+$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || Number(parts[1]) > 59))) {
          Alert.alert('ناسم آډیو وخت', 'وخت په ثانیو یا دقیقې:ثانیې ولیکئ؛ لکه 90 یا 01:30.'); return;
        }
      } else {
        parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1) { Alert.alert('ناسم PDF مخ', 'د PDF مخ مثبت بشپړ عدد ولیکئ.'); return; }
      }
    }
    const key = getGeneralAssignmentKey();
    const assignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
    const rows = getAssignedGeneralMaterialRows();
    const next = rows.map(row => row.itemId === itemId ? { ...row, [field]: parsed } : row);
    assignments[key] = next;
    await saveFolderAdmin({ ...folderAdmin, generalMaterialAssignments: assignments });
  }

  // د درس لپاره یوازې د ټاکل شوي اصلي/فرعي فولډر عمومي فایلونه؛ هېڅ فایل په اتومات ډول نه نښلول کېږي.
  function getLessonLinkableGeneralMaterials() {
    const mainFolderName = formFolderParentChoice || selectedFolder;
    if (!mainFolderName) return [];
    const mainFolderItems = globalItems.filter(item =>
      item.isGeneralMaterial === true && item.generalScope === 'main' &&
      item.section === selectedSection && item.folder === mainFolderName
    ).map(item => ({ ...item, _lessonSourceScope: 'اصلي فولډر' }));
    const subFolderItems = formFolderParentChoice && selectedFolder ? globalItems.filter(item =>
      item.isGeneralMaterial === true && item.generalScope === 'subfolder' &&
      item.section === selectedSection && item.folder === selectedFolder &&
      (item.generalParentFolder || item.folderParent || '') === formFolderParentChoice
    ).map(item => ({ ...item, _lessonSourceScope: 'فرعي فولډر' })) : [];
    return [...mainFolderItems, ...subFolderItems];
  }

  function getLessonLinkableAudioMaterials() {
    return getLessonLinkableGeneralMaterials().flatMap(row => {
      const tracks = Array.isArray(row.audioTracks) ? row.audioTracks.filter(track => track?.uri) : [];
      if (tracks.length) return tracks.map((track, index) => ({
        ...row,
        id: `${row.id}::track::${track.id || index}`,
        sourceId: row.id,
        trackId: track.id || String(index),
        audioUri: track.uri,
        displayTitle: `${row.title} · ${track.name || `کلیپ ${index + 1}`}`
      }));
      return row.audio ? [{ ...row, sourceId: row.id, audioUri: row.audio, displayTitle: row.title }] : [];
    });
  }

  function getLessonLinkablePdfMaterials() {
    return getLessonLinkableGeneralMaterials().filter(row => !!row.pdf);
  }

  function getGeneralMaterialItems() {
    const local = globalItems.filter(item => item.isGeneralMaterial === true && item.section === selectedSection && (
      generalMaterialsScope === 'subfolder'
        ? item.generalScope === 'subfolder' && item.folder === selectedFolder && (item.generalParentFolder || item.folderParent || selectedFolderParent) === selectedFolderParent
        : item.generalScope === 'main' && item.folder === selectedFolder
    ));
    if (generalMaterialsScope !== 'subfolder' || !selectedFolderParent) return local;
    const selectedAssignments = getAssignedGeneralMaterialRows();
    const linked = globalItems.filter(item => selectedAssignments.some(row => row.itemId === item.id) && item.isGeneralMaterial === true && item.generalScope === 'main' && item.section === selectedSection && item.folder === selectedFolderParent);
    return [...linked.map(item => { const link = selectedAssignments.find(row => row.itemId === item.id) || {}; return { ...item, audioStartSeconds: link.audioStartSeconds ?? item.audioStartSeconds, pdfPage: link.pdfPage ?? item.pdfPage, _inheritedGeneral: true, _linkedAudioStartSeconds: link.audioStartSeconds, _linkedPdfPage: link.pdfPage }; }), ...local];
  }

  // ==================================================
  // 31 - د علمي برخو پرانیستل
  // ==================================================

  function canonicalSection(section) {
    return LEGACY_SECTION_MAP[section] || section;
  }

  // د تزکیه نفس د فولډر د پخواني او نوي املا دواړو نومونو لپاره ثابت نوم.
  // د ښودلو نوم نه بدلوي؛ یوازې د زړو درسونو د موندلو پر مهال نومونه سره برابروي.
  function canonicalFolderName(folder) {
    const value = getFolderNameValue(folder);
    const normalized = value.normalize('NFC').replace(/[\u0640\u064B-\u065F\u0670]/g, '').replace(/\s+/g, ' ').trim();
    if (['تزکیه نفس', 'تزکیة النفس', 'تزکیة النفوس', 'تزکیه نفوس'].includes(normalized)) return 'تزکیه نفس';
    return normalized;
  }

  function getFolderNameValue(value, depth = 0) {
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return '';
    const keys = [
      'name', 'folderName', 'folder_name', 'folderTitle', 'folder_title', 'folderLabel', 'folder_label',
      'namePs', 'name_ps', 'pashtoName', 'pashto_name', 'titlePs', 'title_ps', 'labelPs', 'label_ps',
      'displayName', 'display_name', 'displayTitle', 'display_title', 'arabicName', 'arabic_name',
      'title', 'label', 'value', 'text', 'display', 'caption', 'folder', 'child', 'data'
    ];
    for (const key of keys) {
      const candidate = value[key];
      if (typeof candidate === 'string' || typeof candidate === 'number') {
        const text = String(candidate).trim();
        if (text && text !== '[object Object]') return text;
      }
      if (candidate && typeof candidate === 'object') {
        const nested = getFolderNameValue(candidate, depth + 1);
        if (nested) return nested;
      }
    }
    // د نااشنا زاړه جوړښتونو لپاره: لومړی غیرتخنیکي متن واخله، نه [object Object] او نه ID.
    const ignored = new Set(['id', 'key', 'uid', 'uuid', 'sortOrder', 'sort_order', 'createdAt', 'updatedAt', 'index', 'order']);
    for (const [key, candidate] of Object.entries(value)) {
      if (ignored.has(key)) continue;
      if (typeof candidate === 'string' || typeof candidate === 'number') {
        const text = String(candidate).trim();
        if (text && text !== '[object Object]' && !/^[-_a-z0-9]{12,}$/i.test(text)) return text;
      }
    }
    return '';
  }

  // د پخوانیو/نویو ذخیره شویو دواړو جوړښتونو ملاتړ: child کېدای شي متن وي یا {name: ...} object.
  // دا یوازې د ښودلو لپاره normalize کوي؛ اصلي Cloudflare معلومات نه بدلوي.
  function getDeletedDefaultFolderMap(section) {
    const canonical = canonicalSection(section);
    const saved = folderAdmin.deletedDefaultFolders?.[canonical] || {};
    return {
      roots: new Set(Array.isArray(saved.roots) ? saved.roots.map(getFolderNameValue).filter(Boolean) : []),
      children: saved.children && typeof saved.children === 'object' ? saved.children : {}
    };
  }

  function normalizeFolderRows(source) {
    const sourceRows = Array.isArray(source) ? source : (source && typeof source === 'object'
      ? Object.entries(source).map(([key, value]) => value && typeof value === 'object' && !Array.isArray(value) ? { ...value, name: getFolderNameValue(value) || key } : { name: key, children: value })
      : []);
    // د یوه نوم لرونکي تکراري ریکارډونه په یوه فولډر کې یوځای کړه؛ ماشومان او ثابت ID وساته.
    const byName = new Map();
    sourceRows.forEach(row => {
      const raw = row && typeof row === 'object' && !Array.isArray(row) ? row : { name: row };
      const name = getFolderNameValue(raw.name ?? raw.folderName ?? raw.folder_name ?? raw.title ?? raw.label ?? raw.folder ?? raw);
      if (!name) return;
      let rawChildren = Array.isArray(raw.children) ? raw.children : [];
      if (!Array.isArray(raw.children) && raw.children && typeof raw.children === 'object') {
        const singleChildName = getFolderNameValue(raw.children);
        rawChildren = singleChildName ? [raw.children] : Object.entries(raw.children).map(([key, value]) => value && typeof value === 'object' ? (getFolderNameValue(value) || key) : (getFolderNameValue(value) || key));
      }
      const children = [...new Set(rawChildren.map(getFolderNameValue).filter(Boolean))];
      const previous = byName.get(name);
      if (!previous) byName.set(name, { ...raw, name, children });
      else byName.set(name, { ...previous, ...raw, id: previous.id || raw.id, name, children: [...new Set([...(previous.children || []), ...children])] });
    });
    return [...byName.values()];
  }

  // د پخوانیو نیمګړو Cloud/Local لېستونو تر څنګ د سیستم اصلي فولډرونه هم ښکاره ساتي.
  // قصداً حذف شوي اصلي فولډرونه د tombstone له لارې نه راګرځوي؛ درسونه او ترتیب نه حذفوي.
  function getSectionFolders(section) {
    const canonical = canonicalSection(section);
    const defaults = normalizeFolderRows(SECTION_FOLDER_TREE[canonical] || [{ name: 'نور پخواني مواد' }]);
    const saved = normalizeFolderRows(folderAdmin.sectionFolders?.[canonical] || []);
    const deleted = getDeletedDefaultFolderMap(canonical);
    // د سیرت النبی ﷺ اصلي کتابتون په تېرو rename/delete metadata کې پټ شوی و؛ بېرته یې فعال ساتو.
    if (canonical === canonicalSection('سیرت او شمائل نبوي ﷺ')) deleted.roots.delete('سیرت النبی ﷺ');
    const savedByName = new Map(saved.map(row => [row.name, row]));
    const merged = [];
    for (const base of defaults) {
      const override = savedByName.get(base.name);
      // که اصلي فولډر حذف شوی وي، خو په sectionFolders کې بیا په ښکاره ډول ثبت شوی وي،
      // دا نوی ثبت د پخوانۍ tombstone نښې په پرتله معتبر دی. د حذف عادي عملیات
      // فولډر له saved rows څخه هم باسي؛ نو قصدي حذف لا هم خوندي پاتې کېږي.
      if (deleted.roots.has(base.name) && !override) continue;
      const childDeleted = new Set(Array.isArray(deleted.children?.[base.name]) ? deleted.children[base.name].map(getFolderNameValue) : []);
      const baseChildren = (base.children || []).filter(child => !childDeleted.has(child));
      const overrideChildren = override?.children || [];
      const children = [...baseChildren];
      // په saved row کې ښکاره موجود ماشوم د بیا جوړولو/ژوندي کولو څرګند ثبت دی؛
      // پخوانۍ tombstone باید نوی جوړ شوی فرعي فولډر پټ نه کړي.
      for (const child of overrideChildren) if (!children.includes(child)) children.push(child);
      merged.push({ ...base, ...(override || {}), name: base.name, children });
      savedByName.delete(base.name);
    }
    for (const row of saved) {
      // د custom root ښکاره saved row هم د پخوانۍ حذف نښې په پرتله معتبر دی.
      if (savedByName.has(row.name)) merged.push(row);
    }
    // د زړو نسخو د درسونو له ثبتونو څخه ورک شوي فولډر نومونه هم بېرته راښکاره کوو.
    // دا کار د فولډرونو د نوم/ترتیب metadata د نیمګړتیا پر مهال د درسونو د پټ پاتې کېدو مخه نیسي.
    // قصداً حذف شوي اصلي فولډرونه د deleted tombstone له مخې نه راګرځوو.
    // د برخې درسونه له مخکې د section-index له لارې اخیستل کېږي؛
    // د هر فولډر د جوړولو پر مهال د ټول کتابتون له سره فلټر مه کوئ.
    const legacyRows = globalItemsBySection.get(canonical) || [];
    // که د فولډر د حذف/rename نیمګړي عملیاتو له امله درسونه لا هم په زاړه نوم وي،
    // خو deletedFolderId ونه لري، فولډر پټول یې د درسونو د ورکېدو سبب کېږي؛ بېرته یې ښکاره کړه.
    for (const item of legacyRows) {
      if (item.deletedFolderId) continue;
      const legacyFolder = getFolderNameValue(item.folder ?? item.folderName ?? item.folder_name);
      const legacyParent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.generalParentFolder);
      if (!legacyFolder) continue;
      if (deleted.roots.has(legacyFolder)) deleted.roots.delete(legacyFolder);
      if (legacyParent && Array.isArray(deleted.children?.[legacyParent])) {
        deleted.children[legacyParent] = deleted.children[legacyParent].filter(name => getFolderNameValue(name) !== legacyFolder);
      }
    }
    const knownRoots = new Set(merged.map(row => row.name));
    const knownChildren = new Set(merged.flatMap(row => (row.children || []).map(getFolderNameValue)));
    const mergedByName = new Map(merged.map(row => [row.name, row]));
    for (const item of legacyRows) {
      const folderName = getFolderNameValue(item.folder ?? item.folderName ?? item.folder_name);
      const parentName = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.generalParentFolder);
      if (!folderName) continue;
      if (parentName) {
        if (!knownRoots.has(parentName) && !deleted.roots.has(parentName)) {
          const newParent = { name: parentName, children: [] };
          merged.push(newParent);
          mergedByName.set(parentName, newParent);
          knownRoots.add(parentName);
        }
        const parent = mergedByName.get(parentName);
        if (parent && !knownChildren.has(folderName) && !(deleted.children?.[parentName] || []).map(getFolderNameValue).includes(folderName)) {
          parent.children = [...(parent.children || []), folderName];
          knownChildren.add(folderName);
        }
      } else if (!knownRoots.has(folderName) && !deleted.roots.has(folderName)) {
        merged.push({ name: folderName, children: [] });
        knownRoots.add(folderName);
      }
    }
    // د کتب الحدیث فولډر مستقیم د حدیثي کتابونو منظم فهرست پرانیزي.
    // پخواني nested فولډرونه او sittaData نه حذفېږي؛ یوازې په UI کې منځګړي پړاوونه پټ دي.
    if (canonical === canonicalSection('حدیث او علوم الحدیث')) {
      const hadithRoot = merged.find(row => row.name === 'کتب الحدیث');
      if (hadithRoot) hadithRoot.children = [];
    }
    return merged.length ? merged : [{ name: 'نور پخواني مواد' }];
  }

  // د قرآن د درې کتابتونونو اتومات Cloudflare writeback قصداً بند شو.
  // default ونې په UI کې ښکاري؛ سرور ته بدلون یوازې د کارن د ښکاره مدیریت عملیاتو پر مهال لېږل کېږي.

  function getAllahNames() {
    const deleted = new Set(Array.isArray(folderAdmin.deletedDefaultAllahNames) ? folderAdmin.deletedDefaultAllahNames.map(cleanAllahFolderName) : []);
    const saved = Array.isArray(folderAdmin.allahNames) ? folderAdmin.allahNames.map(cleanAllahFolderName).filter(Boolean) : [];
    return [...new Set([...ALLAH_NAMES.filter(name => !deleted.has(cleanAllahFolderName(name))), ...saved])];
  }

  async function addCustomHomeCard() {
    const title = newHomeCardTitle.trim();
    const section = canonicalSection(newHomeCardSection.trim());
    if (!title) { Alert.alert('خبرتیا', 'د نوي کارت سرلیک ولیکئ.'); return; }
    if (!SECTIONS.includes(section)) { Alert.alert('خبرتیا', 'د علمي برخې نوم باید د موجودو ۱۶ برخو له نومونو سره برابر وي.'); return; }
    const card = { id: `custom-${Date.now()}`, title, subtitle: newHomeCardSubtitle.trim(), section, icon: newHomeCardIcon.trim() || 'folder-outline' };
    await updateHomeDesign({ customHomeCards: [...(homeDesign.customHomeCards || []), card] });
    setNewHomeCardTitle(''); setNewHomeCardSubtitle(''); setNewHomeCardSection(''); setNewHomeCardIcon('folder-outline');
  }

  async function updateCustomHomeCard(id, patch) {
    const cards = (homeDesign.customHomeCards || []).map(card => card.id === id ? { ...card, ...patch } : card);
    await updateHomeDesign({ customHomeCards: cards });
  }

  async function deleteCustomHomeCard(id) {
    Alert.alert('د کورپاڼې کارت حذف', 'دا کارت له کورپاڼې لرې شي؟ د هغه علمي برخې مواد به نه حذف کېږي.', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو', style: 'destructive', onPress: () => updateHomeDesign({ customHomeCards: (homeDesign.customHomeCards || []).filter(card => card.id !== id) }) }
    ]);
  }

  function requireCloudflarePermission(permission, message = 'ستاسو حساب ته د دې بدلون اجازه نه ده ورکړل شوې.') {
    if (hasPermission(permission)) return true;
    Alert.alert('اجازه نشته', cloudflareUser ? message : 'د دې کار لپاره لومړی د اډمین یا مجاز کارکوونکي حساب ته ننوځئ.');
    return false;
  }

  async function saveSectionFolderRows(section, rows, permission = 'manageFolders') {
    // تل د ثابتې علمي برخې په نوم خوندي کول؛ د ښودل شوي/پخواني نوم توپیر
    // د نوي فولډر د ورکېدو یا د زړو فولډرونو د نه لوډ کېدو سبب نه شي.
    const sectionKey = canonicalSection(section);
    const next = { ...folderAdmin, sectionFolders: { ...(folderAdmin.sectionFolders || {}), [sectionKey]: rows } };
    return await saveFolderAdmin(next, permission);
  }

  async function addSectionFolder() {
    if (!requireCloudflarePermission('manageFolders')) return;
    const name = newSectionFolderName.trim();
    if (!name) { Alert.alert('خبرتیا', 'د نوي فولډر نوم ولیکئ.'); return; }
    const rows = getSectionFolders(selectedSection);
    if (rows.some(row => row.name === name)) { Alert.alert('خبرتیا', 'دا فولډر له مخکې شته.'); return; }
    const latest = folderAdminRef.current || folderAdmin;
    const sectionKey = canonicalSection(selectedSection);
    const deletedMap = latest.deletedDefaultFolders || {};
    const sectionDeleted = deletedMap[sectionKey] || {};
    const nextDeletedRoots = (sectionDeleted.roots || []).filter(value => getFolderNameValue(value).normalize('NFC') !== name.normalize('NFC'));
    const next = {
      ...latest,
      sectionFolders: { ...(latest.sectionFolders || {}), [sectionKey]: [...rows, { id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name, children: [] }] },
      deletedDefaultFolders: { ...deletedMap, [sectionKey]: { ...sectionDeleted, roots: nextDeletedRoots } }
    };
    if (!(await saveFolderAdmin(next, 'manageFolders'))) return;
    setNewSectionFolderName('');
  }

  async function addSubFolder() {
    if (!requireCloudflarePermission('manageFolders')) return;
    const name = String(newSubFolderName || '').trim().replace(/\s+/gu, ' ');
    if (!name) { Alert.alert('خبرتیا', 'د نوي فولډر نوم ولیکئ.'); return; }
    // په فرعي فولډرونو پاڼه کې selectedFolderParent د اصلي فولډر ثابت ID/نوم دی؛
    // که کاروونکی د یوه ماشوم دننه وي، نوی فولډر باید د هماغه ټاکل شوي فولډر لاندې جوړ شي.
    const parentName = getFolderNameValue(selectedFolderParent || selectedFolder);
    if (!parentName) { Alert.alert('خبرتیا', 'لومړی اصلي فولډر وټاکئ.'); return; }

    const latestAdmin = folderAdminRef.current || folderAdmin;
    const hadithLessonBook = [...SIHAH_SITTA, MISHKAT_BOOK].find(row => row.name === parentName);
    if (canonicalSection(selectedSection) === canonicalSection('حدیث او علوم الحدیث') && hadithLessonBook) {
      const currentChildren = getOrderedSubFolders(selectedSection, parentName);
      const normalizedName = name.normalize('NFC');
      if (currentChildren.some(value => getFolderNameValue(value).normalize('NFC') === normalizedName)) {
        Alert.alert('خبرتیا', 'دا فرعي کتاب له مخکې شته.');
        return;
      }
      const customMap = { ...(latestAdmin.hadithLessonBookFolders || {}) };
      customMap[parentName] = [...(customMap[parentName] || []), normalizedName];
      const saved = await saveFolderAdmin({ ...latestAdmin, hadithLessonBookFolders: customMap }, 'manageFolders');
      if (saved) setNewSubFolderName('');
      return;
    }
    const sectionKey = canonicalSection(selectedSection);
    const latestSaved = normalizeFolderRows(latestAdmin.sectionFolders?.[sectionKey] || []);
    const currentRows = normalizeFolderRows(getSectionFolders(selectedSection));
    const byName = new Map();
    // د سیستم default tree او تازه cloud snapshot دواړه یوځای ساتو؛ هېڅ پخوانی child نه غورځوو.
    for (const row of currentRows) byName.set(getFolderNameValue(row.name), {
      ...row,
      children: [...new Set((row.children || []).map(value => getFolderNameValue(value)).filter(Boolean))]
    });
    for (const savedRow of latestSaved) {
      const key = getFolderNameValue(savedRow.name);
      if (!key) continue;
      const existing = byName.get(key);
      byName.set(key, {
        ...(existing || {}), ...savedRow, name: key,
        children: [...new Set([...(existing?.children || []), ...(savedRow.children || []).map(value => getFolderNameValue(value))].filter(Boolean))]
      });
    }
    const rows = [...byName.values()];
    const parent = rows.find(row => getFolderNameValue(row.name) === parentName);
    if (!parent) {
      Alert.alert('اصلي فولډر ونه موندل شو', `«${parentName}» په ${sectionKey} کې ونه موندل شو. پخواني معلومات مو خوندي دي.`);
      return;
    }
    const normalizedName = name.normalize('NFC');
    const existing = new Set((parent.children || []).map(value => getFolderNameValue(value).normalize('NFC')));
    if (existing.has(normalizedName)) { Alert.alert('خبرتیا', 'دا فرعي فولډر له مخکې شته.'); return; }
    parent.children = [...(parent.children || []), normalizedName];
    // که همدا نوم پخوا حذف شوی وي، د deletedDefaultFolders tombstone یې له ښودلو منع کوي.
    // د بیا جوړولو پر مهال یوازې د همدې نوي نوم tombstone پاکوو؛ نور حذف شوي فولډرونه ساتل کېږي.
    const deletedMap = latestAdmin.deletedDefaultFolders || {};
    const sectionDeleted = deletedMap[sectionKey] || {};
    const deletedChildren = { ...(sectionDeleted.children || {}) };
    deletedChildren[parentName] = (deletedChildren[parentName] || []).filter(value => getFolderNameValue(value).normalize('NFC') !== normalizedName);
    const next = {
      ...latestAdmin,
      sectionFolders: { ...(latestAdmin.sectionFolders || {}), [sectionKey]: rows },
      deletedDefaultFolders: {
        ...deletedMap,
        [sectionKey]: { ...sectionDeleted, children: deletedChildren }
      }
    };
    const saved = await saveFolderAdmin(next, 'manageFolders', latestAdmin);
    if (!saved) return;
    // د راتلونکو پرله‌پسې بدلونونو لپاره تازه ref او state یو شان وساتو.
    const committed = folderAdminRef.current || next;
    const committedRows = normalizeFolderRows(committed.sectionFolders?.[sectionKey] || []);
    const committedParent = committedRows.find(row => getFolderNameValue(row.name) === parentName);
    const committedDeleted = committed.deletedDefaultFolders?.[sectionKey]?.children?.[parentName] || [];
    const isStillDeleted = committedDeleted.some(value => getFolderNameValue(value).normalize('NFC') === normalizedName);
    if (!committedParent || !(committedParent.children || []).some(value => getFolderNameValue(value).normalize('NFC') === normalizedName) || isStillDeleted) {
      const repairedRows = rows.map(row => getFolderNameValue(row.name) === parentName ? { ...row, children: [...new Set([...(row.children || []), normalizedName])] } : row);
      const repairedDeleted = { ...(committed.deletedDefaultFolders || {}) };
      const repairedSectionDeleted = repairedDeleted[sectionKey] || {};
      const repairedChildren = { ...(repairedSectionDeleted.children || {}) };
      repairedChildren[parentName] = (repairedChildren[parentName] || []).filter(value => getFolderNameValue(value).normalize('NFC') !== normalizedName);
      repairedDeleted[sectionKey] = { ...repairedSectionDeleted, children: repairedChildren };
      const repaired = { ...committed, sectionFolders: { ...(committed.sectionFolders || {}), [sectionKey]: repairedRows }, deletedDefaultFolders: repairedDeleted };
      await saveFolderAdmin(repaired, 'manageFolders');
    }
    setNewSubFolderName('');
    setSubfolderVisibleLimit(current => Math.max(current, (parent.children || []).length));
    Alert.alert('فولډر جوړ شو', `«${name}» د «${parentName}» لاندې خوندي شو او د فولډرونو په لېست کې ښکاره شو.`);
  }

  function makeCopyName(original, siblings) {
    const base = `${original} (کاپي)`;
    if (!siblings.includes(base)) return base;
    let number = 2;
    while (siblings.includes(`${base} ${number}`)) number += 1;
    return `${base} ${number}`;
  }

  async function copyManagedFolder(level, name) {
    if (!requireCloudflarePermission('manageFolders')) return;
    const section = canonicalSection(selectedSection);
    const rows = getSectionFolders(selectedSection).map(row => ({ ...row, children: Array.isArray(row.children) ? [...row.children] : undefined }));
    const targetRoot = rows.find(row => row.name === (level === 'child' ? (selectedFolderParent || selectedFolder) : name));
    if (!targetRoot) return;
    const copiedItems = [];
    const idMap = {};
    let copiedFolderName = '';
    let copiedRootName = '';
    if (level === 'root') {
      copiedRootName = makeCopyName(name, rows.map(row => row.name));
      const sourceRoot = rows.find(row => row.name === name);
      const newRoot = { ...sourceRoot, id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: copiedRootName, children: sourceRoot?.children ? [...sourceRoot.children] : undefined };
      rows.push(newRoot);
      const sourceChildNames = sourceRoot?.children || [];
      const initialSourceItems = globalItems.filter(item => canonicalSection(item.section) === section && (
        (item.folder === name && !item.folderParent) || item.folderParent === name ||
        (item.folderParent === '' && sourceChildNames.includes(item.folder)) ||
        item.generalParentFolder === name
      ));
      const sourceBookIds = initialSourceItems.filter(item => item.resourceType === 'arabicAcademicBook').map(item => item.id);
      const sourceItems = globalItems.filter(item => initialSourceItems.some(source => source.id === item.id) || (item.bookId && sourceBookIds.includes(item.bookId)));
      sourceItems.forEach(item => { idMap[item.id] = `copy-${Date.now()}-${Math.random().toString(36).slice(2,9)}`; });
      sourceItems.forEach(item => {
        const copied = JSON.parse(JSON.stringify(item));
        copied.id = idMap[item.id];
        if (item.folder === name && !item.folderParent) copied.folder = copiedRootName;
        if (item.folderParent === name) copied.folderParent = copiedRootName;
        if (item.generalParentFolder === name) copied.generalParentFolder = copiedRootName;
        if (item.bookId && idMap[item.bookId]) copied.bookId = idMap[item.bookId];
        if (Array.isArray(copied.audioTracks)) copied.audioTracks = copied.audioTracks.map(track => ({ ...track, id: `copy-track-${Date.now()}-${Math.random().toString(36).slice(2,7)}` }));
        copiedItems.push(copied);
      });
      const assignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
      Object.keys(assignments).forEach(key => {
        const prefix = `${section}::${name}::`;
        if (!key.startsWith(prefix)) return;
        const newKey = `${section}::${copiedRootName}::${key.slice(prefix.length)}`;
        assignments[newKey] = (assignments[key] || []).map(row => {
          const normalized = typeof row === 'string' ? { itemId: row } : row;
          return idMap[normalized.itemId] ? { ...normalized, itemId: idMap[normalized.itemId] } : normalized;
        });
      });
      await saveFolderAdmin({ ...folderAdmin, sectionFolders: { ...(folderAdmin.sectionFolders || {}), [section]: rows }, generalMaterialAssignments: assignments });
    } else {
      const parentName = selectedFolderParent || selectedFolder;
      const parent = rows.find(row => row.name === parentName);
      if (!parent) return;
      copiedFolderName = makeCopyName(name, parent.children || []);
      parent.children = [...(parent.children || []), copiedFolderName];
      const initialSourceItems = globalItems.filter(item => canonicalSection(item.section) === section && item.folder === name && (item.folderParent || '') === parentName);
      const sourceBookIds = initialSourceItems.filter(item => item.resourceType === 'arabicAcademicBook').map(item => item.id);
      const sourceItems = globalItems.filter(item => initialSourceItems.some(source => source.id === item.id) || (item.bookId && sourceBookIds.includes(item.bookId)));
      sourceItems.forEach(item => { idMap[item.id] = `copy-${Date.now()}-${Math.random().toString(36).slice(2,9)}`; });
      sourceItems.forEach(item => {
        const copied = JSON.parse(JSON.stringify(item));
        copied.id = idMap[item.id];
        copied.folder = copiedFolderName;
        if (item.bookId && idMap[item.bookId]) copied.bookId = idMap[item.bookId];
        if (Array.isArray(copied.audioTracks)) copied.audioTracks = copied.audioTracks.map(track => ({ ...track, id: `copy-track-${Date.now()}-${Math.random().toString(36).slice(2,7)}` }));
        copiedItems.push(copied);
      });
      const assignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
      const sourceKey = `${section}::${parentName}::${name}`;
      const targetKey = `${section}::${parentName}::${copiedFolderName}`;
      if (assignments[sourceKey]) assignments[targetKey] = assignments[sourceKey].map(row => {
        const normalized = typeof row === 'string' ? { itemId: row } : row;
        return idMap[normalized.itemId] ? { ...normalized, itemId: idMap[normalized.itemId] } : normalized;
      });
      await saveFolderAdmin({ ...folderAdmin, sectionFolders: { ...(folderAdmin.sectionFolders || {}), [section]: rows }, generalMaterialAssignments: assignments });
    }
    if (copiedItems.length) await saveGlobalItems([...copiedItems, ...globalItems]);
    Alert.alert('کاپي جوړه شوه', level === 'root' ? `«${copiedRootName}» فولډر کاپي شو. د هغه فرعي فولډرونه او اړوند مواد هم کاپي شول.` : `«${copiedFolderName}» فرعي فولډر کاپي شو. اړوند درسونه هم ورسره کاپي شول.`);
  }


  const [audioPickerSelectedDay, setAudioPickerSelectedDay] = useState(new Date().getDate());
  function openAudioSchedulePicker() {
    const now = new Date();
    const suggested = new Date(now.getTime() + 60 * 60 * 1000);
    const selectedDate = audioScheduleDate ? new Date(`${audioScheduleDate}T12:00:00`) : suggested;
    const validDate = Number.isNaN(selectedDate.getTime()) ? suggested : selectedDate;
    const [savedHour, savedMinute] = String(audioScheduleTime || '').split(':').map(Number);
    setAudioPickerMonth(new Date(validDate.getFullYear(), validDate.getMonth(), 1));
    setAudioPickerSelectedDay(validDate.getDate());
    setAudioPickerHour(Number.isFinite(savedHour) ? savedHour : suggested.getHours());
    setAudioPickerMinute(Number.isFinite(savedMinute) ? savedMinute : suggested.getMinutes());
    setAudioPickerTab('date');
    setAudioPickerVisible(true);
  }

  function confirmAudioScheduleDate() {
    const year = audioPickerMonth.getFullYear();
    const month = audioPickerMonth.getMonth();
    const chosenDay = audioPickerSelectedDay || new Date().getDate();
    const date = new Date(year, month, chosenDay);
    const formatted = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    setAudioScheduleDate(formatted);
    setAudioPickerTab('time');
  }

  async function scheduleCurrentAudioStart() {
    const item = audioItemRef.current || selectedItem;
    if (!item) { Alert.alert('مهالویش', 'لومړی یو بیان پرانیزئ.'); return; }
    const dateText = String(audioScheduleDate || '').trim();
    const timeText = String(audioScheduleTime || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeText)) {
      Alert.alert('نېټه او وخت', 'نېټه د YYYY-MM-DD په بڼه او وخت د 24 ساعته HH:MM په بڼه ولیکئ.'); return;
    }
    const scheduledAt = new Date(`${dateText}T${timeText}:00`);
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt <= new Date()) {
      Alert.alert('ناسم وخت', 'راتلونکې نېټه او وخت وټاکئ.'); return;
    }
    const allowed = await requestNotificationPermission();
    if (!allowed) return;
    try {
      const notificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: 'میراث اسلام – د بیان وخت',
          body: `${audioScheduleLabel.trim() || item.title || 'ټاکل شوی بیان'} د پیل وخت راورسېد.`,
          sound: true,
          data: { type: 'audioAutoStart', audioId: String(item.id), title: item.title || 'بیان' },
          ...(Platform.OS === 'android' ? { channelId: 'lesson-reminders' } : {})
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: scheduledAt }
      });
      const saved = { id: `audio-start-${Date.now()}`, notificationId, audioId: String(item.id), title: item.title || 'بیان', date: dateText, time: timeText, createdAt: new Date().toISOString() };
      const raw = await getLocalStorageRaw('mirath_audio_start_schedules');
      const schedules = raw ? JSON.parse(raw) : [];
      await setLocalStorageRaw('mirath_audio_start_schedules', JSON.stringify([saved, ...schedules]));
      setAudioScheduleNotice(`ثبت شو: ${dateText} · ${timeText}`);
      Alert.alert('مهالویش ثبت شو', 'په ټاکلي وخت به خبرتیا ښکاره شي. که اپلیکیشن پرانیستی او فعال وي، بیان به خپله پیل شي؛ د Android د شالید محدودیت له امله د اپ له بشپړ تړل کېدو سره د غږ اتومات پیل تضمین نه دی.');
    } catch (error) {
      Alert.alert('ستونزه', 'د بیان مهالویش ثبت نه شو. د خبرتیاوو اجازه وګورئ.');
    }
  }

  async function renameManagedFolder(level, oldName) {
    if (!requireCloudflarePermission('renameFolders')) return;
    if (level === 'root' && oldName === 'نور پخواني مواد') { Alert.alert('خبرتیا', 'دا د زړو موادو د ساتنې ځانګړی فولډر دی؛ نوم یې نه بدلېږي.'); return; }
    const name = level === 'allah' ? cleanAllahFolderName(editingFolderName) : editingFolderName.trim();
    if (!name) { Alert.alert('خبرتیا', 'نوی نوم ولیکئ.'); return; }
    if (name === oldName) { setEditingFolderKey(''); return; }
    if (level === 'allah') {
      const current = getAllahNames();
      if (current.some(existing => cleanAllahFolderName(existing) === name && existing !== oldName)) { Alert.alert('خبرتیا', 'دا نوم له مخکې شته.'); return; }
      const deletedDefaultAllahNames = [...new Set([...(folderAdmin.deletedDefaultAllahNames || []), ...(ALLAH_NAMES.includes(oldName) ? [oldName] : [])])];
      if (!(await saveFolderAdmin({ ...folderAdmin, allahNames: [...current.filter(x => x !== oldName), name], deletedDefaultAllahNames }, 'renameFolders'))) return;
      const updatedItems = globalItems.map(item => canonicalSection(item.section) === canonicalSection(selectedSection) && item.folder === oldName ? { ...item, folder: name } : item);
      if (updatedItems.some((item, i) => item !== globalItems[i])) await saveGlobalItems(updatedItems);
    } else {
      const parentFolderName = selectedFolderParent || selectedFolder;
      const rows = getSectionFolders(selectedSection).map(row => ({ ...row, children: Array.isArray(row.children) ? [...row.children] : undefined }));
      if (level === 'root') {
        if (rows.some(row => row.name === name)) { Alert.alert('خبرتیا', 'دا فولډر له مخکې شته.'); return; }
        const row = rows.find(x => x.name === oldName);
        if (!row) return;
        // د نوم بدلولو پر مهال د فولډر ثابت ID وساته؛ د ID له لاسه ورکول د کتابتون او مشایخو ترمنځ اړیکه ماتولای شي.
        row.id = row.id || `folder-${encodeURIComponent(canonicalSection(selectedSection))}-${encodeURIComponent(oldName)}`;
        row.name = name;
      } else {
        const parent = rows.find(x => x.name === parentFolderName);
        if (!parent) return;
        if ((parent.children || []).includes(name)) { Alert.alert('خبرتیا', 'دا فرعي فولډر له مخکې شته.'); return; }
        parent.children = [...new Set((parent.children || []).map(x => getFolderNameValue(x) === oldName ? name : getFolderNameValue(x)).filter(Boolean))];
      }
      const canonical = canonicalSection(selectedSection);
      const deletedDefaultFolders = { ...(folderAdmin.deletedDefaultFolders || {}) };
      const sectionDeleted = { ...(deletedDefaultFolders[canonical] || {}) };
      if (level === 'root' && (SECTION_FOLDER_TREE[canonical] || []).some(row => row.name === oldName)) {
        sectionDeleted.roots = [...new Set([...(sectionDeleted.roots || []), oldName])];
      }
      if (level === 'child' && (SECTION_FOLDER_TREE[canonical] || []).some(row => row.name === parentFolderName && (row.children || []).includes(oldName))) {
        sectionDeleted.children = { ...(sectionDeleted.children || {}), [parentFolderName]: [...new Set([...(sectionDeleted.children?.[parentFolderName] || []), oldName])] };
      }
      deletedDefaultFolders[canonical] = sectionDeleted;
      const sectionFolders = { ...(folderAdmin.sectionFolders || {}), [canonical]: rows };
      const generalMaterialAssignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
      const assignmentPrefix = `${canonicalSection(selectedSection)}::${level === 'root' ? oldName : parentFolderName}::`;
      Object.keys(generalMaterialAssignments).forEach(key => {
        if (level === 'root' && key.startsWith(assignmentPrefix)) {
          const nextKey = `${canonicalSection(selectedSection)}::${name}::${key.slice(assignmentPrefix.length)}`;
          generalMaterialAssignments[nextKey] = generalMaterialAssignments[key]; delete generalMaterialAssignments[key];
        } else if (level === 'child' && key === `${canonicalSection(selectedSection)}::${parentFolderName}::${oldName}`) {
          const nextKey = `${canonicalSection(selectedSection)}::${parentFolderName}::${name}`;
          generalMaterialAssignments[nextKey] = generalMaterialAssignments[key]; delete generalMaterialAssignments[key];
        }
      });
      if (!(await saveFolderAdmin({ ...folderAdmin, sectionFolders, deletedDefaultFolders, generalMaterialAssignments }, 'renameFolders'))) return;
      // د زاړه او نوي metadata دواړه نومونه وپېژنه؛ پخواني درسونه مه پرېږده چې د زاړه فولډر تر نوم لاندې پټ پاتې شي.
      const updatedItems = globalItems.map(item => {
        if (!item || canonicalSection(item.section) !== canonicalSection(selectedSection)) return item;
        const folderValue = getFolderNameValue(item.folder || item.folderName || item.folder_name);
        const parentValue = getFolderNameValue(item.folderParent || item.folder_parent || item.parentFolder || item.parent_folder || item.generalParentFolder || item.folderParentName);
        const matchesRoot = level === 'root' && (folderValue === oldName || parentValue === oldName);
        const matchesChild = level === 'child' && folderValue === oldName && parentValue === parentFolderName;
        if (!matchesRoot && !matchesChild) return item;
        const next = { ...item };
        if (matchesRoot && folderValue === oldName) {
          next.folder = name;
          if (Object.prototype.hasOwnProperty.call(item, 'folderName')) next.folderName = name;
          if (Object.prototype.hasOwnProperty.call(item, 'folder_name')) next.folder_name = name;
        }
        if (matchesRoot && parentValue === oldName) {
          if (Object.prototype.hasOwnProperty.call(item, 'folderParent')) next.folderParent = name;
          if (Object.prototype.hasOwnProperty.call(item, 'folder_parent')) next.folder_parent = name;
          if (Object.prototype.hasOwnProperty.call(item, 'parentFolder')) next.parentFolder = name;
          if (Object.prototype.hasOwnProperty.call(item, 'parent_folder')) next.parent_folder = name;
          if (Object.prototype.hasOwnProperty.call(item, 'generalParentFolder')) next.generalParentFolder = name;
          if (Object.prototype.hasOwnProperty.call(item, 'folderParentName')) next.folderParentName = name;
        }
        if (matchesChild) {
          next.folder = name;
          if (Object.prototype.hasOwnProperty.call(item, 'folderName')) next.folderName = name;
          if (Object.prototype.hasOwnProperty.call(item, 'folder_name')) next.folder_name = name;
        }
        return next;
      });
      if (updatedItems.some((item, i) => item !== globalItems[i])) await saveGlobalItems(updatedItems);
      if (level === 'root' && selectedFolderParent === oldName) setSelectedFolderParent(name);
      if (level === 'child' && selectedFolder === oldName) setSelectedFolder(name);
    }
    setEditingFolderKey('');
    setEditingFolderName('');
  }

  async function deleteManagedFolder(level, name) {
    if (!requireCloudflarePermission('deleteFolders')) return;
    if (level === 'root' && name === 'نور پخواني مواد') { Alert.alert('خبرتیا', 'دا د زړو موادو د ساتنې ځانګړی فولډر دی؛ د معلوماتو د خوندي پاتې کېدو لپاره نه حذف کېږي.'); return; }
    const title = level === 'allah' ? 'د نوم حذف' : 'د فولډر حذف';
    Alert.alert(title, 'ایا دا نوم/فولډر لرې کول غواړئ؟ اړوند درسونه به نه حذف کېږي؛ د فولډر مواد به «نور پخواني مواد» ته ولېږدول شي.', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، حذف یې کړه', style: 'destructive', onPress: async () => {
        if (level === 'allah') {
          const current = getAllahNames();
          const deletedDefaultAllahNames = ALLAH_NAMES.includes(name)
            ? [...new Set([...(folderAdmin.deletedDefaultAllahNames || []), name])]
            : (folderAdmin.deletedDefaultAllahNames || []);
          const rows = getSectionFolders(selectedSection);
          if (!rows.some(row => row.name === 'نور پخواني مواد')) rows.push({ name: 'نور پخواني مواد' });
          const sectionFolders = { ...(folderAdmin.sectionFolders || {}), [canonicalSection(selectedSection)]: rows };
          if (!(await saveFolderAdmin({ ...folderAdmin, allahNames: current.filter(x => x !== name), deletedDefaultAllahNames, sectionFolders }, 'deleteFolders'))) return;
          const moved = globalItems.map(item => canonicalSection(item.section) === selectedSection && item.folder === name ? { ...item, folder: 'نور پخواني مواد' } : item);
          if (moved.some((item, i) => item !== globalItems[i])) await saveGlobalItems(moved);
          return;
        }
        const rows = getSectionFolders(selectedSection).map(row => ({ ...row, children: Array.isArray(row.children) ? [...row.children] : undefined }));
        if (level === 'root') {
          const target = rows.find(row => row.name === name);
          const childNames = target?.children || [];
          const remaining = rows.filter(row => row.name !== name);
          if (!remaining.some(row => row.name === 'نور پخواني مواد')) remaining.push({ name: 'نور پخواني مواد' });
          const canonical = canonicalSection(selectedSection);
          const deletedDefaultFolders = { ...(folderAdmin.deletedDefaultFolders || {}) };
          const sectionDeleted = { ...(deletedDefaultFolders[canonical] || {}) };
          if ((SECTION_FOLDER_TREE[canonical] || []).some(row => row.name === name)) sectionDeleted.roots = [...new Set([...(sectionDeleted.roots || []), name])];
          deletedDefaultFolders[canonical] = sectionDeleted;
          const sectionFolders = { ...(folderAdmin.sectionFolders || {}), [canonical]: remaining };
          const deletedFolderId = `deleted-folder-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
          const deletedFolders = [...(folderAdmin.deletedFolders || []), { id: deletedFolderId, folderId: target?.id || '', section: canonical, name, parent: '', children: [...childNames], level: 'root', isDefault: (SECTION_FOLDER_TREE[canonical] || []).some(row => row.name === name), deletedAt: new Date().toISOString(), deletedBy: cloudflareUser?.uid || '' }];
          const generalMaterialAssignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
          Object.keys(generalMaterialAssignments).forEach(key => { if (key.startsWith(`${canonicalSection(selectedSection)}::${name}::`)) delete generalMaterialAssignments[key]; });
          if (!(await saveFolderAdmin({ ...folderAdmin, sectionFolders, deletedDefaultFolders, deletedFolders, generalMaterialAssignments }, 'deleteFolders'))) return;
          const moved = globalItems.map(item => {
            if (canonicalSection(item.section) !== selectedSection) return item;
            const belongsToRoot = (item.folder === name && !item.folderParent) || item.folderParent === name || item.generalParentFolder === name;
            return belongsToRoot && (item.folder === name || childNames.includes(item.folder) || item.folderParent === name)
              ? { ...item, folder: 'نور پخواني مواد', folderParent: '', generalParentFolder: '', deletedFolderId, deletedFolderOriginalName: item.folder || '', deletedFolderOriginalParent: item.folderParent || '' }
              : item;
          });
          if (moved.some((item, i) => item !== globalItems[i])) await saveGlobalItems(moved);
        } else {
          const parentFolderName = selectedFolderParent || selectedFolder;
          const parent = rows.find(row => row.name === parentFolderName);
          if (!parent) return;
          parent.children = (parent.children || []).filter(x => x !== name);
          if (!rows.some(row => row.name === 'نور پخواني مواد')) rows.push({ name: 'نور پخواني مواد' });
          const canonical = canonicalSection(selectedSection);
          const deletedDefaultFolders = { ...(folderAdmin.deletedDefaultFolders || {}) };
          const sectionDeleted = { ...(deletedDefaultFolders[canonical] || {}) };
          if ((SECTION_FOLDER_TREE[canonical] || []).some(row => row.name === parentFolderName && (row.children || []).includes(name))) {
            sectionDeleted.children = { ...(sectionDeleted.children || {}), [parentFolderName]: [...new Set([...(sectionDeleted.children?.[parentFolderName] || []), name])] };
          }
          deletedDefaultFolders[canonical] = sectionDeleted;
          const sectionFolders = { ...(folderAdmin.sectionFolders || {}), [canonical]: rows };
          const deletedFolderId = `deleted-folder-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
          const deletedFolders = [...(folderAdmin.deletedFolders || []), { id: deletedFolderId, section: canonical, name, parent: parentFolderName, children: [], level: 'child', isDefault: (SECTION_FOLDER_TREE[canonical] || []).some(row => row.name === parentFolderName && (row.children || []).includes(name)), deletedAt: new Date().toISOString(), deletedBy: cloudflareUser?.uid || '' }];
          const generalMaterialAssignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
          delete generalMaterialAssignments[`${canonical}::${parentFolderName}::${name}`];
          if (!(await saveFolderAdmin({ ...folderAdmin, sectionFolders, deletedDefaultFolders, deletedFolders, generalMaterialAssignments }, 'deleteFolders'))) return;
          const moved = globalItems.map(item => canonicalSection(item.section) === selectedSection && item.folder === name && (item.folderParent || '') === parentFolderName ? { ...item, folder: 'نور پخواني مواد', folderParent: '', deletedFolderId, deletedFolderOriginalName: item.folder || '', deletedFolderOriginalParent: item.folderParent || '' } : item);
          if (moved.some((item, i) => item !== globalItems[i])) await saveGlobalItems(moved);
        }
      }}
    ]);
  }

  async function permanentlyDeleteFolderRecord(record) {
    if (!record?.id || !requireCloudflarePermission('deleteFolders', 'د فولډر د تلپاتې حذف اجازه نه لرئ.')) return;
    Alert.alert('فولډر تل لپاره حذف', `«${record.name}» به د حذف شوو فولډرونو له لېسته پاک شي. اړوند درسونه به د «نور پخواني مواد» په فولډر کې خوندي پاتې شي.`, [
      { text: 'لغوه', style: 'cancel' },
      { text: 'تل لپاره حذف', style: 'destructive', onPress: async () => {
        const deletedFolders = (folderAdmin.deletedFolders || []).filter(row => row.id !== record.id);
        if (!(await saveFolderAdmin({ ...folderAdmin, deletedFolders }, 'deleteFolders'))) return;
        const retained = globalItems.map(item => {
          if (item.deletedFolderId !== record.id) return item;
          const next = { ...item };
          delete next.deletedFolderId;
          delete next.deletedFolderOriginalName;
          delete next.deletedFolderOriginalParent;
          return next;
        });
        if (retained.some((item, i) => item !== globalItems[i])) await saveGlobalItems(retained);
        Alert.alert('بشپړ شو', 'د فولډر د حذف ریکارډ پاک شو؛ اړوند درسونه خوندي پاتې شول.');
      }}
    ]);
  }

  async function restoreDeletedFolder(record) {
    if (!record?.id || !requireCloudflarePermission('manageFolders', 'د حذف شوي فولډر د بېرته راوستلو اجازه نه لرئ.')) return;
    const canonical = canonicalSection(record.section);
    const rows = getSectionFolders(canonical).map(row => ({ ...row, children: Array.isArray(row.children) ? [...row.children] : [] }));
    const deletedDefaultFolders = { ...(folderAdmin.deletedDefaultFolders || {}) };
    const sectionDeleted = { ...(deletedDefaultFolders[canonical] || {}) };
    if (record.level === 'quranExtra') {
      const list = [...(folderAdmin.quranExtra?.[record.academicType] || [])];
      if (!list.includes(record.name)) list.push(record.name);
      const nextDeleted = (folderAdmin.deletedFolders || []).filter(x => x.id !== record.id);
      if (!(await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [record.academicType]: list }, deletedFolders: nextDeleted }, 'manageFolders'))) return;
      const restoredItems = globalItems.map(item => {
        if (item.deletedFolderId !== record.id) return item;
        const next = { ...item, folder: item.deletedFolderOriginalName || record.name, folderParent: item.deletedFolderOriginalParent ?? '' };
        delete next.deletedFolderId;
        delete next.deletedFolderOriginalName;
        delete next.deletedFolderOriginalParent;
        return next;
      });
      if (restoredItems.some((item, i) => item !== globalItems[i])) await saveGlobalItems(restoredItems);
      Alert.alert('فولډر بېرته راغی', `«${record.name}» بېرته فعال شو او اړوند درسونه خپل فولډر ته راوګرځېدل.`);
      return;
    } else if (record.level === 'root') {
      if (!rows.some(row => row.name === record.name)) rows.push({ name: record.name, children: [...(record.children || [])] });
      if (record.isDefault) sectionDeleted.roots = (sectionDeleted.roots || []).filter(x => x !== record.name);
    } else {
      let parent = rows.find(row => row.name === record.parent);
      if (!parent) { parent = { name: record.parent, children: [] }; rows.push(parent); }
      if (!(parent.children || []).includes(record.name)) parent.children = [...(parent.children || []), record.name];
      if (record.isDefault) { const children = { ...(sectionDeleted.children || {}) }; children[record.parent] = (children[record.parent] || []).filter(x => x !== record.name); sectionDeleted.children = children; }
    }
    deletedDefaultFolders[canonical] = sectionDeleted;
    const nextDeleted = (folderAdmin.deletedFolders || []).filter(x => x.id !== record.id);
    if (!(await saveFolderAdmin({ ...folderAdmin, sectionFolders: { ...(folderAdmin.sectionFolders || {}), [canonical]: rows }, deletedDefaultFolders, deletedFolders: nextDeleted }, 'manageFolders'))) return;
    const restoredItems = globalItems.map(item => {
      if (item.deletedFolderId !== record.id) return item;
      const next = { ...item, folder: item.deletedFolderOriginalName || record.name, folderParent: item.deletedFolderOriginalParent ?? record.parent ?? '' };
      delete next.deletedFolderId;
      delete next.deletedFolderOriginalName;
      delete next.deletedFolderOriginalParent;
      return next;
    });
    if (restoredItems.some((item, i) => item !== globalItems[i])) await saveGlobalItems(restoredItems);
    Alert.alert('فولډر بېرته راغی', `«${record.name}» بېرته فعال شو او اړوند درسونه خپل فولډر ته راوګرځېدل.`);
  }

  async function restoreAllDeletedFolders() {
    if (!requireCloudflarePermission('manageFolders', 'د حذف شوو فولډرونو د بېرته فعالولو اجازه نه لرئ.')) return;
    const records = Array.isArray(folderAdmin.deletedFolders) ? folderAdmin.deletedFolders : [];
    if (!records.length) { Alert.alert('معلومات', 'د بېرته فعالولو لپاره حذف شوی فولډر نشته.'); return; }
    Alert.alert('د فولډرونو بېرته راګرځول', `ټول ${records.length} حذف شوي فولډرونه او د هغوی اړوند درسونه بېرته فعال شي؟`, [
      { text: 'لغوه', style: 'cancel' },
      { text: 'هو، ټول بېرته فعال کړه', onPress: async () => {
        let next = { ...folderAdmin, sectionFolders: { ...(folderAdmin.sectionFolders || {}) }, quranExtra: { ...(folderAdmin.quranExtra || {}) }, deletedDefaultFolders: { ...(folderAdmin.deletedDefaultFolders || {}) }, deletedFolders: [] };
        const restoredIds = new Map();
        for (const record of records) {
          const section = canonicalSection(record.section);
          if (record.level === 'quranExtra') {
            const list = [...(next.quranExtra?.[record.academicType] || [])];
            if (!list.includes(record.name)) list.push(record.name);
            next.quranExtra[record.academicType] = list;
          } else {
            const rows = normalizeFolderRows(next.sectionFolders[section] || getSectionFolders(section)).map(row => ({ ...row, children: [...(row.children || [])] }));
            const tombstone = { ...(next.deletedDefaultFolders[section] || {}) };
            if (record.level === 'root') {
              if (!rows.some(row => row.name === record.name)) rows.push({ id: record.folderId || `restored-${record.id}`, name: record.name, children: [...(record.children || [])] });
              if (record.isDefault) tombstone.roots = (tombstone.roots || []).filter(name => getFolderNameValue(name) !== record.name);
            } else {
              let parent = rows.find(row => row.name === record.parent);
              if (!parent) { parent = { name: record.parent, children: [] }; rows.push(parent); }
              if (!parent.children.includes(record.name)) parent.children.push(record.name);
              if (record.isDefault) {
                const children = { ...(tombstone.children || {}) };
                children[record.parent] = (children[record.parent] || []).filter(name => getFolderNameValue(name) !== record.name);
                tombstone.children = children;
              }
            }
            next.sectionFolders[section] = rows;
            next.deletedDefaultFolders[section] = tombstone;
          }
          restoredIds.set(record.id, record);
        }
        if (!(await saveFolderAdmin(next, 'manageFolders'))) return;
        const restoredItems = globalItems.map(item => {
          const record = restoredIds.get(item.deletedFolderId);
          if (!record) return item;
          const restored = { ...item, folder: item.deletedFolderOriginalName || record.name, folderParent: item.deletedFolderOriginalParent ?? record.parent ?? '' };
          delete restored.deletedFolderId;
          delete restored.deletedFolderOriginalName;
          delete restored.deletedFolderOriginalParent;
          return restored;
        });
        if (restoredItems.some((item, index) => item !== globalItems[index])) await saveGlobalItems(restoredItems);
        Alert.alert('بشپړ شو', `${records.length} فولډرونه بېرته فعال شول؛ اړوند درسونه هم بېرته خپل فولډر ته ولېږدول شول.`);
      }}
    ]);
  }

  function getFolderItemCount(folder) {
    const folderName = getFolderNameValue(folder?.name);
    const parentName = getFolderNameValue(folder?.parentName) || (Array.isArray(folder?.children) ? '' : selectedFolderParent);
    const childNames = Array.isArray(folder?.children) ? folder.children.map(getFolderNameValue).filter(Boolean) : [];
    const legacyNames = folderName === 'نور پخواني مواد' ? LEGACY_COMMON_FOLDERS : [];
    const quranResourceTypes = selectedSection === 'قرآن کریم او علوم القرآن' ? ({
      'تلاوت او حفظ': ['تلاوت', 'حفظ'],
      'تلاوت قرآن کریم': ['تلاوت', 'حفظ'],
      'تجوید او قرائتونه': ['تجوید'],
      'تفسیر': ['تفسیر'],
      'لفظي ترجمه': ['ژباړه', 'ترجمه'],
      'ژباړه او ترجمه': ['ژباړه', 'ترجمه']
    }[folderName] || []) : [];
    if (!childNames.length && !legacyNames.length && !quranResourceTypes.length) {
      const sectionKey = canonicalSection(selectedSection);
      const direct = folderItemCountIndex.get(`${sectionKey}\u0000${canonicalFolderName(parentName)}\u0000${canonicalFolderName(folderName)}`) || 0;
      const unassigned = parentName ? (folderItemCountIndex.get(`${sectionKey}\u0000\u0000${canonicalFolderName(folderName)}`) || 0) : 0;
      return direct + unassigned;
    }
    const configuredNames = selectedSectionFolderNames;
    const sectionRows = globalItemsBySection.get(canonicalSection(selectedSection)) || [];
    return sectionRows.filter(item => {
      if (!item || item.isGeneralMaterial) return false;
      const itemFolder = getFolderNameValue(item.folder);
      const sameFolder = canonicalFolderName(itemFolder) === canonicalFolderName(folderName);
      const itemParent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      const directRootMatch = !childNames.length && sameFolder && (!itemParent || canonicalFolderName(itemParent) === canonicalFolderName(parentName) || canonicalFolderName(itemParent) === canonicalFolderName(folderName));
      const rootWithChildrenMatch = childNames.length > 0 && (
        (sameFolder && (!itemParent || canonicalFolderName(itemParent) === canonicalFolderName(folderName))) ||
        (childNames.includes(itemFolder) && (!itemParent || itemParent === folderName))
      );
      const childMatch = !childNames.length && !!parentName && sameFolder && (!itemParent || canonicalFolderName(itemParent) === canonicalFolderName(parentName));
      const legacyMatch = legacyNames.includes(itemFolder) && (!parentName || !itemParent || itemParent === parentName);
      const unassignedLegacyMatch = folderName === 'نور پخواني مواد' && (!itemFolder || (!configuredNames.has(itemFolder) && itemFolder !== folderName)) && (parentName ? itemParent === parentName : !itemParent);
      return directRootMatch || rootWithChildrenMatch || childMatch || legacyMatch || unassignedLegacyMatch ||
        (item.resourceType === 'quran' && quranResourceTypes.includes(item.resourceCategory)) ||
        (item.academicQuran === true && quranResourceTypes.includes(item.academicType === 'ژباړه' ? 'ژباړه' : item.academicType));
    }).length;
  }

  async function saveFolderAdmin(next, permission = 'manageFolders', baseSnapshot = folderAdmin) {
    // د delta محاسبه باید له هماغه snapshot سره وشي چې caller ترې next جوړ کړی؛
    // که stale React closure وکارول شي، نوی فرعي فولډر د merge پر مهال ورک کېدای شي.
    const base = baseSnapshot || folderAdmin;
    const perform = async () => {
      const latest = folderAdminRef.current || base;
      const merged = { ...latest };
      const mapKeys = new Set(['sectionFolders','quranExtra','sectionOrder','generalMaterialAssignments','hadithLessonBookFolders']);
      for (const key of Object.keys(next || {})) {
        if (JSON.stringify(next[key]) === JSON.stringify(base?.[key])) continue;
        if (key === 'sectionFolders' && next[key] && typeof next[key] === 'object' && !Array.isArray(next[key])) {
          const currentMap = { ...(latest.sectionFolders || {}) };
          const baseMap = base?.sectionFolders || {};
          const rowKey = (sectionName, row) => String(row?.id || `folder-${encodeURIComponent(sectionName)}-${encodeURIComponent(getFolderNameValue(row?.name))}`);
          for (const sectionName of Object.keys(next[key])) {
            const baseRows = Array.isArray(baseMap[sectionName]) ? baseMap[sectionName] : [];
            const nextRows = Array.isArray(next[key][sectionName]) ? next[key][sectionName] : [];
            if (JSON.stringify(nextRows) === JSON.stringify(baseRows)) continue;
            const latestRows = Array.isArray(currentMap[sectionName]) ? currentMap[sectionName] : [];
            const baseByKey = new Map(baseRows.map(row => [rowKey(sectionName, row), row]));
            const nextByKey = new Map(nextRows.map(row => [rowKey(sectionName, row), row]));
            const latestByKey = new Map(latestRows.map(row => [rowKey(sectionName, row), row]));
            // حذف یوازې هغه وخت تطبیق کړه چې په همدې عملیاتو کې حذف شوی وي.
            for (const keyValue of baseByKey.keys()) {
              if (!nextByKey.has(keyValue)) latestByKey.delete(keyValue);
            }
            // د فولډر/ماشوم بدلونونه د ثابت ID له مخې merge کړه؛ د بل هممهاله بدلون پاتې برخې مه غورځوه.
            for (const [keyValue, nextRow] of nextByKey.entries()) {
              const baseRow = baseByKey.get(keyValue);
              const latestRow = latestByKey.get(keyValue);
              if (!baseRow) {
                if (!latestRow) latestByKey.set(keyValue, nextRow);
                continue;
              }
              if (!latestRow) continue;
              if (JSON.stringify(baseRow) === JSON.stringify(nextRow)) continue;
              let mergedRow = { ...latestRow, ...nextRow };
              if (Array.isArray(baseRow.children) || Array.isArray(nextRow.children) || Array.isArray(latestRow?.children)) {
                const baseChildren = Array.isArray(baseRow.children) ? baseRow.children.map(getFolderNameValue) : [];
                const nextChildren = Array.isArray(nextRow.children) ? nextRow.children.map(getFolderNameValue) : [];
                const latestChildren = Array.isArray(latestRow?.children) ? latestRow.children.map(getFolderNameValue) : baseChildren;
                const removedChildren = new Set(baseChildren.filter(value => !nextChildren.includes(value)));
                const addedChildren = nextChildren.filter(value => !baseChildren.includes(value));
                const kept = latestChildren.filter(value => !removedChildren.has(value));
                const ordered = [...nextChildren.filter(value => kept.includes(value) || addedChildren.includes(value)), ...kept.filter(value => !nextChildren.includes(value))];
                mergedRow.children = [...new Set(ordered)];
              }
              latestByKey.set(keyValue, mergedRow);
            }
            // ترتیب د وروستي غوښتل شوي ترتیب مطابق وي؛ هممهاله نوي فولډرونه په پای کې خوندي پاتې کېږي.
            const orderedKeys = nextRows.map(row => rowKey(sectionName, row)).filter(keyValue => latestByKey.has(keyValue));
            const remainingKeys = [...latestByKey.keys()].filter(keyValue => !orderedKeys.includes(keyValue));
            currentMap[sectionName] = [...orderedKeys, ...remainingKeys].map(keyValue => latestByKey.get(keyValue));
          }
          for (const sectionName of Object.keys(baseMap)) {
            if (!Object.prototype.hasOwnProperty.call(next[key], sectionName)) delete currentMap[sectionName];
          }
          merged.sectionFolders = currentMap;
        } else if (mapKeys.has(key) && next[key] && typeof next[key] === 'object' && !Array.isArray(next[key])) {
          const currentMap = { ...(latest[key] || {}) };
          const baseMap = base?.[key] || {};
          for (const mapKey of Object.keys(next[key])) {
            if (JSON.stringify(next[key][mapKey]) !== JSON.stringify(baseMap[mapKey])) currentMap[mapKey] = next[key][mapKey];
          }
          // په ښکاره حذف شوي map keys کې هم د حذف بدلون ساتو.
          for (const mapKey of Object.keys(baseMap)) {
            if (!Object.prototype.hasOwnProperty.call(next[key], mapKey) && Object.prototype.hasOwnProperty.call(currentMap, mapKey)) delete currentMap[mapKey];
          }
          merged[key] = currentMap;
        } else {
          merged[key] = next[key];
        }
      }
      if (!requireCloudflarePermission(permission, 'ستاسو حساب د دې فولډر بدلون لپاره ځانګړې اجازه نه لري.')) return false;
      if (cloudflareUser && hasPermission(permission)) {
        try {
          const result = await setDoc(doc(db, 'appConfig', 'public'), { folderAdmin: merged, folderAdminPermission: permission, updatedBy: cloudflareUser.uid, updatedAt: serverTimestamp() }, { merge: true });
          if (result?.queued === true) {
            Alert.alert('د منظورۍ انتظار', 'د فولډر بدلون د ستر اډمین د منظورۍ لپاره ثبت شو؛ تر منظورۍ مخکې به په عامه کتابتون کې نه خپرېږي.');
            return false;
          }
          if (result?.queuedOffline === true) folderAdminPendingSyncRef.current = merged;
          else folderAdminPendingSyncRef.current = null;
          folderAdminRef.current = merged;
          setFolderAdmin(merged);
          await saveData(STORAGE.folderAdmin, merged);
          return true;
        } catch (error) {
          Alert.alert('د فولډرونو د همغږۍ ستونزه', error?.message || 'نړیوال سرور بدلون ونه مانه؛ پخوانی ترتیب وساتل شو.');
          return false;
        }
      }
      folderAdminRef.current = merged;
      setFolderAdmin(merged);
      await saveData(STORAGE.folderAdmin, merged);
      return true;
    };
    const pending = folderAdminWriteQueueRef.current.then(perform, perform);
    folderAdminWriteQueueRef.current = pending.catch(() => false);
    return await pending;
  }

  async function addQuranExtraFolder() {
    if (!requireCloudflarePermission('manageFolders')) return;
    const name = newAdminFolderName.trim();
    if (!name) { Alert.alert('خبرتیا', 'د فولډر نوم ولیکئ.'); return; }
    const key = selectedAcademicType || 'تفسیر';
    const current = folderAdmin.quranExtra?.[key] || [];
    if (current.includes(name)) { Alert.alert('خبرتیا', 'دا فولډر له مخکې شته.'); return; }
    const saved = await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [key]: [...current, name] } });
    if (saved) setNewAdminFolderName('');
  }

  async function copyQuranExtraFolder(oldName) {
    if (!requireCloudflarePermission('manageFolders')) return;
    const typeKey = selectedAcademicType || 'تفسیر';
    const current = folderAdmin.quranExtra?.[typeKey] || [];
    const newName = makeCopyName(oldName, current);
    const nextList = [...current, newName];
    const section = canonicalSection(selectedSection || 'قرآن کریم او علوم القرآن');
    const sourceTopItems = globalItems.filter(item => canonicalSection(item.section) === section && item.folder === oldName && (item.folderParent || '') === '');
    const sourceBookIds = sourceTopItems.filter(item => item.resourceType === 'arabicAcademicBook').map(item => item.id);
    const sourceItems = globalItems.filter(item => sourceTopItems.some(source => source.id === item.id) || (item.bookId && sourceBookIds.includes(item.bookId)));
    const idMap = {};
    sourceItems.forEach(item => { idMap[item.id] = `copy-qextra-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`; });
    const copiedItems = sourceItems.map(item => {
      const copied = JSON.parse(JSON.stringify(item));
      copied.id = idMap[item.id];
      copied.folder = newName;
      if (copied.bookId && idMap[copied.bookId]) copied.bookId = idMap[copied.bookId];
      if (Array.isArray(copied.audioTracks)) copied.audioTracks = copied.audioTracks.map(track => ({ ...track, id: `copy-track-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }));
      return copied;
    });
    const assignments = { ...(folderAdmin.generalMaterialAssignments || {}) };
    const prefix = `${section}::${oldName}::`;
    Object.keys(assignments).forEach(key => {
      if (!key.startsWith(prefix)) return;
      const targetKey = `${section}::${newName}::${key.slice(prefix.length)}`;
      assignments[targetKey] = (assignments[key] || []).map(row => {
        const normalized = typeof row === 'string' ? { itemId: row } : row;
        return idMap[normalized.itemId] ? { ...normalized, itemId: idMap[normalized.itemId] } : { ...normalized };
      });
    });
    await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [typeKey]: nextList }, generalMaterialAssignments: assignments });
    if (copiedItems.length) await saveGlobalItems([...copiedItems, ...globalItems]);
    Alert.alert('کاپي جوړه شوه', `«${oldName}» په «${newName}» نوم کاپي شو. اړوند کتابونه او درسونه هم کاپي شول؛ اصلي فولډر نه دی بدل شوی.`);
  }

  async function copyAcademicBook(book) {
    if (!requireCloudflarePermission('createContent', 'د کتاب د کاپي کولو اجازه نه لرئ.')) return;
    if (!book?.id) return;
    const lessons = globalItems.filter(item => item.bookId === book.id);
    const copiedBookId = `copy-book-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const bookCopy = JSON.parse(JSON.stringify(book));
    bookCopy.id = copiedBookId;
    bookCopy.title = makeCopyName(book.title || 'بې نومه کتاب', globalItems.filter(item => item.resourceType === 'arabicAcademicBook' && item.section === book.section && item.folder === book.folder && (item.folderParent || '') === (book.folderParent || '')).map(item => item.title));
    if (Array.isArray(bookCopy.audioTracks)) bookCopy.audioTracks = bookCopy.audioTracks.map(track => ({ ...track, id: `copy-track-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }));
    const lessonCopies = lessons.map(item => {
      const copy = JSON.parse(JSON.stringify(item));
      copy.id = `copy-book-lesson-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      copy.bookId = copiedBookId;
      if (Array.isArray(copy.audioTracks)) copy.audioTracks = copy.audioTracks.map(track => ({ ...track, id: `copy-track-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }));
      return copy;
    });
    await saveGlobalItems([bookCopy, ...lessonCopies, ...globalItems]);
    Alert.alert('کتاب کاپي شو', `«${book.title}» د «${bookCopy.title}» په نوم مستقل کاپي شو. اصلي کتاب او درسونه یې خوندي دي.`);
  }

  async function moveQuranExtraFolder(name, direction) {
    if (!requireCloudflarePermission('reorderFolders')) return;
    const typeKey = selectedAcademicType || 'ژباړه';
    const current = [...(folderAdmin.quranExtra?.[typeKey] || [])].map(getFolderNameValue).filter(Boolean);
    const index = current.indexOf(getFolderNameValue(name));
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target], current[index]];
    await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [typeKey]: current } }, 'reorderFolders');
  }

  async function renameQuranExtraFolder(oldName) {
    if (!requireCloudflarePermission('renameFolders')) return;
    const name = editingFolderName.trim();
    if (!name) { Alert.alert('خبرتیا', 'نوی نوم ولیکئ.'); return; }
    const current = folderAdmin.quranExtra?.[selectedAcademicType] || [];
    if (current.some(x => x === name && x !== oldName)) { Alert.alert('خبرتیا', 'دا فولډر له مخکې شته.'); return; }
    const nextList = current.map(x => x === oldName ? name : x);
    const saved = await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [selectedAcademicType]: nextList } }, 'renameFolders');
    if (!saved) return;
    const sectionKey = canonicalSection(selectedSection || 'قرآن کریم او علوم القرآن');
    const updated = globalItems.map(item => item.folder === oldName && canonicalSection(item.section) === sectionKey ? { ...item, folder: name } : item);
    if (updated.some((item, i) => item !== globalItems[i])) await saveGlobalItems(updated);
    setEditingFolderKey(''); setEditingFolderName('');
  }

  async function deleteQuranExtraFolder(name) {
    if (!requireCloudflarePermission('deleteFolders')) return;
    Alert.alert('فولډر حذف', 'دا فولډر لرې شي؟ اړوند مواد به نه حذف کېږي.', [
      { text: 'نه', style: 'cancel' },
      { text: 'هو', style: 'destructive', onPress: async () => {
        const current = folderAdmin.quranExtra?.[selectedAcademicType] || [];
        const deletedFolderId = `deleted-folder-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
        const deletedFolders = [...(folderAdmin.deletedFolders || []), { id: deletedFolderId, section: canonicalSection(selectedSection), name, parent: '', children: [], level: 'quranExtra', academicType: selectedAcademicType, deletedAt: new Date().toISOString(), deletedBy: cloudflareUser?.uid || '' }];
        if (!(await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [selectedAcademicType]: current.filter(x => x !== name) }, deletedFolders }, 'deleteFolders'))) return;
        const updated = globalItems.map(item => item.folder === name && canonicalSection(item.section) === selectedSection ? { ...item, folder: 'نور پخواني مواد', folderParent: '', deletedFolderId } : item);
        if (updated.some((item, i) => item !== globalItems[i])) await saveGlobalItems(updated);
      }}
    ]);
  }

  async function addAllahNameFolder() {
    if (!requireCloudflarePermission('manageFolders')) return;
    const name = cleanAllahFolderName(newAllahName);
    if (!name) { Alert.alert('خبرتیا', 'د الله تعالی نوم ولیکئ.'); return; }
    const current = getAllahNames();
    if (current.some(existing => cleanAllahFolderName(existing) === name)) { Alert.alert('خبرتیا', 'دا نوم له مخکې شته.'); return; }
    await saveFolderAdmin({ ...folderAdmin, allahNames: [...current, name] });
    setNewAllahName('');
  }

  async function moveAdminFolder(listKey, index, direction) {
    if (!requireCloudflarePermission('reorderFolders')) return;
    const isAllah = listKey === 'allahNames';
    const [sectionKey, parentKey] = isAllah ? ['',''] : listKey.split('::');
    const activeRows = getSectionFolders(sectionKey || listKey);
    const defaultRows = isAllah
      ? getAllahNames()
      : (parentKey
          ? (activeRows.find(row => row.name === parentKey)?.children || [])
          : activeRows.map(row => row.name));
    const orderKey = isAllah ? `${canonicalSection('عقیده او توحید')}::اسماء او صفات` : listKey;
    const savedOrder = folderAdmin.sectionOrder?.[orderKey] || [];
    // ټول فولډرونه، د اسماء او صفاتو نومونه هم، له یوه واحد ترتیب-سیستم څخه استفاده کوي.
    const source = normalizeFolderOrder(defaultRows, savedOrder);
    const target = index + direction;
    if (target < 0 || target >= source.length) return;
    const nextList = [...source];
    [nextList[index], nextList[target]] = [nextList[target], nextList[index]];
    await saveFolderAdmin({ ...folderAdmin, sectionOrder: { ...(folderAdmin.sectionOrder || {}), [orderKey]: nextList } }, 'reorderFolders');
  }

  function openFolderSequenceEditor(section, folderName, parentName = '', currentNumber, kind = 'hierarchy') {
    if (!hasPermission('reorderFolders')) return;
    setFolderSequenceEdit({ section, folderName, parentName, kind });
    setFolderSequenceEditValue(String(currentNumber || 1));
  }

  async function saveFolderSequenceEditor() {
    if (!folderSequenceEdit) return;
    const raw = String(folderSequenceEditValue || '').replace(/[۰-۹٠-٩]/g, d => ({'۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'}[d] || d));
    const target = Number(raw);
    if (!Number.isInteger(target) || target < 1) { Alert.alert('ناسم نمبر', 'له ۱ څخه پورته مسلسل نمبر ولیکئ.'); return; }
    if (folderSequenceEdit.kind === 'quranExtra') {
      if (!requireCloudflarePermission('reorderFolders')) return;
      const list = [...(folderAdmin.quranExtra?.[selectedAcademicType] || [])].map(getFolderNameValue).filter(Boolean);
      const at = list.indexOf(folderSequenceEdit.folderName);
      if (at < 0) return;
      list.splice(at, 1); list.splice(Math.min(target - 1, list.length), 0, folderSequenceEdit.folderName);
      const saved = await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [selectedAcademicType]: list } }, 'reorderFolders');
      if (saved) setFolderSequenceEdit(null);
      return;
    }
    await moveFolderToSequenceNumber(folderSequenceEdit.section, folderSequenceEdit.folderName, folderSequenceEdit.parentName, target);
    setFolderSequenceEdit(null);
  }

  async function moveFolderToSequenceNumber(section, folderName, parentName = '', requestedNumber) {
    if (!requireCloudflarePermission('reorderFolders', 'د فولډرونو د ترتیب بدلولو اجازه نه لرئ.')) return;
    const targetNumber = Number(String(requestedNumber || '').replace(/[۰-۹٠-٩]/g, digit => ({'۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'}[digit] || digit)));
    if (!Number.isInteger(targetNumber) || targetNumber < 1) { Alert.alert('ناسم نمبر', 'د فولډر لپاره له ۱ څخه پورته مسلسل نمبر ولیکئ.'); return; }
    const canonical = canonicalSection(section);
    const parent = getFolderNameValue(parentName);
    const name = getFolderNameValue(folderName);
    const siblings = parent
      ? getOrderedSubFolders(canonical, parent).map(getFolderNameValue)
      : getOrderedSectionFolders(canonical).map(row => getFolderNameValue(row.name));
    const currentIndex = siblings.indexOf(name);
    if (currentIndex < 0) { Alert.alert('فولډر ونه موندل شو', 'فولډر په اوسني علمي جوړښت کې ونه موندل شو.'); return; }
    const next = siblings.filter(value => value !== name);
    // هدف نمبر د وروستي لېست موقعیت دی: ۵۰ -> ۳ باید درېیم ځای ته ولاړ شي.
    const insertAt = Math.max(0, Math.min(targetNumber - 1, next.length));
    next.splice(insertAt, 0, name);
    const listKey = parent ? `${canonical}::${parent}` : canonical;
    // هره کچه خپل جلا order لري؛ د «اسماء او صفات» نومونه هم د همدې قاعدې تابع دي.
    const nextAdmin = {
      ...folderAdmin,
      sectionOrder: { ...(folderAdmin.sectionOrder || {}), [listKey]: [...next] }
    };
    const saved = await saveFolderAdmin(nextAdmin, 'reorderFolders');
    if (saved) {
      const key = `${canonical}::${parent}::${name}`;
      setFolderSequenceDrafts(old => ({ ...old, [key]: '' }));
      Alert.alert('ترتیب بدل شو', `«${name}» د همدې فولډرونو په لېست کې نوي ځای ته ولېږدول شو. د نورو فولډرونو مسلسل شمېرې هم په اتومات ډول تازه شوې.`);
    }
  }

  function normalizeFolderOrder(baseNames, savedOrder) {
    const base = [...new Set((baseNames || []).map(getFolderNameValue).filter(Boolean))];
    const saved = Array.isArray(savedOrder) ? savedOrder.map(getFolderNameValue).filter(Boolean) : [];
    const valid = new Set(base);
    const ordered = [...new Set(saved)].filter(name => valid.has(name));
    for (const name of base) if (!ordered.includes(name)) ordered.push(name);
    return ordered;
  }

  function getOrderedSectionFolders(section) {
    const base = getSectionFolders(section);
    const key = canonicalSection(section);
    const order = normalizeFolderOrder(base.map(row => row.name), folderAdmin.sectionOrder?.[key] || folderAdmin.sectionOrder?.[section]);
    const rank = new Map(order.map((name, index) => [name, index]));
    return [...base].sort((a, b) => (rank.get(getFolderNameValue(a.name)) ?? Number.MAX_SAFE_INTEGER) - (rank.get(getFolderNameValue(b.name)) ?? Number.MAX_SAFE_INTEGER));
  }

  function cleanAllahFolderName(value) {
    return String(value || '').replace(/\s*جل\s*جلاله\s*$/u, '').trim();
  }

  function getOrderedSubFolders(section, parent) {
    const parentName = getFolderNameValue(parent);
    const hadithLessonBook = [...SIHAH_SITTA, MISHKAT_BOOK].find(row => row.name === parentName);
    const defaultHadithKitabs = hadithLessonBook
      ? (hadithLessonBook.id === 'mishkat' ? MISHKAT_KITAB_TITLES : (SIHAH_SITTA_KITAB_TITLES[hadithLessonBook.id] || []))
      : [];
    const configured = parentName === 'اسماء او صفات'
      ? getAllahNames()
      : QURAN_SURAH_CATEGORIES.includes(parentName)
        ? QURAN_SURAH_FOLDER_NAMES.map((name, index) => `${String(index + 1).padStart(3, '0')} - ${name}`)
        : QURAN_JUZ_CATEGORIES.includes(parentName)
          ? QURAN_JUZ_FOLDER_NAMES
          : hadithLessonBook
            ? [...defaultHadithKitabs, ...(folderAdmin.hadithLessonBookFolders?.[parentName] || [])]
            : (getSectionFolders(section).find(row => getFolderNameValue(row.name) === parentName)?.children || []).map(getFolderNameValue).filter(Boolean);
    // زاړه ثبتونه کله ناکله د folderAdmin په children کې نه وي؛ له درسونو څخه یې هم راوباسو
    // څو د قرآن د لفظي ژباړې ۳۰ پخواني فولډرونه او نور میراثي فولډرونه ورک نه شي.
    const inferred = [...(folderHierarchyIndex.get(`${canonicalSection(section)}\u0000${parentName}`) || new Set())]
      .filter(name => name && name !== parentName);
    const base = [...new Set([...configured, ...inferred])];
    const key = `${canonicalSection(section)}::${parentName}`;
    const order = normalizeFolderOrder(base, folderAdmin.sectionOrder?.[key]);
    const rank = new Map(order.map((name, index) => [name, index]));
    return [...base].sort((a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER));
  }

  async function addScholarFolder() {
    if (!requireCloudflarePermission('manageFolders', 'د علماوو د فولډر جوړولو اجازه نه لرئ.')) return;
    const name = newScholarName.trim();
    if (!name) { Alert.alert('خبرتیا', 'د عالم نوم ولیکئ.'); return; }
    const updated = [...new Set([...scholarNames, ...globalItems.map(item => String(item.scholar || '').trim()).filter(Boolean), name])];
    try {
      if (cloudflareUser) {
        const result = await workerAdminCall('updateScholarFolders', { mode: 'sync', orderedNames: updated });
        if (result?.queued === true) {
          Alert.alert('د منظورۍ انتظار', 'د عالم فولډر د ستر اډمین د منظورۍ لپاره ثبت شو؛ تر منظورۍ مخکې به په دې موبایل او نورو کاروونکو کې نه خپرېږي.');
          setNewScholarName('');
          return;
        }
      }
      setScholarNames(updated);
      await saveData(STORAGE.scholarNames, updated);
      ensureScholarTaxonomy(name);
      setNewScholarName('');
      Alert.alert('همغږي بشپړه شوه', 'د عالم فولډر مرکزي لېست له ثبت شوو درسونو سره همغږی شو.');
    } catch (error) {
      Alert.alert('د علماوو د لېست ستونزه', error?.message || 'مرکزي سرور بدلون ونه مانه؛ پخوانی ترتیب وساتل شو.');
    }
  }

  async function renameScholarFolder(oldName) {
    if (!requireCloudflarePermission('renameFolders', 'د علماوو د فولډر د نوم بدلولو اجازه نه لرئ.')) return;
    const nextName = String(editingFolderName || '').trim();
    if (!nextName) { Alert.alert('خبرتیا', 'نوی نوم ولیکئ.'); return; }
    if (nextName !== oldName && [...new Set([...scholarNames, ...globalItems.map(row => row.scholar).filter(Boolean)])].includes(nextName)) { Alert.alert('خبرتیا', 'دا د عالم نوم له مخکې شته.'); return; }
    const updatedNames = [...new Set((scholarNames || []).map(name => name === oldName ? nextName : name))];
    if (!updatedNames.includes(nextName)) updatedNames.push(nextName);
    try {
      const result = await workerAdminCall('updateScholarFolders', { mode: 'rename', oldName, newName: nextName, orderedNames: updatedNames });
      if (result?.queued === true) {
        Alert.alert('د منظورۍ انتظار', 'د عالم نوم بدلول د ستر اډمین منظورۍ ته واستول شول؛ تر منظورۍ مخکې به محلي عامه نوم نه بدلېږي.');
        return;
      }
      const updatedItems = globalItems.map(item => item.scholar === oldName ? { ...item, scholar: nextName } : item);
      setScholarNames(updatedNames); setGlobalItems(updatedItems);
      await saveData(STORAGE.scholarNames, updatedNames); await saveData(STORAGE.global, updatedItems);
      setEditingFolderKey(''); setEditingFolderName('');
    } catch (error) { Alert.alert('د نړیوال نوم بدلولو ستونزه', error?.message || 'د عالم نوم په سرور کې بدل نه شو؛ پخوانی نوم وساتل شو.'); }
  }

  async function deleteScholarFolder(name) {
    if (!requireCloudflarePermission('deleteFolders', 'د عالم فولډر د حذف اجازه نه لرئ.')) return;
    Alert.alert('د عالم فولډر حذف', `«${name}» فولډر یوازې هغه وخت حذفېږي چې هېڅ درس ورسره تړلی نه وي. دوام ورکوئ؟`, [
      { text: 'لغوه', style: 'cancel' },
      { text: 'حذف', style: 'destructive', onPress: async () => {
        try {
          const remaining = [...new Set([...scholarNames, ...globalItems.map(item => item.scholar).filter(Boolean)])].filter(value => value !== name);
          await workerAdminCall('updateScholarFolders', { mode: 'delete', name, orderedNames: remaining });
          setScholarNames(remaining);
          await saveData(STORAGE.scholarNames, remaining);
          Alert.alert('حذف شو', 'د عالم تش خالي فولډر له مرکزي لېست څخه حذف شو او بدلون ټولو کاروونکو ته همغږي شو.');
        } catch (error) {
          Alert.alert('حذف ونه شو', error?.message || 'فولډر حذف نه شو. که درسونه ورسره تړلي وي، لومړی یې انتقال کړئ.');
        }
      }}
    ]);
  }

  async function moveScholarFolder(name, direction) {
    if (!requireCloudflarePermission('reorderFolders', 'د علماوو د فولډرونو د ترتیب بدلولو اجازه نه لرئ.')) return;
    const allNames = [...new Set([...scholarNames, ...globalItems.map(item => item.scholar).filter(Boolean)])];
    const index = allNames.indexOf(name), target = index + direction;
    if (index < 0 || target < 0 || target >= allNames.length) return;
    [allNames[index], allNames[target]] = [allNames[target], allNames[index]];
    setScholarNames(allNames); await saveData(STORAGE.scholarNames, allNames);
    try { await workerAdminCall('updateScholarFolders', { mode: 'reorder', orderedNames: allNames }); }
    catch (error) { Alert.alert('د نړیوال ترتیب ستونزه', error?.message || 'ترتیب په سرور کې خوندي نه شو؛ محلي ترتیب خوندي پاتې شو.'); }
  }

  // د فولډر مسلسل نمبر د هرې کچې لپاره جلا محاسبه کېږي:
  // د علمي برخې اصلي فولډرونه له ۱ پیلېږي؛ د هر اصلي فولډر فرعي فولډرونه هم له ۱ پیلېږي.
  // د فرعي فولډر شمېر هېڅکله د اصلي فولډرونو له شمېر سره نه جمع کېږي.
  function getFolderSequenceNumber(section, folderName, parentName = '') {
    const targetName = getFolderNameValue(folderName);
    const targetParent = getFolderNameValue(parentName);
    if (!targetName) return 0;

    if (targetParent) {
      const siblings = getOrderedSubFolders(section, targetParent).map(getFolderNameValue);
      const index = siblings.findIndex(name => name === targetName);
      return index >= 0 ? index + 1 : 0;
    }

    const roots = getOrderedSectionFolders(section).map(row => getFolderNameValue(row.name));
    const index = roots.findIndex(name => name === targetName);
    return index >= 0 ? index + 1 : 0;
  }

  function openSection(section) {
    const canonical = canonicalSection(section);
    setSelectedSection(canonical);
    setSelectedFolder('');
    setSelectedFolderParent('');
    setSelectedAcademicType('');
    setSelectedAcademicSurah(null);
    setSelectedAcademicAyah('');
    setSelectedAcademicBook(null);
    setScreen('section');
  }

  async function ensureQuranParaFolders(kind) {
    if (!hasPermission('manageFolders')) return false;
    const paraNames = Array.from({ length: 30 }, (_, index) => `پاره ${index + 1}`);
    const sectionKey = canonicalSection('قرآن کریم او علوم القرآن');
    if (kind === 'translation') {
      const key = 'ژباړه';
      const current = folderAdmin.quranExtra?.[key] || [];
      const merged = [...paraNames, ...current.filter(name => !paraNames.includes(getFolderNameValue(name)))].map(getFolderNameValue).filter(Boolean);
      if (JSON.stringify(current) !== JSON.stringify(merged)) {
        return await saveFolderAdmin({ ...folderAdmin, quranExtra: { ...(folderAdmin.quranExtra || {}), [key]: merged } });
      }
      return true;
    }
    const rows = getSectionFolders(sectionKey);
    const rootName = 'تلاوت او حفظ';
    const index = rows.findIndex(row => getFolderNameValue(row.name) === rootName);
    if (index < 0) {
      Alert.alert('فولډر ونه موندل شو', 'د «تلاوت او حفظ» اصلي فولډر په علمي برخو کې نشته.');
      return false;
    }
    const nextRows = [...rows];
    const root = { ...nextRows[index] };
    const children = [...(root.children || [])];
    const mergedChildren = [...paraNames, ...children.filter(name => !paraNames.includes(getFolderNameValue(name)))].map(getFolderNameValue).filter(Boolean);
    if (JSON.stringify(children) !== JSON.stringify(mergedChildren)) {
      root.children = mergedChildren;
      nextRows[index] = root;
      return await saveFolderAdmin({ ...folderAdmin, sectionFolders: { ...(folderAdmin.sectionFolders || {}), [sectionKey]: nextRows } });
    }
    return true;
  }

  async function openFolder(folder, parent = '') {
    setBulkMoveLessonIds([]);
    setShowBulkActionModal(false);
    setFolderLessonVisibleLimit(50);
    setSubfolderVisibleLimit(30);
    setSelectedFolder(folder);
    setSelectedFolderParent(parent);
    // د قرآن کریم اصلي فولډر د اپلېکېشن پخوانی ۱۱۴ سورتونو سیستم پرانیزي.
    if (selectedSection === 'قرآن کریم او علوم القرآن' && folder === 'قرآن کریم') {
      setScreen('quran');
      return;
    }
    if (selectedSection === 'قرآن کریم او علوم القرآن' && ['تفسیر', 'ژباړه او ترجمه'].includes(folder)) {
      if (folder === 'ژباړه او ترجمه') await ensureQuranParaFolders('translation');
      setSelectedAcademicType(folder === 'تفسیر' ? 'تفسیر' : 'ژباړه');
      setSelectedAcademicSurah(null);
      setSelectedAcademicAyah('');
      setScreen('quranAcademicSurahs');
      return;
    }
    if (selectedSection === 'قرآن کریم او علوم القرآن' && folder === 'تلاوت او حفظ') {
      await ensureQuranParaFolders('recitation');
    }
    setSelectedAcademicType('');
    setSelectedAcademicSurah(null);
    setSelectedAcademicAyah('');
    setSelectedAcademicBook(null);
    setScreen('sectionFolder');
  }

  function openAddLesson() {
    if (!requireCloudflarePermission('createContent', 'د نوي درس د ثبت اجازه نه لرئ.')) return;
    clearForm();
    setEditingGlobalItemId('');
    setGeneralMaterialsScope('');
    setFormFolderParentChoice(selectedFolderParent || '');
    setSelectedAcademicBook(null);
    setSelectedAcademicType('');
    setScreen('lessonEditor');
  }

  function openQuranAcademicSurah(surah) {
    setSelectedAcademicSurah(surah);
    setSelectedAcademicAyah('');
    setScreen('quranAcademicAyahs');
  }

  function openQuranAcademicAyah(ayah) {
    setSelectedAcademicAyah(String(ayah));
    setScreen('quranAcademicAyahDetails');
  }

  function resolveQuranSurahNumber(item) {
    if (!item) return null;
    const candidates = [item.academicSurahNumber, item.surahNumber, item.surah, item.academicSurahName, item.surahName];
    const normalizeArabic = value => String(value || '')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/[ى]/g, 'ي')
      .replace(/^سورة\s*/u, '')
      .replace(/^سورت\s*/u, '')
      .replace(/^\d+\s*[-:،.]\s*/u, '')
      .trim();
    for (const candidate of candidates) {
      if (candidate === undefined || candidate === null || candidate === '') continue;
      const raw = String(candidate).trim();
      const numeric = raw.match(/^(\d{1,3})(?:\s*[-:،.]\s*.*)?$/u) || raw.match(/(?:سورة|سورت|شمېره|شماره|نمبر)?\s*(\d{1,3})/u);
      if (numeric) {
        const number = Number(numeric[1]);
        if (number >= 1 && number <= 114) return number;
      }
      const normalized = normalizeArabic(raw);
      const found = QURAN_SURAHS.find(row => normalizeArabic(row.name) === normalized);
      if (found) return found.number;
    }
    return null;
  }

  function getQuranAcademicItems(surahNumber, ayahNumber) {
    const targetSurah = Number(surahNumber);
    const translationTypes = ['ژباړه', 'ترجمه', 'ژباړه او ترجمه', 'لفظي ترجمه', 'لفظي ژباړه'];
    const legacyCategories = selectedAcademicType === 'ژباړه' ? translationTypes : ['تفسیر'];
    const isTranslationType = value => translationTypes.includes(String(value || '').trim());
    return globalItems.filter(item => {
      if (!item || canonicalSection(item.section) !== canonicalSection('قرآن کریم او علوم القرآن')) return false;
      const typeMatches = selectedAcademicType === 'ژباړه'
        ? (!item.academicType || isTranslationType(item.academicType))
        : (!item.academicType || item.academicType === selectedAcademicType);
      const isNewAcademicItem = item.academicQuran === true &&
        (typeMatches || (!item.academicQuran && legacyCategories.includes(item.resourceCategory))) &&
        resolveQuranSurahNumber(item) === targetSurah;
      const isLegacyQuranItem = item.resourceType === 'quran' &&
        legacyCategories.includes(item.resourceCategory) &&
        resolveQuranSurahNumber(item) === targetSurah;
      if (!isNewAcademicItem && !isLegacyQuranItem) return false;
      if (ayahNumber == null) return true;
      const ayahText = String(isNewAcademicItem ? (item.academicAyahNumber || item.ayah || '') : (item.ayah || item.academicAyahNumber || '')).trim();
      if (!ayahText) return false;
      if (ayahText === String(ayahNumber)) return true;
      const range = ayahText.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      return !!range && Number(ayahNumber) >= Number(range[1]) && Number(ayahNumber) <= Number(range[2]);
    });
  }

  function getUnassignedQuranAcademicItems() {
    const translationTypes = ['ژباړه', 'ترجمه', 'ژباړه او ترجمه', 'لفظي ترجمه', 'لفظي ژباړه'];
    const legacyCategories = selectedAcademicType === 'ژباړه' ? translationTypes : ['تفسیر'];
    const isTranslationType = value => translationTypes.includes(String(value || '').trim());
    return globalItems.filter(item =>
      item && canonicalSection(item.section) === canonicalSection('قرآن کریم او علوم القرآن') &&
      ((item.academicQuran === true && (selectedAcademicType === 'ژباړه' ? (!item.academicType || isTranslationType(item.academicType)) : (!item.academicType || item.academicType === selectedAcademicType))) ||
       (item.resourceType === 'quran' && legacyCategories.includes(item.resourceCategory))) &&
      !resolveQuranSurahNumber(item) &&
      !item.isPrivate && !item.isPremium && !item.premiumOnly &&
      !item.premiumCourseId && !item.premiumLessonId
    );
  }

  function openAddQuranAcademicLesson() {
    clearForm();
    setEditingGlobalItemId('');
    setGeneralMaterialsScope('');
    setSelectedAcademicBook(null);
    setScreen('lessonEditor');
  }

  function openAddArabicBook() {
    if (!requireCloudflarePermission('createContent', 'د نوي کتاب د جوړولو اجازه نه لرئ.')) return;
    clearForm();
    setEditingGlobalItemId('');
    setGeneralMaterialsScope('');
    setFormFolderParentChoice(selectedFolderParent || '');
    setSelectedAcademicBook(null);
    setScreen('arabicBookEditor');
  }

  function openArabicBook(book) {
    setSelectedAcademicBook(book);
    setScreen('arabicBookDetails');
  }

  function openAddArabicBookLesson() {
    if (!requireCloudflarePermission('createContent', 'د نوي درس د ثبت اجازه نه لرئ.')) return;
    clearForm();
    setEditingGlobalItemId('');
    setGeneralMaterialsScope('');
    setFormFolderParentChoice(selectedFolderParent || '');
    setScreen('lessonEditor');
  }

  // د عالمو د کتابتون لپاره درې جلا مسلسل شمېرې:
  // ۱) د علمي برخې ټول درسونه، ۲) د کتاب/فولډر ټول درسونه، ۳) د همدې عالم درسونه.
  // ترتیب د sortOrder له مخې دی؛ که sortOrder نه وي، د کتابتون اوسنی ترتیب ساتل کېږي.
  function getScholarLessonNumbering(section, folder, folderParent, scholar) {
    const rows = globalItems.map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => item && getFolderNameValue(item.scholar) && item.title && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId && !item.premiumLessonId && item.accessType !== 'private' && item.visibility !== 'private' && !item.isGeneralMaterial && item.resourceType !== 'arabicAcademicBook');
    const sameSection = item => canonicalSection(item.section) === canonicalSection(section);
    const folderName = getFolderNameValue(folder);
    const parentName = getFolderNameValue(folderParent);
    const childParents = getSectionFolders(section)
      .filter(row => (row.children || []).some(child => getFolderNameValue(child) === folderName))
      .map(row => getFolderNameValue(row.name));
    // زاړه درسونه کله ناکله folderParent نه لري؛ که د فرعي فولډر نوم یوازې د یوه اصلي فولډر لاندې وي، هماغه ته یې وتړو.
    const sameFolder = item => {
      if (!sameSection(item) || getFolderNameValue(item.folder) !== folderName) return false;
      const itemParent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      if (!parentName) return !itemParent;
      return itemParent === parentName || (!itemParent && childParents.length === 1 && childParents[0] === parentName);
    };
    const orderBy = field => (a, b) => {
      const aValue = a.item[field] ?? a.item.sortOrder;
      const bValue = b.item[field] ?? b.item.sortOrder;
      const ao = aValue !== undefined && aValue !== null && Number.isFinite(Number(aValue)) ? Number(aValue) : a.originalIndex;
      const bo = bValue !== undefined && bValue !== null && Number.isFinite(Number(bValue)) ? Number(bValue) : b.originalIndex;
      return ao - bo || a.originalIndex - b.originalIndex;
    };
    const sectionRows = rows.filter(({ item }) => sameSection(item)).sort(orderBy('sectionSortOrder')).map(row => row.item);
    const folderRows = rows.filter(({ item }) => sameFolder(item)).sort(orderBy('folderSortOrder')).map(row => row.item);
    const scholarRows = rows.filter(({ item }) => sameFolder(item) && getFolderNameValue(item.scholar) === getFolderNameValue(scholar)).sort(orderBy('scholarSortOrder')).map(row => row.item);
    const sectionNumbers = new Map(sectionRows.map((item, index) => [String(item.id), index + 1]));
    const folderNumbers = new Map(folderRows.map((item, index) => [String(item.id), index + 1]));
    const scholarNumbers = new Map(scholarRows.map((item, index) => [String(item.id), index + 1]));
    return { sectionNumbers, folderNumbers, scholarNumbers, sectionTotal: sectionRows.length, folderTotal: folderRows.length, scholarTotal: scholarRows.length };
  }

  function getOrderedPublicLibraryItems() {
    return globalItems.map((item, index) => ({ item, index })).filter(({ item }) =>
      item && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId && !item.premiumLessonId && item.accessType !== 'private' && item.visibility !== 'private' && item.courseAccess !== 'private' && !item.isGeneralMaterial &&
      (item.title || item.id || item.content || item.body)
    ).sort((a, b) => {
      const ao = Number.isFinite(Number(a.item.sortOrder)) ? Number(a.item.sortOrder) : Number.MAX_SAFE_INTEGER;
      const bo = Number.isFinite(Number(b.item.sortOrder)) ? Number(b.item.sortOrder) : Number.MAX_SAFE_INTEGER;
      return ao - bo || a.index - b.index;
    }).map(row => row.item);
  }

  // د اصلي فولډر مستقیم درسونه؛ پخوانۍ نسخه یوازې فرعي فولډرونه ښودل او مستقیم درسونه یې پټول.
  function getRootFolderDirectItems() {
    const rootName = getFolderNameValue(selectedFolderParent);
    const sectionKey = canonicalSection(selectedSection);
    if (!rootName) return [];
    return globalItems.filter(item =>
      item && !item.isGeneralMaterial &&
      canonicalSection(item.section) === sectionKey &&
      getFolderNameValue(item.folder) === rootName &&
      (!getFolderNameValue(item.folderParent) || getFolderNameValue(item.folderParent) === rootName)
    ).sort((a, b) => {
      const ao = Number(a.folderSortOrder ?? a.sortOrder ?? Number.MAX_SAFE_INTEGER);
      const bo = Number(b.folderSortOrder ?? b.sortOrder ?? Number.MAX_SAFE_INTEGER);
      return ao - bo;
    });
  }

  function getFolderItems() {
    const sectionKey = canonicalSection(selectedSection);
    const aliases = Object.keys(LEGACY_SECTION_MAP).filter(oldName => canonicalSection(LEGACY_SECTION_MAP[oldName]) === sectionKey);
    const selectedName = getFolderNameValue(selectedFolder);
    const selectedParent = getFolderNameValue(selectedFolderParent);
    const acceptedFolderNames = selectedName === 'نور پخواني مواد'
      ? [selectedName, ...LEGACY_COMMON_FOLDERS]
      : (canonicalFolderName(selectedName) === 'تزکیه نفس' ? [selectedName, 'تزکیه نفس', 'تزکیة النفس'] : [selectedName]);
    const configuredRows = getSectionFolders(selectedSection);
    const quranExtraNames = selectedSection === 'قرآن کریم او علوم القرآن'
      ? (folderAdmin.quranExtra?.[selectedAcademicType] || []).map(getFolderNameValue).filter(Boolean)
      : [];
    const knownNames = new Set([
      ...configuredRows.map(row => getFolderNameValue(row.name)),
      ...configuredRows.flatMap(row => (row.children || []).map(getFolderNameValue)),
      ...quranExtraNames
    ].filter(Boolean));
    const quranResourceTypes = selectedSection === 'قرآن کریم او علوم القرآن' ? ({
      'تلاوت او حفظ': ['تلاوت', 'حفظ'],
      'تلاوت قرآن کریم': ['تلاوت', 'حفظ'],
      'تجوید او قرائتونه': ['تجوید'],
      'تفسیر': ['تفسیر'],
      'لفظي ترجمه': ['ژباړه', 'ترجمه'],
      'ژباړه او ترجمه': ['ژباړه', 'ترجمه']
    }[selectedName] || []) : [];
    return globalItems.map((item, originalIndex) => ({ item, originalIndex })).filter(({ item }) => {
      if (!item || item.isGeneralMaterial || canonicalSection(item.section) !== sectionKey) return false;
      const itemFolder = getFolderNameValue(item.folder);
      const sameFolder = canonicalFolderName(itemFolder) === canonicalFolderName(selectedName);
      const itemParent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      const matchingParents = configuredRows.filter(row => (row.children || []).some(child => getFolderNameValue(child) === selectedName)).map(row => getFolderNameValue(row.name));
      const directMatch = (acceptedFolderNames.includes(itemFolder) || canonicalFolderName(itemFolder) === canonicalFolderName(selectedName)) &&
        (selectedParent ? (canonicalFolderName(itemParent) === canonicalFolderName(selectedParent) || (!itemParent && matchingParents.length === 1 && matchingParents[0] === selectedParent)) : (!itemParent || canonicalFolderName(itemParent) === canonicalFolderName(selectedName)));
      const quranMatch = (
        (item.resourceType === 'quran' && quranResourceTypes.includes(item.resourceCategory)) ||
        (item.academicQuran === true && quranResourceTypes.includes(item.academicType === 'ژباړه' ? 'ژباړه' : item.academicType))
      );
      // په پخوانیو قرآني ثبتونو کې folder/folderParent ځینې وخت تش وي؛ دا آیتونه د قرآن کریم په فولډر کې هم ښکاره ساتو.
      const quranUnassignedFallback = sectionKey === canonicalSection('قرآن کریم او علوم القرآن')
        && selectedName === 'قرآن کریم' && !itemFolder && !itemParent
        && (item.resourceType === 'quran' || item.academicQuran === true || item.surahNumber || item.surah || item.surahName || item.ayah);
      // زاړه/ناسم جوړښت لرونکي درسونه پټ نه پرېږدو؛ په خوندي عمومي فولډر کې یې ښکاره کوو.
      const unassignedFallback = selectedName === 'نور پخواني مواد' &&
        (!itemFolder || (!knownNames.has(itemFolder) && itemFolder !== selectedName)) &&
        (selectedParent ? itemParent === selectedParent : !itemParent);
      return directMatch || quranMatch || unassignedFallback || quranUnassignedFallback;
    }).sort((a, b) => {
      const ao = Number.isFinite(Number(a.item.sortOrder)) ? Number(a.item.sortOrder) : Number.MAX_SAFE_INTEGER;
      const bo = Number.isFinite(Number(b.item.sortOrder)) ? Number(b.item.sortOrder) : Number.MAX_SAFE_INTEGER;
      return ao - bo || a.originalIndex - b.originalIndex;
    }).map(row => row.item);
  }

  // د فولډرونو د پرانیستلو چټکتیا: د هر کارت لپاره د ټول کتابتون بیا بیا فلټر نه کوو.
  // د برخې/والد/فولډر شمېرې په یوه تېرېدنه کې محاسبه او cache کېږي.
  const folderItemCountIndex = useMemo(() => {
    const index = new Map();
    for (const item of globalItems) {
      if (!item || item.isGeneralMaterial) continue;
      const sectionKey = canonicalSection(item.section);
      const folderName = getFolderNameValue(item.folder);
      if (!folderName) continue;
      const parentName = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      const key = `${sectionKey}\u0000${canonicalFolderName(parentName)}\u0000${canonicalFolderName(folderName)}`;
      index.set(key, (index.get(key) || 0) + 1);
      // زاړه درسونه چې والد نه لري، د پخواني سازګارۍ لپاره د خالي والد تر څنګ د فولډر په والد نوم هم شمېرل کېږي.
      if (!parentName) {
        const rootKey = `${sectionKey}\u0000${canonicalFolderName(folderName)}\u0000${canonicalFolderName(folderName)}`;
        index.set(rootKey, (index.get(rootKey) || 0) + 1);
      }
    }
    return index;
  }, [globalItems]);

  // د هرې علمي برخې درسونه په یوه ځل ډلبندي کېږي. getSectionFolders او د فولډر
  // د شمېر محاسبه نور د هر کارت لپاره ټول globalItems نه ګرځوي.
  const globalItemsBySection = useMemo(() => {
    const grouped = new Map();
    for (const item of globalItems) {
      if (!item) continue;
      const key = canonicalSection(item.section);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(item);
    }
    return grouped;
  }, [globalItems]);

  // د تفسیر/ژباړې د ۱۱۴ سورتونو شمېرې په یوه تېرېدنه کې جوړېږي؛
  // پخوانی render د هر سورت لپاره جلا جلا د ټول کتابتون filter کاوه.
  const selectedSectionFolderNames = useMemo(() => new Set(
    getSectionFolders(selectedSection).flatMap(row => [row.name, ...(row.children || [])]).map(getFolderNameValue).filter(Boolean)
  ), [selectedSection, globalItemsBySection, folderAdmin]);

  const quranAcademicSurahCounts = useMemo(() => {
    const counts = new Map();
    const sectionRows = globalItemsBySection.get(canonicalSection('قرآن کریم او علوم القرآن')) || [];
    const translationTypes = new Set(['ژباړه', 'ترجمه', 'ژباړه او ترجمه', 'لفظي ترجمه', 'لفظي ژباړه']);
    for (const item of sectionRows) {
      if (!item) continue;
      const typeMatches = selectedAcademicType === 'ژباړه'
        ? (!item.academicType || translationTypes.has(String(item.academicType).trim()))
        : (!item.academicType || item.academicType === selectedAcademicType);
      const isNewAcademicItem = item.academicQuran === true && typeMatches;
      const legacyCategories = selectedAcademicType === 'ژباړه'
        ? translationTypes : new Set(['تفسیر']);
      const isLegacyQuranItem = item.resourceType === 'quran' && legacyCategories.has(item.resourceCategory);
      if (!isNewAcademicItem && !isLegacyQuranItem) continue;
      const surahNumber = resolveQuranSurahNumber(item);
      if (surahNumber) counts.set(Number(surahNumber), (counts.get(Number(surahNumber)) || 0) + 1);
    }
    return counts;
  }, [globalItemsBySection, selectedAcademicType]);

  // د ټولو درسونو ډاونلوډ لپاره یوه ګډه سرچینه: اصلي درسونه، پخواني کتابونه او حدیثي مواد.
  // خصوصي/پریمیم/عمومي مواد نه ښودل کېږي او د تکراري ریکارډونو مخه نیول کېږي.
  const allLessonsCatalogItems = useMemo(() => {
    const seen = new Set();
    return getAllDownloadableItems().filter(item => {
      if (!item || typeof item !== 'object' || item.isGeneralMaterial || item.isPrivate || item.isPremium || item.premiumOnly || item.premiumCourseId || item.premiumLessonId || item.accessType === 'private' || item.visibility === 'private' || item.courseAccess === 'private') return false;
      const section = canonicalSection(item.section);
      if (!section) return false;
      const id = item.id != null ? `id:${item.id}` : `row:${item.title || item.name || ''}|${section}|${item.scholar || ''}|${item.folder || ''}|${item.folderParent || item.folder_parent || ''}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }, [globalItems, books, adhkar, sittaData]);

  const allLessonsSectionCounts = useMemo(() => {
    const counts = new Map();
    for (const item of allLessonsCatalogItems) {
      const key = canonicalSection(item.section);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [allLessonsCatalogItems]);

  const folderHierarchyIndex = useMemo(() => {
    const index = new Map();
    for (const item of globalItems) {
      if (!item || item.isGeneralMaterial || !item.folder) continue;
      const sectionKey = canonicalSection(item.section);
      const parentName = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder ?? item.folderParentName);
      if (!parentName) continue;
      const key = `${sectionKey}\u0000${parentName}`;
      if (!index.has(key)) index.set(key, new Set());
      index.get(key).add(getFolderNameValue(item.folder));
    }
    return index;
  }, [globalItems]);

  const visibleFolderItems = useMemo(() => getFolderItems(), [globalItems, folderAdmin, selectedSection, selectedFolder, selectedFolderParent, selectedAcademicType]);
  const visibleSubFolders = useMemo(
    () => {
      if (!selectedFolderParent) return [];
      const rows = getOrderedSubFolders(selectedSection, selectedFolderParent);
      const privileged = ['superadmin','admin'].includes(String(cloudflareRole || '').toLowerCase()) || hasPermission('manageFolders');
      return privileged || !homeDesign.hideEmptyFoldersForPublic ? rows : rows.filter(child => getFolderItemCount({ name: child }) > 0);
    },
    [globalItems, folderAdmin, selectedSection, selectedFolderParent, cloudflareRole, homeDesign.hideEmptyFoldersForPublic]
  );
  const rootFolderDirectItems = useMemo(() => {
    const rootName = getFolderNameValue(selectedFolderParent);
    const sectionKey = canonicalSection(selectedSection);
    if (!rootName) return [];
    return globalItems.filter(item => item && !item.isGeneralMaterial && canonicalSection(item.section) === sectionKey && getFolderNameValue(item.folder) === rootName && (!getFolderNameValue(item.folderParent) || getFolderNameValue(item.folderParent) === rootName))
      .sort((a, b) => Number(a.folderSortOrder ?? a.sortOrder ?? Number.MAX_SAFE_INTEGER) - Number(b.folderSortOrder ?? b.sortOrder ?? Number.MAX_SAFE_INTEGER));
  }, [globalItems, selectedSection, selectedFolderParent]);

  async function moveGlobalLesson(item, direction) {
    if (!requireCloudflarePermission('editContent', 'د درسونو د ترتیب بدلولو اجازه نه لرئ.')) return;
    const rows = getFolderItems();
    const index = rows.findIndex(row => String(row.id) === String(item.id));
    const target = index + direction;
    if (index < 0 || target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    const orderedIds = next.map(row => String(row.id));
    try {
      await workerAdminCall('reorderPublishedLessons', { section: selectedSection, folder: item.folder || selectedFolder, folderParent: item.folderParent || '', orderedIds });
      const orderMap = new Map(orderedIds.map((id, i) => [id, i]));
      const scholarCounters = new Map();
      const scholarOrderMap = new Map();
      for (const id of orderedIds) {
        const row = rows.find(candidate => String(candidate.id) === String(id));
        if (!row) continue;
        const scholar = String(row.scholar || '');
        const scholarSortOrder = scholarCounters.get(scholar) || 0;
        scholarCounters.set(scholar, scholarSortOrder + 1);
        scholarOrderMap.set(String(id), scholarSortOrder);
      }
      const updated = globalItems.map(row => {
        const key = String(row.id);
        if (!orderMap.has(key)) return row;
        const folderSortOrder = orderMap.get(key);
        return { ...row, sortOrder: folderSortOrder, folderSortOrder, scholarSortOrder: scholarOrderMap.get(key) ?? row.scholarSortOrder };
      });
      await saveGlobalItems(updated);
    } catch (error) { Alert.alert('ترتیب بدل نه شو', error?.message || 'د سرور ترتیب ثبت نه شو.'); }
  }

  async function moveGlobalLessonToSequence(item, requestedValue) {
    if (!requireCloudflarePermission('editContent', 'د درس د ترتیب بدلولو اجازه نه لرئ.')) return;
    const digits = String(requestedValue || '').replace(/[۰-۹٠-٩]/g, digit => ({
      '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9',
      '٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'
    }[digit] || digit));
    const targetNumber = Number(digits);
    const rows = getFolderItems();
    const currentIndex = rows.findIndex(row => String(row.id) === String(item.id));
    if (!Number.isInteger(targetNumber) || targetNumber < 1 || targetNumber > rows.length) {
      Alert.alert('ناسم ترتیب', `د دې فولډر لپاره له ۱ څخه تر ${rows.length} پورې شمېره ولیکئ.`);
      return;
    }
    if (currentIndex < 0) {
      Alert.alert('درس ونه موندل شو', 'دا درس په اوسني فولډر کې پیدا نه شو؛ پخوانی ترتیب خوندي پاتې شو.');
      return;
    }
    const next = [...rows];
    const [moving] = next.splice(currentIndex, 1);
    next.splice(targetNumber - 1, 0, moving);
    const orderedIds = next.map(row => String(row.id));
    if (orderedIds.every((id, index) => id === String(rows[index]?.id))) {
      setSequenceEditItem(null);
      setSequenceEditValue('');
      return;
    }
    setSequenceEditBusy(true);
    try {
      const result = await workerAdminCall('reorderPublishedLessons', {
        section: selectedSection,
        folder: item.folder || selectedFolder,
        folderParent: item.folderParent || '',
        orderedIds
      });
      if (result?.queued === true) {
        Alert.alert('د منظورۍ انتظار', 'د درسونو نوی ترتیب د ستر اډمین د منظورۍ لپاره ثبت شو؛ تر منظورۍ مخکې پخوانی ترتیب ساتل کېږي.');
        setSequenceEditItem(null);
        setSequenceEditValue('');
        return;
      }
      const orderMap = new Map(orderedIds.map((id, index) => [id, index]));
      const scholarCounters = new Map();
      const scholarOrderMap = new Map();
      for (const row of next) {
        const scholar = String(row.scholar || '');
        const scholarIndex = scholarCounters.get(scholar) || 0;
        scholarCounters.set(scholar, scholarIndex + 1);
        scholarOrderMap.set(String(row.id), scholarIndex);
      }
      const updated = globalItems.map(row => {
        const id = String(row.id);
        if (!orderMap.has(id)) return row;
        const position = orderMap.get(id);
        return {
          ...row,
          sortOrder: position,
          folderSortOrder: position,
          scholarSortOrder: scholarOrderMap.get(id) ?? row.scholarSortOrder
        };
      });
      await saveGlobalItems(updated);
      setSequenceEditItem(null);
      setSequenceEditValue('');
      Alert.alert('ترتیب بدل شو', `«${item.title || 'درس'}» اوس په ${targetNumber} نمبر کې دی؛ د همدې فولډر د نورو درسونو شمېرې هم په اتومات ډول مسلسل برابرې شوې.`);
    } catch (error) {
      Alert.alert('ترتیب بدل نه شو', error?.message || 'سرور نوی ترتیب ثبت نه کړ؛ پخوانی ترتیب وساتل شو.');
    } finally {
      setSequenceEditBusy(false);
    }
  }

  function openQuranEditor(surah = quranSelectedSurah) {
    if (!requireCloudflarePermission('createContent', 'د قرآني موادو د ثبت اجازه نه لرئ.')) return;
    clearForm(); setEditingGlobalItemId(''); setGeneralMaterialsScope(''); setSelectedScholar(''); setQuranMode(true); setFormResourceType('تفسیر');
    setSelectedSection('قرآن کریم او علوم القرآن'); setSelectedFolder('قرآن کریم');
    // د قرآن د څو فایلونو لپاره هر فایل د مستقل درس په توګه ثبتېږي.
    setBatchAudioAsLessons(true);
    if (surah) setFormSurah(String(surah.number));
    setScreen('quranEditor');
  }

  function openQuranSurah(surah) { setQuranSelectedSurah(surah); setQuranSearch(''); setScreen('quranSurah'); }

  function getQuranSurahItems() {
    if (!quranSelectedSurah) return [];
    const number = String(quranSelectedSurah.number); const name = quranSelectedSurah.name.toLowerCase();
    return globalItems.filter(item => item.resourceType === 'quran' && (
      String(item.surahNumber || '').trim() === number || String(item.surah || '').trim() === number ||
      String(item.surah || '').trim().toLowerCase() === name || String(item.surahName || '').trim().toLowerCase() === name
    )).sort((a,b) => Number(String(a.ayah || '').match(/\d+/)?.[0] || 0) - Number(String(b.ayah || '').match(/\d+/)?.[0] || 0));
  }

  function getQuranResults() {
    const digitMap = { '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9' };
    const query = quranSearch.trim().toLowerCase().replace(/[۰-۹٠-٩]/g, digit => digitMap[digit] || digit);
    const items = globalItems.filter(item => item.resourceType === 'quran');
    if (!query) return items;
    const numeric = query.match(/^(\d+)\s*[:،-]\s*(\d+)$/);
    return items.filter(item => {
      const text = `${item.title || ''} ${item.description || ''} ${item.surah || ''} ${item.ayah || ''} ${item.scholar || ''} ${item.text || ''} ${item.source || ''} ${item.language || ''} ${item.resourceCategory || ''}`.toLowerCase();
      if (numeric) {
        const surahMatches = String(item.surah || '').trim() === numeric[1] || String(item.surahName || '').toLowerCase() === numeric[1] || (item.pageMap || []).some(row => Number(row.surah) === Number(numeric[1]));
        const ayahRange = String(item.ayah || '').match(/^(\d+)\s*-\s*(\d+)$/);
        const ayahMatches = String(item.ayah).trim() === numeric[2] || (ayahRange && Number(numeric[2]) >= Number(ayahRange[1]) && Number(numeric[2]) <= Number(ayahRange[2])) || (item.pageMap || []).some(row => (row.surah == null || Number(row.surah) === Number(numeric[1])) && Number(numeric[2]) >= Number(row.fromAyah) && Number(numeric[2]) <= Number(row.toAyah));
        return surahMatches && ayahMatches;
      }
      return text.includes(query);
    });
  }

  async function toggleLearningComplete(itemId) {
    const updated = learningProgress.includes(itemId)
      ? learningProgress.filter(id => id !== itemId)
      : [...learningProgress, itemId];
    setLearningProgress(updated);
    await setLocalStorageRaw(STORAGE.learningProgress, JSON.stringify(updated));
  }

  function openLearningItem(item) {
    openItem(item);
  }

  // ==================================================
  // 32 - د وخت ښودلو
  // ==================================================

  function formatTime(date) {
    if (!date) return '--:--';

    return new Date(date).toLocaleTimeString(
      'en-US',
      {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      }
    );
  }

  // ==================================================
  // 33 - د متن او کارتونو مرستندویه برخې
  // ==================================================

  async function submitBulkLessonMove() {
    if (!hasPermission('editContent')) { Alert.alert('اجازه نشته', 'د درسونو د انتقال اجازه نه لرئ.'); return; }
    const ids = [...new Set(bulkMoveLessonIds.map(String))];
    if (!ids.length) { Alert.alert('درسونه وټاکئ', 'لږ تر لږه یو درس انتخاب کړئ.'); return; }
    if (!bulkMoveTargetSection || !bulkMoveTargetFolder) { Alert.alert('موخه وټاکئ', 'د انتقال علمي برخه او فولډر دواړه وټاکئ.'); return; }
    Alert.alert('د درسونو انتقال', `${ids.length} درسونه به «${bulkMoveTargetSection} / ${bulkMoveTargetFolder}» ته د ستر اډمین د منظورۍ لپاره ولېږل شي. تر منظورۍ مخکې به اصلي ځای کې پاتې وي. دوام ورکوئ؟`, [
      { text: 'نه', style: 'cancel' },
      { text: 'هو، غوښتنه ولېږه', onPress: async () => {
        setBulkMoveBusy(true);
        try {
          const result = await adminRequest('movePublishedLessons', { lessonIds: ids, targetSection: bulkMoveTargetSection, targetFolder: bulkMoveTargetFolder, targetFolderParent: bulkMoveTargetFolderParent });
          if (result?.queued) Alert.alert('غوښتنه ثبت شوه', `${ids.length} درسونه د ستر اډمین د منظورۍ په تمه دي. تر منظورۍ مخکې نه انتقالېږي.`);
          else if (result?.success) Alert.alert('انتقال بشپړ شو', `${Number(result.moved || ids.length)} درسونه انتقال شول.`);
          setBulkMoveLessonIds([]);
          setBulkMoveTargetSection(''); setBulkMoveTargetFolder(''); setBulkMoveTargetFolderParent(''); setShowBulkActionModal(false);
        } catch (error) { Alert.alert('انتقال ناکام شو', error?.message || 'سرور غوښتنه ونه منله.'); }
        finally { setBulkMoveBusy(false); }
      }}
    ]);
  }


  async function submitBulkFolderAction() {
    const visibleIds = new Set(getFolderItems().map(row => String(row.id)));
    const ids = [...new Set(bulkMoveLessonIds.map(String).filter(id => visibleIds.has(id)))];
    if (!ids.length) { Alert.alert('درسونه وټاکئ', 'په همدې فولډر کې لږ تر لږه یو درس انتخاب کړئ.'); return; }
    if (bulkActionMode === 'delete' ? !hasPermission('deleteContent') : (!hasPermission('editContent') || (['copy', 'reuse'].includes(bulkActionMode) && !hasPermission('createContent')))) { Alert.alert('اجازه نشته', 'د دې عملیاتو اجازه نه لرئ.'); return; }
    if (['move', 'reuse'].includes(bulkActionMode) && (!bulkMoveTargetSection || !bulkMoveTargetFolder)) { Alert.alert('موخه وټاکئ', 'علمي برخه او فولډر دواړه وټاکئ.'); return; }
    const actionLabel = bulkActionMode === 'move' ? 'انتقال' : bulkActionMode === 'copy' ? 'کاپي' : bulkActionMode === 'reuse' ? 'دوهم استعمال' : 'حذف';
    const confirmationText = bulkActionMode === 'delete'
      ? `${ids.length} درسونه به د حذف شوو درسونو خوندي لېست ته ولېږدول شي.`
      : bulkActionMode === 'copy'
        ? `${ids.length} درسونه به کاپي شي.`
        : `${ids.length} درسونه به «${bulkMoveTargetSection} / ${bulkMoveTargetFolder}» ته ولېږدول شي.`;
    Alert.alert(`د ${actionLabel} تایید`, `${confirmationText} دوام ورکوئ؟`, [
      { text: 'لغوه', style: 'cancel' },
      { text: 'هو', style: bulkActionMode === 'delete' ? 'destructive' : 'default', onPress: async () => {
        setBulkMoveBusy(true);
        try {
          const payload = bulkActionMode === 'move'
            ? await adminRequest('movePublishedLessons', { lessonIds: ids, targetSection: bulkMoveTargetSection, targetFolder: bulkMoveTargetFolder, targetFolderParent: bulkMoveTargetFolderParent })
            : bulkActionMode === 'reuse'
              ? await adminRequest('reusePublishedLessons', { lessonIds: ids, targetSection: bulkMoveTargetSection, targetFolder: bulkMoveTargetFolder, targetFolderParent: bulkMoveTargetFolderParent })
              : bulkActionMode === 'copy'
                ? await adminRequest('copyPublishedLessons', { lessonIds: ids })
                : await adminRequest('softDeletePublishedLessons', { lessonIds: ids });
          if (payload?.queued) Alert.alert('غوښتنه ثبت شوه', `${ids.length} درسونه د ستر اډمین د منظورۍ په تمه دي.`);
          else Alert.alert('بریالی شو', `${Number(payload?.moved ?? payload?.reused ?? payload?.copied ?? payload?.deleted ?? ids.length)} درسونه ${actionLabel} شول.`);
          setBulkMoveLessonIds([]); setBulkMoveTargetSection(''); setBulkMoveTargetFolder(''); setBulkMoveTargetFolderParent(''); setShowBulkActionModal(false);
          await syncAllPublishedLessons(true);
        } catch (error) { Alert.alert(`${actionLabel} ناکام شو`, error?.message || 'سرور غوښتنه ونه منله.'); }
        finally { setBulkMoveBusy(false); }
      }}
    ]);
  }

  function ActionCard({
    title,
    subtitle,
    icon,
    onPress
  }) {

  return (
      <TouchableOpacity
        style={styles.actionCard}
        onPress={onPress}
        activeOpacity={0.8}
      >
        <Text style={styles.actionIcon}>
          {icon}
        </Text>

        <Text style={styles.actionTitle}>
          {title}
        </Text>

        {subtitle ? (
          <Text style={styles.actionSubtitle}>
            {subtitle}
          </Text>
        ) : null}
      </TouchableOpacity>
    );
  }

  function SectionTitle({
    title,
    action,
    onAction
  }) {
    return (
      <View style={styles.sectionTitleRow}>
        <Text style={styles.sectionTitle}>
          {title}
        </Text>

        {action ? (
          <TouchableOpacity onPress={onAction}>
            <Text style={styles.goldLink}>
              {action}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }


  function GoldButton({
    title,
    onPress,
    secondary = false
  }) {
    return (
      <TouchableOpacity
        style={[
          styles.goldButton,
          secondary && styles.secondaryButton
        ]}
        onPress={onPress}
        activeOpacity={0.8}
      >
        <Text
          style={[
            styles.goldButtonText,
            secondary && styles.secondaryButtonText
          ]}
        >
          {title}
        </Text>
      </TouchableOpacity>
    );
  }

  // ==================================================
  // د لومړۍ برخې پای
  // دوهمه برخه به له همدې ځایه اد
  // ==================================================
  // 34 - د سکرینونو اصلي ډیزاین
  // ==================================================

  if (loading) {
    return (
      <View style={styles.loadingScreen}>
        <StatusBar
          backgroundColor={COLORS.background}
          barStyle="light-content"
        />

        <Text style={styles.loadingLogo}>{t("میراث اسلام")}</Text>

        <ActivityIndicator
          size="large"
          color={COLORS.gold}
        />

        <Text style={styles.loadingText}>
          {t("مهرباني وکړئ، لږ انتظار وکړئ")}</Text>
      </View>
    );
  }

  // ==================================================
  // 35 - د کورپاڼې سکرین
  // ==================================================

  return (
    <AppFontContext.Provider value={settings.fontFamily || 'System'}>
    <View style={styles.container}>
      <StatusBar
        backgroundColor={COLORS.background}
        barStyle="light-content"
      />
      {offlineDownloadProgress ? (
        <View style={{ backgroundColor: COLORS.card2, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
          <Text style={{ color: COLORS.white, textAlign: 'right', fontSize: 12 }} numberOfLines={1}>
            {offlineDownloadProgress.complete ? 'ډاونلوډ بشپړ شو' : `ډاونلوډ کېږي: ${offlineDownloadProgress.name}`}
            {offlineDownloadProgress.percent != null ? ` · ${offlineDownloadProgress.percent}%` : ''}{offlineDownloadProgress.resumed ? ' · له پخواني ځایه دوام' : ''}
          </Text>
          <View style={{ height: 5, backgroundColor: COLORS.background, borderRadius: 5, overflow: 'hidden', marginTop: 6 }}>
            <View style={{ height: 5, width: `${offlineDownloadProgress.percent || 0}%`, backgroundColor: COLORS.gold, borderRadius: 5 }} />
          </View>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >

        {screen === 'home' && (
          <View style={[styles.homeScreen, { backgroundColor: homeDesign.pageBackground }]}>
            <ScrollView style={styles.homeContent} contentContainerStyle={styles.homeScrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
              {/* د سرپاڼې ښکلی اسلامي سرلیک */}
              <View style={[styles.homeHeroHeader, { backgroundColor: homeDesign.headerBackground }]}>
                <View style={styles.headerTopActions}>
                  <TouchableOpacity
                    style={styles.headerActionButton}
                    onPress={() => setScreen('settings')}
                    accessibilityLabel={t("تنظیمات")}
                  >
                    <Ionicons name="settings-outline" size={18} color={COLORS.gold} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.headerActionButton}
                    onPress={() => { setAllLessonsSearch(''); setAllLessonsVisibleLimit(40); setScreen('allLessons'); }}
                    accessibilityLabel="ټول درسونه"
                  >
                    <Ionicons name="library-outline" size={18} color={COLORS.gold} />
                  </TouchableOpacity>
                  <View style={styles.headerTopSpacer} />
                  <TouchableOpacity
                    style={styles.headerActionButton}
                    onPress={() => setScreen('reminders')}
                    accessibilityLabel={t("خبرتیاوې")}
                  >
                    <Ionicons name="notifications-outline" size={18} color={COLORS.gold} />
                  </TouchableOpacity>
                </View>

                <Text style={styles.headerBismillah}>
                  {t("بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ")}</Text>
                <Text style={styles.logoTitle}>{homeDesign.appTitle || t("میراث اسلام")}</Text>
                <Text style={styles.headerSubtitle}>
                  {homeDesign.appSubtitle || t("د قرآن او سنت د علمونو مرکز")}</Text>
                <View style={styles.headerOrnamentLine}>
                  <Text style={styles.headerOrnament}>✦ ۞ ✦</Text>
                </View>
              </View>
              {/* د لمانځه وختونه؛ د پلټون او ZIP ډاونلوډ جلا چوکاټونه لري */}
              <View style={[styles.prayerCard, { backgroundColor: homeDesign.prayerBackground }]}>
                <View style={[styles.prayerSearchRow, { justifyContent: 'center' }]}>
                  <TouchableOpacity
                    style={styles.prayerHeadingButton}
                    onPress={() => setScreen('prayer')}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.prayerHeadingText}>{homeDesign.prayerTitle || t("اوقات الصلاة")}</Text>
                    <Ionicons name="time-outline" size={18} color={COLORS.goldLight} />
                  </TouchableOpacity>
                </View>

                <View style={styles.homePrayerDivider} />
                <View style={styles.homePrayerList}>
                  {PRAYERS.map(prayer => {
                    const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
                    const getMinutes = key => {
                      const raw = prayerTimes?.[key];
                      if (!raw) return null;
                      const date = raw instanceof Date ? raw : new Date(raw);
                      return date.getHours() * 60 + date.getMinutes();
                    };
                    const sorted = PRAYERS.map(p => ({ key: p.key, minutes: getMinutes(p.key) })).filter(p => p.minutes !== null).sort((a,b) => a.minutes-b.minutes);
                    const activeKey = sorted.filter(p => p.minutes <= nowMinutes).slice(-1)[0]?.key || sorted[sorted.length-1]?.key;
                    const active = activeKey === prayer.key;
                    const tile = homeDesign.prayerTiles?.[prayer.key] || {};
                    const textColor = active ? (homeDesign.activePrayerTextColor || '#123B2B') : (tile.textColor || homeDesign.prayerGlobalTextColor || '#FFFFFF');
                    return (
                      <TouchableOpacity
                        key={prayer.key}
                        style={[styles.homePrayerItem, {
                          backgroundColor: active ? (homeDesign.activePrayerBackground || '#D4AF37') : (tile.background || homeDesign.prayerGlobalBackground || '#0A4A2D'),
                          borderColor: tile.border || COLORS.gold,
                          borderWidth: 1, borderRadius: 10, marginHorizontal: 2, paddingVertical: 7
                        }]}
                        onPress={() => setScreen('prayer')}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.homePrayerName, { color: textColor, fontFamily: tile.fontFamily || homeDesign.prayerGlobalFontFamily || 'System' }]}>{homeDesign.prayerLabels?.[prayer.key] || t(prayer.title)}</Text>
                        <Text style={[styles.homePrayerTime, { color: textColor, fontFamily: tile.fontFamily || homeDesign.prayerGlobalFontFamily || 'System' }]}>
                          {prayerTimes ? formatTime(prayerTimes[prayer.key]) : '--:--'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* پلټون او د ټولو درسونو ZIP ډاونلوډ؛ په یوه کرښه کې دوه مربع چوکاټونه */}
              <View style={styles.homeUtilityCardsRow}>
                <TouchableOpacity
                  style={homeFolderCardStyle('search', styles.homeUtilityCard)}
                  onPress={() => setScreen('search')}
                  activeOpacity={0.82}
                >
                  <Ionicons name={homeDesign.homeIcons?.search || "search-outline"} size={getHomeFolderDesign('search').iconSize || 27} color={getHomeFolderDesign('search').folderIconColor || COLORS.gold} />
                  <Text style={homeFolderTitleStyle('search', styles.homeUtilityCardTitle)}>{homeDesign.homeLabels?.search || t("پلټون...")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[homeFolderCardStyle('download_all', styles.homeUtilityCard), bulkDownloadBusy && { opacity: 0.75 }]}
                  onPress={() => { setAllLessonsSearch(''); setAllLessonsVisibleLimit(40); setScreen('allLessons'); }}
                  activeOpacity={0.82}
                  disabled={bulkDownloadBusy}
                >
                  {bulkDownloadBusy ? <ActivityIndicator color={COLORS.gold} /> : <Ionicons name={homeDesign.homeIcons?.download_all || "download-outline"} size={getHomeFolderDesign('download_all').iconSize || 27} color={getHomeFolderDesign('download_all').folderIconColor || COLORS.gold} />}
                  <Text style={homeFolderTitleStyle('download_all', styles.homeUtilityCardTitle)} numberOfLines={2}>
                    {bulkDownloadBusy ? (bulkDownloadStatus || 'ډاونلوډ روان دی...') : (homeDesign.homeLabels?.download_all || 'د ټولو درسونو ZIP ډاونلوډ')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* اته عمومي علمي فولډرونه؛ پخوانۍ ۱۶ برخې دننه مدغم دي */}
              <View style={styles.homeCategoriesGrid}>
                {HOME_SECTION_GROUPS.map(group => {
                  const custom = homeDesign.homeGroups?.[group.key] || {};
                  const displayGroup = { ...group, ...custom };
                  return (
                    <TouchableOpacity
                      key={group.key}
                      style={homeFolderCardStyle(`group_${group.key}`, styles.homeCategoryCard)}
                      onPress={() => { setSelectedHomeGroup(displayGroup); setScreen('homeSectionGroup'); }}
                      activeOpacity={0.82}
                    >
                      <Ionicons name={displayGroup.icon || group.icon} color={getHomeFolderDesign(`group_${group.key}`).folderIconColor} size={getHomeFolderDesign(`group_${group.key}`).iconSize} />
                      <Text style={homeFolderTitleStyle(`group_${group.key}`, styles.homeCategoryTitle)}>{displayGroup.title || group.title}</Text>
                    </TouchableOpacity>
                  );
                })}
                {(homeDesign.customHomeCards || []).map(card => (
                  <TouchableOpacity key={card.id} style={homeFolderCardStyle(card.id, styles.homeCategoryCard)} onPress={() => openSection(card.section)} activeOpacity={0.82}>
                    <Ionicons name={card.icon || 'folder-outline'} color={getHomeFolderDesign(card.id).folderIconColor} size={getHomeFolderDesign(card.id).iconSize} />
                    <Text style={homeFolderTitleStyle(card.id, styles.homeCategoryTitle)}>{card.title}</Text>
                    {card.subtitle ? <Text style={[styles.smallMuted, { textAlign: 'center' }]}>{card.subtitle}</Text> : null}
                  </TouchableOpacity>
                ))}
              </View>

              {/* د علماوو او مشایخو درسونه */}
              <TouchableOpacity
                style={homeFolderCardStyle('scholars', styles.homeLessonsCard)}
                onPress={() => setScreen('scholars')}
                activeOpacity={0.88}
              >
                <View style={[styles.homeLessonsText, { flex: 1, alignItems: 'center', justifyContent: 'center' }]}>
                  <Text style={[homeFolderTitleStyle('scholars', styles.homeLessonsTitle), { fontSize: Math.max(20, getHomeFolderDesign('scholars').titleSize + 7), fontWeight: '800', textAlign: 'center' }]}>{homeDesign.scholarsTitle || t("دروس المشایخ")}</Text>
                  <Text style={[styles.homeLessonsSubtitle, { color: getHomeFolderDesign('scholars').folderTextColor, fontSize: Math.max(11, getHomeFolderDesign('scholars').titleSize - 1), fontFamily: getHomeFolderDesign('scholars').fontFamily, textAlign: 'center' }]}>
                    {homeDesign.scholarsSubtitle || t("د علماوو او مشایخو علمي درسونه")}</Text>
                </View>
              </TouchableOpacity>

              {/* د کتابتون اړوند چټکې برخې */}
              <View style={styles.homeShortcutGrid}>
                <TouchableOpacity
                  style={homeFolderCardStyle('shortcut_0', styles.homeShortcutCard)}
                  onPress={() => setScreen('favorites')}
                  activeOpacity={0.82}
                >
                  <Ionicons name={homeDesign.homeIcons?.shortcut_0 || "heart-outline"} color={getHomeFolderDesign('shortcut_0').folderIconColor} size={getHomeFolderDesign('shortcut_0').iconSize} />
                  <Text style={homeFolderTitleStyle('shortcut_0', styles.homeShortcutTitle)}>{homeDesign.homeLabels?.shortcut_0 || t("خوښ شوي فایلونه")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={homeFolderCardStyle('shortcut_1', styles.homeShortcutCard)}
                  onPress={() => setScreen('scholarQA')}
                  activeOpacity={0.82}
                >
                  <Ionicons name={homeDesign.homeIcons?.shortcut_1 || "help-circle-outline"} color={getHomeFolderDesign('shortcut_1').folderIconColor} size={getHomeFolderDesign('shortcut_1').iconSize} />
                  <Text style={homeFolderTitleStyle('shortcut_1', styles.homeShortcutTitle)}>{homeDesign.homeLabels?.shortcut_1 || t("سوالات او جوابات")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={homeFolderCardStyle('shortcut_2', styles.homeShortcutCard)}
                  onPress={() => openSection('اسلامي زده کړې او درسي نصاب')}
                  activeOpacity={0.82}
                >
                  <Ionicons name={homeDesign.homeIcons?.shortcut_2 || "library-outline"} color={getHomeFolderDesign('shortcut_2').folderIconColor} size={getHomeFolderDesign('shortcut_2').iconSize} />
                  <Text style={homeFolderTitleStyle('shortcut_2', styles.homeShortcutTitle)}>{homeDesign.homeLabels?.shortcut_2 || t("الکتب")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={homeFolderCardStyle('shortcut_3', styles.homeShortcutCard)}
                  onPress={() => { setLearningPathSection(''); setLearningPathFolder(''); setScreen('learningPath'); }}
                  activeOpacity={0.82}
                >
                  <Ionicons name={homeDesign.homeIcons?.shortcut_3 || "school-outline"} color={getHomeFolderDesign('shortcut_3').folderIconColor} size={getHomeFolderDesign('shortcut_3').iconSize} />
                  <Text style={homeFolderTitleStyle('shortcut_3', styles.homeShortcutTitle)}>{homeDesign.homeLabels?.shortcut_3 || t("د زده کړې مسیر")}</Text>
                </TouchableOpacity>
              </View>

              {/* د پخواني درس دوام او شخصي نوټونه؛ اذکار به په جلا نوي سیستم کې تنظیم شي */}
              {hasPermission('manageLibrary') && <TouchableOpacity style={[styles.homeWideCard, { marginTop: 10 }]} onPress={() => setScreen('sharedLibrary')} activeOpacity={0.82}>
                <Ionicons name="library-outline" color={COLORS.gold} size={25} />
                <View style={styles.homeWideTextBox}><Text style={styles.homeWideTitle}>ګډ علمي کتابتون</Text><Text style={styles.homeWideSubtitle}>مرکزي زېرمه او د درسونو تنظیم</Text></View>
                <Ionicons name="chevron-back" size={18} color={COLORS.gold} />
              </TouchableOpacity>}

              <View style={styles.homeWideCardsRow}>
                <TouchableOpacity
                  style={homeFolderCardStyle('wide_0', styles.homeWideCard)}
                  onPress={resumeLastLearning}
                  activeOpacity={resumeEntry?.resourceId ? 0.82 : 1}
                >
                  <Ionicons name="play-circle-outline" color={getHomeFolderDesign('wide_0').folderIconColor} size={getHomeFolderDesign('wide_0').iconSize} />
                  <View style={styles.homeWideTextBox}>
                    <Text style={homeFolderTitleStyle('wide_0', styles.homeWideTitle)}>خپل پخواني درس ته دوام ورکړئ</Text>
                    <Text style={homeFolderTitleStyle('wide_0', styles.homeWideSubtitle)} numberOfLines={2}>
                      {resumeEntry?.resourceId
                        ? `${resumeEntry.title || 'وروستی ثبت شوی درس'} · ${resumeEntry.type === 'pdf' ? `مخ ${resumeEntry.page || 1}` : formatDuration(resumeEntry.positionMillis || 0)}`
                        : 'ستاسو وروستی لوستل شوی یا اورېدلی درس به دلته ښکاره شي'}
                    </Text>
                  </View>
                  {resumeEntry?.resourceId ? <Ionicons name="chevron-back" size={18} color={COLORS.gold} /> : null}
                </TouchableOpacity>
                <TouchableOpacity
                  style={homeFolderCardStyle('wide_1', styles.homeWideCard)}
                  onPress={() => setScreen('notes')}
                  activeOpacity={0.82}
                >
                  <Ionicons name={homeDesign.homeIcons?.wide_1 || "document-text-outline"} color={getHomeFolderDesign('wide_1').folderIconColor} size={getHomeFolderDesign('wide_1').iconSize} />
                  <View style={styles.homeWideTextBox}>
                    <Text style={homeFolderTitleStyle('wide_1', styles.homeWideTitle)}>{homeDesign.homeLabels?.wide_1 || t("زما نوټونه")}</Text>
                    <Text style={homeFolderTitleStyle('wide_1', styles.homeWideSubtitle)}>{homeDesign.homeSubtitles?.wide_1 || t("شخصي یادښتونه")}</Text>
                  </View>
                </TouchableOpacity>
              </View>



            </ScrollView>

            {/* ثابت لاندې مینو؛ یوازې په کورپاڼه کې ښکاري */}
            <View style={[styles.homeBottomNav, { marginBottom: homeDesign.navOffset, backgroundColor: homeDesign.navBackground }]}>
              <TouchableOpacity style={styles.homeNavItem} activeOpacity={0.75} onPress={() => setScreen('scholars')}>
                <Ionicons name={homeDesign.bottomNavIcons?.library || "library-outline"} size={20} color={COLORS.goldLight} />
                <Text style={styles.homeNavLabel}>{homeDesign.bottomNavLabels?.library || t("کتابتون")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.homeNavItem} activeOpacity={0.75} onPress={() => setScreen('adhkarHome')}>
                <Ionicons name={homeDesign.bottomNavIcons?.adhkar || "moon-outline"} size={20} color={COLORS.goldLight} />
                <Text style={styles.homeNavLabel}>{homeDesign.bottomNavLabels?.adhkar || t("اذکار")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.homeNavItem} activeOpacity={0.75} onPress={() => setScreen('notes')}>
                <Ionicons name={homeDesign.bottomNavIcons?.notes || "document-text-outline"} size={20} color={COLORS.goldLight} />
                <Text style={styles.homeNavLabel}>{homeDesign.bottomNavLabels?.notes || t("نوټونه")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.homeNavItem} activeOpacity={0.75} onPress={() => setScreen('settings')}>
                <Ionicons name={homeDesign.bottomNavIcons?.settings || "settings-outline"} size={20} color={COLORS.goldLight} />
                <Text style={styles.homeNavLabel}>{homeDesign.bottomNavLabels?.settings || t("تنظیمات")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.homeNavItem, styles.homeNavItemActive]} activeOpacity={0.75} onPress={() => setScreen('home')}>
                <Ionicons name={homeDesign.bottomNavIcons?.home || "home"} size={22} color={COLORS.gold} />
                <Text style={styles.homeNavLabelActive}>{homeDesign.bottomNavLabels?.home || t("کور")}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ==================================================
            36 - د علماوو لست
        ================================================== */}

        {screen === 'homeSectionGroup' && selectedHomeGroup && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={selectedHomeGroup.title} subtitle="اړوندې علمي برخې" onBack={goBack} />
            {selectedHomeGroup.sections.map(section => (
              <TouchableOpacity key={section} style={styles.listCard} onPress={() => openSection(section)}>
                <Text style={styles.listCardIcon}>۞</Text>
                <Text style={[styles.listCardTitle, { color: settings.textColor }]}>{localizeAcademicName(section, settings.language)}</Text>
                <Text style={styles.lessonArrow}>‹</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {screen === 'sharedLibrary' && hasPermission('manageLibrary') && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="ګډ علمي کتابتون" subtitle="یو فایل، څو علمي برخې او درسونه" onBack={goBack} />
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>نوی عمومي فایل اضافه کړئ</Text>
              <Field textColor={settings.textColor} label="د فایل ښکاره کېدونکی نوم (اختیاري)" value={sharedResourceTitle} onChangeText={setSharedResourceTitle} placeholder="که تش وي، د فایل نوم کارېږي" />
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د فایل ډول</Text>
              {['audio','pdf','other'].map(kind => <TouchableOpacity key={kind} style={styles.optionRow} onPress={() => setSharedResourceKind(kind)}><Text style={[styles.optionText, { color: settings.textColor }]}>{kind === 'audio' ? 'آډیو' : kind === 'pdf' ? 'PDF کتاب' : 'نور فایلونه'}</Text><Text style={styles.optionCheck}>{sharedResourceKind === kind ? '✓' : '○'}</Text></TouchableOpacity>)}
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>اصلي علمي برخه</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>{SECTIONS.map(section => <TouchableOpacity key={section} onPress={() => { setSharedResourceSection(section); setSharedResourceFolder(''); setSharedResourceSubfolder(''); }} style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: sharedResourceSection === section ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(section, settings.language)}</Text></TouchableOpacity>)}</View>
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>د علمي برخې اصلي کتاب / فولډر</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>{getSectionFolders(sharedResourceSection).map(folder => <TouchableOpacity key={folder.name} onPress={() => { setSharedResourceFolder(folder.name); setSharedResourceSubfolder(''); }} style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: sharedResourceFolder === folder.name ? COLORS.gold : COLORS.border, backgroundColor: sharedResourceFolder === folder.name ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(folder.name, settings.language)}</Text></TouchableOpacity>)}</View>
              {!!sharedResourceFolder && (getSectionFolders(sharedResourceSection).find(folder => folder.name === sharedResourceFolder)?.children || []).length > 0 && <><Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>فرعي برخه وټاکئ</Text><View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>{(getSectionFolders(sharedResourceSection).find(folder => folder.name === sharedResourceFolder)?.children || []).map(child => <TouchableOpacity key={child} onPress={() => setSharedResourceSubfolder(sharedResourceSubfolder === child ? '' : child)} style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: sharedResourceSubfolder === child ? COLORS.gold : COLORS.border, backgroundColor: sharedResourceSubfolder === child ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(child, settings.language)}</Text></TouchableOpacity>)}</View></>}
              {!!sharedResourceFolder && <Field textColor={settings.textColor} label="د کتاب یا ځانګړې فرعي موضوع نوم (اختیاري)" value={sharedResourceSubfolder} onChangeText={setSharedResourceSubfolder} placeholder="لکه: صحیح البخاري، صحیح مسلم، نحو، صرف، اسماء او صفات" />}
              <Text style={styles.smallMuted}>ټاکل شوې درجه: {sharedResourceSection}{sharedResourceFolder ? ` ← ${sharedResourceFolder}` : ''}{sharedResourceSubfolder ? ` ← ${sharedResourceSubfolder}` : ''}</Text>
              <GoldButton title="＋ فایل کتابتون ته اضافه کړه" onPress={addSharedAcademicResource} />
            </View>
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د کتابتون د څارنې وسایل</Text>
              <GoldButton title="د تکراري فایلونو پېژندنه" secondary onPress={scanSharedResourceDuplicates} />
              <GoldButton title="د ګډ کتابتون عمومي استعمال راپور" secondary onPress={showSharedLibraryUsageReport} />
              <Text style={styles.smallMuted}>تکراري فایلونه یوازې پېژندل کېږي؛ حذفول یې ستا له اجازې پرته نه ترسره کېږي.</Text>
            </View>
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>ثبت شوې سرچینې ({sharedResources.length})</Text>
            {sharedResources.map(resource => <View key={resource.id} style={styles.formCard}>
              <Text style={[styles.listCardTitle, { color: settings.textColor }]}>{resource.title}</Text><Text style={styles.smallMuted}>{resource.section}{resource.folder ? ` · ${resource.folder}` : ''}{resource.subfolder ? ` · ${resource.subfolder}` : ''} · {resource.kind === 'audio' ? 'آډیو' : resource.kind === 'pdf' ? 'PDF' : 'فایل'} · {formatFileSize(resource.size)}{resource.durationSeconds ? ` · ${formatDuration(resource.durationSeconds * 1000)}` : ''}</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>
                <GoldButton title="✎ نوم بدلول" secondary onPress={() => { setEditingSharedResourceId(resource.id); setEditingSharedResourceTitle(resource.title); }} />
                <GoldButton title="پرانیستل" secondary onPress={() => resource.kind === 'audio' ? startAudio({ id: resource.id, title: resource.title, audio: resource.uri, section: resource.section }, 0) : resource.kind === 'pdf' ? openPdf({ id: resource.id, title: resource.title, pdf: resource.uri }, 1) : shareFile(resource.uri, '*/*')} />
                <GoldButton title="د کارونې راپور" secondary onPress={() => showSharedResourceUsage(resource)} />
                <GoldButton title="فایل بدلول" secondary onPress={() => replaceSharedAcademicResource(resource)} />
                <GoldButton title="حذف" secondary onPress={() => removeSharedAcademicResource(resource.id)} />
              </View>
            </View>)}
            {!sharedResources.length ? <Text style={styles.smallMuted}>تر اوسه فایل نه دی ثبت شوی.</Text> : null}
          </ScrollView>
        )}

        {screen === 'scholars' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("د علماوو کتابتون")}
              subtitle={t("د علماوو علمي آثار او درسونه")}
              onBack={goBack}
            />

            {hasPermission('manageFolders') && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د عالم فولډر جوړول</Text>
              <Field textColor={settings.textColor} label="د عالم نوم" value={newScholarName} onChangeText={setNewScholarName} placeholder="د عالم بشپړ نوم ولیکئ" />
              <GoldButton title="＋ د عالم فولډر جوړ کړئ" onPress={addScholarFolder} />
              <Text style={styles.smallMuted}>د نوي درس د ثبت پر مهال د عالم نوم هم دلته په اتومات ډول ښکاره کېږي.</Text>
            </View>}
            {[...new Set([...scholarNames, ...globalItems.map(item => item.scholar).filter(Boolean)])].map((scholar, index) => (
              <View key={scholar} style={[styles.scholarCard, { flexDirection: 'column', alignItems: 'stretch', gap: 10 }]}>
                <View style={{ width: '100%', alignItems: 'center', paddingHorizontal: 4 }}>
                  <Text style={[styles.scholarName, { fontSize: 17, lineHeight: 28, textAlign: 'center', width: '100%' }]}>{scholar}</Text>
                  <Text style={[styles.smallMuted, { textAlign: 'center', marginTop: 3 }]}>{t("کتابونه او علمي بیانونه")}</Text>
                </View>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 9, marginTop: 8 }}>
                  <View style={{ minWidth: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.card2, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: COLORS.goldLight, fontWeight: '900', fontSize: 13 }}>{String(index + 1).padStart(2, '0')}</Text>
                  </View>
                  <TouchableOpacity onPress={() => openScholar(scholar)} style={{ backgroundColor: COLORS.gold, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: '#18231B', fontWeight: '800', fontSize: 12 }}>📂 فولډر خلاص کړه</Text>
                  </TouchableOpacity>
                </View>
                {(hasPermission('reorderFolders') || hasPermission('renameFolders') || hasPermission('deleteFolders')) && <View style={{
                  flexDirection: 'row-reverse',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 5,
                  marginTop: 12,
                  paddingTop: 10,
                  borderTopWidth: 1,
                  borderTopColor: COLORS.border,
                  width: '100%'
                }}>
                  {hasPermission('reorderFolders') && <>
                    <TouchableOpacity
                      onPress={() => moveScholarFolder(scholar, -1)}
                      style={{ flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 9, borderRadius: 9, backgroundColor: COLORS.card2, borderWidth: 1, borderColor: COLORS.border }}
                    ><Text numberOfLines={1} adjustsFontSizeToFit style={{ color: COLORS.goldLight, fontWeight: '700', fontSize: 12 }}>↑ مخکې</Text></TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => moveScholarFolder(scholar, 1)}
                      style={{ flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 9, borderRadius: 9, backgroundColor: COLORS.card2, borderWidth: 1, borderColor: COLORS.border }}
                    ><Text numberOfLines={1} adjustsFontSizeToFit style={{ color: COLORS.goldLight, fontWeight: '700', fontSize: 12 }}>↓ وروسته</Text></TouchableOpacity>
                  </>}
                  {hasPermission('renameFolders') && <TouchableOpacity
                    onPress={() => { setEditingFolderKey(scholar); setEditingFolderName(scholar); }}
                    style={{ flex: 1.25, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 9, borderRadius: 9, backgroundColor: COLORS.card2, borderWidth: 1, borderColor: COLORS.border }}
                  ><Text numberOfLines={1} adjustsFontSizeToFit style={{ color: COLORS.gold, fontWeight: '700', fontSize: 12 }}>✎ نوم بدلول</Text></TouchableOpacity>}
                  {hasPermission('deleteFolders') && <TouchableOpacity
                    onPress={() => deleteScholarFolder(scholar)}
                    style={{ flex: 0.8, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 9, borderRadius: 9, backgroundColor: '#3A2925', borderWidth: 1, borderColor: COLORS.red }}
                  ><Text numberOfLines={1} adjustsFontSizeToFit style={{ color: '#E58A78', fontWeight: '700', fontSize: 12 }}>⌫ حذف</Text></TouchableOpacity>}
                </View>}
                {hasPermission('renameFolders') && editingFolderKey === scholar && <View style={{ marginTop: 8 }}>
                  <TextInput value={editingFolderName} onChangeText={setEditingFolderName} placeholder="د عالم نوی نوم" placeholderTextColor={COLORS.muted} style={styles.designColorInput} textAlign="right" />
                  <View style={{ flexDirection: 'row-reverse', gap: 8 }}><GoldButton title="نوم خوندي کړه" onPress={() => renameScholarFolder(scholar)} /><GoldButton title="لغوه" secondary onPress={() => { setEditingFolderKey(''); setEditingFolderName(''); }} /></View>
                </View>}
              </View>
            ))}
          </ScrollView>
        )}

        {/* ==================================================
            37 - د یوه عالم سکرین
        ================================================== */}

        {screen === 'scholar' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={t("د عالم کتابتون")} subtitle={selectedScholar} onBack={goBack} />
            {SECTIONS.map(section => {
              const sectionKey = `${selectedScholar}::${section}`;
              const isSectionOpen = !!openScholarSections[sectionKey];
              const count = globalItems.filter(item => getFolderNameValue(item.scholar) === getFolderNameValue(selectedScholar) && canonicalSection(item.section) === canonicalSection(section)).length;
              // د علمي برخې او د عالم د فولډر لپاره یو ګډ مرکزي ترتیب وکاروه.
              const orderedSection = canonicalSection(section);
              const folders = getOrderedSectionFolders(orderedSection).filter(folder => { const isPrivileged = ['superadmin','admin'].includes(String(cloudflareRole||'').toLowerCase()) || hasPermission('manageFolders'); return isPrivileged || !homeDesign.hideEmptyFoldersForPublic || getFolderItemCount(folder) > 0; });
              return <View key={section} style={{ marginBottom: 8 }}>
                <TouchableOpacity style={styles.listCard} onPress={() => setOpenScholarSections(old => ({ ...old, [sectionKey]: !old[sectionKey] }))}>
                  <Text style={styles.listCardIcon}>▤</Text><View style={styles.flexText}><Text style={[styles.listCardTitle, { color: settings.textColor }]}>{localizeAcademicName(section, settings.language)}</Text><Text style={styles.smallMuted}>{count} {t("درسونه")} · {folders.length} {t("اصلي فولډرونه")}</Text></View><Text style={styles.lessonArrow}>{isSectionOpen ? '⌄' : '‹'}</Text>
                </TouchableOpacity>
                {isSectionOpen ? folders.map((folder, folderIndex) => {
                  const folderKey = `${sectionKey}::${folder.name}`;
                  const isFolderOpen = !!openScholarFolders[folderKey];
                  const rootFolderName = getFolderNameValue(folder.name);
                  const subCount = globalItems.filter(item => getFolderNameValue(item.scholar) === getFolderNameValue(selectedScholar) && canonicalSection(item.section) === canonicalSection(section) && getFolderNameValue(item.folder) === rootFolderName && !getFolderNameValue(item.folderParent)).length;
                  const scholarChildNames = getOrderedSubFolders(section, rootFolderName).map(getFolderNameValue);
                  const childCount = globalItems.filter(item => getFolderNameValue(item.scholar) === getFolderNameValue(selectedScholar) && canonicalSection(item.section) === canonicalSection(section) && (getFolderNameValue(item.folderParent) === rootFolderName || (!getFolderNameValue(item.folderParent) && scholarChildNames.includes(getFolderNameValue(item.folder))))).length;
                  return <View key={folderKey}>
                    <View style={{ marginRight: 14, marginTop: 7, paddingVertical: 7, paddingHorizontal: 12, minHeight: 54, borderRadius: 12, borderWidth: 1.2, borderColor: homeDesign.folderBorderColor || COLORS.border, backgroundColor: homeDesign.subFolderBackground || '#203F30' }}>
                      <TouchableOpacity onPress={() => setOpenScholarFolders(old => ({ ...old, [folderKey]: !old[folderKey] }))} style={{ width: '100%', alignItems: 'center', justifyContent: 'center', paddingBottom: 5 }}>
                        <Text numberOfLines={1} style={{ color: homeDesign.subFolderTextColor || COLORS.goldLight, width: '100%', textAlign: 'center', fontSize: 16, fontWeight: '800' }}>{localizeAcademicName(folder.name, settings.language)}</Text>
                      </TouchableOpacity>
                      <View style={{ borderTopWidth: 1, borderTopColor: COLORS.border + '88', paddingTop: 4, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                        <TouchableOpacity onPress={() => setOpenScholarFolders(old => ({ ...old, [folderKey]: !old[folderKey] }))} style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 7 }}>
                          <Ionicons name="folder-open-outline" size={19} color={COLORS.gold} />
                          <View style={{ minWidth: 27, height: 23, paddingHorizontal: 4, borderRadius: 7, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(folderIndex + 1).padStart(2, '0')}</Text></View>
                          <View style={{ backgroundColor: '#31533F', borderRadius: 16, borderWidth: 1, borderColor: '#6E8C6F', paddingHorizontal: 9, paddingVertical: 3 }}><Text style={{ color: '#FFF0B4', fontSize: 12, fontWeight: '800' }}>{subCount + childCount}</Text></View>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => setOpenScholarFolders(old => ({ ...old, [folderKey]: !old[folderKey] }))}><Text style={{ color: COLORS.gold, fontSize: 19 }}>{isFolderOpen ? '⌄' : '‹'}</Text></TouchableOpacity>
                      </View>
                    </View>
                    {isFolderOpen ? <>
                      {cloudflareRole === 'superadmin' && hasPermission('reorderFolders') ? <View style={{ marginRight: 30, marginTop: 5, marginBottom: 3, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'flex-start', gap: 14 }}>
                        <TouchableOpacity onPress={() => moveAdminFolder(orderedSection, folderIndex, -1)}><Text style={{ color: COLORS.gold, fontWeight: '800' }}>↑ اصلي فولډر مخکې</Text></TouchableOpacity>
                        <TouchableOpacity onPress={() => moveAdminFolder(orderedSection, folderIndex, 1)}><Text style={{ color: COLORS.gold, fontWeight: '800' }}>↓ اصلي فولډر وروسته</Text></TouchableOpacity>
                      </View> : null}
                      <TouchableOpacity onPress={() => { setSelectedSection(section); setSelectedFolder(folder.name); setSelectedFolderParent(''); setSelectedScholarSubFolder(''); setSelectedHomeGroup({ key: `scholar-${section}`, title: folder.name, sections: [section] }); setScreen('scholarSection'); }} style={{ marginRight: 30, marginTop: 5, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#1B3629', borderWidth: 1, borderColor: COLORS.border, flexDirection: 'row-reverse', alignItems: 'center' }}><Text style={{ color: COLORS.white, flex: 1, textAlign: 'right', fontSize: 15, fontWeight: '700' }}>{t("د همدې فولډر درسونه")}</Text><Text style={styles.smallMuted}>{subCount}</Text></TouchableOpacity>
                      {getOrderedSubFolders(orderedSection, folder.name).map((child, childIndex) => {
                        const childRows = globalItems.filter(item => getFolderNameValue(item.scholar) === getFolderNameValue(selectedScholar) && canonicalSection(item.section) === canonicalSection(section) && getFolderNameValue(item.folder) === getFolderNameValue(child) && (!getFolderNameValue(item.folderParent) || getFolderNameValue(item.folderParent) === rootFolderName));
                        return <View key={`${folderKey}::${child}`} style={{ marginRight: 43, marginTop: 5 }}>
                          <TouchableOpacity onPress={() => { setSelectedSection(section); setSelectedFolder(child); setSelectedFolderParent(folder.name); setSelectedScholarSubFolder(child); setSelectedHomeGroup({ key: `scholar-${section}-${child}`, title: child, sections: [section] }); setScreen('scholarSection'); }} style={{ paddingVertical: 11, paddingHorizontal: 12, minHeight: 48, borderRadius: 10, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#192F24', flexDirection: 'row-reverse', alignItems: 'center' }}><Ionicons name="folder-outline" size={20} color={COLORS.goldLight} /><View style={{ minWidth: 27, height: 23, paddingHorizontal: 4, borderRadius: 7, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(childIndex + 1).padStart(2, '0')}</Text></View><Text style={{ color: '#F5EEDB', flex: 1, textAlign: 'right', marginRight: 8, fontSize: 16, fontWeight: '700' }}>↳ {localizeAcademicName(child, settings.language)}</Text><View style={{ backgroundColor: '#304B38', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 14 }}><Text style={{ color: '#FFF0B4', fontSize: 12, fontWeight: '800' }}>{childRows.length}</Text></View></TouchableOpacity>
                          {cloudflareRole === 'superadmin' && hasPermission('reorderFolders') ? <View style={{ flexDirection: 'row-reverse', justifyContent: 'flex-start', gap: 14, paddingVertical: 5, paddingHorizontal: 8 }}>
                            <TouchableOpacity onPress={() => moveAdminFolder(`${orderedSection}::${folder.name}`, childIndex, -1)}><Text style={{ color: COLORS.gold, fontWeight: '800' }}>↑ مخکې</Text></TouchableOpacity>
                            <TouchableOpacity onPress={() => moveAdminFolder(`${orderedSection}::${folder.name}`, childIndex, 1)}><Text style={{ color: COLORS.gold, fontWeight: '800' }}>↓ وروسته</Text></TouchableOpacity>
                          </View> : null}
                        </View>;
                      })}
                    </> : null}
                  </View>;
                }) : null}
              </View>;
            })}
          </ScrollView>
        )}

        {screen === 'scholarSection' && selectedHomeGroup && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={localizeAcademicName(selectedHomeGroup.title, settings.language)} subtitle={selectedScholar} onBack={goBack} />
            {selectedHomeGroup.sections.map(section => {
              const selectedFolderName = getFolderNameValue(selectedFolder);
              const selectedParentName = getFolderNameValue(selectedFolderParent);
              const selectedChildParents = selectedFolderName && selectedParentName
                ? getSectionFolders(section).filter(row => (row.children || []).some(child => getFolderNameValue(child) === selectedFolderName)).map(row => getFolderNameValue(row.name))
                : [];
              const rows = globalItems.map((item, originalIndex) => ({ item, originalIndex }))
                .filter(({ item }) => {
                  if (getFolderNameValue(item.scholar) !== getFolderNameValue(selectedScholar) || canonicalSection(item.section) !== canonicalSection(section)) return false;
                  if (selectedFolderName && getFolderNameValue(item.folder) !== selectedFolderName) return false;
                  if (!selectedParentName) return true;
                  const itemParentName = getFolderNameValue(item.folderParent);
                  return itemParentName === selectedParentName || (!itemParentName && selectedChildParents.length === 1 && selectedChildParents[0] === selectedParentName);
                })
                .sort((a, b) => {
                  const ao = Number.isFinite(Number(a.item.sortOrder)) ? Number(a.item.sortOrder) : Number.MAX_SAFE_INTEGER;
                  const bo = Number.isFinite(Number(b.item.sortOrder)) ? Number(b.item.sortOrder) : Number.MAX_SAFE_INTEGER;
                  return ao - bo || a.originalIndex - b.originalIndex;
                }).map(row => row.item);
              const numbering = getScholarLessonNumbering(section, selectedFolder, selectedFolderParent, selectedScholar);
              return <View key={section} style={{ marginBottom: 12 }}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{localizeAcademicName(section, settings.language)}</Text>
                {rows.map(item => {
                  const sectionNo = numbering.sectionNumbers.get(String(item.id)) || 0;
                  const folderNo = numbering.folderNumbers.get(String(item.id)) || 0;
                  const scholarNo = numbering.scholarNumbers.get(String(item.id)) || 0;
                  return <View key={item.id} style={[styles.lessonCard, { flexDirection: 'column', alignItems: 'stretch', width: '100%', paddingVertical: 11, paddingHorizontal: 12, borderColor: COLORS.gold + '88' }]}>
                    <TouchableOpacity style={{ width: '100%', alignItems: 'center', paddingBottom: 7 }} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}>
                      <Text style={[styles.lessonTitle, { textAlign: 'center', width: '100%', fontSize: 17 }]}>{item.title}</Text>
                      <Text style={[styles.smallMuted, { textAlign: 'center', marginTop: 4 }]}>{selectedScholar} · {localizeAcademicName(item.folder || 'عمومي', settings.language)}{item.description ? ` · ${item.description}` : ''}</Text>
                    </TouchableOpacity>
                    <View style={{ width: '100%', borderTopWidth: 1, borderTopColor: COLORS.border + '88', paddingTop: 5, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={[styles.smallMuted, { flex: 1, minWidth: 0, fontSize: 9 }]} numberOfLines={1}>{t("برخه:")} {sectionNo}/{numbering.sectionTotal} · {t("کتاب:")} {folderNo}/{numbering.folderTotal} · {t("عالم:")} {scholarNo}/{numbering.scholarTotal}</Text>
                      <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 5 }}>
                        {!!(item.audio || item.audioUrl || item.audioMediaId || item.audioTracks?.length) && <><TouchableOpacity onPress={() => { const track = item.audioTracks?.find(row => row?.uri || row?.downloadUrl || row?.mediaId); const uri = track?.uri || track?.downloadUrl || (track?.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(track.mediaId)}` : '') || item.audio || item.audioUrl || (item.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.audioMediaId)}` : ''); if (uri) startAudio({ ...item, audio: uri }, 0); }} accessibilityLabel="آډیو واورئ" style={{ padding: 4 }}><Ionicons name="play-circle-outline" size={20} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => downloadLessonAudioOffline(item)} accessibilityLabel="آډیو ډاونلوډ کړئ" style={{ padding: 4 }}><Ionicons name="download-outline" size={19} color={COLORS.gold} /></TouchableOpacity></>}
                        {!!(item.pdf || item.pdfUrl) && <><TouchableOpacity onPress={() => openItem(item)} accessibilityLabel="PDF پرانیزئ" style={{ padding: 4 }}><Ionicons name="document-text-outline" size={19} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => downloadLessonPdfOffline(item)} accessibilityLabel="PDF ډاونلوډ کړئ" style={{ padding: 4 }}><Ionicons name="download-outline" size={18} color={COLORS.goldLight} /></TouchableOpacity></>}
                        {!item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId && <TouchableOpacity onPress={() => shareLessonLink(item)} accessibilityLabel="درس شریک کړئ" style={{ padding: 4 }}><Ionicons name="share-social-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                        <TouchableOpacity onPress={() => openItem(item)} accessibilityLabel="درس پرانیزئ" style={{ padding: 4 }}><Ionicons name="folder-open-outline" size={18} color={COLORS.gold} /></TouchableOpacity>
                        {hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} accessibilityLabel="درس اصلاح کړئ" style={{ padding: 4 }}><Ionicons name="create-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                        {hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} accessibilityLabel="درس حذف کړئ" style={{ padding: 4 }}><Ionicons name="trash-outline" size={18} color={COLORS.red} /></TouchableOpacity>}
                      </View>
                    </View>
                  </View>;
                })}
                {rows.length === 0 ? <Text style={styles.smallMuted}>په دې علمي برخه کې د دې عالم مواد نشته.</Text> : null}
              </View>;
            })}
            {hasPermission('createContent') && <GoldButton title="＋ د همدې عالم نوی درس اضافه کړئ" onPress={() => { clearForm(); setEditingGlobalItemId(''); setFormScholar(selectedScholar); setSelectedSection(selectedHomeGroup.sections[0]); setSelectedFolder(getSectionFolders(selectedHomeGroup.sections[0])[0]?.name || ''); setFormFolderParentChoice(''); setQuranMode(false); setScreen('lessonEditor'); }} />}
          </ScrollView>
        )}

        {/* ==================================================
            38 - د عالم د کتابونو برخه
        ================================================== */}

        {screen === 'oldCategory' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={localizeAcademicName(selectedSection, settings.language)}
              subtitle={selectedScholar}
              onBack={goBack}
            />

            {hasPermission('createContent') && <>
              <Field textColor={settings.textColor}
                label={t("د نوي کتاب نوم")}
                value={formTitle}
                onChangeText={setFormTitle}
                placeholder={t("د کتاب نوم ولیکئ")}
              />
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د کتاب فایلونه (اختیاري)</Text>
                <GoldButton title="♫ د کتاب آډیو وټاکئ" secondary onPress={pickAudio} />
                {formAudio ? <Text style={styles.fileSelected}>د کتاب آډیو انتخاب شوه ✓</Text> : null}
                <GoldButton title="▤ د کتاب PDF وټاکئ" secondary onPress={pickPDF} />
                {formPDF ? <Text style={styles.fileSelected}>د کتاب PDF انتخاب شو ✓</Text> : null}
                <Text style={styles.smallMuted}>که کتاب آډیو یا PDF ونه لري، دا برخې تشې پرېږدئ.</Text>
              </View>
              <GoldButton title="＋ نوی کتاب اضافه کړئ" onPress={addOldBook} />
            </>}

            {getOldBooks().map(book => (
              <View
                key={book.id}
                style={styles.listCard}
              >
                <TouchableOpacity
                  style={styles.flexText}
                  onPress={() => openOldBook(book)}
                >
                  <Text style={[styles.listCardTitle, { color: settings.textColor }]}>
                    {book.title}
                  </Text>

                  <Text style={styles.smallMuted}>
                    {(book.chapters || []).length} {t("څپرکي")} {book.audio ? '· آډیو' : ''} {book.pdf ? '· PDF' : ''}</Text>
                </TouchableOpacity>

                {hasPermission('deleteContent') && <TouchableOpacity
                  onPress={() => deleteOldBook(book.id)}
                >
                  <Text style={styles.deleteIcon}>{t("حذف")}</Text>
                </TouchableOpacity>}
              </View>
            ))}

            {getOldBooks().length === 0 && (
              <Text style={styles.emptyText}>
                {t("تر اوسه کتاب نه دی اضافه شوی.")}</Text>
            )}
          </ScrollView>
        )}

        {/* ==================================================
            39 - د یوه کتاب دننه
        ================================================== */}

        {screen === 'oldBook' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={selectedItem?.title || 'کتاب'}
              subtitle={t("څپرکي او درسونه")}
              onBack={goBack}
            />

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د کتاب ګډ فایلونه</Text>
              <Text style={styles.smallMuted}>یو اوږد آډیو او یو بشپړ PDF یو ځل دلته ثبت کړه. د هر څپرکي او درس لپاره به یوازې د آډیو د پیل وخت او د PDF مخ لیکې؛ هماغه فایلونه به بیا نه اپلوډ کېږي.</Text>
              {selectedItem?.audio ? <GoldButton title="▶ د کتاب بشپړه آډیو واوره" secondary onPress={() => openBookAudio(selectedItem, selectedItem)} /> : <Text style={styles.smallMuted}>د کتاب آډیو نه ده ثبت شوې.</Text>}
              {selectedItem?.pdf ? <GoldButton title="▤ بشپړ PDF کتاب ولوله" secondary onPress={() => openBookPDF(selectedItem, selectedItem)} /> : <Text style={styles.smallMuted}>د کتاب PDF نه دی ثبت شوی.</Text>}
            </View>

            {hasPermission('createContent') && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>
                {t("نوی څپرکی")}</Text>

              <Field textColor={settings.textColor}
                label={t("د څپرکي نوم")}
                value={chapterName}
                onChangeText={setChapterName}
                placeholder={t("د څپرکي نوم ولیکئ")}
              />

              <Text style={styles.smallMuted}>د څپرکي آډیو او PDF (اختیاري)</Text>
              <GoldButton title="♫ د څپرکي آډیو وټاکئ" secondary onPress={pickAudio} />
              {formAudioTracks.length ? <Text style={styles.fileSelected}>{formAudioTracks.length} غږیز کلیپونه ټاکل شوي ✓</Text> : (formAudio ? <Text style={styles.fileSelected}>د څپرکي آډیو انتخاب شوه ✓</Text> : null)}
              <GoldButton title="▤ د څپرکي PDF وټاکئ" secondary onPress={pickPDF} />
              {formPDF ? <Text style={styles.fileSelected}>د څپرکي PDF انتخاب شو ✓</Text> : null}
              <Text style={styles.smallMuted}>که د کتاب ګډه آډیو/PDF کاروې، دلته د دې څپرکي د پیل وخت او مخ ولیکه؛ جلا فایل ته اړتیا نشته.</Text>
              <Field textColor={settings.textColor} label="د ګډې آډیو د څپرکي پیل (دقیقې:ثانیې)" value={chapterAudioStart} onChangeText={setChapterAudioStart} placeholder="16:20" />
              <Field textColor={settings.textColor} label="د ګډ PDF د څپرکي مخ" value={chapterPdfPage} onChangeText={setChapterPdfPage} placeholder="25" keyboardType="number-pad" />
              <GoldButton
                title="＋ څپرکی اضافه کړئ"
                onPress={addOldChapter}
              />
            </View>}

            {(selectedItem?.chapters || []).map((chapter, index) => (
              <View
                key={chapter.id}
                style={styles.chapterCard}
              >
                <View style={styles.chapterHeader}>
                  <Text style={styles.chapterTitle}>
                    {index + 1}. {chapter.title}
                  </Text>

                  {hasPermission('deleteContent') && <TouchableOpacity
                    onPress={() => deleteOldChapter(chapter.id)}
                  >
                    <Text style={styles.deleteIcon}>{t("حذف")}</Text>
                  </TouchableOpacity>}
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                  {(chapter.audio || selectedItem?.audio) ? <GoldButton title="▶ د څپرکي آډیو" secondary onPress={() => openBookAudio(chapter, selectedItem)} /> : null}
                  {(chapter.pdf || selectedItem?.pdf) ? <GoldButton title="▤ د څپرکي PDF" secondary onPress={() => openBookPDF(chapter, selectedItem)} /> : null}
                </View>

                {(chapter.lessons || []).map((lesson, lessonIndex) => (
                  <View
                    key={lesson.id}
                    style={styles.lessonRow}
                  >
                    <Text style={styles.lessonTitle}>
                      {lessonIndex + 1}. {lesson.title}
                    </Text>
                    <Text style={styles.smallMuted}>
                      د باب شمېره: {lessonIndex + 1} · د کتاب شمېره: {(selectedItem?.chapters || []).slice(0, index).reduce((total, priorChapter) => total + (priorChapter.lessons || []).length, 0) + lessonIndex + 1}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 7 }}>
                      {Array.isArray(lesson.audioTracks) && lesson.audioTracks.length ? lesson.audioTracks.map((track, trackIndex) => <GoldButton key={track.id || trackIndex} title={`▶ ${track.name || `کلیپ ${trackIndex + 1}`}`} secondary onPress={() => startAudio({ id: `book-audio-${lesson.id}::${track.id || trackIndex}`, title: `${lesson.title} – ${track.name || `کلیپ ${trackIndex + 1}`}`, audio: track.uri, scholar: lesson.scholar || selectedScholar, section: lesson.section || selectedSection }, Math.max(0, Number(lesson.audioStartSeconds || 0)) * 1000)} />) : (lesson.audio || selectedItem?.audio) ? <GoldButton title="▶ آډیو واوره" secondary onPress={() => openBookAudio(lesson, chapter)} /> : null}
                      {(lesson.pdf || selectedItem?.pdf) ? <GoldButton title="▤ PDF ولوله" secondary onPress={() => openBookPDF(lesson, chapter)} /> : null}
                    </View>
                  </View>
                ))}

                {hasPermission('createContent') && <>
                  <Field textColor={settings.textColor}
                    label={t("د نوي درس نوم")}
                    value={editorType === chapter.id ? lessonName : ''}
                    onChangeText={value => { setEditorType(chapter.id); setLessonName(value); }}
                    placeholder={t("د درس نوم ولیکئ")}
                  />
                  <Field textColor={settings.textColor} label="په همدې څپرکي کې د درس شمېره" value={editorType === chapter.id ? formSequenceNumber : ''} onChangeText={value => { setEditorType(chapter.id); setFormSequenceNumber(value); }} placeholder={`خالي پرېږدئ = وروستی نمبر (${(chapter.lessons || []).length + 1})`} keyboardType="number-pad" />
                  <Text style={styles.smallMuted}>د لنډو شرعي صیغو تڼۍ (درس نوم ته زیاتېږي)</Text>
                  <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                    {['صلى الله عليه وسلم','عليه السلام','رضي الله عنه','رحمه الله تعالىٰ','تقبله الله تعالىٰ'].map(suffix => <TouchableOpacity key={suffix} onPress={() => { setEditorType(chapter.id); setLessonName(old => `${old}${old && !old.endsWith(' ') ? ' ' : ''}${suffix}`); }} style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingVertical: 7, paddingHorizontal: 9 }}><Text style={{ color: settings.textColor, fontSize: 12 }}>{suffix}</Text></TouchableOpacity>)}
                  </View>
                  <Text style={styles.smallMuted}>د همدې درس آډیو او PDF (اختیاري)</Text>
                  <GoldButton title="♫ د درس آډیو وټاکئ" secondary onPress={pickAudio} />
                  {formAudioTracks.length ? <Text style={styles.fileSelected}>د درس لپاره {formAudioTracks.length} غږیز کلیپونه ټاکل شوي ✓</Text> : (formAudio ? <Text style={styles.fileSelected}>د درس آډیو انتخاب شوه ✓</Text> : null)}
                  <GoldButton title="▤ د درس PDF وټاکئ" secondary onPress={pickPDF} />
                  {formPDF ? <Text style={styles.fileSelected}>د درس PDF انتخاب شو ✓</Text> : null}
                  <Text style={styles.smallMuted}>د آډیو تڼۍ په وسیله څو کلیپونه په یوه ځل ټاکلای شې؛ ټول به د همدې درس برخه شي. د کتاب ګډه آډیو او PDF هم کارولای شې. د دې درس لپاره یوازې د پیل وخت او اړوند مخ ثبت کړه؛ که ځانګړی فایل پورته کړې، هغه به د کتاب له ګډ فایل څخه مخکې وکارول شي.</Text>
                  <Field textColor={settings.textColor} label="د آډیو د درس پیل (دقیقې:ثانیې)" value={editorType === chapter.id ? lessonAudioStart : ''} onChangeText={value => { setEditorType(chapter.id); setLessonAudioStart(value); }} placeholder="16:20" />
                  <Field textColor={settings.textColor} label="په ګډ PDF کې د درس مخ" value={editorType === chapter.id ? lessonPdfPage : ''} onChangeText={value => { setEditorType(chapter.id); setLessonPdfPage(value); }} placeholder="125" keyboardType="number-pad" />
                  <GoldButton title="＋ درس اضافه کړئ" secondary onPress={() => { setSelectedFolder(chapter.id); addOldLesson(chapter.id); }} />
                </>}
              </View>
            ))}
          </ScrollView>
        )}

        {/* ==================================================
            40 - علمي برخې
        ================================================== */}

        {screen === 'section' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={localizeAcademicName(selectedSection, settings.language)}
              subtitle={t("د زده کړې برخې")}
              onBack={goBack}
            />
            <GoldButton title={bulkDownloadBusy ? (bulkDownloadStatus || 'ډاونلوډ روان دی...') : '⬇ د دې علمي برخې ټول درسونه ډاونلوډ'} secondary onPress={() => downloadItemsAsZip(getAllDownloadableItems().filter(item => !item.isGeneralMaterial && canonicalSection(item.section) === canonicalSection(selectedSection)), selectedSection)} />

            {hasPermission('manageFolders') && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د فولډرونو مدیریت</Text>
              <Field textColor={settings.textColor} label="نوی فولډر جوړ کړئ" value={newSectionFolderName} onChangeText={setNewSectionFolderName} placeholder="د فولډر نوم ولیکئ" />
              <GoldButton title="＋ فولډر اضافه کړئ" onPress={addSectionFolder} />
              <Text style={styles.smallMuted}>د فولډرونو نوم، ترتیب او جوړښت یوازې د اړوندې اجازې لرونکي مدیران بدلولای شي.</Text>
            </View>}

            {getOrderedSectionFolders(selectedSection).filter(folder => {
              const isPrivileged = ['superadmin', 'admin'].includes(String(cloudflareRole || '').toLowerCase()) || hasPermission('manageFolders');
              if (isPrivileged || !homeDesign.hideEmptyFoldersForPublic) return true;
              return getFolderItemCount(folder) > 0;
            }).map((folder, index) => {
              const count = getFolderItemCount(folder);
              const hasChildren = Array.isArray(folder.children) && folder.children.length > 0;
              return (
                <React.Fragment key={folder.name}>
                <View style={[styles.listCard, (() => { const d = getAcademicFolderDesign(selectedSection, folder.name); return { backgroundColor:d.folderBackground, borderColor:d.folderBorderColor, borderWidth:d.folderBorderWidth, borderRadius:d.folderRadius, minHeight:d.folderHeight }; })(), { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 6, paddingHorizontal: 10, minHeight: 54 }]}>
                  <TouchableOpacity style={{ width: '100%', alignItems: 'center', justifyContent: 'center', paddingBottom: 3, minHeight: 30 }} onPress={() => {
                    setBulkMoveLessonIds([]);
                    if (selectedSection === 'حدیث او علوم الحدیث' && folder.name === 'کتب الحدیث') { setSittaCollection('all'); setScreen('sittaBooks'); }
                    else if (hasChildren) { setSelectedFolderParent(folder.name); setSubfolderVisibleLimit(24); setScreen('sectionSubFolders'); }
                    else openFolder(folder.name);
                  }}>
                    <Text style={[styles.listCardTitle, { color: getAcademicFolderDesign(selectedSection, folder.name).folderTextColor, fontFamily:getAcademicFolderDesign(selectedSection, folder.name).fontFamily, fontSize:getAcademicFolderDesign(selectedSection, folder.name).titleSize, textAlign: 'center', width: '100%', fontWeight: '800' }]} numberOfLines={2}>{localizeAcademicName(folder.name, settings.language)}</Text>
                    <Text style={styles.smallMuted}>{hasChildren ? `${folder.children.length} فرعي فولډرونه · ${count} مواد` : `${count} مواد`}</Text>
                  </TouchableOpacity>
                  <View style={{ width: '100%', flexDirection: 'row-reverse', flexWrap: 'nowrap', alignItems: 'center', justifyContent: 'center', gap: 11, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 5, minHeight: 32 }}>
                    <TouchableOpacity onPress={() => {
                      if (selectedSection === 'حدیث او علوم الحدیث' && folder.name === 'کتب الحدیث') { setSittaCollection('all'); setScreen('sittaBooks'); }
                      else if (hasChildren) { setSelectedFolderParent(folder.name); setSubfolderVisibleLimit(24); setScreen('sectionSubFolders'); }
                      else openFolder(folder.name);
                    }} style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="folder-open-outline" size={19} color={COLORS.gold} />
                      <TouchableOpacity disabled={!hasPermission('reorderFolders')} onPress={() => openFolderSequenceEditor(selectedSection, folder.name, '', getFolderSequenceNumber(selectedSection, folder.name, ''))} style={{ minWidth: 27, height: 23, paddingHorizontal: 4, borderRadius: 7, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(getFolderSequenceNumber(selectedSection, folder.name, '')).padStart(2, '0')}</Text>
                      </TouchableOpacity>
                      <Text style={styles.lessonArrow}>‹</Text>
                    </TouchableOpacity>
                    {hasPermission('manageFolders') || hasPermission('renameFolders') || hasPermission('deleteFolders') || hasPermission('reorderFolders') || hasPermission('manageLibrary') ? <View style={{ flexDirection: 'row-reverse', flexWrap: 'nowrap', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                      {hasPermission('manageLibrary') && <TouchableOpacity onPress={() => { setSelectedFolder(folder.name); setSelectedFolderParent(''); setGeneralMaterialsScope('main'); setScreen('generalMaterials'); }}><Ionicons name="library-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                      {hasPermission('reorderFolders') && <><TouchableOpacity onPress={() => moveAdminFolder(selectedSection, index, -1)}><Ionicons name="arrow-up-outline" size={17} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => moveAdminFolder(selectedSection, index, 1)}><Ionicons name="arrow-down-outline" size={17} color={COLORS.gold} /></TouchableOpacity></>}
                      {hasPermission('manageFolders') && <><TouchableOpacity onPress={() => { setSelectedFolderParent(folder.name); setSubfolderVisibleLimit(24); setScreen('sectionSubFolders'); }}><Ionicons name="folder-open-outline" size={18} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => copyManagedFolder('root', folder.name)}><Ionicons name="copy-outline" size={18} color={COLORS.gold} /></TouchableOpacity></>}
                      {hasPermission('renameFolders') && <TouchableOpacity onPress={() => { setEditingFolderKey(`root:${folder.name}`); setEditingFolderName(folder.name); }}><Ionicons name="create-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                      {hasPermission('deleteFolders') && <TouchableOpacity onPress={() => deleteManagedFolder('root', folder.name)}><Ionicons name="trash-outline" size={18} color={COLORS.red} /></TouchableOpacity>}
                    </View> : null}
                  </View>
                </View>
                {hasPermission('renameFolders') && editingFolderKey === `root:${folder.name}` && (
                  <View style={styles.formCard}>
                    <Field textColor={settings.textColor} label="نوی نوم" value={editingFolderName} onChangeText={setEditingFolderName} placeholder="نوی نوم" />
                    <GoldButton title="نوم خوندي کړئ" onPress={() => renameManagedFolder('root', folder.name)} />
                    <GoldButton title="لغوه" secondary onPress={() => setEditingFolderKey('')} />
                  </View>
                )}
                </React.Fragment>
              );
            })}
          </ScrollView>
        )}

        {/* د څو پوړیزو علمي فولډرونو دویمه کچه */}
        {screen === 'sectionSubFolders' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={localizeAcademicName(selectedFolderParent, settings.language)} subtitle={localizeAcademicName(selectedSection, settings.language)} onBack={goBack} />
            <GoldButton title={bulkDownloadBusy ? (bulkDownloadStatus || 'ډاونلوډ روان دی...') : '⬇ د دې اصلي فولډر او ټولو فرعي فولډرونو درسونه ډاونلوډ'} secondary onPress={() => { const childNames = getOrderedSubFolders(selectedSection, selectedFolderParent); const rows = globalItems.filter(item => !item.isGeneralMaterial && canonicalSection(item.section) === canonicalSection(selectedSection) && ((getFolderNameValue(item.folder) === getFolderNameValue(selectedFolderParent) && !getFolderNameValue(item.folderParent)) || getFolderNameValue(item.folderParent) === getFolderNameValue(selectedFolderParent) || childNames.includes(getFolderNameValue(item.folder)))); downloadItemsAsZip(rows, `${selectedSection}-${selectedFolderParent}`); }} />
            <GoldButton title="▣ د دې اصلي فولډر عمومي کتابونه، PDF او آډیو" secondary onPress={() => { setSelectedFolder(selectedFolderParent); setSelectedFolderParent(''); setGeneralMaterialsScope('main'); setScreen('generalMaterials'); }} />
            {rootFolderDirectItems.length > 0 && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د اصلي فولډر مستقیم درسونه ({rootFolderDirectItems.length})</Text>
              <Text style={styles.smallMuted}>دا درسونه په اصلي فولډر کې ثبت شوي، نه په فرعي فولډرونو کې؛ پخوانۍ نسخه یې نه ښودل.</Text>
              {rootFolderDirectItems.map((item, index) => <View key={`root-direct-${item.id}`} style={[styles.lessonCard, { flexDirection: 'column', alignItems: 'stretch', width: '100%', gap: 5 }]}>
                <TouchableOpacity style={{ width: '100%', alignItems: 'center' }} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}>
                  <Text style={[styles.lessonTitle, { textAlign: 'center' }]}>{index + 1}. {item.title || 'بې نومه درس'}</Text>
                  <Text style={[styles.smallMuted, { textAlign: 'center' }]}>{item.scholar || ''} {item.resourceCategory || item.resourceType || 'درس'}</Text>
                </TouchableOpacity>
                <View style={{ width: '100%', flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'center', gap: 9, borderTopWidth: 1, borderTopColor: COLORS.border + '88', paddingTop: 5 }}>
                  {!!(item.audio || item.audioUrl || item.audioMediaId || item.audioTracks?.length) && <><TouchableOpacity onPress={() => startAudio(item, 0)} accessibilityLabel="آډیو واورئ" style={{ padding: 5 }}><Ionicons name="play-circle-outline" size={21} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => downloadLessonAudioOffline(item)} accessibilityLabel="آډیو ډاونلوډ کړئ" style={{ padding: 5 }}><Ionicons name="download-outline" size={20} color={COLORS.gold} /></TouchableOpacity></>}
                  {!item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId && <TouchableOpacity onPress={() => shareLessonLink(item)} accessibilityLabel="درس شریک کړئ" style={{ padding: 5 }}><Ionicons name="share-social-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}
                  <TouchableOpacity onPress={() => openItem(item)} accessibilityLabel="درس پرانیزئ" style={{ padding: 5 }}><Ionicons name="folder-open-outline" size={19} color={COLORS.gold} /></TouchableOpacity>
                  {hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} accessibilityLabel="درس اصلاح کړئ" style={{ padding: 5 }}><Ionicons name="create-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}
                  {hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} accessibilityLabel="درس حذف کړئ" style={{ padding: 5 }}><Ionicons name="trash-outline" size={19} color={COLORS.red} /></TouchableOpacity>}
                </View>
              </View>)}
            </View>}
            {hasPermission('createContent') && <GoldButton title="＋ په اصلي فولډر کې نوی درس ثبت کړئ" onPress={() => { clearForm(); setEditingGlobalItemId(''); setSelectedFolder(selectedFolderParent); setSelectedFolderParent(''); setFormFolderParentChoice(''); setSelectedAcademicType(''); setQuranMode(false); setScreen('lessonEditor'); }} />}
            {hasPermission('manageFolders') && selectedFolderParent !== 'اسماء او صفات' && (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("فرعي فولډرونه اداره کړئ")}</Text>
                <Field textColor={settings.textColor} label={t("نوی فرعي فولډر")} value={newSubFolderName} onChangeText={setNewSubFolderName} placeholder="نوم ولیکئ" />
                <GoldButton title={t("＋ فرعي فولډر اضافه کړئ")} onPress={addSubFolder} />
              </View>
            )}
            {hasPermission('manageFolders') && selectedFolderParent === 'اسماء او صفات' && (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د الله تعالی نوی نوم اضافه کړئ</Text>
                <Field textColor={settings.textColor} label="نوم" value={newAllahName} onChangeText={setNewAllahName} placeholder="د نوم عربي بڼه ولیکئ" />
                <GoldButton title="＋ نوم اضافه کړئ" onPress={addAllahNameFolder} />
                <Text style={styles.smallMuted}>د هر نوم ترتیب د پورته او ښکته تڼیو په وسیله بدلولای شئ.</Text>
              </View>
            )}
            {visibleSubFolders.map((child, index) => (
              <React.Fragment key={child}>
              <View style={[styles.listCard, { backgroundColor: getAcademicFolderDesign(selectedSection, child, selectedScholar).folderBackground || homeDesign.subFolderBackground || '#203F30', borderColor: getAcademicFolderDesign(selectedSection, child, selectedScholar).folderBorderColor || COLORS.gold, borderWidth: getAcademicFolderDesign(selectedSection, child, selectedScholar).folderBorderWidth || 1.5, borderRadius: getAcademicFolderDesign(selectedSection, child, selectedScholar).folderRadius || 13, paddingVertical: 8, paddingHorizontal: 11, flexDirection: 'column', alignItems: 'stretch', marginBottom: 7 }] }>
                <TouchableOpacity onPress={() => {
                  if ((canonicalSection(selectedSection) === canonicalSection('حدیث او علوم الحدیث') && selectedFolderParent === 'کتب الحدیث درسونه' && [...SIHAH_SITTA, MISHKAT_BOOK].some(row => row.name === child)) || QURAN_SURAH_CATEGORIES.includes(child) || QURAN_JUZ_CATEGORIES.includes(child)) {
                    setSelectedFolderParent(child);
                    setSubfolderVisibleLimit(30);
                    setScreen('sectionSubFolders');
                  } else {
                    openFolder(child, selectedFolderParent);
                  }
                }} accessibilityRole="button" style={{ width: '100%', minHeight: 30, justifyContent: 'center', paddingBottom: 5 }}>
                  <Text numberOfLines={1} style={[styles.listCardTitle, { color: getAcademicFolderDesign(selectedSection, child, selectedScholar).folderTextColor || homeDesign.subFolderTextColor || '#FFF4D0', fontFamily:getAcademicFolderDesign(selectedSection, child, selectedScholar).fontFamily, fontSize: getAcademicFolderDesign(selectedSection, child, selectedScholar).titleSize || Math.min(18, Math.max(15, homeDesign.subFolderTitleSize || 18)), fontWeight: '900', textAlign: 'center', width: '100%', lineHeight: 22 }]}>{selectedFolderParent === 'اسماء او صفات' ? cleanAllahFolderName(child) : localizeAcademicName(child, settings.language)}</Text>
                </TouchableOpacity>
                <View style={{ width: '100%', minHeight: 34, flexDirection: 'row-reverse', flexWrap: 'nowrap', alignItems: 'center', justifyContent: 'center', gap: 11, borderTopWidth: 1, borderTopColor: COLORS.border + '88', paddingTop: 5 }}>
                  <TouchableOpacity onPress={() => {
                    if (QURAN_SURAH_CATEGORIES.includes(child) || QURAN_JUZ_CATEGORIES.includes(child)) {
                      setSelectedFolderParent(child); setSubfolderVisibleLimit(30); setScreen('sectionSubFolders');
                    } else openFolder(child, selectedFolderParent);
                  }} accessibilityRole="button" style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 5, paddingHorizontal: 3 }}>
                    <View style={{ width: 27, height: 27, borderRadius: 8, backgroundColor: '#D6B65C', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="folder-open" size={16} color="#14251B" /></View>
                    <TouchableOpacity disabled={!hasPermission('reorderFolders')} onPress={() => openFolderSequenceEditor(selectedSection, child, selectedFolderParent, getFolderSequenceNumber(selectedSection, child, selectedFolderParent))} style={{ minWidth: 27, height: 25, paddingHorizontal: 5, borderRadius: 8, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(getFolderSequenceNumber(selectedSection, child, selectedFolderParent)).padStart(2, '0')}</Text></TouchableOpacity>
                    <View style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: 14, backgroundColor: '#31533F', borderWidth: 1, borderColor: '#6E8C6F' }}><Text style={{ color: '#FFF0B4', fontSize: 10, fontWeight: '800' }}>{getFolderItemCount({ name: child })} {t("مواد")}</Text></View>
                  </TouchableOpacity>
                  {hasPermission('reorderFolders') && <><TouchableOpacity accessibilityLabel="فولډر پورته" onPress={() => moveAdminFolder(selectedFolderParent === 'اسماء او صفات' ? 'allahNames' : `${selectedSection}::${selectedFolderParent}`, index, -1)}><Ionicons name="arrow-up-outline" size={18} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity accessibilityLabel="فولډر ښکته" onPress={() => moveAdminFolder(selectedFolderParent === 'اسماء او صفات' ? 'allahNames' : `${selectedSection}::${selectedFolderParent}`, index, 1)}><Ionicons name="arrow-down-outline" size={18} color={COLORS.gold} /></TouchableOpacity></>}
                  {hasPermission('manageFolders') && selectedFolderParent !== 'اسماء او صفات' ? <TouchableOpacity onPress={() => copyManagedFolder('child', child)}><Ionicons name="copy-outline" size={18} color={COLORS.gold} /></TouchableOpacity> : null}
                  {hasPermission('renameFolders') && <TouchableOpacity onPress={() => { setEditingFolderKey(`${selectedFolderParent === 'اسماء او صفات' ? 'allah' : 'child'}:${child}`); setEditingFolderName(selectedFolderParent === 'اسماء او صفات' ? cleanAllahFolderName(child) : child); }}><Ionicons name="create-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                  {hasPermission('deleteFolders') && <TouchableOpacity onPress={() => deleteManagedFolder(selectedFolderParent === 'اسماء او صفات' ? 'allah' : 'child', child)}><Ionicons name="trash-outline" size={18} color={COLORS.red} /></TouchableOpacity>}
                  <TouchableOpacity onPress={() => openFolder(child, selectedFolderParent)} style={{ paddingHorizontal: 3 }}><Ionicons name="chevron-back" size={19} color={COLORS.gold} /></TouchableOpacity>
                </View>
              </View>
              {hasPermission('renameFolders') && editingFolderKey === `${selectedFolderParent === 'اسماء او صفات' ? 'allah' : 'child'}:${child}` && (
                <View style={styles.formCard}>
                  <Field textColor={settings.textColor} label="نوی نوم" value={editingFolderName} onChangeText={setEditingFolderName} placeholder="نوی نوم" />
                  <GoldButton title="نوم خوندي کړئ" onPress={() => renameManagedFolder(selectedFolderParent === 'اسماء او صفات' ? 'allah' : 'child', child)} />
                  <GoldButton title="لغوه" secondary onPress={() => setEditingFolderKey('')} />
                </View>
              )}
              </React.Fragment>
            ))}
          </ScrollView>
        )}

        {/* ==================================================
            41 - د یوې برخې دننه درسونه
        ================================================== */}

        {screen === 'quranAcademicSurahs' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always">
            <PageHeader title={selectedAcademicType === 'تفسیر' ? 'د تفسیر سورتونه' : 'د ژباړې سورتونه'} subtitle="ټول ۱۱۴ سورتونه؛ هر سورت خپل آیتونه لري" onBack={goBack} />
            {getUnassignedQuranAcademicItems().length > 0 && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>هغه ثبت شوي درسونه چې د سورت شمېره/نوم نه لري</Text>
              <Text style={styles.smallMuted}>دا مواد د مجموعي شمېر برخه دي؛ د سورت له نوم یا شمېرې سره د تړاو د نشتوالي له امله دلته جلا ښکاري. د اصلاح له لارې یې سورت وټاکئ.</Text>
              {getUnassignedQuranAcademicItems().map(item => <View key={`unassigned-${item.id}`} style={[styles.lessonCard, { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }]}>
                <TouchableOpacity style={styles.flexText} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}><Text style={styles.lessonTitle}>{item.title || 'بې نومه درس'}</Text><Text style={styles.smallMuted}>{item.scholar || ''} · {item.surah || item.surahName || item.academicSurahName || 'سورت نه دی ټاکل شوی'}</Text></TouchableOpacity>
                {hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity>}
                {hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 7 }}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>}
              </View>)}
            </View>}
            {hasPermission('manageFolders') && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>اضافي فولډر جوړول</Text>
              <Field textColor={settings.textColor} label="د نوي فولډر نوم" value={newAdminFolderName} onChangeText={setNewAdminFolderName} placeholder="د بېلګې په توګه: موضوعي تفسیرونه" />
              <GoldButton title="＋ فولډر اضافه کړئ" onPress={addQuranExtraFolder} />
            </View>}
            {(folderAdmin.quranExtra?.[selectedAcademicType] || []).map(getFolderNameValue).filter(Boolean).map((name, index) => (
              <View key={name}>
                <View style={[styles.listCard, { backgroundColor: homeDesign.subFolderBackground, flexDirection: 'column', alignItems: 'stretch', paddingVertical: 8, paddingHorizontal: 10 }]}>
                  <TouchableOpacity style={{ width: '100%', minHeight: 30, alignItems: 'center', justifyContent: 'center', flexDirection: 'row-reverse', gap: 7, paddingBottom: 6 }} onPress={() => { setSelectedFolder(name); setSelectedFolderParent(''); setScreen('sectionFolder'); }}>
                    <Ionicons name="folder-open-outline" size={20} color={COLORS.gold} />
                    <Text style={[styles.listCardTitle, { color: homeDesign.subFolderTextColor || COLORS.goldLight, textAlign: 'center' }]}>{name}</Text>
                    <Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(index + 1).padStart(2, '0')}</Text>
                  </TouchableOpacity>
                  <View style={{ width: '100%', borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 5, flexDirection: 'row-reverse', justifyContent: 'center', alignItems: 'center', gap: 14 }}>
                    <TouchableOpacity onPress={() => { setSelectedFolder(name); setSelectedFolderParent(''); setScreen('sectionFolder'); }} style={{ padding: 3 }}><Ionicons name="folder-open-outline" size={19} color={COLORS.gold} /></TouchableOpacity>
                    {hasPermission('reorderFolders') && <>
                      <TouchableOpacity onPress={() => moveQuranExtraFolder(name, -1)} style={{ padding: 3 }}><Ionicons name="arrow-up-outline" size={19} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => moveQuranExtraFolder(name, 1)} style={{ padding: 3 }}><Ionicons name="arrow-down-outline" size={19} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => openFolderSequenceEditor(selectedSection, name, '', index + 1, 'quranExtra')} style={{ minWidth: 30, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 7, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center' }}><Text style={{ color: COLORS.goldLight, fontSize: 11, fontWeight: '900' }}>{index + 1}</Text></TouchableOpacity>
                    </>}
                    {hasPermission('manageFolders') && <TouchableOpacity onPress={() => copyQuranExtraFolder(name)} style={{ padding: 3 }}><Ionicons name="copy-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}
                    {hasPermission('renameFolders') && <TouchableOpacity onPress={() => { setEditingFolderKey(`quran:${name}`); setEditingFolderName(name); }} style={{ padding: 3 }}><Ionicons name="create-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}
                    {hasPermission('deleteFolders') && <TouchableOpacity onPress={() => deleteQuranExtraFolder(name)} style={{ padding: 3 }}><Ionicons name="trash-outline" size={19} color={COLORS.red} /></TouchableOpacity>}
                  </View>
                </View>
                {hasPermission('renameFolders') && editingFolderKey === `quran:${name}` && <View style={styles.formCard}><Field textColor={settings.textColor} label="نوی نوم" value={editingFolderName} onChangeText={setEditingFolderName} placeholder="نوی نوم" /><GoldButton title="نوم خوندي کړئ" onPress={() => renameQuranExtraFolder(name)} /><GoldButton title="لغوه" secondary onPress={() => setEditingFolderKey('')} /></View>}
              </View>
            ))}
            {QURAN_SURAHS.map(surah => {
              const count = quranAcademicSurahCounts.get(surah.number) || 0;
              return <TouchableOpacity key={surah.number} style={styles.listCard} onPress={() => openQuranAcademicSurah(surah)}><View style={styles.flexText}><Text style={[styles.listCardTitle, { color: settings.textColor }]}>{surah.number}. سورة {surah.name}</Text><Text style={styles.smallMuted}>{surah.ayahCount} آیتونه · {count} نوي ثبت شوي درسونه</Text></View><Text style={styles.lessonArrow}>‹</Text></TouchableOpacity>;
            })}
            {globalItems.filter(item => item.section === selectedSection && item.folder === selectedFolder && !item.academicQuran && item.resourceType !== 'quran').length > 0 && <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 14 }]}>پخواني او عمومي مواد</Text>}
            {globalItems.filter(item => canonicalSection(item.section) === canonicalSection(selectedSection) && getFolderNameValue(item.folder) === getFolderNameValue(selectedFolder) && !item.academicQuran && item.resourceType !== 'quran').map(item => <View key={item.id} style={[styles.lessonCard, { flexDirection: 'column', alignItems: 'stretch', width: '100%', gap: 5 }]}><TouchableOpacity style={{ width: '100%', alignItems: 'center' }} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}><Text style={[styles.lessonTitle, { textAlign: 'center' }]}>{item.title}</Text><Text style={[styles.smallMuted, { textAlign: 'center' }]}>{item.scholar || item.resourceCategory || item.resourceType || 'مواد'}</Text></TouchableOpacity><View style={{ width: '100%', flexDirection: 'row-reverse', justifyContent: 'center', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: COLORS.border + '88', paddingTop: 5 }}>{!!(item.audio || item.audioUrl || item.audioMediaId || item.audioTracks?.length) && <><TouchableOpacity onPress={() => startAudio(item, 0)} accessibilityLabel="آډیو واورئ" style={{ padding: 5 }}><Ionicons name="play-circle-outline" size={20} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => downloadLessonAudioOffline(item)} accessibilityLabel="آډیو ډاونلوډ کړئ" style={{ padding: 5 }}><Ionicons name="download-outline" size={19} color={COLORS.gold} /></TouchableOpacity></>}<TouchableOpacity onPress={() => shareLessonLink(item)} accessibilityLabel="درس شریک کړئ" style={{ padding: 5 }}><Ionicons name="share-social-outline" size={18} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => openItem(item)} accessibilityLabel="درس پرانیزئ" style={{ padding: 5 }}><Ionicons name="folder-open-outline" size={18} color={COLORS.gold} /></TouchableOpacity>{hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} style={{ padding: 5 }}><Ionicons name="create-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}{hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 5 }}><Ionicons name="trash-outline" size={19} color={COLORS.red} /></TouchableOpacity>}</View></View>)}
          </ScrollView>
        )}

        {screen === 'quranAcademicAyahs' && selectedAcademicSurah && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always">
            <PageHeader title={`سورة ${selectedAcademicSurah.name}`} subtitle={`${selectedAcademicType} · ${selectedAcademicSurah.ayahCount} آیتونه`} onBack={goBack} />
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د ټول سورت عمومي تفسیر / ژباړه</Text>
              <Text style={styles.smallMuted}>دلته د ټول سورت بشپړ تفسیر، ژباړه او اوږد آډیو کلیپ یو ځل اپلوډ کړئ؛ د هر آیت جلا ثبت ته اړتیا نشته.</Text>
              {hasPermission('createContent') && <GoldButton title="＋ د ټول سورت عمومي مواد اضافه کړئ" onPress={() => { setSelectedAcademicAyah(''); openAddQuranAcademicLesson(); }} />}
              {getQuranAcademicItems(selectedAcademicSurah.number, null).filter(item => !String(item.academicAyahNumber || '').trim()).map(item => (
                <View key={item.id} style={[styles.lessonCard, { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }]}>
                  <TouchableOpacity style={styles.flexText} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}>
                    <Text style={styles.lessonTitle}>{item.title}</Text><Text style={styles.smallMuted}>{item.scholar || ''} {item.audio ? '· بشپړ آډیو' : ''} {item.pdf ? '· PDF' : ''}</Text>
                  </TouchableOpacity>
                  {hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity>}
                  {hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 7 }}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>}
                </View>
              ))}
            </View>
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د آیتونو جلا فولډرونه</Text>
            {Array.from({ length: selectedAcademicSurah.ayahCount }, (_, index) => index + 1).map(ayah => {
              const count = getQuranAcademicItems(selectedAcademicSurah.number, ayah).length;
              return <TouchableOpacity key={ayah} style={styles.listCard} onPress={() => openQuranAcademicAyah(ayah)}><View style={styles.flexText}><Text style={[styles.listCardTitle, { color: settings.textColor }]}>آیت {ayah}</Text><Text style={styles.smallMuted}>{count} درسونه او مواد</Text></View><Text style={styles.lessonArrow}>‹</Text></TouchableOpacity>;
            })}
          </ScrollView>
        )}

        {screen === 'quranAcademicAyahDetails' && selectedAcademicSurah && selectedAcademicAyah && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always">
            <PageHeader title={`سورة ${selectedAcademicSurah.name} · آیت ${selectedAcademicAyah}`} subtitle={selectedAcademicType} onBack={goBack} />
            {hasPermission('editContent') && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د ټول سورت له عمومي فایلونو څخه د همدې آیت برخه ونښلوئ</Text>
              <Text style={styles.smallMuted}>د ټول سورت PDF یا آډیو یو ځل په عمومي موادو کې ثبت کړئ؛ بیا یې د همدې آیت اړوند مخ او د غږ وخت دلته وټاکئ.</Text>
              {getQuranAcademicItems(selectedAcademicSurah.number, null).filter(row => !String(row.academicAyahNumber || '').trim()).map(source => {
                const link = getQuranAyahAssignedRows(selectedAcademicSurah.number, selectedAcademicAyah).find(row => row.itemId === source.id);
                return (
                  <View key={source.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                    <TouchableOpacity onPress={() => toggleQuranAyahAssignment(source.id)} style={{ flexDirection: 'row-reverse', alignItems: 'center' }}>
                      <Ionicons name={link ? 'checkbox' : 'square-outline'} size={21} color={link ? COLORS.gold : COLORS.muted} />
                      <Text style={{ color: COLORS.white, marginRight: 8, flex: 1, textAlign: 'right' }}>{source.title} {source.pdf ? '· PDF' : ''} {source.audio ? '· آډیو' : ''}</Text>
                    </TouchableOpacity>
                    {link ? (
                      <>
                        <View style={{ flexDirection: 'row-reverse', gap: 6, marginTop: 6 }}>
                          <TextInput defaultValue={link.audioStartSeconds != null ? String(link.audioStartSeconds) : ''} onEndEditing={event => saveQuranAyahAssignmentPoint(source.id, 'audioStartSeconds', event.nativeEvent.text)} placeholder="آډیو پیل 01:25" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { flex: 1, minWidth: 0, paddingVertical: 5 }]} />
                          <TextInput defaultValue={link.pdfPage != null ? String(link.pdfPage) : ''} onEndEditing={event => saveQuranAyahAssignmentPoint(source.id, 'pdfPage', event.nativeEvent.text)} placeholder="PDF مخ" keyboardType="number-pad" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { flex: 1, minWidth: 0, paddingVertical: 5 }]} />
                        </View>
                        <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                          {!!source.audio && <GoldButton title="♫ د آیت غږ واوره" onPress={() => startAudio(source, link.audioStartSeconds != null ? link.audioStartSeconds * 1000 : (source.audioStartSeconds || 0) * 1000)} />}
                          {!!source.pdf && <GoldButton title="▤ د آیت PDF مخ" secondary onPress={() => openPdf(source, link.pdfPage || source.pdfPage || 1)} />}
                        </View>
                      </>
                    ) : null}
                  </View>
                );
              })}
              {getQuranAcademicItems(selectedAcademicSurah.number, null).filter(row => !String(row.academicAyahNumber || '').trim()).length === 0 && <Text style={styles.smallMuted}>لومړی د سورت په عمومي موادو کې بشپړ PDF یا آډیو ثبت کړئ.</Text>}
            </View>}
            {hasPermission('createContent') && <GoldButton title="＋ د همدې آیت درس / مواد اضافه کړئ" onPress={openAddQuranAcademicLesson} />}
            {getQuranAcademicItems(selectedAcademicSurah.number, selectedAcademicAyah).map(item => <View key={item.id} style={[styles.lessonCard, { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }]}><TouchableOpacity style={styles.flexText} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}><Text style={styles.lessonTitle}>{item.title}</Text><Text style={styles.smallMuted}>{item.scholar || ''} {item.pdf ? '· PDF' : ''} {item.audio ? '· آډیو' : ''}</Text></TouchableOpacity>{hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity>}{hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 7 }}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>}</View>)}
            {getQuranAcademicItems(selectedAcademicSurah.number, selectedAcademicAyah).length === 0 && <Text style={styles.emptyText}>د دې آیت لپاره لا درس نه دی ثبت شوی.</Text>}
          </ScrollView>
        )}

        {screen === 'arabicBookEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always">
            <PageHeader title={editingGlobalItemId ? 'عربي کتاب اصلاح کړئ' : 'نوی عربي کتاب جوړول'} subtitle={`${localizeAcademicName(selectedSection, settings.language)} · ${localizeAcademicName(selectedFolder, settings.language)}`} onBack={goBack} />
            <Field textColor={settings.textColor} label="د کتاب نوم" value={formTitle} onChangeText={setFormTitle} placeholder="د کتاب نوم ولیکئ" />
            <Field textColor={settings.textColor} label="د کتاب لنډه پېژندنه" value={formDescription} onChangeText={setFormDescription} multiline placeholder="د کتاب په اړه معلومات" />
            <Field textColor={settings.textColor} label="لیکوال" value={formScholar} onChangeText={setFormScholar} placeholder="د لیکوال نوم" />
            <Field textColor={settings.textColor} label="سرچینه او حواله" value={formSource} onChangeText={setFormSource} placeholder="ناشر، چاپ، حواله" />
            <Field textColor={settings.textColor} label="د نشر اجازه" value={formPermission} onChangeText={setFormPermission} placeholder="د اجازې معلومات" />
            <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>د کتاب فایلونه (اختیاري)</Text><GoldButton title="▤ د کتاب PDF وټاکئ" secondary onPress={pickPDF} />{formPDF ? <Text style={styles.fileSelected}>PDF انتخاب شو ✓</Text> : null}<GoldButton title="♫ د کتاب آډیو وټاکئ" secondary onPress={pickAudio} />{formAudio ? <Text style={styles.fileSelected}>آډیو انتخاب شو ✓</Text> : null}</View>
            <GoldButton title={editingGlobalItemId ? 'د کتاب اصلاحات خوندي کړئ' : 'کتاب خوندي کړئ'} onPress={addGlobalItem} />
          </ScrollView>
        )}

        {screen === 'arabicBookDetails' && selectedAcademicBook && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always">
            <PageHeader title={selectedAcademicBook.title} subtitle={selectedAcademicBook.scholar || selectedFolder} onBack={goBack} />
            {hasPermission('editContent') && <GoldButton title="✎ د کتاب معلومات اصلاح کړئ" secondary onPress={() => openEditGlobalItem(selectedAcademicBook)} />}
            {hasPermission('createContent') && <GoldButton title="▣ د دې کتاب او ټولو درسونو کاپي جوړول" secondary onPress={() => copyAcademicBook(selectedAcademicBook)} />}
            {!!selectedAcademicBook.description && <Text style={styles.smallMuted}>{selectedAcademicBook.description}</Text>}
            {!!selectedAcademicBook.pdf && <GoldButton title="▤ د کتاب PDF ولولئ" secondary onPress={() => openPdf(selectedAcademicBook, 1)} />}
            {hasPermission('createContent') && <GoldButton title="＋ د دې کتاب نوی درس اضافه کړئ" onPress={openAddArabicBookLesson} />}
            {globalItems.filter(item => item.bookId === selectedAcademicBook.id).map(item => <View key={item.id} style={[styles.lessonCard, { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }]}><TouchableOpacity style={styles.flexText} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}><Text style={styles.lessonTitle}>{item.title}</Text><Text style={styles.smallMuted}>{item.resourceCategory || 'درس'} {item.pdf ? '· PDF' : ''} {item.audio ? '· آډیو' : ''}</Text></TouchableOpacity>{hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity>}{hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 7 }}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>}<Text style={styles.lessonArrow}>‹</Text></View>)}
            {globalItems.filter(item => item.bookId === selectedAcademicBook.id).length === 0 && <Text style={styles.emptyText}>په دې کتاب کې تر اوسه درس نه دی اضافه شوی.</Text>}
          </ScrollView>
        )}

        {screen === 'sectionFolder' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={selectedFolderParent === 'اسماء او صفات' ? cleanAllahFolderName(selectedFolder) : localizeAcademicName(selectedFolder, settings.language)}
              subtitle={selectedFolderParent ? `${localizeAcademicName(selectedSection, settings.language)} · ${localizeAcademicName(selectedFolderParent, settings.language)}` : localizeAcademicName(selectedSection, settings.language)}
              onBack={goBack}
            />
            <View style={{ marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card2, overflow: 'hidden' }}>
              <TouchableOpacity onPress={() => setShowFolderQuickTools(value => !value)} accessibilityRole="button" style={{ minHeight: 42, paddingHorizontal: 12, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 7 }}>
                  <Ionicons name="options-outline" size={18} color={COLORS.gold} />
                  <Text style={{ color: COLORS.goldLight, fontWeight: '900', fontSize: 14 }}>د فولډر تنظیمات او نورې چارې</Text>
                </View>
                <Ionicons name={showFolderQuickTools ? 'chevron-up' : 'chevron-down'} size={18} color={COLORS.gold} />
              </TouchableOpacity>
              {showFolderQuickTools ? (
                <View style={{ paddingHorizontal: 8, paddingBottom: 8, flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>
                  <TouchableOpacity onPress={() => downloadItemsAsZip(visibleFolderItems, `${selectedSection}-${selectedFolder}`)} disabled={bulkDownloadBusy} style={{ width: '48%', minHeight: 39, borderRadius: 9, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                    <Text numberOfLines={1} style={{ color: COLORS.goldLight, fontSize: 12, fontWeight: '800' }}>{bulkDownloadBusy ? (bulkDownloadStatus || 'ډاونلوډ روان دی...') : '⬇ ټول درسونه ډاونلوډ'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={openGeneralMaterials} style={{ width: '48%', minHeight: 39, borderRadius: 9, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                    <Text numberOfLines={1} style={{ color: COLORS.goldLight, fontSize: 12, fontWeight: '800' }}>▣ عمومي مواد</Text>
                  </TouchableOpacity>
                  {hasPermission('editContent') && visibleFolderItems.some(item => item.resourceType !== 'arabicAcademicBook') ? (
                    <TouchableOpacity onPress={() => {
                      if (!showBatchLessonRename) {
                        const rows = visibleFolderItems.filter(item => item && item.resourceType !== 'arabicAcademicBook');
                        setBatchLessonNamesText(rows.map(item => item.title || '').join('\n'));
                      }
                      setShowBatchLessonRename(value => !value);
                    }} style={{ width: '48%', minHeight: 39, borderRadius: 9, backgroundColor: COLORS.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                      <Text numberOfLines={1} style={{ color: COLORS.goldLight, fontSize: 12, fontWeight: '800' }}>{showBatchLessonRename ? '✕ د نومونو فورم بند' : '✎ د ټولو نومونو اصلاح'}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
            </View>
            {showBatchLessonRename ? (
              <View style={[styles.formCard, { marginTop: 5, padding: 10 }]}>
                <Text style={[styles.cardHeading, { color: settings.headingColor, fontSize: 15 }]}>د درسونو نومونه</Text>
                <Text style={styles.smallMuted}>هر درس په یوه کرښه کې ولیکئ؛ نومونه به په همدې ترتیب ثبت شي.</Text>
                <TextInput value={batchLessonNamesText} onChangeText={setBatchLessonNamesText} multiline textAlign="right" placeholder="هر درس نوم په جلا کرښه" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { minHeight: 130, textAlignVertical: 'top', marginTop: 7 }]} />
                <View style={{ flexDirection: 'row-reverse', gap: 8 }}>
                  <View style={{ flex: 1 }}><GoldButton title="ثبت نومونه" onPress={saveBatchLessonNames} /></View>
                  <View style={{ flex: 1 }}><GoldButton title="لغوه" secondary onPress={() => { setShowBatchLessonRename(false); setBatchLessonNamesText(''); }} /></View>
                </View>
              </View>
            ) : null}

            {!selectedFolderParent && (
              <View style={{ marginBottom: 9, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card2, overflow: 'hidden' }}>
                <TouchableOpacity onPress={() => setShowSubfolderManager(value => !value)} style={{ minHeight: 42, paddingHorizontal: 12, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 7 }}>
                    <Ionicons name="folder-outline" size={18} color={COLORS.gold} />
                    <Text style={{ color: COLORS.goldLight, fontWeight: '900', fontSize: 14 }}>فرعي فولډرونه اداره کړئ ({getOrderedSubFolders(selectedSection, selectedFolder).length})</Text>
                  </View>
                  <Ionicons name={showSubfolderManager ? 'chevron-up' : 'chevron-down'} size={18} color={COLORS.gold} />
                </TouchableOpacity>
                {showSubfolderManager ? <View style={{ padding: 9 }}>
                <Text style={[styles.cardHeading, { color: settings.headingColor, fontSize: 15 }]}>{t("د دې اصلي فولډر فرعي فولډرونه")}</Text>
                {hasPermission('manageFolders') && <><Field textColor={settings.textColor} label={t("نوی فرعي فولډر")} value={newSubFolderName} onChangeText={setNewSubFolderName} placeholder="د فرعي فولډر نوم" /><GoldButton title={t("＋ فرعي فولډر اضافه کړئ")} onPress={addSubFolder} /></>}
                {getOrderedSubFolders(selectedSection, selectedFolder).map((child, index) => (
                  <View key={child} style={{ backgroundColor: homeDesign.subFolderBackground || '#203F30', borderColor: homeDesign.folderBorderColor || COLORS.gold, borderWidth: 1.2, borderRadius: 12, minHeight: 58, paddingVertical: 6, paddingHorizontal: 10, marginBottom: 7 }}>
                    <TouchableOpacity style={{ width: '100%', minHeight: 27, justifyContent: 'center', alignItems: 'center' }} onPress={() => {
                      if (selectedSection === 'حدیث او علوم الحدیث' && selectedFolder === 'کتب الحدیث' && child === 'ټول حدیثي کتابونه') {
                        setSittaCollection('all'); setScreen('sittaBooks');
                      } else openFolder(child, selectedFolder);
                    }}>
                      <Text numberOfLines={1} style={[styles.lessonTitle, { width: '100%', textAlign: 'center', fontSize: 16, fontWeight: '800', color: homeDesign.subFolderTextColor || COLORS.goldLight }]}>{localizeAcademicName(child, settings.language)}</Text>
                    </TouchableOpacity>
                    <View style={{ minHeight: 27, borderTopWidth: 1, borderTopColor: COLORS.border + '88', paddingTop: 4, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                      <TouchableOpacity onPress={() => {
                        if (canonicalSection(selectedSection) === canonicalSection('حدیث او علوم الحدیث') && selectedFolderParent === 'کتب الحدیث درسونه' && [...SIHAH_SITTA, MISHKAT_BOOK].some(row => row.name === child)) {
                          setSelectedFolderParent(child);
                          setSubfolderVisibleLimit(30);
                          setScreen('sectionSubFolders');
                        } else if (selectedSection === 'حدیث او علوم الحدیث' && selectedFolder === 'کتب الحدیث' && child === 'ټول حدیثي کتابونه') {
                          setSittaCollection('all'); setScreen('sittaBooks');
                        } else openFolder(child, selectedFolderParent);
                      }} style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="folder-open" size={19} color={COLORS.gold} />
                        <TouchableOpacity disabled={!hasPermission('reorderFolders')} onPress={() => openFolderSequenceEditor(selectedSection, child, selectedFolder, getFolderSequenceNumber(selectedSection, child, selectedFolder))} style={{ minWidth: 27, height: 23, paddingHorizontal: 4, borderRadius: 7, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}>
                          <Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(getFolderSequenceNumber(selectedSection, child, selectedFolder)).padStart(2, '0')}</Text>
                        </TouchableOpacity>
                        <Text style={styles.smallMuted}>{getFolderItemCount({ name: child, parentName: selectedFolder })} {t("مواد")}</Text>
                      </TouchableOpacity>
                      <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 13 }}>
                        {hasPermission('reorderFolders') && <><TouchableOpacity onPress={() => moveAdminFolder(`${selectedSection}::${selectedFolder}`, index, -1)}><Ionicons name="arrow-up-outline" size={17} color={COLORS.gold} /></TouchableOpacity><TouchableOpacity onPress={() => moveAdminFolder(`${selectedSection}::${selectedFolder}`, index, 1)}><Ionicons name="arrow-down-outline" size={17} color={COLORS.gold} /></TouchableOpacity></>}
                        {hasPermission('manageFolders') && <TouchableOpacity onPress={() => copyManagedFolder('child', child)}><Ionicons name="copy-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                        {hasPermission('renameFolders') && <TouchableOpacity onPress={() => { setShowSubfolderManager(true); setEditingFolderKey(`child:${child}`); setEditingFolderName(child); }}><Ionicons name="create-outline" size={18} color={COLORS.gold} /></TouchableOpacity>}
                        {hasPermission('deleteFolders') && <TouchableOpacity onPress={() => deleteManagedFolder('child', child)}><Ionicons name="trash-outline" size={18} color={COLORS.red} /></TouchableOpacity>}
                      </View>
                    </View>
                  </View>
                ))}
                {hasPermission('renameFolders') && editingFolderKey.startsWith('child:') && (
                  <View style={styles.formCard}>
                    <Field textColor={settings.textColor} label="د فرعي فولډر نوی نوم" value={editingFolderName} onChangeText={setEditingFolderName} placeholder="نوی نوم" />
                    <GoldButton title="نوم خوندي کړئ" onPress={() => renameManagedFolder('child', editingFolderKey.slice(6))} />
                    <GoldButton title="لغوه" secondary onPress={() => setEditingFolderKey('')} />
                  </View>
                )}
                </View> : null}
              </View>
            )}

            {(selectedFolder === 'ټول حدیثي کتابونه' || selectedFolder === 'کتب تسعه' || selectedFolder === 'صحاح سته' || selectedFolder === 'مشکاة المصابيح') ? <GoldButton title="📚 ټول حدیثي کتابونه پرانیزئ" secondary onPress={() => { setSittaCollection('all'); setScreen('sittaBooks'); }} /> : null}

            {selectedSection === 'عربي ژبه او ادبیات' && selectedFolder !== 'نور پخواني مواد' ? (
              <>
                {hasPermission('createContent') && <GoldButton title="＋ نوی کتاب جوړ کړئ" onPress={openAddArabicBook} />}
                {globalItems.filter(item => item.resourceType === 'arabicAcademicBook' && item.section === selectedSection && item.folder === selectedFolder).map(book => (
                  <TouchableOpacity key={book.id} style={styles.lessonCard} onPress={() => openArabicBook(book)}>
                    <View style={styles.flexText}><Text style={styles.lessonTitle}>{book.title}</Text><Text style={styles.smallMuted}>{book.scholar || 'لیکوال نه دی ټاکل شوی'} · {globalItems.filter(row => row.bookId === book.id).length} درسونه</Text></View><Text style={styles.lessonArrow}>‹</Text>
                  </TouchableOpacity>
                ))}
                {globalItems.filter(item => item.section === selectedSection && item.folder === selectedFolder && item.resourceType === 'arabicAcademicBook').length === 0 && <Text style={styles.emptyText}>تر اوسه کتاب نه دی جوړ شوی.</Text>}
                {visibleFolderItems.filter(item => item.resourceType !== 'arabicAcademicBook' && !item.bookId).length > 0 && <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 14 }]}>پخواني او عمومي مواد</Text>}
                {visibleFolderItems.filter(item => item.resourceType !== 'arabicAcademicBook' && !item.bookId).map(item => <View key={item.id} style={[styles.lessonCard, { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }]}><TouchableOpacity style={styles.flexText} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}><Text style={styles.lessonTitle}>{item.title}</Text><Text style={styles.smallMuted}>{item.resourceCategory || item.resourceType || 'مواد'}</Text></TouchableOpacity>{hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item)} style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity>}{hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 7 }}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>}<Text style={styles.lessonArrow}>‹</Text></View>)}
              </>
            ) : (
              <>
                {hasPermission('createContent') && <GoldButton title="＋ نوی درس اضافه کړئ" onPress={openAddLesson} />}
                {(hasPermission('editContent') || hasPermission('deleteContent')) && visibleFolderItems.some(item => item.resourceType !== 'arabicAcademicBook' && item.cloudReviewStatus === 'approved' && !item.isPrivate && !item.isPremium && !item.premiumOnly) && (
                  <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', marginVertical: 7, padding: 9, borderRadius: 10, backgroundColor: COLORS.card2 }}>
                    <Text style={{ color: COLORS.goldLight, fontWeight: '800' }}>ټاکل شوي: {bulkMoveLessonIds.filter(id => visibleFolderItems.some(row => String(row.id) === String(id))).length}</Text>
                    <View style={{ flexDirection: 'row-reverse', gap: 7 }}>
                      <TouchableOpacity onPress={() => { setBulkMoveLessonIds([]); setShowBulkActionModal(false); }} style={{ padding: 8 }}><Text style={{ color: COLORS.muted }}>پاکول</Text></TouchableOpacity>
                      <TouchableOpacity onPress={() => { if (!hasPermission('editContent')) setBulkActionMode('delete'); setShowBulkActionModal(true); }} style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, backgroundColor: COLORS.gold }}><Text style={{ color: COLORS.background, fontWeight: '900' }}>د ټاکلو درسونو اداره</Text></TouchableOpacity>
                    </View>
                  </View>
                )}
                {visibleFolderItems.filter(item => item.resourceType !== 'arabicAcademicBook').slice(0, folderLessonVisibleLimit).map((item, index) => (

              <View
                key={item.id}
                style={[
                  styles.lessonCard,
                  { flexDirection: 'column', alignItems: 'stretch', width: '100%', paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: COLORS.border, borderRadius: 13, marginBottom: 10 },
                ]}
              >
                {/* د درس نوم تل په پاسني قطار کې وي */}
                <TouchableOpacity
                  onPress={() => openItem(item)}
                  onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}
                  activeOpacity={0.8}
                  style={{ width: '100%', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingBottom: 8 }}
                >
                  <Text
                    style={[styles.lessonTitle, { width: '100%', textAlign: 'center', fontSize: 17, fontWeight: '900', color: settings.textColor, lineHeight: 25 }]}
                    numberOfLines={2}
                  >
                    {item.title || 'بې نومه درس'}
                  </Text>
                  {!!item.scholar && (
                    <Text style={[styles.smallMuted, { width: '100%', textAlign: 'center', marginTop: 2, fontWeight: '700' }]} numberOfLines={1}>
                      {item.scholar}
                    </Text>
                  )}
                </TouchableOpacity>

                {/* د کاروونکي او اډمین ټولې تڼۍ په یوه ښکاره افقي قطار کې */}
                <View style={{ width: '100%', borderTopWidth: 1, borderTopColor: COLORS.border + '88', marginTop: 4, paddingTop: 5, minHeight: 36, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexShrink: 1, gap: 1 }}>
                    <TouchableOpacity onPress={() => { if (!hasPermission('editContent')) return; setSequenceEditItem(item); setSequenceEditValue(String(index + 1)); }} disabled={!hasPermission('editContent')} accessibilityLabel={`د ${index + 1} ترتیب بدلول`} style={{ minWidth: 34, height: 29, paddingHorizontal: 3, borderRadius: 7, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: COLORS.goldLight, fontSize: 10, fontWeight: '900' }}>{String(index + 1).padStart(3, '0')}</Text></TouchableOpacity>
                    {!!(item.audio || item.audioUrl || item.audioMediaId || item.audioTracks?.length) && <>
                      <TouchableOpacity onPress={() => { const track = item.audioTracks?.find(row => row?.uri || row?.downloadUrl || row?.mediaId); const uri = track?.uri || track?.downloadUrl || (track?.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(track.mediaId)}` : '') || item.audio || item.audioUrl || (item.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.audioMediaId)}` : ''); if (uri) startAudio({ ...item, audio: uri }, 0); else openItem(item); }} accessibilityLabel="آډیو واورئ" style={{ flex: 1, minWidth: 18, maxWidth: 27, height: 29, borderRadius: 7, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="play-circle-outline" size={19} color={COLORS.gold} /></TouchableOpacity>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                        <TouchableOpacity onPress={() => downloadLessonAudioOffline(item)} accessibilityLabel="آډیو ډاونلوډ کړئ" style={{ minWidth: 27, height: 29, borderRadius: 7, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="download-outline" size={18} color={COLORS.gold} /></TouchableOpacity>
                        {offlineDownloadProgress?.mediaKey && (item.audioTracks?.some(row => getOfflineMediaKey(row?.uri || row?.downloadUrl || (row?.mediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(row.mediaId)}` : '')) === offlineDownloadProgress.mediaKey) || getOfflineMediaKey(item.audio || item.audioUrl || (item.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(item.audioMediaId)}` : '')) === offlineDownloadProgress.mediaKey) && <Text style={{ color: COLORS.goldLight, fontSize: 9, fontWeight: '900' }}>{offlineDownloadProgress.percent ?? '…'}%</Text>}
                      </View>
                    </>}
                    {!!(item.pdf || item.pdfUrl || item.attachments?.some(file => String(file.type || file.mimeType || '').toLowerCase().includes('pdf'))) && <><TouchableOpacity onPress={() => openItem(item)} accessibilityLabel="PDF پرانیزئ" style={{ flex: 1, minWidth: 18, maxWidth: 27, height: 29, borderRadius: 7, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="document-text-outline" size={18} color={COLORS.gold} /></TouchableOpacity><View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}><TouchableOpacity onPress={() => downloadLessonPdfOffline(item)} accessibilityLabel="PDF آف‌لاین ډاونلوډ کړئ" style={{ minWidth: 27, height: 29, borderRadius: 7, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="download-outline" size={17} color={COLORS.goldLight} /></TouchableOpacity>{offlineDownloadProgress?.mediaKey === getOfflineMediaKey(item.remotePdfUri || item.pdf || item.pdfUrl || '') && <Text style={{ color: COLORS.goldLight, fontSize: 9, fontWeight: '900' }}>{offlineDownloadProgress.percent ?? '…'}%</Text>}</View></>}
                    <TouchableOpacity onPress={() => shareLessonLink(item)} accessibilityLabel="درس شریک کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 27, height: 29, borderRadius: 7, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="share-social-outline" size={17} color={COLORS.gold} /></TouchableOpacity>
                    <TouchableOpacity onPress={() => openItem(item)} accessibilityLabel="درس پرانیزئ" style={{ flex: 1, minWidth: 18, maxWidth: 27, height: 29, borderRadius: 7, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="folder-open-outline" size={17} color={COLORS.gold} /></TouchableOpacity>
                    {(hasPermission('editContent') || hasPermission('deleteContent')) && item.cloudReviewStatus === 'approved' && !item.isPrivate && !item.isPremium && !item.premiumOnly && <TouchableOpacity onPress={() => setBulkMoveLessonIds(old => old.includes(String(item.id)) ? old.filter(id => id !== String(item.id)) : [...old, String(item.id)])} accessibilityLabel="درس انتخاب کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 26, height: 29, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={bulkMoveLessonIds.includes(String(item.id)) ? 'checkbox' : 'square-outline'} size={17} color={bulkMoveLessonIds.includes(String(item.id)) ? COLORS.gold : COLORS.muted} /></TouchableOpacity>}
                    {hasPermission('editContent') && <>
                      <TouchableOpacity onPress={() => moveGlobalLesson(item, -1)} accessibilityLabel="درس پورته کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 24, height: 29, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="arrow-up-outline" size={17} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => moveGlobalLesson(item, 1)} accessibilityLabel="درس ښکته کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 24, height: 29, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="arrow-down-outline" size={17} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => openEditGlobalItem(item)} accessibilityLabel="درس اصلاح کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 26, height: 29, borderRadius: 6, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="create-outline" size={17} color={COLORS.gold} /></TouchableOpacity>
                    </>}
                    {hasPermission('editContent') && hasPermission('createContent') && <TouchableOpacity onPress={() => { setBulkMoveLessonIds([String(item.id)]); setBulkActionMode('copy'); setShowBulkActionModal(true); }} accessibilityLabel="درس کاپي کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 26, height: 29, borderRadius: 6, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="copy-outline" size={16} color={COLORS.gold} /></TouchableOpacity>}
                    {hasPermission('editContent') && <TouchableOpacity onPress={() => { setBulkMoveLessonIds([String(item.id)]); setBulkActionMode('move'); setShowBulkActionModal(true); }} accessibilityLabel="درس انتقال کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 26, height: 29, borderRadius: 6, backgroundColor: COLORS.card2, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="swap-horizontal-outline" size={16} color={COLORS.gold} /></TouchableOpacity>}
                    {hasPermission('deleteContent') && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} accessibilityLabel="درس حذف کړئ" style={{ flex: 1, minWidth: 18, maxWidth: 26, height: 29, borderRadius: 6, backgroundColor: '#3A2925', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="trash-outline" size={16} color={COLORS.red} /></TouchableOpacity>}
                  </View>
                </View>
              </View>
                ))}
                {visibleFolderItems.filter(item => item.resourceType !== 'arabicAcademicBook').length > folderLessonVisibleLimit && <GoldButton secondary title={`نور درسونه وښایئ (${visibleFolderItems.filter(item => item.resourceType !== 'arabicAcademicBook').length - folderLessonVisibleLimit} پاتې)`} onPress={() => setFolderLessonVisibleLimit(limit => limit + 50)} />}
              </>
            )}
            <Modal visible={!!folderSequenceEdit} transparent animationType="none" onRequestClose={() => setFolderSequenceEdit(null)}>
              <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 24 }}>
                <View style={{ backgroundColor: COLORS.card, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 14, padding: 18, gap: 12 }}>
                  <Text style={{ color: COLORS.goldLight, fontSize: 17, fontWeight: '900', textAlign: 'center' }}>د فولډر نوی ترتیبي نمبر</Text>
                  <Text style={{ color: COLORS.white, textAlign: 'center' }}>{folderSequenceEdit?.folderName || ''}</Text>
                  <NativeTextInput autoFocus keyboardType="number-pad" value={folderSequenceEditValue} onChangeText={setFolderSequenceEditValue} placeholder="نوی نمبر" placeholderTextColor={COLORS.muted} style={{ color: COLORS.white, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 9, padding: 11, textAlign: 'center', fontSize: 20 }} />
                  <View style={{ flexDirection: 'row-reverse', gap: 9 }}>
                    <TouchableOpacity onPress={saveFolderSequenceEditor} style={{ flex: 1, backgroundColor: COLORS.gold, borderRadius: 9, padding: 11, alignItems: 'center' }}><Text style={{ color: COLORS.background, fontWeight: '900' }}>تایید او انتقال</Text></TouchableOpacity>
                    <TouchableOpacity onPress={() => setFolderSequenceEdit(null)} style={{ flex: 1, borderColor: COLORS.border, borderWidth: 1, borderRadius: 9, padding: 11, alignItems: 'center' }}><Text style={{ color: COLORS.white, fontWeight: '800' }}>لغوه</Text></TouchableOpacity>
                  </View>
                </View>
              </View>
            </Modal>

            <Modal visible={!!sequenceEditItem} transparent animationType="fade" onRequestClose={() => { if (!sequenceEditBusy) { setSequenceEditItem(null); setSequenceEditValue(''); } }}>
              <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 22 }}>
                <View style={{ backgroundColor: COLORS.background2, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 16, padding: 16 }}>
                  <Text style={{ color: COLORS.goldLight, fontSize: 18, fontWeight: '900', textAlign: 'center' }}>د درس ترتیب بدلول</Text>
                  <Text style={[styles.smallMuted, { textAlign: 'center', marginTop: 8 }]} numberOfLines={2}>{sequenceEditItem?.title || 'ټاکل شوی درس'}</Text>
                  <Text style={[styles.smallMuted, { textAlign: 'right', marginTop: 12, marginBottom: 5 }]}>نوی ترتیبي نمبر (له ۱ څخه تر {getFolderItems().length} پورې)</Text>
                  <TextInput
                    value={sequenceEditValue}
                    onChangeText={setSequenceEditValue}
                    keyboardType="number-pad"
                    placeholder="لکه: ۳"
                    placeholderTextColor={COLORS.muted}
                    editable={!sequenceEditBusy}
                    selectTextOnFocus
                    style={{ color: COLORS.white, backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, textAlign: 'center', fontSize: 20, fontWeight: '900' }}
                  />
                  <Text style={[styles.smallMuted, { textAlign: 'center', marginTop: 7 }]}>درس به ټاکلي ځای ته انتقال شي او د همدې فولډر نور نمبرونه به په اتومات ډول له سره مسلسل شي.</Text>
                  <View style={{ flexDirection: 'row-reverse', gap: 9, marginTop: 15 }}>
                    <TouchableOpacity disabled={sequenceEditBusy} onPress={() => moveGlobalLessonToSequence(sequenceEditItem, sequenceEditValue)} style={{ flex: 1, backgroundColor: COLORS.gold, padding: 11, borderRadius: 9, alignItems: 'center' }}>
                      {sequenceEditBusy ? <ActivityIndicator color={COLORS.background} /> : <Text style={{ color: COLORS.background, fontWeight: '900' }}>ترتیب ثبت کړه</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity disabled={sequenceEditBusy} onPress={() => { setSequenceEditItem(null); setSequenceEditValue(''); }} style={{ flex: 1, backgroundColor: COLORS.card, padding: 11, borderRadius: 9, alignItems: 'center' }}>
                      <Text style={{ color: COLORS.white, fontWeight: '800' }}>لغوه</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </KeyboardAvoidingView>
            </Modal>
            <Modal visible={showBulkActionModal} transparent animationType="fade" onRequestClose={() => setShowBulkActionModal(false)}>
              <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 18 }}>
                <View style={{ backgroundColor: COLORS.background2, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 16, padding: 14, maxHeight: '82%' }}>
                  <Text style={{ color: COLORS.goldLight, fontSize: 18, fontWeight: '900', textAlign: 'center' }}>د فولډر د درسونو ډله‌ییز مدیریت</Text>
                  <Text style={[styles.smallMuted, { textAlign: 'center', marginVertical: 7 }]}>یوازې د همدې فولډر انتخاب شوي درسونه: {bulkMoveLessonIds.filter(id => visibleFolderItems.some(row => String(row.id) === String(id))).length}</Text>
                  <View style={{ flexDirection: 'row-reverse', gap: 6, marginBottom: 9 }}>
                    {hasPermission('editContent') && <TouchableOpacity onPress={() => setBulkActionMode('move')} style={{ flex: 1, padding: 9, borderRadius: 8, backgroundColor: bulkActionMode === 'move' ? COLORS.gold : COLORS.card }}><Text style={{ color: bulkActionMode === 'move' ? COLORS.background : COLORS.white, textAlign: 'center', fontWeight: '800' }}>انتقال</Text></TouchableOpacity>}
                    {hasPermission('editContent') && hasPermission('createContent') && <TouchableOpacity onPress={() => setBulkActionMode('copy')} style={{ flex: 1, padding: 9, borderRadius: 8, backgroundColor: bulkActionMode === 'copy' ? COLORS.gold : COLORS.card }}><Text style={{ color: bulkActionMode === 'copy' ? COLORS.background : COLORS.white, textAlign: 'center', fontWeight: '800' }}>کاپي</Text></TouchableOpacity>}
                    {hasPermission('editContent') && hasPermission('createContent') && <TouchableOpacity onPress={() => setBulkActionMode('reuse')} style={{ flex: 1, padding: 9, borderRadius: 8, backgroundColor: bulkActionMode === 'reuse' ? COLORS.gold : COLORS.card }}><Text style={{ color: bulkActionMode === 'reuse' ? COLORS.background : COLORS.white, textAlign: 'center', fontWeight: '800' }}>دوهم استعمال</Text></TouchableOpacity>}
                    {hasPermission('deleteContent') && <TouchableOpacity onPress={() => setBulkActionMode('delete')} style={{ flex: 1, padding: 9, borderRadius: 8, backgroundColor: bulkActionMode === 'delete' ? COLORS.red : COLORS.card }}><Text style={{ color: COLORS.white, textAlign: 'center', fontWeight: '800' }}>حذف</Text></TouchableOpacity>}
                  </View>
                  <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled>
                    {visibleFolderItems.filter(row => bulkMoveLessonIds.includes(String(row.id))).map(row => <Text key={`bulk-selected-${row.id}`} style={{ color: COLORS.white, textAlign: 'right', paddingVertical: 4 }}>• {row.title || 'بې نومه درس'}</Text>)}
                  </ScrollView>
                  {['move', 'reuse'].includes(bulkActionMode) ? <>
                    <Text style={[styles.smallMuted, { marginTop: 8, marginBottom: 5 }]}>موخه – علمي برخه</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: 'row-reverse', gap: 6, paddingVertical: 3 }}>
                      {SECTIONS.map(section => <TouchableOpacity key={`bulk-sec-modal-${section}`} onPress={() => { setBulkMoveTargetSection(section); setBulkMoveTargetFolder(''); setBulkMoveTargetFolderParent(''); }} style={{ padding: 8, borderRadius: 8, backgroundColor: bulkMoveTargetSection === section ? COLORS.gold : COLORS.card, borderWidth: 1, borderColor: COLORS.border }}><Text style={{ color: bulkMoveTargetSection === section ? COLORS.background : COLORS.white, fontSize: 11 }}>{localizeAcademicName(section, settings.language)}</Text></TouchableOpacity>)}
                    </ScrollView>
                    {!!bulkMoveTargetSection && <>
                      <Text style={[styles.smallMuted, { marginTop: 7, marginBottom: 4 }]}>موخه – فولډر</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: 'row-reverse', gap: 6, paddingVertical: 3 }}>
                        {getSectionFolders(bulkMoveTargetSection).map(folder => <TouchableOpacity key={`bulk-folder-modal-${folder.name}`} onPress={() => { setBulkMoveTargetFolder(folder.name); setBulkMoveTargetFolderParent(''); }} style={{ padding: 8, borderRadius: 8, backgroundColor: bulkMoveTargetFolder === folder.name && !bulkMoveTargetFolderParent ? COLORS.gold : COLORS.card, borderWidth: 1, borderColor: COLORS.border }}><Text style={{ color: bulkMoveTargetFolder === folder.name && !bulkMoveTargetFolderParent ? COLORS.background : COLORS.white, fontSize: 11 }}>{localizeAcademicName(folder.name, settings.language)}</Text></TouchableOpacity>)}
                      </ScrollView>
                      {!!bulkMoveTargetFolder && (getSectionFolders(bulkMoveTargetSection).find(folder => folder.name === (bulkMoveTargetFolderParent || bulkMoveTargetFolder))?.children || []).length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: 'row-reverse', gap: 6, paddingVertical: 3 }}>
                        {(getSectionFolders(bulkMoveTargetSection).find(folder => folder.name === (bulkMoveTargetFolderParent || bulkMoveTargetFolder))?.children || []).map(child => <TouchableOpacity key={`bulk-child-modal-${child}`} onPress={() => { setBulkMoveTargetFolderParent(bulkMoveTargetFolderParent || bulkMoveTargetFolder); setBulkMoveTargetFolder(child); }} style={{ padding: 8, borderRadius: 8, backgroundColor: bulkMoveTargetFolderParent && bulkMoveTargetFolder === child ? COLORS.gold : COLORS.card, borderWidth: 1, borderColor: COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{localizeAcademicName(child, settings.language)}</Text></TouchableOpacity>)}
                      </ScrollView>}
                    </>}
                  </> : bulkActionMode === 'copy' ? <Text style={[styles.smallMuted, { textAlign: 'right', marginVertical: 9 }]}>د هر ټاکل شوي درس جلا کاپي به جوړه شي؛ اصلي درس او رسنیز فایلونه خوندي پاتې کېږي.</Text> : bulkActionMode === 'reuse' ? <Text style={[styles.smallMuted, { textAlign: 'right', marginVertical: 9 }]}>هماغه درس به په ټاکلي بل فولډر کې د دوهم استعمال لپاره ښکاره شي. آډیو او PDF به نه نقلېږي؛ اصلي رسنیز فایلونه به ګډ استعمال شي او اصلي درس به په خپل ځای پاتې وي.</Text> : <Text style={[styles.smallMuted, { textAlign: 'right', marginVertical: 9 }]}>درسونه به د حذف شوو درسونو خوندي لېست ته ولېږدول شي؛ اصلي رسنیز فایلونه به نه ړنګېږي.</Text>}
                  <TouchableOpacity disabled={bulkMoveBusy} onPress={submitBulkFolderAction} style={{ marginTop: 10, padding: 12, borderRadius: 9, backgroundColor: COLORS.gold, opacity: bulkMoveBusy ? 0.6 : 1 }}><Text style={{ color: COLORS.background, textAlign: 'center', fontWeight: '900' }}>{bulkMoveBusy ? 'غوښتنه روانه ده...' : 'غوښتنه ثبت کړه'}</Text></TouchableOpacity>
                  <TouchableOpacity onPress={() => setShowBulkActionModal(false)} style={{ padding: 10, marginTop: 4 }}><Text style={{ color: COLORS.muted, textAlign: 'center' }}>بېرته</Text></TouchableOpacity>
                </View>
              </View>
            </Modal>
          </ScrollView>
        )}

        {/* ==================================================
            42 - نوی درس
        ================================================== */}

        {screen === 'generalMaterials' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always">
            <PageHeader title="عمومي مواد" subtitle={generalMaterialsScope === 'subfolder' ? `${selectedFolderParent} · ${selectedFolder}` : `${selectedSection} · ${selectedFolder}`} onBack={goBack} />
            <Text style={styles.smallMuted}>{generalMaterialsScope === 'subfolder' ? 'یوازې هغه عمومي مواد به دلته ښکاري چې ته یې په خپله دې فرعي فولډر ته وټاکې. د اصلي فولډر فایلونه په اوتومات ډول نه خپرېږي؛ اصلي فایل یوازې یو ځل ساتل کېږي.' : 'هغه کتابونه، درسونه، PDF او آډیو دلته وساتئ چې د دې اصلي فولډر عمومي مواد وي.'}</Text>
            {hasPermission('editContent') && generalMaterialsScope === 'subfolder' && selectedFolderParent ? (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>له اصلي فولډر څخه مواد په لاس وټاکئ</Text>
                {globalItems.filter(row => row.isGeneralMaterial === true && row.generalScope === 'main' && row.section === selectedSection && row.folder === selectedFolderParent).map(row => {
                  const checked = getAssignedGeneralMaterialIds().includes(row.id);
                  return <TouchableOpacity key={row.id} onPress={() => toggleGeneralMaterialAssignment(row.id)} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                    <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={21} color={checked ? COLORS.gold : COLORS.muted} />
                    <View style={{ flex: 1, marginRight: 9 }}>
                      <Text style={{ color: COLORS.white, textAlign: 'right' }}>{row.title}</Text>
                      <Text style={styles.smallMuted}>{row.resourceCategory || row.resourceType || 'مواد'} · {row.audio || row.audioTracks?.length ? 'آډیو ' : ''}{row.pdf ? 'PDF' : ''}</Text>
                      {checked ? <View style={{ flexDirection: 'row-reverse', gap: 6, marginTop: 5 }}>
                        <TextInput defaultValue={getGeneralMaterialAssignment(row.id)?.audioStartSeconds != null ? String(getGeneralMaterialAssignment(row.id).audioStartSeconds) : ''} onEndEditing={event => saveGeneralMaterialAssignmentPoint(row.id, 'audioStartSeconds', event.nativeEvent.text)} placeholder="آډیو پیل 00:45 (اختیاري)" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { flex: 1, minWidth: 0, paddingVertical: 5 }]} />
                        <TextInput defaultValue={getGeneralMaterialAssignment(row.id)?.pdfPage != null ? String(getGeneralMaterialAssignment(row.id).pdfPage) : ''} onEndEditing={event => saveGeneralMaterialAssignmentPoint(row.id, 'pdfPage', event.nativeEvent.text)} placeholder="PDF مخ (اختیاري)" keyboardType="number-pad" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { flex: 1, minWidth: 0, paddingVertical: 5 }]} />
                      </View> : null}
                    </View>
                  </TouchableOpacity>;
                })}
                {globalItems.filter(row => row.isGeneralMaterial === true && row.generalScope === 'main' && row.section === selectedSection && row.folder === selectedFolderParent).length === 0 && <Text style={styles.smallMuted}>په اصلي فولډر کې عمومي مواد نشته.</Text>}
              </View>
            ) : null}
            {hasPermission('createContent') && <GoldButton title="＋ نوی عمومي مواد اضافه کړئ" onPress={openAddGeneralMaterial} />}
            {getGeneralMaterialItems().map(item => (
              <View key={`${item.id}-${item._inheritedGeneral ? 'shared' : 'local'}`} style={styles.lessonCard}>
                <TouchableOpacity style={styles.flexText} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}>
                  <Text style={styles.lessonTitle}>{item.title}</Text>
                  <Text style={styles.smallMuted}>{item.scholar || 'عالم/لیکوال نه دی ټاکل شوی'} · {item.resourceCategory || item.resourceType || 'مواد'}{item._inheritedGeneral ? ' · د اصلي فولډر شریک شوی' : ' · د همدې فولډر مواد'}</Text>
                  <Text style={styles.smallMuted}>{item.pdf ? 'PDF · ' : ''}{item.audio || item.audioTracks?.length ? 'آډیو · ' : ''}{item.video ? 'ویډیو' : ''}</Text>
                </TouchableOpacity>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 7 }}>
                  {hasPermission('editContent') && <TouchableOpacity onPress={() => openEditGlobalItem(item._inheritedGeneral ? (globalItems.find(row => row.id === item.id) || item) : item)} style={{ padding: 8 }}><Ionicons name="create-outline" size={21} color={COLORS.gold} /></TouchableOpacity>}
                  {hasPermission('deleteContent') && !item._inheritedGeneral && <TouchableOpacity onPress={() => deleteGlobalItem(item.id)} style={{ padding: 8 }}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>}
                </View>
              </View>
            ))}
            {getGeneralMaterialItems().length === 0 && <Text style={styles.emptyText}>تر اوسه عمومي مواد نه دي ثبت شوي.</Text>}
          </ScrollView>
        )}

        {screen === 'lessonEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={editingGlobalItemId ? 'مواد اصلاح کړئ' : (generalMaterialsScope ? 'نوی عمومي مواد' : t("نوی درس"))}
              subtitle={selectedAcademicBook ? `کتاب: ${selectedAcademicBook.title}` : (selectedAcademicType && selectedAcademicSurah ? `${selectedAcademicType} · سورة ${selectedAcademicSurah.name} · آیت ${selectedAcademicAyah}` : t("د درس معلومات ثبت کړئ"))}
              onBack={goBack}
            />

            <Field textColor={settings.textColor}
              label={t("د درس نوم")}
              value={formTitle}
              onChangeText={setFormTitle}
              placeholder={t("د درس نوم")}
            />
            <Field textColor={settings.textColor} label="په همدې فولډر کې د درس ترتیب / شمېره" value={formSequenceNumber} onChangeText={setFormSequenceNumber} placeholder="خالي پرېږدئ = اتومات وروستی نمبر" keyboardType="number-pad" />
            <Text style={styles.smallMuted}>د نوم لیکلو پر مهال د شرعي صیغو چټکې تڼۍ:</Text>
            <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {['صلى الله عليه وسلم','عليه السلام','رضي الله عنه','رحمه الله تعالىٰ','تقبله الله تعالىٰ'].map(suffix => <TouchableOpacity key={suffix} onPress={() => setFormTitle(old => `${old}${old && !old.endsWith(' ') ? ' ' : ''}${suffix}`)} style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingVertical: 7, paddingHorizontal: 9, backgroundColor: COLORS.card2 }}><Text style={{ color: settings.textColor, fontSize: 12 }}>{suffix}</Text></TouchableOpacity>)}
            </View>
            <Text style={styles.smallMuted}>{editingGlobalItemId ? 'که نوم تش پرېږدې، پخوانی نوم به هماغسې پاتې شي.' : 'که نوم ورنه کړې، سیستم به په اتومات ډول د بیان شمېره ورکړي.'}</Text>
            {Array.from(new Set(globalItems.filter(row => row.section === selectedSection && (row.scholar || '') === (formScholar || selectedScholar || '') && row.title).map(row => row.title))).slice(0, 8).length > 0 ? <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>{Array.from(new Set(globalItems.filter(row => row.section === selectedSection && (row.scholar || '') === (formScholar || selectedScholar || '') && row.title).map(row => row.title))).slice(0, 8).map(title => <TouchableOpacity key={title} onPress={() => setFormTitle(title)} style={{ borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingVertical: 6, paddingHorizontal: 9 }}><Text style={{ color: COLORS.goldLight }}>{title}</Text></TouchableOpacity>)}</View> : null}

            <Field textColor={settings.textColor}
              label={t("لنډ معلومات")}
              value={formDescription}
              onChangeText={setFormDescription}
              placeholder={t("د درس په اړه معلومات")}
              multiline
            />

            {!editingGlobalItemId && !generalMaterialsScope ? <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("له مخکې خپاره شوي درس څخه بیا استفاده")}</Text>
              <Text style={styles.smallMuted}>لومړی علمي برخه، بیا اصلي فولډر، فرعي فولډر او عالم وټاکئ. ټول درسونه به یوځای نه ښکاري. ټاکل شوی فایل له سره نه اپلوډ کېږي؛ د هماغه اصلي فایل لینک کارول کېږي.</Text>
              <TextInput value={reusePickerSearch} onChangeText={setReusePickerSearch} placeholder="د درس، عالم، علمي برخې یا فولډر نوم ولټوئ..." placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { color: settings.textColor, marginTop: 9, textAlign: 'right' }]} />
              {!!reusePickerSearch.trim() ? <>
                <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>د پلټون پایلې</Text>
                {globalItems.filter(row => row?.cloudReviewStatus === 'approved' && !row.isPrivate && !row.isPremium && !row.premiumOnly && (row.audio || row.audioTracks?.length || row.pdf || row.attachments?.length) && `${row.title || ''} ${row.scholar || ''} ${row.section || ''} ${row.folderParent || ''} ${row.folder || ''}`.toLocaleLowerCase().includes(reusePickerSearch.trim().toLocaleLowerCase())).slice(0, 60).map(row => <TouchableOpacity key={`reuse-search-${row.id}`} onPress={() => {
                  setFormReuseSourceId(String(row.id));
                  const tracks = Array.isArray(row.audioTracks) && row.audioTracks.length ? row.audioTracks : (row.audio ? [{ id: `reuse-${row.id}`, name: row.title || 'آډیو', uri: row.audio, mediaId: row.audioMediaId || '' }] : []);
                  setFormAudioTracks(tracks); setFormAudio(tracks[0]?.uri || row.audio || '');
                  setFormAttachments(Array.isArray(row.attachments) ? row.attachments : []);
                  setFormPDF(row.pdf || ''); setFormPDFName(row.pdfName || row.title || ''); setFormPDFSize(Number(row.pdfSize || 0));
                  setFormPDFCoverUri(row.pdfCoverUri || ''); setFormVideo(row.video || '');
                  setFormAudioStartSeconds(row.audioStartSeconds != null ? String(row.audioStartSeconds) : '');
                  setFormAudioEndSeconds(row.audioEndSeconds != null ? String(row.audioEndSeconds) : '');
                  setFormPdfPage(row.pdfPage != null ? String(row.pdfPage) : '');
                }} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 9, marginTop: 6, borderRadius: 10, borderWidth: 1, borderColor: formReuseSourceId === String(row.id) ? COLORS.gold : COLORS.border, backgroundColor: formReuseSourceId === String(row.id) ? COLORS.card2 : COLORS.card }}>
                  <Ionicons name={formReuseSourceId === String(row.id) ? 'checkmark-circle' : 'play-circle-outline'} size={21} color={COLORS.gold} />
                  <View style={{ flex: 1, marginRight: 9 }}><Text style={{ color: COLORS.white, textAlign: 'right', fontWeight: '700' }}>{row.title}</Text><Text style={[styles.smallMuted, { textAlign: 'right' }]}>{row.scholar || ''} · {localizeAcademicName(row.section || '', settings.language)} · {localizeAcademicName(row.folderParent ? `${row.folderParent} / ${row.folder}` : row.folder || '', settings.language)}</Text></View>
                </TouchableOpacity>)}
              </> : <>
                <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>۱ ـ علمي برخه</Text>
                <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6 }}>
                  {SECTIONS.map(section => <TouchableOpacity key={`reuse-sec-${section}`} onPress={() => { setReusePickerSection(section); setReusePickerFolder(''); setReusePickerSubfolder(''); setReusePickerScholar(''); }} style={{ paddingVertical: 7, paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: reusePickerSection === section ? COLORS.gold : COLORS.border, backgroundColor: reusePickerSection === section ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white, fontSize: 12 }}>{localizeAcademicName(section, settings.language)}</Text></TouchableOpacity>)}
                </View>
                {!!reusePickerSection ? <>
                  <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>۲ ـ د مشایخو / اصلي فولډر انتخاب</Text>
                  <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6 }}>
                    {Array.from(new Set([...getSectionFolders(reusePickerSection).map(folder => folder.name), ...globalItems.filter(row => row.section === reusePickerSection && (row.folderParent || row.folder)).map(row => row.folderParent || row.folder)] )).map(folder => <TouchableOpacity key={`reuse-fold-${folder}`} onPress={() => { setReusePickerFolder(folder); setReusePickerSubfolder(''); setReusePickerScholar(''); }} style={{ paddingVertical: 7, paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: reusePickerFolder === folder ? COLORS.gold : COLORS.border, backgroundColor: reusePickerFolder === folder ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white, fontSize: 12 }}>{localizeAcademicName(folder, settings.language)}</Text></TouchableOpacity>)}
                  </View>
                </> : null}
                {!!reusePickerFolder ? <>
                  {(() => { const children = getSectionFolders(reusePickerSection).find(folder => folder.name === reusePickerFolder)?.children || []; return children.length ? <>
                    <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>۳ ـ فرعي فولډر</Text>
                    <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6 }}>
                      {children.map(child => { const childName = typeof child === 'string' ? child : child.name; return <TouchableOpacity key={`reuse-child-${childName}`} onPress={() => { setReusePickerSubfolder(childName); setReusePickerScholar(''); }} style={{ paddingVertical: 7, paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: reusePickerSubfolder === childName ? COLORS.gold : COLORS.border, backgroundColor: reusePickerSubfolder === childName ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white, fontSize: 12 }}>{localizeAcademicName(childName, settings.language)}</Text></TouchableOpacity>; })}
                    </View>
                  </> : null; })()}
                  {(() => { const baseRows = globalItems.filter(row => row?.cloudReviewStatus === 'approved' && !row.isPrivate && !row.isPremium && !row.premiumOnly && (row.audio || row.audioTracks?.length || row.pdf || row.attachments?.length) && row.section === reusePickerSection && (reusePickerSubfolder ? row.folderParent === reusePickerFolder && row.folder === reusePickerSubfolder : row.folder === reusePickerFolder && !row.folderParent)); const scholars = Array.from(new Set(baseRows.map(row => row.scholar).filter(Boolean))); const visibleRows = baseRows.filter(row => !reusePickerScholar || row.scholar === reusePickerScholar); return <>
                    {scholars.length ? <><Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>۴ ـ عالم / شیخ وټاکئ</Text><View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6 }}>{['ټول مشایخ', ...scholars].map(name => <TouchableOpacity key={`reuse-sch-${name}`} onPress={() => setReusePickerScholar(name === 'ټول مشایخ' ? '' : name)} style={{ paddingVertical: 7, paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: (reusePickerScholar || 'ټول مشایخ') === name ? COLORS.gold : COLORS.border, backgroundColor: (reusePickerScholar || 'ټول مشایخ') === name ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white, fontSize: 12 }}>{name}</Text></TouchableOpacity>)}</View></> : null}
                    <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>۵ ـ مطلوب درس</Text>
                    {visibleRows.slice(0, 100).map(row => <TouchableOpacity key={`reuse-folder-${row.id}`} onPress={() => {
                      setFormReuseSourceId(String(row.id));
                      const tracks = Array.isArray(row.audioTracks) && row.audioTracks.length ? row.audioTracks : (row.audio ? [{ id: `reuse-${row.id}`, name: row.title || 'آډیو', uri: row.audio, mediaId: row.audioMediaId || '' }] : []);
                      setFormAudioTracks(tracks); setFormAudio(tracks[0]?.uri || row.audio || '');
                      setFormAttachments(Array.isArray(row.attachments) ? row.attachments : []);
                      setFormPDF(row.pdf || ''); setFormPDFName(row.pdfName || row.title || ''); setFormPDFSize(Number(row.pdfSize || 0));
                      setFormPDFCoverUri(row.pdfCoverUri || ''); setFormVideo(row.video || '');
                      setFormAudioStartSeconds(row.audioStartSeconds != null ? String(row.audioStartSeconds) : '');
                      setFormAudioEndSeconds(row.audioEndSeconds != null ? String(row.audioEndSeconds) : '');
                      setFormPdfPage(row.pdfPage != null ? String(row.pdfPage) : '');
                    }} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 9, marginTop: 6, borderRadius: 10, borderWidth: 1, borderColor: formReuseSourceId === String(row.id) ? COLORS.gold : COLORS.border, backgroundColor: formReuseSourceId === String(row.id) ? COLORS.card2 : COLORS.card }}><Ionicons name={formReuseSourceId === String(row.id) ? 'checkmark-circle' : 'play-circle-outline'} size={21} color={COLORS.gold} /><View style={{ flex: 1, marginRight: 9 }}><Text style={{ color: COLORS.white, textAlign: 'right', fontWeight: '700' }}>{row.title}</Text><Text style={[styles.smallMuted, { textAlign: 'right' }]}>{row.scholar || ''} · {row.audio || row.audioTracks?.length ? 'آډیو' : ''} {row.pdf ? '· PDF' : ''}</Text></View></TouchableOpacity>)}
                    {!visibleRows.length ? <Text style={styles.smallMuted}>په دې فولډر کې د بیا کارونې وړ درس نشته؛ د پلټون له لارې یې پیدا کړئ.</Text> : null}
                  </>; })()}
                </> : null}
              </>}
              {!!formReuseSourceId ? <GoldButton title={t("د بیا کارونې سرچینه لرې کړه")} secondary onPress={() => { setFormReuseSourceId(''); setFormAudioTracks([]); setFormAudio(''); setFormAudioStartSeconds(''); setFormAudioEndSeconds(''); setFormAttachments([]); setFormPDF(''); setFormPDFName(''); setFormPDFSize(0); setFormPDFCoverUri(''); setFormVideo(''); }} /> : null}
            </View> : null}

            <Field textColor={settings.textColor}
              label={t("د درس متن")}
              value={formText}
              onChangeText={setFormText}
              placeholder={t("د درس متن ولیکئ")}
              multiline
            />

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>عالم / لیکوال له لېسته وټاکئ</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>
                {scholarNames.map(name => <TouchableOpacity key={name} onPress={() => setFormScholar(name)} style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: formScholar === name ? COLORS.gold : COLORS.border, backgroundColor: formScholar === name ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{name}</Text></TouchableOpacity>)}
              </View>
              <Field textColor={settings.textColor} label="نوی عالم / لیکوال (که په لېست کې نه وي)" value={formScholar} onChangeText={setFormScholar} placeholder="نوم ولیکئ یا له پورته لېست څخه یې وټاکئ" />
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 8 }]}>علمي برخه وټاکئ</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>
                {SECTIONS.map(section => <TouchableOpacity key={section} onPress={() => { setSelectedSection(section); const first = getSectionFolders(section)[0]?.name || ''; setSelectedFolder(first); setSelectedFolderParent(''); setFormFolderParentChoice(''); setFormLinkedGeneralMaterialId(''); setFormLinkedAudioMaterialId(''); setFormLinkedPdfMaterialId(''); setFormLinkedAudioStartSeconds(''); setFormLinkedPdfPage(''); if (generalMaterialsScope) setGeneralMaterialsScope('main'); }} style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: selectedSection === section ? COLORS.gold : COLORS.border, backgroundColor: selectedSection === section ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(section, settings.language)}</Text></TouchableOpacity>)}
              </View>
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 8 }]}>اصلي فولډر وټاکئ</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>
                {getSectionFolders(selectedSection).map(folder => <TouchableOpacity key={folder.name} onPress={() => { setSelectedFolder(folder.name); setSelectedFolderParent(''); setFormFolderParentChoice(''); setFormLinkedGeneralMaterialId(''); setFormLinkedAudioMaterialId(''); setFormLinkedPdfMaterialId(''); setFormLinkedAudioStartSeconds(''); setFormLinkedPdfPage(''); if (generalMaterialsScope) setGeneralMaterialsScope('main'); }} style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: selectedFolder === folder.name && !formFolderParentChoice ? COLORS.gold : COLORS.border, backgroundColor: selectedFolder === folder.name && !formFolderParentChoice ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(folder.name, settings.language)}</Text></TouchableOpacity>)}
              </View>
              {getSectionFolders(selectedSection).some(folder => (folder.children || []).length > 0) && <>
                <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 8 }]}>فرعي فولډر ته د موادو ټاکل</Text>
                <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7 }}>
                  {getSectionFolders(selectedSection).filter(folder => (folder.children || []).length > 0).map(folder => <TouchableOpacity key={folder.name} onPress={() => { setFormFolderParentChoice(folder.name); setSelectedFolderParent(folder.name); setSelectedFolder(''); setFormLinkedGeneralMaterialId(''); setFormLinkedAudioMaterialId(''); setFormLinkedPdfMaterialId(''); setFormLinkedAudioStartSeconds(''); setFormLinkedPdfPage(''); if (generalMaterialsScope) setGeneralMaterialsScope('subfolder'); }} style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: formFolderParentChoice === folder.name ? COLORS.gold : COLORS.border, backgroundColor: formFolderParentChoice === folder.name ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(folder.name, settings.language)} – {t("فرعي")}</Text></TouchableOpacity>)}
                </View>
                {!!formFolderParentChoice && <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7, marginTop: 7 }}>
                  {(getSectionFolders(selectedSection).find(folder => folder.name === formFolderParentChoice)?.children || []).map(child => <TouchableOpacity key={child} onPress={() => { setSelectedFolder(child); setFormLinkedGeneralMaterialId(''); setFormLinkedAudioMaterialId(''); setFormLinkedPdfMaterialId(''); setFormLinkedAudioStartSeconds(''); setFormLinkedPdfPage(''); }} style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: selectedFolder === child ? COLORS.gold : COLORS.border, backgroundColor: selectedFolder === child ? COLORS.card2 : COLORS.card }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(child, settings.language)}</Text></TouchableOpacity>)}
                </View>}
              </>}
              {!!(formFolderParentChoice || selectedFolder) && (
                <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: COLORS.border }}>
                  <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د درس لپاره جلا عمومي فایلونه (اختیاري)</Text>
                  <Text style={styles.smallMuted}>آډیو او PDF له یو بل څخه خپلواک دي. یوازې یو، دواړه، یا هېڅ یو ټاکلای شئ.</Text>
                  <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>♫ د آډیو سرچینه</Text>
                  <TouchableOpacity onPress={() => { setFormLinkedAudioMaterialId(''); setFormLinkedAudioStartSeconds(''); }} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 7 }}>
                    <Ionicons name={!formLinkedAudioMaterialId ? 'radio-button-on' : 'radio-button-off'} size={20} color={COLORS.gold} />
                    <Text style={{ color: COLORS.white, marginRight: 8 }}>آډیو مه نښلوه</Text>
                  </TouchableOpacity>
                  {getLessonLinkableAudioMaterials().map(row => (
                    <TouchableOpacity key={`audio-${row.id}`} onPress={() => setFormLinkedAudioMaterialId(formLinkedAudioMaterialId === row.id ? '' : row.id)} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 7 }}>
                      <Ionicons name={formLinkedAudioMaterialId === row.id ? 'radio-button-on' : 'radio-button-off'} size={20} color={COLORS.gold} />
                      <View style={{ marginRight: 8, flex: 1 }}>
                        <Text style={{ color: COLORS.white, textAlign: 'right' }}>{row.displayTitle || row.title}</Text>
                        <Text style={[styles.smallMuted, { textAlign: 'right' }]}>{row._lessonSourceScope}{row.trackId ? ' · جلا آډیو کلیپ' : ''}</Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                  {!!formLinkedAudioMaterialId && (
                    <Field textColor={settings.textColor} label="د ټاکلي آډیو د پیل وخت (ثانیې یا 01:35)" value={formLinkedAudioStartSeconds} onChangeText={setFormLinkedAudioStartSeconds} placeholder="تش پرېږدئ: له اصلي پیل څخه" />
                  )}
                  <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>▤ د PDF سرچینه</Text>
                  <TouchableOpacity onPress={() => { setFormLinkedPdfMaterialId(''); setFormLinkedPdfPage(''); }} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 7 }}>
                    <Ionicons name={!formLinkedPdfMaterialId ? 'radio-button-on' : 'radio-button-off'} size={20} color={COLORS.gold} />
                    <Text style={{ color: COLORS.white, marginRight: 8 }}>PDF مه نښلوه</Text>
                  </TouchableOpacity>
                  {getLessonLinkablePdfMaterials().map(row => (
                    <TouchableOpacity key={`pdf-${row.id}`} onPress={() => setFormLinkedPdfMaterialId(formLinkedPdfMaterialId === row.id ? '' : row.id)} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 7 }}>
                      <Ionicons name={formLinkedPdfMaterialId === row.id ? 'radio-button-on' : 'radio-button-off'} size={20} color={COLORS.gold} />
                      <View style={{ marginRight: 8, flex: 1 }}>
                        <Text style={{ color: COLORS.white, textAlign: 'right' }}>{row.displayTitle || row.title}</Text>
                        <Text style={[styles.smallMuted, { textAlign: 'right' }]}>{row._lessonSourceScope}{row.trackId ? ' · جلا آډیو کلیپ' : ''}</Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                  {!!formLinkedPdfMaterialId && (
                    <Field textColor={settings.textColor} label="د ټاکلي PDF مخ" value={formLinkedPdfPage} onChangeText={setFormLinkedPdfPage} placeholder="تش پرېږدئ: له لومړي مخ څخه" keyboardType="numeric" />
                  )}
                  {!getLessonLinkableAudioMaterials().length && !getLessonLinkablePdfMaterials().length && <Text style={styles.smallMuted}>په ټاکل شوي اصلي یا فرعي فولډر کې د انتخاب لپاره فایل نشته.</Text>}
                </View>
              )}
            </View>
            <Field textColor={settings.textColor} label="سرچینه او حواله (اختیاري)" value={formSource} onChangeText={setFormSource} placeholder="کتاب، ناشر، ویبپاڼه یا حواله" />
            <Field textColor={settings.textColor} label="د نشر / کارولو اجازه (اختیاري)" value={formPermission} onChangeText={setFormPermission} placeholder="اجازه، عامه ملکیت یا د جواز معلومات" />
            <Field textColor={settings.textColor} label="ژبه" value={formLanguage} onChangeText={setFormLanguage} placeholder="پښتو، عربي، اردو..." />
            <Field textColor={settings.textColor} label="مذهب (که اړوند وي)" value={formMadhhab} onChangeText={setFormMadhhab} placeholder="حنفي، مالکي، شافعي، حنبلي، مقارن" />
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د موادو ډول</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {['کتاب','درس','شرح','مقاله','فتوی','پوښتنه او ځواب','ازموینه','ویډیو','غږیز درس'].map(kind => (
                <TouchableOpacity key={kind} onPress={() => setFormResourceType(kind)} style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: formResourceType === kind ? COLORS.gold : COLORS.border, backgroundColor: formResourceType === kind ? COLORS.card2 : COLORS.card }}>
                  <Text style={{ color: COLORS.white }}>{kind}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د زده کړې کچه</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {LEARNING_LEVELS.map(level => (
                <TouchableOpacity key={level} onPress={() => setFormLevel(level)} style={{ paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, borderColor: formLevel === level ? COLORS.gold : COLORS.border, backgroundColor: formLevel === level ? COLORS.card2 : COLORS.card }}>
                  <Text style={{ color: COLORS.white }}>{level}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د فایلونو ټاکل")}</Text>

              <GoldButton
                title={quranMode ? "♫ څو قرآني آډیو فایلونه یوځای وټاکئ" : "♫ آډیو فایل وټاکئ"}
                secondary
                onPress={pickAudio}
              />

              {formAudioTracks.length > 0 ? (
                <View style={{ marginTop: 8, marginBottom: 10 }}>
                  <Text style={styles.fileSelected}>ټاکل شوي غږیز فایلونه: {formAudioTracks.length}</Text>
                  {formAudioTracks.map((track, index) => (
                    <View key={track.id} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border, flexWrap: 'wrap' }}>
                      <View style={{ flex: 1, minWidth: 150 }}>
                        <Text style={styles.smallMuted}>{index + 1}. اصلي فایل: {track.originalName || track.name} · {formatFileSize(track.size)}{track.durationSeconds ? ` · ${formatDuration(track.durationSeconds * 1000)}` : ''}</Text>
                        <TextInput value={track.name} onChangeText={value => renameFormAudioTrack(track.id, value)} placeholder="د درس/کلیپ نوم ولیکئ" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { marginTop: 5, paddingVertical: 6 }]} textAlign="right" />
                        <Text style={[styles.smallMuted, { marginTop: 4 }]}>د پښتو/عربي املا وړاندیز: {track.suggestedName || track.name}</Text>
                        <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', alignItems: 'center', marginTop: 5 }}>
                          <TouchableOpacity onPress={() => renameFormAudioTrack(track.id, track.suggestedName || track.name)} style={{ padding: 7, borderRadius: 8, backgroundColor: COLORS.card2, marginLeft: 6 }}><Text style={{ color: COLORS.gold, fontSize: 12 }}>وړاندیز وکاروه</Text></TouchableOpacity>
                          <TouchableOpacity onPress={() => confirmFormAudioTrackName(track.id)} style={{ padding: 7, borderRadius: 8, backgroundColor: track.nameApprovalStatus === 'approved' ? COLORS.green : COLORS.card2, marginLeft: 6 }}>
                            <Text style={{ color: COLORS.white, fontSize: 12 }}>{track.nameApprovalStatus === 'approved' ? '✓ نوم تایید شو' : 'نوم تایید کړه'}</Text>
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => pickFormAudioTrackCover(track.id)} style={{ padding: 7, borderRadius: 8, backgroundColor: COLORS.card2 }}>
                            <Text style={{ color: COLORS.gold, fontSize: 12 }}>د آډیو پوښ وټاکه</Text>
                          </TouchableOpacity>
                          {track.coverUri ? <Image source={{ uri: track.coverUri }} style={{ width: 42, height: 42, borderRadius: 6, marginRight: 6 }} /> : null}
                        </View>
                      </View>
                      <TouchableOpacity onPress={() => previewPickedAudioTrack(track)} style={{ padding: 8 }}><Ionicons name={formAudioPreviewId === track.id ? 'stop-circle' : 'play-circle'} size={24} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => moveFormAudioTrack(index, -1)} style={{ padding: 6 }}><Ionicons name="arrow-up" size={18} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => moveFormAudioTrack(index, 1)} style={{ padding: 6 }}><Ionicons name="arrow-down" size={18} color={COLORS.gold} /></TouchableOpacity>
                      <TouchableOpacity onPress={() => removeFormAudioTrack(track.id)} style={{ padding: 6 }}><Ionicons name="trash-outline" size={18} color={COLORS.red} /></TouchableOpacity>
                      {batchAudioAsLessons ? (() => {
                        const trackSection = track.batchSection || selectedSection;
                        const roots = getSectionFolders(trackSection);
                        const selectedRoot = roots.find(row => row.name === track.batchFolderParent);
                        const books = globalItems.filter(row => row.resourceType === 'arabicAcademicBook' && row.section === trackSection);
                        const scholars = [...new Set([...(scholarNames || []), formScholar].filter(Boolean))];
                        const patchTrack = patch => setFormAudioTracks(previous => previous.map(row => row.id === track.id ? { ...row, ...patch } : row));
                        return (
                          <View style={{ width: '100%', marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: COLORS.background2, borderWidth: 1, borderColor: COLORS.border }}>
                            <Text style={{ color: COLORS.gold, textAlign: 'right', fontWeight: 'bold' }}>د همدې درس ځانګړي ځای او معلومات</Text>
                            <Text style={styles.smallMuted}>علمي برخه</Text>
                            <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 5 }}>
                              {SECTIONS.map(sectionName => <TouchableOpacity key={sectionName} onPress={() => patchTrack({ batchSection: sectionName, batchFolderParent: '', batchFolder: '', batchBookId: '' })} style={{ padding: 6, borderRadius: 7, backgroundColor: trackSection === sectionName ? COLORS.green : COLORS.card, borderWidth: 1, borderColor: trackSection === sectionName ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{localizeAcademicName(sectionName, settings.language)}</Text></TouchableOpacity>)}
                            </View>
                            <Text style={[styles.smallMuted, { marginTop: 8 }]}>اصلي فولډر</Text>
                            <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 5 }}>
                              {roots.map(root => <TouchableOpacity key={root.name} onPress={() => patchTrack({ batchFolderParent: (root.children || []).length ? root.name : '', batchFolder: (root.children || []).length ? '' : root.name, batchBookId: '' })} style={{ padding: 7, borderRadius: 7, backgroundColor: (track.batchFolderParent === root.name || track.batchFolder === root.name) ? COLORS.green : COLORS.card, borderWidth: 1, borderColor: (track.batchFolderParent === root.name || track.batchFolder === root.name) ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{root.name}</Text></TouchableOpacity>)}
                            </View>
                            {!!selectedRoot?.children?.length && <>
                              <Text style={[styles.smallMuted, { marginTop: 8 }]}>فرعي فولډر</Text>
                              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 5 }}>
                                {selectedRoot.children.map(child => <TouchableOpacity key={child} onPress={() => patchTrack({ batchFolder: child })} style={{ padding: 7, borderRadius: 7, backgroundColor: track.batchFolder === child ? COLORS.green : COLORS.card, borderWidth: 1, borderColor: track.batchFolder === child ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{localizeAcademicName(child, settings.language)}</Text></TouchableOpacity>)}
                              </View>
                            </>}
                            <Text style={[styles.smallMuted, { marginTop: 8 }]}>عالم / شیخ</Text>
                            <TextInput value={track.batchScholar || formScholar || ''} onChangeText={value => patchTrack({ batchScholar: value })} placeholder="د عالم نوم ولیکئ یا لاندې نوم وټاکئ" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { marginBottom: 6, paddingVertical: 6 }]} textAlign="right" />
                            <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 5 }}>
                              {scholars.map(scholar => <TouchableOpacity key={scholar} onPress={() => patchTrack({ batchScholar: scholar })} style={{ padding: 7, borderRadius: 7, backgroundColor: (track.batchScholar || formScholar) === scholar ? COLORS.green : COLORS.card, borderWidth: 1, borderColor: (track.batchScholar || formScholar) === scholar ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{scholar}</Text></TouchableOpacity>)}
                            </View>
                            {(trackSection === 'قرآن کریم او علوم القرآن' || quranMode) && <View style={{ marginTop: 10, padding: 9, borderRadius: 9, backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.gold }}>
                              <Text style={{ color: COLORS.gold, textAlign: 'right', fontWeight: 'bold', marginBottom: 6 }}>د دې فایل سورت او آیت</Text>
                              <TextInput value={track.batchSurahSearch || ''} onChangeText={value => patchTrack({ batchSurahSearch: value })} placeholder="د سورت نوم یا شمېره ولټوئ؛ لکه البقرة یا 2" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { paddingVertical: 7, marginBottom: 6 }]} textAlign="right" />
                              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 5 }}>
                                {QURAN_SURAHS.filter(surah => {
                                  const query = String(track.batchSurahSearch || '').trim();
                                  return !query || String(surah.number).includes(query) || surah.name.includes(query);
                                }).slice(0, 12).map(surah => <TouchableOpacity key={surah.number} onPress={() => patchTrack({ batchSurahNumber: String(surah.number), batchSurahName: surah.name, batchSurahSearch: `${surah.number}. ${surah.name}` })} style={{ paddingVertical: 6, paddingHorizontal: 9, borderRadius: 7, backgroundColor: String(track.batchSurahNumber || '') === String(surah.number) ? COLORS.green : COLORS.background2, borderWidth: 1, borderColor: String(track.batchSurahNumber || '') === String(surah.number) ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{surah.number}. {surah.name}</Text></TouchableOpacity>)}
                              </View>
                              {!!track.batchSurahNumber && <Text style={[styles.fileSelected, { textAlign: 'right', marginTop: 5 }]}>ټاکل شوی سورت: {track.batchSurahName} ({track.batchSurahNumber})</Text>}
                              <TextInput value={track.batchAyah || ''} onChangeText={value => patchTrack({ batchAyah: value })} placeholder="آیت شمېره یا لړۍ؛ لکه 1-5 (اختیاري)" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { paddingVertical: 7, marginTop: 6 }]} textAlign="right" />
                            </View>}
                            <Text style={[styles.smallMuted, { marginTop: 8 }]}>کتاب (اختیاري)</Text>
                            <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 5 }}>
                              {books.map(book => <TouchableOpacity key={book.id} onPress={() => patchTrack({ batchBookId: book.id })} style={{ padding: 7, borderRadius: 7, backgroundColor: track.batchBookId === book.id ? COLORS.green : COLORS.card, borderWidth: 1, borderColor: track.batchBookId === book.id ? COLORS.gold : COLORS.border }}><Text style={{ color: COLORS.white, fontSize: 11 }}>{book.title}</Text></TouchableOpacity>)}
                            </View>
                            <TextInput value={track.batchBabName || ''} onChangeText={value => patchTrack({ batchBabName: value })} placeholder="باب / فصل (اختیاري)" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { marginTop: 7, paddingVertical: 6 }]} textAlign="right" />
                          </View>
                        );
                      })() : null}
                    </View>
                  ))}
                  <Text style={styles.smallMuted}>{batchAudioAsLessons ? 'د مستقلو درسونو حالت فعال دی: هر فایل به جلا درس شي.' : 'ټول فایلونه به په همدې یوه درس کې خوندي شي. ترتیب یې د غږیزو کلیپونو د لېست ترتیب دی.'}</Text>
                </View>
              ) : formAudio ? <Text style={styles.fileSelected}>{t("آډیو فایل انتخاب شو ✓")}</Text> : null}

              {formAudioTracks.length > 1 ? <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, marginTop: 4, borderTopWidth: 1, borderTopColor: COLORS.border }}>
                <View style={{ flex: 1 }}><Text style={{ color: COLORS.white, textAlign: 'right', fontWeight: 'bold' }}>هر آډیو د مستقل درس په توګه ثبتول</Text><Text style={styles.smallMuted}>فعال دی: هر فایل مستقل درس دی؛ د هر فایل نوم، عالم، سورت، آیت، فولډر او کتاب جلا ټاکلای شئ.</Text></View>
                <Switch value={batchAudioAsLessons} onValueChange={setBatchAudioAsLessons} trackColor={{ false: COLORS.border, true: COLORS.green }} thumbColor={batchAudioAsLessons ? COLORS.gold : '#EEE'} />
                {batchAudioAsLessons ? <TouchableOpacity onPress={() => setFormAudioTracks(previous => previous.map(track => ({ ...track, batchSection: selectedSection, batchFolderParent: formFolderParentChoice || '', batchFolder: selectedFolder || '', batchScholar: formScholar || '', batchSurahNumber: formSurah || '', batchSurahName: QURAN_SURAHS.find(row => String(row.number) === String(formSurah))?.name || '', batchSurahSearch: QURAN_SURAHS.find(row => String(row.number) === String(formSurah)) ? `${formSurah}. ${QURAN_SURAHS.find(row => String(row.number) === String(formSurah)).name}` : '', batchAyah: formAyah || '', batchBookId: '', batchBabName: '' })))} style={{ padding: 8, borderRadius: 8, backgroundColor: COLORS.card2, marginRight: 8 }}><Text style={{ color: COLORS.gold, fontSize: 11 }}>اوسنی ځای ټولو ته کاپي کړه</Text></TouchableOpacity> : null}
              </View> : null}

              <GoldButton
                title="▤ PDF کتاب وټاکئ"
                secondary
                onPress={pickPDF}
              />

              {formPDF ? (
                <View style={{ marginTop: 6 }}>
                  <Text style={styles.fileSelected}>{t("PDF فایل انتخاب شو ✓")} · {formatFileSize(formPDFSize)}</Text>
                  <TextInput value={formPDFName} onChangeText={setFormPDFName} placeholder="د PDF سم نوم ولیکئ" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { marginTop: 6 }]} textAlign="right" />
                  <Text style={styles.smallMuted}>د پښتو/عربي املا وړاندیز: {suggestCorrectedMediaFilename(formPDFName || 'کتاب').replace(/\.[^.]+$/, '')}</Text>
                  <TouchableOpacity onPress={() => setFormPDFName(suggestCorrectedMediaFilename(formPDFName || 'کتاب.pdf').replace(/\.[^.]+$/, ''))} style={{ alignSelf: 'flex-end', padding: 7, marginTop: 4, backgroundColor: COLORS.card2, borderRadius: 8 }}><Text style={{ color: COLORS.gold }}>وړاندیز وکاروه</Text></TouchableOpacity>
                  <TouchableOpacity onPress={pickFormPdfCover} style={{ alignSelf: 'flex-end', padding: 8, marginTop: 5, backgroundColor: COLORS.card2, borderRadius: 8 }}><Text style={{ color: COLORS.gold }}>د PDF پوښ عکس وټاکئ</Text></TouchableOpacity>
                  {formPDFCoverUri ? <Image source={{ uri: formPDFCoverUri }} style={{ width: 64, height: 64, borderRadius: 8, alignSelf: 'flex-end', marginTop: 5 }} /> : null}
                </View>
              ) : null}
              <GoldButton title="▣ اختیاري ویډیو وټاکئ" secondary onPress={pickVideo} />
              {formVideo ? <Text style={styles.fileSelected}>ویډیو انتخاب شوه ✓</Text> : <Text style={styles.smallMuted}>ویډیو هم اختیاري ده.</Text>}
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>د فرعي برخې د پیل نقطه (اختیاري)</Text>
              <SecondsPicker label={t("د آډیو د پیل وخت (اختیاري)")} value={formAudioStartSeconds} onChange={setFormAudioStartSeconds} maximum={24 * 60 * 60} />
              <SecondsPicker label={t("د آډیو د پای وخت (اختیاري)")} value={formAudioEndSeconds} onChange={setFormAudioEndSeconds} maximum={24 * 60 * 60} />
              <Field textColor={settings.textColor} label="د PDF د پیل مخ" value={formPdfPage} onChangeText={setFormPdfPage} placeholder="تش پرېښودل = له لومړي مخ څخه" keyboardType="numeric" />
              <Text style={styles.smallMuted}>دا دواړه اختیارونه اختیاري دي؛ که د آډیو پیل تش پرېږدئ، له صفره به شروع شي؛ که پای هم تش وي، تر طبیعي پای پورې به روان وي. د PDF پیل مخ او پای مخ هم اختیاري دي.</Text>
              <GoldButton title="＋ نور فایلونه یوځای وټاکئ (Word، PowerPoint، انځور، PDF، ویډیو...)" secondary onPress={pickLessonAttachments} />
              {formAttachments.length > 0 ? (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.fileSelected}>نور ټاکل شوي فایلونه: {formAttachments.length}</Text>
                  {formAttachments.map((file, index) => (
                    <View key={file.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 5 }}>
                      <Text style={[styles.smallMuted, { flex: 1 }]} numberOfLines={2}>{index + 1}. {file.approvedName || file.name} · {formatFileSize(file.size)}</Text>
                      <TouchableOpacity onPress={() => removeFormAttachment(file.id)} style={{ padding: 7 }}><Ionicons name="trash-outline" size={18} color={COLORS.red} /></TouchableOpacity>
                    </View>
                  ))}
                </View>
              ) : <Text style={styles.smallMuted}>اضافي اسناد او فایلونه هم په یوه ځل انتخابولای شې.</Text>}
            </View>

            {hasPermission('manageLibrary') && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>له ګډ علمي کتابتون څخه سرچینې ونښلوئ</Text>
              <Text style={styles.smallMuted}>لومړی علمي برخه، بیا فولډر او فرعي فولډر وټاکئ؛ تر ټاکلو مخکې د کتابتون ټول فایلونه نه ښکاري. اړوند فایل یوازې له همدې لارې لینک کېږي، کاپي نه جوړېږي او د هر درس لپاره یې خپله نقطه ساتل کېږي.</Text>
              <GoldButton title={showSharedBrowser ? 'د ګډ کتابتون انتخاب پټ کړه' : '📚 له ګډ کتابتون څخه انتخاب'} secondary onPress={() => { setShowSharedBrowser(v => !v); setSharedBrowserSection(''); setSharedBrowserFolder(''); setSharedBrowserSubfolder(''); }} />
              {showSharedBrowser && <View style={{ marginTop: 8 }}>
                <Text style={{ color: COLORS.gold, textAlign: 'right', marginBottom: 6 }}>۱ ـ علمي برخه وټاکئ</Text>
                <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap' }}>{SECTIONS.map(section => <TouchableOpacity key={section} onPress={() => { setSharedBrowserSection(section); setSharedBrowserFolder(''); setSharedBrowserSubfolder(''); }} style={{ padding: 8, margin: 3, borderRadius: 8, backgroundColor: sharedBrowserSection === section ? COLORS.green : COLORS.card2 }}><Text style={{ color: COLORS.white }}>{localizeAcademicName(section, settings.language)}</Text></TouchableOpacity>)}</View>
                {!!sharedBrowserSection && <>
                  <Text style={{ color: COLORS.gold, textAlign: 'right', marginVertical: 7 }}>۲ ـ فولډر وټاکئ</Text>
                  <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap' }}>{[...new Set(sharedResources.filter(r => r.section === sharedBrowserSection).map(r => r.folder || 'عمومي فایلونه'))].map(folder => <TouchableOpacity key={folder} onPress={() => { setSharedBrowserFolder(folder); setSharedBrowserSubfolder(''); }} style={{ padding: 8, margin: 3, borderRadius: 8, backgroundColor: sharedBrowserFolder === folder ? COLORS.green : COLORS.card2 }}><Text style={{ color: COLORS.white }}>{folder}</Text></TouchableOpacity>)}</View>
                </>}
                {!!sharedBrowserFolder && <>
                  <Text style={{ color: COLORS.gold, textAlign: 'right', marginVertical: 7 }}>۳ ـ فرعي فولډر وټاکئ</Text>
                  <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap' }}>{[...new Set(sharedResources.filter(r => r.section === sharedBrowserSection && (r.folder || 'عمومي فایلونه') === sharedBrowserFolder).map(r => r.subfolder || 'عمومي'))].map(subfolder => <TouchableOpacity key={subfolder} onPress={() => setSharedBrowserSubfolder(subfolder)} style={{ padding: 8, margin: 3, borderRadius: 8, backgroundColor: sharedBrowserSubfolder === subfolder ? COLORS.green : COLORS.card2 }}><Text style={{ color: COLORS.white }}>{subfolder}</Text></TouchableOpacity>)}</View>
                </>}
                {!!sharedBrowserSubfolder && <Text style={{ color: COLORS.gold, textAlign: 'right', marginVertical: 7 }}>۴ ـ فایلونه وټاکئ</Text>}
              </View>}
              {(showSharedBrowser && sharedBrowserSection && sharedBrowserFolder && sharedBrowserSubfolder ? sharedResources.filter(r => r.section === sharedBrowserSection && (r.folder || 'عمومي فایلونه') === sharedBrowserFolder && (r.subfolder || 'عمومي') === sharedBrowserSubfolder) : []).map(resource => <View key={resource.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                <TouchableOpacity onPress={() => toggleSharedResourceLink(resource.id)} style={{ flexDirection: 'row-reverse', alignItems: 'center' }}>
                  <Ionicons name={formSharedResourceIds.includes(resource.id) ? 'checkbox' : 'square-outline'} size={21} color={COLORS.gold} />
                  <View style={{ flex: 1, marginRight: 8 }}><Text style={{ color: COLORS.white, textAlign: 'right' }}>{resource.title}</Text><Text style={styles.smallMuted}>{resource.section}{resource.folder ? ` · ${resource.folder}` : ''}{resource.subfolder ? ` · ${resource.subfolder}` : ''} · {resource.kind === 'audio' ? 'آډیو' : resource.kind === 'pdf' ? 'PDF' : 'فایل'}</Text></View>
                </TouchableOpacity>
                {formSharedResourceIds.includes(resource.id) && <View style={{ marginTop: 7, paddingHorizontal: 8 }}>
                  <Field textColor={settings.textColor} label="په دې درس کې د فایل ښکاره نوم" value={formSharedResourceSettings[resource.id]?.displayTitle ?? resource.title} onChangeText={value => updateSharedResourceSetting(resource.id, 'displayTitle', value)} placeholder={resource.title} />
                  {resource.kind === 'audio' && <><SecondsPicker label="د آډیو پیل" value={formSharedResourceSettings[resource.id]?.audioStartSeconds ?? ''} onChange={value => updateSharedResourceSetting(resource.id, 'audioStartSeconds', value)} maximum={Math.max(0, Number(resource.durationSeconds || 86400))} /><SecondsPicker label="د آډیو پای (اختیاري)" value={formSharedResourceSettings[resource.id]?.audioEndSeconds ?? ''} onChange={value => updateSharedResourceSetting(resource.id, 'audioEndSeconds', value)} maximum={Math.max(0, Number(resource.durationSeconds || 86400))} /><GoldButton title="▶ ټاکل شوې برخه ازمایښتي واوره" secondary onPress={() => previewSharedAudio(resource, formSharedResourceSettings[resource.id] || {}, editingGlobalItemId || 'new-lesson-preview', formScholar)} /></>}
                  {resource.kind === 'pdf' && <><Field textColor={settings.textColor} label="د PDF د پیل مخ" value={formSharedResourceSettings[resource.id]?.pdfPage != null ? String(formSharedResourceSettings[resource.id].pdfPage) : ''} onChangeText={value => updateSharedResourceSetting(resource.id, 'pdfPage', value)} placeholder="لکه 25" keyboardType="number-pad" /><Field textColor={settings.textColor} label="د PDF د پای مخ (اختیاري)" value={formSharedResourceSettings[resource.id]?.pdfEndPage != null ? String(formSharedResourceSettings[resource.id].pdfEndPage) : ''} onChangeText={value => updateSharedResourceSetting(resource.id, 'pdfEndPage', value)} placeholder="لکه 40" keyboardType="number-pad" /></>}
                </View>}
              </View>)}
              {!sharedResources.length ? <Text style={styles.smallMuted}>په دې ټاکلې علمي برخه او فولډر کې فایل نشته؛ بله برخه یا فولډر وټاکئ، یا لومړی ګډ کتابتون ته فایل ورزیات کړئ.</Text> : null}
              <Text style={styles.smallMuted}>ټاکل شوي فایلونه: {formSharedResourceIds.length}</Text>
            </View>}
            <GoldButton
              title={editingGlobalItemId ? 'اصلاحات خوندي کړئ' : (generalMaterialsScope ? 'عمومي مواد خوندي کړئ' : t("درس خوندي کړئ"))}
              onPress={addGlobalItem}
            />
          </ScrollView>
        )}

        {/* ==================================================
            43 - د درس معلومات
        ================================================== */}

        {screen === 'itemDetails' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={selectedItem?.title || 'درس'}
              subtitle={selectedItem?.scholar || ''}
              onBack={goBack}
            />

            <View style={styles.detailCard}>
              <Text style={styles.detailTitle}>
                {selectedItem?.title}
              </Text>

              <Text style={styles.detailText}>
                {selectedItem?.description}
              </Text>

              <Text style={[styles.bodyText, { color: settings.textColor }]}>
                {selectedItem?.text}
              </Text>
              <Text style={styles.smallMuted}>علم: {selectedItem?.section || '—'} · فولډر: {selectedItem?.folder || '—'}</Text>
              {!!selectedItem?.language && <Text style={styles.smallMuted}>ژبه: {selectedItem.language}</Text>}
              {!!selectedItem?.madhhab && <Text style={styles.smallMuted}>مذهب: {selectedItem.madhhab}</Text>}
              {!!selectedItem?.resourceCategory && <Text style={styles.smallMuted}>ډول: {selectedItem.resourceCategory}</Text>}
              {!!selectedItem?.source && <Text style={styles.smallMuted}>سرچینه: {selectedItem.source}</Text>}
              {!!selectedItem?.permission && <Text style={styles.smallMuted}>اجازه: {selectedItem.permission}</Text>}
            </View>
            {/* د فایل لرونکي درس لپاره عمومي آیکنونه د فایل له نوم سره یوځای راځي؛ تش/تکراري جلا قطار نه جوړېږي. */}
            {!(selectedItem?.audioTracks?.length || selectedItem?.audio || selectedItem?.pdf || selectedItem?.video) ? (
              <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-around', gap: 8, paddingVertical: 7, marginBottom: 8, borderBottomWidth: 1, borderColor: COLORS.border }}>
                <TouchableOpacity onPress={() => shareLessonLink(selectedItem)} accessibilityLabel="د درس لینک شریکول" style={{ padding: 7 }}><Ionicons name="link-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                <TouchableOpacity onPress={() => shareText(selectedItem?.title, selectedItem?.text || selectedItem?.description)} accessibilityLabel="درس شریکول" style={{ padding: 7 }}><Ionicons name="share-social-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                <TouchableOpacity onPress={() => toggleFavorite(selectedItem)} accessibilityLabel="خوښې ته اضافه کول" style={{ padding: 7 }}><Ionicons name={isFavorite(selectedItem?.id) ? 'heart' : 'heart-outline'} size={21} color={COLORS.gold} /></TouchableOpacity>
                <TouchableOpacity onPress={() => Alert.alert('د درس معلومات', `${selectedItem?.title || 'درس'}\n${selectedItem?.scholar || ''}\n${selectedItem?.section || ''}\n${selectedItem?.folder || ''}`)} accessibilityLabel="د درس معلومات" style={{ padding: 7 }}><Ionicons name="information-circle-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
              </View>
            ) : null}

            {(selectedItem?.linkedAudioMaterialId || selectedItem?.linkedPdfMaterialId || selectedItem?.linkedGeneralMaterialId) ? (() => {
              const audioSourceId = selectedItem.linkedAudioMaterialId || selectedItem.linkedGeneralMaterialId || '';
              const pdfSourceId = selectedItem.linkedPdfMaterialId || selectedItem.linkedGeneralMaterialId || '';
              const audioSource = audioSourceId ? globalItems.find(row => row.id === audioSourceId) : null;
              const selectedAudioTrack = audioSource?.audioTracks?.find(track => track.id === selectedItem.linkedAudioTrackId) || null;
              const pdfSource = pdfSourceId ? globalItems.find(row => row.id === pdfSourceId) : null;
              return (
                <View style={{ marginBottom: 8, paddingVertical: 5 }}>
                  <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د درس تړلي عمومي مواد</Text>
                  {!!audioSourceId && audioSource && (
                    <View style={{ marginBottom: 5, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                      <Text style={styles.smallMuted}>♫ آډیو: {audioSource.title}{selectedAudioTrack ? ` · ${selectedAudioTrack.name || 'ټاکلی کلیپ'}` : ''} · {audioSource.generalScope === 'subfolder' ? 'فرعي فولډر' : 'اصلي فولډر'}</Text>
                      <GoldButton title="♫ ټاکلی آډیو واوره" onPress={() => startAudio({ ...audioSource, audio: selectedAudioTrack?.uri || audioSource.audio }, selectedItem.linkedAudioStartSeconds != null ? selectedItem.linkedAudioStartSeconds * 1000 : (audioSource.audioStartSeconds != null ? audioSource.audioStartSeconds * 1000 : 0))} />
                    </View>
                  )}
                  {!!audioSourceId && !audioSource && <Text style={styles.smallMuted}>د آډیو ټاکل شوې سرچینه ونه موندل شوه.</Text>}
                  {!!pdfSourceId && pdfSource && (
                    <View style={{ marginBottom: 5, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                      <Text style={styles.smallMuted}>▤ PDF: {pdfSource.title} · {pdfSource.generalScope === 'subfolder' ? 'فرعي فولډر' : 'اصلي فولډر'}</Text>
                      <GoldButton title="▤ ټاکلی PDF مخ پرانیزه" secondary onPress={() => openPdf(pdfSource, selectedItem.linkedPdfPage || pdfSource.pdfPage || 1)} />
                    </View>
                  )}
                  {!!pdfSourceId && !pdfSource && <Text style={styles.smallMuted}>د PDF ټاکل شوې سرچینه ونه موندل شوه.</Text>}
                  <Text style={styles.smallMuted}>آډیو او PDF جلا سرچینې لري؛ هر فایل یوازې یو ځل ساتل کېږي.</Text>
                </View>
              );
            })() : null}

            {((selectedItem?.linkedSharedResources || []).length > 0 || (selectedItem?.sharedResourceIds || []).length > 0) ? <View style={{ marginBottom: 8, paddingVertical: 5 }}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د دې درس اړوند فایلونه</Text>
              {(selectedItem.linkedSharedResources || []).length > 0
                ? selectedItem.linkedSharedResources.map((resource, index) => {
                    const setting = selectedItem.sharedResourceSettings?.[resource.id] || resource;
                    const title = resource.title || 'علمي فایل';
                    return <View key={`${resource.id || index}`} style={{ marginBottom: 9 }}>
                      <Text style={{ color: COLORS.white, textAlign: 'right' }}>{title}</Text>
                      <GoldButton title={resource.kind === 'audio' ? `▶ آډیو واوره${setting.audioStartSeconds != null ? ` له ${setting.audioStartSeconds} ثانیو` : ''}` : resource.kind === 'pdf' ? `▤ PDF ولوله${setting.pdfPage ? ` – مخ ${setting.pdfPage}${setting.pdfEndPage ? ` تر ${setting.pdfEndPage}` : ''}` : ''}` : 'فایل شریک کړه'} secondary onPress={() => resource.kind === 'audio'
                        ? startAudio({ id: `${selectedItem.id}::${resource.id}`, progressKey: `${selectedItem.id}::${resource.id}`, title, audio: resource.uri, section: selectedItem.section, scholar: selectedItem.scholar || '', audioStartSeconds: setting.audioStartSeconds, audioEndSeconds: setting.audioEndSeconds, stopAfterTrack: true }, Number(setting.audioStartSeconds || 0) * 1000)
                        : resource.kind === 'pdf'
                          ? openPdf({ id: `${selectedItem.id}::${resource.id}`, title, pdf: resource.uri, pdfPageStart: setting.pdfPage != null && setting.pdfPage !== '' ? Number(setting.pdfPage) : 1, pdfPageEnd: setting.pdfEndPage != null && setting.pdfEndPage !== '' ? Number(setting.pdfEndPage) : null }, setting.pdfPage || 1)
                          : shareFile(resource.uri, resource.mimeType || '*/*')} />
                    </View>;
                  })
                : (selectedItem.sharedResourceIds || []).map(id => {
                    const resource = sharedResources.find(row => row.id === id);
                    if (!resource) return <Text key={id} style={styles.smallMuted}>دا پخوانی تړلی فایل لا د دې موبایل په ګډ کتابتون کې نه موندل کېږي؛ اډمین دې درس بیا ثبت او تایید کړي.</Text>;
                    const setting = selectedItem.sharedResourceSettings?.[id] || {};
                    return <View key={id} style={{ marginBottom: 9 }}>
                      <Text style={{ color: COLORS.white, textAlign: 'right' }}>{setting.displayTitle || resource.title}</Text>
                      <GoldButton title={resource.kind === 'audio' ? '▶ آډیو واوره' : resource.kind === 'pdf' ? '▤ PDF ولوله' : 'فایل شریک کړه'} secondary onPress={() => resource.kind === 'audio' ? startAudio({ id: resource.id, title: setting.displayTitle || resource.title, audio: resource.uri, section: selectedItem.section, scholar: selectedItem.scholar || '', audioStartSeconds: setting.audioStartSeconds, audioEndSeconds: setting.audioEndSeconds, stopAfterTrack: true }, Number(setting.audioStartSeconds || 0) * 1000) : resource.kind === 'pdf' ? openPdf({ id: resource.id, title: setting.displayTitle || resource.title, pdf: resource.uri }, setting.pdfPage || 1) : shareFile(resource.uri, '*/*')} />
                    </View>;
                  })}
            </View> : null}

            {selectedItem?.resourceType === 'quran' ? (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د آیت اړوند PDF مخ</Text>
                <Field textColor={settings.textColor} label="د سورت شمېره" value={quranTargetSurah} onChangeText={setQuranTargetSurah} placeholder="لکه: 2" />
                <Field textColor={settings.textColor} label="د آیت شمېره ولیکئ" value={quranTargetAyah} onChangeText={setQuranTargetAyah} placeholder="لکه: 255" />
                <GoldButton title="د همدې آیت PDF مخ خلاص کړه" onPress={() => openQuranPdfAtAyah(selectedItem, quranTargetAyah, quranTargetSurah || selectedItem?.surah)} />
                {!!selectedItem?.audio && <GoldButton title="♫ د همدې آیت تفسیر له ټاکلي وخت څخه واوره" onPress={() => {
                  const startAt = findQuranAudioStart(selectedItem, quranTargetAyah, quranTargetSurah || selectedItem?.surah);
                  if (startAt === null) {
                    Alert.alert('د آډیو وخت نه دی ثبت شوی', 'د دې آیت لپاره د آډیو د پیل وخت نقشه نشته. اډمین باید د سورت، آیت او وخت نښه ثبت کړي.');
                    return;
                  }
                  startAudio(selectedItem, startAt);
                }} />}
                <Text style={styles.smallMuted}>د بشپړ کتاب د لوستلو تڼۍ هم لاندې شته. د آیت دقیق PDF مخ او د آډیو دقیق پیل یوازې هغه وخت کار کوي چې اډمین یې نقشه ثبت کړې وي.</Text>
              </View>
            ) : null}
            {Array.isArray(selectedItem?.audioTracks) && selectedItem.audioTracks.length > 0 ? (
              <View style={{ marginBottom: 8, paddingVertical: 5 }}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د دې درس غږیز فایلونه ({selectedItem.audioTracks.length})</Text>
                {selectedItem.audioTracks.map((track, index) => (
                  <View key={track.id || `${selectedItem.id}-audio-${index}`} style={{ paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                    <Text style={[styles.lessonTitle, { color: COLORS.white, textAlign: 'right' }]}>{index + 1}. {track.name || `غږیز فایل ${index + 1}`}</Text>
                    <Text style={[styles.smallMuted, { textAlign: 'right' }]}>{formatFileSize(track.size)}{track.durationSeconds ? ` · ${formatDuration(track.durationSeconds * 1000)}` : ''}</Text>
                    <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-around', gap: 6, marginTop: 5 }}>
                      <TouchableOpacity onPress={() => startAudio({ ...selectedItem, id: `${selectedItem.id}::${track.id || index}`, title: `${selectedItem.title} – ${track.name || `کلیپ ${index + 1}`}`, audio: track.uri })} accessibilityLabel="غږ واورئ" style={{ padding: 7 }}><Ionicons name="play-circle-outline" size={23} color={COLORS.gold} /></TouchableOpacity>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                        <TouchableOpacity onPress={() => downloadLessonAudioOffline({ ...selectedItem, audioTracks: [], audio: track.uri, title: track.name || selectedItem.title })} accessibilityLabel="غږ ډاونلوډ کړئ" style={{ padding: 7 }}><Ionicons name="download-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                        {offlineDownloadProgress?.mediaKey === getOfflineMediaKey(track.uri || '') && <Text style={{ color: COLORS.goldLight, fontSize: 9, fontWeight: '900' }}>{offlineDownloadProgress.percent ?? '…'}%</Text>}
                      </View>
                      <TouchableOpacity onPress={() => shareFile(track.uri, track.mimeType || 'audio/*')} accessibilityLabel="غږ شریک کړئ" style={{ padding: 7 }}><Ionicons name="share-social-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                      {index === 0 && <>
                        <TouchableOpacity onPress={() => shareLessonLink(selectedItem)} accessibilityLabel="د درس لینک شریکول" style={{ padding: 7 }}><Ionicons name="link-outline" size={20} color={COLORS.gold} /></TouchableOpacity>
                        <TouchableOpacity onPress={() => toggleFavorite(selectedItem)} accessibilityLabel="خوښې ته اضافه کړئ" style={{ padding: 7 }}><Ionicons name={isFavorite(selectedItem?.id) ? 'heart' : 'heart-outline'} size={20} color={COLORS.gold} /></TouchableOpacity>
                        <TouchableOpacity onPress={() => Alert.alert('د درس معلومات', `${selectedItem?.title || 'درس'}\n${selectedItem?.scholar || ''}\n${selectedItem?.section || ''}\n${selectedItem?.folder || ''}`)} accessibilityLabel="د درس معلومات" style={{ padding: 7 }}><Ionicons name="information-circle-outline" size={20} color={COLORS.gold} /></TouchableOpacity>
                      </>}
                      {hasPermission('editContent') && globalItems.some(row => row.id === selectedItem.id) ? <TouchableOpacity onPress={() => setFileNameEdit({ type: 'audio', fileId: track.id || String(index), value: track.name || '' })} accessibilityLabel="نوم بدلول" style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity> : null}
                      {hasPermission('deleteContent') && selectedItem.id && globalItems.some(row => row.id === selectedItem.id) ? <TouchableOpacity onPress={() => Alert.alert('کلیپ حذف', `«${track.name || 'غږیز کلیپ'}» حذف شي؟`, [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSavedAudioTrack(selectedItem, track.id) }])} accessibilityLabel="حذف" style={{ padding: 7 }}><Ionicons name="trash-outline" size={19} color={COLORS.red} /></TouchableOpacity> : null}
                    </View>
                  </View>
                ))}
                {hasPermission('editContent') && fileNameEdit?.type === 'audio' ? (
                  <View style={{ marginTop: 10, padding: 10, borderWidth: 1, borderColor: COLORS.gold, borderRadius: 10 }}>
                    <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د آډیو نوی ښکاره کېدونکی نوم</Text>
                    <Field textColor={settings.textColor} label="نوی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="سم او لنډ نوم ولیکئ" />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} />
                      <GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} />
                    </View>
                  </View>
                ) : null}
              </View>
            ) : selectedItem?.audio ? (
              <View style={{ marginBottom: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                <Text style={[styles.lessonTitle, { color: COLORS.white, textAlign: 'right' }]}>{selectedItem.audioDisplayName || selectedItem.audioName || selectedItem.title || 'غږیز فایل'}</Text>
                <Text style={[styles.smallMuted, { textAlign: 'right' }]}>{formatFileSize(selectedItem.audioSize)}{selectedItem.audioDurationSeconds ? ` · ${formatDuration(selectedItem.audioDurationSeconds * 1000)}` : ''}</Text>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-around', gap: 8, marginTop: 5 }}>
                  <TouchableOpacity onPress={() => startAudio(selectedItem, selectedItem.audioStartSeconds != null ? Number(selectedItem.audioStartSeconds) * 1000 : undefined)} accessibilityLabel="غږ واورئ" style={{ padding: 7 }}><Ionicons name="play-circle-outline" size={24} color={COLORS.gold} /></TouchableOpacity>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <TouchableOpacity onPress={() => downloadLessonAudioOffline(selectedItem)} accessibilityLabel="غږ ډاونلوډ کړئ" style={{ padding: 7 }}><Ionicons name="download-outline" size={22} color={COLORS.gold} /></TouchableOpacity>
                    {offlineDownloadProgress?.mediaKey === getOfflineMediaKey(selectedItem.audio || selectedItem.audioUrl || (selectedItem.audioMediaId ? `${MEDIA_WORKER_URL}/media/${encodeURIComponent(selectedItem.audioMediaId)}` : '')) && <Text style={{ color: COLORS.goldLight, fontSize: 9, fontWeight: '900' }}>{offlineDownloadProgress.percent ?? '…'}%</Text>}
                  </View>
                  <TouchableOpacity onPress={() => shareFile(selectedItem.audio, 'audio/*')} accessibilityLabel="غږ شریک کړئ" style={{ padding: 7 }}><Ionicons name="share-social-outline" size={22} color={COLORS.gold} /></TouchableOpacity>
                  <TouchableOpacity onPress={() => toggleFavorite(selectedItem)} accessibilityLabel="خوښې ته اضافه کړئ" style={{ padding: 7 }}><Ionicons name={isFavorite(selectedItem?.id) ? 'heart' : 'heart-outline'} size={22} color={COLORS.gold} /></TouchableOpacity>
                  <TouchableOpacity onPress={() => shareLessonLink(selectedItem)} accessibilityLabel="د درس لینک شریکول" style={{ padding: 7 }}><Ionicons name="link-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                  <TouchableOpacity onPress={() => Alert.alert('د درس معلومات', `${selectedItem?.title || 'درس'}\n${selectedItem?.scholar || ''}\n${selectedItem?.section || ''}\n${selectedItem?.folder || ''}`)} accessibilityLabel="د درس معلومات" style={{ padding: 7 }}><Ionicons name="information-circle-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                </View>
              </View>
            ) : null}

            {selectedItem?.pdf ? (
              <View style={{ marginBottom: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                <Text style={[styles.lessonTitle, { color: COLORS.white, textAlign: 'right' }]}>{selectedItem.pdfDisplayName || selectedItem.pdfOriginalName || 'PDF فایل'}</Text>
                <Text style={[styles.smallMuted, { textAlign: 'right' }]}>{formatFileSize(selectedItem.pdfSize)}</Text>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-around', gap: 8, marginTop: 5 }}>
                  <TouchableOpacity onPress={() => openPdf(selectedItem, selectedItem.pdfPage || 1)} accessibilityLabel="PDF پرانیزئ" style={{ padding: 7 }}><Ionicons name="eye-outline" size={22} color={COLORS.gold} /></TouchableOpacity>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                    <TouchableOpacity onPress={() => downloadLessonPdfOffline(selectedItem)} accessibilityLabel="PDF ډاونلوډ کړئ" style={{ padding: 7 }}><Ionicons name="download-outline" size={22} color={COLORS.gold} /></TouchableOpacity>
                    {offlineDownloadProgress?.mediaKey === getOfflineMediaKey(selectedItem.remotePdfUri || selectedItem.pdf || selectedItem.pdfUrl || '') && <Text style={{ color: COLORS.goldLight, fontSize: 9, fontWeight: '900' }}>{offlineDownloadProgress.percent ?? '…'}%</Text>}
                  </View>
                  <TouchableOpacity onPress={() => shareFile(selectedItem.pdf, 'application/pdf')} accessibilityLabel="PDF شریک کړئ" style={{ padding: 7 }}><Ionicons name="share-social-outline" size={22} color={COLORS.gold} /></TouchableOpacity>
                  {!selectedItem?.audio && !selectedItem?.audioTracks?.length && <>
                    <TouchableOpacity onPress={() => toggleFavorite(selectedItem)} accessibilityLabel="خوښې ته اضافه کړئ" style={{ padding: 7 }}><Ionicons name={isFavorite(selectedItem?.id) ? 'heart' : 'heart-outline'} size={22} color={COLORS.gold} /></TouchableOpacity>
                    <TouchableOpacity onPress={() => shareLessonLink(selectedItem)} accessibilityLabel="د درس لینک شریکول" style={{ padding: 7 }}><Ionicons name="link-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                    <TouchableOpacity onPress={() => Alert.alert('د درس معلومات', `${selectedItem?.title || 'درس'}\n${selectedItem?.scholar || ''}\n${selectedItem?.section || ''}\n${selectedItem?.folder || ''}`)} accessibilityLabel="د درس معلومات" style={{ padding: 7 }}><Ionicons name="information-circle-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                  </>}
                  {hasPermission('editContent') && globalItems.some(row => row.id === selectedItem.id) ? <TouchableOpacity onPress={() => setFileNameEdit({ type: 'pdf', fileId: 'pdf', value: selectedItem.pdfDisplayName || selectedItem.pdfOriginalName || 'PDF فایل' })} accessibilityLabel="د PDF نوم بدلول" style={{ padding: 7 }}><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity> : null}
                </View>
                {hasPermission('editContent') && fileNameEdit?.type === 'pdf' ? (
                  <View style={{ marginTop: 8 }}>
                    <Field textColor={settings.textColor} label="د PDF نوی ښکاره کېدونکی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="سم نوم ولیکئ" />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} />
                      <GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} />
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
            {selectedItem?.video ? (
              <View style={{ paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                <Text style={[styles.lessonTitle, { color: COLORS.white, textAlign: 'right' }]}>{selectedItem.videoDisplayName || 'ویډیويي فایل'}</Text>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-around' }}>
                  <TouchableOpacity onPress={() => shareFile(selectedItem.video, 'video/*')} accessibilityLabel="ویډیو شریکول" style={{ padding: 7 }}><Ionicons name="share-social-outline" size={22} color={COLORS.gold} /></TouchableOpacity>
                  {!selectedItem?.audio && !selectedItem?.audioTracks?.length && !selectedItem?.pdf && <>
                    <TouchableOpacity onPress={() => toggleFavorite(selectedItem)} accessibilityLabel="خوښې ته اضافه کول" style={{ padding: 7 }}><Ionicons name={isFavorite(selectedItem?.id) ? 'heart' : 'heart-outline'} size={22} color={COLORS.gold} /></TouchableOpacity>
                    <TouchableOpacity onPress={() => shareLessonLink(selectedItem)} accessibilityLabel="د درس لینک شریکول" style={{ padding: 7 }}><Ionicons name="link-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                    <TouchableOpacity onPress={() => Alert.alert('د درس معلومات', `${selectedItem?.title || 'درس'}\n${selectedItem?.scholar || ''}\n${selectedItem?.section || ''}\n${selectedItem?.folder || ''}`)} accessibilityLabel="د درس معلومات" style={{ padding: 7 }}><Ionicons name="information-circle-outline" size={21} color={COLORS.gold} /></TouchableOpacity>
                  </>}
                </View>
              </View>
            ) : null}

            {Array.isArray(selectedItem?.attachments) && selectedItem.attachments.length > 0 ? (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>نور ضمیمه شوي فایلونه ({selectedItem.attachments.length})</Text>
                {selectedItem.attachments.map((file, index) => (
                  <View key={file.id || index} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                    <Text style={[styles.lessonTitle, { color: COLORS.white }]}>{index + 1}. {file.name}</Text>
                    <Text style={styles.smallMuted}>{file.size ? `${(file.size / (1024 * 1024)).toFixed(2)} MB` : (file.mimeType || 'فایل')}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
                      <GoldButton title="شریکول" secondary onPress={() => shareFile(file.uri, file.mimeType)} />
                      {hasPermission('editContent') && globalItems.some(row => row.id === selectedItem.id) ? <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'attachment', fileId: file.id || String(index), value: file.name || '' })} /> : null}
                      {hasPermission('deleteContent') && globalItems.some(row => row.id === selectedItem.id) ? <GoldButton title="حذف" secondary onPress={() => Alert.alert('فایل حذف', `«${file.name}» حذف شي؟`, [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSavedAttachment(selectedItem, file.id) }])} /> : null}
                    </View>
                    {hasPermission('editContent') && fileNameEdit?.type === 'attachment' && fileNameEdit.fileId === (file.id || String(index)) ? (
                      <View style={{ marginTop: 8 }}>
                        <Field textColor={settings.textColor} label="د فایل نوی ښکاره کېدونکی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="سم نوم ولیکئ" />
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} />
                          <GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} />
                        </View>
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}

            {hasPermission('editContent') && selectedItem?.id && globalItems.some(row => row.id === selectedItem.id) && <GoldButton title="✎ دا مواد اصلاح / نوي کړئ" secondary onPress={() => openEditGlobalItem(selectedItem)} />}


          </ScrollView>
        )}

        {/* ==================================================
            44 - نوټونه
        ================================================== */}

        {screen === 'notes' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title="زما نوټونه"
              subtitle="شخصي یادښتونه"
              onBack={goBack}
            />

            <View style={styles.bookmarkToolsRow}>
              <TouchableOpacity style={styles.bookmarkTool} onPress={() => setScreen('audioMarks')}>
                <Text style={styles.bookmarkToolTitle}>{t("♫ د آډیو نښې (")}{audioMarks.length})</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.bookmarkTool} onPress={() => setScreen('pdfMarks')}>
                <Text style={styles.bookmarkToolTitle}>{t("▤ د کتاب نښې (")}{pdfMarks.length})</Text>
              </TouchableOpacity>
            </View>
            <GoldButton title={backupBusy ? "مهرباني وکړئ انتظار..." : "⬆ بشپړ ZIP بیک‌اپ صادرول"} secondary onPress={exportManualBackup} />
            <GoldButton title={backupBusy ? "مهرباني وکړئ انتظار..." : "⬇ بشپړ ZIP بیک‌اپ بېرته راوستل"} secondary onPress={importManualBackup} />

            <GoldButton
              title="＋ نوی نوټ"
              onPress={openNewNote}
            />

            <Field textColor={settings.textColor}
              label={t("د نوټونو لټون")}
              value={noteSearch}
              onChangeText={setNoteSearch}
              placeholder={t("نوټ ولټوئ")}
            />

            {notes
              .filter(note =>
                `${note.title} ${note.text}`
                  .toLowerCase()
                  .includes(noteSearch.toLowerCase())
              )
              .map(note => (
                <View
                  key={note.id}
                  style={styles.lessonCard}
                >
                  <TouchableOpacity
                    style={styles.flexText}
                    onPress={() => openNote(note)}
                  >
                    <Text style={styles.lessonTitle}>
                      {note.title}
                    </Text>

                    <Text style={styles.smallMuted}>
                      {note.text}
                    </Text>
                  </TouchableOpacity>

                  <View style={{ alignItems: 'center', gap: 8 }}>
                    <TouchableOpacity onPress={() => openNote(note)}>
                      <Text style={styles.bookmarkOpenText}>✎ سمون</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => deleteNote(note.id)}>
                      <Text style={styles.deleteIcon}>{t("حذف")}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
          </ScrollView>
        )}

        {/* ==================================================
            د آډیو پلیر سکرین
        ================================================== */}
        {screen === 'audioPlayer' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={t("د بیان اورېدل")} subtitle={audioItemRef.current?.scholar || 'آډیو پلیر'} onBack={goBack} />
            <View style={[styles.audioPlayerCard, { backgroundColor: homeDesign.audioPlayerBackground, borderColor: homeDesign.audioPlayerBorderColor }] }>
              <View style={{ width: 220, height: 220, alignSelf: 'center', borderRadius: 18, marginBottom: 16, overflow: 'hidden', backgroundColor: settings.audioCoverBackground || '#123D2A', borderWidth: 2, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}>
                {(audioItemRef.current?.audioCoverUri || settings.audioCoverImageUri) ? <Image source={{ uri: audioItemRef.current?.audioCoverUri || settings.audioCoverImageUri }} style={{ position: 'absolute', width: '100%', height: '100%' }} resizeMode="cover" /> : null}
                <Text style={{ color: settings.audioCoverTextColor || COLORS.gold, fontSize: 22, fontWeight: 'bold', textAlign: 'center', paddingHorizontal: 12 }}>{settings.audioCoverText || 'میراث اسلام'}</Text>
                <Text style={{ color: settings.audioCoverTextColor || COLORS.gold, fontSize: 12, textAlign: 'center', paddingHorizontal: 12, marginTop: 9 }}>{settings.audioCoverSubtitle || ''}</Text>
              </View>
              <Text style={[styles.audioPlayerTitle, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>{audioItemRef.current?.title || selectedItem?.title || 'بیان'}</Text>
              <Text style={[styles.audioPlayerMeta, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>{audioItemRef.current?.scholar || ''}</Text>
              <TouchableOpacity
                activeOpacity={1}
                onLayout={event => setAudioTrackWidth(Math.max(1, event.nativeEvent.layout.width))}
                onPress={event => seekAudioToFraction(event.nativeEvent.locationX / audioTrackWidth)}
                style={[styles.audioProgressTrack, { backgroundColor: `${homeDesign.audioPlayerIconColor}44`, borderColor: homeDesign.audioPlayerBorderColor }]}
              >
                <View style={[styles.audioProgressFill, { backgroundColor: homeDesign.audioPlayerIconColor, width: `${audioStatus.durationMillis ? Math.min(100, audioStatus.positionMillis / audioStatus.durationMillis * 100) : 0}%` }]} />
              </TouchableOpacity>
              <View style={styles.audioTimeRow}>
                <Text style={[styles.audioTime, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>{formatDuration(audioStatus.positionMillis)}</Text>
                <Text style={[styles.audioTime, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>{formatDuration(audioStatus.durationMillis)}</Text>
              </View>
              <View style={styles.audioControlsRow}>
                <TouchableOpacity style={[styles.audioSmallControl, { borderColor: homeDesign.audioPlayerBorderColor }]} onPress={() => playNextAudio(true)}><Text style={[styles.audioControlText, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>|◀</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.audioSmallControl, { borderColor: homeDesign.audioPlayerBorderColor }]} onPress={() => seekAudio(-15000)}><Text style={[styles.audioControlText, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>↶ 15</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.audioPlayButton, { backgroundColor: homeDesign.audioPlayerIconColor }]} onPress={toggleAudioPlayback}><Text style={[styles.audioPlayText, { color: homeDesign.audioPlayerBackground }]}>{audioStatus.isPlaying ? 'Ⅱ' : '▶'}</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.audioSmallControl, { borderColor: homeDesign.audioPlayerBorderColor }]} onPress={() => seekAudio(15000)}><Text style={[styles.audioControlText, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>15 ↷</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.audioSmallControl, { borderColor: homeDesign.audioPlayerBorderColor }]} onPress={() => playNextAudio(false)}><Text style={[styles.audioControlText, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily }]}>▶|</Text></TouchableOpacity>
              </View>
              <View style={styles.audioRateRow}>
                {[0.75, 1, 1.25, 1.5, 2].map(rate => (
                  <TouchableOpacity key={rate} style={[styles.audioRateButton, { borderColor: homeDesign.audioPlayerBorderColor }, audioStatus.rate === rate && styles.audioRateActive]} onPress={() => changeAudioRate(rate)}>
                    <Text style={[styles.audioRateText, { color: homeDesign.audioPlayerTextColor }]}>{rate}x</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <GoldButton title="⬇ دا آډیو د افلاین اورېدو لپاره ډاونلوډ کړه" secondary onPress={downloadCurrentAudioOffline} />
            <View style={[styles.bookmarkCard, { marginTop: 10 }]}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د آډیو پرمختللي امکانات</Text>
              <Text style={styles.smallMuted}>د تکرار لپاره لومړی A او بیا B وټاکئ.</Text>
              <View style={{ flexDirection: 'row-reverse', gap: 8, marginTop: 10 }}>
                <TouchableOpacity style={styles.audioFeatureButton} onPress={() => setAudioLoopPoint('start')}><Text style={styles.audioFeatureButtonText}>A · پیل ټکی</Text><Text style={styles.audioFeatureTime}>{audioLoopRange.startMillis == null ? 'نه دی ټاکل شوی' : formatDuration(audioLoopRange.startMillis)}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.audioFeatureButton} onPress={() => setAudioLoopPoint('end')}><Text style={styles.audioFeatureButtonText}>B · پای ټکی</Text><Text style={styles.audioFeatureTime}>{audioLoopRange.endMillis == null ? 'نه دی ټاکل شوی' : formatDuration(audioLoopRange.endMillis)}</Text></TouchableOpacity>
              </View>
              <View style={{ flexDirection: 'row-reverse', gap: 8, marginTop: 8 }}>
                <GoldButton title={audioLoopRange.enabled ? 'A-B تکرار فعال دی' : 'A-B تکرار فعال کړه'} secondary onPress={() => { if (audioLoopRange.startMillis != null && audioLoopRange.endMillis != null && audioLoopRange.endMillis > audioLoopRange.startMillis) { const next = { ...audioLoopRange, enabled: true }; audioLoopRef.current = next; setAudioLoopRange(next); audioSoundRef.current?.seekTo(next.startMillis / 1000); } else Alert.alert('A-B تکرار', 'د A او B دواړه نقطې وټاکئ.'); }} />
                <GoldButton title="پاکول" secondary onPress={clearAudioLoop} />
              </View>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', justifyContent: 'space-between', gap: 7, marginTop: 10 }}>
                {[
                  { icon: '⏱', label: 'د خوب ټایمر', action: openSleepTimer },
                  { icon: '＋', label: 'Playlist ته زیاتول', action: addCurrentAudioToPlaylist },
                  { icon: '♫', label: `زما لېست (${audioPlaylist.length})`, action: showAudioPlaylist },
                  { icon: '↗', label: 'دا ځای شریکول', action: shareAudioTimestamp },
                  { icon: '🔗', label: 'د A-B لینک', action: shareAudioRange },
                  { icon: '★', label: 'خوندي نښې', action: () => setScreen('audioMarks') }
                ].map((feature, index) => (
                  <TouchableOpacity key={index} onPress={feature.action} style={[styles.audioFeatureChip, { backgroundColor: homeDesign.audioPlayerBackground, borderColor: homeDesign.audioPlayerBorderColor, width: '31.5%', minHeight: 54, paddingVertical: 7, paddingHorizontal: 4, justifyContent: 'center', alignItems: 'center' }]}>
                    <Text style={{ color: homeDesign.audioPlayerIconColor, fontSize: 17, marginBottom: 2 }}>{feature.icon}</Text>
                    <Text style={[styles.audioFeatureButtonText, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily, textAlign: 'center', fontSize: 10 }]} numberOfLines={2}>{feature.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={{ marginTop: 12, padding: 10, borderRadius: 11, borderWidth: 1, borderColor: COLORS.border, backgroundColor: 'rgba(0,0,0,0.10)' }}>
                <Text style={[styles.audioFeatureButtonText, { color: homeDesign.audioPlayerTextColor, fontFamily: homeDesign.audioPlayerFontFamily, textAlign: 'right', marginBottom: 7 }]}>◷ د بیان د پیل نېټه او وخت وټاکئ</Text>
                <View style={{ flexDirection: 'row-reverse', gap: 7 }}>
                  <TouchableOpacity onPress={openAudioSchedulePicker} style={[styles.bookmarkInput, { flex: 1, minHeight: 43, justifyContent: 'center', alignItems: 'center' }]}>
                    <Text style={{ color: audioScheduleDate ? COLORS.white : COLORS.muted, fontSize: 12 }}>▦ {audioScheduleDate || 'نېټه وټاکئ'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { openAudioSchedulePicker(); setAudioPickerTab('time'); }} style={[styles.bookmarkInput, { flex: 0.75, minHeight: 43, justifyContent: 'center', alignItems: 'center' }]}>
                    <Text style={{ color: audioScheduleTime ? COLORS.white : COLORS.muted, fontSize: 12 }}>◷ {audioScheduleTime || 'وخت وټاکئ'}</Text>
                  </TouchableOpacity>
                </View>
                <NativeTextInput value={audioScheduleLabel} onChangeText={setAudioScheduleLabel} placeholder="د مهالویش نوم (اختیاري)" placeholderTextColor={COLORS.muted} style={[styles.bookmarkInput, { minHeight: 38, marginTop: 6, textAlign: 'right', fontSize: 12 }]} />
                <GoldButton title="◷ د بیان وخت ثبت کړه" secondary onPress={scheduleCurrentAudioStart} />
                {!!audioScheduleNotice && <Text style={[styles.smallMuted, { textAlign: 'right', marginTop: 5 }]}>{audioScheduleNotice}</Text>}
              </View>
              <Modal visible={audioPickerVisible} transparent animationType="fade" onRequestClose={() => setAudioPickerVisible(false)}>
                <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'center', padding: 18 }}>
                  <View style={{ backgroundColor: COLORS.background2, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 18, padding: 15 }}>
                    <Text style={{ color: COLORS.gold, fontSize: 17, fontWeight: 'bold', textAlign: 'center', marginBottom: 12 }}>د بیان د پیل نېټه او وخت</Text>
                    <View style={{ flexDirection: 'row-reverse', gap: 8, marginBottom: 12 }}>
                      <TouchableOpacity onPress={() => setAudioPickerTab('date')} style={{ flex: 1, padding: 10, borderRadius: 9, backgroundColor: audioPickerTab === 'date' ? COLORS.green : COLORS.card, alignItems: 'center' }}><Text style={{ color: COLORS.white }}>نېټه</Text></TouchableOpacity>
                      <TouchableOpacity onPress={() => setAudioPickerTab('time')} style={{ flex: 1, padding: 10, borderRadius: 9, backgroundColor: audioPickerTab === 'time' ? COLORS.green : COLORS.card, alignItems: 'center' }}><Text style={{ color: COLORS.white }}>وخت</Text></TouchableOpacity>
                    </View>
                    {audioPickerTab === 'date' ? (
                      <View>
                        <View style={{ flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                          <TouchableOpacity onPress={() => setAudioPickerMonth(new Date(audioPickerMonth.getFullYear(), audioPickerMonth.getMonth()+1, 1))} style={{ padding: 8 }}><Text style={{ color: COLORS.gold, fontSize: 18 }}>‹</Text></TouchableOpacity>
                          <Text style={{ color: COLORS.white, fontWeight: 'bold' }}>{audioPickerMonth.toLocaleDateString('ps-AF', { year: 'numeric', month: 'long' })}</Text>
                          <TouchableOpacity onPress={() => setAudioPickerMonth(new Date(audioPickerMonth.getFullYear(), audioPickerMonth.getMonth()-1, 1))} style={{ padding: 8 }}><Text style={{ color: COLORS.gold, fontSize: 18 }}>›</Text></TouchableOpacity>
                        </View>
                        <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap' }}>
                          {['ش','ی','د','س','چ','پ','ج'].map((day, i) => <View key={`wd-${i}`} style={{ width: '14.28%', alignItems: 'center', paddingVertical: 6 }}><Text style={{ color: COLORS.gold, fontSize: 11 }}>{day}</Text></View>)}
                          {Array.from({ length: new Date(audioPickerMonth.getFullYear(), audioPickerMonth.getMonth(), 1).getDay() }, (_, i) => <View key={`blank-${i}`} style={{ width: '14.28%', height: 38 }} />)}
                          {Array.from({ length: new Date(audioPickerMonth.getFullYear(), audioPickerMonth.getMonth()+1, 0).getDate() }, (_, i) => i+1).map(day => <TouchableOpacity key={day} onPress={() => setAudioPickerSelectedDay(day)} style={{ width: '14.28%', height: 38, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: audioPickerSelectedDay === day ? COLORS.gold : 'transparent', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: audioPickerSelectedDay === day ? COLORS.black : COLORS.white, fontWeight: audioPickerSelectedDay === day ? 'bold' : 'normal' }}>{day}</Text></View></TouchableOpacity>)}
                        </View>
                        <TouchableOpacity onPress={confirmAudioScheduleDate} style={{ marginTop: 12, backgroundColor: COLORS.gold, padding: 12, borderRadius: 10, alignItems: 'center' }}><Text style={{ color: COLORS.black, fontWeight: 'bold' }}>دا نېټه وټاکه</Text></TouchableOpacity>
                      </View>
                    ) : (
                      <View style={{ alignItems: 'center', paddingVertical: 16 }}>
                        <Text style={{ color: COLORS.muted, marginBottom: 12 }}>ساعت او دقیقې وټاکئ</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 }}>
                          <View style={{ alignItems: 'center', gap: 10 }}>
                            <TouchableOpacity onPress={() => setAudioPickerHour(v => (v+1)%24)}><Text style={{ color: COLORS.gold, fontSize: 28 }}>＋</Text></TouchableOpacity>
                            <Text style={{ color: COLORS.white, fontSize: 36, fontWeight: 'bold' }}>{String(audioPickerHour).padStart(2,'0')}</Text>
                            <TouchableOpacity onPress={() => setAudioPickerHour(v => (v+23)%24)}><Text style={{ color: COLORS.gold, fontSize: 28 }}>－</Text></TouchableOpacity>
                            <Text style={{ color: COLORS.muted, fontSize: 11 }}>ساعت</Text>
                          </View>
                          <Text style={{ color: COLORS.gold, fontSize: 30 }}>:</Text>
                          <View style={{ alignItems: 'center', gap: 10 }}>
                            <TouchableOpacity onPress={() => setAudioPickerMinute(v => (v+1)%60)}><Text style={{ color: COLORS.gold, fontSize: 28 }}>＋</Text></TouchableOpacity>
                            <Text style={{ color: COLORS.white, fontSize: 36, fontWeight: 'bold' }}>{String(audioPickerMinute).padStart(2,'0')}</Text>
                            <TouchableOpacity onPress={() => setAudioPickerMinute(v => (v+59)%60)}><Text style={{ color: COLORS.gold, fontSize: 28 }}>－</Text></TouchableOpacity>
                            <Text style={{ color: COLORS.muted, fontSize: 11 }}>دقیقې</Text>
                          </View>
                        </View>
                        <TouchableOpacity onPress={() => { setAudioScheduleTime(`${String(audioPickerHour).padStart(2,'0')}:${String(audioPickerMinute).padStart(2,'0')}`); setAudioPickerVisible(false); }} style={{ marginTop: 16, backgroundColor: COLORS.gold, padding: 12, borderRadius: 10, width: '100%', alignItems: 'center' }}><Text style={{ color: COLORS.black, fontWeight: 'bold' }}>دا وخت وټاکه</Text></TouchableOpacity>
                      </View>
                    )}
                    <TouchableOpacity onPress={() => setAudioPickerVisible(false)} style={{ padding: 10, alignItems: 'center', marginTop: 5 }}><Text style={{ color: COLORS.muted }}>بندول</Text></TouchableOpacity>
                  </View>
                </View>
              </Modal>
              {!!sleepTimerLabel && <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}><Text style={styles.bookmarkPosition}>فعال ټایمر: {sleepTimerLabel}</Text><TouchableOpacity onPress={clearSleepTimer}><Text style={styles.audioFeatureButtonText}>ټایمر لغوه</Text></TouchableOpacity></View>}
            </View>
            {!!audioHistory.length && <View style={[styles.bookmarkCard, { marginTop: 0 }]}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>وروستي اورېدلي درسونه</Text>{audioHistory.slice(0, 3).map(row => <TouchableOpacity key={row.id} onPress={() => { const item = globalItems.find(value => String(value.id) === row.id) || row; startAudio(item, row.lastPositionMillis || 0); }} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border }}><Text style={styles.lessonTitle}>{row.title}</Text><Text style={styles.smallMuted}>وروستی ځای: {formatDuration(row.lastPositionMillis || 0)}</Text></TouchableOpacity>)}</View>}
            <View style={styles.bookmarkCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("دا ځای نښه او یادښت کړه")}</Text>
              <Text style={styles.bookmarkPosition}>{t("اوسنی وخت:")}{formatDuration(audioStatus.positionMillis)}</Text>
              <Text style={styles.smallMuted}>لومړی د غږ په کرښه کې مطلوب وخت وټاکئ. که غواړئ، لاندې نوم یا یادښت ولیکئ؛ که تش یې پرېږدئ، د بیان نوم او وخت به په اتومات ډول د نښې نوم شي.</Text>
              <Field textColor={settings.textColor} label="د نښې نوم یا شخصي یادښت (اختیاري)" value={audioBookmarkText} onChangeText={setAudioBookmarkText} placeholder="دلته خپل وضاحت ولیکئ..." multiline />
              <GoldButton title="★ ټاکل شوې نقطه خوندي کړه" onPress={saveAudioBookmark} />
            </View>
            <GoldButton title={`د دې بیان ټولې نښې (${audioMarks.filter(mark => mark.resourceId === audioItemRef.current?.id).length})`} secondary onPress={() => setScreen('audioMarks')} />
          </ScrollView>
        )}

        {screen === 'bookmarkEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="د نښې نوم او لیکنه سمول" subtitle="د خوندي شوې آډیو یا PDF نښې معلومات بدل کړئ" onBack={goBack} />
            <Field textColor={settings.textColor} label="د نښې نوم" value={bookmarkEditor.title} onChangeText={value => setBookmarkEditor(old => ({ ...old, title: value }))} placeholder="د بیان یا موضوع نوم" />
            <Field textColor={settings.textColor} label="شخصي لیکنه / وضاحت" value={bookmarkEditor.note} onChangeText={value => setBookmarkEditor(old => ({ ...old, note: value }))} placeholder="خپل وضاحت ولیکئ (اختیاري)" multiline />
            <GoldButton title="بدلونونه خوندي کړه" onPress={saveBookmarkEditor} />
          </ScrollView>
        )}

        {/* د PDF لوستلو سکرین */}
        {screen === 'pdfReader' && (
          <View style={styles.pdfScreen}>
            <View style={styles.pdfHeader}>
              <TouchableOpacity onPress={goBack} style={styles.pdfHeaderButton}><Text style={styles.pdfHeaderButtonText}>→ شاته</Text></TouchableOpacity>
              <Text numberOfLines={1} style={styles.pdfHeaderTitle}>{selectedItem?.title || 'کتاب'}</Text>
              <Text style={styles.pdfPageCounter}>{pdfCurrentPage}{selectedItem?.pdfPageEnd ? `–${selectedItem.pdfPageEnd}` : ''}/{pdfTotalPages || '—'}</Text>
            </View>
            <TouchableOpacity style={{ paddingVertical: 7, alignItems: 'center', backgroundColor: COLORS.card }} onPress={downloadSelectedPdfOffline}>
              <Text style={{ color: COLORS.goldLight, fontWeight: 'bold' }}>⬇ PDF د افلاین لوستلو لپاره ډاونلوډ کړه</Text>
            </TouchableOpacity>
            <View style={styles.pdfViewerWrap}>
              {selectedItem?.pdf ? (
                <Pdf
                  key={`${selectedItem.id}-${pdfSourceUri || selectedItem.pdf}-${pdfInitialPage}`}
                  source={{ uri: pdfSourceUri || selectedItem.pdf, cache: true, ...(pdfPreviewHeaders ? { headers: pdfPreviewHeaders } : {}) }}
                  page={pdfInitialPage}
                  onLoadComplete={(numberOfPages) => {
                    setPdfTotalPages(numberOfPages);
                    const minPage = Math.min(numberOfPages, Math.max(1, Number(selectedItem?.pdfPageStart || 1)));
                    const maxPage = selectedItem?.pdfPageEnd ? Math.min(numberOfPages, Number(selectedItem.pdfPageEnd)) : numberOfPages;
                    if (pdfInitialPage < minPage || pdfInitialPage > maxPage) {
                      const safePage = Math.max(minPage, Math.min(maxPage, pdfInitialPage));
                      setPdfInitialPage(safePage);
                      setPdfCurrentPage(safePage);
                    }
                  }}
                  onPageChanged={(page) => {
                    const minPage = Math.min(pdfTotalPages || Number(selectedItem?.pdfPageStart || 1), Math.max(1, Number(selectedItem?.pdfPageStart || 1)));
                    const maxPage = selectedItem?.pdfPageEnd ? Math.min(pdfTotalPages || Number(selectedItem.pdfPageEnd), Number(selectedItem.pdfPageEnd)) : (pdfTotalPages || Infinity);
                    if (page < minPage) {
                      setPdfInitialPage(minPage);
                      setPdfCurrentPage(minPage);
                      return;
                    }
                    if (page > maxPage) {
                      setPdfInitialPage(maxPage);
                      setPdfCurrentPage(maxPage);
                      return;
                    }
                    setPdfCurrentPage(page);
                    persistPdfProgress(selectedItem, page);
                  }}
                  onError={() => Alert.alert('PDF ستونزه', 'کتاب پرانیستل نه شو. د فایل URI او د PDF ماډیول نصب وګورئ.')}
                  style={styles.pdfViewer}
                  enablePaging={false}
                  horizontal={false}
                  fitPolicy={0}
                  spacing={8}
                />
              ) : <Text style={styles.emptyText}>{t("PDF فایل نشته.")}</Text>}
            </View>
            <View style={styles.pdfBookmarkPanel}>
              <View style={styles.pdfActionRow}>
                <TextInput
                  style={[styles.bookmarkInput, { flex: 1, minHeight: 42 }]}
                  value={pdfPageInput}
                  onChangeText={setPdfPageInput}
                  placeholder={t("د مخ شمېره")}
                  placeholderTextColor={COLORS.muted}
                  keyboardType="number-pad"
                />
                <TouchableOpacity style={styles.pdfActionButton} onPress={() => {
                  const page = Number.parseInt(pdfPageInput, 10);
                  if (Number.isInteger(page) && page >= 1 && (!pdfTotalPages || page <= pdfTotalPages)) {
                    setPdfInitialPage(page); setPdfCurrentPage(page); setPdfPageInput('');
                  } else Alert.alert('ناسم مخ', 'د کتاب د مخونو ترمنځ یوه سمه شمېره ولیکئ.');
                }}><Text style={styles.pdfActionText}>{t("مخ ته لاړ شه")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.pdfBookmarkTitle}>مخ {pdfCurrentPage} {t("نښه کړه")}</Text>
              <TextInput style={styles.bookmarkInput} value={pdfBookmarkText} onChangeText={setPdfBookmarkText} placeholder={t("د دې مخ شخصي یادښت (اختیاري)")} placeholderTextColor={COLORS.muted} multiline />
              <View style={styles.pdfActionRow}>
                <TouchableOpacity style={styles.pdfActionButton} onPress={savePdfBookmark}><Text style={styles.pdfActionText}>{t("★ نښه خوندي کړه")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.pdfActionButton} onPress={() => shareFile(pdfSourceUri || selectedItem?.pdf, 'application/pdf')}><Text style={styles.pdfActionText}>{t("شریکول")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.pdfActionButton} onPress={() => setScreen('pdfMarks')}><Text style={styles.pdfActionText}>{t("نښې (")}{pdfMarks.length})</Text></TouchableOpacity>
              </View>
            </View>
          </View>
        )}

        {/* د آډیو خوندي نښې - له PDF نښو جلا */}
        {screen === 'audioMarks' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={t("د آډیو نښې")} subtitle={t("خوندي شوي دقیق وختونه او شخصي یادښتونه")} onBack={goBack} />
            {audioMarks.map(mark => (
              <View key={mark.id} style={styles.bookmarkListCard}>
                <TouchableOpacity style={styles.flexText} onPress={() => openAudioMark(mark)}>
                  <Text style={styles.lessonTitle}>{mark.label || mark.resourceTitle}</Text>
                  <Text style={styles.bookmarkPosition}>{mark.resourceTitle} · {formatDuration(mark.positionMillis)}</Text>
                  {!!mark.note && <Text style={styles.smallMuted}>{mark.note}</Text>}
                  <Text style={styles.bookmarkOpenText}>{t("▶ له همدې ځایه واوره")}</Text>
                </TouchableOpacity>
                <View style={{ alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity onPress={() => openBookmarkEditor('audio', mark)}><Text style={styles.bookmarkOpenText}>✎ سمون</Text></TouchableOpacity>
                  <TouchableOpacity onPress={() => deleteAudioMark(mark.id)}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>
                </View>
              </View>
            ))}
            {!audioMarks.length && <Text style={styles.emptyText}>{t("تر اوسه د آډیو کومه نښه نه ده خوندي شوې.")}</Text>}
          </ScrollView>
        )}

        {/* د PDF خوندي نښې - له آډیو نښو جلا */}
        {screen === 'pdfMarks' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={t("د کتابونو نښې")} subtitle={t("خوندي شوي مخونه او شخصي یادښتونه")} onBack={goBack} />
            {pdfMarks.map(mark => (
              <View key={mark.id} style={styles.bookmarkListCard}>
                <TouchableOpacity style={styles.flexText} onPress={() => openPdfMark(mark)}>
                  <Text style={styles.lessonTitle}>{mark.label || mark.resourceTitle}</Text>
                  <Text style={styles.bookmarkPosition}>{mark.resourceTitle} · مخ {mark.page}</Text>
                  {!!mark.note && <Text style={styles.smallMuted}>{mark.note}</Text>}
                  <Text style={styles.bookmarkOpenText}>{t("▤ همدا مخ پرانیزه")}</Text>
                </TouchableOpacity>
                <View style={{ alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity onPress={() => openBookmarkEditor('pdf', mark)}><Text style={styles.bookmarkOpenText}>✎ سمون</Text></TouchableOpacity>
                  <TouchableOpacity onPress={() => deletePdfMark(mark.id)}><Text style={styles.deleteIcon}>{t("حذف")}</Text></TouchableOpacity>
                </View>
              </View>
            ))}
            {!pdfMarks.length && <Text style={styles.emptyText}>{t("تر اوسه د کتاب کوم مخ نه دی نښه شوی.")}</Text>}
          </ScrollView>
        )}

        {/* ==================================================
            45 - د نوټ لیکلو سکرین
        ================================================== */}

        {screen === 'noteEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("د نوټ لیکل")}
              subtitle={t("خپل معلومات خوندي کړئ")}
              onBack={goBack}
            />

            <Field textColor={settings.textColor}
              label={t("سرلیک")}
              value={formTitle}
              onChangeText={setFormTitle}
              placeholder={t("د نوټ سرلیک")}
            />

            <Field textColor={settings.textColor}
              label={t("متن")}
              value={formText}
              onChangeText={setFormText}
              placeholder={t("خپل یادښت ولیکئ")}
              multiline
            />

            <GoldButton
              title={t("نوټ خوندي کړئ")}
              onPress={saveNote}
            />

            <GoldButton
              title={t("له نورو سره شریکول")}
              secondary
              onPress={() => shareText(formTitle, formText)}
            />
          </ScrollView>
        )}

        {/* ==================================================
            46 - د خبرتیاوو سکرین
        ================================================== */}

        {screen === 'reminders' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("خبرتیاوې")}
              subtitle="د بیانونو، اذکارو او دعاوو یادونې"
              onBack={goBack}
            />

            <GoldButton
              title="＋ یوه ساده خبرتیا اضافه کړئ"
              onPress={() => {
                clearForm();
                setScreen('reminderEditor');
              }}
            />
            <GoldButton
              title="◷ د بیانونو او اذکارو تقسیم اوقات"
              onPress={() => setScreen('schedulePlanner')}
            />

            {reminders.map(item => (
              <View key={item.id} style={styles.listCard}>
                <View style={styles.flexText}>
                  <Text style={[styles.listCardTitle, { color: settings.textColor }]}>{item.title}</Text>
                  <Text style={styles.smallMuted}>
                    {item.type === 'schedulePlan'
                      ? `${item.kind} • ${item.date} • ${item.startTime} – ${item.endTime}`
                      : `${item.date} - ${item.time}`}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => item.type === 'schedulePlan' ? deleteSchedulePlan(item.id) : deleteReminder(item.id)}>
                  <Text style={styles.deleteIcon}>{t("حذف")}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        )}

        {/* د ذکر، دعا او بیان د تقسیم اوقات لست */}
        {screen === 'schedulePlanner' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="د تقسیم اوقات سیستم" subtitle="د بیان، ذکر او دعا ټاکلي وختونه" onBack={goBack} />
            <GoldButton title="＋ نوی تقسیم اوقات جوړ کړه" onPress={() => { resetScheduleForm(); setScreen('scheduleEditor'); }} />
            {reminders.filter(item => item.type === 'schedulePlan').map(item => (
              <View key={item.id} style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{item.title}</Text>
                <Text style={[styles.bodyText, { color: settings.textColor }]}>{item.kind} • {item.date}</Text>
                <Text style={[styles.bodyText, { color: settings.textColor }]}>پیل: {item.startTime} | ختم: {item.endTime}</Text>
                <Text style={styles.smallMuted}>نور وختونه: {(item.extraTimes || []).join('، ') || 'نه دي ټاکل شوي'}</Text>
                <Text style={styles.smallMuted}>{item.repeatDaily ? 'هره ورځ تکرارېږي' : 'یوه ټاکلې نېټه'}</Text>
                {item.audio ? <GoldButton title="▶ ثبت شوی بیان واوره" onPress={() => startAudio({ ...item, section: item.kind, scholar: '' }, 0)} /> : <Text style={styles.smallMuted}>آډیو نه ده ثبت شوې</Text>}
                {item.pdf ? <GoldButton title="▤ PDF ولوله" secondary onPress={() => openPdf({ ...item, title: item.title, section: item.kind }, 1)} /> : null}
                <GoldButton title="دا تقسیم اوقات حذف کړه" secondary onPress={() => deleteSchedulePlan(item.id)} />
              </View>
            ))}
            {reminders.filter(item => item.type === 'schedulePlan').length === 0 ? <Text style={styles.emptyText}>تر اوسه تقسیم اوقات نه دی ثبت شوی.</Text> : null}
            <Text style={styles.mutedText}>خبرتیاوې د ټاکلي وخت په رسېدو ښکاري. د موبایل د شالید محدودیتونو له امله آډیو په خپله نه پیلېږي او نه بندېږي؛ کاروونکی یې د خبرتیا له لیدلو وروسته پرانیزي.</Text>
          </ScrollView>
        )}

        {/* د نوي تقسیم اوقات فورم */}
        {screen === 'scheduleEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="نوی تقسیم اوقات" subtitle="د ذکر، دعا یا بیان لپاره وختونه ثبت کړئ" onBack={goBack} />
            <Field textColor={settings.textColor} label="د بیان، ذکر یا دعا نوم" value={scheduleTitle} onChangeText={setScheduleTitle} placeholder="د بېلګې په توګه: د سهار ذکر" />
            <Text style={[styles.fieldLabel, { color: settings.textColor }]}>د موادو ډول</Text>
            <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
              {['بیان', 'ذکر', 'دعا'].map(kind => (
                <TouchableOpacity key={kind} onPress={() => setScheduleKind(kind)} style={{ paddingVertical: 10, paddingHorizontal: 18, borderRadius: 12, borderWidth: 1, borderColor: scheduleKind === kind ? COLORS.gold : COLORS.border, backgroundColor: scheduleKind === kind ? COLORS.card2 : COLORS.card }}>
                  <Text style={{ color: scheduleKind === kind ? COLORS.goldLight : settings.textColor, fontWeight: 'bold' }}>{kind}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Field textColor={settings.textColor} label="نېټه (YYYY-MM-DD)؛ تشه = هره ورځ" value={scheduleDate} onChangeText={setScheduleDate} placeholder="2026-11-12" />
            <Field textColor={settings.textColor} label="د پیل وخت (24 ساعته)" value={scheduleStartTime} onChangeText={setScheduleStartTime} placeholder="08:00" />
            <Field textColor={settings.textColor} label="د ختم وخت (24 ساعته)" value={scheduleEndTime} onChangeText={setScheduleEndTime} placeholder="08:30" />
            <Field textColor={settings.textColor} label="د ورځې نور وختونه (په کامه سره جلا)" value={scheduleExtraTimes} onChangeText={setScheduleExtraTimes} placeholder="10:00، 14:00، 20:30" />
            <Field textColor={settings.textColor} label="د ذکر یا دعا متن (اختیاري)" value={scheduleText} onChangeText={setScheduleText} placeholder="متن دلته ولیکئ" multiline />
            <GoldButton title={scheduleAudio ? '✓ آډیو ټاکل شوې' : '♫ آډیو فایل اختیاري وټاکئ'} secondary onPress={pickScheduleAudio} />
            <GoldButton title={schedulePDF ? '✓ PDF ټاکل شوی' : '▤ د بیان یا کتاب PDF وټاکئ'} secondary onPress={pickSchedulePDF} />
            <Text style={styles.mutedText}>که نېټه تشه پرېږدئ، ټول ټاکلي وختونه به هره ورځ تکرارېږي. که نېټه ولیکئ، خبرتیاوې یوازې په هماغه نېټه کېږي. د پیل او ختم خبرتیاوې جلا ثبتېږي.</Text>
            <GoldButton title="تقسیم اوقات خوندي کړه" onPress={saveSchedulePlan} />
          </ScrollView>
        )}

        {screen === 'reminderEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("نوې خبرتیا")}
              subtitle={t("د یادونې وخت وټاکئ")}
              onBack={goBack}
            />

            <Field textColor={settings.textColor}
              label={t("د خبرتیا نوم")}
              value={formTitle}
              onChangeText={setFormTitle}
              placeholder={t("د بیان یا درس نوم")}
            />

            <Field textColor={settings.textColor}
              label={t("نېټه (YYYY-MM-DD)")}
              value={formDate}
              onChangeText={setFormDate}
              placeholder="2026-12-25"
            />

            <Field textColor={settings.textColor}
              label={t("وخت (24 ساعته)")}
              value={formTime}
              onChangeText={setFormTime}
              placeholder="18:30"
            />

            <GoldButton
              title={t("خبرتیا ثبت کړئ")}
              onPress={addReminder}
            />
          </ScrollView>
        )}

        {/* ==================================================
            48 - د اذکارو کورپاڼه
        ================================================== */}

        {screen === 'sittaBooks' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="کتب الحدیث" subtitle="د حدیثو کتابونه په منظم او مسلسل ترتیب؛ کتاب وټاکئ، بیا یې فرعي کتابونه او بابونه پرانیزئ." onBack={goBack} />
            {hasPermission('createContent') && <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>نوی حدیثي کتاب جوړ کړئ</Text><Field textColor={settings.textColor} label="د کتاب نوم" value={newSittaBookName} onChangeText={setNewSittaBookName} placeholder="لکه: مسند أبي يعلى" /><Field textColor={settings.textColor} label="مؤلف" value={newSittaBookAuthor} onChangeText={setNewSittaBookAuthor} placeholder="د مؤلف نوم" /><Field textColor={settings.textColor} label="د کتابونو / Kitab نومونه (هر نوم په نوې کرښه)" value={newSittaBookKitabs} onChangeText={setNewSittaBookKitabs} placeholder="كتاب الإيمان\nكتاب العلم\nكتاب الصلاة" multiline /><GoldButton title="＋ نوی حدیثي کتاب جوړ کړه" onPress={addCustomSittaBook} /></View>}
            {hasPermission('editContent') && fileNameEdit?.type === 'sittaMedia' ? <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>د فایل ښکاره کېدونکی نوم اصلاح کړئ</Text><Field textColor={settings.textColor} label="نوی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="سم او لنډ نوم ولیکئ" /><View style={{ flexDirection: 'row-reverse', gap: 8 }}><GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} /><GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} /></View></View> : null}
            {getSittaBooksForCollection(sittaCollection).map(book => <React.Fragment key={book.id}>
              <View style={[styles.listCard, { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 11, paddingHorizontal: 12 }]}>
                <TouchableOpacity onPress={() => { setSelectedSittaBook(book); setScreen('sittaKitabs'); }} activeOpacity={0.8} style={{ width: '100%', flexDirection: 'row-reverse', alignItems: 'center', gap: 10, paddingBottom: 7 }}>
                  <View style={{ minWidth: 34, height: 30, paddingHorizontal: 5, borderRadius: 8, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: COLORS.goldLight, fontSize: 12, fontWeight: '900' }}>{String(getSittaBooksForCollection(sittaCollection).findIndex(row => row.id === book.id) + 1).padStart(2, '0')}</Text>
                  </View>
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={[styles.listCardTitle, { width: '100%', color: settings.textColor, textAlign: 'center', fontWeight: '900' }]} numberOfLines={2}>{book.name}</Text>
                    <Text style={[styles.smallMuted, { textAlign: 'center', marginTop: 3 }]} numberOfLines={1}>{book.author || 'مؤلف نه دی ټاکل شوی'}</Text>
                  </View>
                  <Ionicons name="library-outline" color={COLORS.gold} size={23} />
                </TouchableOpacity>
                <View style={{ width: '100%', borderTopWidth: 1, borderTopColor: COLORS.border + '88', marginTop: 4, paddingTop: 5, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', minHeight: 34 }}>
                  <Text style={[styles.smallMuted, { fontSize: 11 }]}>{getSittaKitabTitles(book).length} کتابونه</Text>
                  <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 18 }}>
                  <TouchableOpacity onPress={() => { setSelectedSittaBook(book); setScreen('sittaKitabs'); }} accessibilityLabel="کتاب پرانیزئ" style={{ padding: 4 }}><Ionicons name="folder-open-outline" color={COLORS.gold} size={20} /></TouchableOpacity>
                  {cloudflareRole === 'superadmin' && <TouchableOpacity style={{ padding: 5 }} onPress={() => copySittaBook(book)} accessibilityLabel="کتاب کاپي کړئ"><Ionicons name="copy-outline" color={COLORS.gold} size={20} /></TouchableOpacity>}
                  {cloudflareRole === 'superadmin' ? <TouchableOpacity style={{ padding: 5 }} onPress={() => { setEditingSittaBookId(book.id); setEditingSittaBookName(book.name); }} accessibilityLabel="کتاب نوم اصلاح کړئ"><Ionicons name="create-outline" color={COLORS.gold} size={21} /></TouchableOpacity> : null}
                  {cloudflareRole === 'superadmin' ? <TouchableOpacity onPress={() => deleteSittaBook(book)} style={{ padding: 4 }} accessibilityLabel="کتاب حذف کړئ"><Ionicons name="trash-outline" color={COLORS.red} size={20} /></TouchableOpacity> : null}
                  </View>
                </View>
              </View>
              {cloudflareRole === 'superadmin' && editingSittaBookId === book.id ? <View style={styles.formCard}><Field textColor={settings.textColor} label="د حدیثي کتاب نوی نوم" value={editingSittaBookName} onChangeText={setEditingSittaBookName} placeholder="د کتاب نوی نوم" /><GoldButton title="نوم خوندي کړه" onPress={() => saveSittaBookRename(book)} /><GoldButton title="لغوه" secondary onPress={() => setEditingSittaBookId('')} /></View> : null}
            </React.Fragment>)}
          </ScrollView>
        )}

        {screen === 'sittaKitabs' && selectedSittaBook && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={selectedSittaBook.name} subtitle="د کتاب عمومي زېرمتون او عربي Kitab فولډرونه" onBack={goBack} />
            {hasPermission('editContent') && fileNameEdit?.type === 'sittaMedia' ? <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>د فایل ښکاره کېدونکی نوم اصلاح کړئ</Text><Field textColor={settings.textColor} label="نوی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="سم او لنډ نوم ولیکئ" /><View style={{ flexDirection: 'row-reverse', gap: 8 }}><GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} /><GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} /></View></View> : null}
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د دې ټولګې عمومي سرچینې</Text>
              <Text style={styles.smallMuted}>دا فایلونه د ټول کتاب لپاره ساتل کېږي؛ په باب یا حدیث کې یې یوازې هغه وخت وټاکئ چې اړوند وي.</Text>
              {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="♫ عمومي آډیو اضافه کړئ" secondary onPress={() => pickAndSaveSittaMedia('book', null, null, 'audio')} />}
              {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="▤ عمومي PDF اضافه کړئ" secondary onPress={() => pickAndSaveSittaMedia('book', null, null, 'pdf')} />}
              {['audio','pdf'].flatMap(kind => getSittaMediaFiles(getSittaBookMedia(selectedSittaBook.id), kind).map((file,index) => <View key={`root-${kind}-${file.id || index}`} style={{marginTop:8}}>
                <Text style={styles.smallMuted}>{file.name || (kind === 'audio' ? 'عمومي آډیو' : 'عمومي PDF')} · {formatFileSize(file.size)}{file.durationSeconds ? ` · ${formatDuration(file.durationSeconds * 1000)}` : ''}</Text>
                <GoldButton title={kind === 'audio' ? '▶ عمومي آډیو واوره' : '▤ عمومي PDF ولوله'} secondary onPress={() => openSittaMediaFile(file, kind, selectedSittaBook.name, `book-${selectedSittaBook.id}`)} />
                <View style={{flexDirection:'row-reverse',gap:8}}>
                  {hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({type:'sittaMedia',level:'book',kind,fileId:file.id,value:file.name || ''})} />}
                  {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('book',null,null,kind,file.id)} />}
                  {hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل لرې کول','دا فایل له عمومي زېرمتون څخه لرې شي؟',[{text:'نه',style:'cancel'},{text:'هو',style:'destructive',onPress:()=>removeSittaMediaFile('book',null,null,kind,file.id)}])} />}
                </View>
              </View>))}
            </View>
            {selectedSittaBook.custom && hasPermission('createContent') ? <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>دې کتاب ته نوی Kitab / کتاب اضافه کړئ</Text><Field textColor={settings.textColor} label="د کتاب نوم" value={newSittaKitabName} onChangeText={setNewSittaKitabName} placeholder="كتاب التوحيد" /><GoldButton title="＋ کتاب اضافه کړئ" onPress={addCustomSittaKitab} /></View> : null}
            {getSittaKitabTitles(selectedSittaBook).map((title, index, rows) => <View key={`${selectedSittaBook.id}-${title}`} style={[styles.listCard, { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 10, paddingHorizontal: 12, marginBottom: 9 }]}>
              <TouchableOpacity style={{ width: '100%', flexDirection: 'row-reverse', alignItems: 'center', gap: 10 }} onPress={() => { setSelectedSittaKitab(title); setScreen('sittaKitabLessons'); }} activeOpacity={0.8}>
                <View style={{ minWidth: 36, height: 32, paddingHorizontal: 5, borderRadius: 8, backgroundColor: COLORS.green, borderWidth: 1, borderColor: COLORS.gold, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: COLORS.goldLight, fontSize: 12, fontWeight: '900' }}>{String(index + 1).padStart(2, '0')}</Text>
                </View>
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                  <Text style={[styles.listCardTitle, { width: '100%', color: settings.textColor, textAlign: 'right', fontWeight: '900' }]} numberOfLines={2}>{getSittaKitabDisplayName(selectedSittaBook, title)}</Text>
                  <Text style={styles.smallMuted}>داخلي کتاب · {index + 1}</Text>
                </View>
                <Ionicons name="folder-open-outline" color={COLORS.gold} size={23} />
              </TouchableOpacity>
              {cloudflareRole === 'superadmin' ? <View style={{ width: '100%', borderTopWidth: 1, borderTopColor: COLORS.border + '88', marginTop: 8, paddingTop: 6, flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[styles.smallMuted, { fontSize: 11 }]}>د اډمین تنظیمات</Text>
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 17 }}>
                  <TouchableOpacity style={{ padding: 4 }} onPress={() => { setSelectedSittaKitab(title); setScreen('sittaKitabLessons'); }} accessibilityLabel="داخلي کتاب پرانیزئ"><Ionicons name="folder-open-outline" color={COLORS.gold} size={20} /></TouchableOpacity>
                  <TouchableOpacity style={{ padding: 4 }} onPress={() => moveSittaKitab(selectedSittaBook, title, -1)} disabled={index === 0} accessibilityLabel="پورته انتقال"><Ionicons name="arrow-up" color={index === 0 ? COLORS.muted : COLORS.gold} size={20} /></TouchableOpacity>
                  <TouchableOpacity style={{ padding: 4 }} onPress={() => moveSittaKitab(selectedSittaBook, title, 1)} disabled={index === rows.length - 1} accessibilityLabel="ښکته انتقال"><Ionicons name="arrow-down" color={index === rows.length - 1 ? COLORS.muted : COLORS.gold} size={20} /></TouchableOpacity>
                  <TouchableOpacity style={{ padding: 4 }} onPress={() => { setEditingSittaKitabOriginal(title); setEditingSittaKitabName(getSittaKitabDisplayName(selectedSittaBook, title)); }} accessibilityLabel="نوم اصلاح کړئ"><Ionicons name="create-outline" color={COLORS.gold} size={20} /></TouchableOpacity>
                  <TouchableOpacity style={{ padding: 4 }} onPress={() => hideSittaKitab(selectedSittaBook, title)} accessibilityLabel="داخلي فولډر پټ کړئ"><Ionicons name="trash-outline" color={COLORS.red} size={20} /></TouchableOpacity>
                </View>
              </View> : null}
            </View>)}
            {cloudflareRole === 'superadmin' && !!editingSittaKitabOriginal ? <View style={styles.formCard}><Field textColor={settings.textColor} label="د داخلي فولډر نوی نوم" value={editingSittaKitabName} onChangeText={setEditingSittaKitabName} placeholder="نوی نوم" /><GoldButton title="نوم خوندي کړه" onPress={() => renameSittaKitab(selectedSittaBook, editingSittaKitabOriginal, editingSittaKitabName)} /><GoldButton title="لغوه" secondary onPress={() => { setEditingSittaKitabOriginal(''); setEditingSittaKitabName(''); }} /></View> : null}
          </ScrollView>
        )}

        
        {screen === 'sittaKitabLessons' && selectedSittaBook && selectedSittaKitab && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={getSittaKitabDisplayName(selectedSittaBook, selectedSittaKitab)} subtitle={selectedSittaBook.name} onBack={goBack} />
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د دې فرعي فولډر درسونه</Text>
              <Text style={styles.smallMuted}>دلته د همدې کتاب د دې فرعي فولډر اړوند څو آډیو او PDF درسونه یوځای ټاکلای شئ. د فایلونو اصلي نومونه ساتل کېږي او هر فایل جلا نوم/عملیات لري.</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
                {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="♫ څو غږیز درسونه اپلوډ" secondary onPress={() => pickAndSaveSittaMedia('kitab', null, null, 'audio')} />}
                {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="▤ څو PDF درسونه اپلوډ" secondary onPress={() => pickAndSaveSittaMedia('kitab', null, null, 'pdf')} />}
                {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="☁ موجوده درسونه Cloudflare ته وسپارئ" secondary onPress={submitCurrentSittaKitabToCloud} />}
                <GoldButton title="پخواني بابونه وګورئ" secondary onPress={() => setScreen('sittaBabs')} />
              </View>
            </View>
            {hasPermission('editContent') && (getSittaMediaFiles(getSittaKitabMedia(), 'audio').length + getSittaMediaFiles(getSittaKitabMedia(), 'pdf').length > 0) ? (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د ټولو درسونو نومونه یوځای اصلاح کړئ</Text>
                <Text style={styles.smallMuted}>د نومونو ترتیب: لومړی ټول غږیز فایلونه، بیا ټول PDF فایلونه. د هر فایل نوی نوم په جلا کرښه ولیکئ؛ د نومونو شمېر باید د فایلونو له شمېر سره برابر وي.</Text>
                <TextInput value={batchSittaRenameText} onChangeText={setBatchSittaRenameText} multiline placeholder="د هر درس نوی نوم په جلا کرښه" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { minHeight: 110, textAlignVertical: 'top', marginTop: 8 }]} textAlign="right" />
                <GoldButton title="د ټولو نومونو اصلاح او تایید" onPress={saveBatchSittaKitabNames} />
              </View>
            ) : null}
            {hasPermission('editContent') && fileNameEdit?.type === 'sittaMedia' && fileNameEdit.level === 'kitab' ? (
              <View style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د درس نوم اصلاح کړئ</Text>
                <Field textColor={settings.textColor} label="نوی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="د درس نوی نوم" />
                <View style={{ flexDirection: 'row-reverse', gap: 8 }}>
                  <GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} />
                  <GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} />
                </View>
              </View>
            ) : null}
            {['audio','pdf'].map(kind => {
              const files = getSittaMediaFiles(getSittaKitabMedia(), kind);
              return (
                <View key={kind} style={{ marginBottom: 10 }}>
                  {files.map((file, index) => (
                    <View key={file.id || `${kind}-${index}`} style={[styles.listCard, { flexDirection: 'column', alignItems: 'stretch', paddingVertical: 8, paddingHorizontal: 10, marginBottom: 7 }]}>
                      <Text numberOfLines={2} style={[styles.listCardTitle, { color: settings.textColor, textAlign: 'center', width: '100%' }]}>{file.name || `${kind === 'audio' ? 'غږیز درس' : 'PDF درس'} ${index + 1}`}</Text>
                      <View style={{ flexDirection: 'row-reverse', flexWrap: 'nowrap', alignItems: 'center', justifyContent: 'center', gap: 15, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 6, marginTop: 5 }}>
                        <TouchableOpacity onPress={() => openSittaMediaFile(file, kind, selectedSittaKitab, `kitab-${selectedSittaKitab}`)} accessibilityLabel={kind === 'audio' ? 'درس واوره' : 'PDF پرانیزه'}>
                          <Ionicons name={kind === 'audio' ? 'play-circle-outline' : 'document-text-outline'} color={COLORS.gold} size={22} />
                        </TouchableOpacity>
                        {hasPermission('editContent') && <TouchableOpacity onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'kitab', kind, fileId: file.id, value: file.name || '' })} accessibilityLabel="نوم اصلاح کړه"><Ionicons name="create-outline" color={COLORS.gold} size={21} /></TouchableOpacity>}
                        {(hasPermission('manageAudio') || hasPermission('upload')) && <TouchableOpacity onPress={() => pickAndSaveSittaMedia('kitab', null, null, kind, file.id)} accessibilityLabel="فایل بدل کړه"><Ionicons name="swap-horizontal-outline" color={COLORS.gold} size={21} /></TouchableOpacity>}
                        {hasPermission('deleteContent') && <TouchableOpacity onPress={() => Alert.alert('د درس حذف', 'دا فایل له دې فرعي فولډر څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('kitab', null, null, kind, file.id) }])} accessibilityLabel="درس حذف کړه"><Ionicons name="trash-outline" color={COLORS.red} size={21} /></TouchableOpacity>}
                      </View>
                      <Text style={[styles.smallMuted, { textAlign: 'center', marginTop: 4 }]}>{formatFileSize(file.size)}{file.durationSeconds ? ` · ${formatDuration(file.durationSeconds * 1000)}` : ''}</Text>
                    </View>
                  ))}
                </View>
              );
            })}
            {!getSittaMediaFiles(getSittaKitabMedia(), 'audio').length && !getSittaMediaFiles(getSittaKitabMedia(), 'pdf').length ? (
              <Text style={[styles.smallMuted, { textAlign: 'center', padding: 18 }]}>په دې فرعي فولډر کې لا درسونه نه دي ثبت شوي.</Text>
            ) : null}
          </ScrollView>
        )}

{screen === 'sittaBabs' && selectedSittaBook && selectedSittaKitab && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={selectedSittaKitab} subtitle={selectedSittaBook.name} onBack={goBack} />
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د ټول کتاب عمومي آډیو او PDF</Text>
              {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="♫ د کتاب آډیو فایلونه وټاکئ / نور زیات کړئ" secondary onPress={() => pickAndSaveSittaMedia('kitab', null, null, 'audio')} />}
              {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="▤ د کتاب PDF فایلونه وټاکئ / نور زیات کړئ" secondary onPress={() => pickAndSaveSittaMedia('kitab', null, null, 'pdf')} />}
              {getSittaMediaFiles(getSittaKitabMedia(), 'audio').map((file, index) => <View key={file.id || `ka-${index}`} style={{ marginTop: 6 }}><Text style={styles.smallMuted}>{file.name || `آډیو ${index + 1}`} · {formatFileSize(file.size)}{file.durationSeconds ? ` · ${formatDuration(file.durationSeconds * 1000)}` : ''}</Text><GoldButton title={`▶ آډیو ${index + 1} واوره`} onPress={() => openSittaMediaFile(file, 'audio', selectedSittaKitab, `kitab-${selectedSittaKitab}`)} /><View style={{ flexDirection: 'row-reverse', gap: 8 }}>{hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'kitab', kind: 'audio', fileId: file.id, value: file.name || '' })} />}{(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('kitab', null, null, 'audio', file.id)} />}{hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل حذف', 'دا آډیو له دې کتاب څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('kitab', null, null, 'audio', file.id) }])} />}</View></View>)}
              {getSittaMediaFiles(getSittaKitabMedia(), 'pdf').map((file, index) => <View key={file.id || `kp-${index}`} style={{ marginTop: 6 }}><Text style={styles.smallMuted}>{file.name || `PDF ${index + 1}`} · {formatFileSize(file.size)}</Text><GoldButton title={`▤ PDF ${index + 1} ولوله`} secondary onPress={() => openSittaMediaFile(file, 'pdf', selectedSittaKitab, `kitab-${selectedSittaKitab}`)} /><View style={{ flexDirection: 'row-reverse', gap: 8 }}>{hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'kitab', kind: 'pdf', fileId: file.id, value: file.name || '' })} />}{(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('kitab', null, null, 'pdf', file.id)} />}{hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل حذف', 'دا PDF له دې کتاب څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('kitab', null, null, 'pdf', file.id) }])} />}</View></View>)}
            </View>
            {hasPermission('createContent') && <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>خپل باب فولډر جوړ کړئ</Text><Field textColor={settings.textColor} label="د باب نوم" value={sittaBabName} onChangeText={setSittaBabName} placeholder="د باب نوم ولیکئ" /><GoldButton title="＋ باب اضافه کړئ" onPress={addSittaBab} /></View>}
            {(sittaData?.[selectedSittaBook.id]?.[selectedSittaKitab] || []).map(bab => <TouchableOpacity key={bab.id} style={styles.listCard} onPress={() => { setSelectedSittaBab(bab); setSittaHadithNumber(''); setSittaHadithAudioTime(''); setSittaHadithPdfPage(''); setScreen('sittaBabDetails'); }}><View style={styles.flexText}><Text style={[styles.listCardTitle, { color: settings.textColor }]}>{bab.name}</Text><Text style={styles.smallMuted}>د حدیثونو شمېرې: {(bab.hadithNumbers || []).length}</Text></View><Text style={styles.lessonArrow}>‹</Text></TouchableOpacity>)}
          </ScrollView>
        )}

        {screen === 'sittaBabDetails' && selectedSittaBab && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={selectedSittaBab.name} subtitle={`${selectedSittaKitab} · ${selectedSittaBook?.name || ''}`} onBack={goBack} />
            {hasPermission('editContent') && fileNameEdit?.type === 'sittaMedia' ? <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>د فایل ښکاره کېدونکی نوم اصلاح کړئ</Text><Field textColor={settings.textColor} label="نوی نوم" value={fileNameEdit.value} onChangeText={value => setFileNameEdit(previous => ({ ...previous, value }))} placeholder="سم او لنډ نوم ولیکئ" /><View style={{ flexDirection: 'row-reverse', gap: 8 }}><GoldButton title="نوم خوندي کړه" onPress={saveRenamedMediaFile} /><GoldButton title="لغوه" secondary onPress={() => setFileNameEdit(null)} /></View></View> : null}
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د دې باب عمومي آډیو او PDF</Text>
              {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="♫ د باب آډیو فایلونه وټاکئ / نور زیات کړئ" secondary onPress={() => pickAndSaveSittaMedia('bab', selectedSittaBab.id, null, 'audio')} />}
              {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="▤ د باب PDF فایلونه وټاکئ / نور زیات کړئ" secondary onPress={() => pickAndSaveSittaMedia('bab', selectedSittaBab.id, null, 'pdf')} />}
              {getSittaMediaFiles(selectedSittaBab, 'audio').map((file, index) => <View key={file.id || `ba-${index}`} style={{ marginTop: 6 }}><Text style={styles.smallMuted}>{file.name || `آډیو ${index + 1}`} · {formatFileSize(file.size)}{file.durationSeconds ? ` · ${formatDuration(file.durationSeconds * 1000)}` : ''}</Text><GoldButton title={`▶ د باب آډیو ${index + 1} واوره`} onPress={() => openSittaMediaFile(file, 'audio', selectedSittaBab.name, `bab-${selectedSittaBab.id}`)} /><View style={{ flexDirection: 'row-reverse', gap: 8 }}>{hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'bab', targetId: selectedSittaBab.id, kind: 'audio', fileId: file.id, value: file.name || '' })} />}{(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('bab', selectedSittaBab.id, null, 'audio', file.id)} />}{hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل حذف', 'دا آډیو له دې باب څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('bab', selectedSittaBab.id, null, 'audio', file.id) }])} />}</View></View>)}
              {getSittaMediaFiles(selectedSittaBab, 'pdf').map((file, index) => <View key={file.id || `bp-${index}`} style={{ marginTop: 6 }}><Text style={styles.smallMuted}>{file.name || `PDF ${index + 1}`} · {formatFileSize(file.size)}</Text><GoldButton title={`▤ د باب PDF ${index + 1} ولوله`} secondary onPress={() => openSittaMediaFile(file, 'pdf', selectedSittaBab.name, `bab-${selectedSittaBab.id}`)} /><View style={{ flexDirection: 'row-reverse', gap: 8 }}>{hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'bab', targetId: selectedSittaBab.id, kind: 'pdf', fileId: file.id, value: file.name || '' })} />}{(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('bab', selectedSittaBab.id, null, 'pdf', file.id)} />}{hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل حذف', 'دا PDF له دې باب څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('bab', selectedSittaBab.id, null, 'pdf', file.id) }])} />}</View></View>)}
              <Text style={styles.smallMuted}>د آډیو او PDF فایلونو د زیاتولو لپاره پورته ثبت تڼۍ بیا وکاروئ؛ پخواني فایلونه به نه حذف کېږي.</Text>
            </View>
            {hasPermission('createContent') && <View style={styles.formCard}><Text style={[styles.cardHeading, { color: settings.headingColor }]}>د حدیث شمېره ثبت کړئ</Text><Field textColor={settings.textColor} label="د حدیث شمېره" value={sittaHadithNumber} onChangeText={setSittaHadithNumber} placeholder="یوازې شمېره" keyboardType="number-pad" /><Field textColor={settings.textColor} label="په عمومي آډیو کې د حدیث د پیل وخت (اختیاري mm:ss)" value={sittaHadithAudioTime} onChangeText={setSittaHadithAudioTime} placeholder="12:35" /><Field textColor={settings.textColor} label="په عمومي PDF کې د حدیث مخ (اختیاري)" value={sittaHadithPdfPage} onChangeText={setSittaHadithPdfPage} placeholder="25" keyboardType="number-pad" /><GoldButton title="＋ شمېره اضافه کړئ" onPress={addSittaHadithNumber} /></View>}
            {(selectedSittaBab.hadithNumbers || []).map((entry, index) => {
              const number = typeof entry === 'object' ? entry.number : entry;
              const media = typeof entry === 'object' ? entry : {};
              return (
                <View key={`${selectedSittaBab.id}-${index}`} style={[styles.formCard, { gap: 8 }]}>
                  <Text style={[styles.listCardTitle, { color: settings.textColor }]}>حدیث شمېره: {number}</Text>
                  {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="♫ د حدیث آډیو فایلونه وټاکئ / نور زیات کړئ" secondary onPress={() => pickAndSaveSittaMedia('hadith', selectedSittaBab.id, number, 'audio')} />}
                  {(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="▤ د حدیث PDF فایلونه وټاکئ / نور زیات کړئ" secondary onPress={() => pickAndSaveSittaMedia('hadith', selectedSittaBab.id, number, 'pdf')} />}
                  {getSittaMediaFiles(media, 'audio').map((file, fileIndex) => <View key={file.id || `ha-${fileIndex}`}><Text style={styles.smallMuted}>{file.name || `آډیو ${fileIndex + 1}`} · {formatFileSize(file.size)}{file.durationSeconds ? ` · ${formatDuration(file.durationSeconds * 1000)}` : ''}</Text><GoldButton title={`▶ د حدیث آډیو ${fileIndex + 1} واوره`} onPress={() => openSittaMediaFile(file, 'audio', `حدیث ${number}`, `hadith-${selectedSittaBab.id}-${number}`)} /><View style={{ flexDirection: 'row-reverse', gap: 8 }}>{hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'hadith', targetId: selectedSittaBab.id, number, kind: 'audio', fileId: file.id, value: file.name || '' })} />}{(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('hadith', selectedSittaBab.id, number, 'audio', file.id)} />}{hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل حذف', 'دا آډیو له دې حدیث څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('hadith', selectedSittaBab.id, number, 'audio', file.id) }])} />}</View></View>)}
                  {getSittaMediaFiles(media, 'pdf').map((file, fileIndex) => <View key={file.id || `hp-${fileIndex}`}><Text style={styles.smallMuted}>{file.name || `PDF ${fileIndex + 1}`} · {formatFileSize(file.size)}</Text><GoldButton title={`▤ د حدیث PDF ${fileIndex + 1} ولوله`} secondary onPress={() => openSittaMediaFile(file, 'pdf', `حدیث ${number}`, `hadith-${selectedSittaBab.id}-${number}`)} /><View style={{ flexDirection: 'row-reverse', gap: 8 }}>{hasPermission('editContent') && <GoldButton title="✎ نوم بدلول" secondary onPress={() => setFileNameEdit({ type: 'sittaMedia', level: 'hadith', targetId: selectedSittaBab.id, number, kind: 'pdf', fileId: file.id, value: file.name || '' })} />}{(hasPermission('manageAudio') || hasPermission('upload')) && <GoldButton title="بدلول" secondary onPress={() => pickAndSaveSittaMedia('hadith', selectedSittaBab.id, number, 'pdf', file.id)} />}{hasPermission('deleteContent') && <GoldButton title="حذف" secondary onPress={() => Alert.alert('د فایل حذف', 'دا PDF له دې حدیث څخه لرې شي؟', [{ text: 'نه', style: 'cancel' }, { text: 'هو، حذف', style: 'destructive', onPress: () => removeSittaMediaFile('hadith', selectedSittaBab.id, number, 'pdf', file.id) }])} />}</View></View>)}
                  <Text style={styles.smallMuted}>د دې حدیث لپاره هم څو آډیو او څو PDF فایلونه ثبتولای شئ.</Text>
                  {(selectedSittaBab.audio || getSittaKitabMedia().audio || getSittaBookMedia().audio) && Number.isFinite(media.audioStartSeconds) ? <GoldButton title="▶ له عمومي آډیو څخه د دې حدیث ځای واوره" onPress={() => startAudio({ id: `sitta-general-audio-${selectedSittaBab.id}`, title: `${selectedSittaKitab} – حدیث ${number}`, audio: selectedSittaBab.audio || getSittaKitabMedia().audio || getSittaBookMedia().audio, scholar: '', section: selectedSittaBook.name }, media.audioStartSeconds * 1000)} /> : null}
                  {(selectedSittaBab.pdf || getSittaKitabMedia().pdf || getSittaBookMedia().pdf) && media.pdfPage ? <GoldButton title="▤ په عمومي PDF کې د حدیث مخ پرانیزه" secondary onPress={() => openPdf({ id: `sitta-general-pdf-${selectedSittaBab.id}`, title: `${selectedSittaKitab} – حدیث ${number}`, pdf: selectedSittaBab.pdf || getSittaKitabMedia().pdf || getSittaBookMedia().pdf }, media.pdfPage)} /> : null}
                  {((hasPermission('manageLibrary') && sharedResources.length) || (media.sharedResourceIds || []).length > 0) ? <View style={{ marginTop: 8, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 8 }}>
                    {hasPermission('manageLibrary') && <><Text style={[styles.cardHeading, { color: settings.headingColor }]}>له ګډ علمي کتابتون څخه سرچینې</Text>{sharedResources.map(resource => { const linked = (media.sharedResourceIds || []).includes(resource.id); return <TouchableOpacity key={resource.id} onPress={() => toggleSittaHadithSharedResource(selectedSittaBab.id, number, resource.id)} style={{ flexDirection: 'row-reverse', alignItems: 'center', paddingVertical: 6 }}><Ionicons name={linked ? 'checkbox' : 'square-outline'} color={COLORS.gold} size={20} /><Text style={{ color: COLORS.white, marginRight: 8, flex: 1, textAlign: 'right' }}>{resource.title} · {resource.section}</Text></TouchableOpacity>; })}</>}
                    {(media.sharedResourceIds || []).map(id => { const resource = sharedResources.find(row => row.id === id); if (!resource) return null; return <GoldButton key={`open-${id}`} title={resource.kind === 'audio' ? `▶ ${resource.title}` : `▤ ${resource.title}`} secondary onPress={() => resource.kind === 'audio' ? startAudio({ id: resource.id, title: resource.title, audio: resource.uri, section: resource.section }, 0) : openPdf({ id: resource.id, title: resource.title, pdf: resource.uri }, 1)} />; })}
                  </View> : null}
                </View>
              );
            })}
            {hasPermission('deleteContent') && <GoldButton title="باب حذف کړئ" secondary onPress={() => deleteSittaBab(selectedSittaBab.id)} />}
          </ScrollView>
        )}

        {screen === 'adhkarReminders' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="د اذکارو خبرتیاوې" subtitle="سهار، ماښام او نور اذکار" onBack={goBack} />
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>نوې یادونه جوړه کړئ</Text>
              <Field textColor={settings.textColor} label="د یادونې نوم" value={adhkarReminderTitle} onChangeText={setAdhkarReminderTitle} placeholder="لکه: د سهار اذکار" />
              <Text style={[styles.smallMuted, { marginBottom: 8 }]}>اړوند ذکر وټاکئ؛ د خبرتیا په لمس کولو سره به همدا ذکر پرانیستل شي:</Text>
              <TouchableOpacity style={styles.optionRow} onPress={() => setAdhkarReminderDhikrId('')}><Text style={[styles.optionText, { color: settings.textColor }]}>یوازې د اذکارو برخه</Text><Text style={styles.optionCheck}>{!adhkarReminderDhikrId ? '✓' : '＋'}</Text></TouchableOpacity>
              {adhkar.map(row => <TouchableOpacity key={row.id} style={styles.optionRow} onPress={() => { setAdhkarReminderDhikrId(row.id); if (!adhkarReminderTitle.trim()) setAdhkarReminderTitle(row.title); }}><Text style={[styles.optionText, { color: settings.textColor }]}>{row.category} – {row.title}</Text><Text style={styles.optionCheck}>{adhkarReminderDhikrId === row.id ? '✓' : '＋'}</Text></TouchableOpacity>)}
              <Field textColor={settings.textColor} label="د پیل نېټه (YYYY-MM-DD)" value={adhkarReminderDate} onChangeText={setAdhkarReminderDate} placeholder="2026-11-14" />
              <Field textColor={settings.textColor} label="د پای نېټه (اختیاري)" value={adhkarReminderEndDate} onChangeText={setAdhkarReminderEndDate} placeholder="2026-12-31" />
              <Field textColor={settings.textColor} label="وخت (24 ساعته)" value={adhkarReminderTime} onChangeText={setAdhkarReminderTime} placeholder="06:00" />
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>تکرار</Text>
              {[['once','یو ځل'],['daily','هره ورځ'],['weekly','هره اوونۍ']].map(([value,label]) => <TouchableOpacity key={value} style={styles.optionRow} onPress={() => setAdhkarReminderRepeat(value)}><Text style={[styles.optionText, { color: settings.textColor }]}>{label}</Text><Text style={styles.optionCheck}>{adhkarReminderRepeat === value ? '✓' : '○'}</Text></TouchableOpacity>)}
              <View style={styles.optionRow}><Text style={[styles.optionText, { color: settings.textColor }]}>د خبرتیا غږ</Text><Switch value={adhkarReminderSound} onValueChange={setAdhkarReminderSound} trackColor={{ true: COLORS.green }} thumbColor={COLORS.gold} /></View>
              <View style={styles.optionRow}><Text style={[styles.optionText, { color: settings.textColor }]}>خبرتیا فعاله وي</Text><Switch value={adhkarReminderEnabled} onValueChange={setAdhkarReminderEnabled} trackColor={{ true: COLORS.green }} thumbColor={COLORS.gold} /></View>
              <GoldButton title="خبرتیا ثبت کړئ" onPress={addAdhkarReminder} />
            </View>
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>ثبت شوې خبرتیاوې</Text>
            {adhkarReminders.length === 0 ? <Text style={styles.emptyText}>تر اوسه خبرتیا نه ده ثبت شوې.</Text> : adhkarReminders.map(plan => <View key={plan.id} style={styles.formCard}><Text style={[styles.lessonTitle, { color: settings.textColor }]}>{plan.title}</Text><Text style={styles.smallMuted}>{plan.date} · {plan.time} · {plan.repeat === 'once' ? 'یو ځل' : plan.repeat === 'weekly' ? 'هره اوونۍ' : 'هره ورځ'}{plan.endDate ? ` · تر ${plan.endDate}` : ''}</Text><View style={styles.optionRow}><Text style={[styles.optionText, { color: settings.textColor }]}>{plan.enabled ? 'فعاله' : 'بنده'}</Text><Switch value={!!plan.enabled} onValueChange={() => toggleAdhkarReminder(plan)} trackColor={{ true: COLORS.green }} thumbColor={COLORS.gold} /></View><GoldButton title="خبرتیا حذف کړئ" secondary onPress={() => deleteAdhkarReminder(plan)} /></View>)}
          </ScrollView>
        )}

        {screen === 'adhkarHome' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title="ورځني اذکار"
              subtitle="د سهار او ماښام اذکار"
              onBack={goBack}
            />

            <GoldButton title="🔔 د اذکارو خبرتیاوې او یادونې" secondary onPress={() => setScreen('adhkarReminders')} />

            {DHIKR_CATEGORIES.map(category => (
              <TouchableOpacity
                key={category}
                style={styles.listCard}
                onPress={() => {
                  setSelectedFolder(category);
                  setScreen('adhkarFolder');
                }}
              >
                <Text style={styles.listCardIcon}>۞</Text>

                <Text style={[styles.listCardTitle, { color: settings.textColor }]}>
                  {t(category)}
                </Text>

                <Text style={styles.lessonArrow}>‹</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* ==================================================
            49 - د اذکارو لست
        ================================================== */}

        {screen === 'adhkarFolder' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={selectedFolder}
              subtitle={t("ذکرونه")}
              onBack={goBack}
            />

            {hasPermission('createContent') && <GoldButton
              title="＋ نوی ذکر اضافه کړئ"
              onPress={() => {
                clearForm();
                setScreen('dhikrEditor');
              }}
            />}
            {hasPermission('createContent') && <GoldButton title="＋ د دې برخې کتاب، بیان، آډیو یا PDF اپلوډ کړئ" secondary onPress={openAdhkarResourceEditor} />}

            {globalItems.filter(item => item.section === 'دعاوې، اذکار او عبادتي لارښود' && item.folder === selectedFolder).map(item => (
              <TouchableOpacity key={`resource-${item.id}`} style={styles.lessonCard} onPress={() => openItem(item)} onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}>
                <View style={styles.flexText}>
                  <Text style={styles.lessonTitle}>{item.title}</Text>
                  <Text style={styles.smallMuted}>{item.audio ? 'آډیو' : ''}{item.audio && item.pdf ? ' · ' : ''}{item.pdf ? 'PDF' : ''}{item.video ? ' · ویډیو' : ''}</Text>
                </View>
                <Text style={styles.lessonArrow}>‹</Text>
              </TouchableOpacity>
            ))}

            {adhkar
              .filter(item => item.category === selectedFolder)
              .map(item => (
                <TouchableOpacity
                  key={item.id}
                  style={styles.listCard}
                  onPress={() => {
                    setSelectedDhikr(item);
                    setScreen('dhikrDetails');
                  }}
                >
                  <Text style={[styles.listCardTitle, { color: settings.textColor }]}>
                    {item.title}
                  </Text>

                  <Text style={styles.lessonArrow}>‹</Text>
                </TouchableOpacity>
              ))}
          </ScrollView>
        )}

        {/* ==================================================
            50 - د ذکر اضافه کول
        ================================================== */}

        {screen === 'dhikrEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("نوی ذکر")}
              subtitle={selectedFolder}
              onBack={goBack}
            />

            <Field textColor={settings.textColor}
              label={t("د ذکر نوم")}
              value={formTitle}
              onChangeText={setFormTitle}
              placeholder={t("نوم")}
            />

            <Field textColor={settings.textColor}
              label="د ذکر متن"
              value={formText}
              onChangeText={setFormText}
              placeholder={t("عربي ذکر ولیکئ")}
              multiline
            />

            <Field textColor={settings.textColor}
              label={t("ژباړه او تشریح")}
              value={formDescription}
              onChangeText={setFormDescription}
              placeholder={t("ژباړه")}
              multiline
            />

            <Field textColor={settings.textColor}
              label={t("د تکرار شمېر")}
              value={formCount}
              onChangeText={setFormCount}
              placeholder="33"
              keyboardType="numeric"
            />

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د ذکر آډیو او PDF (اختیاري)</Text>
              <GoldButton title="♫ د ذکر آډیو وټاکئ" secondary onPress={pickAudio} />
              {formAudio ? <Text style={styles.fileSelected}>آډیو انتخاب شوه ✓</Text> : null}
              <GoldButton title="▤ د ذکر PDF وټاکئ" secondary onPress={pickPDF} />
              {formPDF ? <Text style={styles.fileSelected}>PDF انتخاب شو ✓</Text> : null}
            </View>
            <GoldButton
              title={t("ذکر خوندي کړئ")}
              onPress={addDhikr}
            />
          </ScrollView>
        )}

        {/* ==================================================
            51 - د ذکر تفصیل
        ================================================== */}

        {screen === 'dhikrDetails' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={selectedDhikr?.title || 'ذکر'}
              subtitle="د ذکر متن"
              onBack={goBack}
            />

            <View style={styles.detailCard}>
              <Text style={styles.arabicText}>
                {selectedDhikr?.text}
              </Text>

              <View style={styles.headerLine} />

              <Text style={[styles.bodyText, { color: settings.textColor }]}>
                {selectedDhikr?.translation}
              </Text>

              <Text style={styles.smallMuted}>
                {t("د تکرار شمېر:")}{selectedDhikr?.count || 1}
              </Text>
            </View>

            {selectedDhikr?.audio ? <GoldButton title="▶ د ذکر آډیو واوره" secondary onPress={() => startAudio({ id: selectedDhikr.id, title: selectedDhikr.title, audio: selectedDhikr.audio, scholar: '', section: 'اذکار' }, 0)} /> : null}
            {selectedDhikr?.pdf ? <GoldButton title="▤ د ذکر PDF ولوله" secondary onPress={() => openPdf({ id: selectedDhikr.id, title: selectedDhikr.title, pdf: selectedDhikr.pdf }, 1)} /> : null}

            <GoldButton
              title={t("ذکر شریکول")}
              onPress={() =>
                shareText(
                  selectedDhikr?.title,
                  selectedDhikr?.text
                )
              }
            />

            {hasPermission('deleteContent') && <GoldButton
              title={t("ذکر حذف کول")}
              secondary
              onPress={() => deleteDhikr(selectedDhikr?.id)}
            />}
          </ScrollView>
        )}

        {/* ==================================================
            52 - د لمانځه تفصیلي تنظیمات
        ================================================== */}

        {screen === 'prayer' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("د لمانځه وختونه")}
              subtitle={t("موقعیت او د محاسبې طریقه")}
              onBack={goBack}
            />

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د لمر ختل او اشراق</Text>
              <View style={styles.optionRow}><Text style={[styles.optionText, { color: settings.textColor }]}>لمر ختل</Text><Text style={styles.optionCheck}>{prayerTimes?.sunrise ? formatTime(prayerTimes.sunrise) : '--:--'}</Text></View>
              <View style={styles.optionRow}><Text style={[styles.optionText, { color: settings.textColor }]}>د اشراق وخت (د لمر ختو ۱۵ دقیقې وروسته، تقریبي)</Text><Text style={styles.optionCheck}>{prayerTimes?.sunrise ? formatTime(new Date(prayerTimes.sunrise.getTime() + 15 * 60000)) : '--:--'}</Text></View>
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>
                {t("اوسنی موقعیت")}</Text>

              <Text style={[styles.bodyText, { color: settings.textColor }]}>
                {settings.city || 'موقعیت نه دی ټاکل شوی'}
              </Text>

              <GoldButton
                title={t("زما موقعیت ترلاسه کړه")}
                onPress={getPrayerLocation}
              />
            </View>

            <Text style={[styles.fieldLabel, { color: settings.textColor }]}>
              {t("د محاسبې طریقه")}</Text>

            {PRAYER_METHODS.map(method => (
              <TouchableOpacity
                key={method.value}
                style={styles.optionRow}
                onPress={() =>
                  updateSettings({
                    calculationMethod: method.value
                  })
                }
              >
                <Text style={[styles.optionText, { color: settings.textColor }]}>
                  {t(method.label)}
                </Text>

                <Text style={styles.optionCheck}>
                  {settings.calculationMethod === method.value ? '✓' : '○'}
                </Text>
              </TouchableOpacity>
            ))}

            <Text style={[styles.fieldLabel, { color: settings.textColor }]}>
              {t("د عصر طریقه")}</Text>

            {[
              { label: 'حنفي', value: 'Hanafi' },
              { label: 'شافعي', value: 'Shafi' }
            ].map(item => (
              <TouchableOpacity
                key={item.value}
                style={styles.optionRow}
                onPress={() =>
                  updateSettings({ madhab: item.value })
                }
              >
                <Text style={[styles.optionText, { color: settings.textColor }]}>
                  {t(item.label)}
                </Text>

                <Text style={styles.optionCheck}>
                  {settings.madhab === item.value ? '✓' : '○'}
                </Text>
              </TouchableOpacity>
            ))}

            <GoldButton
              title={t("وختونه بیا محاسبه کړه")}
              onPress={refreshPrayerTimes}
            />
          </ScrollView>
        )}

        {/* ==================================================
            53 - د اپلیکیشن تنظیمات
        ================================================== */}

        {screen === 'pendingLessonEditor' && (
          <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }}>
            <PageHeader title="د انتظار درس اصلاح" subtitle="له تایید یا رد مخکې د درس معلومات سم کړئ" onBack={goBack} />
            <View style={styles.formCard}>
              <Field textColor={settings.textColor} label="د درس سم نوم" value={pendingEditTitle} onChangeText={setPendingEditTitle} placeholder="د درس نوم" />
              <Field textColor={settings.textColor} label="عالم / شیخ" value={pendingEditScholar} onChangeText={setPendingEditScholar} placeholder="د عالم نوم" />
              <Field textColor={settings.textColor} label="لنډ معلومات" value={pendingEditDescription} onChangeText={setPendingEditDescription} placeholder="د درس لنډ معلومات" multiline />
              <Text style={[styles.cardHeading,{color:settings.headingColor,marginTop:10}]}>علمي برخه</Text>
              <View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:7}}>{SECTIONS.filter(section => cloudflareRole !== 'sectionAdmin' || (cloudflareRoleData?.sectionKeys || []).includes(section) || (cloudflareRoleData?.folderKeys || []).some(key => key.startsWith(`${section}::`))).map(section => <TouchableOpacity key={section} onPress={() => {setPendingEditSection(section);setPendingEditFolder(getSectionFolders(section)[0]?.name || '');setPendingEditParent('');}} style={{padding:8,borderRadius:9,borderWidth:1,borderColor:pendingEditSection===section?COLORS.gold:COLORS.border,backgroundColor:pendingEditSection===section?COLORS.card2:COLORS.card}}><Text style={{color:COLORS.white}}>{localizeAcademicName(section, settings.language)}</Text></TouchableOpacity>)}</View>
              <Text style={[styles.cardHeading,{color:settings.headingColor,marginTop:12}]}>اصلي فولډر</Text>
              <View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:7}}>{getSectionFolders(pendingEditSection).filter(folder => cloudflareRole !== 'sectionAdmin' || (cloudflareRoleData?.sectionKeys || []).includes(pendingEditSection) || (cloudflareRoleData?.folderKeys || []).includes(`${pendingEditSection}::${folder.name}`) || (folder.children || []).some(child => (cloudflareRoleData?.folderKeys || []).includes(`${pendingEditSection}::${child}`))).map(folder => <TouchableOpacity key={folder.name} onPress={() => {setPendingEditFolder(folder.name);setPendingEditParent('');}} style={{padding:8,borderRadius:9,borderWidth:1,borderColor:pendingEditFolder===folder.name&&!pendingEditParent?COLORS.gold:COLORS.border,backgroundColor:pendingEditFolder===folder.name&&!pendingEditParent?COLORS.card2:COLORS.card}}><Text style={{color:COLORS.white}}>{localizeAcademicName(folder.name, settings.language)}</Text></TouchableOpacity>)}</View>
              {getSectionFolders(pendingEditSection).filter(folder => (folder.children||[]).length>0).map(folder => <View key={`sub-${folder.name}`} style={{marginTop:8}}><Text style={styles.smallMuted}>{localizeAcademicName(folder.name, settings.language)} – {t("فرعي")} فولډرونه</Text><View style={{flexDirection:'row-reverse',flexWrap:'wrap',gap:6}}>{folder.children.filter(child => cloudflareRole !== 'sectionAdmin' || (cloudflareRoleData?.sectionKeys || []).includes(pendingEditSection) || (cloudflareRoleData?.folderKeys || []).includes(`${pendingEditSection}::${child}`)).map(child => <TouchableOpacity key={child} onPress={() => {setPendingEditParent(folder.name);setPendingEditFolder(child);}} style={{padding:7,borderRadius:8,borderWidth:1,borderColor:pendingEditParent===folder.name&&pendingEditFolder===child?COLORS.gold:COLORS.border}}><Text style={{color:COLORS.white}}>↳ {localizeAcademicName(child, settings.language)}</Text></TouchableOpacity>)}</View></View>)}
              <Field textColor={settings.textColor} label="کتاب (اختیاري)" value={pendingEditBook} onChangeText={setPendingEditBook} placeholder="د کتاب نوم" />
              <Field textColor={settings.textColor} label="باب / څپرکی (اختیاري)" value={pendingEditBab} onChangeText={setPendingEditBab} placeholder="د باب نوم" />
              <GoldButton title={cloudflareBusy?'اصلاحات ثبتېږي...':'اصلاحات خوندي کړه'} onPress={savePendingLessonCorrections} />
              <GoldButton title="بېرته د کتنې لېست ته" secondary onPress={() => setScreen('settings')} />
            </View>
          </ScrollView>
        )}

        {screen === 'offlineLibrary' && (
          <ScrollView contentContainerStyle={styles.pageContent}>
            <PageHeader title="آف‌لاین کتابتون" subtitle="هغه فایلونه چې په دې موبایل کې خوندي شوي او بې انټرنېټه کار کوي." onBack={() => setScreen('allLessons')} />
            <GoldButton title="↻ آف‌لاین لېست تازه کړه" secondary onPress={loadOfflineLibrary} />
            {offlineLibraryRows.map((row, index) => <View key={row.remoteUri} style={styles.lessonCard}>
              <View style={styles.flexText}><Text style={styles.lessonTitle}>{index + 1}. {row.title}</Text><Text style={styles.smallMuted}>په دې موبایل کې خوندي</Text></View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TouchableOpacity onPress={() => playOfflineQueue(index)}><Ionicons name="play-circle" size={27} color={COLORS.gold} /></TouchableOpacity>
                <TouchableOpacity onPress={() => removeOfflineLibraryFile(row)}><Ionicons name="trash-outline" size={21} color={COLORS.red} /></TouchableOpacity>
              </View>
            </View>)}
            {!offlineLibraryRows.length ? <Text style={styles.emptyText}>تر اوسه په دې موبایل کې آف‌لاین فایل نشته.</Text> : null}
          </ScrollView>
        )}

        {screen === 'deletedLessons' && (
          <ScrollView contentContainerStyle={styles.pageContent}>
            <PageHeader title={t("حذف شوي درسونه")} subtitle={t("دا درسونه له عام کتابتون څخه لرې دي؛ دلته یې بېرته خپرولای شئ.")} onBack={() => setScreen('settings')} />
            <GoldButton title={deletedLessonsBusy ? 'مهرباني وکړئ انتظار...' : '↻ لېست تازه کړه'} secondary onPress={loadDeletedLessons} />
            {deletedLessons.map(row => <View key={row.id} style={styles.lessonCard}>
              <View style={styles.flexText}><Text style={styles.lessonTitle}>{row.item?.title || row.id}</Text><Text style={styles.smallMuted}>{row.section || ''} · {row.folder || ''}</Text><Text style={styles.smallMuted}>حذف: {row.deletedAt ? new Date(row.deletedAt).toLocaleString() : '—'}</Text></View>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
                <GoldButton title={t("بېرته خپور کړه")} onPress={() => restoreDeletedLesson(row.id)} />
                <GoldButton title={t("تل لپاره حذف")} secondary onPress={() => permanentlyDeleteLesson(row.id)} />
              </View>
            </View>)}
            {!deletedLessons.length && !deletedLessonsBusy ? <Text style={styles.emptyText}>حذف شوی درس نشته.</Text> : null}
            <Text style={[styles.cardHeading, { marginTop: 18, color: settings.headingColor }]}>حذف شوي فولډرونه</Text>
            {hasPermission('manageFolders') && (folderAdmin.deletedFolders || []).length > 0 && <GoldButton title={`↶ ټول ${folderAdmin.deletedFolders.length} حذف شوي فولډرونه بېرته فعال کړه`} onPress={restoreAllDeletedFolders} />}
            {(folderAdmin.deletedFolders || []).map(row => <View key={row.id} style={styles.lessonCard}>
              <View style={styles.flexText}><Text style={styles.lessonTitle}>{row.name}</Text><Text style={styles.smallMuted}>{row.section} · {row.parent ? `فرعي فولډر د ${row.parent}` : 'اصلي فولډر'}</Text><Text style={styles.smallMuted}>حذف: {row.deletedAt ? new Date(row.deletedAt).toLocaleString() : '—'}</Text></View>
              {hasPermission('manageFolders') ? <GoldButton title="فولډر بېرته فعال کړه" onPress={() => restoreDeletedFolder(row)} /> : null}
              {hasPermission('deleteFolders') ? <GoldButton title="تل لپاره حذف" secondary onPress={() => permanentlyDeleteFolderRecord(row)} /> : null}
            </View>)}
            {!(folderAdmin.deletedFolders || []).length ? <Text style={styles.emptyText}>حذف شوی فولډر نشته.</Text> : null}
          </ScrollView>
        )}

        {screen === 'settings' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("تنظیمات")}
              subtitle={t("د میراث اسلام شخصي تنظیمات")}
              onBack={goBack}
            />
            <TextInput value={settingsSearch} onChangeText={setSettingsSearch} placeholder="تنظیمات ولټوئ: ژبه، رنګ، خبرتیاوې..." placeholderTextColor={COLORS.muted} style={styles.designColorInput} textAlign="right" />

            {hasPermission('manageLibrary') && (!settingsSearch || ['backup','بیک','بیک‌اپ','restore','رغونه'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>بیک‌اپ او بیا رغونه</Text>
              <Text style={styles.smallMuted}>دا ZIP بیک‌اپ د اپ معلومات او هغه محلي آډیو، PDF او نور فایلونه هم رانغاړي چې د اپ په معلوماتو کې ثبت شوي وي. د بیک‌اپ فایل په موبایل یا کلاوډ کې خوندي کړئ.</Text>
              {backupBusy ? <View style={{ paddingVertical: 10, alignItems: 'center' }}><ActivityIndicator color={COLORS.gold} /><Text style={[styles.smallMuted, { marginTop: 7 }]}>{backupStatus || 'کار روان دی...'}</Text></View> : null}
              <GoldButton title={backupBusy ? 'مهرباني وکړئ انتظار...' : '⬆ بشپړ ZIP بیک‌اپ صادرول'} secondary onPress={exportManualBackup} />
              <GoldButton title={backupBusy ? 'مهرباني وکړئ انتظار...' : '⬇ بشپړ ZIP بیک‌اپ بېرته راوستل'} secondary onPress={importManualBackup} />
            </View>}

            {(!settingsSearch || ['cloudflare','آنلاین','کلاوډ','cloud','مدیر','اپلوډر','رول','صلاحیت','کاروونکي','منظوري','approval','permission','role'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <View style={styles.formCard}>
              {cloudflareUser && (cloudflareRole === 'superadmin' || cloudflareRoleData?.active !== false && cloudflareRoleData?.approvalAuthority === true || Object.values(cloudflareRoleData?.permissions || {}).some(value => value === true)) ? <>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د اډمین مدیریت</Text>
                <Text style={[styles.smallMuted, { marginTop: 6 }]}>{({ superadmin: 'ستر اډمین', admin: 'عمومي اډمین', sectionAdmin: 'د برخې اډمین', uploader: 'د موادو اپلوډر' })[cloudflareRole] || 'مجاز مدیر'} — {cloudflareStatus || 'حساب فعال دی.'}</Text>

                <Text style={[styles.fileSelected, { marginTop: 8 }]}>اوسنی رول: {({ superadmin: 'ستر اډمین', admin: 'عمومي اډمین', sectionAdmin: 'د برخې اډمین', uploader: 'د موادو اپلوډر', user: 'عادي کارن' })[cloudflareRole] || 'لا نه دی ټاکل شوی'}</Text>
                {(cloudflareRole === 'superadmin' || cloudflareRoleData?.active !== false && cloudflareRoleData?.approvalAuthority === true) ? <View style={{ marginTop: 12, padding: 10, borderWidth: 1, borderColor: COLORS.gold, borderRadius: 10 }}>
                  <Text style={[styles.cardHeading,{color:settings.headingColor}]}>د اډمینانو د بدلونونو د منظورۍ مرکز</Text>
                  <Text style={styles.smallMuted}>د اډمینانو د خپرولو، حذف، ترتیب او ټاکلو محتوايي بدلونونو غوښتنې دلته راځي. تر منظورۍ مخکې بدلونونه عامو کاروونکو ته نه ښکاري.</Text>
                  <GoldButton title="د منظورۍ په تمه غوښتنې تازه کړه" secondary onPress={loadApprovalRequests} />
                  {approvalRequests.map(item => <View key={item.id} style={{borderTopWidth:1,borderColor:COLORS.border,paddingVertical:9}}>
                    <Text style={{color:COLORS.white,textAlign:'left',fontWeight:'bold'}}>{item.actorEmail || item.actorUid}</Text>
                    <Text style={styles.smallMuted}>عملیه: {item.payload?.action || item.payload?.path || item.kind} · {item.createdAt || ''}</Text>
                    <Text style={styles.smallMuted}>غوښتنه: {item.payload?.body?.lessonId || item.payload?.path || item.payload?.action || 'د محتوا بدلون'}</Text>
                    <View style={{flexDirection:'row-reverse',gap:8,marginTop:6}}><GoldButton title="منظورول او تطبیقول" onPress={()=>decideApprovalRequest(item.id,'approve')} /><GoldButton title="ردول" secondary onPress={()=>decideApprovalRequest(item.id,'reject')} /></View>
                  </View>)}
                  {!approvalRequests.length ? <Text style={styles.smallMuted}>د انتظار غوښتنې لا نه دي لوستل شوې یا اوس مهال نشته.</Text> : null}
                </View> : null}
                {hasPermission('deleteContent') ? <GoldButton title={deletedLessonsBusy ? 'لېست لوستل کېږي...' : '♻ حذف شوي درسونه او بېرته راګرځول'} secondary onPress={loadDeletedLessons} /> : null}
                {hasPermission('manageLibrary') ? <>
                  <GoldButton title={cloudflareBusy ? 'مهرباني وکړئ انتظار...' : '↻ د پاتې آنلاین بدلونونو بیا همغږي'} secondary onPress={retryPendingCloudSync} />
                  <GoldButton title={cloudflareBusy ? 'مهرباني وکړئ انتظار...' : '⬆ عمومي کتابتون آنلاین ته پورته کول'} secondary onPress={uploadLibraryToCloudflare} />
                  <GoldButton title={cloudflareBusy ? 'مهرباني وکړئ انتظار...' : '⬇ له آنلاین کتابتون څخه بیا راوستل'} secondary onPress={restoreLibraryFromCloudflare} />
                  {cloudflareRole === 'superadmin' ? <>
                  <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 14 }]}>د رولونو مرکزي صلاحیتونه</Text>
                  <Text style={styles.smallMuted}>دا تنظیمات د هر رول ټولو اوسنیو او راتلونکو کاروونکو ته تطبیقېږي. د ستر اډمین صلاحیتونه نه محدودېږي.</Text>
                  <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7, marginTop: 8 }}>
                    {(['admin','sectionAdmin','uploader','user']).map(role => {
                      const labels = { admin:'عمومي اډمین', sectionAdmin:'د برخې اډمین', uploader:'اپلوډر', user:'عادي کارن' };
                      return <GoldButton key={role} title={`${permissionEditorRole === role ? '✓ ' : ''}${labels[role]}`} secondary onPress={() => setPermissionEditorRole(role)} />;
                    })}
                  </View>
                  <View style={{ marginTop: 10, padding: 10, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10 }}>
                    <Text style={[styles.cardHeading,{color:settings.headingColor}]}>{({admin:'عمومي اډمین',sectionAdmin:'د برخې اډمین',uploader:'اپلوډر',user:'عادي کارن'})[permissionEditorRole]} — عمومي اجازې</Text>
                    {ROLE_PERMISSION_OPTIONS.map(([key,label]) => <View key={key} style={styles.optionRow}><Text style={[styles.optionText,{color:settings.textColor,flex:1}]}>{label}</Text><Switch value={rolePermissionMatrix?.[permissionEditorRole]?.[key] === true} onValueChange={value => setRolePermissionMatrix(old => ({...old,[permissionEditorRole]:{...(old[permissionEditorRole]||{}),[key]:value}}))} trackColor={{false:COLORS.border,true:COLORS.green}} thumbColor={COLORS.gold}/></View>)}
                    <GoldButton title={cloudflareBusy ? 'ثبت کېږي...' : 'د رول عمومي صلاحیتونه ثبت کړه'} onPress={saveRolePermissionMatrix} />
                  </View>
                  <View style={{ marginTop: 18, padding: 10, borderWidth: 1, borderColor: COLORS.gold, borderRadius: 10 }}>
                    <Text style={[styles.cardHeading,{color:settings.headingColor}]}>د Gmail پرته موقتي همکار جوړول</Text>
                    <Text style={styles.smallMuted}>یوازې ستر اډمین حساب جوړوي. همکار به د کارن نوم او پاسورډ له لارې ننوځي؛ Gmail ته اړتیا نشته. پاسورډ لږ تر لږه ۱۰ توري وي.</Text>
                    <TextInput value={temporaryStaffName} onChangeText={setTemporaryStaffName} placeholder="د همکار بشپړ نوم" placeholderTextColor={COLORS.muted} style={[styles.designColorInput,{marginTop:8}]} textAlign="right" />
                    <TextInput value={temporaryStaffUsername} onChangeText={setTemporaryStaffUsername} placeholder="کارن نوم؛ لکه ahmad_01" placeholderTextColor={COLORS.muted} autoCapitalize="none" style={[styles.designColorInput,{marginTop:8}]} textAlign="left" />
                    <TextInput value={temporaryStaffPassword} onChangeText={setTemporaryStaffPassword} placeholder="لنډمهاله قوي پاسورډ (۱۰+ توري)" placeholderTextColor={COLORS.muted} secureTextEntry style={[styles.designColorInput,{marginTop:8}]} textAlign="left" />
                    <View style={{flexDirection:'row-reverse',alignItems:'center',justifyContent:'space-between',marginTop:8}}><Text style={[styles.optionText,{color:settings.textColor}]}>د سوال او جواب د عالم په توګه هم فعال شي</Text><Switch value={temporaryStaffQAScholar} onValueChange={setTemporaryStaffQAScholar} trackColor={{false:COLORS.border,true:COLORS.green}} thumbColor={COLORS.gold}/></View>
                    <GoldButton title={cloudflareBusy?'حساب جوړېږي...':'＋ موقتي همکار جوړ او صلاحیتونه ورکړه'} onPress={createTemporaryStaffAccount} />
                  </View>
                  <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 18 }]}>د کاروونکي رول او ځانګړې اجازې ټاکل</Text>
                  <TextInput value={newRoleEmail} onChangeText={setNewRoleEmail} placeholder="د کارن Gmail یا د موقتي همکار کارن نوم" placeholderTextColor={COLORS.muted} autoCapitalize="none" style={styles.designColorInput} textAlign="left" />
                  <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7, marginTop: 8 }}>
                    {(['superadmin', 'admin', 'sectionAdmin', 'uploader', 'user']).filter(role => cloudflareRole === 'superadmin' || !['superadmin', 'admin'].includes(role)).map(role => {
                      const labels = { superadmin: 'ستر اډمین', admin: 'عمومي اډمین', sectionAdmin: 'د برخې اډمین', uploader: 'اپلوډر', user: 'عادي کارن' };
                      return <GoldButton key={role} title={`${newRoleType === role ? '✓ ' : ''}${labels[role]}`} secondary onPress={() => { setNewRoleType(role); setNewRolePermissions({}); }} />;
                    })}
                  </View>
                  {!['superadmin','admin'].includes(newRoleType) ? <TextInput value={newRoleSections} onChangeText={setNewRoleSections} placeholder="د اجازې علمي برخې؛ هره برخه په نوې کرښه ولیکئ" placeholderTextColor={COLORS.muted} multiline style={[styles.designColorInput, { minHeight: 75, marginTop: 8 }]} textAlign="right" /> : null}
                  {!['superadmin','admin'].includes(newRoleType) ? <TextInput value={newRoleFolders} onChangeText={setNewRoleFolders} placeholder="اجازه لرونکي فولډرونه: برخه::فولډر (هر یو په نوې کرښه)" placeholderTextColor={COLORS.muted} multiline style={[styles.designColorInput, { minHeight: 68, marginTop: 8 }]} textAlign="right" /> : null}
                  {cloudflareRole === 'superadmin' ? <View style={{ marginTop: 12, padding: 10, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10 }}>
                    <Text style={[styles.cardHeading,{color:settings.headingColor}]}>د دې حساب ځانګړې استثناوې — د رول عمومي اجازه په بنسټیز ډول کارېږي</Text>
                    <Text style={styles.smallMuted}>رول وټاکئ، بیا د هماغه رول لپاره یوازې اړین صلاحیتونه فعال کړئ. ټول ناټاکل شوي صلاحیتونه بند پاتې کېږي.</Text>
                    {ROLE_PERMISSION_OPTIONS.map(([key,label]) => <View key={key} style={styles.optionRow}><Text style={[styles.optionText,{color:settings.textColor,flex:1}]}>{label}</Text><Switch value={newRoleType === 'superadmin' || (newRolePermissions[key] !== undefined ? newRolePermissions[key] === true : rolePermissionMatrix?.[newRoleType]?.[key] === true)} disabled={newRoleType === 'superadmin'} onValueChange={value => setNewRolePermissions(old => ({...old,[key]:value}))} trackColor={{false:COLORS.border,true:COLORS.green}} thumbColor={COLORS.gold}/></View>)}
                    <Text style={styles.smallMuted}>که د دې حساب ځانګړې اجازه ونه ټاکل شي، د رول مرکزي صلاحیتونه تطبیقېږي. د ستر اډمین بشپړ واکونه تل فعال دي.</Text>
                  </View> : null}
                  <GoldButton title={cloudflareBusy ? 'ثبت کېږي...' : 'د رول اجازه ثبت کړه'} onPress={assignCloudflareRole} />
                  </> : null}
                  {cloudflareRole === 'superadmin' ? <>
                    <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 18 }]}>د ټولو رولونو او کاروونکو مدیریت</Text>
                    <Text style={styles.smallMuted}>دا لېست تر ۵۰۰ ثبت شوو اداري حسابونو پورې ښيي. د هر حساب رول، حالت او ټاکل شوې علمي برخې/فولډرونه دلته کتلای شئ.</Text>
                    <GoldButton title="↻ د حسابونو لېست تازه کړه" secondary onPress={loadManagedUsers} />
                    {managedUsers.map(user => <View key={user.uid} style={{ borderTopWidth: 1, borderColor: COLORS.border, paddingVertical: 9 }}>
                      <Text style={{ color: COLORS.white, textAlign: 'left', fontWeight: 'bold' }}>{user.displayName || user.display_name || user.email || user.username || user.uid}{user.temporaryStaff ? ` · ${user.username || 'موقتي'}` : ''}</Text>
                      <Text style={styles.smallMuted}>رول: {({ superadmin: 'ستر اډمین', admin: 'عمومي اډمین', sectionAdmin: 'د برخې اډمین', uploader: 'اپلوډر', user: 'عادي کارن' })[user.role] || user.role} · حالت: {user.active ? 'فعال' : 'بند'}</Text>
                      {user.sectionKeys?.length ? <Text style={styles.smallMuted}>علمي برخې: {user.sectionKeys.join('، ')}</Text> : null}
                      {user.folderKeys?.length ? <Text style={styles.smallMuted}>فولډرونه: {user.folderKeys.join('، ')}</Text> : null}
                      {user.permissions && Object.keys(user.permissions).length ? <Text style={styles.smallMuted}>ځانګړې اجازې: {Object.entries(user.permissions).filter(([,v]) => v === true).map(([k]) => k).join('، ') || 'ټولې ځانګړې اجازې بندې دي'}</Text> : null}
                      <View style={styles.optionRow}><Text style={[styles.optionText,{color:settings.textColor,flex:1}]}>د بدلونونو د منظورۍ استازی</Text><Switch value={user.approvalAuthority===true} disabled={user.role==='superadmin'} onValueChange={value=>toggleApprovalDelegate(user,value)} trackColor={{false:COLORS.border,true:COLORS.green}} thumbColor={COLORS.gold}/></View>
                      <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7, marginTop: 6 }}>
                        <GoldButton title="اجازې سمول" secondary onPress={() => editManagedUser(user)} />
                        {user.uid !== cloudflareUser?.uid || user.role !== 'superadmin' ? <GoldButton title={user.active ? 'حساب بندول' : 'حساب فعالول'} secondary onPress={() => changeManagedUserStatus(user, !user.active)} /> : <Text style={styles.smallMuted}>اوسنی ستر اډمین</Text>}
                      </View>
                    </View>)}
                    {!managedUsers.length ? <Text style={styles.smallMuted}>د حسابونو لېست لا نه دی لوستل شوی؛ پورته تڼۍ کېکاږئ.</Text> : null}
                  </> : null}
                </> : null}
                {isReviewer ? <>
                  <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 14 }]}>د کتنې په تمه درسونه ({pendingLessons.length})</Text>
                  {pendingLessons.length ? pendingLessons.map(row => <View key={row.id} style={{ borderTopWidth: 1, borderColor: COLORS.border, paddingVertical: 9 }}>
                    <Text style={{ color: COLORS.white, textAlign: 'right', fontWeight: 'bold' }}>{row.item?.title || 'بې نومه درس'}</Text>
                    <Text style={styles.smallMuted}>{row.section || ''} / {row.folder || ''} · {row.status === 'admin_review' ? 'د عمومي اډمین وروستۍ کتنه' : 'د برخې لومړنۍ کتنه'}</Text>
                    {!!row.item?.description ? <Text style={[styles.smallMuted,{textAlign:'right',marginTop:4}]} numberOfLines={3}>{row.item.description}</Text> : null}
                    {!!(row.item?.bookTitle || row.item?.chapterTitle) ? <Text style={styles.smallMuted}>{[row.item?.bookTitle,row.item?.chapterTitle].filter(Boolean).join(' · ')}</Text> : null}
                    <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7, marginTop: 6 }}>
                      <GoldButton title="✎ اصلاح کول" secondary onPress={() => openPendingLessonEditor(row)} />
                      {(row.item?.audioTracks?.length ? row.item.audioTracks : (row.item?.audio ? [{id:'main',mediaId:row.item.audioMediaId,name:row.item.title}] : [])).filter(track => track?.mediaId).map(track => <GoldButton key={`${row.id}-${track.mediaId}`} title={pendingPreviewId===track.mediaId?'■ بندول':'▶ اورېدل'} secondary onPress={() => previewPendingAudio(row,track)} />)}
                      {row.item?.pdfMediaId ? <GoldButton title="▤ PDF کتل" secondary onPress={() => previewPendingPdf(row)} /> : null}
                      {!hasPermission('publish') ? <GoldButton title="✓ عمومي اډمین ته ولېږه" onPress={() => reviewPendingLesson(row.id, 'forward')} /> : <>
                        <GoldButton title="✓ تایید او خپرول" onPress={() => reviewPendingLesson(row.id, 'approve')} />
                        <GoldButton title="ردول" secondary onPress={() => reviewPendingLesson(row.id, 'reject')} />
                      </>}
                    </View>
                  </View>) : <Text style={styles.smallMuted}>اوس مهال د کتنې په تمه درس نشته.</Text>}
                  <GoldButton title="د کتنې لېست تازه کړه" secondary onPress={loadPendingLessons} />
                </> : null}
                {hasPermission('viewAudit') ? <View style={{ marginTop: 12, borderTopWidth: 1, borderColor: COLORS.border, paddingTop: 10 }}>
                  <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د اډمینانو د فعالیتونو تاریخچه</Text>
                  <GoldButton title="د وروستیو فعالیتونو ثبت ښکاره کړه" secondary onPress={loadAuditLogs} />
                  {auditLogs.map(row => <View key={row.id} style={{ paddingVertical: 6, borderBottomWidth: 1, borderColor: COLORS.border }}>
                    <Text style={{ color: COLORS.white, textAlign: 'right' }}>{({ role_assigned: 'د کارن رول وټاکل شو', lesson_forwarded_to_admin: 'درس عمومي اډمین ته ولېږل شو', lesson_published: 'درس خپور شو', lesson_rejected: 'درس رد شو', account_activated: 'حساب فعال شو', account_deactivated: 'حساب بند شو' })[row.action] || row.action}</Text>
                    <Text style={styles.smallMuted}>{row.target || ''} · {row.createdAt?.toDate ? row.createdAt.toDate().toLocaleString() : 'وخت ثبت شو'}</Text>
                    {row.details?.oldRole || row.details?.newRole ? <Text style={styles.smallMuted}>رول: {row.details?.oldRole || 'نوی حساب'} ← {row.details?.newRole || ''}</Text> : null}
                    {row.details?.permissions ? <Text style={styles.smallMuted}>د اجازو بدلون: {Object.entries(row.details.permissions).map(([key,value]) => `${key}: ${value ? 'فعاله' : 'بنده'}`).join('، ')}</Text> : null}
                  </View>)}
                </View> : null}
                {cloudflareRole === 'sectionAdmin' ? <Text style={styles.smallMuted}>تاسو په خپلو ټاکل شوو علمي برخو کې درسونه او فایلونه ثبتولای شئ، د هماغو برخو Pending درسونه کتلی شئ او عمومي اډمین ته یې لېږلای شئ؛ وروستی خپرول د عمومي اډمین واک دی.</Text> : null}
                {cloudflareRole === 'uploader' ? <Text style={styles.smallMuted}>تاسو یوازې خپلو ته ټاکل شوو فولډرونو ته درسونه او فایلونه پورته کولی شئ. خپرول د اډمین له تایید وروسته کېږي.</Text> : null}
                {cloudflareRole === 'user' ? <Text style={styles.smallMuted}>دا حساب د مدیریت یا اپلوډ اجازه نه لري؛ یوازې خپاره شوي مواد کارولی شي.</Text> : null}
                <GoldButton title="له Cloudflare څخه وتل" secondary onPress={cloudflareAdminLogout} />
              </> : cloudflareUser ? <>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>حساب تایید شو</Text>
                <Text style={styles.smallMuted}>دا حساب د مدیریت اجازه نه لري. که دا د Cloudflare په Secret کې ټاکل شوی اصلي Gmail وي، د ستر اډمین د فعالولو غوښتنه دلته لېږلای شئ. سرور به د Gmail او د پخواني ستر اډمین د موجودیت امنیتي شرطونه پخپله تایید کړي.</Text>
                <GoldButton title={cloudflareBusy ? 'مهرباني وکړئ انتظار...' : 'د ټاکل شوي Gmail ستر اډمین فعالول'} onPress={bootstrapMySuperAdminAccess} />
                <GoldButton title="له حسابه وتل" secondary onPress={cloudflareAdminLogout} />
              </> : <>
                <GoldButton title={cloudflareLoginExpanded ? 'د ننوتلو برخه پټه کړه' : 'د اډمین / اپلوډر ننوتل'} secondary onPress={() => setCloudflareLoginExpanded(value => !value)} />
                {cloudflareLoginExpanded ? <>
                  <TextInput value={cloudflareEmail} onChangeText={setCloudflareEmail} placeholder="Gmail یا موقتي کارن نوم" placeholderTextColor={COLORS.muted} autoCapitalize="none" autoCorrect={false} style={[styles.designColorInput, { marginTop: 10 }]} textAlign="left" />
                  <TextInput value={cloudflarePassword} onChangeText={setCloudflarePassword} placeholder="پاسورډ" placeholderTextColor={COLORS.muted} secureTextEntry style={[styles.designColorInput, { marginTop: 8 }]} textAlign="left" />
                  <GoldButton title={cloudflareBusy ? 'نښلول کېږي...' : 'حساب ته ننوتل'} secondary onPress={cloudflareAdminLogin} />
                  <GoldButton title={cloudflareBusy ? 'حساب جوړېږي...' : '＋ نوی حساب جوړول'} onPress={cloudflareCreateAccount} />
                  {cloudflarePendingEmail ? <>
                    <Text style={[styles.smallMuted, { marginTop: 10 }]}>د تایید کوډ دې ایمیل ته لېږل شوی: {cloudflarePendingEmail}</Text>
                    <TextInput value={cloudflareOtp} onChangeText={value => setCloudflareOtp(value.replace(/[^0-9]/g, '').slice(0, 6))} placeholder="شپږ عددي کوډ" placeholderTextColor={COLORS.muted} keyboardType="number-pad" maxLength={6} style={[styles.designColorInput, { marginTop: 8 }]} textAlign="center" />
                    <GoldButton title={cloudflareBusy ? 'تایید کېږي...' : 'د Gmail کوډ تاییدول'} onPress={verifyCloudflareEmailCode} />
                    <GoldButton title={cloudflareBusy ? 'لېږل کېږي...' : 'نوی کوډ بیا لېږل'} secondary onPress={resendCloudflareEmailCode} />
                  </> : null}
                  <Text style={styles.smallMuted}>د عادي نوي حساب لپاره Gmail تایید اړین دی. موقتي همکاران دې د ستر اډمین له خوا جوړ شوي کارن نوم او پاسورډ وکاروي.</Text>
                </> : null}
              </>}
              {cloudflareBusy ? <View style={{ paddingVertical: 8, alignItems: 'center' }}><ActivityIndicator color={COLORS.gold} /><Text style={styles.smallMuted}>د ننوتلو غوښتنه روانه ده...</Text></View> : null}
            </View>}

            {(!settingsSearch || 'ژبه language'.includes(settingsSearch.trim().toLowerCase())) && <>
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>
              {t("د اپلیکیشن ژبه")}</Text>

            {LANGUAGES.map(language => (
              <TouchableOpacity
                key={language}
                style={styles.optionRow}
                onPress={() => updateSettings({ language })}
              >
                <Text style={[styles.optionText, { color: settings.textColor }]}>
                  {language}
                </Text>

                <Text style={styles.optionCheck}>
                  {settings.language === language ? '✓' : '○'}
                </Text>
              </TouchableOpacity>
            ))}

            </>}
            {(!settingsSearch || ['آډیو','پوښ','audio','cover'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د آډیو پوښ شخصي ډیزاین")}</Text>
              <Field textColor={settings.textColor} label={t("د پوښ اصلي لیکنه")} value={settings.audioCoverText || 'میراث اسلام'} onChangeText={value => updateSettings({ audioCoverText: value })} placeholder={t("د پوښ سرلیک")} />
              <Field textColor={settings.textColor} label={t("لاندې لیکنه / اعلان")} value={settings.audioCoverSubtitle || ''} onChangeText={value => updateSettings({ audioCoverSubtitle: value })} placeholder={t("اختیاري پیغام")} />
              <Field textColor={settings.textColor} label={t("د پوښ شالید رنګ (HEX)")} value={settings.audioCoverBackground || '#123D2A'} onChangeText={value => updateSettings({ audioCoverBackground: value })} placeholder="#123D2A" />
              <Field textColor={settings.textColor} label={t("د لیکنې رنګ (HEX)")} value={settings.audioCoverTextColor || '#E4C879'} onChangeText={value => updateSettings({ audioCoverTextColor: value })} placeholder="#E4C879" />
              <GoldButton title={t("🖼️ د پوښ خپل عکس وټاکئ")} secondary onPress={pickAudioCoverImage} />
              {settings.audioCoverImageUri ? <GoldButton title={t("د پوښ عکس لرې کړئ")} secondary onPress={() => updateSettings({ audioCoverImageUri: '' })} /> : null}
              <View style={{ height: 170, borderRadius: 14, overflow: 'hidden', marginTop: 10, backgroundColor: settings.audioCoverBackground || '#123D2A', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.gold }}>
                {settings.audioCoverImageUri ? <Image source={{ uri: settings.audioCoverImageUri }} style={{ position: 'absolute', width: '100%', height: '100%' }} resizeMode="cover" /> : null}
                <Text style={{ color: settings.audioCoverTextColor || COLORS.gold, fontSize: 20, fontWeight: 'bold', textAlign: 'center' }}>{settings.audioCoverText || 'میراث اسلام'}</Text>
                <Text style={{ color: settings.audioCoverTextColor || COLORS.gold, fontSize: 12, textAlign: 'center', marginTop: 8 }}>{settings.audioCoverSubtitle || ''}</Text>
              </View>
              <Text style={styles.smallMuted}>{t("دا عمومي پوښ په ټولو آډیو درسونو کې کارېږي. د کتاب/فولډر لپاره جلا پوښ به په بل پرمختګ کې ورزیات کړو.")}</Text>
            </View>}

            {(!settingsSearch || ['رنګ','رنګونه','متن','سرلیک','ډیزاین','color','colors','design','text'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <TouchableOpacity style={styles.optionRow} onPress={() => setShowColorSettings(value => !value)}><Text style={[styles.optionText, { color: settings.textColor }]}>🎨 د رنګونو او بڼې تنظیمات {showColorSettings ? '−' : '+'}</Text><Ionicons name={showColorSettings ? 'chevron-up' : 'chevron-down'} size={18} color={COLORS.gold} /></TouchableOpacity>}
            {showColorSettings && (!settingsSearch || ['رنګ','رنګونه','متن','سرلیک','ډیزاین','color','colors','design','text'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <>
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>
                {t("د متن رنګ")}</Text>

              {[
                { label: 'سپین', value: '#F5F0E4' },
                { label: 'طلایي', value: '#D6B56D' },
                { label: 'روښانه شین', value: '#A9C6A7' },
                { label: 'آسماني', value: '#8BD3FF' },
                { label: 'فیروزه يي', value: '#65D6C4' },
                { label: 'ارغواني', value: '#C5A3FF' },
                { label: 'ګلابي', value: '#F0A6C8' },
                { label: 'نارنجي', value: '#FFB36B' },
                { label: 'سور', value: '#FF7777' },
                { label: 'نیلي', value: '#7FA8FF' },
                { label: 'لیمويي', value: '#D7E879' },
                { label: 'سپک خړ', value: '#D5DCE5' },
                { label: 'کریم', value: '#F2D6AE' },
                { label: 'مرجاني', value: '#FF8F82' },
                { label: 'نعنايي', value: '#9DE2B3' },
                { label: 'سپک بنفش', value: '#D9B8F2' }
              ].map(color => (
                <TouchableOpacity
                  key={color.value}
                  style={styles.optionRow}
                  onPress={() => updateSettings({ textColor: color.value })}
                >
                  <Text style={[styles.optionText, { color: settings.textColor }]}>{t(color.label)}</Text>
                  <View style={[styles.colorCircle, { backgroundColor: color.value, borderWidth: settings.textColor === color.value ? 3 : 1, borderColor: settings.textColor === color.value ? COLORS.gold : COLORS.border }]} />
                </TouchableOpacity>
              ))}
              <Text style={[styles.bodyText, { color: settings.textColor }]}>د متن د رنګ نمونه: میراث اسلام – اسلامي علمي کتابتون</Text>
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د سرلیکونو رنګ")}</Text>
              {[
                { label: 'طلایي', value: '#F0DDAA' },
                { label: 'سپین', value: '#FFFFFF' },
                { label: 'آسماني', value: '#8BD3FF' },
                { label: 'ارغواني', value: '#C5A3FF' },
                { label: 'ګلابي', value: '#F0A6C8' },
                { label: 'فیروزه يي', value: '#65D6C4' },
                { label: 'نارنجي', value: '#FFB36B' },
                { label: 'لیمويي', value: '#D7E879' }
              ].map(color => (
                <TouchableOpacity key={color.value} style={styles.optionRow} onPress={() => updateSettings({ headingColor: color.value })}>
                  <Text style={[styles.optionText, { color: settings.headingColor }]}>{t(color.label)}</Text>
                  <View style={[styles.colorCircle, { backgroundColor: color.value, borderWidth: settings.headingColor === color.value ? 3 : 1, borderColor: settings.headingColor === color.value ? COLORS.gold : COLORS.border }]} />
                </TouchableOpacity>
              ))}
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د سرلیک نمونه – میراث اسلام")}</Text>
            </View>

            </>}
            {hasPermission('editSettings') && (!settingsSearch || ['فونټ','font','fontfamily','عمومي فونټ','settings'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د ټول اپلیکیشن عمومي فونټ")}</Text>
              <Text style={styles.smallMuted}>{t("دا انتخاب د اپلیکیشن پر ټولو متنونو او د لیکلو پر ساحو تطبیقېږي؛ د هر فولډر ځانګړی فونټ بیا جلا ټاکل کېدای شي.")}</Text>
              {['System', 'sans-serif', 'sans-serif-medium', 'sans-serif-condensed', 'sans-serif-light', 'serif', 'monospace', 'cursive'].map(font => (
                <TouchableOpacity key={font} onPress={() => updateSettings({ fontFamily: font })} style={[styles.designChoice, settings.fontFamily === font && styles.designChoiceActive]}>
                  <Text style={styles.designChoiceText}>{font === 'System' ? t('اصلي فونټ') : font}</Text>
                  {settings.fontFamily === font ? <Text style={styles.optionCheck}>✓</Text> : null}
                </TouchableOpacity>
              ))}
              <GoldButton title={t("＋ له موبایل څخه TTF / OTF فونټ وارد کړئ")} secondary onPress={chooseCustomFont} />
              {settings.customFontName ? <><Text style={styles.smallMuted}>{t("وارد شوی فونټ:")} {settings.customFontName}</Text><GoldButton title={t("وارد شوی فونټ بیا فعال کړه")} secondary onPress={() => updateSettings({ fontFamily: settings.customFontFamily || settings.fontFamily })} /></> : null}
            </View>}
            {hasPermission('editHomeDesign') && (!settingsSearch || ['ډیزاین','کورپاڼه','design','home'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>
                {t("د کورپاڼې ډیزاین او شخصي اختیارونه")}</Text>
              <Text style={styles.mutedText}>{t("د فولډرونو اندازه، رنګونه، لیکدود، چوکاټ او د کورپاڼې عمومي بڼه پخپله تنظیم کړئ.")}</Text>
              <GoldButton title={t("د کورپاڼې ډیزاین تنظیمول")} onPress={() => setScreen('homeDesign')} />
            </View>}

            {(!settingsSearch || ['خبرتیا','notifications','notification'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>
                {t("خبرتیاوې")}</Text>

              <View style={styles.optionRow}>
                <Text style={[styles.optionText, { color: settings.textColor }]}>
                  {t("خبرتیاوې فعالې وي")}</Text>

                <Switch
                  value={settings.notificationsEnabled}
                  onValueChange={value =>
                    updateSettings({
                      notificationsEnabled: value
                    })
                  }
                  trackColor={{
                    false: COLORS.border,
                    true: COLORS.greenLight
                  }}
                  thumbColor={COLORS.gold}
                />
              </View>
            </View>}

            {(!settingsSearch || ['لمونځ','prayer','وخت'].some(word => settingsSearch.trim().toLowerCase().includes(word) || word.includes(settingsSearch.trim().toLowerCase()))) && <GoldButton
              title={t("د لمانځه تنظیمات")}
              onPress={() => setScreen('prayer')}
            />}

            <GoldButton
              title="کورپاڼې ته ستنېدل"
              secondary
              onPress={() => setScreen('home')}
            />
          </ScrollView>
        )}

        {screen === 'homeDesign' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={t("د کورپاڼې ډیزاین")} subtitle={t("ټول رنګونه او فولډرونه په خپل اختیار برابر کړئ")} onBack={() => setScreen('settings')} />

            {String(cloudflareRole || '').toLowerCase() === 'superadmin' && <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د عامو کاروونکو لپاره د تشو فولډرونو تنظیم</Text>
              <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }}>
                <Text style={{ color: settings.textColor, flex: 1, textAlign: 'right', fontWeight: 'bold' }}>تش فولډرونه پټ کړئ</Text>
                <Switch
                  value={!!homeDesign.hideEmptyFoldersForPublic}
                  onValueChange={value => updateHomeDesign({ hideEmptyFoldersForPublic: value })}
                  trackColor={{ false: '#777777', true: '#247A4A' }}
                  thumbColor={homeDesign.hideEmptyFoldersForPublic ? COLORS.gold : '#EEEEEE'}
                />
              </View>
              <Text style={styles.smallMuted}>دا تنظیم یوازې عامو کاروونکو ته تطبیقېږي؛ مدیران به ټول فولډرونه ویني.</Text>
            </View>}

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د آډیو پلیر د رنګونو او فونټ تنظیم</Text>
              <Text style={styles.smallMuted}>دا تنظیمات د آډیو پلیر پر شالید، متن، د کنټرول نښو او چوکاټ تطبیقېږي.</Text>
              {[{key:'audioPlayerBackground',label:'د پلیر شالید'},{key:'audioPlayerTextColor',label:'د پلیر لیکلو رنګ'},{key:'audioPlayerIconColor',label:'د آیکنونو او پرمختګ کرښې رنګ'},{key:'audioPlayerBorderColor',label:'د چوکاټ رنګ'}].map(item => <View key={item.key}>
                <Text style={styles.designLabel}>{item.label} (HEX)</Text>
                <View style={{flexDirection:'row-reverse',alignItems:'center',gap:8}}>
                  <View style={{width:30,height:30,borderRadius:8,backgroundColor:homeDesign[item.key],borderWidth:1,borderColor:COLORS.border}}/>
                  <TextInput value={homeDesign[item.key] || ''} onChangeText={value => updateHomeDesign({[item.key]:value})} autoCapitalize="characters" placeholder="#FFFFFF" placeholderTextColor={COLORS.muted} style={[styles.designColorInput,{flex:1}]}/>
                </View>
                <View style={styles.designColorGrid}>{HOME_COLOR_OPTIONS.map(color => <TouchableOpacity key={color} onPress={() => updateHomeDesign({[item.key]:color})} style={[styles.designColorButton,{backgroundColor:color,borderColor:homeDesign[item.key]===color?COLORS.gold:COLORS.border,borderWidth:homeDesign[item.key]===color?3:1}]}/>)}</View>
              </View>)}
              <Text style={styles.designLabel}>د پلیر فونټ</Text>
              <View style={styles.designOptionRow}>{['System','sans-serif','sans-serif-medium','serif','monospace'].map(font => <TouchableOpacity key={font} onPress={() => updateHomeDesign({audioPlayerFontFamily:font})} style={[styles.designChoice,homeDesign.audioPlayerFontFamily===font&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>{font}</Text></TouchableOpacity>)}</View>
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د علمي برخو او مشایخو د فولډرونو بڼه</Text>
              <Text style={styles.smallMuted}>عمومي رنګونه د لاندې فولډرونو لپاره وټاکئ؛ د ځانګړي فولډر تنظیم د نوم له مخې جلا ساتل کېږي.</Text>
              <Text style={styles.designLabel}>د علمي برخې / مشایخ فولډر وټاکئ</Text>
              <View style={styles.designFolderList}>
                {SECTIONS.map(section => <TouchableOpacity key={`sec-${section}`} onPress={() => setDesignFolderKey(academicFolderDesignKey(section,'__ALL__'))} style={[styles.designFolderChoice,designFolderKey===academicFolderDesignKey(section,'__ALL__')&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>{localizeAcademicName(section,settings.language)} – ټول فولډرونه</Text></TouchableOpacity>)}
                {scholarNames.map(scholar => <TouchableOpacity key={`sch-${scholar}`} onPress={() => setDesignFolderKey(academicFolderDesignKey('__SCHOLAR__','__ALL__',scholar))} style={[styles.designFolderChoice,designFolderKey===academicFolderDesignKey('__SCHOLAR__','__ALL__',scholar)&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>د {scholar} ټول فولډرونه</Text></TouchableOpacity>)}
              </View>
              <Text style={styles.smallMuted}>د ټاکلي عمومي فولډر رنګونه</Text>
              {[{key:'folderBackground',label:'شالید'},{key:'folderTextColor',label:'لیکل'},{key:'folderIconColor',label:'آیکنونه'},{key:'folderBorderColor',label:'چوکاټ'}].map(item => <View key={item.key}><Text style={styles.designLabel}>{item.label}</Text><View style={styles.designColorGrid}>{HOME_COLOR_OPTIONS.map(color => <TouchableOpacity key={color} onPress={() => updateHomeDesign({[item.key]:color},designFolderKey)} style={[styles.designColorButton,{backgroundColor:color,borderColor:getHomeFolderDesign(designFolderKey)[item.key]===color?COLORS.gold:COLORS.border,borderWidth:getHomeFolderDesign(designFolderKey)[item.key]===color?3:1}]}/>)}</View></View>)}
              <Text style={styles.designLabel}>د ځانګړي فولډر تنظیم – لومړی علمي برخه وټاکئ</Text>
              <View style={styles.designOptionRow}>
                {SECTIONS.map(section => <TouchableOpacity key={`browse-sec-${section}`} onPress={() => { setDesignBrowseSection(section); setDesignBrowseScholar(''); }} style={[styles.designChoice, designBrowseSection===section && styles.designChoiceActive]}><Text style={styles.designChoiceText}>{localizeAcademicName(section,settings.language)}</Text></TouchableOpacity>)}
              </View>
              {scholarNames.length > 0 && <>
                <Text style={styles.smallMuted}>د مشایخو ځانګړی فولډر (اختیاري)</Text>
                <View style={styles.designOptionRow}>
                  <TouchableOpacity onPress={() => setDesignBrowseScholar('')} style={[styles.designChoice,!designBrowseScholar&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>عمومي علمي برخه</Text></TouchableOpacity>
                  {scholarNames.map(scholar => <TouchableOpacity key={`browse-sch-${scholar}`} onPress={() => setDesignBrowseScholar(scholar)} style={[styles.designChoice,designBrowseScholar===scholar&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>{scholar}</Text></TouchableOpacity>)}
                </View>
              </>}
              <View style={styles.designFolderList}>
                {getSectionFolders(designBrowseSection).map(folder => { const key=academicFolderDesignKey(designBrowseSection,folder.name,designBrowseScholar); return <TouchableOpacity key={key} onPress={() => setDesignFolderKey(key)} style={[styles.designFolderChoice,designFolderKey===key&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>{localizeAcademicName(folder.name,settings.language)}</Text></TouchableOpacity>; })}
              </View>
              {['folderBackground','folderTextColor','folderIconColor','folderBorderColor'].map(key => <View key={`specific-${key}`}><Text style={styles.designLabel}>ځانګړی {({folderBackground:'شالید',folderTextColor:'لیکل',folderIconColor:'آیکنونه',folderBorderColor:'چوکاټ'})[key]} رنګ</Text><View style={styles.designColorGrid}>{HOME_COLOR_OPTIONS.map(color => <TouchableOpacity key={color} onPress={() => updateHomeDesign({[key]:color},designFolderKey)} style={[styles.designColorButton,{backgroundColor:color,borderColor:getHomeFolderDesign(designFolderKey)[key]===color?COLORS.gold:COLORS.border}]}/>)}</View></View>)}
              <Text style={styles.designLabel}>د ټاکلي فولډر فونټ</Text>
              <View style={styles.designOptionRow}>{['System','sans-serif','sans-serif-medium','sans-serif-condensed','serif','monospace'].map(font => <TouchableOpacity key={font} onPress={() => updateHomeDesign({fontFamily:font},designFolderKey)} style={[styles.designChoice,getHomeFolderDesign(designFolderKey).fontFamily===font&&styles.designChoiceActive]}><Text style={styles.designChoiceText}>{font}</Text></TouchableOpacity>)}</View>
              <Text style={styles.designLabel}>د لیکلو اندازه: {getHomeFolderDesign(designFolderKey).titleSize}</Text>
              <View style={styles.designOptionRow}><TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({titleSize:Math.max(9,(getHomeFolderDesign(designFolderKey).titleSize||14)-1)},designFolderKey)}><Text style={styles.designStepText}>− کوچنی</Text></TouchableOpacity><TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({titleSize:Math.min(26,(getHomeFolderDesign(designFolderKey).titleSize||14)+1)},designFolderKey)}><Text style={styles.designStepText}>+ غټ</Text></TouchableOpacity></View>
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>دروس المشایخ – د نومونو تنظیم</Text>
              <Field textColor={settings.textColor} label="د فولډر نوم" value={homeDesign.scholarsTitle || 'دروس المشایخ'} onChangeText={value => updateHomeDesign({ scholarsTitle: value })} placeholder="د فولډر نوم" />
              <Field textColor={settings.textColor} label="لاندې فرعي عنوان" value={homeDesign.scholarsSubtitle || 'د علماوو او مشایخو علمي درسونه'} onChangeText={value => updateHomeDesign({ scholarsSubtitle: value })} placeholder="فرعي عنوان" />
              <Field textColor={settings.textColor} label="د اپلېکېشن اصلي سرلیک" value={homeDesign.appTitle || 'میراث اسلام'} onChangeText={value => updateHomeDesign({ appTitle: value })} placeholder="میراث اسلام" />
              <Field textColor={settings.textColor} label="د اصلي سرلیک لاندې لیکنه" value={homeDesign.appSubtitle || 'د قرآن او سنت د علمونو مرکز'} onChangeText={value => updateHomeDesign({ appSubtitle: value })} placeholder="د قرآن او سنت د علمونو مرکز" />
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>د لمانځه د ټولو کارتونو ګډ ډیزاین</Text>
              <Field textColor={settings.textColor} label="د ټولو وختونو ګډ شالید (HEX)" value={homeDesign.prayerGlobalBackground || "#0A4A2D"} onChangeText={value => updateHomeDesign({ prayerGlobalBackground: value })} placeholder="#0A4A2D" />
              <Field textColor={settings.textColor} label="د ټولو وختونو د متن رنګ (HEX)" value={homeDesign.prayerGlobalTextColor || '#FFFFFF'} onChangeText={value => updateHomeDesign({ prayerGlobalTextColor: value })} placeholder="#FFFFFF" />
              <Field textColor={settings.textColor} label="د ټولو وختونو ګډ فونټ" value={homeDesign.prayerGlobalFontFamily || 'System'} onChangeText={value => updateHomeDesign({ prayerGlobalFontFamily: value })} placeholder="System" />
              <Field textColor={settings.textColor} label="د روان وخت د کارت شالید (HEX)" value={homeDesign.activePrayerBackground || '#D4AF37'} onChangeText={value => updateHomeDesign({ activePrayerBackground: value })} placeholder="#D4AF37" />
              <Field textColor={settings.textColor} label="د روان وخت د لیک رنګ (HEX)" value={homeDesign.activePrayerTextColor || '#123B2B'} onChangeText={value => updateHomeDesign({ activePrayerTextColor: value })} placeholder="#123B2B" />
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>د لمانځه د کارت نومونه</Text>
              <Field textColor={settings.textColor} label="د لمانځه د کارت سرلیک" value={homeDesign.prayerTitle || 'اوقات الصلاة'} onChangeText={value => updateHomeDesign({ prayerTitle: value })} placeholder="اوقات الصلاة" />
              {PRAYERS.map(prayer => <Field key={prayer.key} textColor={settings.textColor} label={`${prayer.title} – نوی نوم`} value={homeDesign.prayerLabels?.[prayer.key] || prayer.title} onChangeText={value => updateHomeDesign({ prayerLabels: { ...(homeDesign.prayerLabels || {}), [prayer.key]: value } })} placeholder={prayer.title} />)}
              {PRAYERS.map(prayer => <View key={`prayer-style-${prayer.key}`}>
                <Field textColor={settings.textColor} label={`${prayer.title} – د کارت شالید (HEX)`} value={homeDesign.prayerTiles?.[prayer.key]?.background || ''} onChangeText={value => updateHomeDesign({ prayerTiles: { ...(homeDesign.prayerTiles || {}), [prayer.key]: { ...(homeDesign.prayerTiles?.[prayer.key] || {}), background: value } } })} placeholder="د ګډ رنګ کارول" />
                <Field textColor={settings.textColor} label={`${prayer.title} – د لیک رنګ (HEX)`} value={homeDesign.prayerTiles?.[prayer.key]?.textColor || ''} onChangeText={value => updateHomeDesign({ prayerTiles: { ...(homeDesign.prayerTiles || {}), [prayer.key]: { ...(homeDesign.prayerTiles?.[prayer.key] || {}), textColor: value } } })} placeholder="د ګډ رنګ کارول" />
                <Field textColor={settings.textColor} label={`${prayer.title} – فونټ`} value={homeDesign.prayerTiles?.[prayer.key]?.fontFamily || ''} onChangeText={value => updateHomeDesign({ prayerTiles: { ...(homeDesign.prayerTiles || {}), [prayer.key]: { ...(homeDesign.prayerTiles?.[prayer.key] || {}), fontFamily: value } } })} placeholder="د ګډ فونټ کارول" />
              </View>)}
              <Field textColor={settings.textColor} label="د اشراق نوم" value={homeDesign.ishraqLabel || 'اشراق (تقريبي)'} onChangeText={value => updateHomeDesign({ ishraqLabel: value })} placeholder="اشراق (تقريبي)" />
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>د لاندې مینو نومونه او نښې</Text>
              {[{key:'library',label:'کتابتون',icon:'library-outline'},{key:'adhkar',label:'اذکار',icon:'moon-outline'},{key:'notes',label:'نوټونه',icon:'document-text-outline'},{key:'settings',label:'تنظیمات',icon:'settings-outline'},{key:'home',label:'کور',icon:'home'}].map(item => <View key={item.key}><Field textColor={settings.textColor} label={`${item.label} – نوی نوم`} value={homeDesign.bottomNavLabels?.[item.key] || item.label} onChangeText={value => updateHomeDesign({ bottomNavLabels: { ...(homeDesign.bottomNavLabels || {}), [item.key]: value } })} placeholder={item.label} /><Field textColor={settings.textColor} label="د نښې نوم (Ionicons)" value={homeDesign.bottomNavIcons?.[item.key] || item.icon} onChangeText={value => updateHomeDesign({ bottomNavIcons: { ...(homeDesign.bottomNavIcons || {}), [item.key]: value } })} placeholder={item.icon} /></View>)}
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>د کورپاڼې د علمي برخو نومونه او نښې</Text>
              {HOME_SECTION_GROUPS.map(group => {
                const cfg = homeDesign.homeGroups?.[group.key] || {};
                return <View key={group.key} style={{ marginBottom: 10 }}>
                  <Field textColor={settings.textColor} label={`${group.title} – نوی نوم`} value={cfg.title || group.title} onChangeText={value => updateHomeDesign({ homeGroups: { ...(homeDesign.homeGroups || {}), [group.key]: { ...cfg, title: value } } })} placeholder={group.title} />
                  <Field textColor={settings.textColor} label="د نښې نوم (Ionicons)" value={cfg.icon || group.icon} onChangeText={value => updateHomeDesign({ homeGroups: { ...(homeDesign.homeGroups || {}), [group.key]: { ...cfg, icon: value } } })} placeholder={group.icon} />
                </View>;
              })}
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>د کورپاڼې د چټکو برخو نومونه او نښې</Text>
              {HOME_FOLDER_OPTIONS.filter(item => item.key.startsWith('shortcut_') || item.key.startsWith('wide_') || item.key === 'search' || item.key === 'download_all').map(item => (
                <View key={item.key}>
                  <Field textColor={settings.textColor} label={`${item.label} – نوی نوم`} value={homeDesign.homeLabels?.[item.key] || item.label} onChangeText={value => updateHomeDesign({ homeLabels: { ...(homeDesign.homeLabels || {}), [item.key]: value } })} placeholder={item.label} />
                  {homeDesign.homeIcons?.[item.key] !== undefined || item.key.startsWith('shortcut_') || item.key.startsWith('wide_') || item.key === 'search' || item.key === 'download_all' ? <Field textColor={settings.textColor} label="د نښې نوم (Ionicons)" value={homeDesign.homeIcons?.[item.key] || ({ shortcut_0: 'heart-outline', shortcut_1: 'help-circle-outline', shortcut_2: 'library-outline', shortcut_3: 'school-outline', wide_0: 'moon-outline', wide_1: 'document-text-outline', search: 'search-outline', download_all: 'cloud-download-outline' }[item.key])} onChangeText={value => updateHomeDesign({ homeIcons: { ...(homeDesign.homeIcons || {}), [item.key]: value } })} placeholder="book-outline" /> : null}
                </View>
              ))}
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 14 }]}>د کورپاڼې نوی فولډر / کارت اضافه کړئ</Text>
              <Field textColor={settings.textColor} label="د کارت سرلیک" value={newHomeCardTitle} onChangeText={setNewHomeCardTitle} placeholder="نوی سرلیک" />
              <Field textColor={settings.textColor} label="د کارت فرعي لیکنه (اختیاري)" value={newHomeCardSubtitle} onChangeText={setNewHomeCardSubtitle} placeholder="لنډ وضاحت" />
              <Field textColor={settings.textColor} label="اړونده علمي برخه – دقیق نوم" value={newHomeCardSection} onChangeText={setNewHomeCardSection} placeholder="لکه: فقه او فروع" />
              <Field textColor={settings.textColor} label="د نښې نوم (Ionicons)" value={newHomeCardIcon} onChangeText={setNewHomeCardIcon} placeholder="folder-outline" />
              <GoldButton title="＋ کورپاڼې ته نوی کارت اضافه کړئ" onPress={addCustomHomeCard} />
              {(homeDesign.customHomeCards || []).map(card => <View key={card.id} style={{ marginTop: 8, padding: 8, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10 }}>
                <Field textColor={settings.textColor} label="د کارت نوم" value={card.title} onChangeText={value => updateCustomHomeCard(card.id, { title: value })} placeholder="سرلیک" />
                <Field textColor={settings.textColor} label="فرعي لیکنه" value={card.subtitle || ''} onChangeText={value => updateCustomHomeCard(card.id, { subtitle: value })} placeholder="فرعي لیکنه" />
                <Field textColor={settings.textColor} label="د نښې نوم" value={card.icon || 'folder-outline'} onChangeText={value => updateCustomHomeCard(card.id, { icon: value })} placeholder="folder-outline" />
                <GoldButton title="دا کارت حذف کړئ" secondary onPress={() => deleteCustomHomeCard(card.id)} />
              </View>)}
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>د فرعي فولډرونو جلا ډیزاین</Text>
              <Text style={styles.designLabel}>د فرعي فولډر شالید رنګ</Text>
              <View style={styles.designColorGrid}>{HOME_COLOR_OPTIONS.slice(0, 12).map(color => <TouchableOpacity key={color} onPress={() => updateHomeDesign({ subFolderBackground: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.subFolderBackground === color ? COLORS.gold : COLORS.border }]} />)}</View>
              <Text style={styles.designLabel}>د فرعي فولډر د لیکلو رنګ</Text>
              <View style={styles.designColorGrid}>{HOME_COLOR_OPTIONS.slice(12).map(color => <TouchableOpacity key={color} onPress={() => updateHomeDesign({ subFolderTextColor: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.subFolderTextColor === color ? COLORS.gold : COLORS.border }]} />)}</View>
              <Text style={styles.designLabel}>د فرعي فولډر د لیکلو اندازه: {homeDesign.subFolderTitleSize || 16}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ subFolderTitleSize: Math.max(11, (homeDesign.subFolderTitleSize || 16) - 1) })}><Text style={styles.designStepText}>− کوچنی</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ subFolderTitleSize: Math.min(24, (homeDesign.subFolderTitleSize || 16) + 1) })}><Text style={styles.designStepText}>+ غټ</Text></TouchableOpacity>
              </View>
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د کورپاڼې عمومي شالید")}</Text>
              <View style={styles.designColorGrid}>
                {['#E8EEE8', '#17231B', '#FFFFFF', '#F1E4C5', '#DCE8F1', '#242B35'].map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ pageBackground: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.pageBackground === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("خپل خوښ رنګ ولیکئ (HEX)")}</Text>
              <View style={{ flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 34, height: 34, borderRadius: 8, backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(designCustomColor) ? designCustomColor : '#17231B', borderWidth: 1, borderColor: COLORS.gold }} />
                <TextInput value={designCustomColor} onChangeText={setDesignCustomColor} autoCapitalize="characters" placeholder="#12A4EF" placeholderTextColor={COLORS.muted} style={[styles.designColorInput, { flex: 1 }]} />
              </View>
              <View style={styles.designOptionRow}>
                <TouchableOpacity onPress={() => adjustCustomColor(0.18)} style={styles.designChoice}><Text style={styles.designChoiceText}>رنګ روښانه / کمزوری</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => adjustCustomColor(-0.18)} style={styles.designChoice}><Text style={styles.designChoiceText}>رنګ تیز / تیاره</Text></TouchableOpacity>
              </View>
              <View style={styles.designOptionRow}>
                {[{ key: 'pageBackground', label: 'د پاڼې شالید' }, { key: 'headerBackground', label: 'سرلیک' }, { key: 'prayerBackground', label: 'د لمانځه کارت' }, { key: 'navBackground', label: 'لاندې مینو' }, { key: 'folderBackground', label: 'د فولډر شالید' }, { key: 'folderTextColor', label: 'لیکل' }, { key: 'folderIconColor', label: 'نښې' }, { key: 'folderBorderColor', label: 'چوکاټ' }].map(item => (
                  <TouchableOpacity key={item.key} onPress={() => applyCustomHomeColor(item.key)} style={styles.designChoice}><Text style={styles.designChoiceText}>{t(item.label)}</Text></TouchableOpacity>
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د سرلیک شالید")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ headerBackground: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.headerBackground === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د لمانځه کارت شالید")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ prayerBackground: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.prayerBackground === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>د هر لمانځه جلا کارت او لیکلو رنګ (ستر اډمین)</Text>
              {PRAYERS.map(prayer => (
                <View key={`prayer-design-${prayer.key}`} style={{ marginBottom: 8 }}>
                  <Text style={styles.designLabel}>{prayer.title} — د کارت شالید</Text>
                  <View style={styles.designColorGrid}>
                    {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                      <TouchableOpacity key={color} onPress={() => updateHomeDesign({
                        prayerTiles: {
                          ...(homeDesign.prayerTiles || {}),
                          [prayer.key]: { ...(homeDesign.prayerTiles?.[prayer.key] || {}), background: color }
                        }
                      })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.prayerTiles?.[prayer.key]?.background === color ? COLORS.gold : COLORS.border }]} />
                    ))}
                  </View>
                  <Text style={styles.designLabel}>{prayer.title} — د لیکلو رنګ</Text>
                  <View style={styles.designColorGrid}>
                    {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                      <TouchableOpacity key={color} onPress={() => updateHomeDesign({
                        prayerTiles: {
                          ...(homeDesign.prayerTiles || {}),
                          [prayer.key]: { ...(homeDesign.prayerTiles?.[prayer.key] || {}), textColor: color }
                        }
                      })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.prayerTiles?.[prayer.key]?.textColor === color ? COLORS.gold : COLORS.border }]} />
                    ))}
                  </View>
                </View>
              ))}
              <Text style={styles.designLabel}>{t("د لاندې مینو شالید")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ navBackground: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.navBackground === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("ټول فولډرونه – عمومي بڼه")}</Text>
              <Text style={styles.designLabel}>{t("د فولډر شالید رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderBackground: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.folderBackground === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د لیکلو رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderTextColor: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.folderTextColor === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د نښو رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderIconColor: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.folderIconColor === color ? COLORS.gold : COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د چوکاټ رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderBorderColor: color })} style={[styles.designColorButton, { backgroundColor: color, borderColor: homeDesign.folderBorderColor === color ? '#FFFFFF' : COLORS.border, borderWidth: homeDesign.folderBorderColor === color ? 3 : 1 }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د چوکاټ بڼه")}</Text>
              <View style={styles.designOptionRow}>
                {[{ value: 'solid', label: 'پرله‌پسې' }, { value: 'dashed', label: 'کرښې' }, { value: 'dotted', label: 'ټکي' }].map(item => (
                  <TouchableOpacity key={item.value} onPress={() => updateHomeDesign({ folderBorderStyle: item.value })} style={[styles.designChoice, homeDesign.folderBorderStyle === item.value && styles.designChoiceActive]}>
                    <Text style={styles.designChoiceText}>{t(item.label)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د لیکلو فونټ")}</Text>
              <View style={styles.designOptionRow}>
                {['System', 'sans-serif', 'sans-serif-medium', 'sans-serif-condensed', 'sans-serif-light', 'serif', 'monospace', 'cursive'].map(font => (
                  <TouchableOpacity key={font} onPress={() => updateHomeDesign({ fontFamily: font })} style={[styles.designChoice, homeDesign.fontFamily === font && styles.designChoiceActive]}>
                    <Text style={styles.designChoiceText}>{font === 'System' ? 'اصلي' : font}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د لیکلو اندازه:")}{homeDesign.titleSize}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ titleSize: Math.max(8, homeDesign.titleSize - 1) })}><Text style={styles.designStepText}>{t("− کوچنی")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ titleSize: Math.min(24, homeDesign.titleSize + 1) })}><Text style={styles.designStepText}>{t("+ غټ")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د نښې اندازه:")}{homeDesign.iconSize}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ iconSize: Math.max(12, homeDesign.iconSize - 1) })}><Text style={styles.designStepText}>{t("− کوچنۍ")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ iconSize: Math.min(42, homeDesign.iconSize + 1) })}><Text style={styles.designStepText}>{t("+ غټه")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د فولډر لوړوالی:")}{homeDesign.folderHeight}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderHeight: Math.max(38, homeDesign.folderHeight - 3) })}><Text style={styles.designStepText}>{t("− کوچنی")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderHeight: Math.min(130, homeDesign.folderHeight + 3) })}><Text style={styles.designStepText}>{t("+ غټ")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د چوکاټ پلنوالی:")}{homeDesign.folderBorderWidth}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderBorderWidth: Math.max(0, homeDesign.folderBorderWidth - 1) })}><Text style={styles.designStepText}>{t("− نری")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderBorderWidth: Math.min(7, homeDesign.folderBorderWidth + 1) })}><Text style={styles.designStepText}>{t("+ پلن")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د چوکاټ ګردوالی:")}{homeDesign.folderRadius}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderRadius: Math.max(0, homeDesign.folderRadius - 2) })}><Text style={styles.designStepText}>{t("− مربع")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderRadius: Math.min(40, homeDesign.folderRadius + 2) })}><Text style={styles.designStepText}>{t("+ ګرد")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د فولډرونو ترمنځ فاصله:")}{homeDesign.gap}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ gap: Math.max(0, homeDesign.gap - 1) })}><Text style={styles.designStepText}>{t("− فاصله کمه")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ gap: Math.min(16, homeDesign.gap + 1) })}><Text style={styles.designStepText}>{t("+ فاصله زیاته")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د لاندې مینو لوړوالی/پورته کېدل:")}{homeDesign.navOffset}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ navOffset: Math.max(20, homeDesign.navOffset - 4) })}><Text style={styles.designStepText}>{t("− ښکته")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ navOffset: Math.min(90, homeDesign.navOffset + 4) })}><Text style={styles.designStepText}>{t("+ پورته")}</Text></TouchableOpacity>
              </View>
            </View>

            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{t("د هر فولډر جلا تنظیم")}</Text>
              <Text style={styles.designLabel}>{t("هغه فولډر وټاکئ چې ډیزاین یې بدلول غواړئ")}</Text>
              <View style={styles.designFolderList}>
                {HOME_FOLDER_OPTIONS.map(item => (
                  <TouchableOpacity key={item.key} onPress={() => setDesignFolderKey(item.key)} style={[styles.designFolderChoice, designFolderKey === item.key && styles.designChoiceActive]}>
                    <Text style={styles.designChoiceText}>{t(item.label)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر شالید رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderBackground: color }, designFolderKey)} style={[styles.designColorButton, { backgroundColor: color, borderColor: getHomeFolderDesign(designFolderKey).folderBackground === color ? '#FFFFFF' : COLORS.border, borderWidth: getHomeFolderDesign(designFolderKey).folderBackground === color ? 3 : 1 }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د لیکلو رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderTextColor: color }, designFolderKey)} style={[styles.designColorButton, { backgroundColor: color, borderColor: COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د نښو رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderIconColor: color }, designFolderKey)} style={[styles.designColorButton, { backgroundColor: color, borderColor: COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر لپاره ځانګړی رنګ (HEX)")}</Text>
              <TextInput value={designCustomColor} onChangeText={setDesignCustomColor} autoCapitalize="characters" placeholder="#12A4EF" placeholderTextColor={COLORS.muted} style={styles.designColorInput} />
              <View style={styles.designOptionRow}>
                {[{ key: 'folderBackground', label: 'شالید' }, { key: 'folderTextColor', label: 'لیکل' }, { key: 'folderIconColor', label: 'نښې' }, { key: 'folderBorderColor', label: 'چوکاټ' }].map(item => (
                  <TouchableOpacity key={item.key} onPress={() => applyCustomHomeColor(item.key, designFolderKey)} style={styles.designChoice}><Text style={styles.designChoiceText}>{t(item.label)}</Text></TouchableOpacity>
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر چوکاټ جلا رنګ")}</Text>
              <View style={styles.designColorGrid}>
                {HOME_COLOR_OPTIONS.slice(0, 12).map(color => (
                  <TouchableOpacity key={color} onPress={() => updateHomeDesign({ folderBorderColor: color }, designFolderKey)} style={[styles.designColorButton, { backgroundColor: color, borderColor: COLORS.border }]} />
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د لیکلو اندازه:")}{getHomeFolderDesign(designFolderKey).titleSize}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ titleSize: Math.max(8, getHomeFolderDesign(designFolderKey).titleSize - 1) }, designFolderKey)}><Text style={styles.designStepText}>{t("− کوچنی")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ titleSize: Math.min(24, getHomeFolderDesign(designFolderKey).titleSize + 1) }, designFolderKey)}><Text style={styles.designStepText}>{t("+ غټ")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د نښې اندازه:")}{getHomeFolderDesign(designFolderKey).iconSize}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ iconSize: Math.max(12, getHomeFolderDesign(designFolderKey).iconSize - 1) }, designFolderKey)}><Text style={styles.designStepText}>{t("− کوچنۍ")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ iconSize: Math.min(42, getHomeFolderDesign(designFolderKey).iconSize + 1) }, designFolderKey)}><Text style={styles.designStepText}>{t("+ غټه")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر لوړوالی:")}{getHomeFolderDesign(designFolderKey).folderHeight}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderHeight: Math.max(38, getHomeFolderDesign(designFolderKey).folderHeight - 3) }, designFolderKey)}><Text style={styles.designStepText}>{t("− کوچنی")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderHeight: Math.min(130, getHomeFolderDesign(designFolderKey).folderHeight + 3) }, designFolderKey)}><Text style={styles.designStepText}>{t("+ غټ")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د چوکاټ بڼه")}</Text>
              <View style={styles.designOptionRow}>
                {[{ value: 'solid', label: 'پرله‌پسې' }, { value: 'dashed', label: 'کرښې' }, { value: 'dotted', label: 'ټکي' }].map(item => (
                  <TouchableOpacity key={item.value} onPress={() => updateHomeDesign({ folderBorderStyle: item.value }, designFolderKey)} style={[styles.designChoice, getHomeFolderDesign(designFolderKey).folderBorderStyle === item.value && styles.designChoiceActive]}>
                    <Text style={styles.designChoiceText}>{t(item.label)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د چوکاټ پلنوالی:")}{getHomeFolderDesign(designFolderKey).folderBorderWidth}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderBorderWidth: Math.max(0, getHomeFolderDesign(designFolderKey).folderBorderWidth - 1) }, designFolderKey)}><Text style={styles.designStepText}>{t("− نری")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderBorderWidth: Math.min(7, getHomeFolderDesign(designFolderKey).folderBorderWidth + 1) }, designFolderKey)}><Text style={styles.designStepText}>{t("+ پلن")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر د چوکاټ ګردوالی:")}{getHomeFolderDesign(designFolderKey).folderRadius}</Text>
              <View style={styles.designOptionRow}>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderRadius: Math.max(0, getHomeFolderDesign(designFolderKey).folderRadius - 2) }, designFolderKey)}><Text style={styles.designStepText}>{t("− مربع")}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.designStepButton} onPress={() => updateHomeDesign({ folderRadius: Math.min(40, getHomeFolderDesign(designFolderKey).folderRadius + 2) }, designFolderKey)}><Text style={styles.designStepText}>{t("+ ګرد")}</Text></TouchableOpacity>
              </View>
              <Text style={styles.designLabel}>{t("د ټاکلي فولډر فونټ")}</Text>
              <View style={styles.designOptionRow}>
                {['System', 'sans-serif', 'sans-serif-medium', 'sans-serif-condensed', 'sans-serif-light', 'serif', 'monospace', 'cursive'].map(font => (
                  <TouchableOpacity key={font} onPress={() => updateHomeDesign({ fontFamily: font }, designFolderKey)} style={[styles.designChoice, getHomeFolderDesign(designFolderKey).fontFamily === font && styles.designChoiceActive]}>
                    <Text style={styles.designChoiceText}>{font === 'System' ? 'اصلي' : font}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <GoldButton title={t("د ټولو فولډرونو جلا تنظیمات پاکول")} secondary onPress={() => updateHomeDesign({ perFolder: {} })} />
              <GoldButton title={t("اصلي ډیزاین ته ستنېدل")} secondary onPress={() => updateSettings({ homeDesign: DEFAULT_HOME_DESIGN })} />
            </View>
            <GoldButton title="کورپاڼې ته ستنېدل" onPress={() => setScreen('home')} />
          </ScrollView>
        )}

        {/* قرآن کریم: پخوانی ۱۱۴ سورتونو سیستم او د آیتونو شمېر */}
        {screen === 'quran' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="قرآن کریم" subtitle="۱۱۴ سورتونه او د هر سورت د آیتونو شمېر" onBack={goBack} />
            <Field textColor={settings.textColor} label="د سورت نوم یا شمېره ولټوئ" value={quranSearch} onChangeText={setQuranSearch} placeholder="لکه: البقرة یا 2" />
            {hasPermission('createContent') && <GoldButton title="＋ د قرآن عمومي مواد ثبت کړئ" onPress={() => { setQuranSelectedSurah(null); openQuranEditor(null); }} />}
            {QURAN_SURAHS.filter(s => !quranSearch.trim() || s.name.includes(quranSearch.trim()) || String(s.number).includes(quranSearch.trim())).map(s => {
              const saved = globalItems.filter(item => item.resourceType === 'quran' && (String(item.surahNumber || item.surah || '').trim() === String(s.number) || String(item.surahName || '').trim() === s.name)).length;
              return <TouchableOpacity key={s.number} style={styles.lessonCard} onPress={() => openQuranSurah(s)}><View style={styles.flexText}><Text style={styles.lessonTitle}>{s.number}. سورة {s.name}</Text><Text style={styles.smallMuted}>{s.ayahCount} آیتونه · {saved} ثبت شوي مواد</Text></View><Text style={styles.lessonArrow}>‹</Text></TouchableOpacity>;
            })}
          </ScrollView>
        )}
        {screen === 'quranSurah' && quranSelectedSurah && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title={`سورة ${quranSelectedSurah.name}`} subtitle={`سورت ${quranSelectedSurah.number} · ټول آیتونه: ${quranSelectedSurah.ayahCount}`} onBack={goBack} />
            {hasPermission('createContent') && <GoldButton title="＋ په همدې سورت کې نوی درس / تفسیر اضافه کړئ" onPress={() => openQuranEditor(quranSelectedSurah)} />}
            <Text style={styles.smallMuted}>د دې سورت ټول آیتونه: {quranSelectedSurah.ayahCount}. ثبت شوي مواد د آیت د شمېر له مخې منظم دي.</Text>
            {getQuranSurahItems().map(item => <TouchableOpacity key={item.id} style={styles.lessonCard} onPress={() => { setQuranTargetSurah(String(quranSelectedSurah.number)); setQuranTargetAyah(item.ayah || ''); openItem(item); }}><View style={styles.flexText}><Text style={styles.lessonTitle}>{`آیت ${item.ayah || '—'} · ${item.title}`}</Text><Text style={styles.smallMuted}>{item.resourceCategory || 'درس'} · {item.scholar || 'عالم نه دی ټاکل شوی'}</Text><Text style={styles.smallMuted}>{item.audio ? 'آډیو شته' : 'آډیو نشته'} · {item.pdf ? 'PDF شته' : 'PDF نشته'}</Text></View><Text style={styles.lessonArrow}>‹</Text></TouchableOpacity>)}
            {getQuranSurahItems().length === 0 && <Text style={styles.emptyText}>په دې سورت کې تر اوسه مواد نه دي ثبت شوي.</Text>}
          </ScrollView>
        )}

        {screen === 'quranEditor' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="د قرآن مواد ثبتول" subtitle="ژباړه، تفسیر یا تلاوت" onBack={goBack} />
            <Field textColor={settings.textColor} label="د موادو نوم" value={formTitle} onChangeText={setFormTitle} placeholder="لکه: د آیت پښتو ژباړه" />
            <Field textColor={settings.textColor} label={quranSelectedSurah ? `ټاکل شوی سورت: ${quranSelectedSurah.name} (${quranSelectedSurah.number})` : "سورت شمېره یا نوم"} value={formSurah} onChangeText={setFormSurah} placeholder="لکه: 2 یا البقره" />
            <Field textColor={settings.textColor} label="آیت شمېره یا د آیتونو لړۍ" value={formAyah} onChangeText={setFormAyah} placeholder="لکه: 1-286" />
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د PDF د آیتونو او مخونو نقشه (اختیاري)</Text>
              <Text style={styles.smallMuted}>یو بشپړ PDF اپلوډ کړئ. د هر مخ لپاره د آیتونو حدود په یوه کرښه کې ولیکئ؛ بېلګه: 2:1-5=2; 2:6-10=3; 3:1-4=4. لومړۍ شمېره سورت، بیا د آیتونو حدود، او وروستۍ شمېره د PDF مخ دی. هره برخه په ; یا نوې کرښه جلا کړئ.</Text>
              <Field textColor={settings.textColor} label="د آیتونو حدود = د PDF مخ" value={formPageMap} onChangeText={setFormPageMap} placeholder="2:1-5=2; 2:6-10=3; 3:1-4=4" multiline />
              <Text style={styles.smallMuted}>دا نقشه یو ځل د کتاب لپاره ثبتېږي؛ د هر آیت جلا PDF ته اړتیا نشته. که کتاب یوازې د یوه سورت لپاره وي، سورت شمېره له نقشې حذفولای شئ؛ د ټول قرآن کتاب لپاره د هرې برخې مخکې د سورت شمېره ولیکئ. د PDF دننه د مخ شمېرې وکاروئ.</Text>
            </View>
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د یوې ګډې آډیو د آیتونو او وختونو نقشه (اختیاري)</Text>
              <Text style={styles.smallMuted}>یوه اوږده آډیو یوازې یو ځل پورته کړئ. بیا د هر آیت د پیل وخت ولیکئ. بېلګه: 2:15=16:20؛ یعنې د البقرې ۱۵ آیت په آډیو کې له ۱۶ دقیقو او ۲۰ ثانیو پیلېږي. هر آیت په جلا کرښه یا د ; په وسیله جلا کړئ. وخت د دقیقو:ثانیو په بڼه ولیکئ.</Text>
              <Field textColor={settings.textColor} label="سورت:آیت = د آډیو پیل وخت" value={formAudioMap} onChangeText={setFormAudioMap} placeholder="2:15=16:20; 2:16=17:45" multiline />
              <Text style={styles.smallMuted}>دا نقشه د همدې یوه آډیو فایل لپاره ده؛ آډیو بیا بیا نه اپلوډ کېږي. که نقشه تشه وي، د آډیو عادي اورېدل له صفره پیلېږي.</Text>
            </View>
            <Field textColor={settings.textColor} label="د عالم، مفسر یا قاري نوم (اختیاري)" value={formScholar} onChangeText={setFormScholar} placeholder="نوم ولیکئ" />
            <Field textColor={settings.textColor} label="ژباړه، تفسیر یا معلومات (اختیاري)" value={formText} onChangeText={setFormText} placeholder="متن دلته ولیکئ" multiline />
            <Field textColor={settings.textColor} label="لنډه پېژندنه (اختیاري)" value={formDescription} onChangeText={setFormDescription} placeholder="د موادو لنډ معلومات" multiline />
            <Field textColor={settings.textColor} label="ژبه" value={formLanguage} onChangeText={setFormLanguage} placeholder="پښتو، عربي، اردو..." />
            <Field textColor={settings.textColor} label="سرچینه / حواله" value={formSource} onChangeText={setFormSource} placeholder="د تفسیر یا تلاوت باوري سرچینه" />
            <Field textColor={settings.textColor} label="د نشر اجازه (اختیاري)" value={formPermission} onChangeText={setFormPermission} placeholder="د اجازې یا جواز معلومات" />
            <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د قرآن د موادو ډول</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {['ژباړه','تفسیر','تلاوت','تجوید','درس'].map(kind => (
                <TouchableOpacity key={kind} onPress={() => setFormResourceType(kind)} style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: formResourceType === kind ? COLORS.gold : COLORS.border, backgroundColor: formResourceType === kind ? COLORS.card2 : COLORS.card }}>
                  <Text style={{ color: COLORS.white }}>{kind}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.formCard}>
              <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د څو فایلونو اسانه اپلوډ</Text>
              <Text style={styles.smallMuted}>څو آډیو فایلونه یوځای وټاکئ. هر فایل ته به جلا نوم، عالم، سورت او آیت ټاکئ؛ بیا به هر یو د مستقل درس په توګه ثبت شي. د فایل نوم د درس د نوم په توګه وړاندیز کېږي او د اړتیا پر مهال یې بدلولای شئ.</Text>
              <GoldButton title="♫ څو آډیو فایلونه یوځای وټاکئ" secondary onPress={pickAudio} />
              <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 10 }]}>اضافي فایلونه (اختیاري)</Text>
              <GoldButton title="♫ آډیو فایل وټاکئ" secondary onPress={pickAudio} />
              {formAudio ? <Text style={styles.fileSelected}>آډیو انتخاب شو ✓</Text> : <Text style={styles.smallMuted}>آډیو نه وي، تش پرېږدئ.</Text>}
              <GoldButton title="▤ PDF فایل وټاکئ" secondary onPress={pickPDF} />
              {formPDF ? <Text style={styles.fileSelected}>PDF انتخاب شو ✓</Text> : <Text style={styles.smallMuted}>PDF نه وي، تش پرېږدئ.</Text>}
              <GoldButton title="▣ ویډیو وټاکئ (اختیاري)" secondary onPress={pickVideo} />
              {formVideo ? <Text style={styles.fileSelected}>ویډیو انتخاب شوه ✓</Text> : <Text style={styles.smallMuted}>ویډیو نه وي، تش پرېږدئ.</Text>}
            </View>
            <GoldButton title="مواد خوندي کړئ" onPress={addGlobalItem} />
            <Text style={styles.smallMuted}>یادونه: دلته یوازې هغه متن او فایل ثبت کړئ چې معتبره سرچینه او د خپرولو اجازه یې لرئ.</Text>
          </ScrollView>
        )}

        {screen === 'scholarQA' && (
          <ScholarQA user={cloudflareUser} role={cloudflareRole} language={settings.language} palette={{ background: COLORS.background, background2: COLORS.background2, card: COLORS.card, card2: COLORS.card2, gold: COLORS.gold, goldLight: COLORS.goldLight, white: COLORS.white, muted: COLORS.muted, border: COLORS.border, green: COLORS.green, red: COLORS.red }} canManageAudioRoute={hasPermission('editSettings')} onBack={goBack} />
        )}

        {screen === 'formalLearning' && (
          <FormalLearning
            user={cloudflareUser}
            role={cloudflareRole}
            canUploadCourses={hasPermission('courseUpload')}
            canUploadPremiumCourses={hasPermission('premiumCourseUpload') && hasPermission('upload')}
            canManageAudioRoute={hasPermission('editSettings')}
            onBack={() => { setLearningPathSection(''); setLearningPathFolder(''); setScreen('learningPath'); }}
            onSettings={() => setScreen('settings')}
            onOpenLesson={item => openItem(item)}
          />
        )}

        {/* د زده کړې مسیر: علمي برخه → فولډر/کتاب → مسلسل درسونه */}
        {screen === 'learningPath' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader title="د زده کړې مسیر" subtitle="لومړی علمي برخه، بیا کتاب یا فولډر، وروسته درسونه په ترتیب سره" onBack={goBack} />
            <GoldButton title="🎓 رسمي زده کړې، ازموینه او سند" onPress={() => setScreen('formalLearning')} />
            {!learningPathSection ? (
              SECTIONS.map((section, index) => {
                const count = globalItems.filter(item => canonicalSection(item.section) === canonicalSection(section)).length;
                return <TouchableOpacity key={section} style={styles.listCard} onPress={() => { setLearningPathSection(section); setLearningPathFolder(''); }}>
                  <Text style={styles.scholarNumber}>{String(index + 1).padStart(2, '0')}</Text>
                  <View style={styles.flexText}><Text style={styles.listCardTitle}>{section}</Text><Text style={styles.smallMuted}>{count} درسونه · د کتابونو او فولډرونو کتلو لپاره پرانیزئ</Text></View>
                  <Text style={styles.lessonArrow}>‹</Text>
                </TouchableOpacity>;
              })
            ) : !learningPathFolder ? (
              <>
                <GoldButton title="‹ ټولې علمي برخې" secondary onPress={() => setLearningPathSection('')} />
                <Text style={styles.cardHeading}>{learningPathSection}</Text>
                <TouchableOpacity style={styles.listCard} onPress={() => setLearningPathFolder('__ALL__')}>
                  <View style={styles.flexText}><Text style={styles.listCardTitle}>د دې علمي برخې ټول درسونه</Text><Text style={styles.smallMuted}>په مسلسل ترتیب</Text></View><Text style={styles.lessonArrow}>‹</Text>
                </TouchableOpacity>
                {getOrderedSectionFolders(learningPathSection).map((folder, index) => {
                  const name = typeof folder === 'string' ? folder : folder.name;
                  const count = globalItems.filter(item => canonicalSection(item.section) === canonicalSection(learningPathSection) && (item.folder === name || item.folderParent === name)).length;
                  return <TouchableOpacity key={name} style={styles.listCard} onPress={() => setLearningPathFolder(name)}>
                    <Text style={styles.scholarNumber}>{String(index + 1).padStart(2, '0')}</Text><View style={styles.flexText}><Text style={styles.listCardTitle}>{name}</Text><Text style={styles.smallMuted}>{count} درسونه</Text></View><Text style={styles.lessonArrow}>‹</Text>
                  </TouchableOpacity>;
                })}
              </>
            ) : (
              <>
                <GoldButton title="‹ د فولډرونو لېست" secondary onPress={() => setLearningPathFolder('')} />
                <Text style={styles.cardHeading}>{learningPathSection} · {learningPathFolder === '__ALL__' ? 'ټول درسونه' : learningPathFolder}</Text>
                {globalItems
                  .filter(item => canonicalSection(item.section) === canonicalSection(learningPathSection) && (learningPathFolder === '__ALL__' || item.folder === learningPathFolder || item.folderParent === learningPathFolder))
                  .sort((a,b) => Number(a.sortOrder ?? a.item?.sortOrder ?? 999999) - Number(b.sortOrder ?? b.item?.sortOrder ?? 999999) || String(a.title||'').localeCompare(String(b.title||''),'ar'))
                  .map((item,index) => (
                    <View key={item.id} style={[styles.lessonCard,{flexDirection:'row',alignItems:'center'}]}>
                      <TouchableOpacity onPress={() => toggleLearningComplete(item.id)} style={{padding:8}}><Ionicons name={learningProgress.includes(item.id) ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={COLORS.gold}/></TouchableOpacity>
                      <TouchableOpacity style={styles.flexText} onPress={() => openLearningItem(item)}>
                        <Text style={styles.lessonTitle}>{index+1}. {item.title}</Text>
                        <Text style={styles.smallMuted}>{item.scholar || 'عالم نه دی ټاکل شوی'} {item.bookTitle ? ` · ${item.bookTitle}` : ''} {item.audio ? '· آډیو' : ''} {item.pdf ? '· PDF' : ''}</Text>
                      </TouchableOpacity><Text style={styles.lessonArrow}>‹</Text>
                    </View>
                  ))}
                {globalItems.filter(item => canonicalSection(item.section) === canonicalSection(learningPathSection) && (learningPathFolder === '__ALL__' || item.folder === learningPathFolder || item.folderParent === learningPathFolder)).length === 0 && <Text style={styles.emptyText}>په دې فولډر کې درسونه نشته.</Text>}
              </>
            )}
            {hasPermission('createContent') && <GoldButton title="＋ د زده کړې نوی درس اضافه کړئ" onPress={() => { clearForm(); setSelectedScholar(''); setQuranMode(false); setSelectedSection('اسلامي زده کړې او درسي نصاب'); setSelectedFolder('تمهیدي او ابتدایي'); setSelectedFolderParent(''); setFormLevel('تمهیدي او ابتدایي'); setScreen('lessonEditor'); }} />}
          </ScrollView>
        )}

        {/* ==================================================
            د ټولو کتابي درسونو مرکزي فهرست
        ================================================== */}

        {screen === 'allLessons' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title="د ټولو درسونو ډاونلوډ"
              subtitle="لومړی علمي برخه، بیا فولډر او بیا اړوند درسونه وټاکئ"
              onBack={goBack}
            />
            <Field
              textColor={settings.textColor}
              label="د علمي برخې، فولډر یا درس نوم ولټوئ"
              value={allLessonsSearch}
              onChangeText={value => { setAllLessonsSearch(value); setAllLessonsFolderVisibleLimit(30); }}
              placeholder="د درس یا فولډر نوم ولیکئ..."
            />
            <View style={{ flexDirection: 'row-reverse', gap: 8, marginVertical: 8 }}>
              <View style={{ flex: 1 }}><GoldButton title="♫ آف‌لاین کتابتون" secondary onPress={loadOfflineLibrary} /></View>
              <View style={{ flex: 1 }}><GoldButton title="ټولې کټګورۍ" secondary onPress={() => { setAllLessonsSelectedScholar(''); setAllLessonsSelectedSection(''); setAllLessonsSelectedFolder(''); setAllLessonsSelectedChild(''); }} /></View>
            </View>
            {!allLessonsSelectedSection && !allLessonsSelectedScholar ? (
              <>
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>د مشایخو درسونه</Text>
                {Array.from(new Set([...(scholarNames || []), ...allLessonsCatalogItems.map(item => item?.scholar).filter(Boolean)])).filter(name => (!allLessonsSearch.trim() || String(name).toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase())) && allLessonsCatalogItems.some(item => item && getFolderNameValue(item.scholar) === getFolderNameValue(name) && !item.isGeneralMaterial && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId)).map(name => {
                  const count = allLessonsCatalogItems.filter(item => item && getFolderNameValue(item.scholar) === getFolderNameValue(name) && !item.isGeneralMaterial && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId).length;
                  return <TouchableOpacity key={`all-scholar-${name}`} style={[styles.listCard, { flexDirection: 'row-reverse', alignItems: 'center' }]} onPress={() => { setAllLessonsSelectedScholar(name); setAllLessonsSelectedSection(''); setAllLessonsSelectedFolder(''); setAllLessonsSelectedChild(''); setAllLessonsFolderVisibleLimit(30); }}><Ionicons name="person-circle-outline" size={23} color={COLORS.gold} /><View style={styles.flexText}><Text style={styles.listCardTitle}>{name}</Text><Text style={styles.smallMuted}>{count} عام درسونه · د عالم فولډرونه</Text></View><Ionicons name="chevron-back" size={19} color={COLORS.gold} /></TouchableOpacity>;
                })}
                <Text style={[styles.cardHeading, { color: settings.headingColor, marginTop: 12 }]}>علمي برخې</Text>
                {SECTIONS.filter(section => !allLessonsSearch.trim() || localizeAcademicName(section, settings.language).toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase()) || section.toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase())).map((section, index) => {
                  const count = allLessonsSectionCounts.get(canonicalSection(section)) || 0;
                  return <TouchableOpacity key={section} style={[styles.listCard, { flexDirection: 'row-reverse', alignItems: 'center' }]} onPress={() => { setAllLessonsSelectedSection(section); setAllLessonsSelectedFolder(''); setAllLessonsSelectedChild(''); setAllLessonsFolderVisibleLimit(30); }}>
                    <Ionicons name="library-outline" size={22} color={COLORS.gold} />
                    <View style={styles.flexText}><Text style={styles.listCardTitle}>{localizeAcademicName(section, settings.language)}</Text><Text style={styles.smallMuted}>{count} عام درسونه · فولډرونه او فایلونه</Text></View>
                    <Ionicons name="chevron-back" size={19} color={COLORS.gold} />
                  </TouchableOpacity>;
                })}
              </>
            ) : allLessonsSelectedScholar && !allLessonsSelectedSection ? (
              <>
                <GoldButton title={`‹ د مشایخو لېست ته بېرته`} secondary onPress={() => { setAllLessonsSelectedScholar(''); setAllLessonsSelectedSection(''); setAllLessonsSelectedFolder(''); setAllLessonsSelectedChild(''); }} />
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{allLessonsSelectedScholar} · علمي برخې</Text>
                {SECTIONS.filter(section => (!allLessonsSearch.trim() || localizeAcademicName(section, settings.language).toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase()) || section.toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase())) && allLessonsCatalogItems.some(item => item && getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar) && canonicalSection(item.section) === canonicalSection(section) && !item.isGeneralMaterial && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId)).map(section => {
                  const count = allLessonsCatalogItems.filter(item => item && getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar) && canonicalSection(item.section) === canonicalSection(section) && !item.isGeneralMaterial && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId).length;
                  return <TouchableOpacity key={`scholar-section-${section}`} style={[styles.listCard, { flexDirection: 'row-reverse', alignItems: 'center' }]} onPress={() => { setAllLessonsSelectedSection(section); setAllLessonsSelectedFolder(''); setAllLessonsSelectedChild(''); setAllLessonsFolderVisibleLimit(30); }}><Ionicons name="library-outline" size={22} color={COLORS.gold} /><View style={styles.flexText}><Text style={styles.listCardTitle}>{localizeAcademicName(section, settings.language)}</Text><Text style={styles.smallMuted}>{count} د همدې عالم درسونه</Text></View><Ionicons name="chevron-back" size={19} color={COLORS.gold} /></TouchableOpacity>;
                })}
              </>
            ) : !allLessonsSelectedFolder ? (
              <>
                <GoldButton title={allLessonsSelectedScholar ? `‹ ${allLessonsSelectedScholar} · علمي برخې` : `‹ ${localizeAcademicName(allLessonsSelectedSection, settings.language)} ته بېرته`} secondary onPress={() => { setAllLessonsSelectedSection(''); setAllLessonsSelectedFolder(''); setAllLessonsSelectedChild(''); }} />
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{localizeAcademicName(allLessonsSelectedSection, settings.language)} · {allLessonsSelectedScholar ? `${allLessonsSelectedScholar} · فولډرونه` : 'فولډرونه'}</Text>
                {getDownloadSectionFolders(allLessonsSelectedSection).filter(folder => (!allLessonsSearch.trim() || getFolderNameValue(folder.name).toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase())) && (!allLessonsSelectedScholar || allLessonsCatalogItems.some(item => item && getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar) && canonicalSection(item.section) === canonicalSection(allLessonsSelectedSection) && (getDownloadItemFolder(item) === getFolderNameValue(folder.name) || getDownloadItemParent(item) === getFolderNameValue(folder.name)) && !item.isGeneralMaterial && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId))).map((folder, index) => {
                  const name = getFolderNameValue(folder.name);
                  const children = getDownloadSubFolders(allLessonsSelectedSection, name);
                  const count = allLessonsCatalogItems.filter(item => item && !item.isGeneralMaterial && (!allLessonsSelectedScholar || getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar)) && canonicalSection(item.section) === canonicalSection(allLessonsSelectedSection) && (getDownloadItemFolder(item) === name || getDownloadItemParent(item) === name) && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId).length;
                  return <TouchableOpacity key={name} style={[styles.listCard, { flexDirection: 'row-reverse', alignItems: 'center' }]} onPress={() => { setAllLessonsSelectedFolder(name); setAllLessonsSelectedChild(''); setAllLessonsFolderVisibleLimit(30); }}>
                    <Ionicons name={children.length ? 'folder-open-outline' : 'folder-outline'} size={22} color={COLORS.gold} />
                    <View style={styles.flexText}><Text style={styles.listCardTitle}>{name}</Text><Text style={styles.smallMuted}>{children.length} فرعي فولډرونه · {count} درسونه</Text></View>
                    <Ionicons name="chevron-back" size={19} color={COLORS.gold} />
                  </TouchableOpacity>;
                })}
                <GoldButton title={allLessonsSelectedScholar ? `⬇ د ${allLessonsSelectedScholar} د دې علمي برخې درسونه ZIP` : "⬇ د دې علمي برخې ټول عام درسونه ZIP"} secondary onPress={() => downloadItemsAsZip(allLessonsCatalogItems.filter(item => item && !item.isGeneralMaterial && (!allLessonsSelectedScholar || getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar)) && canonicalSection(item.section) === canonicalSection(allLessonsSelectedSection)), `${allLessonsSelectedScholar || ''}-${allLessonsSelectedSection}`)} />
              </>
            ) : (() => {
              const childNames = getDownloadSubFolders(allLessonsSelectedSection, allLessonsSelectedFolder).filter(child => (!allLessonsSearch.trim() || getFolderNameValue(child).toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase())) && (!allLessonsSelectedScholar || allLessonsCatalogItems.some(item => item && getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar) && canonicalSection(item.section) === canonicalSection(allLessonsSelectedSection) && getDownloadItemFolder(item) === getFolderNameValue(child) && (!getDownloadItemParent(item) || getDownloadItemParent(item) === allLessonsSelectedFolder) && !item.isGeneralMaterial && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId)));
              const scopedItems = allLessonsCatalogItems.filter(item => {
                if (!item || item.isGeneralMaterial || item.isPrivate || item.isPremium || item.premiumOnly || item.premiumCourseId || (allLessonsSelectedScholar && getFolderNameValue(item.scholar) !== getFolderNameValue(allLessonsSelectedScholar)) || canonicalSection(item.section) !== canonicalSection(allLessonsSelectedSection)) return false;
                const folder = getDownloadItemFolder(item);
                const parent = getFolderNameValue(item.folderParent ?? item.folder_parent ?? item.parentFolder ?? item.parent_folder);
                if (allLessonsSelectedChild) return folder === allLessonsSelectedChild && (parent === allLessonsSelectedFolder || !parent);
                if (childNames.length) return (folder === allLessonsSelectedFolder && (!parent || parent === allLessonsSelectedFolder));
                return folder === allLessonsSelectedFolder || parent === allLessonsSelectedFolder;
              }).sort((a, b) => Number(a.sortOrder ?? 999999) - Number(b.sortOrder ?? 999999));
              const visibleItems = scopedItems.filter(item => !allLessonsSearch.trim() || `${item.title || ''} ${item.scholar || ''} ${item.bookTitle || ''} ${item.folder || ''}`.toLocaleLowerCase().includes(allLessonsSearch.trim().toLocaleLowerCase())).slice(0, allLessonsFolderVisibleLimit);
              return <>
                <GoldButton title={allLessonsSelectedChild ? `‹ ${allLessonsSelectedFolder} فرعي فولډرونه` : `‹ ${allLessonsSelectedSection} · فولډرونه`} secondary onPress={() => { if (allLessonsSelectedChild) setAllLessonsSelectedChild(''); else setAllLessonsSelectedFolder(''); }} />
                <Text style={[styles.cardHeading, { color: settings.headingColor }]}>{allLessonsSelectedChild || allLessonsSelectedFolder}</Text>
                {!allLessonsSelectedChild && childNames.length > 0 && <>
                  <Text style={styles.smallMuted}>فرعي فولډرونه ({childNames.length})</Text>
                  {childNames.map((child, index) => {
                    const childCount = allLessonsCatalogItems.filter(item => item && !item.isGeneralMaterial && (!allLessonsSelectedScholar || getFolderNameValue(item.scholar) === getFolderNameValue(allLessonsSelectedScholar)) && canonicalSection(item.section) === canonicalSection(allLessonsSelectedSection) && getDownloadItemFolder(item) === child && (!getDownloadItemParent(item) || getDownloadItemParent(item) === allLessonsSelectedFolder) && !item.isPrivate && !item.isPremium && !item.premiumOnly && !item.premiumCourseId).length;
                    return <TouchableOpacity key={child} style={[styles.listCard, { flexDirection: 'row-reverse', alignItems: 'center' }]} onPress={() => { setAllLessonsSelectedChild(child); setAllLessonsFolderVisibleLimit(30); }}>
                      <Ionicons name="folder-outline" size={21} color={COLORS.gold} /><View style={styles.flexText}><Text style={styles.listCardTitle}>{index + 1}. {child}</Text><Text style={styles.smallMuted}>{childCount} درسونه</Text></View><Ionicons name="chevron-back" size={18} color={COLORS.gold} />
                    </TouchableOpacity>;
                  })}
                </>}
                <View style={{ flexDirection: 'row-reverse', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                  <Text style={[styles.cardHeading, { color: settings.headingColor }]}>درسونه ({scopedItems.length})</Text>
                  <TouchableOpacity onPress={() => downloadItemsAsZip(scopedItems, `${allLessonsSelectedSection}-${allLessonsSelectedChild || allLessonsSelectedFolder}`)} style={{ padding: 8, borderRadius: 9, borderWidth: 1, borderColor: COLORS.gold, flexDirection: 'row-reverse', alignItems: 'center', gap: 5 }}><Ionicons name="download-outline" size={18} color={COLORS.gold} /><Text style={{ color: COLORS.gold, fontWeight: '800', fontSize: 12 }}>دا فولډر ZIP</Text></TouchableOpacity>
                </View>
                {visibleItems.map((item, index) => <View key={item.id || `${item.title}-${index}`} style={[styles.lessonCard, { flexDirection: 'row-reverse', alignItems: 'center' }]}>
                  <Ionicons name="document-text-outline" size={20} color={COLORS.gold} />
                  <TouchableOpacity style={styles.flexText} onPress={() => openItem(item)}><Text style={styles.lessonTitle}>{index + 1}. {item.title || 'بې نومه درس'}</Text><Text style={styles.smallMuted}>{item.scholar || 'عالم نه دی ټاکل شوی'}{item.audio || item.audioTracks?.length ? ' · آډیو' : ''}{item.pdf || item.pdfMediaId ? ' · PDF' : ''}</Text></TouchableOpacity>
                  {!!(item.audio || item.audioUrl || item.audioMediaId || item.audioTracks?.length) && <TouchableOpacity accessibilityLabel="آډیو ډاونلوډ" onPress={() => downloadLessonAudioOffline(item)} style={{ padding: 7 }}><Ionicons name="headset-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}{!!(item.pdf || item.pdfUrl || item.remotePdfUri || item.pdfMediaId || item.pdfFiles?.length) && <TouchableOpacity accessibilityLabel="PDF ډاونلوډ" onPress={() => downloadLessonPdfOffline(item)} style={{ padding: 7 }}><Ionicons name="document-text-outline" size={19} color={COLORS.gold} /></TouchableOpacity>}
                </View>)}
                {scopedItems.length > allLessonsFolderVisibleLimit && <GoldButton title={`نور درسونه وښایئ (${scopedItems.length - allLessonsFolderVisibleLimit} پاتې)`} secondary onPress={() => setAllLessonsFolderVisibleLimit(limit => limit + 30)} />}
                {scopedItems.length === 0 && <Text style={styles.emptyText}>په دې فولډر کې عام درسونه نشته.</Text>}
              </>;
            })()}
          </ScrollView>
        )}

        {/* ==================================================
            54 - لټون
        ================================================== */}

        {screen === 'search' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("لټون")}
              subtitle={t("په درسونو، کتابونو، نوټونو او اذکارو کې پلټنه")}
              onBack={goBack}
            />

            <Field textColor={settings.textColor}
              label={t("د کتاب، درس، ذکر یا نوټ نوم/متن")}
              value={searchText}
              onChangeText={setSearchText}
              placeholder={t("دلته ولیکئ...")}
            />

            {getSearchResults().map((item, index) => {
              const editKey = `${item._resultType}-${item.id || item.title}-${index}`;
              const canInlineEdit = item._resultType === 'note' || (hasPermission('editContent') && ['lesson', 'dhikr', 'book', 'sitta', 'sittaFile'].includes(item._resultType) && !(item._resultType === 'sitta' && item._sittaLevel === 'kitab'));
              const canDeleteResult = item._resultType === 'note' || (hasPermission('deleteContent') && item._resultType !== 'scholar' && !(item._resultType === 'sitta' && item._sittaLevel === 'kitab'));
              const canManageSearchFile = hasPermission('manageAudio') || hasPermission('editContent');
              return (
                <View key={editKey} style={[styles.lessonCard, { gap: 8 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <TouchableOpacity style={styles.flexText} onPress={() => openSearchResult(item)}>
                      <Text style={styles.lessonTitle}>{item.title}</Text>
                      <Text style={styles.smallMuted}>{item._resultLabel || item.scholar || item.section || 'درس'}</Text>
                    </TouchableOpacity>
                    {canInlineEdit ? <TouchableOpacity onPress={() => { setSearchEditingKey(searchEditingKey === editKey ? '' : editKey); setSearchEditValue(item._resultType === 'sitta' && item._sittaLevel === 'hadith' ? String(item._sittaHadithNumber || '') : item.title || ''); }} style={{ padding: 8 }} accessibilityLabel="اصلاح"><Ionicons name="create-outline" size={20} color={COLORS.gold} /></TouchableOpacity> : null}
                    {item._resultType === 'sittaFile' && canManageSearchFile ? <TouchableOpacity onPress={() => openSittaSearchFileManager(item)} style={{ padding: 8 }} accessibilityLabel="د فایل مدیریت"><Ionicons name="folder-open-outline" size={20} color={COLORS.gold} /></TouchableOpacity> : null}
                    {canDeleteResult ? <TouchableOpacity onPress={() => deleteSearchResult(item)} style={{ padding: 8 }} accessibilityLabel="حذف"><Ionicons name="trash-outline" size={20} color={COLORS.red} /></TouchableOpacity> : null}
                    <TouchableOpacity onPress={() => openSearchResult(item)} style={{ padding: 4 }}><Text style={styles.lessonArrow}>‹</Text></TouchableOpacity>
                  </View>
                  {searchEditingKey === editKey ? (
                    <View style={{ gap: 8 }}>
                      <TextInput value={searchEditValue} onChangeText={setSearchEditValue} placeholder="نوی نوم یا شمېره ولیکئ" placeholderTextColor={COLORS.muted} style={[styles.input, { color: settings.textColor, borderColor: COLORS.border, textAlign: 'right' }]} />
                      <View style={{ flexDirection: 'row-reverse', gap: 8 }}>
                        <GoldButton title="ثبت" onPress={() => saveSearchInlineEdit(item)} />
                        <GoldButton title="لغوه" secondary onPress={() => { setSearchEditingKey(''); setSearchEditValue(''); }} />
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}

            {searchText.trim() && getSearchResults().length === 0 && (
              <Text style={styles.emptyText}>
                {t("د لټون پایله ونه موندل شوه.")}</Text>
            )}
          </ScrollView>
        )}

        {/* ==================================================
            55 - خوښ شوي درسونه
        ================================================== */}

        {screen === 'favorites' && (
          <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            <PageHeader
              title={t("خوښ شوي درسونه")}
              subtitle={t("ستاسو غوره درسونه")}
              onBack={goBack}
            />

            {favorites.map(item => (
              <TouchableOpacity
                key={item.id}
                style={styles.lessonCard}
                onPress={() => openItem(item)}
                onLongPress={() => hasPermission('editContent') && openEditGlobalItem(item)}
              >
                <View style={styles.flexText}>
                  <Text style={styles.lessonTitle}>
                    {item.title}
                  </Text>

                  <Text style={styles.smallMuted}>
                    {item.scholar || item.section}
                  </Text>
                </View>

                <Text style={styles.lessonArrow}>‹</Text>
              </TouchableOpacity>
            ))}

            {favorites.length === 0 && (
              <Text style={styles.emptyText}>
                {t("تر اوسه کوم درس خوښې ته نه دی اضافه شوی.")}</Text>
            )}
          </ScrollView>
        )}

      </KeyboardAvoidingView>
    </View>
    </AppFontContext.Provider>
  );
}

// ==================================================
// 56 - د سکرین سرلیک
// ==================================================

function PageHeader({ title, subtitle, onBack }) {
  return (
    <View style={styles.pageHeader}>
      <TouchableOpacity
        style={styles.backButton}
        onPress={onBack}
      >
        <Text style={styles.backButtonText}>
          → شاته
        </Text>
      </TouchableOpacity>

      <Text style={styles.pageTitle}>
        {title}
      </Text>

      {subtitle ? (
        <Text style={styles.pageSubtitle}>
          {subtitle}
        </Text>
      ) : null}

      <View style={styles.headerLine} />
    </View>
  );
}

// ==================================================
// 57 - د اپلیکیشن ټول ډیزاینونه
// ==================================================

const styles = StyleSheet.create({

  container: {
    flex: 1,
    backgroundColor: COLORS.background
  },

  loadingScreen: {
    flex: 1,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18
  },

  loadingLogo: {
    color: COLORS.gold,
    fontSize: 30,
    fontWeight: 'bold'
  },

  loadingText: {
    color: COLORS.muted,
    fontSize: 14
  },

  homeScreen: {
    flex: 1,
    backgroundColor: '#E8EEE8'
  },

  homeContent: {
    flex: 1,
  },

  homeScrollContent: {
    flexGrow: 1,
    justifyContent: 'flex-start',
    paddingHorizontal: 7,
    paddingTop: 2,
    paddingBottom: 3
  },

  homeHeroHeader: {
    minHeight: 92,
    marginTop: 0,
    marginBottom: 4,
    paddingHorizontal: 10,
    paddingTop: 3,
    paddingBottom: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#064027',
    borderWidth: 3,
    borderColor: COLORS.gold,
    borderTopLeftRadius: 145,
    borderTopRightRadius: 145,
    borderBottomLeftRadius: 27,
    borderBottomRightRadius: 27,
    overflow: 'hidden',
    elevation: 9,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.42,
    shadowRadius: 7
  },

  headerTopActions: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2
  },

  headerActionButton: {
    width: 27,
    height: 27,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0A4A2D',
    borderWidth: 1,
    borderColor: COLORS.gold
  },

  headerActionIcon: {
    color: COLORS.gold,
    fontSize: 17,
    fontWeight: 'bold'
  },

  headerTopSpacer: { flex: 1 },

  headerBismillah: {
    color: COLORS.goldLight,
    fontSize: 11,
    textAlign: 'center',
    marginBottom: 0
  },

  logoTitle: {
    color: COLORS.gold,
    fontSize: 25,
    fontWeight: 'bold',
    textAlign: 'center',
    textShadowColor: '#000000',
    textShadowOffset: { width: 1, height: 2 },
    textShadowRadius: 5
  },

  headerSubtitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 'bold',
    marginTop: 1,
    textAlign: 'center'
  },

  headerOrnamentLine: {
    width: '76%',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.gold,
    marginTop: 3,
    paddingVertical: 0,
    alignItems: 'center'
  },

  headerOrnament: {
    color: COLORS.gold,
    fontSize: 13
  },

  prayerCard: {
    backgroundColor: '#08452C',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 16,
    padding: 8,
    marginBottom: 5,
    elevation: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 5
  },

  prayerSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },

  homeSearchButton: {
    flex: 1,
    minHeight: 25,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.gold,
    backgroundColor: '#0A4A2D',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12
  },

  homeSearchIcon: {
    color: COLORS.gold,
    fontSize: 19,
    marginRight: 5
  },

  homeSearchPlaceholder: {
    color: '#FFFFFF',
    fontSize: 11
  },

  prayerHeadingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4
  },

  prayerHeadingText: {
    color: COLORS.gold,
    fontSize: 12,
    fontWeight: 'bold'
  },

  prayerHeadingIcon: {
    color: COLORS.goldLight,
    fontSize: 18,
    marginLeft: 4
  },

  homePrayerDivider: {
    height: 1,
    backgroundColor: COLORS.gold,
    opacity: 0.8,
    marginTop: 3,
    marginBottom: 2
  },

  homePrayerList: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'stretch'
  },

  homePrayerItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 1,
    borderRightWidth: 0.5,
    borderRightColor: COLORS.border
  },

  homePrayerIcon: {
    color: COLORS.gold,
    fontSize: 13,
    marginBottom: 0
  },

  homePrayerName: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
    marginBottom: 0
  },

  homePrayerTime: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 'bold'
  },

  homePrayerRefresh: {
    alignItems: 'center',
    paddingTop: 1,
    borderTopWidth: 1,
    borderTopColor: COLORS.border
  },

  homePrayerRefreshText: {
    color: '#FFFFFF',
    fontSize: 8
  },

  homeLessonsCard: {
    minHeight: 65,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#075033',
    borderWidth: 3,
    borderColor: COLORS.gold,
    borderRadius: 31,
    padding: 5,
    marginTop: 2,
    marginBottom: 2,
    overflow: 'hidden',
    elevation: 7,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 6
  },

  homeLessonsArtwork: {
    flex: 0.95,
    minHeight: 58,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#063720',
    borderWidth: 1.5,
    borderColor: COLORS.gold,
    borderRadius: 75,
    overflow: 'hidden'
  },

  homeBookGlow: {
    color: COLORS.gold,
    fontSize: 30,
    position: 'absolute',
    top: 8
  },

  homeBookIcon: {
    fontSize: 30
  },

  homeBookStand: {
    color: COLORS.gold,
    fontSize: 20,
    marginTop: -10
  },

  homeLessonsText: {
    flex: 1.25,
    alignItems: 'flex-end',
    paddingHorizontal: 7
  },

  homeLessonsTitle: {
    color: COLORS.gold,
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'right'
  },

  homeLessonsSubtitle: {
    color: '#FFFFFF',
    fontSize: 10,
    textAlign: 'right',
    marginTop: 2,
    marginBottom: 3
  },

  homeLessonsButton: {
    backgroundColor: COLORS.gold,
    borderRadius: 25,
    paddingHorizontal: 8,
    paddingVertical: 4
  },

  homeLessonsButtonText: {
    color: COLORS.black,
    fontSize: 8,
    fontWeight: 'bold'
  },

  homeShortcutGrid: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    gap: 3,
    marginTop: 1,
    marginBottom: 2
  },

  homeShortcutCard: {
    flex: 1,
    minHeight: 56,
    backgroundColor: '#075033',
    borderWidth: 3,
    borderColor: COLORS.gold,
    borderRadius: 13,
    paddingHorizontal: 2,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.32,
    shadowRadius: 4
  },

  homeShortcutIcon: {
    color: COLORS.gold,
    fontSize: 23,
    marginBottom: 1
  },

  homeShortcutTitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 'bold',
    textAlign: 'center'
  },

  homeWideCardsRow: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    gap: 3,
    marginTop: 1,
    marginBottom: 1
  },

  homeWideCard: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#075033',
    borderWidth: 3,
    borderColor: COLORS.gold,
    borderRadius: 13,
    padding: 4,
    elevation: 5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.32,
    shadowRadius: 4
  },

  homeWideIcon: {
    color: COLORS.gold,
    fontSize: 22
  },

  homeWideTextBox: {
    flex: 1,
    alignItems: 'flex-end',
    paddingHorizontal: 5
  },

  homeWideTitle: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
    textAlign: 'right'
  },

  homeWideSubtitle: {
    color: '#F4F7F4',
    fontSize: 8,
    marginTop: 1,
    textAlign: 'right'
  },

  homeSectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 0,
    marginBottom: 1
  },

  homeSectionHeadingText: {
    color: COLORS.gold,
    fontSize: 11,
    fontWeight: 'bold'
  },

  homeSectionHeadingLine: {
    color: COLORS.border,
    fontSize: 12
  },

  homeUtilityCardsRow: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'stretch',
    paddingHorizontal: 12,
    paddingTop: 7,
    paddingBottom: 5,
    gap: 10
  },

  homeUtilityCard: {
    width: '48%',
    aspectRatio: 1,
    minHeight: 76,
    maxHeight: 112,
    backgroundColor: '#105239',
    borderWidth: 1.5,
    borderColor: COLORS.gold,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    gap: 6,
    elevation: 3
  },

  homeUtilityCardTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
    textAlign: 'center'
  },

  homeCategoriesGrid: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: 0,
    marginBottom: 0
  },

  homeCategoryCard: {
    width: '32%',
    minHeight: 48,
    backgroundColor: '#105239',
    borderWidth: 1,
    borderColor: COLORS.gold,
    borderRadius: 9,
    padding: 3,
    marginBottom: 3,
    alignItems: 'center',
    justifyContent: 'center'
  },

  homeCategoryIcon: {
    color: COLORS.gold,
    fontSize: 20,
    marginBottom: 0
  },

  homeCategoryTitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 'bold',
    textAlign: 'center'
  },

  homeSeeAll: {
    color: COLORS.goldLight,
    fontSize: 12
  },

  homeFooter: {
    alignItems: 'center',
    paddingVertical: 20,
    marginTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.gold
  },

  homeFooterTitle: {
    color: COLORS.gold,
    fontSize: 22,
    fontWeight: 'bold'
  },

  homeFooterText: {
    color: COLORS.muted,
    fontSize: 11,
    marginTop: 5
  },

  homeBottomNav: {
    minHeight: 54,
    // مینو د سور نښه شوي حد څخه پورته ساتل کېږي؛ لاندې د سیستم navigation لپاره تشه پاتې ده
    marginBottom: Platform.OS === 'android' ? 48 : 16,
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#022417',
    borderTopWidth: 3,
    borderTopColor: COLORS.gold,
    paddingTop: 2,
    paddingBottom: Platform.OS === 'ios' ? 7 : 2,
    elevation: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.35,
    shadowRadius: 6
  },

  homeNavItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 49,
    borderLeftWidth: 1,
    borderLeftColor: COLORS.gold
  },

  homeNavItemActive: {
    backgroundColor: '#0A3D29'
  },

  homeNavIcon: {
    color: COLORS.goldLight,
    fontSize: 18,
    marginBottom: 0
  },

  homeNavIconActive: {
    color: COLORS.gold,
    fontSize: 20,
    marginBottom: 0
  },

  homeNavLabel: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: 'bold'
  },

  homeNavLabelActive: {
    color: COLORS.gold,
    fontSize: 9,
    fontWeight: 'bold'
  },

  mutedText: { color: COLORS.muted, fontSize: 11, textAlign: 'right', marginBottom: 8 },
  designColorGrid: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 8, justifyContent: 'flex-start'
  },
  designColorButton: { width: 34, height: 34, borderRadius: 18, borderWidth: 2 },
  designColorInput: { backgroundColor: COLORS.card2, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 9, color: '#FFFFFF', paddingHorizontal: 12, paddingVertical: 9, textAlign: 'left', fontSize: 14 },
  designLabel: { color: COLORS.goldLight, fontSize: 13, fontWeight: 'bold', textAlign: 'right', marginTop: 12, marginBottom: 5 },
  designOptionRow: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 7, marginVertical: 5 },
  designChoice: { backgroundColor: COLORS.card2, borderColor: COLORS.border, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8 },
  designChoiceActive: { borderColor: COLORS.gold, borderWidth: 2, backgroundColor: '#315B42' },
  designChoiceText: { color: '#FFFFFF', fontSize: 11, fontWeight: 'bold' },
  designStepButton: { flex: 1, minWidth: 100, backgroundColor: COLORS.card2, borderWidth: 1, borderColor: COLORS.gold, borderRadius: 10, padding: 10, alignItems: 'center' },
  designStepText: { color: COLORS.goldLight, fontSize: 12, fontWeight: 'bold' },
  designFolderList: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6, marginVertical: 8 },
  designFolderChoice: { backgroundColor: COLORS.card2, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 9, paddingVertical: 8 },

  actionCard: {
    width: '48%',
    minHeight: 105,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 13,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center'
  },
  actionIcon: {
    color: COLORS.gold,
    fontSize: 25,
    marginBottom: 7
  },
  actionSubtitle: {
    color: COLORS.muted,
    fontSize: 10,
    marginTop: 5,
    textAlign: 'center'
  },
  actionTitle: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: 'bold',
    textAlign: 'center'
  },
  cardHeading: {
    color: COLORS.gold,
    fontSize: 17,
    fontWeight: 'bold',
    textAlign: 'right',
    marginBottom: 10
  },
  flexText: {
    flex: 1
  },
  goldLink: {
    color: COLORS.goldLight,
    fontSize: 12
  },
  headerLine: {
    height: 1,
    backgroundColor: COLORS.border,
    width: '75%',
    alignSelf: 'center',
    marginVertical: 13
  },
  lessonArrow: {
    color: COLORS.gold,
    fontSize: 24,
    marginLeft: 10
  },
  lessonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 13,
    marginBottom: 9
  },
  lessonDescription: {
    color: COLORS.muted,
    fontSize: 11,
    textAlign: 'right',
    marginTop: 5
  },
  lessonTextBox: {
    flex: 1
  },
  lessonTitle: {
    color: COLORS.white,
    fontSize: 14,
    textAlign: 'right',
    fontWeight: 'bold'
  },
  pageContent: {
    paddingHorizontal: 16,
    paddingTop: 15,
    paddingBottom: 40
  },
  sectionTitle: {
    color: COLORS.gold,
    fontSize: 18,
    fontWeight: 'bold',
    textAlign: 'right'
  },
  sectionTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 13,
    marginBottom: 12
  },
  smallMuted: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'right',
    marginTop: 4
  },

  pageHeader: {
    marginBottom: 20,
    alignItems: 'center'
  },

  backButton: {
    alignSelf: 'flex-start',
    backgroundColor: COLORS.card2,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 13,
    marginBottom: 14
  },

  backButtonText: {
    color: COLORS.gold,
    fontSize: 13
  },

  pageTitle: {
    color: COLORS.gold,
    fontSize: 23,
    fontWeight: 'bold',
    textAlign: 'center'
  },

  pageSubtitle: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 7
  },

  scholarCard: {
    flexDirection: 'column',
    alignItems: 'stretch',
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 13,
    padding: 14,
    marginBottom: 10
  },

  scholarNumber: {
    color: COLORS.gold,
    fontSize: 19,
    fontWeight: 'bold',
    marginRight: 13
  },

  scholarName: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: 'bold',
    textAlign: 'right'
  },

  listCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    marginBottom: 10
  },

  listCardIcon: {
    color: COLORS.gold,
    fontSize: 23,
    marginRight: 12
  },

  listCardTitle: {
    color: COLORS.white,
    fontSize: 14,
    textAlign: 'right',
    flex: 1
  },

  deleteIcon: {
    color: COLORS.red,
    fontSize: 12,
    paddingHorizontal: 7
  },

  chapterCard: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 13,
    padding: 13,
    marginBottom: 13
  },

  chapterHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12
  },

  chapterTitle: {
    color: COLORS.gold,
    fontSize: 15,
    fontWeight: 'bold',
    textAlign: 'right',
    flex: 1
  },

  lessonRow: {
    backgroundColor: COLORS.card2,
    padding: 10,
    borderRadius: 8,
    marginBottom: 7
  },

  formCard: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 13,
    padding: 14,
    marginBottom: 15
  },

  fieldContainer: {
    marginBottom: 13
  },

  fieldLabel: {
    color: COLORS.goldLight,
    fontSize: 13,
    textAlign: 'right',
    marginBottom: 7
  },

  input: {
    backgroundColor: COLORS.card2,
    color: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    textAlign: 'right',
    minHeight: 45
  },

  multilineInput: {
    minHeight: 110,
    textAlignVertical: 'top'
  },

  goldButton: {
    backgroundColor: COLORS.gold,
    padding: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 9,
    marginBottom: 9
  },

  goldButtonText: {
    color: COLORS.black,
    fontSize: 14,
    fontWeight: 'bold'
  },

  secondaryButton: {
    backgroundColor: COLORS.card2,
    borderWidth: 1,
    borderColor: COLORS.gold
  },

  secondaryButtonText: {
    color: COLORS.goldLight
  },

  fileSelected: {
    color: COLORS.greenLight,
    fontSize: 12,
    textAlign: 'right',
    marginVertical: 7
  },

  detailCard: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    padding: 10,
    marginBottom: 8
  },

  detailTitle: {
    color: COLORS.gold,
    fontSize: 19,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 7
  },

  detailText: {
    color: COLORS.muted,
    fontSize: 12,
    textAlign: 'right',
    marginBottom: 7
  },

  bodyText: {
    color: COLORS.white,
    fontSize: 15,
    lineHeight: 28,
    textAlign: 'right'
  },

  arabicText: {
    color: COLORS.goldLight,
    fontSize: 25,
    lineHeight: 48,
    textAlign: 'center',
    marginVertical: 15
  },

  emptyText: {
    color: COLORS.muted,
    textAlign: 'center',
    padding: 25,
    fontSize: 13
  },

  optionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.card,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 13,
    marginBottom: 8
  },

  optionText: {
    color: COLORS.white,
    fontSize: 13,
    textAlign: 'right'
  },

  optionCheck: {
    color: COLORS.gold,
    fontSize: 19
  },

  colorCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: COLORS.gold
  },

  bookmarkToolsRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  bookmarkTool: { flex: 1, backgroundColor: COLORS.card, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 12, padding: 13, alignItems: 'center' },
  bookmarkToolTitle: { color: COLORS.goldLight, fontSize: 12, fontWeight: 'bold' },
  audioPlayerCard: { backgroundColor: '#FDFCF9', borderRadius: 24, padding: 20, marginBottom: 14, borderWidth: 1, borderColor: '#E7E1D5', elevation: 3 },
  audioPlayerTitle: { color: '#1B2921', fontSize: 20, fontWeight: 'bold', textAlign: 'center' },
  audioPlayerMeta: { color: '#77766F', fontSize: 12, textAlign: 'center', marginTop: 5, marginBottom: 24 },
  audioProgressTrack: { height: 7, borderRadius: 8, backgroundColor: '#D5DED8', overflow: 'hidden' },
  audioProgressFill: { height: 7, borderRadius: 8, backgroundColor: '#176149' },
  audioTimeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  audioTime: { color: '#59645E', fontSize: 12 },
  audioControlsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 25, marginBottom: 22 },
  audioSmallControl: { minWidth: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  audioControlText: { color: '#234A3B', fontSize: 15, fontWeight: 'bold' },
  audioPlayButton: { width: 70, height: 70, borderRadius: 35, backgroundColor: '#176149', alignItems: 'center', justifyContent: 'center', elevation: 5 },
  audioPlayText: { color: '#FFFFFF', fontSize: 28, fontWeight: 'bold' },
  audioRateRow: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: '#E4E0D7', paddingTop: 14 },
  audioRateButton: { borderRadius: 18, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: '#DDD8CC' },
  audioRateActive: { backgroundColor: '#176149', borderColor: '#176149' },
  audioRateText: { color: '#4D5B53', fontSize: 11 },
  audioFeatureButton: { flex: 1, borderWidth: 1, borderColor: COLORS.gold, borderRadius: 12, padding: 10, alignItems: 'center', backgroundColor: '#F8F5EC' },
  audioFeatureButtonText: { color: '#234A3B', fontWeight: 'bold', fontSize: 12 },
  audioFeatureTime: { color: '#77766F', fontSize: 11, marginTop: 4 },
  audioFeatureChip: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#FDFCF9' },
  bookmarkCard: { backgroundColor: COLORS.card, borderColor: COLORS.gold, borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 14 },
  bookmarkPosition: { color: COLORS.gold, fontSize: 13, fontWeight: 'bold', textAlign: 'right', marginVertical: 5 },
  bookmarkListCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.card, borderWidth: 1, borderColor: COLORS.border, borderRadius: 13, padding: 13, marginBottom: 9, gap: 10 },
  bookmarkOpenText: { color: COLORS.gold, fontSize: 12, fontWeight: 'bold', textAlign: 'right', marginTop: 7 },
  pdfScreen: { flex: 1, backgroundColor: '#EAE7DF' },
  pdfHeader: { minHeight: 52, backgroundColor: COLORS.card, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, borderBottomWidth: 1, borderColor: COLORS.gold },
  pdfHeaderButton: { padding: 8 },
  pdfHeaderButtonText: { color: COLORS.gold, fontWeight: 'bold' },
  pdfHeaderTitle: { color: COLORS.white, flex: 1, textAlign: 'center', fontWeight: 'bold', marginHorizontal: 8 },
  pdfPageCounter: { color: COLORS.goldLight, minWidth: 45, textAlign: 'right' },
  pdfViewerWrap: { flex: 1 },
  pdfViewer: { flex: 1, width: '100%', backgroundColor: '#EAE7DF' },
  pdfBookmarkPanel: { backgroundColor: COLORS.card, borderTopWidth: 2, borderColor: COLORS.gold, padding: 10 },
  pdfBookmarkTitle: { color: COLORS.gold, textAlign: 'right', fontWeight: 'bold', marginBottom: 5 },
  bookmarkInput: { minHeight: 42, maxHeight: 76, color: COLORS.white, borderColor: COLORS.border, borderWidth: 1, borderRadius: 9, padding: 9, textAlign: 'right', marginBottom: 8 },
  pdfActionRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  pdfActionButton: { flex: 1, backgroundColor: COLORS.green, borderRadius: 8, padding: 10, alignItems: 'center' },
  pdfActionText: { color: COLORS.goldLight, fontSize: 11, fontWeight: 'bold' }

});
  // ==================================================
