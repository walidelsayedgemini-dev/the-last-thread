# خادم الفصل التعاوني — `ltt-classroom-v1`

هذا خادم مستقل حقيقي للتعاون داخل غرفة صفية من 2 إلى 6 أجهزة. لا يوجد نشر إنتاجي أو رابط WSS مُعدّ هنا، ولا يدّعي هذا المجلد أن العميل الحالي متصل بالخادم. يظل العميل غير متاح للتعاون حتى يضبط مالك المشروع نقطة النهاية صراحةً.

## التشغيل

يتطلب Node.js 22 أو أحدث:

```bash
npm --prefix server/classroom install
npm --prefix server/classroom test
npm --prefix server/classroom start
```

الإعداد الافتراضي يستمع على `127.0.0.1:4180` فقط. الإعدادات:

- `HOST` — عنوان الربط، والافتراضي `127.0.0.1`. لا تجعل الخادم عاماً مباشرة.
- `PORT` — المنفذ، والافتراضي `4180`.
- `ALLOWED_ORIGINS` — قائمة Origins مفصولة بفواصل، مطابقة حرفية، مثل `https://example.github.io,https://teacher.example`. يجب ضبطها في الاستخدام الحقيقي؛ Origin غير المسموح به يُرفض.
- `ALLOW_MISSING_ORIGIN=1` — للاختبارات/العميل المحلي المصرّح به فقط. Origin المفقود مرفوض افتراضياً.
- `MAX_MESSAGE_BYTES` — الحد الأقصى الافتراضي 4096 بايت.
- `RATE_LIMIT_PER_MINUTE` — حد الرسائل الواردة لكل socket، والافتراضي 120.

فحص الصحة HTTP هو `GET /health`. قناة WebSocket authoritative هي `GET /ws` عبر ترقية WebSocket. في الإنتاج يجب وضع reverse proxy TLS أمامه، مثل Nginx أو Caddy، وتمرير `Upgrade` و`Connection` إلى `127.0.0.1:4180`، وإنهاء TLS هناك. لا تغيّر `ALLOWED_ORIGINS` إلى `*` ولا تشغّل الخادم مكشوفاً على الإنترنت بلا proxy وقيود شبكة.

لا توجد هنا أي قيمة endpoint للعميل ولا إعداد GitHub Pages؛ ذلك قرار نشر منفصل لم يُتخذ بعد. عند اتخاذه يجب أن يكون عنوان العميل `wss://.../ws`، وأن يطابق Origin المضبوط حرفياً.

## البروتوكول

كل رسالة JSON من العميل لا تتجاوز 4096 بايت. أول رسالة على socket يجب أن تكون واحدة من:

```json
{"type":"create","name":"فريق النيل","episodeId":"exp01"}
{"type":"join","code":"ABCD23","name":"سارة"}
{"type":"resume","code":"ABCD23","token":"server-issued-token"}
```

بعد `welcome` يمكن إرسال:

```json
{"type":"inspect","placeId":"p01","revision":0,"actionId":"a1"}
{"type":"answer","placeId":"p01","choice":1,"revision":1,"actionId":"a2"}
{"type":"hint","placeId":"p01","revision":1,"actionId":"a3"}
{"type":"leave"}
```

`actionId` اختياري لكنه موصى به لكل عملية قابلة للتكرار. يحتفظ الخادم بذاكرة محدودة منه لكل مقعد، وتستمر عبر `resume`؛ إعادة إرسال نفس العملية تعيد النتيجة بلا نقاط أو تغييرات إضافية. يجب على العميل معالجة `error` وعدم إعادة محاولة revision قديم قبل استخدام `state.revision` الأحدث.

رسائل الخادم الأساسية:

- `welcome`: `{type, build, token, selfId, state}`. الـ token سري، خاص بالغرفة والمقعد، وليس دعوة؛ لا يُشارك في رابط أو سجل.
- `state`: الحالة authoritative: `{code, episodeId, revision, players, visited, solved, hints, contributions}`.
- `answer`: `{type, placeId, correct, actionId?}`. يظهر `reason` فقط إذا كانت الإجابة صحيحة أو بلغ عدد التلميحات لذلك المكان 2.
- `error`: `{type, code, message, actionId?}`. لا ترسل أسراراً أو بيانات خام للعميل.

`revision` يبدأ من 0 ويزداد ذرّياً عند كل تغيير في الحالة (الانضمام، الانفصال، زيارة جديدة، تلميح، حل). العمليات التي تحمل revision غير الحالي تُرفض بخطأ `STALE_REVISION` مع بث الحالة الحالية. الإجابة الصحيحة تُحسب من JSON الحلقة على الخادم فقط؛ لا يثق الخادم في index يرسله العميل.

## مصدر الحلقات

يحاول الخادم قراءة:

```text
../../src/expansion/episodes/<episodeId>.json
```

بالنسبة للمجلد الحالي، هذا يعني مثلاً `src/expansion/episodes/exp01.json`. غياب الملف أو عدم صلاحيته يؤدي إلى `EPISODE_UNAVAILABLE` بأمان، ولا تُنشأ غرفة وهمية. الاختبارات تحقن fixture في `createServer({ episodeLoader })` ولا تنشئ ملفات خارج هذا المجلد.

صيغة اللعبة هي قائمة `places`؛ كل مكان له `id` وكائن `puzzle` يحتوي `choices` و`answer` الصحيح و`reason`. يدعم المحلل أيضًا الصيغة المسطحة القديمة لعينات البروتوكول. يرفض الخادم مكانًا بلا مؤشر إجابة integer ضمن الخيارات، والاختبارات تستخدم البنية المتداخلة الفعلية. الرسائل الواردة تظل محدودة بـ٤ كيلوبايت؛ الحالة الصادرة محدودة بـ٦٤ كيلوبايت حتى تتسع لمائة مكان، مع حد backpressure مستقل.

## الخصوصية والحدود

لا تُجمع أسماء حقيقية أو بريد إلكتروني أو محادثة؛ الاسم alias محلي بحد أقصى 18 محرفاً بعد التطبيع الآمن. النص لا يُعرض من هذا الخادم أصلاً، وعلى العميل استعمال `textContent` لا HTML خام. الغرف في الذاكرة فقط: لا توجد scores/rankings دائمة، وإعادة تشغيل العملية تفقد الغرف والمقاعد والتقدم عمداً. لا توجد آلية recovery بعد restart.

الحدود الصلبة: 6 مقاعد للغرفة، 100 غرفة، 1000 socket، رسالة 4096 بايت، rate limit، backpressure، heartbeat، عمر أقصى للغرفة ساعتان، وانتهاء الغرفة الخاملة بعد 15 دقيقة. المقعد المنفصل يبقى قابلاً للاستئناف 60 ثانية؛ `resume` يستبدل socket القديم ويلغي سلطته فوراً. كود الغرفة هو دعوة؛ token لا يُعطى إلا عبر `welcome` ولا يُطبع في سجلات الخادم.

## API notes للاختبار والتشغيل

`server.js` يصدّر `createServer(options)` للاختبارات، و`start()` للتشغيل. لا يحتاج العميل إلى استيراد TypeScript؛ الملف `protocol.ts` وREADME هذا هما المرجع الدقيق. تشغيل `npm test` ينفذ اختبارات معزولة تشمل sync بين عميلين، سلطة الإجابة، الإجابات المجهولة/الخاطئة، stale revisions، idempotency، عزل الغرف/التوكن، استبدال resume، Origin/capacity/rate، وغياب ملف الحلقة.
