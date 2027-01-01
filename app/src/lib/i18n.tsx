"use client";
/** الملكة i18n — العربية أساس (RTL)، والإنجليزية LTR كاملة.
 *  القاموس بيغطي كل عبارات الواجهة والبيانات المعروفة؛ المزود بيقلب
 *  lang/dir، الأرقام والوحدات من format.ts، وبيعرض loader وقت التبديل. */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Crown, Languages } from "lucide-react";
import { setFormatLocale, type Locale } from "./format";
import { dict0 } from "./i18n-dict-0";
import { dict1 } from "./i18n-dict-1";
import { dict2 } from "./i18n-dict-2";
import { dict3 } from "./i18n-dict-3";

export type { Locale };

const CORE: Record<string, string> = {
  "نظام التشغيل": "Operations", "الورديات والإقفال": "Shifts & closing",
  "الرسائل": "Messages", "الناس والولاء": "People & loyalty", "الإعدادات": "Settings",
  "تسجيل خروج": "Sign out", "نسخة": "Version", "على المحك": "at stake",
  "قرارات عاجلة": "Urgent decisions", "إيرادات اليوم": "Today's revenue",
  "إيرادات أمس": "Yesterday's revenue", "إجمالي الإيرادات": "Total revenue",
  "حالة الشغل": "Work status", "متأخرة": "late", "استلام النهاردة": "pickups today",
  "مفيش استلام النهاردة": "No pickups today", "لسه مفيش فواتير": "No invoices yet",
  "كانت": "was", "مرتجعات": "returns", "ساعة بساعة": "hour by hour",
  "أعلى ساعة": "Peak hour", "لسه مفيش بيع متسجل النهاردة": "No sales recorded today yet",
  "ظهرًا": "PM", "كل الرسائل": "All messages",
  "محتاج قرارك": "Needs your decision", "كل القرارات": "All decisions",
  "انحراف التوقّع": "Forecast bias", "أصناف في الخطة": "Items in plan",
  "باقي الخطة": "Rest of the plan", "أصناف": "items",
  "التورت دلوقتي": "Cakes now", "هينتهي قبل ما يتباع": "Expires before it sells",
  "البيع لسه ما بدأش، وعندك": "Sales haven't started yet, and you have",
  "قرارات النهاردة": "decisions today", "قرارات": "decisions",
  "بيعنا أمس": "Yesterday we sold", "الفواتير": "Invoices",
  "مبيعات أمس": "Yesterday's sales", "ليه؟": "Why?",
  "باقي الأصناف": "Rest of the items", "باقي الخامات": "Rest of the ingredients",
  "والمخزون": "stock",
  "القائمة مسقوفة عند أعلى احتياج.": "List capped at highest need.",
  "طلّعه للتوصيل": "Send it out", "موظف جديد": "New employee", "سلفة جديدة": "New advance",
  "اعمل الموظف": "Create employee", "سجّل السلفة": "Record advance", "عميل جديد": "New customer",
  "اعمل العميل": "Create customer", "خامة جديدة": "New ingredient", "اعمل الخامة": "Create ingredient",
  "اسم الموظف": "Employee name", "الاسم بالكامل": "Full name", "كاشير، شيف، سائق…": "Cashier, chef, driver…",
  "المرتب الشهري (ج)": "Monthly salary (EGP)", "يوم الراحة": "Rest day", "الموبايل (اختياري)": "Mobile (optional)",
  "مبلغ السلفة (ج)": "Advance amount (EGP)", "ملحوظة (اختياري)": "Note (optional)", "سبب السلفة…": "Advance reason…",
  "العنوان (اختياري)": "Address (optional)", "فرع التعامل (اختياري)": "Home branch (optional)",
  "سبب الإلغاء (اختياري)": "Cancellation reason (optional)", "الزبون لغى…": "Customer cancelled…",
  "بيلغي…": "Cancelling…", "إعادة تجهيز الطابور": "Retry the queue", "اسم الخامة": "Ingredient name",
  "مثال: سمن بلدي": "e.g. ghee", "وحدة الخامة": "Ingredient unit", "باللتر": "By litre",
  "تكلفة الوحدة (ج)": "Unit cost (EGP)", "اسم الزبون": "Customer name",
  "لـ": "to", "لسه مفيش بيع النهاردة، وامبارح بيعنا": "No sales yet today; yesterday we sold",
  "كلمني عن النهاردة": "Give me today's briefing",
  "إيه اللي مستني قراري؟": "What needs my decision?",
  "عندك": "You have", "قرار مستني": "decisions waiting",
  "مفيش حاجة مستنية قرارك. الدنيا نضيفة.": "Nothing is waiting for your decision. All clear.",
  "مفيش قرارات مستنية.": "No decisions waiting.",
  "مستني قرارك": "Waiting for your decision", "أولهم:": "first:",
  "أعلى": "higher", "أقل": "lower", "من امبارح بـ": "than yesterday by",
  "مصروفات الفترة": "Period expenses", "آخرها:": "Latest:",
  "أضعف فرع في الفترة": "Weakest branch this period",
  "علينا للموردين": "We owe suppliers", "أكبرهم:": "Largest:",
  "مفيش مستحقات موردين مفتوحة. حساباتهم خالصة.": "No open supplier balances. Their accounts are settled.",
  "بيعنا امبارح": "Yesterday we sold", "والنهاردة لحد دلوقتي": "and today so far",
  "باع النهاردة": "sold today", "وفي الفترة": "and this period",
  "الرقم السري لاعتماد التحويل": "PIN to approve the transfer",
  "أكّد الاعتماد": "Confirm approval",
  "مستني اعتمادك": "waiting for your approval",
  "وصل بفرق": "arrived with a difference",
  "اسألني عن: كلمني عن النهاردة، إيه اللي مستني قراري، بيعنا كام، خطة بكرة، الهالك، أحسن أو أضعف فرع، المصروفات، الموردين، التورت، أو الدرج.":
    "Ask me about: today's briefing, what needs your decision, sales, tomorrow's plan, waste, best or weakest branch, expenses, suppliers, cakes, or the drawer.",
  "مش فاهم الأمر. جرّب: كلمني عن النهاردة، أو إيه اللي مستني قراري، أو بيعنا كام والهامش كام، أو اعتمد التحويل اللي مستني.":
    "I did not understand. Try: today's briefing, what needs my decision, sales and margin, or approve the pending transfer.",
  "لسه مفيش مستخدمين — أول مالك بيتعمل مرة واحدة من الخادم بأمر الإعداد، وبعدها الدخول من هنا.":
    "No users yet — the first owner is created once from the server with the setup command, then sign in here.",
  "فواتير أوفلاين مستنية مراجعة": "Offline invoices awaiting review",
  "حاول تاني": "Retry", "استبعدها": "Discard", "محاولات": "attempts",
  "في": "There are", "فاتورة راحت مراجعة المدير": "invoices sent to manager review",
  "الملكة — اختار تدخل إزاي": "Almaleka — choose how to enter",
  "تقدم مبيعات الفترة من الهدف": "Period sales progress toward target",
  "من الهدف": "of target",
  "رسم مبيعات آخر ٢٥ يوم — الأعلى": "Sales chart, last 25 days — peak",
  "أدراج اليوم": "Today's drawers",
  "الأدراج دلوقتي": "Drawers now",
  " في ": " in ", " لـ": " to ", " من ": " from ",
  "التاريخ": "Date",
  "طلبات تورت مفتوحة": "Open cake orders",
  "جديد": "new",
  "بيتحضّر": "in prep",
  "جاهز": "ready",
  "متأخر": "late",
  "مساء الخير": "Good evening",
  "هامش الفترة": "Period margin",
  "جولة": "Tour",
  "الأول:": "leads:",
  "ما سمعتكش كويس — جرّب تاني أو اكتب سؤالك": "I didn't hear you well — try again or type your question",
  "صلاحيته بتخلص الليلة": "expires tonight",
  "طلب تورتة متأخر عن ميعاده": "cake orders past their pickup time",
  "رسالة عاجلة مستنية": "urgent message waiting",
  "ولسه": "Plus",
  "رسالة في المراسلات": "more messages in Messages",
  "آخر ٢٥ يوم إنتاج": "Last 25 days of production",
  "حلواني الملكة": "Almaleka Sweets",
  "الملكة": "Almaleka",
  "الملكة — نظام الحلويات": "Almaleka — Sweets System",
  "ج": "EGP",
  "كجم": "kg", "علبة": "box", "قطعة": "piece", "لتر": "L", "عدد": "pcs",
  "يناير": "January", "فبراير": "February", "مارس": "March", "أبريل": "April",
  "مايو": "May", "يونيو": "June", "يوليو": "July", "أغسطس": "August",
  "سبتمبر": "September", "أكتوبر": "October", "نوفمبر": "November", "ديسمبر": "December",
  "السبت": "Saturday", "الأحد": "Sunday", "الاثنين": "Monday", "الثلاثاء": "Tuesday",
  "الأربعاء": "Wednesday", "الخميس": "Thursday", "الجمعة": "Friday",
  "صباحًا": "AM", "مساءً": "PM",
  "كريم ع": "Karim A.", "محمود س": "Mahmoud S.", "أحمد ر": "Ahmed R.",
  "تح": "TR", "بات": "stale", "افتتاحي": "opening", "مم": "mm", "لل": "per",
  "مصروف تشغيل": "Operating expense", "بيانات العرض": "demo data",
  "الفستق": "pistachio", "الفسدق": "pistachio", "راجعوا": "Review", "كنافة": "kunafa", "قبل الزحمة": "before the rush", "باقي": "Remaining",
  "محتاجين علب هدايا زيادة لموسم المولد": "We need extra gift boxes for Mawlid season",
  "الشغل كله جوه السيستم من النهاردة": "All work stays inside the system from today",
  "الطلب بيزيد": "Demand is rising",
  "عاوزين اعتماد شراء قبل آخر الأسبوع": "we need purchase approval before the weekend",
  "مفيش جروبات واتساب للشغل": "No WhatsApp groups for work",
  "أي طلب أو تنبيه يتبعت من هنا عشان يبقى ليه مسؤول وسجل": "Every request or alert goes through here so it has an owner and a record",
  "راجعوا كنافة فستق قبل الزحمة": "Review the pistachio kunafa before the rush",
  "المخزون بيقل": "Stock is running low",
  "أكدوا الاستلام من التحويل وبلغوني هنا": "confirm receipt from the transfer and tell me here",
  "أكّد برقمك السري عشان العملية تتسجل باسمك": "Confirm with your PIN so the action is recorded in your name",
  "أكّد ونفّذ": "Confirm and do it", "إلغاء": "Cancel", "الرقم غلط": "Wrong PIN",
  "اعتماد التحويل وتحريك البضاعة": "Approve transfer and move goods",
  "تقديم طلب التورتة خطوة": "Advance the cake order one step",
  "تسجيل": "Record",
  "أيام بيع": "Selling days", "خطأ التوقّع": "Forecast error",
  "أيام بيع عندنا": "Selling days so far", "التوقّع بيشتغل بعد": "Forecast starts after",
  "مفيش تشغيلة مقترحة": "No batch suggested", "الإنتاج": "Production",
  "مقصوص بسقف الصلاحية": "capped by shelf life", "السبب": "Reason",
  "ورديتك": "Your shift", "مش مفتوحة": "not open", "مفتوحة": "open",
  "طلب تورتة مفتوح": "Open cake orders", "هالك الفرع": "Branch waste",
  "إنتاج متوقع": "Expected output", "إيراد متوقع": "Expected revenue",
  "صلاحية": "Shelf life", "عمالة": "Labour", "تغليف": "Packaging",
  "مصروفات": "Overhead", "متوقع": "Expected", "فعلي": "Actual",
  "هالك": "Waste", "تكلفة": "Cost", "المخزون": "Stock",
  "مبيعات اليوم": "Today's sales", "فاتورة": "invoices",
  "مفيش تشغيلة": "No batch", "مقترحة": "suggested",
  "خطة بكرة": "Tomorrow's plan", "خطأ التوقّع الفعلي": "actual forecast error",
  "بنقلّل التوقّع": "we under-forecast by", "بنزوّد التوقّع": "we over-forecast by",
  "المدى المتوقع": "Expected range", "المدى": "range", "خطر النفاد": "stockout risk",
  "الإنتاج مقصوص بسقف الصلاحية": "production capped by shelf life",
  "مدى الثقة": "confidence range", "ننتج إيه بكرة؟": "What should we produce tomorrow?",
  "خطة بكرة؟": "Tomorrow's plan?", "تشغيلة مقترحة": "suggested batches",
  "متوقع بكرة": "Expected tomorrow", "مخزون": "stock", "يكفي": "covers",
  "يوم": "days", "الطلب طالع": "demand rising", "الطلب نازل": "demand falling",
  "طالع": "rising", "نازل": "falling", "ناقص": "short",
  "هالك متعلَّم من": "Learned waste from", "تشغيلة": "batch",
  "الوصفة كانت": "recipe assumed", "الهالك لسه بيتعلّم": "Waste still learning",
  "بنحسب بمتوقع الوصفة": "using recipe estimate",
  "حوّل بدل ما تنتج": "Transfer instead of producing", "افتح التحويلات": "Open transfers",
  "مخزون هيبات قبل ما يتباع": "Stock that will stale before it sells",
  "راجع المخزون": "Review stock", "خامات قربت تخلص": "Ingredients running low",
  "اشتري خامات": "Buy ingredients", "اطلب": "order",
  "مبيعات بكرة المتوقعة": "Expected sales tomorrow",
  "مبيعات فرعك المتوقعة بكرة": "Your branch's expected sales tomorrow",
  "من بيع آخر": "From the last", "يوم كامل": "complete days", "يوم بيع": "selling days",
  "ومخزون دلوقتي": "and current stock", "خطأ توقّع آخر": "forecast error, last",
  "أيام": "days", "لسه بنجمّع بيانات — التوقّع بيشتغل بعد": "Still gathering data — forecasting starts after",
  "أيام بيع كاملة (عندنا": "complete selling days (we have",
  "مفيش خطة متلفقة — أول ما تكمل أيام بيع كافية هتظهر هنا التشغيلات المقترحة والاحتياج لكل فرع.":
    "No made-up plan — once enough selling days accumulate, suggested batches and branch needs appear here.",
  "المقترح لبكرة": "Suggested for tomorrow",
  "الأكثر مبيعًا آخر ١٤ يوم": "Best sellers, last 14 days",
  "إلغاء الطلب": "Cancel order", "هيترد للزبون (ج)": "Refund to customer (EGP)",
  "سبب الإلغاء (إلزامي)": "Cancellation reason (required)",
  "أكّد الإلغاء والرد": "Confirm cancel & refund", "اترد": "refunded",
  "اللي هيترد بيطلع من الدرج وبيتسجل قيد وتدقيق. الباقي المحتجَز بيبقى إيراد.":
    "The refund leaves the drawer with a journal and audit entry. Any retained part becomes revenue.",
  "الزبون غيّر رأيه…": "Customer changed their mind…",
  "الكتالوج والموردون": "Catalog & suppliers",
  "إنشاء ودفع من هنا — كل عملية بتتسجل في التدقيق والمحاسبة":
    "Create and pay here — every action is audited and journalled",
  "صنف جديد": "New item", "وصفة جديدة": "New recipe", "فرع جديد": "New branch",
  "مورد جديد": "New supplier", "دفع مورد": "Pay supplier",
  "اسم الصنف": "Item name", "القسم": "Category", "بيتباع إزاي": "Sold by",
  "بالكيلو": "By kg", "بالقطعة": "By piece", "بالعلبة": "By box",
  "السعر (ج)": "Price (EGP)", "صلاحية (أيام)": "Shelf life (days)",
  "حد أدنى للمخزون": "Minimum stock", "اعمل الصنف": "Create item",
  "مثال: أم علي": "e.g. Om Ali", "الصنف": "Item", "التشغيلة": "Batch",
  "ناتج التشغيلة": "Batch yield", "عمالة (ج)": "Labour (EGP)",
  "تغليف (ج)": "Packaging (EGP)", "مصروفات (ج)": "Overhead (EGP)",
  "هالك متوقع (٪)": "Expected waste (%)", "المكونات لكل تشغيلة": "Ingredients per batch",
  "الكمية بوحدة الخامة (كجم/لتر/عدد)": "Quantity in the ingredient's unit (kg/L/pcs)",
  "شيل": "Remove", "مكون": "ingredient", "اعمل الوصفة": "Create recipe",
  "كل الأصناف عندها وصفات — اعمل صنف جديد الأول وبعدين وصفته.":
    "Every item already has a recipe — create a new item first, then its recipe.",
  "اسم الفرع": "Branch name", "هدف اليوم (ج)": "Daily target (EGP)",
  "اعمل الفرع": "Create branch", "اسم المورد": "Supplier name",
  "اعمل المورد": "Create supplier", "مشتريات": "Purchases", "اتدفع": "paid",
  "مستحق": "Due", "المبلغ (ج)": "Amount (EGP)", "طريقة الدفع": "Payment method",
  "نقدي": "Cash", "بنك / محفظة": "Bank / wallet", "ملحوظة": "Note",
  "دفعة من حساب…": "Payment on account…", "سجّل الدفع": "Record payment",
  "مفيش موردين لسه — اعمل مورد من تبويب «مورد جديد».":
    "No suppliers yet — create one from the New supplier tab.",
  "المستحق لـ": "Currently due to", "دلوقتي": "now",
  "الدفع أكبر من المستحق بيترفض.": "Paying more than due is rejected.",
  "بيعمل…": "Creating…", "بيدفع…": "Paying…",
  "شوف الخطة": "See the plan", "أيام بس": "days only",
  "اطلب قبل ما يقف الإنتاج": "Order before production stops",
  "من بيع ٢٨ يوم والمخزون": "From 28 days of sales and current stock",
  "خطأ التوقّع آخر أسبوع": "Forecast error last week",
  "صلاحيته": "shelf life",
  "تحت في «مستني قرارك»": "more below in Waiting for your decision",
  "في البسيط": "in Simple",
  "خطأ آخر أسبوع": "last week's error",
  "المخزون يكفي بكرة": "Stock covers tomorrow",
  "وردية لسه ما اتقفلتش": "shifts still not closed",
  "المتوقع في الأدراج": "Expected in the drawers",
  "بنفس حساب القفل": "by the same closing calculation",
  "كل الورديات مقفولة": "All shifts are closed",
  "مفيش درج مفتوح": "No drawer is open",
  "تحويل مستني اعتمادك": "transfers waiting for your approval",
  "وصل بفرق ومستني تقفله": "arrived with a difference, waiting for you to close it",
  "مفيش تحويلات مستنية ولا في الطريق": "No transfers waiting or in transit",
  "في الطريق": "in transit",
  "مفيش تورت متأخرة عن ميعادها": "No cakes are past their pickup time",
  "متأخر عن ميعاده": "past its pickup time",
  "كل فرع": "By branch",
  "والحد المسموح": "and the allowed limit is",
  "اعزلها وما تتباعش — سجّلها هالك": "Isolate it, do not sell — record it as waste",
  "المنتهي يتعزل، واللي قرب يتباع أو يتحوّل": "Expired stock is isolated; near-expiry sells or transfers",
  "لسه مفيش بيع النهاردة — امبارح كان": "No sales yet today — yesterday was",
  "المتوقع بنفس حساب القفل": "Expected, same as closing",
  "إعلان للكل": "Announcement to everyone",
  "اتبعتت الرسالة جوه السيستم": "Message sent inside the system",
  "مين ما قفلش ورديته؟": "Who has not closed their shift?",
  "التحويلات المستنية إيه؟": "What transfers are waiting?",
  "الهالك كام في كل فرع؟": "How much waste in each branch?",
  // إجابات صوت المصنع — عبارات كاملة، مش ترجمة كلمة كلمة
  "مفيش تشغيلات إنتاج مقترحة بكرة، بس في تحويلات بدل إنتاج": "No production batches suggested for tomorrow, but there are transfers instead of production",
  "مفيش تشغيلات مقترحة": "No batches suggested",
  "وبكرة ناقص": "Tomorrow is short",
  "مفيش وصفة إنتاج ليها — تجهيز من المخزون": "no production recipe — prepare from stock",
  "تحت الحد دلوقتي": "Below the minimum right now",
  "والحد": "minimum",
  "صلاحيتها بتخلص النهاردة": "Expires today",
  "وأقرب خامة تنتهي": "Nearest ingredient to expire is",
  "بعد": "in",
  "خامات قربت تخلص من المخزن": "Ingredients running low in stock",
  "وأقرب تشغيلة منه تنتهي بعد": "and its nearest batch expires in",
  "وفيه تشغيلة منه انتهت — اعزلها": "and one of its batches has expired — isolate it",
  "اطلب من بدري": "Order early",
  "طابور التحضير": "Prep queue",
  "تسليمها": "due",
  "بعدها": "after that",
  "النهاردة في المصنع": "Today in the factory",
  "تشغيلة اتسجلت": "batches recorded",
  "وهالك الفترة": "period waste",
  "تورت للتحضير": "Cakes to prepare",
  "أقربها": "nearest is",
  "الساعة": "at",
  "صنف تحت الحد في الفروع": "items below the minimum in the branches",
  "تحويلات مستنية اعتماد المدير": "Transfers waiting for manager approval",
  "وفي الطريق": "and in transit",
  "تحويل في الطريق": "transfers in transit",
  "أول حاجة محتاجة تصرفك": "First thing needing your action",
  "حاجة مستنية تصرفك": "things waiting for your action",
  "تورتة تسليمها النهاردة لسه للتحضير": "cakes due today still to prepare",
  "أولهم": "first",
  "ومستني المدير يقفله": "waiting for the manager to close it",
  "تحوّل لأنهي فرع؟ اختار:": "Transfer to which branch? Pick:",
  "من المصنع": "from the factory",
  "هيستنى اعتماد المدير قبل ما يتحرك": "will wait for manager approval before it moves",
  "مفيش حاجة مستنية تصرفك في المصنع. الدنيا ماشية.": "Nothing is waiting for your action in the factory. All running.",
  "مفيش حاجة مستعجلة": "Nothing urgent",
  "مفيش صنف تحت الحد في الفروع": "No item below the minimum in the branches",
  "الفروع مش ناقصها حاجة دلوقتي — كله فوق الحد ويكفي توقّع بكرة.": "The branches need nothing right now — everything is above the minimum and covers tomorrow's forecast.",
  "فرعك مش ناقصه حاجة دلوقتي — كله فوق الحد ويكفي بكرة.": "Your branch needs nothing right now — everything is above the minimum and covers tomorrow.",
  "المخزون فوق الحد الأدنى في كل فرع.": "Stock is above the minimum in every branch.",
  "أصناف الفروع فوق الحد، بس": "Branch items are above the minimum, but",
  "في المصنع يكفي": "in the factory covers",
  "يوم بس": "days only",
  "حد الهالك": "Waste limit",
  "مفيش صنف تحت الحد في الفرع ده دلوقتي": "No item below the minimum in this branch right now",
  "أصناف تحت الحد في الفروع": "Items below the minimum in branches",
  "حوّل لفرع": "Transfer to a branch",
  "راجع الخامات": "Check ingredients",
  "خامة قربت تخلص من المخزن — اطلب من بدري": "Ingredient running low in stock — order early",
  "صافي آخر ٢٥ يوم": "Net for the last 25 days",
  "ناقص تكلفة بضاعة": "minus cost of goods",
  "ومصروفات": "and expenses",
  "هامش آخر ٢٥ يوم": "Margin, last 25 days",
  "مبيعات آخر ٢٥ يوم": "Sales, last 25 days",
  "مصروفات آخر ٢٥ يوم": "Expenses, last 25 days",
  "أحسن فرع آخر ٢٥ يوم": "Best branch, last 25 days",
  "أضعف فرع آخر ٢٥ يوم": "Weakest branch, last 25 days",
  "أحسن فرع النهاردة": "Best branch today",
  "أضعف فرع النهاردة": "Weakest branch today",
  "خطأ التوقّع WAPE": "Forecast error (WAPE)",
  "منتهي واعزله": "Expired — isolate it",
  "صلاحيته انتهت": "has expired",
  "اعزله": "isolate it",
  "مفيش حاجة منتهية ولا صلاحيتها بتخلص النهاردة": "Nothing is expired or expiring today",
  "أحدثهم": "Latest",
  "وأقدمهم": "and oldest",
  "القائمة مسقوفة": "list is capped",
  "رصيد دائن": "credit balance",
  "ليينا عند": "in our favour with",
  "حساب": "Account",
  "خالص، مفيش مستحق": "is settled, nothing due",
  "تحت الحد الأدنى": "Below the minimum",
  "صنف في الخطة": "more items in the plan",
  "مفيش تشغيلات مقترحة لبكرة — المخزون الحالي يكفي التوقّع": "No batches suggested for tomorrow — current stock covers the forecast",
  "البيانات كافية بس مفيش صنف ليه توقّع أو احتياج دلوقتي": "Data is enough, but no item has a forecast or a need right now",
  "نقطة الطلب": "reorder point",
  "متوقع ينتهي": "expected to expire",
  "تمام، ما نفذتش حاجة": "OK, I did not do anything",
  "ده شغل داخلي والزبون واقف. اقفل وضع زبون واقف الأول": "That is internal work while a customer is present. Turn customer mode off first",
  "اكتب أو قول الناتج الفعلي اللي طلع فعلًا": "Enter or say the actual output",
  "هالك أنهي فرع؟ اختار": "Waste at which branch? Pick",
  "قصدك أنهي فرع؟": "Which branch do you mean?",
  "تورتة": "cake", "بسبوسة": "basbousa", "هريسة": "harissa", "جلاش": "gullash",
  "مشكل": "mixed", "لحمة": "meat", "قشطة": "cream", "مكسرات": "nuts",
  "نابلسية": "Nablus-style", "اسكندراني": "Alexandrian", "عيد ميلاد": "birthday",
  "ممنوع": "not allowed", "باتش": "batch", "بيت": "home",
  "مبلغ السداد (ج)": "Settlement amount (EGP)",
  "طريقة السداد": "Settlement method",
  "سدّد المستحق": "Settle the due",
  "كل حاجة ليها بديل يدوي، والشغل ما بيقفش": "Everything has a manual fallback; work never stops",
  "على جهاز المحل": "on the shop device",
  "من غير درج فرع": "No branch drawer",
  "نقدي من الدرج": "Cash from drawer",
  "من تشغيلات الإنتاج": "from production runs",
  "المستحق دلوقتي": "Due now",
  "التوصيل الفعلي": "Actual connection",
  "المنتهي يتعزل": "expired stock gets isolated",
  "شافها": "Seen",
  "المورد": "Supplier",
  "ومستنية تقفل": "waiting to close",
  "رأس مال وأرصدة افتتاحية": "capital & opening balances",
  "مرتبات وأجور": "salaries & wages",
  "تكلفة نقاط ولاء": "loyalty points cost",
  "الإرسال للمصلحة": "Sending to the authority",
  "بعد اكتمال البيانات": "after data is complete",
  "قبل الإرسال": "Before sending",
  "اختبار فعلي على جهاز المحل": "live test on the shop device",
  "تكاليف إنتاج مستحقة": "Production costs due",
  "مسؤول مصنع": "Factory lead",
  "شيف حلواني": "Pastry chef",
  "مساعد تجهيز": "Prep assistant",
  "عاملة نظافة": "Cleaner",
  "اعتماد": "Approval",
  "بيع بحدوده": "Selling within limits",
  "تعديل وإيقاف": "Edit & deactivate",
  "صلاحيتها بتخلص الليلة": "expires tonight",
  "بيعرض الأحدث بس": "Showing latest only",
  "والقائمة مسقوفة عند أعلى احتياج": ", list capped at highest need",
  "ولسه أصناف بخطر انتهاء غيرها": "Plus more items at expiry risk",
  "ولسه خامات قربت تخلص غيرها": "Plus more ingredients running low",
  "أصناف بخطر انتهاء غيرها": "more items at expiry risk",
  "خامات قربت تخلص غيرها": "more ingredients running low",
  "طاسة قلي": "frying pan batch",
  "تجهيز": "prep",
  "تورتات": "cakes",
  "فرن سخن زيادة": "oven too hot",
  "تقطيع مش مظبوط": "bad cutting",
  "اترد للزبون": "Refunded to customer",
  "مرتجع وإلغاء شراء": "Purchase returns & cancellation",
  "البضاعة ترجع للمورد والمستحق يقل": "Goods go back to the supplier and the due drops",
  "أمر الشراء": "Purchase order",
  "المرتجع قبل كده": "Returned before",
  "مستلم": "Received",
  "مرتجع كامل": "Fully returned",
  "اترجع": "returned",
  "كمية مرتجع": "Return qty",
  "جودة، زيادة، غلطة طلب…": "Quality, excess, order mistake…",
  "سجّل المرتجع": "Record return",
  "إلغاء الشراء كله": "Cancel whole purchase",
  "سبب المرتجع": "Return reason",
  "إيداع ومسحوبات الدرج": "Drawer deposits & drawings",
  "نقدية تطلع من الدرج المفتوح بقيد وتدقيق": "Cash leaves the open drawer with a journal entry and audit",
  "الشرط": "Condition",
  "سجّل حركة الدرج": "Record drawer movement",
  "إيداع بنك، مسحوبات…": "Bank deposit, drawings…",
  "إيداع في البنك": "Bank deposit",
  "مسحوبات مالك": "Owner drawings",
  "اتشافت ومستنية تقفل": "Seen, waiting to close",
  "آخر": "Last",
  "رصيد": "Balance",
  "يوم الحضور": "Attendance day",
  "تأخير (دقيقة)": "Late (minutes)",
  "إضافي (دقيقة)": "Overtime (minutes)",
  "تأخير الفترة": "Late this period",
  "إضافي الفترة": "Overtime this period",
  "دقيقة": "minutes",
  "إجازة مدفوعة": "Paid leave",
  "الموظف": "Employee",
  "حضور": "Attendance",
  "رسوم التوصيل (ج)": "Delivery fee (EGP)",
  "وقت التسليم، علامة…": "Delivery time, landmark…",
  "كمية صنف": "Item qty",
  "مهلة التوريد وطلب الخامات": "Lead time & ingredient ordering",
  "مهلة التوريد (يوم)": "Lead time (days)",
  "تذبذب المهلة (يوم)": "Lead-time variability (days)",
  "مستوى الخدمة (٪)": "Service level (%)",
  "تكلفة طلب الشراء (ج)": "Purchase order cost (EGP)",
  "الاحتفاظ بالمخزون (٪/سنة)": "Holding stock (%/year)",
  "صلاحية الخامات (يوم)": "Ingredient shelf life (days)",
  "حجم عبوة الشراء (وحدة)": "Purchase pack size (units)",
  "لسه مش مضبوطة": "Not set yet",
  "مضبوطة": "Set",
  "احفظ إعدادات التشغيل": "Save operations settings",
  "حد أدنى لمخزون الخامة": "Ingredient minimum stock",
  "مثال: شارع…": "e.g. Street…",
  "المسح بعد التسليم": "Delete after delivery",
  "الطلب نفسه": "The order itself",
  "بيبقى للحسابات": "stays for accounting",
  "اللي بيتمسح": "What gets deleted",
  "الرقم بس + تدقيق": "Number only + audit",
  "المعروض في القائمة": "Shown in list",
  "مش في القائمة": "Not in list",
  "الإجماليات والحضور": "Totals & attendance",
  "من الكل": "from everyone",
  "يوم فاتت": "Past day",
  "الحالة القديمة": "Old status",
  "مش باينة هنا": "not shown here",
  "الضغطة": "Tapping",
  "بتكتب فوقها": "overwrites it",
  "في مستحق بره القائمة المعروضة": "Due amount beyond the shown list",
  "فواكه طازة": "fresh fruit",
  "رقاق": "gullash sheets",
  "تمر محشي جاهز": "stuffed dates ready",
  "علب وتغليف": "boxes & packaging",
  "صلاحيتها بتخلص": "expiry ending",
  "هنا": "here",
  "التعليق من": "Hold from",
  "بتتحفظ": "is saved",
  "حتى لو قفلت": "even if you close",
  "زرار": "button",
  "بضاعة خارجة للتوصيل": "goods out for delivery",
  "سلف موظفين": "employee advances",
  "التزام نقاط ولاء": "loyalty points liability",
  "أرصدة عملاء (قسائم)": "customer balances (vouchers)",
  "إيراد توصيل": "delivery revenue",
  "اختار التاريخ": "Pick a date", "اختار الميعاد": "Pick date & time",
  "الشهر اللي فات": "Previous month", "الشهر اللي جاي": "Next month",
  "الشهر": "Month", "السنة": "Year", "تمام": "Done",
  "أحد": "Sun", "اثنين": "Mon", "ثلاثاء": "Tue", "أربعاء": "Wed",
  "خميس": "Thu", "جمعة": "Fri", "سبت": "Sat",
  "الدقائق": "Minutes", "صباحًا ولا مساءً": "AM or PM",
  // تنضيف ٩١ — جمل مخلوطة ظهرت في تدقيق كل الصفحات بالإنجليزي
  "الحسابات": "Accounts", "إيرادات": "Revenue", "مستنية": "waiting for",
  "على طول": "straight there", "اللي": "what's", "بينتهي": "expiring",
  "معاملات": "transactions", "الوقت": "Time", "المبلغ": "Amount",
  "تنبيهات": "Alerts", "خطة": "Plan", "خطر": "Risk",
  "مرتب بالأهمية والفلوس": "ranked by importance and money",
  "عاجل": "Urgent", "أقدمها": "Oldest", "مستنية مراجعة": "awaiting review",
  "بتخلص خلال": "expires within", "ساعة": "hours", "حالة": "Status",
  "تصنيف": "Classification", "إلكترونية": "electronic",
  "مستنية إرسال": "awaiting sending", "أكتر من": "more than",
  "ما اتبعتتش ولا": "not sent nor", "الطابور": "the queue",
  "تحت حد الأمان": "below the safety limit", "أكبر": "Largest",
  "اسأل السيستم": "Ask the system", "وصفة": "Recipe",
  "فيها إيه": "what's in it", "منها": "of them", "أكشنز": "Actions",
  "أكشنز تانية": "More actions", "فاضية": "empty", "دوس": "tap",
  "عشان تضيفه": "to add it", "والدفع": "and payment", "دوّر": "Search",
  "بالاسم أو الكود": "by name or code", "الباركود شغال": "barcode works",
  "بحث": "Search", "العميل": "Customer", "التفاصيل": "Details",
  "امتى": "When", "صيانة": "Maintenance", "بسيطة": "simple",
  "مواصلات": "Transport", "ضيافة": "Hospitality", "حركات": "Movements",
  "إيداع ومسحوبات": "Deposits & drawings", "شوف": "See",
  "تانية": "other", "مش ظاهرة": "not shown", "محتاج تصرف": "Needs action",
  "محتاج": "Needs", "مختارة": "selected", "مبعوت": "sent", "واصل": "arrived",
  "تحت": "Below", "حية": "live", "القيمة": "Value", "وحدة": "Unit",
  "اعزلها": "isolate it", "ما تتباعش": "do not sell", "سجّلها": "record it",
  "مسجلة": "recorded", "نشطة": "active", "من غير": "without",
  "للموردين": "to suppliers", "إضافة": "Add", "ودفع": "and pay",
  "وتعديل": "and edit", "مختار": "selected", "للكاش": "for cash",
  "الإيقاف ما بيمسحش": "Deactivation doesn't delete", "التعديل": "the edit",
  "من الكتالوج": "from the catalog", "نزّل": "Download",
  "المسموح": "allowed", "صافي الربح": "Net profit", "بيتحضر": "in prep",
  "التزامات وفلوس بره": "Commitments & money outside", "خزنة": "Safe",
  "الموردون المستحقون": "Suppliers due", "القيود": "Entries",
  "الموردون": "Suppliers", "رأس مال/مسحوبات": "Capital/drawings",
  "معروض": "Showing", "القيد": "Entry", "لينا عندهم": "in our favour with them",
  "أرصدة الموردين": "Supplier balances", "الجهاز": "Device",
  "مستندات": "Documents", "واقف": "stopped",
  "بيانات": "data", "والشهادة": "and the certificate",
  "بيجهّز": "prepares", "بس": "only", "محافظة المُصدر": "Issuer governorate",
  "مدينة / منطقة المُصدر": "Issuer city / area", "أكواد": "codes",
  "ما اعتمدتش": "not approved", "الكود الداخلي": "the internal code",
  "مش": "not", "سجل المصلحة": "the authority register",
  "الموظفون والمرتبات": "Employees & salaries", "الموظفون": "Employees",
  "الولاء والعملاء": "Loyalty & customers", "دور على": "Search for",
  "تفاصيل المرتب والحضور": "Salary & attendance details",
  "تعديل": "Edit", "إنهاء خدمة": "End service",
  "الاسم أو الشغلانة": "Name or job", "تفاصيل الطلب": "Order details",
  "العملاء": "Customers", "زيارات": "Visits", "النقط": "Points",
  "مستخدم": "users", "خطأ": "error", "محتاج مراجعة": "needs review",
  "الأهداف": "Goals", "وحد": "and limit", "المستخدمون": "Users",
  "المستخدم": "User", "الإعداد": "Setup", "الخصوصية": "Privacy",
  "كثافة اللمس": "Touch density", "الوضع": "Mode", "عادية": "regular",
  "بيتحفظ": "saved", "الجهاز ده": "this device", "شغّلها": "Turn it on",
  "فرع المستخدم": "User branch", "رقمه": "its number",
  "للفاتورة": "for the invoice", "واللي": "and what's", "انتهاء": "expiry",
  "الميزان": "trial balance", "موظف": "employee", "موردين": "suppliers",
  "كل الأقسام": "All categories", "إيقاف": "Deactivate",
  "وزن الرصيد": "Balance weight", "المدين قد الدائن": "Debit equals credit",
  "لسه ما اتقفلتش": "not closed yet", "محتاجة تصرف دلوقتي": "needs action now",
  "مفيش عاجل": "nothing urgent", "اتشافت ولسه مفتوحة": "seen, still open",
  "خلصت واتقفلت": "done and closed", "كله متسجل": "all recorded",
  "سجّل حضورهم أو غيابهم": "mark present or absent", "موقوف": "inactive",
  "أقل من يوم": "under a day", "خلص": "out", "من الإجمالي": "of total",
};
const DICT: Record<string, string> = { ...dict0, ...dict1, ...dict2, ...dict3, ...CORE };
/* مفاتيح قصيرة مفسدة بتتسقط: «في» لوحدها مش There are، و«بات/تح/مم»
 * شظايا أكواد كانت بتبوّظ كلمات حقيقية (باتش/ممنوع). الباقي بيتمطابق
 * بحدود كلمة عربية بس — «جلاش» ما تبقاش EGP+لاش، و«للبيع» ما تبقاش
 * per+بيع. أسماء الناس/الزباين/النص الحر بتتغلّف data-no-i18n في
 * مكانها (العنوان والنص والاسم) عشان ما تترجمش أصلًا. */
