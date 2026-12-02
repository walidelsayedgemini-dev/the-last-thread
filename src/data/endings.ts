import { arabicDigits } from '../core/clock'
import type { GradeLabel } from '../core/grade'

/** Short, grade-sensitive coda lines. Missing/future case entries intentionally fall back to finale.ending. */
export const ENDINGS: Record<string, Partial<Record<GradeLabel, string[]>>> = {
  case01: {
    'ممتاز': [
      'الخيط اتشدّ للآخر: تقريرك طلع متماسك ومدعوم بما جمعته.',
      'النيابة استلمت القضية وهي عارفة إن تغيير حدود القطعة ١٥ ماكانش صدفة.',
      'محمود ضحك وقال: «إنت ما لقيتنيش بس… إنت رجّعت الحكاية لصاحبها».',
    ],
    'جيد جدًا': [
      'الخيط الأحمر وصل للمكان الصح، حتى لو كام تفصيلة فضلت في الضلمة.',
      'شوقي اتواجه بالدليل، وملف القطعة ١٥ بقى أقوى من أي إنكار.',
      'محمود رجع أبيس، وساب لك ورقة صغيرة: «المرة الجاية بصّ ورا الصورة».',
    ],
    'جيد': [
      'عرفت مين حرّك الحدود ومين كان مستفيد، بس في صور وشهادات ما لحقتش تجمعها.',
      'القضية اتقفلت، مع علامة استفهام صغيرة لسه بتخبط في طرف الملف.',
      'محمود رجع، لكن الخيط اللي سابه وراك شدّ ناحية إسكندرية تاني.',
    ],
    'مقبول': [
      'أمسكت بطرف الخيط قبل ما يضيع، إنما نص الحكاية لسه مستخبي في التراب.',
      'الاتهام اتثبت، بس الملف محتاج رجوع هادي لكل مكان فاتك.',
      'محمود ابتسم ابتسامة تعبانة: «المرة الجاية… اسأل أكتر قبل ما تحكم».',
    ],
  },
  case02: {
    'ممتاز': [
      'الخيوط اللي جمعتها اتقابلت في سجل واحد متماسك، فبقى لكل خطوة سند واضح.',
      'أدهم اختار يحكي قبل ما يختفي، وسلمى حطّت سجل الأرشيف على الترابيزة.',
      'بعد ما خلصت القضية، البحر فضل ساكت… كأنه أخيرًا بطل يخبي حد.',
    ],
    'جيد جدًا': [
      'وصلت لاسم أدهم وربطت طريق الظرف بصوت التسجيل، حتى لو فاتتك آثار جانبية.',
      'الاعتراف اتسجل، والدفتر القديم اتحط في مكان محدش يقدر يزوّره تاني.',
      'على سور الكورنيش، لقيت خيط أحمر جديد مربوط في الفانوس رقم ٧.',
    ],
    'جيد': [
      'عرفت مين استلم ومين دفع، لكن بعض صفحات الطريق فضلت مبلولة بملح البحر.',
      'القضية اتقفلت رسميًا، ولسه فيه اسم واحد في الهامش محتاج بحث تاني.',
      'رجعت أبيس ومعاك الظرف… من غير ما تعرف مين اللي كان مستنيه الأول.',
    ],
    'مقبول': [
      'التسجيل قادك للاسم الصح، لكن تفاصيل التسليم اتبعثرت قبل ما تلحقها.',
      'أدهم اتواجه، والملف اتقفل على إجابة ناقصة أكتر مما تحب.',
      'الموجة مسحت أثرًا على الرمل، وسابت لك وعدًا بقضية ثالثة.',
    ],
  },
}

export type EndingConsequenceContext = {
  foundRequired: number
  requiredTotal: number
  peopleMet: number
  confrontations: number
  wrongAccusations: number
}

/** Post-solution coda: only aggregates already-known actions and never names missing evidence. */
export function endingConsequences(caseId: string, context: EndingConsequenceContext): string[] {
  const lines: string[] = []
  const found = Math.max(0, Math.min(context.requiredTotal, context.foundRequired))
  const total = Math.max(0, context.requiredTotal)
  if (total > 0 && found === total) lines.push('كل الأدلة المطلوبة وصلت للمحضر، والرواية النهائية بقت مسنودة بما اتجمع.')
  else if (total > 0) lines.push(`المحضر اتقفل على ${arabicDigits(found)} من ${arabicDigits(total)} دليل مطلوب؛ تفاصيل اللي ماوصلش للملف ما اتضافتش.`)
  if (context.peopleMet > 0) lines.push(`سمعت لشهادة ${arabicDigits(context.peopleMet)} من أهل القضية قبل ما تقفل الملف.`)
  if (context.confrontations > 0) lines.push(`سجّل المحضر ${arabicDigits(context.confrontations)} مواجهة بأدلة كانت معاك وقتها.`)
  if (context.wrongAccusations > 0) lines.push('اللي اتوجّه له اتهام غير صحيح احتاج وقتًا عشان يرجع يتكلم؛ حتى بعد قفل القضية، أثر الاستعجال فضل حاضر.')
  else lines.push('اتقفلت القضية من غير اتهام خاطئ، فمحدّش اضطر يدفع تمن اختيار غير محسوم.')
  if (caseId === 'case01' && context.peopleMet >= 3 && context.confrontations === 0) lines.push('محمود قال إن هدوءك خلّى اللي حواليه يحكوا من غير ما يحسّوا إنهم متهمين.')
  return lines
}

export function endingLines(caseId: string, grade: GradeLabel, fallback: string[]): string[] {
  return ENDINGS[caseId]?.[grade] ?? fallback
}
