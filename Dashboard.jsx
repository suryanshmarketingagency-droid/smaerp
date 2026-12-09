import { useEffect, useMemo, useState } from 'react';
import {
  Activity, BookOpen, Bus, CalendarCheck, ClipboardList, CreditCard,
  FileText, GraduationCap, Library, School, ShieldCheck, Users
} from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { operationGroups, operationModules } from './operationsConfig';

const adminRoles = ['School Admin', 'Principal', 'Administrator'];
const moduleIcons = {
  admissions: ClipboardList,
  attendance: CalendarCheck,
  'staff-attendance': Users,
  fees: CreditCard,
  exams: FileText,
  timetable: CalendarCheck,
  programs: BookOpen,
  notices: FileText,
  library: Library,
  transport: Bus,
  inventory: Activity,
  certificates: ShieldCheck,
  'portal-users': Users,
  permissions: ShieldCheck,
  audit: FileText,
  reports: Activity
};

function moduleAccessKey(module) {
  return module === 'portal-users' ? 'portalUsers' : module;
}

function featureLabel(module) {
  return operationModules.find(([key]) => key === module)?.[1] || module;
}

export default function Dashboard() {
  const { user } = useAuth();
  const [summary, setSummary] = useState(null);
  const [access, setAccess] = useState({});
  const [error, setError] = useState('');
  const isSuperAdmin = user?.role === 'Super Admin';
  const isAdmin = adminRoles.includes(user?.role);
  const isTeacher = user?.role === 'Teacher';
  const isPortal = ['Parent', 'Student'].includes(user?.role);
  const specialistModule = { Accountant: 'fees', Librarian: 'library', 'Transport Manager': 'transport' }[user?.role];

  useEffect(() => {
    let active = true;
    async function loadDashboard() {
      try {
        const { data: summaryData } = isSuperAdmin
          ? await api.get('/subscriptions/summary')
          : await api.get('/dashboard/summary');
        if (!active) return;
        setSummary(isSuperAdmin ? { ...summaryData.summary, scope: 'platform' } : summaryData);
        if (isSuperAdmin) return;
        const { data } = await api.get('/operations/access');
        if (active) setAccess(data.access || {});
      } catch (loadError) {
        if (active) setError(loadError.response?.data?.message || 'Unable to load your role-based dashboard.');
      }
    }
    loadDashboard();
    return () => { active = false; };
  }, [isSuperAdmin, user?.id]);

  const enabledModules = useMemo(() => operationGroups.flatMap((group) => group.modules)
    .filter((module) => Boolean(Number(access[moduleAccessKey(module)]?.canView))), [access]);

  const actions = useMemo(() => {
    let modules = [];
    if (isAdmin) modules = enabledModules;
    else if (isTeacher) modules = ['attendance', 'exams', 'timetable', 'notices'];
    else if (isPortal) modules = ['attendance', 'fees', 'exams', 'timetable', 'notices', 'library', 'certificates'];
    else if (specialistModule) modules = [specialistModule, 'reports'];
    return modules.filter((module) => enabledModules.includes(module)).map((module) => ({
      key: module,
      label: featureLabel(module),
      to: `/operations/${module}`,
      Icon: moduleIcons[module] || BookOpen
    }));
  }, [enabledModules, isAdmin, isPortal, isTeacher, specialistModule]);

  const stats = useMemo(() => {
    if (!summary) return [];
    if (summary.scope === 'platform') {
      return [
        { label: 'Institutions', value: summary.institutions, Icon: School },
        { label: 'Active subscriptions', value: summary.activeSubscriptions, Icon: ShieldCheck },
        { label: 'Inactive subscriptions', value: summary.inactiveSubscriptions, Icon: Activity },
        { label: 'Outstanding invoices', value: summary.outstandingInvoices, Icon: CreditCard }
      ];
    }
    if (summary.scope === 'teacher' || summary.scope === 'portal') {
      return [
        { label: summary.scope === 'teacher' ? 'Assigned students' : 'Linked students', value: summary.students, Icon: GraduationCap },
        { label: 'Classes', value: summary.classes, Icon: BookOpen },
        { label: 'Attendance today', value: summary.attendanceMarkedToday, Icon: CalendarCheck }
      ];
    }
    if (summary.scope === 'service') {
      return [{ label: featureLabel(summary.module), value: summary.records, Icon: moduleIcons[summary.module] || Activity }];
    }
    if (summary.scope === 'school') {
      return [
        { label: 'Active students', value: summary.students, Icon: GraduationCap },
        { label: 'Classes', value: summary.classes, Icon: BookOpen },
        { label: 'Active staff', value: summary.staff, Icon: Users },
        { label: 'Attendance today', value: summary.attendanceMarkedToday, Icon: CalendarCheck }
      ];
    }
    return [];
  }, [summary]);

  const title = isSuperAdmin
    ? 'Platform overview'
    : isTeacher
      ? 'Your assigned classes'
      : isPortal
        ? 'Your student updates'
        : specialistModule
          ? `${featureLabel(specialistModule)} workspace`
          : user?.role === 'Driver'
            ? 'Driver workspace'
            : 'Institution overview';
  const intro = isSuperAdmin
    ? 'Register schools and colleges, manage subscription plans, and track invoices and payments.'
    : isTeacher
      ? 'Work with assigned students, attendance, exams, timetables and parent notices.'
      : isPortal
        ? 'View information only for the student records linked to your account.'
        : specialistModule
          ? `Use the ${featureLabel(specialistModule).toLowerCase()} features enabled for your role.`
          : user?.role === 'Driver'
            ? 'Driver route access has not been configured. Contact your administrator.'
            : 'Choose a workflow below. Your role controls which records you can view and manage.';

  return (
    <div className="page role-dashboard">
      <div className="page-heading">
        <div>
          <span className="eyebrow">{user?.role?.toUpperCase()} WORKSPACE</span>
          <h1>Welcome, {user?.name?.split(' ')[0] || 'there'}</h1>
          <p>{intro}</p>
        </div>
        {isAdmin && (
          <button
            className="primary-btn"
            type="button"
            onClick={() => window.dispatchEvent(new Event('open-subscription-renewal'))}
          >
            <CreditCard size={16} /> Plans &amp; billing
          </button>
        )}
      </div>

      {error && <div className="error-box">{error}</div>}

      <section className="role-dashboard-hero">
        <div className="role-dashboard-copy">
          <span className="eyebrow">WORKFLOW</span>
          <h2>{title}</h2>
          <p>{intro}</p>
        </div>
        <div className="role-dashboard-scope">
          <ShieldCheck size={18} />
          <span>Signed in as <strong>{user?.role}</strong></span>
        </div>
      </section>

      {stats.length > 0 && (
        <div className="stats-grid role-dashboard-stats">
          {stats.map(({ label, value, Icon }) => (
            <div className="stat-card" key={label}>
              <div className="stat-icon blue"><Icon size={20} /></div>
              <span>{label}</span>
              <strong>{value ?? '—'}</strong>
            </div>
          ))}
        </div>
      )}

      <section className="role-feature-section">
        <div className="role-section-heading">
          <div>
            <span className="eyebrow">ROLE-ENABLED FEATURES</span>
            <h2>{actions.length ? 'Choose your next task' : 'No features enabled'}</h2>
          </div>
          {isAdmin && <Link className="text-action" to="/operations/permissions">Manage role permissions</Link>}
        </div>
        {isSuperAdmin ? (
          <div className="role-feature-grid">
            <Link className="role-feature-card" to="/schools">
              <span className="role-feature-icon"><School size={19} /></span>
              <span><strong>Institutions</strong><small>Register and update schools and colleges</small></span>
            </Link>
            <Link className="role-feature-card" to="/subscriptions">
              <span className="role-feature-icon"><CreditCard size={19} /></span>
              <span><strong>Subscriptions &amp; billing</strong><small>Plans, renewals, invoices and manual payments</small></span>
            </Link>
          </div>
        ) : actions.length ? (
          <div className="role-feature-grid">
            {actions.map(({ key, label, to, Icon }) => (
              <Link className="role-feature-card" to={to} key={key}>
                <span className="role-feature-icon"><Icon size={19} /></span>
                <span><strong>{label}</strong><small>Open {label.toLowerCase()} workspace</small></span>
              </Link>
            ))}
            {isAdmin && (
              <>
                <Link className="role-feature-card" to="/students">
                  <span className="role-feature-icon"><GraduationCap size={19} /></span>
                  <span><strong>Students</strong><small>Admissions and student profiles</small></span>
                </Link>
                <Link className="role-feature-card" to="/classes">
                  <span className="role-feature-icon"><BookOpen size={19} /></span>
                  <span><strong>Classes & Sections</strong><small>Academic structure and teacher assignments</small></span>
                </Link>
                <Link className="role-feature-card" to="/staff">
                  <span className="role-feature-icon"><Users size={19} /></span>
                  <span><strong>Staff & Users</strong><small>Provision logins and assign roles</small></span>
                </Link>
              </>
            )}
            {isTeacher && (
              <>
                <Link className="role-feature-card" to="/students">
                  <span className="role-feature-icon"><GraduationCap size={19} /></span>
                  <span><strong>My Students</strong><small>Only assigned classes and sections</small></span>
                </Link>
                <Link className="role-feature-card" to="/classes">
                  <span className="role-feature-icon"><BookOpen size={19} /></span>
                  <span><strong>My Classes</strong><small>Read-only assigned class sections</small></span>
                </Link>
              </>
            )}
          </div>
        ) : (
          <div className="panel empty-state">
            <strong>{user?.role === 'Driver' ? 'No driver routes assigned' : 'Ask an administrator to enable features for your role.'}</strong>
            <span>Only authorized features appear in this workspace.</span>
          </div>
        )}
      </section>
    </div>
  );
}