const DROP_KEYS = new Set(["في", "لـ", "لل", "تح", "بات", "مم", "بـ", "أو", "رد", "حط"]);
const KEYS = Object.keys(DICT)
  .filter((k) => k.trim().length > 2 || k === "ج" || k === "جم")
  .filter((k) => !DROP_KEYS.has(k.trim()))
  .sort((a, b) => b.length - a.length);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const AR_LETTER = "[\u0621-\u064A\u066E-\u06D3]";
const PHRASE_RE = new RegExp(
  `(?<!${AR_LETTER})(${KEYS.map(esc).join("|")})(?:ها|هم|ه|نا|ك)?(?!${AR_LETTER})`, "g");
const PREFIX_RE = new RegExp(
  `(?<!${AR_LETTER})(?:ال|وال|بال|فال)(${KEYS.map(esc).join("|")})(?:ها|هم|ه|نا|ك)?(?!${AR_LETTER})`, "g");
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function translateText(s: string): string {
  if (!/[\u0600-\u06FF]/.test(s)) return s;
  let out = s.replace(PHRASE_RE, (_m, key: string) => DICT[key] ?? key)
    .replace(PREFIX_RE, (_m, key: string) => DICT[key] ?? key);
  out = out.replace(/تح-(?=\d)/g, "TR-").replace(/توصيل-(?=\d)/g, "DEL-");
  out = out.replace(/ في /g, " in ").replace(/ من /g, " from ")
    .replace(/ إلى /g, " to ").replace(/ على /g, " on ")
    .replace(/^من /, "of ").replace(/^في /, "in ");
  out = out
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/٫/g, ".").replace(/٬/g, ",").replace(/٪/g, "%")
    .replace(/(?<![\u0600-\u06FF])ج(?![\u0600-\u06FF])/g, "EGP")
    .replace(/(\d) ص(?![\u0600-\u06FF])/g, "$1 AM").replace(/(\d) م(?![\u0600-\u06FF])/g, "$1 PM")
    .replace(/،/g, ",").replace(/؟/g, "?").replace(/؛/g, ";");
  return out;
}

