// Creates the default site settings, the base categories, and sample
// services. Safe to re-run: it only inserts what does not already exist.
// No admin account is created — panel access is a Discord guild-role check.
import 'dotenv/config';
import mongoose from 'mongoose';
import Category from './models/Category.js';
import Service from './models/Service.js';
import SiteSettings from './models/SiteSettings.js';
import SitePolicy from './models/SitePolicy.js';
import defaultPolicies from './data/defaultPolicies.js';

const categories = [
  { name: 'بوتات ديسكورد', slug: 'discord-bots', icon: '🤖', sortOrder: 1 },
  { name: 'تجهيز سيرفرات ديسكورد', slug: 'discord-servers', icon: '🏗️', sortOrder: 2 },
  { name: 'إعلانات وبوستات ديسكورد', slug: 'discord-promotion', icon: '📢', sortOrder: 3 },
  { name: 'برمجة FiveM', slug: 'fivem', icon: '🎮', sortOrder: 4 },
  { name: 'مواقع ويب', slug: 'websites', icon: '🌐', sortOrder: 5 },
  { name: 'تصميم وشعارات', slug: 'design', icon: '🎨', sortOrder: 6 },
  { name: 'موشن جرافيك وافتر إفكت', slug: 'motion', icon: '🎬', sortOrder: 7 },
];

