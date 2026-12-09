import { useEffect, useState } from 'react';
import { Users, Search, Pencil, Trash2, Plus, X, KeyRound } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';

const roleOptions = ['School Admin', 'Principal', 'Administrator', 'Teacher', 'Accountant', 'Librarian', 'Transport Manager', 'Driver'];
const elevatedRoles = ['School Admin', 'Principal', 'Administrator'];
const emptyCreateForm = { name: '', email: '', phone: '', role: 'Teacher', password: '', assignments: [{}] };

function AssignmentFields({ value, options, onChange }) {
  const choices = options.map((item) => ({
    key: `${item.id}:${item.sectionId}`,
    label: `${item.name} / ${item.sectionName}`
  }));
  return (
    <div className="assignment-list">
      {value.map((assignment, index) => {
        const selected = assignment.classId && assignment.sectionId
          ? `${assignment.classId}:${assignment.sectionId}`
          : '';
        return (
          <div className="assignment-row" key={`${index}-${selected}`}>
            <select
              value={selected}
              onChange={(event) => {
                const [classId, sectionId] = event.target.value.split(':').map(Number);
                onChange(value.map((item, itemIndex) => itemIndex === index
                  ? (event.target.value ? { classId, sectionId } : {})
                  : item));
              }}
              required
            >
              <option value="">Select class / section</option>
              {choices.map((choice) => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
            </select>
            <button type="button" className="icon-btn" title="Remove assignment" onClick={() => onChange(value.filter((_, itemIndex) => itemIndex !== index))}>
              <Trash2 size={15} />
            </button>
          </div>
        );
      })}
      <button type="button" className="secondary-btn" onClick={() => onChange([...value, {}])}>
        <Plus size={15} /> Add class / section
      </button>
      {!choices.length && <p className="form-hint">Create classes and sections before assigning a teacher.</p>}
    </div>
  );
}

export default function Staff() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'Super Admin';
  const [staff, setStaff] = useState([]);
  const [schools, setSchools] = useState([]);
  const [selectedSchool, setSelectedSchool] = useState('');
  const [assignmentOptions, setAssignmentOptions] = useState([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreateForm);
  const [createdLogin, setCreatedLogin] = useState(null);
  const [busy, setBusy] = useState(false);
  const [assignmentTeacher, setAssignmentTeacher] = useState(null);
  const [assignments, setAssignments] = useState([]);

  async function load() {
    if (isSuperAdmin && !selectedSchool) return;
    try {
      const { data } = await api.get('/staff', { params: isSuperAdmin ? { schoolId: selectedSchool } : {} });
      setStaff(data.staff || []);
      setError('');
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to load staff.');
    }
  }

  async function loadAssignmentOptions() {
    try {
      const { data } = await api.get('/staff/assignment-options', { params: isSuperAdmin ? { schoolId: selectedSchool } : {} });
      setAssignmentOptions(data.classes || []);
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to load class and section options.');
    }
  }

  useEffect(() => {
    if (!isSuperAdmin) return;
    api.get('/schools')
      .then(({ data }) => {
        const list = data.schools || [];
        setSchools(list);
        setSelectedSchool((current) => current || String(list[0]?.id || ''));
      })
      .catch((e) => setError(e.response?.data?.message || 'Unable to load institutions.'));
  }, [isSuperAdmin]);

  useEffect(() => {
    load();
  }, [isSuperAdmin, selectedSchool]);

  async function updateMember(member, updates) {
    try {
      await api.put(`/staff/${member.id}`, { ...updates, schoolId: member.schoolId || selectedSchool || null });
      await load();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to update staff member.');
    }
  }

  async function deleteMember(member) {
    if (!window.confirm('Disable this staff login?')) return;
    try {
      await api.delete(`/staff/${member.id}`, { data: { schoolId: member.schoolId || selectedSchool || null } });
      await load();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to disable staff login.');
    }
  }

  async function openCreate() {
    setCreateForm({ ...emptyCreateForm, assignments: [{}] });
    setCreatedLogin(null);
    setShowCreate(true);
    await loadAssignmentOptions();
  }

  async function createStaff(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = {
        ...createForm,
        schoolId: selectedSchool || undefined,
        assignments: createForm.role === 'Teacher'
          ? createForm.assignments.filter((item) => item.classId && item.sectionId)
          : []
      };
      const { data } = await api.post('/staff', payload);
      setCreatedLogin({
        name: createForm.name,
        email: createForm.email,
        password: createForm.password,
        staffNo: data.staffNo,
        message: data.message
      });
      setCreateForm(emptyCreateForm);
      setError('');
      await load();
      if (data.message) setCreatedLogin((current) => ({ ...current, message: data.message }));
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to create staff login.');
    } finally {
      setBusy(false);
    }
  }

  async function openAssignments(member) {
    setError('');
    try {
      const [{ data: assignmentData }] = await Promise.all([
        api.get(`/staff/${member.id}/assignments`, { params: { schoolId: member.schoolId || selectedSchool || undefined } }),
        loadAssignmentOptions()
      ]);
      setAssignmentTeacher(member);
      setAssignments(assignmentData.assignments?.length ? assignmentData.assignments : [{}]);
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to load teacher assignments.');
    }
  }

  async function saveAssignments(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const selected = assignments.filter((item) => item.classId && item.sectionId);
      await api.put(`/staff/${assignmentTeacher.id}/assignments`, {
        assignments: selected,
        schoolId: assignmentTeacher.schoolId || selectedSchool || null
      });
      setAssignmentTeacher(null);
      await load();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to save teacher assignments.');
    } finally {
      setBusy(false);
    }
  }

  const filtered = staff.filter((s) => `${s.name} ${s.email} ${s.role}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">PEOPLE & ACCESS</span>
          <h1>Staff & Users</h1>
          <p>Create staff logins and assign teachers to their class sections.</p>
        </div>
        {isSuperAdmin && (
          <label className="operation-school-select">
            Institution
            <select value={selectedSchool} onChange={(event) => setSelectedSchool(event.target.value)}>
              <option value="">Select an institution</option>
              {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
            </select>
          </label>
        )}
        <button className="primary-btn" onClick={openCreate} disabled={isSuperAdmin && !selectedSchool}><Plus size={17} /> Create staff login</button>
      </div>
      {error && <div className="error-box">{error}</div>}
      {createdLogin && !showCreate && (
        <div className="success-box">
          <strong>{createdLogin.message || 'Login created successfully.'}</strong>
          <span>Staff number: <b>{createdLogin.staffNo}</b></span>
          <span>Share these initial credentials securely with {createdLogin.name}.</span>
          <div><b>Email:</b> {createdLogin.email} &nbsp; <b>Initial password:</b> <code>{createdLogin.password}</code></div>
          <button type="button" className="text-action" onClick={() => setCreatedLogin(null)}>Dismiss</button>
        </div>
      )}
      <div className="panel table-panel">
        <div className="table-toolbar">
          <div className="search-box">
            <Search size={17} />
            <input placeholder="Search staff…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <span className="result-count"><Users size={15} />{filtered.length} users</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>NAME</th>
                <th>STAFF NO.</th>
                <th>EMAIL</th>
                <th>PHONE</th>
                <th>ROLE</th>
                <th>CLASS / SECTION</th>
                <th>STATUS</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((member) => (
                <tr key={member.id}>
                  <td><strong>{member.name}</strong></td>
                  <td>{member.staffNo || '—'}</td>
                  <td>{member.email}</td>
                  <td>{member.phone || '—'}</td>
                  <td>
                    <select className="role-select" value={member.role} onChange={(e) => updateMember(member, { role: e.target.value })}>
                      {roleOptions.filter((role) => (isSuperAdmin || !elevatedRoles.includes(role) || role === member.role)
                        && (role !== 'Teacher' || member.role === 'Teacher')).map((role) => <option key={role} value={role}>{role}</option>)}
                    </select>
                  </td>
                  <td>{member.role === 'Teacher' ? member.classAssignments || 'No assignment' : '—'}</td>
                  <td>
                    <select className="status-select" value={member.status || 'active'} onChange={(e) => updateMember(member, { status: e.target.value })}>
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                      <option value="locked">Locked</option>
                    </select>
                  </td>
                  <td>
                    <div className="table-actions">
                      {member.role === 'Teacher' && (
                        <button type="button" className="text-action" onClick={() => openAssignments(member)}><Pencil size={14} /> Assign classes</button>
                      )}
                      {member.status !== 'inactive' && Number(member.id) !== Number(user?.id) && (
                        <button type="button" className="text-action danger" onClick={() => deleteMember(member)}><Trash2 size={14} /> Disable</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan="8"><div className="empty-state">No staff users found.</div></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setShowCreate(false); }}>
          <form className="modal" onSubmit={createStaff}>
            <div className="modal-head">
              <div><span className="eyebrow">ACCOUNT PROVISIONING</span><h2>Create staff login</h2></div>
              <button type="button" className="icon-btn" onClick={() => setShowCreate(false)}><X /></button>
            </div>
            {createdLogin ? (
              <div className="success-box">
                <strong>{createdLogin.message}</strong>
                <p>Send these initial login details to the staff member:</p>
                <div><b>Email:</b> {createdLogin.email}</div>
                <div><b>Staff number:</b> <code>{createdLogin.staffNo}</code></div>
                <div><b>Password:</b> <code>{createdLogin.password}</code></div>
                <div className="modal-actions"><button type="button" className="primary-btn" onClick={() => { setShowCreate(false); setCreatedLogin(null); }}>Done</button></div>
              </div>
            ) : (
              <div className="form-grid">
                <label>Full name *<input value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} required /></label>
                <label>Email / login ID *<input type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} required /></label>
                <label>Phone<input type="tel" value={createForm.phone} onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })} /></label>
                <label>Role *
                  <select value={createForm.role} onChange={(e) => setCreateForm({ ...createForm, role: e.target.value, assignments: e.target.value === 'Teacher' ? [{}] : [] })}>
                    {roleOptions.filter((role) => isSuperAdmin || !elevatedRoles.includes(role)).map((role) => <option key={role} value={role}>{role}</option>)}
                  </select>
                </label>
                <label className="span-2">Initial password *<input type="password" minLength="8" autoComplete="new-password" value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} required /></label>
                {createForm.role === 'Teacher' && (
                  <div className="span-2">
                    <label>Assigned class / section *</label>
                    <AssignmentFields
                      value={createForm.assignments}
                      options={assignmentOptions}
                      onChange={(value) => setCreateForm({ ...createForm, assignments: value })}
                    />
                  </div>
                )}
                <div className="modal-actions span-2">
                  <button type="button" className="secondary-btn" onClick={() => setShowCreate(false)}>Cancel</button>
                  <button className="primary-btn" disabled={busy}>{busy ? 'Creating…' : <><KeyRound size={16} /> Create login</>}</button>
                </div>
              </div>
            )}
          </form>
        </div>
      )}

      {assignmentTeacher && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setAssignmentTeacher(null); }}>
          <form className="modal" onSubmit={saveAssignments}>
            <div className="modal-head">
              <div><span className="eyebrow">TEACHER ACCESS</span><h2>Assign {assignmentTeacher.name}</h2></div>
              <button type="button" className="icon-btn" onClick={() => setAssignmentTeacher(null)}><X /></button>
            </div>
            <p>Only students in these class sections will be available to this teacher.</p>
            <AssignmentFields value={assignments} options={assignmentOptions} onChange={setAssignments} />
            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setAssignmentTeacher(null)}>Cancel</button>
              <button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : 'Save assignments'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