type Ctx = { locale: Locale; setLocale: (l: Locale) => void; toggle: () => void };
const I18nCtx = createContext<Ctx>({ locale: "ar", setLocale: () => {}, toggle: () => {} });
export const useI18n = () => useContext(I18nCtx);

const ATTRS = ["placeholder", "title", "aria-label"];
const origText = new WeakMap<Text, { orig: string; last: string }>();
const origAttr = new WeakMap<Element, Map<string, { orig: string; last: string }>>();

function applyLocale(locale: Locale) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = (n as Text).parentElement;
      if (!p || p.closest("[data-no-i18n]") || /^(SCRIPT|STYLE|TEXTAREA)$/.test(p.tagName))
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const rec = origText.get(node);
    if (locale === "en") {
      const src = rec && node.data === rec.last ? rec.orig : node.data;
      if (!/[\u0600-\u06FF]/.test(src)) continue;
      const tr = translateText(src);
      origText.set(node, { orig: src, last: tr });
      if (node.data !== tr) node.data = tr;
    } else if (rec && node.data === rec.last) {
      node.data = rec.orig;
    }
  }
  document.querySelectorAll<HTMLElement>("[placeholder],[title],[aria-label]").forEach((el) => {
    if (el.closest("[data-no-i18n]")) return;
    let map = origAttr.get(el);
    if (!map) { map = new Map(); origAttr.set(el, map); }
    for (const a of ATTRS) {
      const cur = el.getAttribute(a);
      if (cur == null) continue;
      const rec = map.get(a);
      if (locale === "en") {
        const src = rec && cur === rec.last ? rec.orig : cur;
        if (!/[\u0600-\u06FF]/.test(src)) continue;
        const tr = translateText(src);
        map.set(a, { orig: src, last: tr });
        if (cur !== tr) el.setAttribute(a, tr);
      } else if (rec && cur === rec.last) {
        el.setAttribute(a, rec.orig);
      }
    }
  });
}

