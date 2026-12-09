import { useEffect, useRef, useState } from 'react';
import { CalendarClock, CreditCard, X } from 'lucide-react';
import api from '../services/api';
import { operationModules } from '../pages/operationsConfig';

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatAmount(amount, currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'INR' }).format(Number(amount || 0));
}

function formatBillingCycle(cycle) {
  return {
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly',
    trial_7_days: '7-day demo trial'
  }[cycle] || cycle;
}

function formatDate(value) {
  if (!value) return '—';
  return String(value).slice(0, 10);
}

export default function SubscriptionRenewal() {
  const [portal, setPortal] = useState(null);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [dueDate, setDueDate] = useState(localDateString());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [portalFresh, setPortalFresh] = useState(false);
  const [open, setOpen] = useState(false);
  const portalRequestId = useRef(0);

  async function loadPortal() {
    const requestId = ++portalRequestId.current;
    setLoading(true);
    setPortalFresh(false);
    try {
      const { data } = await api.get('/subscriptions/portal');
      if (requestId !== portalRequestId.current) return null;
      setPortal(data);
      setSelectedPlanId((current) => data.plans?.some((plan) => String(plan.id) === current)
        ? current : String(data.plans?.[0]?.id || ''));
      setPortalFresh(true);
      setError('');
      window.dispatchEvent(new Event('subscription-renewal-updated'));
      return data;
    } catch (loadError) {
      if (requestId !== portalRequestId.current) return null;
      setError(loadError.response?.data?.message || 'Unable to load renewal plans.');
      return null;
    } finally {
      if (requestId === portalRequestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    const requestId = ++portalRequestId.current;
    setLoading(true);
    setPortalFresh(false);
    api.get('/subscriptions/portal').then(({ data }) => {
      if (!active || requestId !== portalRequestId.current) return;
      setPortal(data);
      setSelectedPlanId(String(data.plans?.[0]?.id || ''));
      setPortalFresh(true);
      window.dispatchEvent(new Event('subscription-renewal-updated'));
      const daysRemaining = data.subscription.daysUntilExpiry;
      const needsRenewal = data.subscription.status !== 'active'
        || (daysRemaining !== null && Number(daysRemaining) <= 7);
      if (needsRenewal && !data.scheduledRenewal) setOpen(true);
    }).catch((loadError) => {
      if (active && requestId === portalRequestId.current) {
        setError(loadError.response?.data?.message || 'Unable to load renewal plans.');
      }
    }).finally(() => {
      if (active && requestId === portalRequestId.current) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function openRenewal() {
      setOpen(true);
      setNotice('');
      setDueDate(localDateString());
      void loadPortal();
    }
    window.addEventListener('open-subscription-renewal', openRenewal);
    return () => window.removeEventListener('open-subscription-renewal', openRenewal);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const refresh = () => { void loadPortal(); };
    window.addEventListener('focus', refresh);
    const interval = window.setInterval(refresh, 60000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(interval);
    };
  }, [open]);

  async function submitUpgrade(event) {
    event.preventDefault();
    if (!portal || !portalFresh || !selectedPlanId || loading || portal.pendingInvoice || portal.scheduledRenewal) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.post(`/subscriptions/schools/${portal.schoolId}/assign`, {
        planId: Number(selectedPlanId),
        dueDate
      });
      setNotice(data.message || `Invoice ${data.invoiceNo} created. Plan access will update after payment is recorded.`);
      await loadPortal();
    } catch (submitError) {
      setError(submitError.response?.data?.message || 'Unable to create the renewal invoice.');
    } finally {
      setBusy(false);
    }
  }

  const selectedPlan = portal?.plans?.find((plan) => String(plan.id) === selectedPlanId);
  const daysUntilExpiry = portal?.subscription?.daysUntilExpiry;
  const expiryMessage = portal?.subscription?.status === 'expired'
    ? `Your ${portal.subscription.planName || 'subscription'} expired on ${formatDate(portal.subscription.expiresOn)}.`
    : portal?.subscription?.status === 'unsubscribed'
      ? 'Your institution does not have an active plan.'
      : daysUntilExpiry !== null && Number(daysUntilExpiry) <= 7
        ? `Your ${portal?.subscription?.planName || 'current plan'} expires in ${Math.max(Number(daysUntilExpiry), 0)} day${Math.abs(Number(daysUntilExpiry)) === 1 ? '' : 's'}.`
        : `Current plan: ${portal?.subscription?.planName || 'Not assigned'}${portal?.subscription?.expiresOn ? ` · expires ${formatDate(portal.subscription.expiresOn)}` : ''}.`;

  return <>
    <button className="plan-renewal-trigger" type="button" aria-expanded={open} aria-label="Renew or upgrade subscription plan" title="Renew or upgrade subscription plan" onClick={() => {
      window.dispatchEvent(new Event('open-subscription-renewal'));
    }}>
      <CreditCard size={15} /><span>Plans</span>
    </button>
    {open && (
      <div className="modal-backdrop plan-renewal-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}>
        <section className="modal plan-renewal-modal" role="dialog" aria-modal="true" aria-labelledby="plan-renewal-title">
          <div className="modal-head">
            <div>
              <span className="eyebrow">{portal?.schoolName || 'INSTITUTION'} PLAN</span>
              <h2 id="plan-renewal-title">Renew or upgrade plan</h2>
            </div>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close renewal options"><X /></button>
          </div>
          {portal && <div className="plan-renewal-status"><CalendarClock size={17} /><span>{expiryMessage}</span></div>}
          {loading && portal && <p className="plan-renewal-refreshing" role="status">Refreshing plan details…</p>}
          {loading && !portal && <div className="empty-state"><strong>Loading plans…</strong></div>}
          {error && <div className="error-box" role="alert">{error}</div>}
          {notice && <div className="success-box" role="status">{notice}</div>}
          {portal?.pendingInvoice && (
            <div className="plan-renewal-pending">
              <strong>Invoice {portal.pendingInvoice.invoiceNo} is {portal.pendingInvoice.status}</strong>
              <span>{portal.pendingInvoice.planName} · Balance {formatAmount(Number(portal.pendingInvoice.amount) - Number(portal.pendingInvoice.amountPaid), portal.pendingInvoice.currency)}</span>
              <small>Contact your platform administrator with this invoice number. Access updates after payment is recorded.</small>
            </div>
          )}
          {portal?.scheduledRenewal && (
            <div className="plan-renewal-pending">
              <strong>A renewal is already scheduled</strong>
              <span>{portal.scheduledRenewal.planName} · starts {formatDate(portal.scheduledRenewal.startsOn)}</span>
            </div>
          )}
          {portal && !portal.pendingInvoice && !portal.scheduledRenewal && (
            portal.plans.length ? (
              <form className="plan-renewal-form" onSubmit={submitUpgrade}>
                <label>Choose a plan
                  <select value={selectedPlanId} onChange={(event) => setSelectedPlanId(event.target.value)} required>
                    {portal.plans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.planName} · {formatAmount(plan.amount, plan.currency)} / {formatBillingCycle(plan.billingCycle)}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedPlan && (
                  <div className="plan-renewal-details">
                    <strong>{selectedPlan.planName} · {formatAmount(selectedPlan.amount, selectedPlan.currency)} / {formatBillingCycle(selectedPlan.billingCycle)}</strong>
                    <p>{selectedPlan.description || 'Plan features and limits are listed below.'}</p>
                    <div className="plan-renewal-limits">
                      <span>{selectedPlan.studentLimit ?? 'Unlimited'} students</span>
                      <span>{selectedPlan.staffLimit ?? 'Unlimited'} staff</span>
                    </div>
                    <div className="plan-renewal-modules">
                      {(selectedPlan.modules || []).map((module) => (
                        <span className="mini-tag" key={module}>
                          {operationModules.find(([key]) => key === module)?.[1] || module}
                        </span>
                      ))}
                      {!selectedPlan.modules?.length && <small>No modules included</small>}
                    </div>
                  </div>
                )}
                <label>Invoice due date
                  <input type="date" value={dueDate} min={localDateString()} onChange={(event) => setDueDate(event.target.value)} required />
                </label>
                <p className="muted-text">An invoice will be sent for manual payment. New plan features and limits unlock after the invoice is fully paid and the plan period begins.</p>
                <div className="modal-actions">
                  <button type="button" className="secondary-btn" onClick={() => setOpen(false)}>Close</button>
                  <button type="submit" className="primary-btn" disabled={busy || loading || !portalFresh || !selectedPlanId}>
                    {busy ? 'Creating invoice…' : loading ? 'Refreshing…' : 'Renew / upgrade'}
                  </button>
                </div>
              </form>
            ) : <div className="empty-state"><strong>No plans available</strong><span>Contact your platform administrator to configure subscription plans.</span></div>
          )}
        </section>
      </div>
    )}
  </>;
}
