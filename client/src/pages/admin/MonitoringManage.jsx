import { useSearchParams } from 'react-router-dom';
import api from '../../api/axios';
import useResource from '../../components/admin/useResource';
import PageHeader from '../../components/admin/PageHeader';
import Tabs from '../../components/admin/Tabs';
import Loader from '../../components/Loader';
import OverviewTab from './monitoring/OverviewTab';
import UsersTab from './monitoring/UsersTab';
import RequestsTab from './monitoring/RequestsTab';
import SecurityTab from './monitoring/SecurityTab';
import SessionsTab from './monitoring/SessionsTab';
import HealthTab from './monitoring/HealthTab';
import AuditTab from './monitoring/AuditTab';

/* مركز المراقبة والتحكم — Monitoring & Control Center.

   One page, seven tabs, and the URL is the state (?tab=&q=&page=&…): a
   filtered security-events view is linkable, Back closes drawers, and a
   refresh loses nothing — the ServicesManage discipline applied to
   operational data.

   /monitoring/meta decides what this admin can see: managers get the viewing
   tabs with masked emails/IPs, the super tier (Discord Admin role) also gets
   the audit trail, system internals and every destructive action. That split
   is ENFORCED SERVER-SIDE — hiding a tab here is UX, not security. */

const TABS = [
  { key: 'overview', label: 'نظرة عامة' },
  { key: 'users', label: 'المستخدمون' },
  { key: 'requests', label: 'طلبات API' },
  { key: 'security', label: 'أحداث الأمان' },
  { key: 'sessions', label: 'الجلسات' },
  { key: 'health', label: 'صحة النظام' },
  { key: 'audit', label: 'سجل التدقيق', superOnly: true },
];

export default function MonitoringManage() {
  const [params, setParams] = useSearchParams();
  const meta = useResource(() => api.get('/admin/monitoring/meta').then(({ data }) => data), []);

  const tab = params.get('tab') || 'overview';
  const superAdmin = !!meta.data?.super;

  const visibleTabs = TABS.filter((t) => !t.superOnly || superAdmin);

  // Switching tabs drops the other tab's filters — a users search leaking
  // into the requests tab as ?q= would silently filter the wrong list.
  const setTab = (next) => {
    setParams(next === 'overview' ? {} : { tab: next });
  };

  const setParam = (key, value, { replace = false } = {}) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    // Any filter change restarts pagination — page 7 of a different query
    // is meaningless.
    if (key !== 'page' && key !== 'user' && key !== 'req' && key !== 'event') next.delete('page');
    setParams(next, { replace });
  };

  const setParamsBulk = (updates, { replace = false } = {}) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace });
  };

  if (meta.loading && !meta.data) return <Loader />;
  if (meta.error) return <p className="alert alert-error">{meta.error}</p>;

  const shared = { params, setParam, setParamsBulk, superAdmin, meta: meta.data };

  return (
    <div>
      <PageHeader
        title="مركز المراقبة والتحكم"
        subtitle="مراقبة الحسابات والجلسات وطلبات API والأحداث الأمنية وصحة النظام"
        stats={[
          {
            label: superAdmin ? 'صلاحية: مشرف أعلى' : 'صلاحية: مدير (عرض مع إخفاء البيانات الحساسة)',
            value: '●',
            tone: superAdmin ? undefined : 'warn',
          },
        ]}
      />

      <Tabs tabs={visibleTabs} value={tab} onChange={setTab} className="mb-6" />

      <Tabs.Panel when="overview" value={tab}>
        <OverviewTab {...shared} />
      </Tabs.Panel>
      <Tabs.Panel when="users" value={tab}>
        <UsersTab {...shared} />
      </Tabs.Panel>
      <Tabs.Panel when="requests" value={tab}>
        <RequestsTab {...shared} />
      </Tabs.Panel>
      <Tabs.Panel when="security" value={tab}>
        <SecurityTab {...shared} />
      </Tabs.Panel>
      <Tabs.Panel when="sessions" value={tab}>
        <SessionsTab {...shared} />
      </Tabs.Panel>
      <Tabs.Panel when="health" value={tab}>
        <HealthTab {...shared} />
      </Tabs.Panel>
      {superAdmin && (
        <Tabs.Panel when="audit" value={tab}>
          <AuditTab {...shared} />
        </Tabs.Panel>
      )}
    </div>
  );
}