const services = (cat) => [
  {
    title: 'برمجة بوت ديسكورد مخصص',
    slug: 'custom-discord-bot',
    shortDescription: 'بوت ديسكورد مخصص بالكامل حسب فكرتك — أوامر، أنظمة، تكاملات، ولوحة تحكم.',
    fullDescription:
      'نبرمج لك بوت ديسكورد احترافي من الصفر حسب متطلباتك بالضبط. سواء كنت تحتاج نظام تذاكر، نظام رتب تلقائي، ألعاب، اقتصاد، حماية، أو تكامل مع خدمات خارجية — نبنيه بكود نظيف وسريع مع استضافة اختيارية ودعم بعد التسليم.',
    category: cat['discord-bots'],
    price: 'يبدأ من 15$',
    deliveryTime: '2 - 5 أيام',
    features: [
      'أوامر مخصصة حسب طلبك',
      'أنظمة تذاكر ورتب وحماية',
      'لوحة تحكم عبر الأوامر أو الويب',
      'كود نظيف وقابل للتطوير',
      'دعم فني بعد التسليم',
    ],
    requirements: ['فكرة واضحة عن وظائف البوت', 'صلاحيات إدارة السيرفر'],
    featured: true,
    sortOrder: 1,
  },
  {
    title: 'تجهيز سيرفر ديسكورد كامل',
    slug: 'full-discord-server-setup',
    shortDescription: 'سيرفر متكامل: رومات، رتب، صلاحيات، قنوات ترويج، وهيكلة مخصصة لنشاطك.',
    fullDescription:
      'نجهز لك سيرفر ديسكورد احترافي جاهز للانطلاق: هيكلة رومات كاملة، نظام رتب وصلاحيات مدروس، قنوات ترويج وإعلانات، بوتات إدارة وحماية، وتصميم متناسق مع هوية مشروعك.',
    category: cat['discord-servers'],
    price: 'يبدأ من 20$',
    deliveryTime: '1 - 3 أيام',
    features: [
      'هيكلة رومات كاملة ومنظمة',
      'رتب وصلاحيات مضبوطة بدقة',
      'قنوات ترويج وإعلانات',
      'بوتات إدارة وحماية جاهزة',
      'تصميم متناسق مع هويتك',
    ],
    requirements: ['وصف نشاط السيرفر', 'صلاحية Owner أو Admin'],
    featured: true,
    sortOrder: 2,
  },
  {
    title: 'إعلانات وبوستات ترويجية لديسكورد',
    slug: 'discord-promotion-posts',
    shortDescription: 'حملات ترويج وبوستات إعلانية لنشر سيرفرك والوصول لأعضاء جدد.',
    fullDescription:
      'نساعدك على تنمية سيرفرك عبر بوستات إعلانية مصممة باحتراف وحملات ترويج في سيرفرات ومجتمعات نشطة، مع صياغة إعلانية جذابة تناسب جمهورك المستهدف.',
    category: cat['discord-promotion'],
    price: 'حسب الطلب',
    deliveryTime: '1 - 2 أيام',
    features: ['تصميم بوست إعلاني احترافي', 'نشر في مجتمعات نشطة', 'صياغة إعلانية جذابة'],
    requirements: ['رابط السيرفر', 'وصف الجمهور المستهدف'],
    sortOrder: 3,
  },
  {
    title: 'برمجة سكربتات FiveM',
    slug: 'fivem-scripts',
    shortDescription: 'سكربتات FiveM مخصصة — وظائف، أنظمة، واجهات، وتعديلات على سكربتات جاهزة.',
    fullDescription:
      'نبرمج سكربتات FiveM مخصصة بالكامل: أنظمة وظائف، متاجر، واجهات NUI حديثة، أنظمة اقتصاد، وأي فكرة تحتاجها لسيرفرك — مع تحسين الأداء وتوافق كامل مع ESX و QBCore.',
    category: cat['fivem'],
    price: 'يبدأ من 10$',
    deliveryTime: '2 - 7 أيام',
    features: [
      'توافق مع ESX و QBCore',
      'واجهات NUI حديثة',
      'أداء محسّن بدون لاق',
      'تعديل سكربتات جاهزة',
    ],
    requirements: ['وصف السكربت المطلوب', 'نوع الفريمورك المستخدم'],
    featured: true,
    sortOrder: 4,
  },
  {
    title: 'إنشاء سيرفر FiveM كامل من الصفر',
    slug: 'full-fivem-server',
    shortDescription: 'سيرفر FiveM متكامل من الصفر: فريمورك، سكربتات، ماب، وضبط كامل.',
    fullDescription:
      'نبني لك سيرفر FiveM جاهز للانطلاق من الصفر: تركيب وضبط الفريمورك، سكربتات أساسية ومخصصة، ماب وتعديلات، أنظمة إدارة وحماية، مع شرح كامل للتشغيل والإدارة.',
    category: cat['fivem'],
    price: 'حسب الطلب',
    deliveryTime: '7 - 14 يوم',
    features: [
      'تركيب وضبط الفريمورك كاملاً',
      'سكربتات أساسية ومخصصة',
      'أنظمة إدارة وحماية',
      'شرح تشغيل وإدارة السيرفر',
    ],
    requirements: ['استضافة أو VPS', 'تصور واضح لفكرة السيرفر'],
    sortOrder: 5,
  },
  {
    title: 'إصلاح مشاكل السيرفرات والبرمجة',
    slug: 'fix-server-issues',
    shortDescription: 'تشخيص وإصلاح مشاكل FiveM والسيرفرات والأكواد البرمجية بسرعة واحترافية.',
    fullDescription:
      'عندك مشكلة في سيرفر FiveM أو سكربت لا يعمل أو خطأ برمجي محيرك؟ نشخص المشكلة ونصلحها بسرعة، مع شرح سبب المشكلة وكيفية تجنبها مستقبلاً.',
    category: cat['fivem'],
    price: 'يبدأ من 5$',
    deliveryTime: 'خلال 24 ساعة غالباً',
    features: ['تشخيص سريع للمشكلة', 'إصلاح مع شرح السبب', 'متابعة بعد الإصلاح'],
    requirements: ['وصف المشكلة', 'صلاحية وصول للسيرفر أو الكود'],
    sortOrder: 6,
  },
  {
    title: 'تصميم وبرمجة مواقع احترافية',
    slug: 'professional-websites',
    shortDescription: 'مواقع ويب كاملة وعصرية — متاجر، معارض أعمال، مواقع شخصية ولوحات تحكم.',
    fullDescription:
      'نصمم ونبرمج لك موقعاً احترافياً متكاملاً: تصميم عصري متجاوب مع الجوال، سرعة عالية، لوحة تحكم إن احتجت، وربط بالدومين والاستضافة حتى الإطلاق الكامل.',
    category: cat['websites'],
    price: 'حسب الطلب',
    deliveryTime: '7 - 21 يوم',
    features: [
      'تصميم عصري متجاوب',
      'سرعة وأداء عاليان',
      'لوحة تحكم اختيارية',
      'ربط الدومين والاستضافة',
    ],
    requirements: ['فكرة الموقع ومحتواه', 'دومين واستضافة (نساعدك بتوفيرهما)'],
    featured: true,
    sortOrder: 7,
  },
  {
    title: 'تصميم شعارات وهويات بصرية',
    slug: 'logos-graphic-design',
    shortDescription: 'شعارات وتصاميم جرافيك احترافية تعكس هوية مشروعك بشكل مميز.',
    fullDescription:
      'نصمم لك شعاراً مميزاً وهوية بصرية كاملة: شعار بعدة صيغ، ألوان وخطوط الهوية، بنرات وأغلفة لمنصات التواصل، وكل ما يلزم لظهور احترافي.',
    category: cat['design'],
    price: 'يبدأ من 10$',
    deliveryTime: '1 - 3 أيام',
    features: ['شعار بعدة صيغ وخلفيات', 'هوية بصرية متكاملة', 'بنرات وأغلفة للمنصات', 'تعديلات مجانية'],
    requirements: ['اسم المشروع', 'الألوان أو الطابع المفضل'],
    sortOrder: 8,
  },
  {
    title: 'موشن جرافيك وإنترو افتر إفكت',
    slug: 'after-effects-motion',
    shortDescription: 'إنتروهات وموشن جرافيك احترافي بالافتر إفكت لقنواتك ومشاريعك.',
    fullDescription:
      'ننتج لك إنتروهات وفيديوهات موشن جرافيك احترافية باستخدام After Effects: إنترو لقناتك، إعلان متحرك لمشروعك، أو موشن لوجو يضيف لمسة فخمة لمحتواك.',
    category: cat['motion'],
    price: 'يبدأ من 15$',
    deliveryTime: '2 - 5 أيام',
    features: ['إنترو احترافي بجودة عالية', 'موشن لوجو متحرك', 'مؤثرات صوتية وبصرية', 'تسليم بصيغ متعددة'],
    requirements: ['الشعار أو الاسم', 'وصف الطابع المطلوب'],
    sortOrder: 9,
  },
];

