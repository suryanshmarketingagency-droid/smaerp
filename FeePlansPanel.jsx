import { useEffect, useState } from 'react';
import { Archive, Plus, RotateCcw, Trash2 } from 'lucide-react';
import api from '../services/api';

function currentAcademicYear() {
  const now = new Date();
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function emptyInstallment() {
  return { feeType: '', amount: '', dueDate: '' };
}

export default function FeePlansPanel({ schoolParams, canManage }) {
  const [plans, setPlans] = useState([]);
  const [classes, setClasses] = useState([]);
  const [form, setForm] = useState({
    planName: '',
    academicYear: currentAcademicYear(),
    classId: '',
    installments: [emptyInstallment()]
  });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function loadPlans() {
    setLoading(true);
    try {
      const { data } = await api.get('/fees/plans', { params: schoolParams });
      setPlans(data.plans || []);
      setError('');
    } catch (loadError) {
      setError(loadError.response?.data?.message || 'Unable to load fee plans.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPlans();
    api.get('/fees/classes', { params: schoolParams })
      .then(({ data }) => setClasses(data.classes || []))
      .catch((loadError) => setError(loadError.response?.data?.message || 'Unable to load classes for fee plans.'));
  }, [schoolParams?.schoolId]);

  function updateInstallment(index, field, value) {
    setForm((current) => ({
      ...current,
      installments: current.installments.map((item, itemIndex) => (
        itemIndex === index ? { ...item, [field]: value } : item
      ))
    }));
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const { data } = await api.post('/fees/plans', {
        ...form,
        classId: form.classId || null,
        ...schoolParams
      });
      setSuccess(data.message);
      setForm({
        planName: '',
        academicYear: currentAcademicYear(),
        classId: '',
        installments: [emptyInstallment()]
      });
      await loadPlans();
    } catch (saveError) {
      setError(saveError.response?.data?.message || 'Unable to create the fee plan.');
    } finally {
      setSaving(false);
    }
  }

  async function setPlanStatus(plan, status) {
    if (status === 'archived' && !window.confirm(`Archive "${plan.planName}"? Existing dues and payment history will remain unchanged.`)) return;
    setError('');
    setSuccess('');
    try {
      await api.put(`/fees/plans/${plan.id}/status`, { status, ...schoolParams });
      setSuccess(status === 'active' ? 'Fee plan activated.' : 'Fee plan archived. Existing dues were retained.');
      await loadPlans();
    } catch (statusError) {
      setError(statusError.response?.data?.message || 'Unable to update fee plan.');
    }
  }

  return (
    <section className="fee-plans-panel">
      {error && <div className="error-box" role="alert">{error}</div>}
      {success && <div className="success-box" role="status">{success}</div>}
      <div className="operations-two-column">
        {canManage && (
          <form className="panel operation-form" onSubmit={submit}>
            <span className="eyebrow">AUTOMATED BILLING</span>
            <h3>Create a fee plan</h3>
            <p className="muted-text">Scheduled dues are generated for active students in the selected class and future enrollments. Each due date is customizable.</p>
            <label>Plan name<input required maxLength="120" value={form.planName} onChange={(event) => setForm({ ...form, planName: event.target.value })} placeholder="e.g. 2026-27 tuition plan" /></label>
            <label>Academic year<input required maxLength="30" value={form.academicYear} onChange={(event) => setForm({ ...form, academicYear: event.target.value })} placeholder="2026-27" /></label>
            <label>Class
              <select value={form.classId} onChange={(event) => setForm({ ...form, classId: event.target.value })}>
                <option value="">All classes</option>
                {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <div className="fee-installment-heading">
              <strong>Scheduled fee items</strong>
              <button type="button" className="text-action" onClick={() => setForm((current) => ({ ...current, installments: [...current.installments, emptyInstallment()] }))}>
                <Plus size={14}/> Add item
              </button>
            </div>
            {form.installments.map((item, index) => (
              <div className="fee-installment-row" key={index}>
                <label>Fee name<input required maxLength="120" value={item.feeType} onChange={(event) => updateInstallment(index, 'feeType', event.target.value)} placeholder={`Installment ${index + 1}`} /></label>
                <label>Amount (INR)<input required type="number" min="0.01" step="0.01" value={item.amount} onChange={(event) => updateInstallment(index, 'amount', event.target.value)} /></label>
                <label>Due date<input required type="date" value={item.dueDate} onChange={(event) => updateInstallment(index, 'dueDate', event.target.value)} /></label>
                {form.installments.length > 1 && <button type="button" className="icon-btn danger" aria-label={`Remove fee item ${index + 1}`} onClick={() => setForm((current) => ({ ...current, installments: current.installments.filter((_, itemIndex) => itemIndex !== index) }))}><Trash2 size={15}/></button>}
              </div>
            ))}
            <button type="submit" className="primary-btn" disabled={saving}>{saving ? 'Generating dues…' : 'Save plan & generate dues'}</button>
          </form>
        )}

        <div className="panel table-panel">
          <div className="table-toolbar">
            <div><strong>Fee plans</strong><p className="muted-text">Plans apply automatically to matching active students.</p></div>
            <span className="result-count">{plans.length} plans</span>
          </div>
          {loading ? <div className="empty-state">Loading fee plans…</div> : !plans.length ? (
            <div className="empty-state"><strong>No fee plans yet</strong><span>Create a plan to automatically assign dues.</span></div>
          ) : (
            <div className="fee-plan-list">
              {plans.map((plan) => (
                <article className={`fee-plan-card ${plan.status === 'archived' ? 'archived' : ''}`} key={plan.id}>
                  <div className="fee-plan-card-head">
                    <div><span className="eyebrow">{plan.academicYear} · {plan.className || 'All classes'}</span><strong>{plan.planName}</strong></div>
                    <span className={`table-status ${plan.status === 'active' ? 'active' : 'inactive'}`}>{plan.status}</span>
                  </div>
                  <ul>
                    {plan.installments.map((item) => (
                      <li key={item.id}><span>{item.feeType} · due {item.dueDate}</span><strong>₹{Number(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></li>
                    ))}
                  </ul>
                  {canManage && <button type="button" className={`text-action ${plan.status === 'active' ? 'danger' : ''}`} onClick={() => setPlanStatus(plan, plan.status === 'active' ? 'archived' : 'active')}>
                    {plan.status === 'active' ? <><Archive size={14}/> Archive plan</> : <><RotateCcw size={14}/> Activate plan</>}
                  </button>}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
