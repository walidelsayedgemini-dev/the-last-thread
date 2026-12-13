import type { CaseFile } from './types'

/** The metadata needed before gameplay is loaded; full case records remain in their gameplay chunk. */
export type CaseIntro = Pick<CaseFile, 'id' | 'number' | 'title' | 'tagline' | 'intro'>

export const CASE_01_INTRO: CaseIntro = {
  id: 'case01',
  number: '١',
  title: 'خيط القطعة ١٥',
  tagline: 'خالك اختفى… وساب لك خيط أحمر.',
  intro: [
    'أبيس. الساعة قرّبت على المغرب. من تلات أيام خالك محمود اتّصل بيك، ومن يومها اختفى.',
    'وصلت قدّام بيته. الباب مقفول، وفي خيط أحمر مربوط في المقبض. قرّب وبصّ عليه يا {player}.',
  ],
}

export const CASE_02_INTRO: CaseIntro = {
  id: 'case02',
  number: '٢',
  title: 'الراجل التالت',
  tagline: 'الصورة اتقصّت… بس الظل ساب بصمته.',
  intro: [
    'محمود رجع، لكن صورة «شركاء – ١٩٩٨» فضلت ناقصة. قال إن اللي كان ورا العدسة عرف أسرارهم أكتر من أي حد.',
    'بعدها بيوم، ظهر ظرف أسود على مكتبه من غير اسم ولا طابع. جواه تذكرة بحرية وشريط نيجاتيف مقطوع.',
    'على ظهر الشريط جملة واحدة: «اللي باع السر، لسه بيقبض تمنه عند البحر». ورقم ٧ مكتوب بقلم أزرق.',
    'اتبع طريق الحقيبة، وافصل بين اللي سلّم واللي استلم… لحد ما تعرف مين اتشال من الصورة وليه.',
  ],
}

export const CASE_03_INTRO: CaseIntro = {
  id: 'case03',
  number: '٣',
  title: 'أثر في الطين',
  tagline: 'المَيّه غيّرت مجراها… والورق بيحاول يغيّر الحقيقة.',
  intro: [
    'بعد دفتر أدهم، وصل لمحمود ظرف صغير فيه صورة لطين متشقق وخط أحمر عند مجرى الترعة.',
    'على ظهر الصورة: «اللي غيّر طريق الميّه، غيّر طريق الأرض كمان».',
    'رجعت أبيس. الطريق الجديد لسه واقف، لكن الفلاحين بيقولوا إن الميّه بدأت تنقص بالليل.',
    'المرة دي الخيط مش على باب… الخيط غاطس في الطين، وكل شاهد ماسك جزء من مجراه.',
  ],
}

export const CASE_INTROS: Readonly<Record<string, CaseIntro>> = {
  case01: CASE_01_INTRO,
  case02: CASE_02_INTRO,
  case03: CASE_03_INTRO,
}
