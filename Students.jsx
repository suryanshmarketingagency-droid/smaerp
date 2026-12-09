import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, X, Users, RefreshCw, Pencil, Trash2, Receipt, Printer, CreditCard } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';

const emptyForm = {
  firstName: '',
  lastName: '',
  gender: '',
  phone: '',
  guardianName: '',
  guardianPhone: '',
  classId: '',
  sectionId: '',
  status: 'active'
};

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Unable to read the student photo.'));
    reader.readAsDataURL(blob);
  });
}

async function createStudentPhotoDataUrl(file) {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file for the student photo.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Choose an image smaller than 10 MB.');

  const imageUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('Unable to open this image file.'));
      image.src = imageUrl;
    });
  } finally {
    URL.revokeObjectURL(imageUrl);
  }

  if (!image.naturalWidth || !image.naturalHeight) throw new Error('This image has invalid dimensions.');
  const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to process this image in your browser.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  let photoBlob = null;
  for (const quality of [0.82, 0.72, 0.62, 0.52]) {
    photoBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (photoBlob && photoBlob.size <= 700 * 1024) break;
  }
  if (!photoBlob || photoBlob.size > 700 * 1024) {
    throw new Error('This image could not be compressed below 700 KB. Choose a smaller image.');
  }
  return readBlobAsDataUrl(photoBlob);
}

