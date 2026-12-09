import { useEffect, useMemo, useState } from 'react';
import {
  Building2, CheckCircle2, CreditCard, FileText, Plus, Printer, RefreshCw, ShieldCheck, Trash2, X
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { operationModules } from './operationsConfig';
import '../operations.css';

const emptyPlan = {
  planName: '',
  description: '',
  amount: '',
  currency: 'INR',
  billingCycle: 'monthly',
  studentLimit: '',
  staffLimit: '',
  modules: [],
  isActive: true
};

const paymentMethods = ['cash', 'upi', 'bank transfer', 'cheque', 'card'];

function formatAmount(amount, currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'INR' }).format(Number(amount || 0));
}

function formatDate(value) {
  if (!value) return '—';
  return String(value).slice(0, 10);
}

function billingCycleLabel(cycle) {
  return {
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly',
    trial_7_days: '7-day demo trial'
  }[cycle] || cycle;
}

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function numberToWords(value) {
  const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const scales = ['', 'thousand', 'million', 'billion'];
  const underThousand = (number) => {
    if (number < 20) return small[number];
    if (number < 100) return `${tens[Math.floor(number / 10)]}${number % 10 ? ` ${small[number % 10]}` : ''}`;
    return `${small[Math.floor(number / 100)]} hundred${number % 100 ? ` ${underThousand(number % 100)}` : ''}`;
  };
  if (!Number.isSafeInteger(value) || value < 0 || value >= 1_000_000_000_000) return '';
  if (value === 0) return 'zero';
  const groups = [];
  let remaining = value;
  let scaleIndex = 0;
  while (remaining) {
    const group = remaining % 1000;
    if (group) groups.unshift(`${underThousand(group)}${scales[scaleIndex] ? ` ${scales[scaleIndex]}` : ''}`);
    else groups.unshift('');
    remaining = Math.floor(remaining / 1000);
    scaleIndex += 1;
  }
  return groups.filter(Boolean).join(' ');
}

function amountInWords(amount, currency) {
  const cents = Math.round(Number(amount || 0) * 100);
  if (!Number.isSafeInteger(cents) || cents < 0) return '';
  const major = Math.floor(cents / 100);
  const minor = cents % 100;
  if (currency === 'INR') {
    return `${numberToWords(major)} rupees${minor ? ` and ${numberToWords(minor)} paise` : ''} only`;
  }
  return `${numberToWords(major)} ${currency}${minor ? ` and ${numberToWords(minor)} ${currency} cents` : ''} only`;
}

