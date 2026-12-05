import { useMemo, useState } from 'react';
import api, { apiErrorMessage } from '../../api/axios';
import Loader from '../../components/Loader';
import PageHeader from '../../components/admin/PageHeader';
import useResource from '../../components/admin/useResource';
import { useToast } from '../../components/ToastProvider';
import { policyForm, policyDirty, policyPayload } from '../../lib/adminEnForms';

const policyLabels = {
  terms: 'شروط الخدمة',
  refund: 'سياسة الاسترجاع',
  privacy: 'سياسة الخصوصية',
  'acceptable-use': 'سياسة الاستخدام المقبول',
  support: 'سياسة الخدمة والدعم',
  cookies: 'سياسة ملفات تعريف الارتباط',
};

// Admin editor for the public legal policies. Saving a content change
// bumps the version automatically on the backend.
export default function PoliciesManage() {
  const {
    data: policies,
    setData: setPolicies,
    loading,
    error,
  } = useResource(() => api.get('/admin/policies').then(({ data }) => data), []);

  const toast = useToast();
  const [drafts, setDrafts] = useState({}); // key -> { title, content, en: { title, content } }
  const [saving, setSaving] = useState('');

  /* Drafts start empty and fall back to the stored policy, so the editor never
     waits on a second state sync after load — and an untouched policy has no
     draft entry at all, which is what makes the dirty check below trivial.
     The merge/dirty/payload rules live in lib/adminEnForms.js (unit-tested). */
  const formOf = (policy) => policyForm(policy, drafts[policy.key]);

  const setField = (key, field, value) =>
    setDrafts((current) => {
      const policy = policies.find((p) => p.key === key);
      const base = policyForm(policy, current[key]);
      const next =
        field === 'enTitle' || field === 'enContent'
          ? { ...base, en: { ...base.en, [field === 'enTitle' ? 'title' : 'content']: value } }
          : { ...base, [field]: value };
      return { ...current, [key]: next };
    });

  const isDirty = (policy) => policyDirty(policy, drafts[policy.key]);

  const dirtyCount = useMemo(
    () => (policies || []).filter(isDirty).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [policies, drafts]
  );

  const handleSave = async (policy) => {
    setSaving(policy.key);
    try {
      const { data } = await api.put(`/admin/policies/${policy.key}`, policyPayload(formOf(policy)));
      setPolicies((list) => list.map((p) => (p.key === policy.key ? data : p)));
      // Clear the draft so the field falls back to the saved document
      setDrafts((current) => {
        const next = { ...current };
        delete next[policy.key];
        return next;
      });
      toast.success(
        `حُفظت «${policyLabels[policy.key] || policy.key}» — الإصدار الحالي v${data.version}`
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذر حفظ السياسة'));
    } finally {
      setSaving('');
    }
  };

  if (error) return <p className="alert-error">{error}</p>;
  if (loading || !policies) return <Loader />;

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="السياسات القانونية"
        subtitle="عند تعديل محتوى السياسة يرتفع رقم الإصدار تلقائياً، وتبقى الطلبات القديمة محتفظة برقم الإصدار الذي وافق عليه العميل وقتها."
        stats={[
          { label: 'سياسة', value: policies.length },
          ...(dirtyCount ? [{ label: 'غير محفوظة', value: dirtyCount, tone: 'warn' }] : []),
        ]}
      />

      <div className="space-y-8">
        {policies.map((policy) => {
          const form = formOf(policy);
          const dirty = isDirty(policy);
          return (
            <div key={policy.key} className="card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-extrabold text-white">
                  {policyLabels[policy.key] || policy.key}
                </h2>
                <div className="flex items-center gap-2">
                  {dirty && <span className="badge-warn">تعديلات غير محفوظة</span>}
                  <span className="badge-gold" dir="ltr">
                    v{policy.version}
                  </span>
                </div>
              </div>

              <div>
                <label className="label" htmlFor={`title-${policy.key}`}>
                  العنوان
                </label>
                <input
                  id={`title-${policy.key}`}
                  className="input"
                  value={form.title}
                  onChange={(e) => setField(policy.key, 'title', e.target.value)}
                />
              </div>

              <div>
                <label className="label" htmlFor={`content-${policy.key}`}>
                  المحتوى
                </label>
                <textarea
                  id={`content-${policy.key}`}
                  className="input min-h-64 leading-relaxed"
                  dir="auto"
                  value={form.content}
                  onChange={(e) => setField(policy.key, 'content', e.target.value)}
                />
              </div>

              {/* Optional English variant — rides with the same save, never
                  bumps the version (only base-content changes do). */}
              <details className="rounded-xl border border-white/10 bg-night/40 open:pb-4">
                <summary className="cursor-pointer select-none px-4 py-3 text-sm font-extrabold text-neutral-200">
                  الترجمة الإنجليزية (اختياري)
                </summary>
                <div className="space-y-4 px-4">
                  <p className="alert-info text-[11px]">
                    أي حقل يُترك فارغاً سيُعرض بالعربية للزوار الإنجليز. تعديل الترجمة لا يرفع رقم
                    الإصدار — الإصدار مرتبط بالنص العربي الأصلي فقط.
                  </p>
                  <div>
                    <label className="label" htmlFor={`en-title-${policy.key}`}>
                      العنوان بالإنجليزية
                    </label>
                    <input
                      id={`en-title-${policy.key}`}
                      className="input"
                      dir="ltr"
                      value={form.en.title}
                      onChange={(e) => setField(policy.key, 'enTitle', e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor={`en-content-${policy.key}`}>
                      المحتوى بالإنجليزية
                    </label>
                    <textarea
                      id={`en-content-${policy.key}`}
                      className="input min-h-64 leading-relaxed"
                      dir="ltr"
                      value={form.en.content}
                      onChange={(e) => setField(policy.key, 'enContent', e.target.value)}
                    />
                  </div>
                </div>
              </details>

              <button
                type="button"
                disabled={saving === policy.key || !dirty}
                onClick={() => handleSave(policy)}
                className="btn-primary"
              >
                {saving === policy.key ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          );
        })}

        {policies.length === 0 && (
          <p className="alert-info">
            لا توجد سياسات بعد — شغّل أمر البذر <code dir="ltr">node seed.js</code> في مجلد السيرفر
            لإنشاء السياسات الافتراضية.
          </p>
        )}
      </div>
    </div>
  );
}
