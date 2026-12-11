# د میراث اسلام — د وروستي نسخې Deploy او Build لارښود

## ۱. Cloudflare Worker

دا نسخه د `worker/index.js` له لارې د Q&A او خصوصي کورسونو د غږ مسیر جلا تنظیمات ذخیره کوي. د پروژې په root کې:

```bash
npm run deploy:backend
```

ډاډ ترلاسه کړئ چې د Cloudflare حساب ته د Wrangler ننوتل او د Worker secrets/bindings پخوا په شان موجود دي. د deploy له بریا وروسته د Worker د online status endpoint وګورئ.

## ۲. Android Native بدلونونه

په `plugins/with-premium-screen-security.js` کې د Android Native ماډیول نوی audio route API اضافه شوی. له همدې امله یوازې JavaScript refresh یا د پخواني APK نصب کول کافي نه دي؛ یو نوی Android build جوړ کړئ:

```bash
npx expo prebuild --platform android
 eas build --platform android --profile preview
```

که پروژه د EAS په profile کې بل نوم کاروي، هماغه موجود profile وکاروئ. د build مخکې د پخواني APK او د کاروونکو د معلوماتو بیک‌اپ وساتئ.

## ۳. د موبایل ازموینه

- په Android 12+ کې Bluetooth انتخاب کړئ او د Bluetooth Connect اجازه ورکړئ.
- یو Bluetooth headset وصل کړئ، بیا خصوصي پوښتنې او قیمتي کورس کې playback وازمویئ.
- د غوږ داخلي سپیکر یوازې په هغه موبایل کې وازمویئ چې earpiece ولري.
- د لاؤډسپیکر او default مسیر جلا جلا وازمویئ.
- د Q&A او Premium کورس مسیرونه جلا وټاکئ او تایید کړئ چې یو د بل تنظیم نه بدلوي.
- د فولډر نمبر بدل کړئ؛ تایید کړئ چې ترتیب د نورو کاروونکو په کتابتون کې هم د Worker/Cloudflare sync له لارې راځي او د Super Admin approval د نورو اډمینانو لپاره مراعات کېږي.
- د خصوصي Q&A په سکرین کې Android screenshot او screen recording وازمویئ.

## مهم

دا لارښود د اړتیا وړ build/deploy مرحلې ښيي؛ په دې کاري چاپېریال کې Worker deploy، EAS build یا په حقیقي Android موبایل کې ازموینه نه ده اجرا شوې.