export function I18nProvider({ children, initialLocale = "ar" }:
  { children: React.ReactNode; initialLocale?: Locale }) {
  // أول رسم عند العميل بنفس لغة السيرفر (الكوكي) — الأرقام والاتجاه
  // ما يختلفوش بين HTML السيرفر وأول رسم، فمفيش hydration mismatch.
  const [locale, setLocaleState] = useState<Locale>(() => {
    setFormatLocale(initialLocale);
    return initialLocale;
  });
  const [switching, setSwitching] = useState<Locale | null>(null);
  const localeRef = useRef<Locale>(initialLocale);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hydratedRef = useRef(false);
  const commit = useCallback((l: Locale, afterHydration = false) => {
    localeRef.current = l;
    setFormatLocale(l);
    document.documentElement.lang = l;
    document.documentElement.dir = l === "en" ? "ltr" : "rtl";
    document.title = l === "en" ? "Almaleka — Sweets System" : "الملكة — نظام الحلويات";
    try {
      localStorage.setItem("almaleka-locale", l);
      document.cookie = `almaleka-locale=${l};path=/;max-age=31536000;samesite=lax`;
    } catch {}
    setLocaleState(l);
    // ترجمة DOM قبل ما React يخلّص hydration بتكسر مطابقة النص مع
    // السيرفر — أول مرة نستنى load، وبعدها الترجمة فورية.
    const translate = () => requestAnimationFrame(() => {
      document.title = l === "en" ? "Almaleka — Sweets System" : "الملكة — نظام الحلويات";
      applyLocale(l);
    });
    if (afterHydration) {
      // load لوحده مش كفاية: hydration أجزاء متدفقة ممكن يكمّل بعده
      const settle = () => setTimeout(translate, 700);
      if (document.readyState === "complete") settle();
      else window.addEventListener("load", settle, { once: true });
    } else translate();
  }, []);

  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("almaleka-locale"); } catch {}
    // commit بيكتب الكوكي كمان، فالريلود اللي بعده ييجي من السيرفر صح
    if (saved === "en" || initialLocale === "en") commit("en", true);
    else if (saved === "ar" && initialLocale !== "ar") commit("ar", true);
    const markHydrated = () => setTimeout(() => { hydratedRef.current = true; }, 700);
    if (document.readyState === "complete") markHydrated();
    else window.addEventListener("load", markHydrated, { once: true });
    const obs = new MutationObserver(() => {
      if (hydratedRef.current && localeRef.current === "en")
        requestAnimationFrame(() => applyLocale("en"));
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => { obs.disconnect(); window.removeEventListener("load", markHydrated); };
  }, [commit, initialLocale]);

  const setLocale = useCallback((l: Locale) => {
    if (l === localeRef.current) return;
    setSwitching(l);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      commit(l);
      timer.current = setTimeout(() => setSwitching(null), 420);
    }, 480);
  }, [commit]);

  const toggle = useCallback(
    () => setLocale(localeRef.current === "ar" ? "en" : "ar"), [setLocale]);

  return (
    <I18nCtx.Provider value={{ locale, setLocale, toggle }}>
      {children}
      {switching && (
        <div data-no-i18n role="status" aria-live="polite" dir={switching === "en" ? "ltr" : "rtl"}
          className="fixed inset-0 z-[90] grid place-items-center bg-porcelain text-ink">
          <div className="flex flex-col items-center gap-7">
            <span className="w-[104px] h-[104px] rounded-2xl bg-brand text-white grid place-items-center ds-press-lg animate-pulse">
              <Crown size={52} />
            </span>
            <span className="text-3xl font-bold leading-none">
              {switching === "en" ? "Almaleka" : "الملكة"}
            </span>
            <span className="text-lg font-semibold text-grey -mt-3">
              {switching === "en" ? "Switching to English…" : "بنبدّل للعربي…"}
            </span>
            <span className="block w-[240px] h-[10px] rounded-full bg-panel2 overflow-hidden" aria-hidden>
              <span className="block h-full w-1/2 rounded-full bg-brand lang-loader-bar" />
            </span>
          </div>
        </div>
      )}
    </I18nCtx.Provider>
  );
}

export function LanguageToggle({ className = "", rail = false }: { className?: string; rail?: boolean }) {
  const { locale, toggle } = useI18n();
  const label = locale === "ar" ? "English" : "العربية";
  if (rail) return (
    <button data-no-i18n onClick={toggle} title={label} aria-label={label}
      className={`w-11 h-11 rounded-lg grid place-items-center text-grey hover:bg-porcelain hover:text-ink shrink-0 ${className}`}>
      <span className="text-sm font-bold leading-none">{locale === "ar" ? "EN" : "ع"}</span>
    </button>
  );
  return (
    <button data-no-i18n onClick={toggle} title={label} aria-label={label}
      className={`inline-flex items-center gap-2.5 h-[54px] px-6 rounded-full bg-panel text-ink text-lg font-bold ds-elev-card hover:text-accent ${className}`}>
      <Languages size={21} /> {locale === "ar" ? "EN" : "عربي"}
    </button>
  );
}
