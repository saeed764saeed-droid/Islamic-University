# د میراث اسلام Android Build لارښود

## یو ځل تنظیم
1. په GitHub Repository کې لاړ شئ: Settings → Secrets and variables → Actions.
2. `EXPO_TOKEN` په نوم Repository Secret جوړ کړئ.
3. Token باید د Expo حساب `nasnas45s-team` ته تړلی وي او د پروژې `islami-knowledge` د لاسرسي اجازه ولري.
4. په Expo کې د پروژې معلومات باید دا وي:
   - Owner: `nasnas45s-team`
   - Slug: `islami-knowledge`
   - Project ID: `53f07699-36ba-42c1-82d5-fc060f68a0ef`

## Build اجرا کول
GitHub → Actions → Build Mirath Islam Android → Run workflow

د `build_target` له انتخاب څخه:
- `arm64`: د نویو ۶۴-بټ ARM موبایلونو APK
- `arm32`: د ۳۲-بټ ARM موبایلونو APK
- `both`: د دواړو ARM ډولونو APK
- `play`: د Google Play لپاره AAB

Build بشپړ شي، د Actions د اجرا په پاڼه کې د Artifacts برخه کې فایل ښکته کړئ.

## د اجازې تېروتنه
که `Entity Not Authorized` ښکاره شي:
- `EXPO_TOKEN` باید د سم Expo حساب Token وي.
- د Token حساب باید د پورته Project ID د لیدلو/کارولو اجازه ولري.
- د Token ارزښت په عامه ځای یا ChatGPT کې مه شریکوئ.

یادونه: د پروژې د app.js، Cloudflare Worker/R2/D1، او د اپلیکیشن فیچرونو منطق په دې بدلون کې نه دی بدل شوی. Build لا باید د GitHub Actions له لارې په واقعي Expo حساب کې وازمویل شي.