// Pricing model + order questions per service (applied to existing services too,
// so re-running the seed upgrades previously seeded data safely)
const serviceUpdates = {
  'discord-promotion-posts': {
    price: '10$',
    priceAmount: 10,
    priceType: 'fixed',
    allowOnlinePayment: true,
    orderQuestions: [
      { label: 'رابط سيرفرك في ديسكورد', type: 'text', required: true, options: [] },
      { label: 'وصف الإعلان المطلوب', type: 'textarea', required: true, options: [] },
    ],
  },
  'custom-discord-bot': {
    priceAmount: 15,
    priceType: 'starts_from',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'وصف وظائف البوت المطلوبة', type: 'textarea', required: true, options: [] },
      {
        label: 'لغة البرمجة المفضلة',
        type: 'select',
        required: false,
        options: ['discord.js', 'discord.py', 'لا يهمني'],
      },
    ],
  },
  'full-discord-server-setup': {
    priceAmount: 20,
    priceType: 'starts_from',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'نشاط أو فكرة السيرفر', type: 'textarea', required: true, options: [] },
      { label: 'عدد الأعضاء المتوقع', type: 'text', required: false, options: [] },
    ],
  },
  'fivem-scripts': {
    priceAmount: 10,
    priceType: 'starts_from',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'وصف السكربت المطلوب', type: 'textarea', required: true, options: [] },
      {
        label: 'الفريمورك المستخدم',
        type: 'select',
        required: true,
        options: ['ESX', 'QBCore', 'Standalone', 'غير متأكد'],
      },
    ],
  },
  'full-fivem-server': {
    priceAmount: 0,
    priceType: 'quote',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'تصور فكرة السيرفر', type: 'textarea', required: true, options: [] },
      { label: 'هل لديك استضافة/VPS؟', type: 'select', required: true, options: ['نعم', 'لا'] },
    ],
  },
  'fix-server-issues': {
    priceAmount: 5,
    priceType: 'starts_from',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'وصف المشكلة بالتفصيل', type: 'textarea', required: true, options: [] },
    ],
  },
  'professional-websites': {
    // quote services carry no numeric amount — the final price is set per
    // order after reviewing the requirements
    price: 'حسب الطلب',
    priceAmount: 0,
    priceType: 'quote',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'فكرة الموقع والهدف منه', type: 'textarea', required: true, options: [] },
      { label: 'هل لديك دومين واستضافة؟', type: 'select', required: false, options: ['نعم', 'لا'] },
    ],
  },
  'logos-graphic-design': {
    priceAmount: 10,
    priceType: 'starts_from',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'اسم المشروع أو العلامة', type: 'text', required: true, options: [] },
      { label: 'الألوان أو الطابع المفضل', type: 'text', required: false, options: [] },
    ],
  },
  'after-effects-motion': {
    priceAmount: 15,
    priceType: 'starts_from',
    allowOnlinePayment: false,
    orderQuestions: [
      { label: 'نوع العمل المطلوب', type: 'select', required: true, options: ['إنترو', 'موشن لوجو', 'إعلان متحرك', 'أخرى'] },
      { label: 'وصف الطابع المطلوب', type: 'textarea', required: false, options: [] },
    ],
  },
};

