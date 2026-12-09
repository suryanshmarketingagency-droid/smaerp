import { useEffect, useState } from 'react';
import {
  Archive, Building2, CalendarDays, CircleDollarSign, Mail,
  Pencil, Phone, Plus, RefreshCw, RotateCcw, Search, Target, Users, X
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import api from '../services/api';
import '../operations.css';

const statuses = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const emptyLead = {
  leadName: '',
  institutionType: 'school',
  connectionStatus: 'not_connected',
  contactName: '',
  phone: '',
  email: '',
  source: 'Website',
  status: 'new',
  estimatedValue: '',
  nextFollowUp: '',
  notes: ''
};

function localDateString() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatAmount(value) {
  if (value === null || value === undefined || value === '') return '—';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value));
}

function formatDate(value) {
  if (!value) return 'Not scheduled';
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

function titleCase(value) {
  return value ? value[0].toUpperCase() + value.slice(1) : '';
}

export default function Leads() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [leads, setLeads] = useState([]);
  const [summary, setSummary] = useState(null);
  const [search, setSearch] = useState('');
  const [editingLead, setEditingLead] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyLead);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const status = searchParams.get('status') || 'all';
  const connectionStatus = searchParams.get('connectionStatus') || 'all';
  const followUp = searchParams.get('followUp') || '';
  const showArchived = searchParams.get('archived') === 'true';

  async function load() {
    try {
      setLoading(true);
      const [leadResponse, summaryResponse] = await Promise.all([
        api.get('/leads', {
          params: {
            search, status, connectionStatus, archived: showArchived, followUp
          }
        }),
        api.get('/leads/summary')
      ]);
      setLeads(leadResponse.data.leads || []);
      setSummary(summaryResponse.data.summary || null);
      setError('');
    } catch (loadError) {
      setError(loadError.response?.data?.message || 'Unable to load CRM leads.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [search, status, connectionStatus, followUp, showArchived]);

  function updateFilter(key, value) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (!value || value === 'all') next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });
  }

  function openNewLead() {
    setEditingLead(null);
    setForm(emptyLead);
    setShowForm(true);
    setError('');
  }

  function editLead(lead) {
    setEditingLead(lead);
    setShowForm(true);
    setForm({
      leadName: lead.leadName || '',
      institutionType: lead.institutionType || 'school',
      connectionStatus: lead.connectionStatus || 'not_connected',
      contactName: lead.contactName || '',
      phone: lead.phone || '',
      email: lead.email || '',
      source: lead.source || 'Other',
      status: lead.status || 'new',
      estimatedValue: lead.estimatedValue ?? '',
      nextFollowUp: lead.nextFollowUp || '',
      notes: lead.notes || ''
    });
    setError('');
  }

  async function saveLead(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (editingLead) await api.put(`/leads/${editingLead.id}`, form);
      else await api.post('/leads', form);
      setEditingLead(null);
      setForm(emptyLead);
      setShowForm(false);
      window.dispatchEvent(new Event('crm-leads-updated'));
      await load();
    } catch (saveError) {
      setError(saveError.response?.data?.message || 'Unable to save this lead.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleArchive(lead) {
    const archived = !lead.isArchived;
    const action = archived ? 'archive' : 'restore';
    if (archived && !window.confirm(`Archive lead "${lead.leadName}"? Its history will be kept and it can be restored later.`)) return;
    setBusy(true);
    setError('');
    try {
      await api.patch(`/leads/${lead.id}/archive`, { archived });
      window.dispatchEvent(new Event('crm-leads-updated'));
      await load();
    } catch (archiveError) {
      setError(archiveError.response?.data?.message || `Unable to ${action} this lead.`);
    } finally {
      setBusy(false);
    }
  }

  const statCards = [
    { label: 'Active leads', value: summary?.total ?? 0, Icon: Target, tone: 'blue' },
    { label: 'New leads', value: summary?.newLeads ?? 0, Icon: Users, tone: 'violet' },
    { label: 'Follow-ups due', value: summary?.followUpsDue ?? 0, Icon: CalendarDays, tone: 'orange' },
    { label: 'Pipeline value', value: formatAmount(summary?.pipelineValue), Icon: CircleDollarSign, tone: 'green' }
  ];

  return (
    <div className="page crm-leads-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SUPER ADMIN · CRM</span>
          <h1>Lead management</h1>
          <p>Track prospective schools and colleges through your sales pipeline.</p>
        </div>
        <div className="crm-heading-actions">
          <button className="icon-btn" type="button" onClick={load} title="Refresh leads" aria-label="Refresh leads"><RefreshCw size={16} /></button>
          {!showArchived && <button className="primary-btn" type="button" onClick={openNewLead}><Plus size={16} /> Add lead</button>}
        </div>
      </div>

      {error && !showForm && <div className="error-box" role="alert">{error}</div>}

      <div className="stats-grid crm-lead-stats">
        {statCards.map(({ label, value, Icon, tone }) => (
          <div className="stat-card" key={label}>
            <div className={`stat-icon ${tone}`}><Icon size={19} /></div>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <section className="panel crm-leads-panel">
        <div className="crm-lead-toolbar">
          <label className="crm-lead-search">
            <Search size={16} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search lead, contact, phone or email" />
          </label>
          <label className="crm-lead-filter">Pipeline stage
            <select value={status} onChange={(event) => updateFilter('status', event.target.value)}>
              <option value="all">All stages</option>
              {statuses.map((item) => <option key={item} value={item}>{titleCase(item)}</option>)}
            </select>
          </label>
          <label className="crm-lead-filter crm-connection-filter">Connection
            <select value={connectionStatus} onChange={(event) => updateFilter('connectionStatus', event.target.value)}>
              <option value="all">All leads</option>
              <option value="connected">Connected</option>
              <option value="not_connected">Not connected</option>
            </select>
          </label>
          <button className={`secondary-btn crm-followup-toggle ${followUp ? 'selected' : ''}`} type="button" onClick={() => updateFilter('followUp', followUp ? '' : 'due')}>
            <CalendarDays size={15} /> {followUp ? 'All follow-ups' : 'Follow-ups due'}
          </button>
          <button className={`secondary-btn crm-archive-toggle ${showArchived ? 'selected' : ''}`} type="button" onClick={() => updateFilter('archived', showArchived ? '' : 'true')}>
            {showArchived ? <><RotateCcw size={15} /> Active leads</> : <><Archive size={15} /> Archived</>}
          </button>
        </div>

        {loading ? <div className="empty-state"><strong>Loading leads…</strong></div> : (
          <div className="table-wrap crm-leads-table-wrap">
            <table className="crm-leads-table">
              <thead>
                <tr><th>LEAD</th><th>INSTITUTION</th><th>CONTACT</th><th>CONNECTION</th><th>SOURCE</th><th>STAGE</th><th>FOLLOW-UP</th><th>EST. VALUE</th><th>ACTIONS</th></tr>
              </thead>
              <tbody>
                {leads.map((lead) => {
                  const followUpIsDue = lead.nextFollowUp
                    && lead.nextFollowUp <= localDateString()
                    && !['won', 'lost'].includes(lead.status);
                  return (
                    <tr key={lead.id}>
                      <td><div className="crm-lead-primary"><strong>{lead.leadName}</strong><small>{lead.leadNo}</small></div></td>
                      <td><span className="crm-institution-type"><Building2 size={14} /> {titleCase(lead.institutionType)}</span></td>
                      <td>
                        <div className="crm-contact-cell">
                          <strong>{lead.contactName || 'No contact name'}</strong>
                          {lead.phone && <span><Phone size={12} /> {lead.phone}</span>}
                          {lead.email && <span><Mail size={12} /> {lead.email}</span>}
                        </div>
                      </td>
                      <td><span className={`crm-connection-status ${lead.connectionStatus}`}>
                        {lead.connectionStatus === 'connected' ? 'Connected' : 'Not connected'}
                      </span></td>
                      <td>{lead.source}</td>
                      <td><span className={`crm-stage crm-stage-${lead.status}`}>{titleCase(lead.status)}</span></td>
                      <td className={followUpIsDue ? 'crm-followup-due' : ''}>{formatDate(lead.nextFollowUp)}</td>
                      <td>{formatAmount(lead.estimatedValue)}</td>
                      <td>
                        <div className="table-actions">
                          {!lead.isArchived && <button className="text-action" type="button" onClick={() => editLead(lead)} aria-label={`Edit ${lead.leadName}`}><Pencil size={14} /> Edit</button>}
                          <button className={`text-action ${lead.isArchived ? '' : 'danger'}`} type="button" disabled={busy} onClick={() => toggleArchive(lead)}>
                            {lead.isArchived ? <><RotateCcw size={14} /> Restore</> : <><Archive size={14} /> Archive</>}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!leads.length && <tr><td colSpan="9"><div className="empty-state">{showArchived ? 'No archived leads.' : 'No leads match these filters.'}</div></td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showForm && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) { setEditingLead(null); setForm(emptyLead); setShowForm(false); }
        }}>
          <form className="modal crm-lead-modal" onSubmit={saveLead}>
            <div className="modal-head">
              <div><span className="eyebrow">{editingLead ? 'UPDATE CRM RECORD' : 'NEW CRM RECORD'}</span><h2>{editingLead ? 'Edit lead' : 'Add a lead'}</h2></div>
              <button type="button" className="icon-btn" onClick={() => { setEditingLead(null); setForm(emptyLead); setShowForm(false); }} aria-label="Close"><X /></button>
            </div>
            {error && <div className="error-box" role="alert">{error}</div>}
            <div className="form-grid crm-lead-form-grid">
              <label className="span-2">Lead / institution name<input value={form.leadName} onChange={(event) => setForm({ ...form, leadName: event.target.value })} maxLength={150} required autoFocus /></label>
              <label>Institution type<select value={form.institutionType} onChange={(event) => setForm({ ...form, institutionType: event.target.value })}><option value="school">School</option><option value="college">College</option><option value="institute">Institute</option><option value="other">Other</option></select></label>
              <label>Connection status<select value={form.connectionStatus} onChange={(event) => setForm({ ...form, connectionStatus: event.target.value })}><option value="not_connected">Not connected</option><option value="connected">Connected</option></select></label>
              <label>Contact person<input value={form.contactName} onChange={(event) => setForm({ ...form, contactName: event.target.value })} maxLength={150} /></label>
              <label>Phone<input type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} maxLength={40} /></label>
              <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} maxLength={190} /></label>
              <label>Lead source<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option>Website</option><option>Referral</option><option>Social media</option><option>Campaign</option><option>Walk-in</option><option>Other</option></select></label>
              <label>Pipeline stage<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>{statuses.map((item) => <option key={item} value={item}>{titleCase(item)}</option>)}</select></label>
              <label>Estimated value (INR)<input type="number" min="0" max="9999999999.99" step="0.01" value={form.estimatedValue} onChange={(event) => setForm({ ...form, estimatedValue: event.target.value })} placeholder="Optional" /></label>
              <label>Next follow-up<input type="date" value={form.nextFollowUp} onChange={(event) => setForm({ ...form, nextFollowUp: event.target.value })} /></label>
              <label className="span-2">Notes<textarea rows="4" maxLength={2000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Meeting notes, requirements, next steps…" /></label>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => { setEditingLead(null); setForm(emptyLead); setShowForm(false); }}>Cancel</button>
              <button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Saving…' : editingLead ? 'Save changes' : 'Create lead'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
