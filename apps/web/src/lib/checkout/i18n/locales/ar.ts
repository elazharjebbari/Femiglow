/**
 * CHA-231 — Dictionnaire AR (darija standardisé) du wizard checkout.
 *
 * Le ton reste sobre, posé, dans la voix FemiGlow adaptée à l'arabe MENA.
 * On évite les calques mot-à-mot du FR — on traduit en intention.
 *
 * Note : ce dictionnaire est l'infrastructure pour CHA-232 (activation UI AR
 * complète avec RTL + fonts). Tant que `formContext.language === 'fr'`, ces
 * chaînes ne sont jamais affichées.
 */

import type { WizardDictionary } from '../dictionary';

export const dictionaryAr: WizardDictionary = {
  common: {
    back: 'رجوع',
    continue: 'متابعة',
    cancel: 'إلغاء',
    retry: 'إعادة المحاولة',
    processing: 'لحظة من فضلك…',
    submit: 'إرسال',
    optional: 'اختياري',
  },
  lead: {
    title: 'اطلبي طقس الجمال',
    subtitle: 'اتركي لنا اسمك ورقم هاتفك من أجل التوصيل.',
    firstNameLabel: 'الاسم',
    firstNamePlaceholder: 'اسمك',
    phoneLabel: 'رقم الهاتف',
    phonePlaceholder: '+212 6 12 34 56 78',
    consentLabel: 'أوافق على أن يتم الاتصال بي لإتمام طلبي.',
    consentLink: 'سياسة الخصوصية',
    ctaSubmit: 'متابعة',
  },
  address: {
    title: 'عنوان التوصيل',
    subtitle: 'إلى أين نرسل لك الطقس؟',
    cityLabel: 'المدينة',
    cityPlaceholder: 'الدار البيضاء، الرباط، مراكش…',
    cityHintBilingual:
      'يمكنك الكتابة بالعربية أو بالفرنسية (Casablanca).',
    cityHintMatched: (matched) => `تم التعرف على: ${matched}.`,
    cityPopularLabel: 'المدن الشائعة',
    citySearching: 'جارٍ البحث…',
    cityFreeDelivery: 'مجاني',
    addressLine1Label: 'العنوان',
    addressLine1Placeholder: 'رقم الشارع واسمه',
    notesLabel: 'ملاحظة لعامل التوصيل (اختياري)',
    notesPlaceholder: 'رمز الإنتركوم، الوقت المفضل، تعليمات…',
    shippingTitle: 'طريقة التوصيل',
    shippingFreeBody: 'رسوم التوصيل حسب مدينتك، تُدفع عند الاستلام مع طلبك.',
    shippingDynamicFreeBody: (eta) =>
      `توصيل مجاني خلال ${eta} — الدفع عند الاستلام.`,
    shippingDynamicPaidBody: (price, eta) =>
      `التوصيل بـ ${price} درهم خلال ${eta} — الدفع عند الاستلام.`,
    ctaSubmit: 'تأكيد الطلب',
    processingOrder: 'جاري تسجيل طلبك…',
    errors: {
      cityRequired: 'اختاري مدينتكِ لمعرفة مدة التوصيل.',
      cityTooLong: 'اسم المدينة طويل جدًا.',
      addressRequired: 'أدخلي الحي أو الشارع.',
      addressTooLong: 'هذا العنوان طويل جدًا.',
      noteTooLong: 'هذه الملاحظة طويلة جدًا.',
    },
    couponToggle: 'لدي رمز وفاء',
    couponApplied: (code, amount) => `تم تطبيق الرمز ${code} — خصم ${amount} من مجموعك.`,
  },
  addressV2: {
    progress: (name) => `${name}، بقي التوصيل فقط`,
    progressAlmost: (name) => `${name}، أوشكتِ على الانتهاء`,
    progressNoName: 'بقي التوصيل فقط',
    title: 'أين نوصل طقمكِ؟',
    subtitle: 'تدفعين عند الاستلام.',
    // À faire relire par une personne native (docs/kit-etape2-accuse/05-textes.md).
    ackTitle: (name) => `وصلتنا معلوماتكِ، ${name}.`,
    ackTitleNoName: 'وصلتنا معلوماتكِ.',
    ackBody: (phone) => `سنتصل بكِ على الرقم ${phone} لتأكيد طلبكِ.`,
    ackCompact: (phone) => `وصلتنا معلوماتكِ · سنتصل بكِ على ${phone}`,
    subtitleAck: 'بمدينتكِ يصبح اتصال التأكيد أسرع. تدفعين عند الاستلام.',
    cityLabel: 'مدينتكِ',
    cityPlaceholder: 'الدار البيضاء، الرباط، أكادير…',
    addressLabel: 'الحي والشارع والرقم (اختياري)',
    addressPlaceholder: 'مثال: حي السلام، زنقة 4، رقم 12',
    addNote: 'إضافة ملاحظة لعامل التوصيل',
    notePlaceholder: 'معلم قريب، الوقت المفضل…',
    back: 'تعديل',
    backLabel: 'تعديل معلوماتي',
    deliveryLine: (eta) => `التوصيل خلال ${eta}`,
    deliveryFree: 'مجاني',
    deliveryUnknown: 'نؤكد مدة التوصيل عبر الهاتف',
    totalLabel: 'المجموع عند الاستلام',
    insteadOf: 'بدلًا من',
    promoLine: (code, amount) => `الرمز ${code}: −${amount}`,
    ctaChooseCity: 'اختيار مدينتي',
    ctaAddAddress: 'إضافة عنواني',
    ctaConfirm: 'تأكيد طلبي',
    ctaSaving: 'جارٍ التسجيل…',
    reassurance: 'لا شيء للدفع الآن',
    inlineCtaTitle: 'تأكيد طلبي',
    inlineCtaSub: (amount) => `${amount} عند الاستلام · لا شيء للدفع الآن`,
  },
  thankYou: {
    title: 'تم استلام طلبك، سنتصل بك.',
    subtitle:
      'سنتصل بك خلال 24 ساعة لتأكيد التوصيل. الدفع يتم عند الاستلام.',
    orderRefLabel: 'رقم الطلب',
    emailConfirmationTitle: 'تلقي تأكيد الطلب عبر البريد الإلكتروني (اختياري)',
    emailConfirmationSubtitle:
      'أدخلي بريدك الإلكتروني لتلقي تأكيد كتابي لطلبك ورقم تتبع الشحنة.',
    emailLabel: 'بريدك الإلكتروني',
    emailPlaceholder: 'vous@exemple.ma',
    consentLabel:
      'أوافق على تلقي تأكيد الطلب والإشعارات المتعلقة به.',
    ctaSubmit: 'إرسال التأكيد',
    success: (email) => `تم إرسال التأكيد إلى ${email}.`,
    newOrderHint: 'هل لديك طلب آخر؟',
    ctaNewOrder: 'بدء طلب جديد',
  },
  errors: {
    invalidInput: 'حقل غير مقبول. تحقق من معلوماتك.',
    stockInsufficient:
      'المخزون غير كافٍ لهذا الطلب. حاول مرة أخرى أو قلل الكمية.',
    priceMismatch:
      'تغيرت الأسعار. حدّث الصفحة لمراجعة الملخص.',
    rateLimited: 'محاولات كثيرة. أعد المحاولة بعد لحظة.',
    networkOffline:
      'لا يوجد اتصال بالإنترنت. تحقق من شبكتك ثم أعد المحاولة.',
    addressGeneric: 'تعذر تسجيل العنوان. أعد المحاولة.',
    orderGeneric: 'تعذر إتمام الطلب.',
    emailGeneric: 'تعذر تسجيل البريد الإلكتروني. أعد المحاولة.',
  },
  stepIndicator: {
    navAriaLabel: 'مراحل إتمام الطلب',
    labelCartReview: 'السلة',
    labelLead: 'بياناتك',
    labelAddress: 'التوصيل',
    labelPayment: 'الدفع',
    labelThankYou: 'التأكيد',
  },
  shell: {
    timeEstimateTotal: '≈ 90 s لتأكيد طلبك',
    timeEstimateLead: '60 s',
    timeEstimateThankYou: '5 s',
    stepUnavailable: (name) => `المرحلة « ${name} » غير متاحة بعد.`,
    hydrating: 'لحظة من فضلك…',
  },
  leadStep: {
    heading: 'بياناتك',
    subtitle: 'معلومتان فقط — سنتصل بك لتأكيد الطلب.',
    firstNameLabel: 'اسمك',
    firstNamePlaceholder: 'ياسمين',
    phoneLabel: 'رقم الهاتف',
    phonePlaceholder: '06 12 34 56 78',
    // La séquence latine du numéro est encadrée par des isolats bidi
    // (U+2066 LRI … U+2069 PDI) pour garder l'ordre +212 6 XX… intact dans
    // un contexte RTL, sinon les groupes de chiffres sont ré-ordonnés.
    phoneHint: 'رقم مغربي: ⁦06…⁩ أو ⁦07…⁩ أو ⁦05…⁩ أو ⁦+212…⁩',
    phoneErrorRequired: 'رقم هاتفكِ، من أجل التوصيل.',
    phoneErrorIncomplete: 'الرقم غير مكتمل: 10 أرقام، مثلًا ⁦06 12 34 56 78⁩.',
    phoneErrorInvalid: 'هذا لا يبدو رقمًا مغربيًا (⁦06⁩ أو ⁦07⁩ أو ⁦05⁩).',
    phoneErrorForeign: (cc) =>
      `هذا رقم أجنبي${cc ? ` (⁦+${cc}⁩)` : ''}. عامل التوصيل واتصال التأكيد يحتاجان رقمًا مغربيًا: ⁦06…⁩ أو ⁦07…⁩ أو ⁦+212…⁩`,
    // Kolenda §5 W1 (P2) — le CTA porte la réassurance « paiement à la
    // livraison » (désamorce la peur du paiement upfront), comme l'override FR.
    ctaDefault: 'متابعة · الدفع عند الاستلام',
    consentLabel: 'أرغب في أن يتم الاتصال بي لتأكيد طلبي.',
    consentFootnotePrefix: 'بدون إعادة بيع، بدون رسائل مزعجة —',
    consentFootnoteLink: 'الإشعارات القانونية',
    honeypotLabel: 'الموقع الإلكتروني (لا تملأ هذا الحقل)',
    errorRateLimited: 'محاولات كثيرة. أعد المحاولة بعد لحظات.',
    errorNetwork: 'لا يوجد اتصال بالإنترنت. تحقق من شبكتك ثم أعد المحاولة.',
    errorGeneric: 'تعذر بدء الطلب. أعد المحاولة.',
    errorInvalidField: 'حقل غير مقبول. تحقق من معلوماتك.',
  },
  resumeBanner: {
    template: 'أهلاً بعودتك يا {firstName} — سنكمل من حيث توقفت.',
    dismissAriaLabel: 'إغلاق رسالة الترحيب',
  },
  noCommitment: {
    label: 'لا دفع الآن',
    sub: 'تدفعين عند الاستلام، نقداً',
    ariaLabel: 'ضمان دون التزام',
  },
  cartRecap: {
    ariaLabel: 'ملخص طلبك',
    packLabel: (quantity) => `${quantity} × مجموعة FemiGlow`,
    shippingIncluded: 'التوصيل مشمول',
    shippingPending: '+ التوصيل حسب المدينة',
    shippingRange: (min, max) => `التوصيل من ${min} إلى ${max} حسب المدينة`,
    shippingAmount: (amount) => `منها التوصيل ${amount}`,
    currency: 'درهم',
    creditPromo: (code, amount) => `الرمز ${code} −${amount}`,
    creditLoyalty: (amount) => `رصيد الوفاء −${amount}`,
    welcome: 'طُبّقت هدية الترحيب على طلبكِ',
    welcomeShort: 'هدية الترحيب',
    economy: (amount) => `توفير ${amount}`,
    forwardCredit: (amount) => `ورصيد بقيمة ${amount} ينتظرك بعد هذا الطلب.`,
  },
  packThumb: {
    alt: 'مجموعة FemiGlow',
  },
  cartReview: {
    heading: 'سلتك',
    subtitle:
      'مرحلة المراجعة متاحة في الوضع B (`/commander`). التنفيذ الكامل في المرحلة 9.',
    ctaContinue: 'بياناتك',
  },
  deliveryEstimate: {
    label: 'التوصيل',
    range: (min, max) => `من ${min} إلى ${max} حسب مدينتك`,
    rangeUnknown: 'حسب مدينتك',
    free: 'توصيل مجاني لكل مدن المغرب',
    chooseCity: 'مدينتي',
    toCity: (city) => `التوصيل إلى ${city}`,
    change: 'تغيير',
    totalLabel: 'المجموع عند الاستلام',
    includedShipping: (_city, amount) => `منها التوصيل ${amount}`,
    plusShipping: (range) => `+ التوصيل ${range}`,
    sheetTitle: 'التوصيل إلى بيتك',
    sheetSubtitle: 'اختاري مدينتك لتري المجموع بالضبط.',
    searchLabel: 'مدينتك',
    searchPlaceholder: 'الدار البيضاء، الرباط، أكادير…',
    popularLabel: 'المدن الأكثر طلبًا',
    searching: 'جارٍ البحث…',
    recapKit: 'مجموعة FemiGlow',
    recapShipping: (city, eta) => (eta ? `التوصيل إلى ${city} · ${eta}` : `التوصيل إلى ${city}`),
    validate: 'تأكيد مدينتي',
    close: 'إغلاق',
    explanation: 'ثمن الموزّع حسب مدينتك. لا شيء للدفع عبر الإنترنت.',
  },
  shipping: {
    freeBadgeSrNote: (price) => `سعر التوصيل عادةً ${price} درهم، وهو مجاني حالياً`,
    freeBadgeLabel: 'مجانية',
  },
  stock: {
    inStock: 'متوفر — يُشحن خلال 24-48 ساعة',
    lowStock: (count) => `لم يتبقَّ سوى ${count}`,
    lowStockSuffix: ' — ننصحك بالطلب قبل نفاد الكمية.',
    outOfStockTitle: 'نفاد مؤقت',
    outOfStockBody:
      'الطقس قيد التزويد. اتركي لنا بريدك الإلكتروني وسنخبرك فور عودته.',
    notifyFormAriaLabel: 'أبلغيني عند توفره من جديد',
    notifyEmailLabel: 'بريدك الإلكتروني',
    notifyEmailPlaceholder: 'vous@exemple.ma',
    notifyConsentLabel:
      'أوافق على إشعاري عند توفر المنتج من جديد. لا استخدام آخر لهذا البريد.',
    notifySubmit: 'أبلغيني',
    notifySuccess: 'تم تسجيلك. سنراسلك فور عودة الطقس.',
    notifyErrorDefault: 'تعذر التسجيل. أعد المحاولة لاحقاً.',
    notifyErrorUnexpected: 'خطأ غير متوقع.',
    unavailable: 'المخزون غير متاح.',
  },
  upsell: {
    announceAdded: 'أُضيف الكيت الثاني.',
    announceRemoved: 'أُزيل الكيت الثاني.',
    announcePriceChanged: 'تم تحديث سعر الكيت الثاني.',
    // Le duel « كيتان » porte le nombre : `kits` n'est pas repris (textes.csv).
    thankYouContent: (_kits, total) => `كيتان · ${total} + التوصيل`,
    thankYouUnavailable: 'كيت واحد. الكيت الثاني لم يعد متوفرًا.',
    recapDuoLine: (price) => `منها الكيت الثاني ${price}`,
  },
};