export default function Students() {
  const { user } = useAuth();
  const isTeacher = user?.role === 'Teacher';
  const canEdit = ['School Admin', 'Principal', 'Administrator', 'Teacher'].includes(user?.role);
  const canManageEnrollment = ['School Admin', 'Principal', 'Administrator'].includes(user?.role);
  const [students, setStudents] = useState([]);
  const [classes, setClasses] = useState([]);
  const [sections, setSections] = useState([]);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [feeStudent, setFeeStudent] = useState(null);
  const [feeLedger, setFeeLedger] = useState(null);
  const [feeLoading, setFeeLoading] = useState(false);
  const [idCardStudent, setIdCardStudent] = useState(null);
  const [idCardPhoto, setIdCardPhoto] = useState('');
  const [idCardPhotoLoading, setIdCardPhotoLoading] = useState(false);
  const [idCardPhotoSaving, setIdCardPhotoSaving] = useState(false);
  const [idCardError, setIdCardError] = useState('');
  const canViewFees = ['School Admin', 'Principal', 'Administrator', 'Accountant', 'Parent', 'Student'].includes(user?.role);
  const canManageFees = ['School Admin', 'Principal', 'Administrator', 'Accountant'].includes(user?.role);

  async function load(searchTerm = search) {
    try {
      const { data } = await api.get('/students', { params: { search: searchTerm } });
      const loadedStudents = data.students || [];
      setStudents(loadedStudents);
      setError('');
      return loadedStudents;
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to load students.');
      return [];
    }
  }

  useEffect(() => {
    load();
  }, [search]);

  useEffect(() => {
    if (!canManageEnrollment) return;
    api.get('/classes')
      .then(({ data }) => setClasses(data.classes || []))
      .catch((e) => setError(e.response?.data?.message || 'Unable to load classes.'));
  }, [canManageEnrollment]);

  useEffect(() => {
    if (!form.classId || !canManageEnrollment) {
      setSections([]);
      return undefined;
    }
    let active = true;
    api.get(`/classes/${form.classId}/sections`)
      .then(({ data }) => { if (active) setSections(data.sections || []); })
      .catch((e) => { if (active) setError(e.response?.data?.message || 'Unable to load sections.'); });
    return () => { active = false; };
  }, [form.classId, canManageEnrollment]);

  useEffect(() => {
    if (!idCardStudent) return undefined;
    let active = true;
    setIdCardPhoto('');
    setIdCardError('');
    setIdCardPhotoLoading(true);
    api.get(`/students/${idCardStudent.id}/photo`, { responseType: 'blob' })
      .then(async ({ data }) => {
        const photoDataUrl = await readBlobAsDataUrl(data);
        if (active) setIdCardPhoto(photoDataUrl);
      })
      .catch((photoLoadError) => {
        if (active && photoLoadError.response?.status !== 404) {
          setIdCardError(photoLoadError.response?.data?.message || 'Unable to load the student photo.');
        }
      })
      .finally(() => { if (active) setIdCardPhotoLoading(false); });
    return () => { active = false; };
  }, [idCardStudent?.id]);

  const count = useMemo(() => students.length, [students]);

  function change(e) {
    setForm((current) => e.target.name === 'classId'
      ? { ...current, classId: e.target.value, sectionId: '' }
      : { ...current, [e.target.name]: e.target.value });
  }

  function resetForm() {
    setForm(emptyForm);
    setEditingId(null);
  }

  function openCreate() {
    resetForm();
    setSuccess('');
    setShow(true);
  }

  function openEdit(student) {
    setEditingId(student.id);
    setForm({
      admissionNo: student.admissionNo || '',
      firstName: student.firstName || '',
      lastName: student.lastName || '',
      gender: student.gender || '',
      phone: student.phone || '',
      guardianName: student.guardianName || '',
      guardianPhone: student.guardianPhone || '',
      classId: student.classId ? String(student.classId) : '',
      sectionId: student.sectionId ? String(student.sectionId) : '',
      status: student.status || 'active'
    });
    setShow(true);
  }

  function openIdCard(student) {
    setIdCardStudent(student);
    setIdCardPhoto('');
    setIdCardError('');
  }

  async function saveIdCardPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !idCardStudent) return;

    setIdCardPhotoSaving(true);
    setIdCardError('');
    try {
      const photoDataUrl = await createStudentPhotoDataUrl(file);
      await api.put(`/students/${idCardStudent.id}/photo`, { photoDataUrl });
      setIdCardPhoto(photoDataUrl);
    } catch (photoSaveError) {
      setIdCardError(photoSaveError.response?.data?.message || photoSaveError.message || 'Unable to save the student photo.');
    } finally {
      setIdCardPhotoSaving(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      let newlyEnrolledStudentId = null;
      if (editingId) {
        const payload = { ...form };
        if (isTeacher) {
          delete payload.classId;
          delete payload.sectionId;
          delete payload.status;
        }
        await api.put(`/students/${editingId}`, payload);
        setSuccess('Student details updated.');
      } else {
        const { data } = await api.post('/students', form);
        newlyEnrolledStudentId = data.id;
        const duesMessage = data.generatedDues
          ? ` ${data.generatedDues} scheduled fee item${data.generatedDues === 1 ? '' : 's'} assigned.`
          : '';
        setSuccess(`Student registered. Admission number: ${data.admissionNo}.${duesMessage}`);
      }
      resetForm();
      setShow(false);
      const refreshedStudents = await load(newlyEnrolledStudentId ? '' : search);
      if (newlyEnrolledStudentId) {
        setSearch('');
        const enrolledStudent = refreshedStudents.find((student) => Number(student.id) === Number(newlyEnrolledStudentId));
        if (enrolledStudent) openIdCard(enrolledStudent);
      }
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to save student.');
    } finally {
      setBusy(false);
    }
  }

  async function deactivate(student) {
    if (!window.confirm(`Deactivate ${student.firstName} ${student.lastName || ''}? Student records and history will be retained.`)) return;
    setError('');
    setSuccess('');
    try {
      await api.delete(`/students/${student.id}`, { data: { schoolId: student.schoolId || null } });
      await load();
      setSuccess('Student deactivated. Student records and history were retained.');
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to deactivate student.');
    }
  }

  async function openFees(student) {
    setFeeStudent(student);
    setFeeLedger(null);
    setFeeLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/fees/students/${student.id}`);
      setFeeLedger(data);
    } catch (e) {
      setFeeStudent(null);
      setError(e.response?.data?.message || 'Unable to load this student’s fees and receipts.');
    } finally {
      setFeeLoading(false);
    }
  }

  async function recordStudentFeePayment(fee) {
    const outstanding = Math.max(0, Number(fee.data.amount || 0) - Number(fee.data.paidAmount || 0));
    const amount = window.prompt(`Payment amount (outstanding: ${formatCurrency(outstanding)})`, outstanding.toFixed(2));
    if (amount === null) return;
    const method = window.prompt('Payment method: cash, UPI, bank transfer, cheque, or card', 'cash');
    if (method === null) return;
    setError('');
    try {
      await api.post(`/operations/fees/${fee.id}/payments`, { amount: Number(amount), paymentMethod: method });
      await openFees(feeStudent);
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to record the fee payment.');
    }
  }

  function printFeeReceipt(fee, payment) {
    const popup = window.open('', '_blank', 'width=760,height=760');
    if (!popup) {
      setError('Allow pop-ups to print the fee receipt.');
      return;
    }
    const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
    const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(payment.amount || 0));
    popup.document.write(`<!doctype html><html><head><title>Fee receipt ${safe(payment.receiptNo)}</title><style>body{font-family:Arial,sans-serif;padding:40px;color:#18344f}main{max-width:680px;margin:auto;border:1px solid #ccd8e2;padding:32px}h1{text-align:center}table{width:100%;margin-top:24px;border-collapse:collapse}td{padding:12px;border-bottom:1px solid #e4ebf0}.right{text-align:right}</style></head><body><main><h1>Fee Payment Receipt</h1><p>Receipt No: ${safe(payment.receiptNo)}</p><p>Student: ${safe(`${feeStudent.firstName || ''} ${feeStudent.lastName || ''}`.trim())}</p><p>Admission No: ${safe(feeStudent.admissionNo)}</p><table><tr><td>Fee item</td><td class="right">${safe(fee.data.feeType || fee.title)}</td></tr><tr><td>Academic year</td><td class="right">${safe(fee.data.academicYear || '—')}</td></tr><tr><td>Amount paid</td><td class="right">${safe(amount)}</td></tr><tr><td>Payment method</td><td class="right">${safe(payment.method || 'Manual')}</td></tr><tr><td>Payment date</td><td class="right">${safe(payment.paidAt || '')}</td></tr></table><p>Payment recorded by ${safe(user?.name || 'School')}</p></main><script>window.onload=()=>window.print()</script></body></html>`);
    popup.document.close();
  }

  function formatCurrency(amount) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(amount || 0));
  }

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">STUDENT MANAGEMENT</span>
          <h1>Students</h1>
          <p>Maintain student profiles and admission records.</p>
        </div>
        {canManageEnrollment && <button className="primary-btn" onClick={openCreate}><Plus size={17} /> Add student</button>}
      </div>
      {error && <div className="error-box">{error}</div>}
      {success && <div className="success-box">{success}</div>}
      <div className="panel table-panel">
        <div className="table-toolbar">
          <div className="search-box">
            <Search size={17} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or admission number…" />
          </div>
          <div className="result-count">
            <Users size={15} />
            {count} records
            <button className="icon-btn" onClick={load} title="Refresh"><RefreshCw size={15} /></button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>STUDENT</th>
                <th>STUDENT / ADMISSION NO.</th>
                <th>CLASS</th>
                <th>CONTACT</th>
                <th>STATUS</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="student-cell">
                      <div className="student-avatar">{s.firstName?.slice(0, 1)}</div>
                      <div>
                        <strong>{s.firstName} {s.lastName || ''}</strong>
                        <small>{s.gender || '—'}</small>
                      </div>
                    </div>
                  </td>
                  <td>{s.admissionNo}</td>
                  <td>{s.className ? `${s.className}${s.sectionName ? ` - ${s.sectionName}` : ''}` : 'Not assigned'}</td>
                  <td>{s.phone || '—'}</td>
                  <td><span className={`table-status ${s.status}`}>{s.status}</span></td>
                  <td>
                    <div className="table-actions">
                      {s.status === 'active' && <button type="button" className="text-action" onClick={() => openIdCard(s)}><CreditCard size={14} /> ID card</button>}
                      {canEdit && <button type="button" className="text-action" onClick={() => openEdit(s)}><Pencil size={14} /> Edit</button>}
                      {canViewFees && <button type="button" className="text-action" onClick={() => openFees(s)}><Receipt size={14} /> Fees & receipts</button>}
                      {canManageEnrollment && s.status === 'active' && <button type="button" className="text-action danger" onClick={() => deactivate(s)}><Trash2 size={14} /> Deactivate</button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!students.length && (
                <tr>
                  <td colSpan="6">
                    <div className="empty-state">
                      <Users size={25} />
                      <strong>No students found</strong>
                      <span>Add a student or change your search.</span>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {idCardStudent && (
        <div className="modal-backdrop id-card-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setIdCardStudent(null);
        }}>
          <section className="modal id-card-modal" role="dialog" aria-modal="true" aria-labelledby="student-id-card-title">
            <div className="modal-head">
              <div>
                <span className="eyebrow">STUDENT IDENTITY</span>
                <h2 id="student-id-card-title">Student ID card</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="Close ID card" onClick={() => setIdCardStudent(null)}><X /></button>
            </div>
            {idCardError && <div className="error-box" role="alert">{idCardError}</div>}
            <div className="id-card-preview-wrap">
              <article className="student-id-card id-card-print">
                <header className="student-id-card-header">
                  <span>{idCardStudent.schoolCode || 'STUDENT ID'}</span>
                  <strong>{idCardStudent.schoolName || 'School / College'}</strong>
                </header>
                <div className="student-id-card-body">
                  {idCardPhoto
                    ? <img className="student-id-card-photo" src={idCardPhoto} alt={`${idCardStudent.firstName} ${idCardStudent.lastName || ''}`} />
                    : <div className="student-id-card-photo student-id-card-placeholder" aria-label="Student photo placeholder">
                      {(idCardStudent.firstName?.[0] || 'S')}{idCardStudent.lastName?.[0] || ''}
                    </div>}
                  <div className="student-id-card-details">
                    <strong>{idCardStudent.firstName} {idCardStudent.lastName || ''}</strong>
                    <span>ADMISSION NO.</span>
                    <b>{idCardStudent.admissionNo || '—'}</b>
                    <span>CLASS / SECTION</span>
                    <b>{idCardStudent.className
                      ? `${idCardStudent.className}${idCardStudent.sectionName ? ` / ${idCardStudent.sectionName}` : ''}`
                      : 'Not assigned'}</b>
                  </div>
                </div>
                <footer className="student-id-card-footer">Valid while enrolled</footer>
              </article>
              {idCardPhotoLoading && <p className="muted-text" role="status">Loading student photo…</p>}
            </div>
            {canManageEnrollment && (
              <label className="id-card-photo-upload">
                {idCardPhotoSaving ? 'Saving student photo…' : idCardPhoto ? 'Replace student photo' : 'Add student photo'}
                <input type="file" accept="image/*" onChange={saveIdCardPhoto} disabled={idCardPhotoSaving} />
                <small>Images are resized and saved as JPEG (max 700 KB).</small>
              </label>
            )}
            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setIdCardStudent(null)}>Close</button>
              <button type="button" className="primary-btn" onClick={() => window.print()} disabled={idCardPhotoLoading || idCardPhotoSaving}>
                <Printer size={15} /> Print / Save PDF
              </button>
            </div>
          </section>
        </div>
      )}
      {feeStudent && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setFeeStudent(null); }}>
          <section className="modal fee-ledger-modal" role="dialog" aria-modal="true" aria-labelledby="student-fee-ledger-title">
            <div className="modal-head">
              <div>
                <span className="eyebrow">STUDENT FINANCE</span>
                <h2 id="student-fee-ledger-title">{feeStudent.firstName} {feeStudent.lastName || ''} · Fees & receipts</h2>
                <p className="muted-text">Admission no. {feeStudent.admissionNo || '—'}</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Close fee ledger" onClick={() => setFeeStudent(null)}><X /></button>
            </div>
            {feeLoading ? <div className="empty-state">Loading fee ledger…</div> : feeLedger && <>
              <div className="fee-ledger-summary">
                <div><span>Total fees</span><strong>{formatCurrency(feeLedger.summary.total)}</strong></div>
                <div><span>Paid</span><strong>{formatCurrency(feeLedger.summary.paid)}</strong></div>
                <div><span>Outstanding</span><strong>{formatCurrency(feeLedger.summary.outstanding)}</strong></div>
              </div>
              <div className="fee-ledger-table-wrap">
                <table className="fee-ledger-table">
                  <thead><tr><th>FEE ITEM</th><th>ACADEMIC YEAR</th><th>DUE DATE</th><th>AMOUNT</th><th>PAID</th><th>STATUS / RECEIPTS</th></tr></thead>
                  <tbody>{feeLedger.fees.map((fee) => (
                    <tr key={fee.id}>
                      <td><strong>{fee.data.feeType || fee.title}</strong>{fee.data.feePlanName && <small className="fee-plan-origin">{fee.data.feePlanName}</small>}</td>
                      <td>{fee.data.academicYear || '—'}</td>
                      <td>{fee.data.dueDate || '—'}</td>
                      <td>{formatCurrency(fee.data.amount)}</td>
                      <td>{formatCurrency(fee.data.paidAmount)}</td>
                      <td>
                        <div className="fee-ledger-payments">
                          <span className={`table-status ${fee.status}`}>{fee.status}</span>
                          {canManageFees && !['paid', 'waived'].includes(fee.status) && Number(fee.data.amount || 0) > Number(fee.data.paidAmount || 0)
                            && <button type="button" className="text-action" onClick={() => recordStudentFeePayment(fee)}><CreditCard size={13}/> Record payment</button>}
                          {(fee.data.payments || []).map((payment) => (
                            <span key={payment.receiptNo}>{payment.receiptNo} · {formatCurrency(payment.amount)}
                              <button type="button" className="text-action" aria-label={`Print receipt ${payment.receiptNo}`} onClick={() => printFeeReceipt(fee, payment)}><Printer size={13}/> Print</button>
                            </span>
                          ))}
                          {fee.data.receiptNo && !(fee.data.payments || []).length && <span>{fee.data.receiptNo}
                            <button type="button" className="text-action" aria-label={`Print receipt ${fee.data.receiptNo}`} onClick={() => printFeeReceipt(fee, {
                              receiptNo: fee.data.receiptNo,
                              amount: fee.data.paidAmount,
                              method: fee.data.paymentMethod,
                              paidAt: fee.data.paidAt
                            })}><Printer size={13}/> Print</button>
                          </span>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!feeLedger.fees.length && <tr><td colSpan="6"><div className="empty-state"><strong>No fee dues recorded</strong><span>New fee plans will be applied automatically when assigned to this student’s class.</span></div></td></tr>}
                  </tbody>
                </table>
              </div>
            </>}
            <div className="modal-actions"><button type="button" className="secondary-btn" onClick={() => setFeeStudent(null)}>Close</button></div>
          </section>
        </div>
      )}
      {show && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShow(false); resetForm(); } }}>
          <form className="modal" onSubmit={submit}>
            <div className="modal-head">
              <div>
                <span className="eyebrow">{editingId ? 'UPDATE RECORD' : 'NEW RECORD'}</span>
                <h2>{editingId ? 'Edit student' : 'Add student'}</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => { setShow(false); resetForm(); }}><X /></button>
            </div>
            <div className="form-grid">
              {editingId
                ? <label>Admission number<input value={form.admissionNo || ''} readOnly /></label>
                : <p className="form-hint span-2">A unique student number is generated automatically when the record is saved.</p>}
              <label>First name *<input name="firstName" value={form.firstName} onChange={change} required /></label>
              <label>Last name<input name="lastName" value={form.lastName} onChange={change} /></label>
              <label>Status
                <select name="status" value={form.status} onChange={change} disabled={isTeacher}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              {canManageEnrollment && <>
                <label>Class
                  <select name="classId" value={form.classId} onChange={change}>
                    <option value="">Not assigned</option>
                    {classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <label>Section
                  <select name="sectionId" value={form.sectionId} onChange={change} disabled={!form.classId}>
                    <option value="">Not assigned</option>
                    {sections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
              </>}
              <label>Gender<select name="gender" value={form.gender} onChange={change}>
                <option value="">Select</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
                <option value="prefer_not_to_say">Prefer not to say</option>
              </select></label>
              <label>Student phone<input name="phone" value={form.phone} onChange={change} /></label>
              <label>Guardian name<input name="guardianName" value={form.guardianName} onChange={change} /></label>
              <label className="span-2">Guardian phone<input name="guardianPhone" value={form.guardianPhone} onChange={change} /></label>
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => { setShow(false); resetForm(); }}>Cancel</button>
              <button className="primary-btn" disabled={busy}>{busy ? 'Saving…' : (editingId ? 'Save changes' : 'Save student')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