export default function Subscriptions() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState('subscriptions');
  const [summary, setSummary] = useState(null);
  const [plans, setPlans] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showPlanForm, setShowPlanForm] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState(null);
  const [planForm, setPlanForm] = useState(emptyPlan);
  const [assignSchool, setAssignSchool] = useState(null);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [invoiceDueDate, setInvoiceDueDate] = useState('');
  const [invoiceDetail, setInvoiceDetail] = useState(null);
  const [paymentForm, setPaymentForm] = useState({ amount: '', method: 'cash', reference: '', notes: '', paidAt: new Date().toISOString().slice(0, 10) });

  async function load() {
    try {
      setLoading(true);
      const [summaryResponse, planResponse, schoolResponse, invoiceResponse] = await Promise.all([
        api.get('/subscriptions/summary'),
        api.get('/subscriptions/plans'),
        api.get('/subscriptions/schools'),
        api.get('/subscriptions/invoices')
      ]);
      setSummary(summaryResponse.data.summary);
      setPlans(planResponse.data.plans || []);
      setSubscriptions(schoolResponse.data.subscriptions || []);
      setInvoices(invoiceResponse.data.invoices || []);
      setError('');
    } catch (loadError) {
      setError(loadError.response?.data?.message || 'Unable to load subscription billing data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  const activePlans = useMemo(() => plans.filter((plan) => plan.isActive), [plans]);
  const selectedPlan = activePlans.find((plan) => String(plan.id) === selectedPlanId);
  const focusedSchoolId = searchParams.get('schoolId');
  const invoiceMonths = { monthly: 1, quarterly: 3, yearly: 12 }[invoiceDetail?.invoice.billingCycle] || 1;

  function startPlanEdit(plan) {
    setEditingPlanId(plan.id);
    setPlanForm({
      planName: plan.planName,
      description: plan.description || '',
      amount: String(plan.amount),
      currency: plan.currency || 'INR',
      billingCycle: plan.billingCycle,
      studentLimit: plan.studentLimit ?? '',
      staffLimit: plan.staffLimit ?? '',
      modules: plan.modules || [],
      isActive: Boolean(plan.isActive)
    });
    setShowPlanForm(true);
  }

  function toggleModule(module) {
    setPlanForm((current) => ({
      ...current,
      modules: current.modules.includes(module)
        ? current.modules.filter((value) => value !== module)
        : [...current.modules, module]
    }));
  }

  async function savePlan(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = {
        ...planForm,
        studentLimit: planForm.studentLimit === '' ? null : Number(planForm.studentLimit),
        staffLimit: planForm.staffLimit === '' ? null : Number(planForm.staffLimit)
      };
      if (editingPlanId) await api.put(`/subscriptions/plans/${editingPlanId}`, payload);
      else await api.post('/subscriptions/plans', payload);
      setShowPlanForm(false);
      setEditingPlanId(null);
      setPlanForm(emptyPlan);
      await load();
    } catch (saveError) {
      setError(saveError.response?.data?.message || 'Unable to save the plan.');
    } finally {
      setBusy(false);
    }
  }

  function openAssign(school) {
    setAssignSchool(school);
    setSelectedPlanId(activePlans[0] ? String(activePlans[0].id) : '');
    setInvoiceDueDate('');
  }

  async function setPlanAvailability(plan, isActive) {
    if (!isActive && !window.confirm(`Archive "${plan.planName}"? Existing subscriptions and invoices will be kept.`)) return;
    setError('');
    try {
      await api.put(`/subscriptions/plans/${plan.id}`, {
        planName: plan.planName,
        description: plan.description || '',
        amount: plan.amount,
        currency: plan.currency || 'INR',
        billingCycle: plan.billingCycle,
        studentLimit: plan.studentLimit,
        staffLimit: plan.staffLimit,
        modules: plan.modules || [],
        isActive
      });
      await load();
    } catch (planError) {
      setError(planError.response?.data?.message || 'Unable to update plan availability.');
    }
  }

  async function assignSubscription(event) {
    event.preventDefault();
    if (!assignSchool || !selectedPlanId) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.post(`/subscriptions/schools/${assignSchool.schoolId}/assign`, {
        planId: Number(selectedPlanId),
        ...(selectedPlan?.billingCycle !== 'trial_7_days' ? { dueDate: invoiceDueDate } : {})
      });
      setAssignSchool(null);
      setTab(data.invoiceId ? 'invoices' : 'subscriptions');
      setNotice(data.message || '');
      await load();
      if (data.invoiceId) await openInvoice(data.invoiceId);
    } catch (assignError) {
      setError(assignError.response?.data?.message || 'Unable to assign this subscription.');
    } finally {
      setBusy(false);
    }
  }

  async function cancelSubscription(subscription) {
    if (!window.confirm(`Cancel the subscription for ${subscription.schoolName}? Access will be restricted immediately. Recorded payments are not refunded.`)) return;
    setError('');
    try {
      await api.post(`/subscriptions/${subscription.subscriptionId}/cancel`);
      await load();
    } catch (cancelError) {
      setError(cancelError.response?.data?.message || 'Unable to cancel the subscription.');
    }
  }

  async function openInvoice(invoiceId) {
    setError('');
    try {
      const { data } = await api.get(`/subscriptions/invoices/${invoiceId}`);
      setInvoiceDetail(data);
      const balance = Number(data.invoice.amount) - Number(data.invoice.amountPaid);
      setPaymentForm((current) => ({ ...current, amount: balance > 0 ? balance.toFixed(2) : '' }));
    } catch (invoiceError) {
      setError(invoiceError.response?.data?.message || 'Unable to load invoice details.');
    }
  }

  function openPendingInvoice(invoiceNo) {
    const invoice = invoices.find((item) => item.invoiceNo === invoiceNo);
    if (!invoice) return;
    setTab('invoices');
    openInvoice(invoice.id);
  }

  async function voidInvoice(invoiceId) {
    if (!window.confirm('Void this unpaid invoice? This cannot be undone.')) return;
    setError('');
    try {
      await api.post(`/subscriptions/invoices/${invoiceId}/void`);
      setInvoiceDetail(null);
      await load();
    } catch (voidError) {
      setError(voidError.response?.data?.message || 'Unable to void the invoice.');
    }
  }

  async function recordPayment(event) {
    event.preventDefault();
    if (!invoiceDetail) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/subscriptions/invoices/${invoiceDetail.invoice.id}/payments`, paymentForm);
      await Promise.all([load(), openInvoice(invoiceDetail.invoice.id)]);
    } catch (paymentError) {
      setError(paymentError.response?.data?.message || 'Unable to record payment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page subscription-console">
      <div className="page-heading">
        <div>
          <span className="eyebrow">PLATFORM BILLING</span>
          <h1>Subscriptions &amp; billing</h1>
          <p>Configure plans, assign subscriptions, and track manual payments and invoices.</p>
        </div>
        {tab === 'plans' && (
          <button className="primary-btn" type="button" onClick={() => {
            setEditingPlanId(null);
            setPlanForm(emptyPlan);
            setShowPlanForm(true);
          }}>
            <Plus size={16} /> New plan
          </button>
        )}
        <button className="icon-btn" type="button" onClick={load} title="Refresh billing data"><RefreshCw size={16} /></button>
      </div>

      {error && <div className="error-box" role="alert">{error}</div>}
      {notice && <div className="success-box" role="status">{notice}</div>}

      {summary && (
        <div className="stats-grid subscription-stats">
          {[
            ['Institutions', summary.institutions, Building2],
            ['Active subscriptions', summary.activeSubscriptions, ShieldCheck],
            ['Inactive subscriptions', summary.inactiveSubscriptions, CreditCard],
            ['Outstanding invoices', summary.outstandingInvoices, FileText]
          ].map(([label, value, Icon]) => (
            <div className="stat-card" key={label}>
              <div className="stat-icon blue"><Icon size={19} /></div>
              <span>{label}</span>
              <strong>{value ?? 0}</strong>
            </div>
          ))}
        </div>
      )}

      <div className="subscription-tabs" role="tablist" aria-label="Subscription billing">
        {[
          ['subscriptions', 'Institutions & subscriptions'],
          ['plans', 'Plans'],
          ['invoices', 'Invoices & payments']
        ].map(([key, label]) => (
          <button type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''}
            key={key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {loading ? <div className="empty-state"><strong>Loading billing data…</strong></div> : (
        <>
          {tab === 'plans' && (
            <section className="subscription-plan-grid">
              {!plans.length && <div className="panel empty-state"><strong>No plans configured</strong><span>Create a plan before assigning subscriptions.</span></div>}
              {plans.map((plan) => (
                <article className={`panel subscription-plan-card ${!plan.isActive ? 'inactive-plan' : ''}`} key={plan.id}>
                  <div className="subscription-plan-header">
                    <div><span className="eyebrow">{billingCycleLabel(plan.billingCycle)}</span><h2>{plan.planName}</h2></div>
                    <strong>{formatAmount(plan.amount, plan.currency)}</strong>
                  </div>
                  <p>{plan.description || 'No plan description.'}</p>
                  <div className="subscription-plan-limits">
                    <span>{plan.studentLimit ?? 'Unlimited'} students</span>
                    <span>{plan.staffLimit ?? 'Unlimited'} staff</span>
                  </div>
                  <div className="subscription-plan-modules">
                    {(plan.modules || []).map((module) => (
                      <span className="mini-tag" key={module}>
                        {operationModules.find(([key]) => key === module)?.[1] || module}
                      </span>
                    ))}
                    {!plan.modules?.length && <small>No modules included</small>}
                  </div>
                  <div className="subscription-plan-actions">
                    <span className={`table-status ${plan.isActive ? 'active' : 'inactive'}`}>{plan.isActive ? 'Active' : 'Archived'}</span>
                    <button className="text-action" type="button" onClick={() => startPlanEdit(plan)}>Edit plan</button>
                    <button className={`text-action ${plan.isActive ? 'danger' : ''}`} type="button" onClick={() => setPlanAvailability(plan, !plan.isActive)}>
                      {plan.isActive ? <><Trash2 size={14}/> Archive plan</> : 'Activate plan'}
                    </button>
                  </div>
                </article>
              ))}
            </section>
          )}

          {tab === 'subscriptions' && (
            <div className="panel table-panel">
              <div className="table-wrap">
                <table>
                  <thead><tr><th>INSTITUTION</th><th>PLAN</th><th>STATUS</th><th>VALID THROUGH</th><th>LIMITS</th><th>INVOICE</th><th>ACTIONS</th></tr></thead>
                  <tbody>
                    {subscriptions.map((subscription) => (
                      <tr className={String(subscription.schoolId) === focusedSchoolId ? 'focused-row' : ''} key={subscription.schoolId}>
                        <td><div className="student-cell"><div className="student-avatar"><Building2 size={15} /></div><div><strong>{subscription.schoolName}</strong><small>{subscription.code} · {subscription.institutionType || 'school'}</small><small>Subscription: {subscription.subscriptionNo || 'Not assigned'}</small></div></div></td>
                        <td>{subscription.planName || 'Not assigned'}</td>
                        <td><span className={`table-status ${subscription.subscriptionStatus}`}>{subscription.subscriptionStatus}</span></td>
                        <td>{formatDate(subscription.expiresOn)}</td>
                        <td>{subscription.studentLimit ?? 'Unlimited'} students / {subscription.staffLimit ?? 'Unlimited'} staff</td>
                        <td>{subscription.pendingInvoice
                          ? <button className="text-action" type="button" onClick={() => openPendingInvoice(subscription.pendingInvoice)}>{subscription.pendingInvoice}</button>
                          : '—'}</td>
                        <td><div className="table-actions">
                          <button className="text-action" type="button" disabled={!activePlans.length || Boolean(subscription.pendingInvoice)} onClick={() => openAssign(subscription)}>
                            {subscription.subscriptionId ? 'Renew / change plan' : 'Assign plan'}
                          </button>
                          {subscription.subscriptionStatus === 'active' && !subscription.pendingInvoice && (
                            <button className="text-action danger" type="button" onClick={() => cancelSubscription(subscription)}>Cancel</button>
                          )}
                        </div></td>
                      </tr>
                    ))}
                    {!subscriptions.length && <tr><td colSpan="7"><div className="empty-state">No institutions registered.</div></td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'invoices' && (
            <div className="panel table-panel">
              <div className="table-wrap">
                <table>
                  <thead><tr><th>INVOICE</th><th>INSTITUTION</th><th>PLAN</th><th>AMOUNT</th><th>PAID</th><th>PERIOD</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
                  <tbody>
                    {invoices.map((invoice) => (
                      <tr key={invoice.id}>
                        <td><strong>{invoice.invoiceNo}</strong><small className="table-subtext">Issued {formatDate(invoice.issueDate)}</small><small className="table-subtext">Due {formatDate(invoice.dueDate)}</small></td>
                        <td>{invoice.schoolName}</td>
                        <td>{invoice.planName}</td>
                        <td>{formatAmount(invoice.amount, invoice.currency)}</td>
                        <td>{formatAmount(invoice.amountPaid, invoice.currency)}</td>
                        <td>{formatDate(invoice.periodStart)} – {formatDate(invoice.periodEnd)}</td>
                        <td><span className={`table-status ${invoice.status}`}>{invoice.status}</span></td>
                        <td><div className="table-actions">
                          <button className="text-action" type="button" onClick={() => openInvoice(invoice.id)}>View / print</button>
                          {['unpaid', 'partial'].includes(invoice.status) && (
                            <button className="text-action" type="button" onClick={() => openInvoice(invoice.id)}>Record payment</button>
                          )}
                          {invoice.status === 'unpaid' && (
                            <button className="text-action danger" type="button" onClick={() => voidInvoice(invoice.id)}>Void</button>
                          )}
                        </div></td>
                      </tr>
                    ))}
                    {!invoices.length && <tr><td colSpan="8"><div className="empty-state">Invoices will appear when a plan is assigned to an institution.</div></td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {showPlanForm && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowPlanForm(false);
        }}>
          <form className="modal subscription-modal" onSubmit={savePlan}>
            <div className="modal-head">
              <div><span className="eyebrow">{editingPlanId ? 'UPDATE PLAN' : 'NEW PLAN'}</span><h2>{editingPlanId ? 'Edit subscription plan' : 'Create subscription plan'}</h2></div>
              <button type="button" className="icon-btn" onClick={() => setShowPlanForm(false)} aria-label="Close"><X /></button>
            </div>
            <div className="form-grid">
              <label className="span-2">Plan name<input value={planForm.planName} onChange={(event) => setPlanForm({ ...planForm, planName: event.target.value })} required maxLength={100} /></label>
              <label className="span-2">Description<input value={planForm.description} onChange={(event) => setPlanForm({ ...planForm, description: event.target.value })} maxLength={500} /></label>
              <label>Price{planForm.billingCycle === 'trial_7_days' && <small>Demo trials are free</small>}<input type="number" min="0" step="0.01" value={planForm.amount} onChange={(event) => setPlanForm({ ...planForm, amount: event.target.value })} readOnly={planForm.billingCycle === 'trial_7_days'} required /></label>
              <label>Currency<input value={planForm.currency} onChange={(event) => setPlanForm({ ...planForm, currency: event.target.value.toUpperCase() })} maxLength={3} minLength={3} required /></label>
              <label>Billing cycle<select value={planForm.billingCycle} onChange={(event) => {
                const billingCycle = event.target.value;
                setPlanForm({ ...planForm, billingCycle, ...(billingCycle === 'trial_7_days' ? { amount: '0' } : {}) });
              }}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option><option value="trial_7_days">7-day demo trial</option></select></label>
              <label>Student limit <small>Leave blank for unlimited</small><input type="number" min="1" step="1" value={planForm.studentLimit} onChange={(event) => setPlanForm({ ...planForm, studentLimit: event.target.value })} /></label>
              <label>Staff limit <small>Leave blank for unlimited</small><input type="number" min="1" step="1" value={planForm.staffLimit} onChange={(event) => setPlanForm({ ...planForm, staffLimit: event.target.value })} /></label>
              <label className="plan-active-toggle"><input type="checkbox" checked={planForm.isActive} onChange={(event) => setPlanForm({ ...planForm, isActive: event.target.checked })} /> Available for new subscriptions</label>
              <fieldset className="plan-module-picker span-2">
                <legend>Included modules</legend>
                <div>{operationModules.map(([key, label]) => (
                  <label key={key}><input type="checkbox" checked={planForm.modules.includes(key)} onChange={() => toggleModule(key)} /> {label}</label>
                ))}</div>
              </fieldset>
              <p className="muted-text span-2">Plan edits apply to future subscriptions and renewals. Existing subscriptions keep their purchased modules and limits until their next paid term.</p>
            </div>
            <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setShowPlanForm(false)}>Cancel</button><button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save plan'}</button></div>
          </form>
        </div>
      )}

      {assignSchool && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setAssignSchool(null);
        }}>
          <form className="modal subscription-modal" onSubmit={assignSubscription}>
            <div className="modal-head">
              <div><span className="eyebrow">SUBSCRIPTION</span><h2>{assignSchool.schoolName}</h2></div>
              <button type="button" className="icon-btn" onClick={() => setAssignSchool(null)} aria-label="Close"><X /></button>
            </div>
            {activePlans.length ? (
              <>
                <label className="subscription-plan-select">Plan
                  <select value={selectedPlanId} onChange={(event) => setSelectedPlanId(event.target.value)} required>
                    {activePlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.planName} · {formatAmount(plan.amount, plan.currency)} / {billingCycleLabel(plan.billingCycle)}</option>)}
                  </select>
                </label>
                {selectedPlan?.billingCycle === 'trial_7_days' ? (
                  <p className="muted-text">This free demo trial activates immediately for seven days. No invoice or payment is required.</p>
                ) : (
                  <>
                    <label className="subscription-plan-select">Invoice due date
                      <input type="date" value={invoiceDueDate} min={localDateString()} onChange={(event) => setInvoiceDueDate(event.target.value)} required />
                    </label>
                    <p className="muted-text">An invoice will be generated with no discount. Choose its due date below. The plan activates only after full payment; a renewal begins after the current paid term ends. Record manual payment from the invoice details.</p>
                  </>
                )}
                <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setAssignSchool(null)}>Cancel</button><button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Generating…' : 'Generate invoice'}</button></div>
              </>
            ) : <div className="empty-state"><strong>No active plans</strong><span>Create an active plan before assigning a subscription.</span><button type="button" className="secondary-btn" onClick={() => { setAssignSchool(null); setTab('plans'); }}>Manage plans</button></div>}
          </form>
        </div>
      )}

      {invoiceDetail && (
        <div className="modal-backdrop invoice-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setInvoiceDetail(null);
        }}>
          <div className="modal invoice-modal">
            <div className="invoice-modal-actions">
              <button type="button" className="secondary-btn" onClick={() => window.print()}><Printer size={15} /> Print invoice</button>
              <button type="button" className="icon-btn" onClick={() => setInvoiceDetail(null)} aria-label="Close"><X /></button>
            </div>
            <section className="invoice-print-area">
              <header className="agency-invoice-header">
                <div className="agency-invoice-brand">
                  <div className="agency-invoice-logo" aria-hidden="true"><span>SMA</span><small>AGENCY</small></div>
                  <div>
                    <h1>Suryansh Marketing Agency</h1>
                    <p className="agency-invoice-tagline">Grow Your Business Online</p>
                    <p>9555919640 · suryanshmarketingagency@gmail.com</p>
                  </div>
                </div>
                <div className="agency-invoice-meta">
                  <h2>INVOICE</h2>
                  <strong>{invoiceDetail.invoice.invoiceNo}</strong>
                  <span>Invoice date <b>{formatDate(invoiceDetail.invoice.issueDate)}</b></span>
                  <span>Due date <b>{formatDate(invoiceDetail.invoice.dueDate)}</b></span>
                </div>
              </header>
              <div className="agency-invoice-blue-rule" />
              <div className="agency-invoice-parties">
                <div>
                  <span className="agency-invoice-label">BILL TO</span>
                  <h2>{invoiceDetail.invoice.billToName || invoiceDetail.invoice.schoolName}</h2>
                  {invoiceDetail.invoice.billToCode && <p>{invoiceDetail.invoice.billToCode}</p>}
                  {(invoiceDetail.invoice.billToCity || invoiceDetail.invoice.billToState) && <p>{[invoiceDetail.invoice.billToCity, invoiceDetail.invoice.billToState].filter(Boolean).join(', ')}</p>}
                  {invoiceDetail.invoice.billToContact && <p>Contact: {invoiceDetail.invoice.billToContact}</p>}
                  {(invoiceDetail.invoice.billToPhone || invoiceDetail.invoice.billToEmail) && <p>{[invoiceDetail.invoice.billToPhone, invoiceDetail.invoice.billToEmail].filter(Boolean).join(' · ')}</p>}
                </div>
                <div className="agency-invoice-status">
                  <span className="agency-invoice-label">INVOICE STATUS</span>
                  <span className={`table-status ${invoiceDetail.invoice.status}`}>{invoiceDetail.invoice.status}</span>
                </div>
              </div>
              <div className="agency-invoice-section-title">SUBSCRIPTION BILLING</div>
              <div className="agency-invoice-table-wrap">
                <table className="agency-invoice-table">
                  <colgroup>
                    <col className="invoice-col-number" />
                    <col className="invoice-col-description" />
                    <col className="invoice-col-period" />
                    <col className="invoice-col-months" />
                    <col className="invoice-col-rate" />
                    <col className="invoice-col-amount" />
                  </colgroup>
                  <thead><tr><th>No.</th><th>Description</th><th>Billing period</th><th>Months</th><th>Rate</th><th>Amount</th></tr></thead>
                  <tbody>
                    <tr>
                      <td>1</td>
                      <td><strong>{invoiceDetail.invoice.planName}</strong><small>{invoiceDetail.invoice.billingCycle} subscription</small></td>
                      <td>{formatDate(invoiceDetail.invoice.periodStart)} – {formatDate(invoiceDetail.invoice.periodEnd)}</td>
                      <td>{invoiceMonths}</td>
                      <td>{formatAmount(Number(invoiceDetail.invoice.amount) / invoiceMonths, invoiceDetail.invoice.currency)}</td>
                      <td>{formatAmount(invoiceDetail.invoice.amount, invoiceDetail.invoice.currency)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="agency-invoice-summary">
                <div className="agency-invoice-totals">
                  <span>Subtotal <strong>{formatAmount(invoiceDetail.invoice.amount, invoiceDetail.invoice.currency)}</strong></span>
                  <span>Discount <strong>{formatAmount(0, invoiceDetail.invoice.currency)}</strong></span>
                  <span className="agency-invoice-grand-total">Grand total <strong>{formatAmount(invoiceDetail.invoice.amount, invoiceDetail.invoice.currency)}</strong></span>
                  <span>Paid <strong>{formatAmount(invoiceDetail.invoice.amountPaid, invoiceDetail.invoice.currency)}</strong></span>
                  <span>Balance due <strong>{formatAmount(Number(invoiceDetail.invoice.amount) - Number(invoiceDetail.invoice.amountPaid), invoiceDetail.invoice.currency)}</strong></span>
                </div>
              </div>
              <div className="agency-invoice-words">
                <span>AMOUNT IN WORDS</span>
                <strong>{amountInWords(invoiceDetail.invoice.amount, invoiceDetail.invoice.currency)}</strong>
              </div>
              <div className="agency-invoice-plan-details">
                <h3>PLAN DETAILS</h3>
                <p>{(invoiceDetail.invoice.modules || []).map((module) => operationModules.find(([key]) => key === module)?.[1] || module).join(' · ') || 'No modules included'}</p>
                <p>{invoiceDetail.invoice.studentLimit ?? 'Unlimited'} student accounts · {invoiceDetail.invoice.staffLimit ?? 'Unlimited'} staff accounts</p>
              </div>
              {!!invoiceDetail.payments.length && (
                <div className="invoice-payment-history">
                  <h3>Payment history</h3>
                  {invoiceDetail.payments.map((payment) => (
                    <div key={payment.id}><span>{payment.billingNo || 'Billing number pending'} · {formatDate(payment.paidAt)} · {payment.method}{payment.reference ? ` · ${payment.reference}` : ''}</span><strong>{formatAmount(payment.amount, invoiceDetail.invoice.currency)}</strong></div>
                  ))}
                </div>
              )}
              <div className="agency-invoice-terms">
                <h3>TERMS &amp; CONDITIONS</h3>
                <ol>
                  <li>{invoiceDetail.invoice.billingCycle} subscription plan for {formatAmount(Number(invoiceDetail.invoice.amount) / invoiceMonths, invoiceDetail.invoice.currency)} per month.</li>
                  <li>Payment is due by the due date shown on this invoice.</li>
                  <li>Software access remains active only while the subscription payment is up to date.</li>
                  <li>Payments made for the subscription are non-refundable.</li>
                </ol>
              </div>
              <footer className="agency-invoice-signatures">
                <span>Customer signature</span>
                <span>For Suryansh Marketing Agency<br /><strong>Authorized signature</strong></span>
              </footer>
              <div className="agency-invoice-footer">Thank you for your business · Suryansh Marketing Agency · 9555919640 · suryanshmarketingagency@gmail.com</div>
            </section>
            {['unpaid', 'partial'].includes(invoiceDetail.invoice.status) && (
              <form className="invoice-payment-form" onSubmit={recordPayment}>
                <h3><CreditCard size={16} /> Record manual payment</h3>
                <div className="form-grid">
                  <label>Amount<input type="number" min="0.01" step="0.01" max={(Number(invoiceDetail.invoice.amount) - Number(invoiceDetail.invoice.amountPaid)).toFixed(2)} value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: event.target.value })} required /></label>
                  <label>Method<select value={paymentForm.method} onChange={(event) => setPaymentForm({ ...paymentForm, method: event.target.value })}>{paymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
                  <label>Payment date<input type="date" value={paymentForm.paidAt} onChange={(event) => setPaymentForm({ ...paymentForm, paidAt: event.target.value })} required /></label>
                  <label>Reference<input value={paymentForm.reference} onChange={(event) => setPaymentForm({ ...paymentForm, reference: event.target.value })} maxLength={120} placeholder="Transaction / cheque number" /></label>
                </div>
                <div className="invoice-payment-actions"><button className="primary-btn" type="submit" disabled={busy}><CheckCircle2 size={15} /> {busy ? 'Recording…' : 'Record payment'}</button></div>
              </form>
            )}
            {invoiceDetail.invoice.status === 'unpaid' && (
              <div className="invoice-payment-actions">
                <button className="text-action danger" type="button" onClick={() => voidInvoice(invoiceDetail.invoice.id)}>Void unpaid invoice</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
