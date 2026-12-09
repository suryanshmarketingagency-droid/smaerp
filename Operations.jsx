import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Download, FileText, Plus, Printer, RefreshCw, Search, Trash2, Pencil, BookOpen, Check } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { operationFields, operationGroups, operationGuidance, operationModules, permissionRoles } from './operationsConfig';
import FeePlansPanel from './FeePlansPanel';

const privilegeRoles = ['Super Admin', 'School Admin', 'Principal', 'Administrator'];
const initialStatus = {
  admissions: 'applied', fees: 'pending', notices: 'draft', certificates: 'issued',
  library: 'active', transport: 'active'
};

function getToday() {
  return new Date().toISOString().slice(0, 10);
}

function createForm(module) {
  const form = Object.fromEntries(
    (operationFields[module] || []).map((field) => [field.name, field.defaultValue ?? ''])
  );
  if (['attendance', 'staff-attendance'].includes(module)) form.date = getToday();
  if (initialStatus[module]) form.status = initialStatus[module];
  return form;
}

function recordData(record, module) {
  if (module === 'attendance') return {
    studentId: record.studentId,
    date: String(record.date || '').slice(0, 10),
    status: record.status,
    remarks: record.remarks || ''
  };
  return record.data || {};
}

function csvEscape(value) {
  const text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function printable(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function titleFor(module) {
  return operationModules.find(([value]) => value === module)?.[1] || module;
}

function studentLabel(student) {
  return `${student.firstName || ''} ${student.lastName || ''} (${student.admissionNo || student.id})`.trim();
}

function displayRecord(record, module, students) {
  if (module === 'attendance') {
    return {
      title: `${record.firstName || ''} ${record.lastName || ''}`.trim(),
      details: `${record.date || ''} · ${record.admissionNo || ''}${record.remarks ? ` · ${record.remarks}` : ''}`,
      status: record.status
    };
  }
  const data = record.data || {};
  const linkedStudent = students.find((student) => Number(student.id) === Number(data.studentId));
  const details = Object.entries(data)
    .filter(([key, value]) => value !== '' && value != null && !['status', 'loans', 'applicantName', 'title', 'feeType', 'examName', 'programName', 'itemName', 'routeName', 'certificateType'].includes(key))
    .slice(0, 3)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}: ${key === 'studentId' ? studentLabel(linkedStudent || { id: value }) : value}`)
    .join(' · ');
  const title = data.applicantName || data.title || data.feeType || data.examName
    || data.programName || data.itemName || data.routeName || data.certificateType || record.title;
  return { title, details, status: record.status };
}

export default function Operations() {
  const { module = 'admissions' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'Super Admin';
  const isPrivileged = privilegeRoles.includes(user?.role);
  const [schools, setSchools] = useState([]);
  const [selectedSchool, setSelectedSchool] = useState('');
  const [access, setAccess] = useState({});
  const [accessLoaded, setAccessLoaded] = useState(false);
  const [records, setRecords] = useState([]);
  const [students, setStudents] = useState([]);
  const [classes, setClasses] = useState([]);
  const [sections, setSections] = useState([]);
  const [staff, setStaff] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({});
  const [editing, setEditing] = useState(null);
  const [reportSource, setReportSource] = useState('attendance');
  const [portalUsers, setPortalUsers] = useState([]);
  const [portalForm, setPortalForm] = useState({ name: '', email: '', password: '', phone: '', role: 'Parent', studentIds: [] });
  const [portalStudents, setPortalStudents] = useState([]);
  const [portalStudentId, setPortalStudentId] = useState('');
  const [permissions, setPermissions] = useState([]);
  const [audit, setAudit] = useState([]);
  const [busy, setBusy] = useState(false);
  const [showFeePlans, setShowFeePlans] = useState(false);

  const activeModule = module === 'reports' ? reportSource : module;
  const schoolParams = isSuperAdmin ? { schoolId: selectedSchool || undefined } : {};
  const canManage = Boolean(Number(access[module]?.canManage)) && module !== 'reports';
  const fields = operationFields[activeModule] || [];
  const visibleModules = useMemo(() => operationGroups.flatMap((group) => group.modules
    .map((key) => operationModules.find(([value]) => value === key))
    .filter(Boolean)
    .filter(([key]) => {
      const permissionKey = key === 'portal-users' ? 'portalUsers' : key;
      if (['portal-users', 'permissions', 'audit'].includes(key)) {
        return isPrivileged && Boolean(Number(access[permissionKey]?.canView));
      }
      return Boolean(Number(access[permissionKey]?.canView));
    })), [access, isPrivileged]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    api.get('/schools').then(({ data }) => {
      const list = data.schools || [];
      setSchools(list);
      setSelectedSchool((current) => current || String(list[0]?.id || ''));
    }).catch((e) => setError(e.response?.data?.message || 'Unable to load schools.'));
  }, [isSuperAdmin]);

  useEffect(() => {
    if (isSuperAdmin && !selectedSchool) {
      setAccessLoaded(false);
      return;
    }
    let active = true;
    setAccessLoaded(false);
    const params = isSuperAdmin ? { schoolId: selectedSchool } : {};
    api.get('/operations/access', { params })
      .then(({ data }) => { if (active) setAccess(data.access || {}); })
      .catch((e) => { if (active) setError(e.response?.data?.message || 'Unable to load your module permissions.'); })
      .finally(() => { if (active) setAccessLoaded(true); });
    return () => { active = false; };
  }, [isSuperAdmin, selectedSchool, user?.id]);

  useEffect(() => {
    if (!accessLoaded) return;
    if (!visibleModules.some(([key]) => key === module)) {
      navigate(visibleModules[0] ? `/operations/${visibleModules[0][0]}` : '/', { replace: true });
    }
  }, [accessLoaded, module, navigate, visibleModules]);

  useEffect(() => {
    if (!['portal-users', 'permissions', 'audit'].includes(module)) return;
    if (!isPrivileged || (isSuperAdmin && !selectedSchool)) return;
    const params = schoolParams;
    if (module === 'portal-users') {
      api.get('/operations/portal-users', { params })
        .then(({ data }) => setPortalUsers(data.users || []))
        .catch((e) => setError(e.response?.data?.message || 'Unable to load portal accounts.'));
      api.get('/operations/students', { params })
        .then(({ data }) => setStudents(data.students || []))
        .catch((e) => setError(e.response?.data?.message || 'Unable to load students.'));
    } else if (module === 'permissions') {
      api.get('/operations/permissions', { params })
        .then(({ data }) => setPermissions(data.permissions || []))
        .catch((e) => setError(e.response?.data?.message || 'Unable to load role permissions.'));
    } else {
      api.get('/operations/audit', { params })
        .then(({ data }) => setAudit(data.audit || []))
        .catch((e) => setError(e.response?.data?.message || 'Unable to load audit history.'));
    }
  }, [module, isPrivileged, isSuperAdmin, selectedSchool]);

  useEffect(() => {
    if (!accessLoaded || !visibleModules.some(([key]) => key === module)) return;
    if (['portal-users', 'permissions', 'audit'].includes(module)) return;
    if (isSuperAdmin && !selectedSchool) return;
    const params = isSuperAdmin ? { schoolId: selectedSchool } : {};
    let active = true;
    setLoading(true);
    setError('');
    api.get(`/operations/${activeModule}`, { params })
      .then(({ data }) => {
        if (active) setRecords(data.records || []);
      })
      .catch((e) => {
        if (active) {
          setRecords([]);
          setError(e.response?.data?.message || `Unable to load ${titleFor(activeModule).toLowerCase()}.`);
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [activeModule, module, isSuperAdmin, selectedSchool, accessLoaded, visibleModules]);

  useEffect(() => {
    if (!fields.some((field) => ['students', 'classes', 'staff'].includes(field.type))) return;
    if (isSuperAdmin && !selectedSchool) return;
    const params = isSuperAdmin ? { schoolId: selectedSchool } : {};
    const calls = [];
    if (fields.some((field) => field.type === 'students')) {
      const endpoint = ['Parent', 'Student'].includes(user?.role) ? '/operations/my-students' : '/operations/students';
      calls.push(api.get(endpoint, { params }).then(({ data }) => setStudents(data.students || [])));
    }
    if (fields.some((field) => field.type === 'classes')) {
      calls.push(api.get('/classes', { params }).then(({ data }) => setClasses(data.classes || [])));
    }
    if (fields.some((field) => field.type === 'staff')) {
      calls.push(api.get('/operations/staff', { params }).then(({ data }) => setStaff(data.staff || [])));
    }
    Promise.all(calls).catch((e) => setError(e.response?.data?.message || 'Unable to load form options.'));
  }, [activeModule, fields, isSuperAdmin, selectedSchool, user?.role]);

  useEffect(() => {
    if (!fields.some((field) => field.type === 'sections') || !form.classId) {
      setSections([]);
      return undefined;
    }
    let active = true;
    api.get(`/classes/${form.classId}/sections`, { params: schoolParams })
      .then(({ data }) => { if (active) setSections(data.sections || []); })
      .catch((e) => { if (active) setError(e.response?.data?.message || 'Unable to load section options.'); });
    return () => { active = false; };
  }, [fields, form.classId, isSuperAdmin, selectedSchool]);

  useEffect(() => {
    if (module !== 'library' || !['Parent', 'Student'].includes(user?.role)) return;
    api.get('/operations/my-students')
      .then(({ data }) => {
        const linked = data.students || [];
        setPortalStudents(linked);
        setPortalStudentId((current) => current || String(linked[0]?.id || ''));
      })
      .catch((e) => setError(e.response?.data?.message || 'Unable to load linked student accounts.'));
  }, [module, user?.role]);

  useEffect(() => {
    if (module !== 'portal-users' || !isPrivileged || (isSuperAdmin && !selectedSchool)) return;
    const params = schoolParams;
    api.get('/operations/students', { params })
      .then(({ data }) => setStudents(data.students || []))
      .catch((e) => setError(e.response?.data?.message || 'Unable to load student options.'));
  }, [module, isPrivileged, isSuperAdmin, selectedSchool]);

  const filteredRecords = useMemo(() => {
    const value = search.trim().toLowerCase();
    if (!value) return records;
    return records.filter((record) => {
      const display = displayRecord(record, activeModule, students);
      return `${display.title} ${display.details} ${display.status}`.toLowerCase().includes(value);
    });
  }, [records, search, activeModule, students]);

  function reload() {
    if (['portal-users', 'permissions', 'audit'].includes(module)) {
      if (module === 'portal-users') {
        api.get('/operations/portal-users', { params: schoolParams })
          .then(({ data }) => setPortalUsers(data.users || []))
          .catch((e) => setError(e.response?.data?.message || 'Unable to refresh portal accounts.'));
      } else if (module === 'permissions') {
        api.get('/operations/permissions', { params: schoolParams })
          .then(({ data }) => setPermissions(data.permissions || []))
          .catch((e) => setError(e.response?.data?.message || 'Unable to refresh permissions.'));
      } else {
        api.get('/operations/audit', { params: schoolParams })
          .then(({ data }) => setAudit(data.audit || []))
          .catch((e) => setError(e.response?.data?.message || 'Unable to refresh audit history.'));
      }
      return;
    }
    setLoading(true);
    api.get(`/operations/${activeModule}`, { params: schoolParams })
      .then(({ data }) => setRecords(data.records || []))
      .catch((e) => setError(e.response?.data?.message || 'Unable to refresh records.'))
      .finally(() => setLoading(false));
  }

  function openCreate() {
    setEditing(null);
    setForm(createForm(activeModule));
    setShowForm(true);
  }

  function openEdit(record) {
    const values = recordData(record, activeModule);
    setEditing(record);
    setForm(Object.fromEntries(fields.map((field) => [field.name, values[field.name] == null ? '' : String(values[field.name])])));
    setShowForm(true);
  }

  function changeField(name, value) {
    setForm((current) => name === 'classId'
      ? { ...current, classId: value, sectionId: '' }
      : { ...current, [name]: value });
  }

  async function submitRecord(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const editableFields = fields.filter((field) => !(activeModule === 'fees' && editing && field.name === 'paidAmount'));
    const enteredData = Object.fromEntries(editableFields.map((field) => {
      const value = form[field.name];
      if (value === '' || value == null) return [field.name, ''];
      if (field.type === 'number' || field.type === 'students' || field.type === 'classes' || field.type === 'sections' || field.type === 'staff') return [field.name, Number(value)];
      return [field.name, value];
    }));
    const data = activeModule === 'fees' && editing
      ? { ...editing.data, ...enteredData }
      : Object.fromEntries(fields.map((field) => [field.name, enteredData[field.name] ?? '']));
    try {
      if (activeModule === 'attendance') {
        if (editing) await api.put(`/operations/attendance/${editing.id}`, { ...data, ...schoolParams });
        else await api.post('/operations/attendance', { ...data, ...schoolParams });
      } else if (editing) {
        await api.put(`/operations/${activeModule}/${editing.id}`, { data, ...schoolParams });
      } else {
        await api.post(`/operations/${activeModule}`, { data, ...schoolParams });
      }
      setShowForm(false);
      setForm({});
      setEditing(null);
      reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to save this record.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteRecord(record) {
    if (!window.confirm(`Delete "${displayRecord(record, activeModule, students).title}"?`)) return;
    try {
      await api.delete(`/operations/${activeModule}/${record.id}`, { data: schoolParams });
      reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to delete record.');
    }
  }

  async function enroll(record) {
    if (!window.confirm(`Enroll ${record.data?.applicantName || record.title} as a student?`)) return;
    try {
      await api.post(`/operations/admissions/${record.id}/enroll`, schoolParams);
      reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to enroll this applicant.');
    }
  }

  async function recordFeePayment(record) {
    const outstanding = Math.max(0, Number(record.data.amount) - Number(record.data.paidAmount || 0));
    const amount = window.prompt(`Payment amount (outstanding: ${outstanding})`, String(outstanding));
    if (amount === null) return;
    const paymentMethod = window.prompt('Payment method: cash, UPI, bank transfer, cheque, or card', record.data.paymentMethod || 'cash');
    if (paymentMethod === null) return;
    try {
      await api.post(`/operations/fees/${record.id}/payments`, { amount: Number(amount), paymentMethod, ...schoolParams });
      reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to record the payment.');
    }
  }

  async function checkoutBook(record) {
    if (!portalStudents.length) {
      setError('Ask your school administrator to link your portal account to a student record.');
      return;
    }
    const dueDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    try {
      await api.post(`/operations/library/${record.id}/checkout`, {
        studentId: Number(portalStudentId), dueDate, ...schoolParams
      });
      reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to request this book.');
    }
  }

  async function returnBook(record, loanId) {
    try {
      await api.post(`/operations/library/${record.id}/return/${encodeURIComponent(loanId)}`, schoolParams);
      reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to record the book return.');
    }
  }

  function exportCsv() {
    if (!filteredRecords.length) return;
    const columns = activeModule === 'attendance'
      ? ['admissionNo', 'firstName', 'lastName', 'date', 'status', 'remarks']
      : [...new Set(filteredRecords.flatMap((record) => Object.keys(record.data || {})))];
    const rows = filteredRecords.map((record) => activeModule === 'attendance'
      ? columns.map((key) => record[key] ?? '')
      : columns.map((key) => record.data?.[key] ?? ''));
    const csv = [columns.map(csvEscape).join(','), ...rows.map((row) => row.map(csvEscape).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${activeModule}-report-${getToday()}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function printCertificate(record) {
    const data = record.data || {};
    const student = students.find((entry) => Number(entry.id) === Number(data.studentId));
    const page = window.open('', '_blank');
    if (!page) {
      setError('Allow pop-ups to print the certificate.');
      return;
    }
    page.document.write(`<!doctype html><html><head><title>Certificate</title><style>body{font-family:Georgia,serif;text-align:center;padding:80px;color:#173653}main{border:6px double #376f98;padding:55px;min-height:450px}h1{font-size:38px}p{font-size:19px;line-height:1.8}.meta{margin-top:65px;font:14px Arial}</style></head><body><main><h1>${printable(data.certificateType)}</h1><p>This certificate is awarded to</p><h2>${printable(student ? studentLabel(student) : data.studentId)}</h2><p>${printable(data.notes || 'For successful completion and achievement.')}</p><div class="meta">Certificate No: ${printable(data.certificateNo || record.id)} &nbsp; | &nbsp; Issued: ${printable(data.issueDate)}</div></main><script>window.onload=()=>window.print()</script></body></html>`);
    page.document.close();
  }

  function printReceipt(record, selectedPayment) {
    const data = record.data || {};
    const student = students.find((entry) => Number(entry.id) === Number(data.studentId));
    const payment = selectedPayment || (Array.isArray(data.payments) ? data.payments[data.payments.length - 1] : null);
    const page = window.open('', '_blank');
    if (!page) {
      setError('Allow pop-ups to print the fee receipt.');
      return;
    }
    page.document.write(`<!doctype html><html><head><title>Fee receipt</title><style>body{font-family:Arial,sans-serif;padding:40px;color:#18344f}main{max-width:680px;margin:auto;border:1px solid #ccd8e2;padding:32px}h1{text-align:center}table{width:100%;margin-top:24px;border-collapse:collapse}td{padding:12px;border-bottom:1px solid #e4ebf0}.right{text-align:right}</style></head><body><main><h1>Fee Payment Receipt</h1><p>Receipt No: ${printable(payment?.receiptNo || data.receiptNo || record.id)}</p><p>Student: ${printable(student ? studentLabel(student) : data.studentId)}</p><table><tr><td>Fee type</td><td class="right">${printable(data.feeType)}</td></tr><tr><td>Amount paid</td><td class="right">${printable(payment?.amount ?? data.paidAmount ?? data.amount)}</td></tr><tr><td>Payment method</td><td class="right">${printable(payment?.method || data.paymentMethod || 'Manual')}</td></tr><tr><td>Payment date</td><td class="right">${printable(payment?.paidAt || data.paidAt || '')}</td></tr></table><p>Payment recorded by ${printable(user?.name || 'School')}</p></main><script>window.onload=()=>window.print()</script></body></html>`);
    page.document.close();
  }

  function printResultReport(record) {
    const data = record.data || {};
    const student = students.find((entry) => Number(entry.id) === Number(data.studentId));
    const results = records.filter((entry) => Number(entry.data?.studentId) === Number(data.studentId)
      && entry.data?.examName === data.examName);
    const rows = results.map((entry) => {
      const result = entry.data || {};
      return `<tr><td>${printable(result.subject)}</td><td>${printable(result.marksObtained)} / ${printable(result.maxMarks)}</td><td>${printable(result.grade || '—')}</td><td>${printable(result.credits || '—')}</td></tr>`;
    }).join('');
    const page = window.open('', '_blank');
    if (!page) {
      setError('Allow pop-ups to print the result report.');
      return;
    }
    page.document.write(`<!doctype html><html><head><title>Results report</title><style>body{font-family:Arial,sans-serif;padding:38px;color:#18344f}main{max-width:820px;margin:auto}h1{text-align:center}table{width:100%;margin-top:24px;border-collapse:collapse}th,td{text-align:left;padding:12px;border:1px solid #dfe7ed}th{background:#f1f6fa}header{display:flex;justify-content:space-between}</style></head><body><main><h1>${printable(data.examName || 'Academic Results')}</h1><header><span>Student: ${printable(student ? studentLabel(student) : data.studentId)}</span><span>Term / Semester: ${printable(data.semester || '—')}</span></header><table><thead><tr><th>Subject / Course</th><th>Marks</th><th>Grade</th><th>Credits</th></tr></thead><tbody>${rows}</tbody></table><p>Generated ${printable(getToday())}</p></main><script>window.onload=()=>window.print()</script></body></html>`);
    page.document.close();
  }

  async function submitPortalAccount(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/operations/portal-users', { ...portalForm, ...schoolParams });
      setPortalForm({ name: '', email: '', password: '', phone: '', role: 'Parent', studentIds: [] });
      const { data } = await api.get('/operations/portal-users', { params: schoolParams });
      setPortalUsers(data.users || []);
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to create portal account.');
    } finally {
      setBusy(false);
    }
  }

  async function disablePortalUser(entry) {
    if (!window.confirm(`Disable the ${entry.role.toLowerCase()} account for ${entry.name}? Its student links and audit history will be retained.`)) return;
    setError('');
    try {
      await api.delete(`/operations/portal-users/${entry.id}`, { data: schoolParams });
      await reload();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to disable this portal account.');
    }
  }

  async function updatePermission(item, field, checked) {
    const updated = {
      ...item,
      [field]: checked,
      canView: field === 'canView' ? checked : item.canView,
      canManage: field === 'canManage' ? checked : item.canManage
    };
    if (updated.canManage) updated.canView = true;
    if (field === 'canView' && !checked) updated.canManage = false;
    try {
      await api.put('/operations/permissions', { ...updated, ...schoolParams });
      setPermissions((current) => current.map((entry) => entry.role === item.role && entry.module === item.module
        ? { ...entry, canView: Number(updated.canView), canManage: Number(updated.canManage), schoolId: selectedSchool }
        : entry));
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to update permissions.');
    }
  }

  const effectivePermissions = useMemo(() => {
    const result = new Map();
    for (const item of permissions) {
      const key = `${item.role}:${item.module}`;
      result.set(key, item);
    }
    return result;
  }, [permissions]);

  const reportsAvailable = operationModules.filter(([key]) =>
    !['portal-users', 'permissions', 'audit', 'reports'].includes(key) && Number(access[key]?.canView)
  );
  const schoolName = schools.find((school) => String(school.id) === selectedSchool)?.name;

  useEffect(() => {
    if (module === 'reports' && reportsAvailable.length && !reportsAvailable.some(([key]) => key === reportSource)) {
      setReportSource(reportsAvailable[0][0]);
    }
  }, [module, reportsAvailable, reportSource]);

  if (accessLoaded && !visibleModules.some(([key]) => key === module)) {
    return (
      <div className="panel module-unavailable">
        <span className="eyebrow">ROLE ACCESS</span>
        <h2>This feature is not available for your role</h2>
        <p className="muted-text">Your account can only open modules enabled by your institution administrator.</p>
        <button type="button" className="primary-btn" onClick={() => navigate(visibleModules[0] ? `/operations/${visibleModules[0][0]}` : '/', { replace: true })}>
          Return to an available feature
        </button>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SCHOOL & COLLEGE MANAGEMENT</span>
          <h1>{titleFor(module)}</h1>
          <p>Manage academic, finance, student-service and administration workflows.</p>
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
      </div>

      <div className="operation-toolbar">
        <label className="operation-module-select">
          Feature
          <select value={module} onChange={(event) => navigate(`/operations/${event.target.value}`)}>
            {operationGroups.map((group) => {
              const options = group.modules
                .map((key) => visibleModules.find(([visibleKey]) => visibleKey === key))
                .filter(Boolean);
              return options.length
                ? <optgroup key={group.label} label={group.label}>{options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>
                : null;
            })}
          </select>
        </label>
        {module === 'reports' && (
          <label className="operation-module-select">
            Report data
            <select value={reportSource} onChange={(event) => setReportSource(event.target.value)}>
              {reportsAvailable.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        {!['portal-users', 'permissions', 'audit'].includes(module) && (
          <div className="operation-actions">
            {module === 'library' && user?.role === 'Parent' && portalStudents.length > 1 && (
              <label className="portal-student-select">Student
                <select value={portalStudentId} onChange={(event) => setPortalStudentId(event.target.value)}>
                  {portalStudents.map((student) => <option key={student.id} value={student.id}>{studentLabel(student)}</option>)}
                </select>
              </label>
            )}
            <button type="button" className="secondary-btn" onClick={exportCsv} disabled={!filteredRecords.length}><Download size={15}/> Export CSV</button>
            <button type="button" className="secondary-btn" onClick={() => window.print()}><Printer size={15}/> Print / PDF</button>
            {module === 'fees' && canManage && <button type="button" className="secondary-btn" aria-expanded={showFeePlans} onClick={() => setShowFeePlans((visible) => !visible)}>{showFeePlans ? 'Hide fee plans' : 'Manage fee plans'}</button>}
            {canManage && module !== 'reports' && <button type="button" className="primary-btn" onClick={openCreate}><Plus size={16}/> Add record</button>}
          </div>
        )}
      </div>

      {error && <div className="error-box">{error}</div>}
      {operationGuidance[activeModule] && <div className="feature-workflow"><strong>Suggested workflow</strong>{operationGuidance[activeModule]}</div>}

      {module === 'fees' && showFeePlans && <FeePlansPanel schoolParams={schoolParams} canManage={canManage} />}

      {module === 'permissions' && (
        <div className="panel table-panel">
          <div className="table-toolbar">
            <div><strong>Role-based permissions</strong><p className="muted-text">Access changes apply to {schoolName || 'this institution'}.</p></div>
            <button className="icon-btn" type="button" onClick={reload} title="Refresh"><RefreshCw size={15}/></button>
          </div>
          <div className="table-wrap">
            <table><thead><tr><th>ROLE</th><th>MODULE</th><th>VIEW</th><th>MANAGE</th></tr></thead>
              <tbody>{permissionRoles.flatMap((role) => operationModules.filter(([key]) => operationFields[key] || key === 'attendance').map(([key, label]) => {
                const item = effectivePermissions.get(`${role}:${key}`) || { role, module: key, canView: 0, canManage: 0 };
                return <tr key={`${role}:${key}`}><td>{role}</td><td>{label}</td>
                  <td><input aria-label={`${role} view ${label}`} type="checkbox" checked={Boolean(Number(item.canView))} onChange={(event) => updatePermission(item, 'canView', event.target.checked)}/></td>
                  <td><input aria-label={`${role} manage ${label}`} type="checkbox" checked={Boolean(Number(item.canManage))} onChange={(event) => updatePermission(item, 'canManage', event.target.checked)}/></td>
                </tr>;
              }))}</tbody>
            </table>
          </div>
        </div>
      )}

      {module === 'audit' && (
        <div className="panel table-panel">
          <div className="table-toolbar"><strong>Recent account and record changes</strong><button className="icon-btn" type="button" onClick={reload} title="Refresh"><RefreshCw size={15}/></button></div>
          <div className="table-wrap"><table><thead><tr><th>WHEN</th><th>USER</th><th>ACTION</th><th>MODULE</th><th>RECORD</th><th>DETAILS</th></tr></thead>
            <tbody>{audit.map((entry) => <tr key={entry.id}><td>{entry.createdAt}</td><td>{entry.userName || 'Unknown'}</td><td>{entry.action}</td><td>{entry.module}</td><td>{entry.recordId || '—'}</td><td>{typeof entry.details === 'string' ? entry.details : JSON.stringify(entry.details || {})}</td></tr>)}
              {!audit.length && <tr><td colSpan="6"><div className="empty-state"><FileText/><strong>No changes recorded yet</strong></div></td></tr>}</tbody>
          </table></div>
        </div>
      )}

      {module === 'portal-users' && (
        <>
          <div className="operations-two-column">
            <form className="panel operation-form" onSubmit={submitPortalAccount}>
              <span className="eyebrow">PORTAL ACCESS</span><h3>Create parent or student login</h3>
              <label>Full name<input required value={portalForm.name} onChange={(e) => setPortalForm({ ...portalForm, name: e.target.value })}/></label>
              <label>Email<input required type="email" value={portalForm.email} onChange={(e) => setPortalForm({ ...portalForm, email: e.target.value })}/></label>
              <label>Temporary password (8+ characters)<input required minLength="8" type="password" value={portalForm.password} onChange={(e) => setPortalForm({ ...portalForm, password: e.target.value })}/></label>
              <label>Phone<input value={portalForm.phone} onChange={(e) => setPortalForm({ ...portalForm, phone: e.target.value })}/></label>
              <label>Account type<select value={portalForm.role} onChange={(e) => setPortalForm({ ...portalForm, role: e.target.value })}><option>Parent</option><option>Student</option></select></label>
              <label>Link student record(s)<select required multiple value={portalForm.studentIds.map(String)} onChange={(e) => setPortalForm({ ...portalForm, studentIds: [...e.target.selectedOptions].map((option) => Number(option.value)) })}>{students.map((student) => <option key={student.id} value={student.id}>{studentLabel(student)}</option>)}</select></label>
              <p className="helper-text">Student accounts must be linked to one student. Parent accounts may be linked to multiple students.</p>
              <button className="primary-btn" disabled={busy}><Plus size={15}/> Create account</button>
            </form>
            <div className="panel table-panel">
              <div className="table-toolbar"><strong>Linked portal accounts</strong><button className="icon-btn" onClick={reload} title="Refresh"><RefreshCw size={15}/></button></div>
              <div className="table-wrap"><table><thead><tr><th>NAME</th><th>ROLE</th><th>EMAIL</th><th>LINKED STUDENTS</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
                <tbody>{portalUsers.map((entry) => <tr key={entry.id}><td>{entry.name}</td><td>{entry.role}</td><td>{entry.email}</td><td>{entry.linkedStudents}</td><td>{entry.status}</td><td>
                  {entry.status === 'active' && <button type="button" className="text-action danger" onClick={() => disablePortalUser(entry)}><Trash2 size={14}/> Disable</button>}
                </td></tr>)}
                  {!portalUsers.length && <tr><td colSpan="6"><div className="empty-state"><strong>No portal accounts created</strong></div></td></tr>}</tbody>
              </table></div>
            </div>
          </div>
        </>
      )}

      {!['portal-users', 'permissions', 'audit'].includes(module) && (
        <>
          <div className="panel table-panel">
            <div className="table-toolbar">
              <label className="search-box"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${titleFor(activeModule).toLowerCase()}…`}/></label>
              <div className="result-count">{filteredRecords.length} records <button className="icon-btn" type="button" onClick={reload} title="Refresh"><RefreshCw size={15}/></button></div>
            </div>
            <div className="table-wrap">
              <table><thead><tr><th>RECORD</th><th>DETAILS</th><th>STATUS</th>{activeModule === 'library' && <th>LOANS</th>}<th>ACTIONS</th></tr></thead>
                <tbody>{filteredRecords.map((record) => {
                  const display = displayRecord(record, activeModule, students);
                  const data = record.data || {};
                  const isPortal = ['Parent', 'Student'].includes(user?.role);
                  const feeHasPayments = activeModule === 'fees'
                    && (Number(data.paidAmount || 0) > 0 || (data.payments || []).length > 0);
                  return <tr key={record.id}>
                    <td><strong>{display.title || '—'}</strong></td>
                    <td>{display.details || '—'}</td>
                    <td><span className={`table-status ${display.status}`}>{display.status || 'active'}</span></td>
                    {activeModule === 'library' && <td>{Number(data.copiesAvailable ?? data.copiesTotal ?? 0)} / {Number(data.copiesTotal || 0)} available</td>}
                    <td><div className="table-actions">
                      {canManage && activeModule === 'admissions' && display.status !== 'enrolled' && <button className="text-action" onClick={() => enroll(record)}><Check size={14}/> Enroll</button>}
                      {canManage && activeModule === 'fees' && !['paid', 'waived'].includes(display.status)
                        && Number(data.amount || 0) > Number(data.paidAmount || 0)
                        && <button className="text-action" onClick={() => recordFeePayment(record)}><Check size={14}/> Record payment</button>}
                      {activeModule === 'fees' && (data.payments || []).map((payment) => <button key={payment.receiptNo} className="text-action" onClick={() => printReceipt(record, payment)}><Printer size={14}/> Receipt {payment.receiptNo}</button>)}
                      {activeModule === 'fees' && display.status === 'paid' && !(data.payments || []).length && <button className="text-action" onClick={() => printReceipt(record)}><Printer size={14}/> Receipt</button>}
                      {activeModule === 'certificates' && <button className="text-action" onClick={() => printCertificate(record)}><Printer size={14}/> Print</button>}
                      {activeModule === 'exams' && <button className="text-action" onClick={() => printResultReport(record)}><Printer size={14}/> Report card / transcript</button>}
                      {isPortal && activeModule === 'library' && Number(data.copiesAvailable ?? data.copiesTotal ?? 0) > 0 && <button className="text-action" onClick={() => checkoutBook(record)}><BookOpen size={14}/> Request book</button>}
                      {canManage && activeModule === 'library' && (data.loans || []).filter((loan) => loan.status === 'issued').map((loan) => <button key={loan.id} className="text-action" onClick={() => returnBook(record, loan.id)}><Check size={14}/> Return {loan.id}</button>)}
                      {canManage && !(activeModule === 'fees' && feeHasPayments) && <button className="text-action" onClick={() => openEdit(record)}><Pencil size={14}/> Edit</button>}
                      {canManage && <button className="text-action danger" onClick={() => deleteRecord(record)}><Trash2 size={14}/> Delete</button>}
                    </div></td>
                  </tr>;
                })}
                {!loading && !filteredRecords.length && <tr><td colSpan={activeModule === 'library' ? 5 : 4}><div className="empty-state"><FileText size={23}/><strong>No records found</strong><span>Add a record or adjust your search.</span></div></td></tr>}
                {loading && <tr><td colSpan={activeModule === 'library' ? 5 : 4}><div className="empty-state">Loading records…</div></td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {showForm && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowForm(false); }}>
          <form className="modal operation-modal" onSubmit={submitRecord}>
            <div className="modal-head"><div><span className="eyebrow">{titleFor(activeModule).toUpperCase()}</span><h2>{editing ? 'Edit record' : 'Add record'}</h2></div><button type="button" className="icon-btn" onClick={() => setShowForm(false)}>×</button></div>
            <div className="form-grid">
              {fields.filter((field) => !(activeModule === 'fees' && editing && field.name === 'paidAmount')
                && !(user?.role === 'Teacher' && activeModule === 'timetable' && field.name === 'section')
                && !(user?.role !== 'Teacher' && activeModule === 'timetable' && field.name === 'sectionId')
                && !(user?.role === 'Teacher' && activeModule === 'notices' && ['audience', 'status'].includes(field.name))).map((field) => {
                const teacherScopeRequired = user?.role === 'Teacher'
                  && ((activeModule === 'timetable' && ['classId', 'sectionId'].includes(field.name))
                    || (activeModule === 'notices' && ['classId', 'sectionId'].includes(field.name)));
                const required = Boolean(field.required || teacherScopeRequired);
                return <label key={field.name} className={field.span === 2 || field.type === 'textarea' ? 'span-2' : ''}>
                {field.label}
                {field.type === 'textarea' ? <textarea required={required} value={form[field.name] ?? ''} onChange={(event) => changeField(field.name, event.target.value)}/>
                  : field.type === 'select' || field.type === 'students' || field.type === 'classes' || field.type === 'sections' || field.type === 'staff' ? (
                    <select required={required} value={form[field.name] ?? ''} onChange={(event) => changeField(field.name, event.target.value)}>
                      <option value="">Select…</option>
                      {field.type === 'students' && students.map((student) => <option key={student.id} value={student.id}>{studentLabel(student)}</option>)}
                      {field.type === 'classes' && classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                      {field.type === 'sections' && sections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                      {field.type === 'staff' && staff.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.role}</option>)}
                      {field.type === 'select' && (field.options || []).map((option) => <option key={option} value={option} disabled={activeModule === 'admissions' && option === 'enrolled' && editing?.status !== 'enrolled'}>{option.replaceAll('_', ' ')}</option>)}
                    </select>
                  ) : <input required={required} type={field.type || 'text'} min={field.min} value={form[field.name] ?? ''} onChange={(event) => changeField(field.name, event.target.value)}/>}
              </label>;
              })}
              {activeModule === 'fees' && editing && <div className="span-2 helper-text">Recorded payments: {Number(editing.data?.paidAmount || 0)} of {Number(editing.data?.amount || 0)}. Use “Record payment” to add another payment and issue its receipt.</div>}
            </div>
            <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setShowForm(false)}>Cancel</button><button type="submit" className="primary-btn" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create record'}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}
