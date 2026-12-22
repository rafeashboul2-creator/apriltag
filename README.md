# AprilTag 36h11 — محرك التتبع البصري السريع 6-DoF (v1.1.1)

تطبيق ويب تقدمي (PWA) يعمل **100% بدون إنترنت** لتتبع علامات AprilTag (`tag36h11` — جميع الأكواد الرسمية 0–586) وقياس المسافة والزوايا 6-DoF عبر محرك AprilTag 3 الرسمي (C/WASM) على هواتف أندرويد.

## محتويات الحزمة
- `index.html` — واجهة التطبيق الكامل المكتفي ذاتياً (مع سياسة أمان محلية `connect-src 'self'` و `'wasm-unsafe-eval'`).
- `apriltag-worker.js` — Web Worker مستقل لتشغيل الكشف وحساب 6-DoF بدون تجميد الواجهة.
- `apriltag_wasm.js` و `apriltag_wasm.wasm` — محرك AprilTag 3 الرسمي المترجم إلى WebAssembly.
- `manifest.json` — إعدادات التثبيت على الشاشة الرئيسية للهاتف.
- `sw.js` — Service Worker للتخزين الأوفلاين وإدارة التحديثات الآمنة (`apriltag-6dof-v1.1.1`).
- `icon-192.png` و `icon-512.png` و `icon-maskable-512.png` — أيقونات التطبيق في الجذر الرئيسي.
- `.nojekyll` — لتعطيل معالجة Jekyll على GitHub Pages.
- `CHANGELOG.md` — سجل الإصدارات.

## خطوات الرفع على GitHub وتفعيل GitHub Pages
1. أنشئ مستودعاً جديداً على GitHub (مثلاً `apriltag`).
2. ارفع جميع ملفات هذا المجلد إلى الجذر الرئيسي للمستودع (أو عبر Git):
   ```bash
   git init
   git add .
   git commit -m "Release v1.1.1: AprilTag 36h11 6-DoF PWA"
   git tag -a v1.1.1 -m "Release v1.1.1"
   git branch -M main
   git remote add origin https://github.com/<USERNAME>/<REPO>.git
   git push -u origin main --tags
   ```
3. من إعدادات المستودع على GitHub: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. افتح رابط `https://<USERNAME>.github.io/<REPO>/` على الهاتف عبر Chrome، وسيعمل بث الكاميرا فوراً مع خيار **«التثبيت على الشاشة الرئيسية»**.

## سياسة التحديث والتراجع السريع (Rollback)
- عند إصدار تحديث جديد، ارفع رقم الإصدار في `sw.js` (`APP_VERSION`) و`apriltag-worker.js` (`WORKER_VERSION`) وفي أسفل بطاقة الإعدادات داخل `index.html`، ثم أنشئ وسماً جديداً (`git tag v1.1.2`).
- للتراجع الفوري لأي إصدار سابق مستقر:
  ```bash
  git checkout <TAG> -- .
  git commit -m "Rollback to <TAG>"
  git push origin main
  ```