// Default legal policies (version 1) live in data/defaultPolicies.js.
// Only inserted if missing — admin edits (and their version bumps) are never
// overwritten by re-running the seed. To push updated policy content with a
// version bump, use: node seed-policies.js --update

async function seed() {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) {
    console.error('MONGO_URI is required in .env');
    process.exit(1);
  }
  await mongoose.connect(MONGO_URI);
  console.log('MongoDB connected');

  // No admin account is seeded: the email/password login was removed on
  // 2026-08-03. Panel access is a live Discord guild-role check, and the first
  // administrator is bootstrapped by listing their Discord id in
  // ADMIN_DISCORD_IDS (see docs/MONITORING.md).

  // Settings singleton
  await SiteSettings.getSingleton();
  console.log('Site settings ready');

  // Legal policies (all six public policies, version 1)
  for (const p of defaultPolicies) {
    const exists = await SitePolicy.findOne({ key: p.key });
    if (exists) {
      console.log(`Policy already exists: ${p.key} (v${exists.version})`);
    } else {
      await SitePolicy.create({ ...p, version: 1, isActive: true });
      console.log(`Policy created: ${p.key} (v1)`);
    }
  }

  // Categories
  const catIds = {};
  for (const c of categories) {
    let cat = await Category.findOne({ slug: c.slug });
    if (!cat) {
      cat = await Category.create(c);
      console.log(`Category created: ${c.name}`);
    }
    catIds[c.slug] = cat._id;
  }

  // Services
  for (const s of services(catIds)) {
    const exists = await Service.findOne({ slug: s.slug });
    if (!exists) {
      await Service.create(s);
      console.log(`Service created: ${s.title}`);
    }
  }

  // Pricing model + order questions (also upgrades existing services)
  for (const [slug, fields] of Object.entries(serviceUpdates)) {
    const result = await Service.updateOne({ slug }, { $set: fields });
    if (result.matchedCount) console.log(`Service pricing updated: ${slug}`);
  }

  // Stock / rating / sales fields: backfill NEUTRAL defaults onto documents
  // created before these fields existed, so every stored service is explicit
  // about them. $exists guards make re-runs safe — live admin-set values
  // (real stock quantities, baselines, accumulated counters) are never
  // overwritten. Neutral means: stock off, no sales, no ratings — old
  // services keep behaving exactly as before.
  const stockFieldDefaults = {
    stockEnabled: false,
    stockQuantity: 0,
    stockReserved: 0,
    lowStockThreshold: 10,
    soldCount: 0,
    soldCountBaseline: 0,
    ratingSum: 0,
    ratingCount: 0,
    baselineRatingAverage: 0,
    baselineRatingCount: 0,
  };
  for (const [field, value] of Object.entries(stockFieldDefaults)) {
    const result = await Service.updateMany(
      { [field]: { $exists: false } },
      { $set: { [field]: value } }
    );
    if (result.modifiedCount) {
      console.log(`Backfilled ${field} on ${result.modifiedCount} service(s)`);
    }
  }

  await mongoose.disconnect();
  console.log('Seeding complete ✔');
}

seed().catch((err) => {
  console.error('Seeding failed:', err);
  process.exit(1);
});
