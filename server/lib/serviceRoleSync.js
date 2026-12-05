// Pure planner for syncing Service.discordRoleId from a mapping file.
// No DB access and no Discord access here — scripts/syncDiscordServiceRoles.js
// feeds it real services, tests feed it fixtures.
//
// Matching order (first hit wins):
//   1. mapping.serviceId  — explicit id pin
//   2. mapping.slug       — explicit slug pin (must match exactly one service)
//   3. mapping.category + mapping.title — both exact
//   4. mapping.title      — exact, and ONLY when unique on BOTH sides
//
// Mappings that share a title with different roleIds are ambiguous by
// definition: none of them is applied by title, ever. They only apply through
// an explicit serviceId/slug pin.

const norm = (s) => String(s || '').trim();

export function planServiceRoleSync(services = [], mappings = []) {
  const rows = [];
  const usedServiceIds = new Set();

  // Titles that appear more than once in the MAPPING with different role ids
  const titleCounts = new Map();
  for (const m of mappings) {
    const t = norm(m.title);
    titleCounts.set(t, (titleCounts.get(t) || 0) + 1);
  }

  const byId = new Map(services.map((s) => [String(s._id || s.id), s]));
  const bySlug = new Map();
  const byTitle = new Map();
  for (const s of services) {
    const slug = norm(s.slug);
    if (slug) bySlug.set(slug, (bySlug.get(slug) || []).concat(s));
    const title = norm(s.title);
    byTitle.set(title, (byTitle.get(title) || []).concat(s));
  }

  const takeService = (service, mapping, matchedBy) => {
    const id = String(service._id || service.id);
    if (usedServiceIds.has(id)) {
      return {
        mappingTitle: norm(mapping.title),
        roleId: mapping.roleId,
        status: 'conflict',
        reason: `الخدمة ${id} طابقت أكثر من سطر في الخريطة — لن تُعدل`,
      };
    }
    usedServiceIds.add(id);
    const current = norm(service.discordRoleId);
    return {
      mappingTitle: norm(mapping.title),
      roleId: mapping.roleId,
      serviceId: id,
      serviceTitle: norm(service.title),
      slug: norm(service.slug),
      category: norm(service.categoryName || service.category),
      currentRoleId: current,
      proposedRoleId: mapping.roleId,
      matchedBy,
      status: current === norm(mapping.roleId) ? 'no-change' : 'update',
    };
  };

  for (const mapping of mappings) {
    const title = norm(mapping.title);

    // 1. explicit service id
    if (mapping.serviceId) {
      const service = byId.get(String(mapping.serviceId));
      rows.push(
        service
          ? takeService(service, mapping, 'serviceId')
          : { mappingTitle: title, roleId: mapping.roleId, status: 'not-found', reason: 'serviceId غير موجود' }
      );
      continue;
    }

    // 2. explicit slug
    if (mapping.slug) {
      const matches = bySlug.get(norm(mapping.slug)) || [];
      rows.push(
        matches.length === 1
          ? takeService(matches[0], mapping, 'slug')
          : {
              mappingTitle: title,
              roleId: mapping.roleId,
              status: matches.length ? 'ambiguous' : 'not-found',
              reason: matches.length ? 'slug يطابق أكثر من خدمة' : `لا خدمة بالـ slug «${mapping.slug}»`,
            }
      );
      continue;
    }

    // Duplicate mapping titles are never matched by title
    if ((titleCounts.get(title) || 0) > 1) {
      rows.push({
        mappingTitle: title,
        roleId: mapping.roleId,
        status: 'ambiguous',
        reason: 'العنوان مكرر في الخريطة برقمي رتبة مختلفين — أضف slug أو serviceId صريحاً',
      });
      continue;
    }

    const titleMatches = byTitle.get(title) || [];

    // 3. category + title
    if (mapping.category) {
      const inCategory = titleMatches.filter(
        (s) => norm(s.categoryName || s.category) === norm(mapping.category)
      );
      rows.push(
        inCategory.length === 1
          ? takeService(inCategory[0], mapping, 'category+title')
          : {
              mappingTitle: title,
              roleId: mapping.roleId,
              status: inCategory.length ? 'ambiguous' : 'not-found',
              reason: inCategory.length
                ? 'أكثر من خدمة بنفس العنوان داخل التصنيف'
                : 'لا خدمة بهذا العنوان داخل التصنيف',
            }
      );
      continue;
    }

    // 4. unique exact title
    if (titleMatches.length === 1) {
      rows.push(takeService(titleMatches[0], mapping, 'title'));
    } else {
      rows.push({
        mappingTitle: title,
        roleId: mapping.roleId,
        status: titleMatches.length ? 'ambiguous' : 'not-found',
        reason: titleMatches.length
          ? 'أكثر من خدمة بنفس العنوان في قاعدة البيانات'
          : 'لا خدمة بهذا العنوان',
      });
    }
  }

  const unmappedServices = services
    .filter((s) => !usedServiceIds.has(String(s._id || s.id)))
    .map((s) => ({
      serviceId: String(s._id || s.id),
      serviceTitle: norm(s.title),
      slug: norm(s.slug),
      currentRoleId: norm(s.discordRoleId),
    }));

  return {
    rows,
    updates: rows.filter((r) => r.status === 'update'),
    unchanged: rows.filter((r) => r.status === 'no-change'),
    skipped: rows.filter((r) => !['update', 'no-change'].includes(r.status)),
    unmappedServices,
  };
}
