# میراث اسلام — Delta Sync، Push او D1 اصلاحات

## تطبیق شوي بدلونونه
- D1 `library_changes` append-only جدول او INSERT/UPDATE/DELETE triggers؛ حذف د tombstone په بڼه ثبتېږي.
- `/v1/sync/revision` او `/v1/sync/published-delta`؛ د عامو تایید شویو درسونو لپاره یوازې بدلونونه لېږي، د خصوصي/قیمتي موادو محتوا نه افشا کوي.
- `/v1/push/register` او `/v1/push/unregister`؛ د Expo push token ثبتول او د عام نوي/بدل شوي تایید شوي درس لپاره Push استول.
- په اپ کې د لومړي ځل seed وروسته د `publishedLessons` لپاره delta sync؛ پخوانی بشپړ seed د زاړه/نوي موبایل لپاره ساتل شوی.
- د D1 د Query په برخه کې د SQL `orderBy` او د cursor pushdown ښه والی؛ د موجودو approval/role قواعدو ساتنه.

## مهم پاتې ټکی
حقیقي محلي SQLite لا نه دی فعال شوی. په دې پروژې کې `expo-sqlite` نه و او د npm registry د شبکې timeout له امله dependency او lockfile په خوندي ډول نه شول نصب/تولیدېدای. د build لپاره د ناسم/نیمګړي lockfile جوړولو پر ځای دا برخه قصداً نه ده فعاله شوې. اوسنی محلي metadata لا د موجود فایل/AsyncStorage میکانیزم له لارې ساتل کېږي.

## د سرور اړخ
Worker د لومړي request پر مهال د `library_changes`، `push_tokens` او triggers جوړوي. `worker/schema.sql` کې هم د لاسي اجرا لپاره migration اضافه ده. د Push لپاره د موبایل اپ باید د Expo projectId سم تنظیم ولري او Android build باید د Notifications permission ولري.

## د ازموینې حالت
د فایلونو JavaScript syntax او ZIP integrity باید د تحویل مخکې وکتل شي. دا بدلونونه لا د ژوندۍ D1/R2 پر چاپېریال نه دي deploy/test شوي؛ Worker باید GitHub Actions ته push شي او د Worker deployment بشپړ شي، بیا APK build شي.
