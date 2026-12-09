# AprilTag 36h11 — محرك التتبع البصري السريع 6-DoF (v1.0.0)

تطبيق ويب تقدمي (PWA) يعمل **100% بدون إنترنت** لتتبع علامات AprilTag (`tag36h11`) وقياس المسافة والزوايا 6-DoF على هواتف أندرويد.

## محتويات الحزمة
- `index.html` — التطبيق الكامل المكتفي ذاتياً (مع سياسة أمان `connect-src 'none'`).
- `manifest.json` — إعدادات التثبيت على الشاشة الرئيسية للهاتف.
- `sw.js` — Service Worker للتخزين الأوفلاين وإدارة التحديثات الآمنة (`apriltag-6dof-v1.0.0`).
- `icons/` — أيقونات التطبيق (`192x192`, `512x512`, `maskable 512x512`).
- `.nojekyll` — لتعطيل معالجة Jekyll على GitHub Pages.
- `CHANGELOG.md` — سجل الإصدارات.

## خطوات الرفع على GitHub وتفعيل GitHub Pages
1. أنشئ مستودعاً جديداً على GitHub (مثلاً `apriltag-6dof`).
2. ارفع جميع ملفات هذا المجلد إلى الجذر الرئيسي للمستودع (أو عبر Git):
   ```bash
   git init
   git add .
   git commit -m "Release v1.0.0: AprilTag 36h11 6-DoF PWA"
   git tag -a v1.0.0 -m "Release v1.0.0"
   git branch -M main
   git remote add origin https://github.com/<USERNAME>/<REPO>.git
   git push -u origin main --tags
   ```
3. من إعدادات المستودع على GitHub: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. افتح رابط `https://<USERNAME>.github.io/<REPO>/` على الهاتف عبر Chrome، وسيعمل بث الكاميرا فوراً مع خيار **«التثبيت على الشاشة الرئيسية»**.

## سياسة التحديث والتراجع السريع (Rollback)
- عند إصدار تحديث جديد، ارفع رقم الإصدار في `sw.js` (`APP_VERSION`) وفي أسفل بطاقة الإعدادات داخل `index.html`، ثم أنشئ وسماً جديداً (`git tag v1.0.1`).
- للتراجع الفوري لأي إصدار سابق مستقر:
  ```bash
  git checkout v1.0.0 -- .
  git commit -m "Rollback to v1.0.0"
  git push origin main
  ```
