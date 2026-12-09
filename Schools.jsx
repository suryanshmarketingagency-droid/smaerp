import { useEffect, useState } from 'react';
import { Building2, Plus, Search, Users, X, Pencil, Archive, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../services/api';

const emptyForm = {
  name: '',
  institutionType: 'school',
  email: '',
  phone: '',
  city: '',
  state: '',
  status: 'active',
  adminName: '',
  adminEmail: '',
  adminPassword: ''
};

export default function Schools() {
  const [schools, setSchools] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);

  async function load() {
    try {
      setLoading(true);
      const { data } = await api.get('/schools');
      setSchools(data.schools || []);
      setError('');
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to load schools.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function resetForm() {
    setForm(emptyForm);
    setEditingId(null);
  }

  function openCreate() {
    resetForm();
    setShow(true);
  }

  function openEdit(school) {
    setEditingId(school.id);
    setForm({
      name: school.name || '',
      code: school.code || '',
      institutionType: school.institutionType || 'school',
      email: school.email || '',
      phone: school.phone || '',
      city: school.city || '',
      state: school.state || '',
      status: school.status || 'active',
      adminName: '',
      adminEmail: '',
      adminPassword: ''
    });
    setShow(true);
  }

  function change(e) {
    const { name, value } = e.target;
    setForm((current) => ({ ...current, [name]: value }));
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');

    try {
      if (editingId) {
        await api.put(`/schools/${editingId}`, form);
        setSuccess('Institution details updated.');
      } else {
        const { data } = await api.post('/schools', form);
        setSuccess(`Institution number: ${data.schoolCode} · Admin staff number: ${data.adminStaffNo}`);
      }
      resetForm();
      setShow(false);
      await load();
    } catch (e) {
      setError(e.response?.data?.message || (editingId ? 'Unable to update school.' : 'Unable to create school.'));
    } finally {
      setSaving(false);
    }
  }

  async function changeSchoolStatus(school) {
    const shouldArchive = school.status === 'active';
    if (shouldArchive && !window.confirm(`Archive "${school.name}"? Its records and billing history will be retained.`)) return;
    setError('');
    setSuccess('');
    try {
      if (shouldArchive) {
        await api.delete(`/schools/${school.id}`);
        setSuccess(`${school.name} archived. Its records and billing history were retained.`);
      } else {
        await api.put(`/schools/${school.id}`, {
          name: school.name,
          institutionType: school.institutionType || 'school',
          email: school.email || '',
          phone: school.phone || '',
          city: school.city || '',
          state: school.state || '',
          status: 'active'
        });
        setSuccess(`${school.name} restored.`);
      }
      await load();
    } catch (e) {
      setError(e.response?.data?.message || `Unable to ${shouldArchive ? 'archive' : 'restore'} school.`);
    }
  }

  const filtered = schools.filter((school) => {
    const query = search.toLowerCase();
    const matchesStatus = statusFilter === 'all'
      || (statusFilter === 'active' ? school.status === 'active' : school.status !== 'active');
    return matchesStatus
      && `${school.name} ${school.code} ${school.city || ''} ${school.email || ''}`.toLowerCase().includes(query);
  });

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">TENANT PORTAL</span>
          <h1>Institutions</h1>
          <p>Register and update schools and colleges, then manage their subscriptions separately.</p>
        </div>
        <button className="primary-btn" type="button" onClick={openCreate}>
          <Plus size={17} /> New institution
        </button>
      </div>

      {error && <div className="error-box">{error}</div>}
      {success && <div className="success-box">{success}</div>}

      <div className="panel table-panel">
        <div className="table-toolbar">
          <div className="search-box">
            <Search size={17} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search school name or code…" />
          </div>
          <div className="result-count">
            <label>
              Status
              <select className="status-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter institutions by status">
                <option value="active">Active</option>
                <option value="inactive">Archived</option>
                <option value="all">All</option>
              </select>
            </label>
            <Building2 size={15} />
            {filtered.length} institutions
          </div>
        </div>

        <div className="table-wrap">
          {loading ? (
            <div className="empty-state">
              <strong>Loading schools…</strong>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>INSTITUTION</th>
                  <th>REGISTRATION NO.</th>
                  <th>TYPE</th>
                  <th>LOCATION</th>
                  <th>STUDENTS</th>
                  <th>SUBSCRIPTION</th>
                  <th>STATUS</th>
                  <th>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((school) => (
                  <tr key={school.id}>
                    <td>
                      <div className="student-cell">
                        <div className="student-avatar"><Building2 size={15} /></div>
                        <div>
                          <strong>{school.name}</strong>
                          <small>{school.email || 'No email'}</small>
                        </div>
                      </div>
                    </td>
                    <td>{school.code}</td>
                    <td>{school.institutionType || 'school'}</td>
                    <td>{school.city || '—'}{school.state ? `, ${school.state}` : ''}</td>
                    <td>{school.studentCount ?? 0}</td>
                    <td>
                      <div className="institution-subscription">
                        <span className={`table-status ${school.subscriptionStatus || 'unsubscribed'}`}>
                          {school.subscriptionStatus || 'unsubscribed'}
                        </span>
                        <small>{school.planName || 'No plan assigned'}{school.subscriptionExpiresOn ? ` · until ${school.subscriptionExpiresOn}` : ''}</small>
                        <Link className="text-action" to={`/subscriptions?schoolId=${school.id}`}>Manage billing</Link>
                      </div>
                    </td>
                    <td>
                      <span className={`table-status ${school.status === 'active' ? 'active' : 'inactive'}`}>
                        {school.status === 'active' ? 'active' : 'archived'}
                      </span>
                    </td>
                    <td>
                      <div className="table-actions">
                        <button type="button" className="text-action" onClick={() => openEdit(school)}>
                          <Pencil size={14} /> Edit
                        </button>
                        <button type="button" className={`text-action ${school.status === 'active' ? 'danger' : ''}`} onClick={() => changeSchoolStatus(school)}>
                          {school.status === 'active' ? <><Archive size={14} /> Archive</> : <><RotateCcw size={14} /> Restore</>}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}

                {!filtered.length && !loading && (
                  <tr>
                    <td colSpan="8">
                      <div className="empty-state">
                        <Users size={25} />
                        <strong>No schools found</strong>
                        <span>Try another search or create a new school.</span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {show && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShow(false); resetForm(); } }}>
          <form className="modal" onSubmit={submit}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">{editingId ? 'UPDATE SCHOOL' : 'NEW SCHOOL'}</span>
                <h2>{editingId ? 'Edit institution' : 'Create institution'}</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => { setShow(false); resetForm(); }}><X /></button>
            </div>

            <div className="form-grid">
              <label className="span-2">School name<input name="name" value={form.name} onChange={change} required /></label>
              {editingId
                ? <label>Registration number<input value={form.code} readOnly /></label>
                : <p className="form-hint span-2">A unique registration number is generated automatically when this institution is created.</p>}
              <label>Status
                <select name="status" value={form.status} onChange={change}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              <label>Institution type
                <select name="institutionType" value={form.institutionType} onChange={change}>
                  <option value="school">School</option>
                  <option value="college">College</option>
                  <option value="institute">Institute</option>
                </select>
              </label>
              <label>Email<input type="email" name="email" value={form.email} onChange={change} /></label>
              <label>Phone<input name="phone" value={form.phone} onChange={change} /></label>
              <label>City<input name="city" value={form.city} onChange={change} /></label>
              <label>State<input name="state" value={form.state} onChange={change} /></label>
              {!editingId && (
                <>
                  <label className="span-2">Admin full name<input name="adminName" value={form.adminName} onChange={change} required /></label>
                  <label>Admin email<input type="email" name="adminEmail" value={form.adminEmail} onChange={change} required /></label>
                  <label>Admin password<input type="password" name="adminPassword" value={form.adminPassword} onChange={change} required minLength={8} /></label>
                </>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => { setShow(false); resetForm(); }}>Cancel</button>
              <button className="primary-btn" type="submit" disabled={saving}>{saving ? (editingId ? 'Saving…' : 'Creating…') : (editingId ? 'Save changes' : 'Create school')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
