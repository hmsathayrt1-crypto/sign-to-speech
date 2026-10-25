# إشارة إلى كلام (sign-to-speech)

تطبيق ويب يحوّل لغة الإشارة للصم والبكم إلى كلام عربي مسموع، من كاميرا عادية.

## الفكرة باختصار

1. الكاميرا تلتقط حركة اليدين والوجه والجسم.
2. نموذج مدرّب يتعرّف على الإشارات ويحوّلها إلى كلمات.
3. الكلمات تُصاغ كجملة عربية سليمة.
4. الجملة تُقرأ بصوت مسموع.

## التقنيات

- **الواجهة:** Cloudflare Pages، عربية RTL.
- **الخادم:** Cloudflare Workers.
- **التعرّف على الإشارة:** MediaPipe (نقاط اليد والجسم) ونموذج تصنيف مدرّب.

الخطة الكاملة في [`docs/PLAN.md`](docs/PLAN.md).

## التشغيل

```bash
cd web
npm install
npm run dev      # ينزّل النموذج أول مرة، ثم يفتح على http://localhost:5173
npm run build    # الناتج في web/dist
npm run deploy   # ينشر على Cloudflare Pages (يحتاج CLOUDFLARE_API_TOKEN و CLOUDFLARE_ACCOUNT_ID)
```

الكاميرا تحتاج `localhost` أو `https`.

## الحالة

المرحلة 0 منتهية: صفحة الكاميرا مع نقاط MediaPipe. التفاصيل في [`docs/PLAN.md`](docs/PLAN.md).
