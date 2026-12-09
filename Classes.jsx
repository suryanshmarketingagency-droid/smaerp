import { useEffect, useState } from 'react';
import { Plus, BookOpen, Layers, Trash2 } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import '../operations.css';

export default function Classes() {
  const { user } = useAuth();
  const canManage = ['School Admin', 'Principal', 'Administrator'].includes(user?.role);
  const [classes, setClasses] = useState([]);
  const [className, setClassName] = useState('');
  const [sectionNames, setSectionNames] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadClasses() {
    const [{ data: classData }, { data: sectionData }] = await Promise.all([
      api.get('/classes'),
      api.get('/classes/sections')
    ]);
    const sectionsByClass = new Map();
    for (const section of sectionData.sections || []) {
      const current = sectionsByClass.get(Number(section.classId)) || [];
      sectionsByClass.set(Number(section.classId), [...current, section]);
    }
    setClasses((classData.classes || []).map((item) => ({
      ...item,
      sectionDetails: sectionsByClass.get(Number(item.id)) || []
    })));
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadClasses()
      .then(() => { if (active) setError(''); })
      .catch((e) => { if (active) setError(e.response?.data?.message || 'Unable to load classes.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function addClass(event) {
    event.preventDefault();
    setError('');
    try {
      await api.post('/classes', { name: className.trim() });
      setClassName('');
      await loadClasses();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to create class.');
    }
  }

  async function addSection(event, classId) {
    event.preventDefault();
    const name = (sectionNames[classId] || '').trim();
    if (!name) return;
    setError('');
    try {
      await api.post(`/classes/${classId}/sections`, { name });
      setSectionNames((current) => ({ ...current, [classId]: '' }));
      await loadClasses();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to create section.');
    }
  }

  async function deleteClass(item) {
    if (!window.confirm(`Delete class "${item.name}"? Classes with sections, students, notices or timetable records cannot be deleted.`)) return;
    setError('');
    try {
      await api.delete(`/classes/${item.id}`);
      await loadClasses();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to delete class.');
    }
  }

  async function deleteSection(item, section) {
    if (!window.confirm(`Delete section "${section.name}" from ${item.name}?`)) return;
    setError('');
    try {
      await api.delete(`/classes/${item.id}/sections/${section.id}`);
      await loadClasses();
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to delete section.');
    }
  }

  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">ACADEMIC STRUCTURE</span>
          <h1>Classes &amp; Sections</h1>
          <p>View the classes and sections available to your role.</p>
        </div>
      </div>

      {error && <div className="error-box" role="alert">{error}</div>}

      {loading ? (
        <div className="loading-state">Loading classes…</div>
      ) : (
      <div className="classes-layout">
        {canManage && (
          <div className="panel add-class-panel">
            <h3>Add a class</h3>
            <form onSubmit={addClass}>
              <label>
                Class name
                <input value={className} onChange={(event) => setClassName(event.target.value)} required placeholder="e.g. Grade 8" />
              </label>
              <button className="primary-btn" type="submit">
                <Plus size={16} /> Add class
              </button>
            </form>
          </div>
        )}
        {classes.length === 0 ? (
        <div className="empty-state">No classes are available for this institution.</div>
        ) : (
        <div className="class-list">
          {classes.map((item) => (
            <article className="panel class-card" key={item.id}>
              <div className="class-card-head">
                <span className="class-symbol"><BookOpen size={18} /></span>
                <div className="class-info"><strong>{item.name}</strong><small>{item.studentCount || 0} students</small></div>
                <span className="section-count">{item.sections ? item.sections.split(',').length : 0} sections</span>
                {canManage && <button type="button" className="text-action danger" onClick={() => deleteClass(item)}><Trash2 size={14}/> Delete class</button>}
              </div>
              <div className="section-list">
                {item.sectionDetails.length ? item.sectionDetails.map((section) => (
                  <span className="section-chip" key={section.id}><Layers size={13} /> {section.name}
                    {canManage && <button type="button" className="icon-btn section-delete" aria-label={`Delete section ${section.name}`} onClick={() => deleteSection(item, section)}><Trash2 size={13}/></button>}
                  </span>
                )) : <span className="helper-text">No sections have been added.</span>}
              </div>
              {canManage && (
                <form className="inline-add" onSubmit={(event) => addSection(event, item.id)}>
                  <input value={sectionNames[item.id] || ''}
                    onChange={(event) => setSectionNames((current) => ({ ...current, [item.id]: event.target.value }))}
                    required placeholder="New section, e.g. A" />
                  <button className="secondary-btn small" type="submit">Add section</button>
                </form>
              )}
            </article>
          ))}
        </div>
      )}
      </div>
      )}
    </div>
  );
}
