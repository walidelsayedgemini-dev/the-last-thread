import type { Condition } from './types'
import type { Chapter, JournalEntry } from './story'

import type { TimelineEntry } from './timeline'
export type { TimelineEntry } from './timeline'
export type SuspectNote = { suspect: string; label: 'دافع' | 'فرصة' | 'حجة غياب' | 'ملاحظة'; text: string; when: Condition }
export type CaseStory = {
  chapters: Chapter[]
  journal: JournalEntry[]
  timeline: TimelineEntry[]
  suspectNotes: SuspectNote[]
}

/** Case 02's narrative track: the clipped 1998 photo and the partner hidden behind it. */
export const CASE02_STORY: CaseStory = {
  chapters: [
    { id: 'c2_open', title: 'الظرف الأسود', kicker: 'رجع محمود… لكن السر ما رجعش معاه',
      text: 'الخيط اللي خلّص قضية شوقي رجع يفتح صورة أقدم: شريك اتشال من الكادر، وآثار لسه ماشية عند البحر.', when: {} },
    { id: 'c2_fragment', title: 'الكتف الناقص', kicker: 'صورة ١٩٩٨ كان فيها تلاتة',
      text: 'شريط النيجاتيف المقطوع وصل لحد السور. رقم ٧ ظاهر مرتين، والملح حافظ أثر الإيد اللي قصّت الصورة.', when: { evidence: ['e02_black_envelope'] } },
    { id: 'c2_route', title: 'طريق البحر', kicker: 'من أبيس لسور الإسكندرية',
      text: 'الخريطة المحروقة والتسجيل والزجاجة بيكمّلوا خط التسليم. اللي بدأ على الورق وصل للحارس.', when: { deductions: ['d02_route'] } },
    { id: 'c2_archive', title: 'الختم المقلوب', kicker: 'الورق القديم له ذاكرة',
      text: 'بطاقة مخزن ٧ وسجل الأرشيف كشفوا إن حد بدّل الصفحة، لكن أثر التوقيع سبق الظرف بسنين.', when: { deductions: ['d02_forgery'] } },
    { id: 'c2_shadow', title: 'الراجل التالت', kicker: 'الظل بقى له اسم',
      text: 'الكتف اللي اتقص من صورة الشراكة هو نفسه صاحب العلامة عند السور. التسجيل والرسالة بيقفلوا المسافة بين الاتنين.', when: { deductions: ['d02_betrayal'] } },
    { id: 'c2_confront', title: 'باب المخزن', kicker: 'الحارس مش آخر السلسلة',
      text: 'دفتر اللاسلكي وكشف مخزن ٧ حاصروا أدهم. فاضل تسمع منه مين كان وراه، وليه فضل ساكت.', when: { flags: ['case02_final_confronted'] } },
    { id: 'c2_verdict', title: 'الصورة كاملة', kicker: 'شريك اتشال… وما اختفاش',
      text: 'أدهم اعترف إنه كان ورا العدسة، وبعدها فتح الباب لتمرير الملفات. الاسم اللي اختفى من الصورة رجع للسجل.', when: { flags: ['case02_solved'] } },
  ],
  journal: [
    { id: 'j02_open', chapter: 'c2_open', title: 'بعد ما رجع', when: {},
      text: 'محمود رجع البيت، بس رجوعه ما رجّعش الهدوء. قال إن القضية اللي فاتت فضحت شوقي، وما قالتش مين علّمه أول حركة. الظرف على المكتب شكله جاي من نفس الحكاية.' },
    { id: 'j02_fragment', chapter: 'c2_fragment', title: 'الكتف اللي مش موجود', when: { evidence: ['e02_black_envelope'] },
      text: 'شريط النيجاتيف مقطوع على نفس الحافة اللي في صورة الشراكة. مش باين وشّ، لكن فيه علامة نحاس صغيرة جنب الكتف. اللي قصّ الصورة كان عايزنا نشوف اتنين بس.' },
    { id: 'j02_route', chapter: 'c2_route', title: 'الطريق بيكرر نفسه', when: { deductions: ['d02_route'] },
      text: 'الخريطة قالت الكورنيش، التسجيل قال قبل الفجر، والزجاجة قالت إن السور كان نقطة استلام. دي مش رحلة عشوائية؛ حد بيرسم الطريق من سنين.' },
    { id: 'j02_archive', chapter: 'c2_archive', title: 'توقيع اتساب', when: { deductions: ['d02_forgery'] },
      text: 'الختم اتقلب عشان يغطّي أثر تبديل الصفحة. التوقيع على سجل الأرشيف شبه العلامة على بطاقة المخزن. نفس الإيد بتتنقّل بين الملف والباب.' },
    { id: 'j02_money', chapter: 'c2_archive', title: 'التلات دفعات', when: { deductions: ['d02_motive'] },
      text: 'الإيصال الأحمر مش مبلغ واحد؛ تلات دفعات صغيرة كأن حد بيقسّم نصيبه ويخاف يسيب أثر. الدفع كمل بعد ما شوقي وقع.' },
    { id: 'j02_shadow', chapter: 'c2_shadow', title: 'الصورة والرسالة', when: { deductions: ['d02_betrayal'] },
      text: 'علامة الدبوس اللي ظهرت جنب الظل رجّعتني لشريط النيجاتيف. و«أد» على الرسالة بقى «أدهم» لما سمعنا التسجيل. الراجل التالت ماكانش بعيد عننا؛ كان واقف عند الباب.' },
    { id: 'j02_confront', chapter: 'c2_confront', title: 'آخر باب', when: { flags: ['case02_final_confronted'] },
      text: 'أدهم حاول يخلي البحر شاهد وساتر في نفس الوقت. لكن الدفتر سجّل الساعة، والكشف سجّل الاستلام. دلوقتي هو اللي عليه يكمّل أسماء السلسلة.' },
    { id: 'j02_end', chapter: 'c2_verdict', title: 'ورا العدسة', when: { flags: ['case02_solved'] },
      text: 'أدهم كان الشريك التالت اللي ورا العدسة سنة ١٩٩٨. شوقي زيّف، وفريد غطّى الأرقام، وأدهم حوّل المعرفة القديمة لفلوس وتسليم. الصورة رجعت كاملة، بس في طرفها خريطة تانية.' },
  ],
  timeline: [
    { id: 'tl02_e02_black_envelope', time: '١٩٩٨', title: 'صورة الشراكة', text: 'شريط النيجاتيف فيه كتف تالت، وعند طرفه علامة نحاس مثلثة ناقص منها ركن.', when: { evidence: ['e02_black_envelope'] }, source: { kind: 'evidence', id: 'e02_black_envelope' } },
    { id: 'tl02_d02_route', time: 'قبل الفجر', title: 'خط البحر', text: 'الربط اللي عملته بيحط رحلة الحقيبة على طريق البحر قبل الفجر.', when: { deductions: ['d02_route'] }, source: { kind: 'deduction', id: 'd02_route' } },
    { id: 'tl02_e02_red_receipt', time: 'بعد القبض على شوقي', title: 'الدفعات استمرت', text: 'الإيصال الأحمر يقسم المبلغ على ثلاث دفعات صغيرة باسم مختصر.', when: { evidence: ['e02_red_receipt'] }, source: { kind: 'evidence', id: 'e02_red_receipt' } },
    { id: 'tl02_d02_forgery', time: 'وقت سحب الملف', title: 'أثر تبديل الملف', text: 'الربط اللي عملته كشف تلاعب في ملف الأرشيف.', when: { deductions: ['d02_forgery'] }, source: { kind: 'deduction', id: 'd02_forgery' } },
    { id: 'tl02_e02_radio_log', time: '٣:١٧ فجراً', title: 'الاسم في اللاسلكي', text: 'نادية حفظت النداء: أدهم، ثم مخزن سبعة.', when: { evidence: ['e02_radio_log'] }, source: { kind: 'evidence', id: 'e02_radio_log' } },
    { id: 'tl02_d02_betrayal', time: 'عند السور', title: 'الكتف الثالث', text: 'الربط اللي عملته وصل لهوية أدهم سالم ودوره في التسليم عند البحر.', when: { deductions: ['d02_betrayal'] }, source: { kind: 'deduction', id: 'd02_betrayal' } },
    { id: 'tl02_adham_final', time: 'بعد المواجهة', title: 'دفتر الأسماء', text: 'أدهم يقر بدوره عند السور ويسلّم الدفتر اللي كان فريد بيغطي أثره.', when: { flags: ['adham_confronted'] }, source: { kind: 'witness', character: 'adham', node: 'a_final', flag: 'adham_confronted' } },
  ],
  suspectNotes: [
    { suspect: 'adham', label: 'فرصة', text: 'الصورة والرسالة والتسجيل يضعونه عند نقطة التسليم.', when: { deductions: ['d02_betrayal'] } },
    { suspect: 'adham', label: 'دافع', text: 'الإيصال يثبت أن الدفع استمر بعد القبض على شوقي.', when: { deductions: ['d02_motive'] } },
    { suspect: 'adham', label: 'ملاحظة', text: 'كان الشريك الثالث خلف عدسة صورة ١٩٩٨.', when: { flags: ['case02_solved'] } },
    { suspect: 'farid', label: 'فرصة', text: 'كان مسؤولاً عن كشف الاستلام في مخزن ٧.', when: { evidence: ['e02_stock_manifest'] } },
    { suspect: 'salma', label: 'ملاحظة', text: 'ساعدت في كشف الصفحة التي اتبدلت، ولم يظهر لها دافع للتسليم.', when: { evidence: ['e02_archive_stamp'] } },
    { suspect: 'nabil', label: 'ملاحظة', text: 'تسجيل هاتفه يذكر اسم أدهم وطريق الحقيبة.', when: { evidence: ['e02_recording'] } },
    { suspect: 'nadia', label: 'ملاحظة', text: 'دفتر اللاسلكي حفظ نداء مخزن ٧ بعد وصول الحقيبة.', when: { evidence: ['e02_radio_log'] } },
    { suspect: 'unknown', label: 'فرصة', text: 'الظرف والنيجاتيف المقطوع يثبتان أن المرسل يعرف صورة الشراكة.', when: { evidence: ['e02_black_envelope'] } },
  ],
}
