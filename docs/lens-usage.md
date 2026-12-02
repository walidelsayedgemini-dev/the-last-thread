# عدسة الأدلة المحمولة

`attachLens(viewport, surface)` وحدة JavaScript أصلية لإضافة تكبير وتحريك لمساحة دليل داخل إطار محدد. لا تعتمد على إطار عمل، ولا تستمع إلى أحداث `document`؛ لذلك يظل تمرير الصفحة والأزرار خارج الإطار يعملان طبيعيًا.

## الاستخدام

```html
<link rel="stylesheet" href="/src/atlas/lens.css">

<div class="evidence-frame">
  <div id="evidence-viewport" aria-label="صورة الدليل">
    <div id="evidence-surface">
      <img src="/evidence/receipt.webp" alt="إيصال الدليل">
      <button class="hotspot" type="button" aria-label="فتح ملاحظة الساعة">18:20</button>
    </div>
  </div>

  <!-- هذه الأزرار خارج الإطار، وتظل أزرارًا عادية. -->
  <div class="evidence-controls">
    <button id="zoom-in" type="button">تكبير</button>
    <button id="zoom-out" type="button">تصغير</button>
    <button id="zoom-reset" type="button">١×</button>
  </div>
</div>
```

```js
import { attachLens } from '/src/atlas/lens.js'
import '/src/atlas/lens.css'

const viewport = document.querySelector('#evidence-viewport')
const surface = document.querySelector('#evidence-surface')
if (!(viewport instanceof HTMLElement) || !(surface instanceof HTMLElement)) {
  throw new Error('مساحة الدليل غير موجودة')
}

const lens = attachLens(viewport, surface)
document.querySelector('#zoom-in')?.addEventListener('click', () => lens.zoomBy(1.25))
document.querySelector('#zoom-out')?.addEventListener('click', () => lens.zoomBy(0.8))
document.querySelector('#zoom-reset')?.addEventListener('click', () => lens.reset())

// للاحتفاظ بالحالة أو مراقبتها عند الحاجة:
console.log(lens.getState()) // { scale: 1, x: 0, y: 0 }

// عند إزالة المشهد:
lens.destroy()
```

يشترط أن يكون `surface` ابنًا مباشرًا لـ`viewport`. يفضّل أن يملك الإطار أبعادًا فعلية، وتضمن CSS العدسة أن السطح يملأه (`width: 100%; height: 100%`). تضيف الوحدة تلقائيًا `.evidence-lens` للإطار و`.evidence-lens__surface` للسطح.

## السلوك

- التكبير محصور بين **١× و٤×**. السحب يُحَدّ بحيث لا تظهر مساحة خارج السطح، ويُعاد ضبط الحدود عند تغيير الحجم.
- إصبع واحد يحرك السطح بعد مسافة صغيرة؛ اللمسة العادية تمر إلى hotspot الدلالي. إذا تحولت اللمسة إلى سحب، أو استُخدمت إصبعان، تُلغى النقرة الاصطناعية التالية حتى لا يُفتح hotspot بالخطأ.
- التكبير بإصبعين يثبت النقطة الواقعة تحت مركز الأصابع، وتحريك إصبع واحد بعد رفع الآخر يبدأ من موضعه الحالي بلا قفزة.
- حالات `pointercancel` و`lostpointercapture` تُنهي المؤشر بأمان. الأزرار خارج الإطار لا تتأثر، والصفحة قابلة للتمرير خارج مساحة الدليل.
- يمكن تركيز الإطار بلوحة المفاتيح: `+` أو `=` للتكبير، `-` للتصغير، `0` لإعادة الضبط، والأسهم للتحريك. الإطار يصبح قابلًا للتركيز تلقائيًا إذا لم يكن لديه `tabindex`.
- `destroy()` يزيل listeners و`ResizeObserver` والفئات والأنماط التي أضافتها الوحدة، ويترك أي فئات أو `tabindex` كانت موجودة مسبقًا كما هي.
