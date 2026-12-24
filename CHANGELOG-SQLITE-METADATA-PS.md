# د SQLite د خوندي ساتنې اصلاحات — 2026-12-24

## په دې پړاو کې ترسره شوي بدلونونه
- د `expo-sqlite ~16.0.10` dependency او د هغې lockfile معلومات ساتل شوي.
- د `package-lock.json` د اصلي dependencies لېست له `package.json` سره برابر دی.
- د SQLite metadata د لیکلو پر مهال لومړی د فایل‌محوره بدیل کاپي په خوندي او تاییدېدونکي ډول لیکل کېږي.
- د SQLite لیکل له بریالیتوب وروسته هم د فایل‌محوره بدیل کاپي نه حذف کېږي.
- د پخواني فایل او AsyncStorage څخه د انتقال پر مهال سرچینه نه حذف کېږي؛ د انتقال کاپۍ د بیا رغونې لپاره ساتل کېږي.
- د SQLite د لوستلو/لیکلـو د ناکامۍ پر مهال د فایل‌محوره بدیل د لوستلو او لیکلو مسیر ساتل شوی.
- د کارن په څرګند حذف کې د SQLite ریکارډ، فایل‌محوره کاپي او AsyncStorage کاپي پاکېږي.
- لوی کتابتون او رسنۍ لا هم د SQLite پر ځای په فایل‌محوره ذخیره کې پاتې دي.

## د دې پړاو اتوماتیکې کتنې
- د ZIP د ټولو فایلونو CRC بشپړتیا تایید شوې.
- د `package.json` او `package-lock.json` root dependency لېستونه برابر دي.
- د `expo-sqlite` نسخه او SHA-512 integrity د کارن له پورته کړي اصلي `.tgz` فایل سره برابره ده.
- د SQLite backup helper او د سرچینې د نه حذف کولو شرط په App.js کې تایید شوی.

## لا نه دي بشپړ شوي
- د درسونو او فولډرونو لپاره جلا relational SQLite جدولونه او indexes.
- د ټول زوړ معلوماتو د مهاجرت شمېرنیز audit او د خراب/نیمګړي ریکارډونو repair.
- د SQLite او Cloudflare D1 ترمنځ د delta sync conflict resolution، tombstones او retry queue بشپړ end-to-end ازموینه.
- د Push notification د ثبت، token refresh او حقیقي push delivery ازموینه.
- د Worker ټولو اړوندو endpoints لپاره د SQL pagination بشپړ اصلاح او د load test.
- د Android EAS build، نصب، پرانیستل، SQLite read/write، force-stop، upgrade او uninstall/reinstall ازموینې.

## د Android د معلوماتو د ساتنې مهم وضاحت
SQLite او د اپلیکیشن داخلي فایلونه د Android د اپلیکیشن خصوصي ذخیرې برخه ده. د اپلیکیشن uninstall یا Clear data په صورت کې Android دا محلي معلومات پاکوي. د uninstall وروسته بېرته ترلاسه کول یوازې د Cloudflare/server sync یا جلا export/backup له لارې تضمینېدای شي؛ SQLite په خپله د uninstall پر وړاندې د معلوماتو د ساتنې ضمانت نه دی.
