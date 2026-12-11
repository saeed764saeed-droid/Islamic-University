# د میراث اسلام — د ترتیب او غږ مسیر اضافي اصلاحات

## په دې نسخه کې نوي عملي شوي بدلونونه

1. د اصلي او فرعي فولډرونو مسلسل نمبرونه د فولډر آیکن ترڅنګ ساتل شوي؛ د اډمین لپاره د نوي مسلسل نمبر د لیکلو او خوندي کولو کنټرول ورزیات شو.
2. د فولډر د نمبر له لارې ترتیب بدلول د موجود `reorderFolders` صلاحیت له لارې اجرا کېږي. اصلي فولډر د اصلي فولډرونو په لېست کې او فرعي فولډر د خپل والد/اصلي فولډر د فرعي لېست دننه بیا ترتیبېږي؛ د فولډر parent، نوم، ID او درسونه نه بدلېږي. د بدلون د خوندي کولو لپاره هماغه پخوانی `saveFolderAdmin` او د ستر اډمین د منظورۍ جریان کارول کېږي.
3. د پوښتنو او ځوابونو لپاره جلا `qaAudioOutputRoute` او د خصوصي/قیمتي کورسونو لپاره جلا `premiumAudioOutputRoute` مرکزي تنظیمات ورزیات شول.
4. د اډمین د `editSettings` صلاحیت لرونکي کسان کولای شي د اړوندې برخې لپاره عادي مسیر، د غوږ داخلي سپیکر، د موبایل لاؤډسپیکر یا Bluetooth وټاکي. د غیر ستر اډمین بدلون د پخواني approval workflow له لارې د ستر اډمین تایید ته ځي.
5. د Android Native ماډیول ته `setAudioOutputRoute` اضافه شو. د Android 12 او پورته نسخو لپاره د communication device ټاکنه او د Bluetooth لپاره د `BLUETOOTH_CONNECT` اجازه په manifest کې اضافه شوه؛ د اپلیکیشن له خوا د Bluetooth اجازه هم غوښتل کېږي.
6. د خصوصي/قیمتي درس د غږولو پر مهال اپلیکیشن د Worker څخه د کورس اړوند خوندي شوی مسیر اخلي او Native Android ماډیول ته یې سپاري. د عادي عام درس لپاره مسیر بېرته default کېږي.
7. د خصوصي پوښتنو او ځوابونو د غږیزو فایلونو playback د Q&A ځانګړی مسیر کاروي.
8. د Q&A او قیمتي کورسونو مسیرونه جلا ساتل شوي؛ د یوې برخې تنظیم د بلې برخې مسیر نه بدلوي.
9. د Android د خصوصي Q&A د screenshot/screen-recording محدودیت د پخواني `FLAG_SECURE` ماډیول له لارې ساتل شوی.

## په دې نسخه کې بدل شوي فایلونه

- `App.js`
- `ScholarQA.js`
- `FormalLearning.js`
- `cloudflareClient.js`
- `worker/index.js`
- `plugins/with-premium-screen-security.js`
- `CHANGELOG-PS-ADDITIONAL-NATIVE-ROUTE-REORDER.md`
- `BUILD-AND-DEPLOY-PS.md`

## نه دي بدل شوي

- `app.json` او `app.config.js`
- `package.json` او `package-lock.json`
- `index.js`
- د Cloudflare R2 د فایل ذخیره کولو او upload logic
- د D1 schema او د کاروونکو/درسونو اصلي ډاټا
- د اډمین رولونه او د صلاحیتونو اصلي جوړښت
- د نورو علمي برخو، تنظیماتو، نوټونو، خوښو او لمونځ وختونو منطق

## مهم تخنیکي حدود

- د فولډر د نمبر بدلول د همدې parent په کچه ترتیب بدلوي؛ فرعي فولډر بل اصلي فولډر ته نه انتقالوي او د فولډر د ونې جوړښت نه ماتوي. د drag-and-drop سکرول انتقال په دې نسخه کې نه دی جوړ شوی.
- Android AudioManager د آډیو مسیر د ټاکلو هڅه کوي. د غوږ سپیکر د هر موبایل/ټابلیټ له خوا نه ملاتړ کېږي؛ Bluetooth یوازې د نښلول شوې وسیلې او د Android اجازې په صورت کې ټاکل کېږي. د Android ځینې نسخې او د Expo آډیو player ممکن د مسیر په انتخاب کې محدودیت ولري؛ عملي وسیله‌ییز ازموینه لازمه ده.
- د FLAG_SECURE عادي Android screenshot او screen recording محدودوي، خو د بل موبایل کامره یا بهرنی ثبتوونکی نه شي بندولای.
- د Native Kotlin بدلون له امله یو نوی Android APK/AAB build حتمي دی. د Worker د route settings بدلون هم باید جلا deploy شي؛ یوازې د JS فایلونو بدلول د سرور تنظیمات نه فعالوي.
- د Android Gradle/EAS build او حقیقي موبایل ازموینه په دې چاپېریال کې نه ده ترسره شوې؛ لاندې د نحو او فایلونو د بشپړتیا ازموینې شوې دي.

## ازموینې

- TypeScript JSX parser: `App.js`, `ScholarQA.js`, `FormalLearning.js`, `cloudflareClient.js` — صفر syntax errors.
- `node --check worker/index.js` — بریالی.
- `node --check plugins/with-premium-screen-security.js` — بریالی.
- د `app.json` او `package.json` JSON parse — بریالی.
- د ZIP integrity test — باید د وروستي فایل په جوړېدو سره تایید شي.
