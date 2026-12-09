import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Users, GraduationCap, LogOut, School, BookOpen, Bell, Menu, X,
  ChevronRight, Sparkles, Layers, CreditCard, Target
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';
import { operationGroups, operationModules } from '../pages/operationsConfig';
import SubscriptionRenewal from './SubscriptionRenewal';

const adminRoles = ['School Admin', 'Principal', 'Administrator'];
const studentReadRoles = [...adminRoles, 'Teacher', 'Accountant', 'Librarian', 'Transport Manager', 'Parent', 'Student'];

function accessKey(module) {
  return module === 'portal-users' ? 'portalUsers' : module;
}

function canView(access, module) {
  const permission = access[accessKey(module)];
  return Boolean(permission && Number(permission.canView));
}

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isSuperAdmin = user?.role === 'Super Admin';
  const isInstitutionAdmin = adminRoles.includes(user?.role);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [access, setAccess] = useState({});
  const [featuresReady, setFeaturesReady] = useState(false);
  const [featureError, setFeatureError] = useState('');
  const [leadSummary, setLeadSummary] = useState(null);
  const [leadSummaryError, setLeadSummaryError] = useState('');
  const [showLeadNotifications, setShowLeadNotifications] = useState(false);
  const [leadSoundsEnabled, setLeadSoundsEnabled] = useState(() => localStorage.getItem('crmLeadSoundsEnabled') === 'true');
  const [leadSoundError, setLeadSoundError] = useState('');
  const leadAlertAudioRef = useRef(null);
  const audioUnlockedRef = useRef(false);
  const previousFollowUpsRef = useRef(null);

  function getLeadAlertAudio() {
    if (!leadAlertAudioRef.current) {
      leadAlertAudioRef.current = new Audio('/suryansh-notification-tone.wav');
      leadAlertAudioRef.current.preload = 'auto';
      leadAlertAudioRef.current.volume = 0.8;
    }
    return leadAlertAudioRef.current;
  }

  async function playLeadAlert() {
    try {
      const audio = getLeadAlertAudio();
      audio.currentTime = 0;
      await audio.play();
      audioUnlockedRef.current = true;
      setLeadSoundError('');
      return true;
    } catch {
      setLeadSoundError('Unable to play the alert audio. Check your browser audio settings.');
      return false;
    }
  }

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    function closeOnEscape(event) {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mobileMenuOpen]);

  useEffect(() => {
    let active = true;
    if (isSuperAdmin) {
      setAccess({});
      setFeaturesReady(true);
      return () => { active = false; };
    }
    async function loadFeatures() {
      setFeaturesReady(false);
      setFeatureError('');
      try {
        const { data } = await api.get('/operations/access');
        if (active) setAccess(data.access || {});
      } catch (error) {
        if (active) setFeatureError(error.response?.data?.message || 'Unable to load role-based features.');
      } finally {
        if (active) setFeaturesReady(true);
      }
    }
    loadFeatures();
    window.addEventListener('subscription-renewal-updated', loadFeatures);
    window.addEventListener('focus', loadFeatures);
    return () => {
      active = false;
      window.removeEventListener('subscription-renewal-updated', loadFeatures);
      window.removeEventListener('focus', loadFeatures);
    };
  }, [isSuperAdmin, user?.id]);

  useEffect(() => {
    if (!isSuperAdmin) {
      setLeadSummary(null);
      setLeadSummaryError('');
      setShowLeadNotifications(false);
      return undefined;
    }

    let active = true;
    async function refreshLeadSummary() {
      try {
        const { data } = await api.get('/leads/summary');
        if (active) {
          setLeadSummary(data.summary || null);
          setLeadSummaryError('');
        }
      } catch (error) {
        if (active) setLeadSummaryError(error.response?.data?.message || 'Unable to load CRM notifications.');
      }
    }
    refreshLeadSummary();
    const interval = window.setInterval(refreshLeadSummary, 60000);
    window.addEventListener('crm-leads-updated', refreshLeadSummary);
    setShowLeadNotifications(false);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('crm-leads-updated', refreshLeadSummary);
    };
  }, [isSuperAdmin, location.pathname]);

  useEffect(() => {
    if (!isSuperAdmin || !leadSoundsEnabled || audioUnlockedRef.current) return undefined;
    let active = true;
    async function unlockSound() {
      document.removeEventListener('pointerdown', unlockSound);
      document.removeEventListener('keydown', unlockSound);
      if (active) await playLeadAlert();
    }
    document.addEventListener('pointerdown', unlockSound);
    document.addEventListener('keydown', unlockSound);
    return () => {
      active = false;
      document.removeEventListener('pointerdown', unlockSound);
      document.removeEventListener('keydown', unlockSound);
    };
  }, [isSuperAdmin, leadSoundsEnabled]);

  useEffect(() => {
    if (!isSuperAdmin || !leadSummary) {
      previousFollowUpsRef.current = null;
      return;
    }
    const current = {
      today: Number(leadSummary.todayFollowUps || 0),
      overdue: Number(leadSummary.overdueFollowUps || 0)
    };
    const previous = previousFollowUpsRef.current;
    previousFollowUpsRef.current = current;
    if (!leadSoundsEnabled || !previous) return;
    const todayIncreased = current.today > previous.today;
    const overdueIncreased = current.overdue > previous.overdue;
    if (todayIncreased || overdueIncreased) void playLeadAlert();
  }, [isSuperAdmin, leadSummary?.todayFollowUps, leadSummary?.overdueFollowUps, leadSoundsEnabled]);

  const featureGroups = useMemo(() => operationGroups.map((group) => ({
    ...group,
    links: group.modules
      .filter((module) => canView(access, module))
      .map((module) => ({
        key: module,
        label: operationModules.find(([value]) => value === module)?.[1] || module,
        to: `/operations/${module}`
      }))
  })).filter((group) => group.links.length), [access]);

  const features = featureGroups.flatMap((group) => group.links);
  const coreNav = [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    ...(isSuperAdmin ? [{ to: '/schools', label: 'Schools', icon: School }] : []),
    ...(isSuperAdmin ? [{ to: '/subscriptions', label: 'Subscriptions', icon: CreditCard }] : []),
    ...(isSuperAdmin ? [{ to: '/leads', label: 'Leads', icon: Target }] : []),
    ...(studentReadRoles.includes(user?.role) ? [{ to: '/students', label: 'Students', icon: GraduationCap }] : []),
    ...(adminRoles.includes(user?.role) || user?.role === 'Teacher'
      ? [{ to: '/classes', label: 'Classes & Sections', icon: BookOpen }]
      : []),
    ...(adminRoles.includes(user?.role) ? [{ to: '/staff', label: 'Staff & Users', icon: Users }] : [])
  ];
  const quickMenu = isSuperAdmin
    ? [
      { key: 'subscriptions', label: 'Subscriptions', to: '/subscriptions' },
      { key: 'leads', label: 'Leads', to: '/leads' }
    ]
    : features.slice(0, 4);
  const noticesAvailable = canView(access, 'notices');
  const dueFollowUpCount = Number(leadSummary?.todayFollowUps || 0) + Number(leadSummary?.overdueFollowUps || 0);

  function signOut() {
    setMobileMenuOpen(false);
    logout();
    navigate('/login');
  }

  async function toggleLeadSounds() {
    if (leadSoundsEnabled) {
      let preferenceError = '';
      try {
        localStorage.setItem('crmLeadSoundsEnabled', 'false');
      } catch {
        preferenceError = 'Sound is off for this session, but the preference could not be saved.';
      }
      leadAlertAudioRef.current?.pause();
      if (leadAlertAudioRef.current) leadAlertAudioRef.current.currentTime = 0;
      audioUnlockedRef.current = false;
      setLeadSoundsEnabled(false);
      setLeadSoundError(preferenceError);
      return;
    }
    if (await playLeadAlert()) {
      let preferenceError = '';
      try {
        localStorage.setItem('crmLeadSoundsEnabled', 'true');
      } catch {
        preferenceError = 'Sound is enabled for this session, but the preference could not be saved.';
      }
      setLeadSoundsEnabled(true);
      if (preferenceError) setLeadSoundError(preferenceError);
    }
  }

  return <div className="app-shell">
    <aside className={`sidebar${mobileMenuOpen ? ' mobile-open' : ''}`} id="workspace-sidebar">
      <div className="brand"><div className="brand-mark"><School size={22} /></div><div><strong>School ERP</strong><small>Management Suite</small></div></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="workspace-nav">
        {coreNav.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} onClick={() => setMobileMenuOpen(false)} className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}>
            <item.icon size={18} /><span>{item.label}</span>
          </NavLink>
        ))}
        {featuresReady && featureGroups.map((group) => (
          <div className="feature-nav-group" key={group.label}>
            <span className="feature-nav-heading">{group.label}</span>
            {group.links.map((item) => (
              <NavLink key={item.key} to={item.to} onClick={() => setMobileMenuOpen(false)} className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}>
                <Layers size={16} /><span>{item.label}</span>
              </NavLink>
            ))}
          </div>
        ))}
        {!featuresReady && <span className="feature-nav-status">Loading role features…</span>}
        {featureError && <span className="feature-nav-error">{featureError}</span>}
      </nav>
      <div className="sidebar-bottom">
        <button className="nav-link logout" onClick={signOut}><LogOut size={18} /><span>Sign out</span></button>
      </div>
    </aside>
    {mobileMenuOpen && <button className="mobile-nav-backdrop" type="button" aria-label="Close navigation menu" onClick={() => setMobileMenuOpen(false)} />}
    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left">
          <button
            className="mobile-nav-toggle"
            type="button"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-controls="workspace-sidebar"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((open) => !open)}
          >
            {mobileMenuOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
          <div className="brand-inline">
            <span className="brand-dot" />
            <span>
              <span className="topbar-kicker">SCHOOL MANAGEMENT</span>
              <strong>Workspace</strong>
            </span>
          </div>
          <nav className="topnav-inline">
            {coreNav.slice(0, 4).map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => isActive ? 'topnav-link active' : 'topnav-link'}>
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="topbar-actions">
          <div className="topbar-badge"><Sparkles size={14} /><span>{user?.role}</span></div>
          {isInstitutionAdmin && <SubscriptionRenewal />}
          {isSuperAdmin && (
            <div className="crm-notification-wrap">
              <button
                className="crm-notification-trigger"
                type="button"
                aria-label={`CRM notifications, ${dueFollowUpCount} follow-ups due`}
                aria-expanded={showLeadNotifications}
                onClick={() => setShowLeadNotifications((value) => !value)}
              >
                <Bell size={17} />
                <span className="crm-notification-badge">{leadSummary ? dueFollowUpCount : '…'}</span>
              </button>
              {showLeadNotifications && (
                <div className="crm-notification-popover" role="dialog" aria-label="CRM lead notifications">
                  <div className="crm-notification-heading">
                    <strong>Lead overview</strong>
                    <small>Follow-ups due today or overdue</small>
                  </div>
                  {leadSummaryError && <div className="crm-notification-error" role="alert">{leadSummaryError}</div>}
                  <button className="crm-sound-toggle" type="button" aria-pressed={leadSoundsEnabled} onClick={toggleLeadSounds}>
                    <span><strong>Follow-up sound</strong><small>Test tone on enable; alert when due counts increase</small></span>
                    <b>{leadSoundsEnabled ? 'On' : 'Off'}</b>
                  </button>
                  {leadSoundError && <div className="crm-notification-error" role="alert">{leadSoundError}</div>}
                  {[
                    { label: 'Follow-ups due today', value: leadSummary?.todayFollowUps, to: '/leads?followUp=today' },
                    { label: 'Overdue leads', value: leadSummary?.overdueFollowUps, to: '/leads?followUp=overdue' },
                    { label: 'Connected', value: leadSummary?.connectedLeads, to: '/leads?connectionStatus=connected' },
                    { label: 'Not connected', value: leadSummary?.notConnectedLeads, to: '/leads?connectionStatus=not_connected' },
                    { label: 'New leads', value: leadSummary?.newLeads, to: '/leads?status=new' }
                  ].map((item) => (
                    <button className="crm-notification-row" type="button" key={item.label} onClick={() => {
                      setShowLeadNotifications(false);
                      navigate(item.to);
                    }}>
                      <span>{item.label}</span>
                      <strong>{leadSummary ? Number(item.value || 0) : '—'}</strong>
                    </button>
                  ))}
                  <button className="crm-notification-footer" type="button" onClick={() => {
                    setShowLeadNotifications(false);
                    navigate('/leads');
                  }}>Open lead management</button>
                </div>
              )}
            </div>
          )}
          {noticesAvailable && (
            <button className="icon-button" type="button" aria-label="Notices" onClick={() => navigate('/operations/notices')}>
              <Bell size={16} />
            </button>
          )}
          <div className="user-chip">
            <div className="avatar">{user?.name?.slice(0, 1) || 'U'}</div>
            <div><strong>{user?.name}</strong><small>{user?.role}</small></div>
          </div>
        </div>
      </header>

      <div className="topmega-panel">
        <div className="mega-header">
          <span className="eyebrow">YOUR FEATURES</span>
          {quickMenu[0] && <Link className="inline-cta" to={quickMenu[0].to}>Open workspace <ChevronRight size={14} /></Link>}
        </div>
        <div className="mega-grid">
          {quickMenu.map((item) => (
            <Link className="mega-item" key={item.key} to={item.to}>
              <span>{item.label}</span>
              <strong>Open</strong>
            </Link>
          ))}
          {featuresReady && !quickMenu.length && <span className="muted-text">No modules are enabled for this role yet.</span>}
        </div>
      </div>

      <section className="page-content"><Outlet /></section>
    </main>
  </div>;
}
