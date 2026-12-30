# میراث اسلام — د لومړۍ خپرېدونکې نسخې سرچینه

دا پروژه د Android اپلیکیشن او آنلاین کتابتون لپاره ده.

## فعاله معماري
- موبایل اپ: Expo / React Native (`App.js`, `FormalLearning.js`).
- حسابونه او تایید: Cloudflare Worker + D1.
- شپږ عددي ایمیل کوډ: Resend Email API؛ کوډ ۱۰ دقیقې اعتبار لري، تر ۵ ناسمې هڅې اجازه لري او د بیا لېږلو محدودیت لري.
- د درسونو اصلي آډیو/PDF: Cloudflare R2.
- د درسونو معلومات او د کارن رولونه: Cloudflare D1 د `documents` جدول له لارې.
- عام لوستونکي حساب ته اړتیا نه لري؛ خپاره شوي درسونه له آنلاین کتابتون څخه اخلي.
- آفلاین اورېدل/لوستل: آډیو او PDF د موبایل په محلي حافظه کې خوندي کېږي. د اپ حذف د محلي آفلاین فایلونو د حذف سبب کېږي؛ له بیا نصب وروسته باید له R2 څخه بیا ډاونلوډ شي.

## مهم فایلونه
- `App.js` — د اپلیکیشن اصلي UI او د درسونو همغږي.
- `cloudflareClient.js` — د موبایل او Worker ترمنځ API.
- `worker/index.js` — حسابونه، OTP، رولونه، د درسونو تایید، R2 اپلوډ/ډاونلوډ.
- `worker/schema.sql` — د D1 جدولونه.
- `worker/wrangler.toml` — د Worker، D1 او R2 تړاو.
- `.github/workflows/deploy-worker.yml` — د Worker او D1 schema نشر.
- `.github/workflows/build.yml` — د Android APK جوړول.

## د حساب جوړولو لړۍ
1. کارن ایمیل او لږ تر لږه ۸ توري پاسورډ ورکوي.
2. Worker د ایمیل لپاره ۶ عددي کوډ جوړوي او د Resend له لارې یې لېږي.
3. کوډ ۱۰ دقیقې اعتبار لري؛ پنځه ناسمې هڅې وروسته نوی کوډ ته اړتیا ده.
4. یوازې د سم کوډ وروسته کارن په D1 کې د `email_verified=1` په حالت کې جوړېږي او ننوتل ورته کېږي.
5. د ستر اډمین لومړنی حساب یوازې د `BOOTSTRAP_ADMIN_EMAIL` له برابر، تایید شوي ایمیل څخه فعالېږي.

## مهم
`functions/`، `firebaseClient.js`، `firestore.rules` او `storage.rules` د پخوانۍ Firebase تجربوي لارې پاتې شوني دي؛ د دې فعالې نسخې د Deploy لپاره یې مه کاروئ. اوسنی فعال Backend Cloudflare Worker + D1 + R2 دی.


## د پنځو ژبو د ژباړې د پوښښ یادونه
په اوسني کوډ کې د اپلیکیشن ژبې پنځه انتخابونه شته (پښتو، عربي، اردو، فارسي او انګلیسي)، خو د ژباړې قاموس د ټولو ثابتو UI متنونو بشپړ پوښښ نه لري؛ ناترجمه شوې جملې د پښتو اصلي متن په بڼه پاتې کېږي. د درسونو نومونه او منځپانګه د کارن/اډمین ټاکل شوې اصلي ژبه ساتي.


## د ژبو او ایکون وروستی بدلون
- `i18n.js` د ژبې د قاموس او علمي برخو/سیسټمي فولډرونو د ښودلو ژباړې لري.
- د درس `title`، `description`، `text` او `language` فیلډونه د اپلیکیشن د ژبې له ژباړې څخه جلا ساتل شوي؛ د اپ ژبه یې نه بدلوي.
- د برخو او ټاکلو سیسټمي فولډرونو نومونه د عربي، اردو، فارسي او انګلیسي لپاره ژباړل کېږي. د اډمین له خوا جوړ شوي خپل‌سري فولډر نومونه او د ټولو ثابتو UI جملو ژباړه لا بشپړه نه ده؛ د ناموجودو ژباړو لپاره موجود English قاموس د fallback په توګه کارول کېږي.
- د Android او Expo ایکون سرچینه `assets/app-icon.png` ده؛ دواړه `expo.icon` او `android.adaptiveIcon.foregroundImage` ورته اشاره کوي.


## دوه‌اړخیزه علمي همغږي
د `appConfig/public` د هر ثبت پر مهال Worker د `folderAdmin.sectionFolders` او `scholarTaxonomy` جوړښتونه همغږي کوي. تفصیل او د ازموینې محدودیتونه په `CHANGELOG-BIDIRECTIONAL-ACADEMIC-SYNC-PS.md` کې دي.


## د عالم د ځواب غږیز فایلونه او ضمیمې
د Scholar QA په ځواب فورمه کې د غږ ثبت/غږیز فایل ټاکل او د سند یا انځور ضمیمه کول فعال دي. د تفصیل او ازموینو لپاره `CHANGELOG-QA-ANSWER-AUDIO-FILES-PS.md` وګورئ.


## د کتب الحدیث Cloudflare خپرونه
د Kitab مستقیم درسونه د `publishedLessons` له لارې له نورو هغو اپلیکیشنونو سره شریکېږي چې همدې Worker/D1/R2 کتابتون ته نښتي وي:
- `section`: `حدیث او علوم الحدیث`
- `folder`: `کتب الحدیث`
- `folderParent`: د حدیثي کتاب نوم
- `item.contentType`: `sittaKitabMedia`
- `item.sittaKitabName`: د Kitab ثابت داخلي نوم؛ `item.sittaKitabDisplayName` د ښودلو نوم دی.
- آډیو په `item.audioTracks` او PDF په `item.attachments` کې راځي.
- نوی/بدل شوی ریکارډ لومړی `pendingLessons` ته ځي؛ د منظورۍ وروسته `publishedLessons` ته خپرېږي. اصلي فایلونه په R2 کې وي او metadata په D1 کې.

یادونه: د کتاب عمومي سرچینې او د پخواني باب/حدیث جلا فایلونه لا هم د محلي `sittaData` د مهاجرت جلا کار ته اړتیا لري. د معاصر عالم فولډر ته دوهمه حواله هم تر اوسه نه ده ټاکل شوې. د R2 binary upload لپاره انټرنېټ اړین دی؛ د D1 د لیکنو offline queue د فایلونو د binary upload بدیل نه دی.


## د EAS پرته د GitHub له لارې APK جوړول
1. د GitHub Repository په `Actions` برخه کې `Build Mirath Islam APK without EAS` انتخاب کړئ.
2. `Run workflow` ووهئ او `arm64`، `arm32` یا `both` وټاکئ.
3. د Build تر بشپړېدو وروسته د `Artifacts` له برخې APK واخلئ.
4. دې APK جوړولو ته `EXPO_TOKEN` او Expo EAS Build ته اړتیا نشته؛ GitHub Actions د Expo Prebuild او Android Gradle کاروي.

یادونه: دا Workflow د ازموینې/مستقیم نصب لپاره debug-signed APK جوړوي. د Google Play لپاره باید جلا release signing key او AAB workflow تنظیم شي. د Build بریالیتوب د GitHub Actions په واقعي اجرا کې تاییدېږي.
