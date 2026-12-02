import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Award,
  BellRing,
  BookOpen,
  Briefcase,
  Building2,
  CheckSquare,
  CreditCard,
  FileText,
  Layers,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, type AppState, type SessionUser } from './api';
import { AdminView } from './components/AdminView';
import { ArchivesView } from './components/ArchivesView';
import { DashboardView, type NavSection } from './components/DashboardView';
import { LoginView } from './components/LoginView';
import { ParentView } from './components/ParentView';
import { ScolariteView } from './components/ScolariteView';
import { SecretariatView } from './components/SecretariatView';
import { SurveillanceView } from './components/SurveillanceView';
import { TeachersView } from './components/TeachersView';
import {
  ALL_TRAINING_UNITS,
  filterDatabaseByScope,
  getDefaultSites,
} from './shared/schoolEngine';
import type { SiteId, TrainingUnit, UserRole } from './types';
import { ROLE_LABELS, TRAINING_UNITS } from './utils/format';

const SCHOOL_EMBLEM_URL = '/assets/aistudio/t_l_chargement_868aae2b.png';
const SESSION_KEY = 'jegama_session_user';

type MenuKey =
  | 'dashboard'
  | 'eleves'
  | 'reinscriptions'
  | 'caisse'
  | 'recouvrement'
  | 'classes'
  | 'notes'
  | 'bulletins'
  | 'enseignants'
  | 'surveillance'
  | 'archives'
  | 'parent'
  | 'admin';

const ROLE_MISSIONS: Record<UserRole, { mission: string; readOnly: boolean }> = {
  direction: {
    mission:
      'Supervision générale en lecture seule sur les 2 sites et les 4 unités de formation (Préscolaire, Primaire, Collège, Lycée).',
    readOnly: true,
  },
  directeur_unite: {
    mission:
      'Direction opérationnelle d’un pôle d’unités de formation sur son site, supervisant les gestionnaires d’unité sous l’autorité du Directeur Général.',
    readOnly: false,
  },
  gestionnaire: {
    mission:
      'Gestion quotidienne complète (inscriptions, caisse, notes, bulletins, présences) de son unité de formation sous le contrôle de son Directeur.',
    readOnly: false,
  },
  admin: {
    mission: 'Administration système, comptes utilisateurs, sites, paramètres et sauvegardes.',
    readOnly: false,
  },
  scolarite: {
    mission: 'Inscriptions, réinscriptions, cartes scolaires, dossiers élèves et validation des notes.',
    readOnly: false,
  },
  caisse: {
    mission: 'Encaissement des frais en FCFA, émission des reçus et suivi des impayés.',
    readOnly: false,
  },
  secretariat: {
    mission: 'Constitution des classes, saisie des notes, moyennes et livraison des bulletins.',
    readOnly: false,
  },
  enseignant: {
    mission: 'Enregistrement des notes (/20) et appréciations ; soumission à la Scolarité pour validation.',
    readOnly: false,
  },
  surveillant: {
    mission: 'Pointage des entrées et sorties à la guérite, motifs et mode hors-ligne.',
    readOnly: false,
  },
  parent: {
    mission: 'Consultation en lecture seule des présences, notes et bulletins validés.',
    readOnly: true,
  },
};

export default function App() {
  const [session, setSession] = useState<SessionUser | null>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
      return raw ? (JSON.parse(raw) as SessionUser) : null;
    } catch {
      return null;
    }
  });
  const [initialParentStudentId, setInitialParentStudentId] = useState<string | undefined>();
  const [appState, setAppState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeMenu, setActiveMenu] = useState<MenuKey>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedSiteFilter, setSelectedSiteFilter] = useState<SiteId | 'all'>('all');
  const [selectedUnitFilter, setSelectedUnitFilter] = useState<TrainingUnit | 'all'>('all');
  const [requestedScolariteTab, setRequestedScolariteTab] = useState<{
    tab: 'dossiers' | 'reinscriptions' | 'caisse' | 'recouvrement' | 'parents' | 'tarifs';
    nonce: number;
  } | null>(null);

  const fetchState = useCallback(async (user: SessionUser) => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiRequest<AppState>('/api/state', {}, user);
      setAppState(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur de chargement.';
      if (msg.includes('Non authentifié') || msg.includes('Authentification requise')) {
        sessionStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(SESSION_KEY);
        setSession(null);
        setAppState(null);
        return;
      }
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session) {
      fetchState(session);
      if (session.role === 'parent') {
        setActiveMenu('parent');
      } else {
        setActiveMenu('dashboard');
      }
      if (session.siteId && session.siteId !== 'all') {
        setSelectedSiteFilter(session.siteId);
      } else {
        setSelectedSiteFilter('all');
      }
      if (session.allowedUnits && session.allowedUnits.length === 1) {
        setSelectedUnitFilter(session.allowedUnits[0]);
      } else {
        setSelectedUnitFilter('all');
      }
    } else {
      setAppState(null);
      setSelectedSiteFilter('all');
      setSelectedUnitFilter('all');
    }
  }, [session, fetchState]);

  const userAllowedUnits: TrainingUnit[] = useMemo(() => {
    if (!session) return ALL_TRAINING_UNITS;
    if (session.allowedUnits && session.allowedUnits.length > 0) return session.allowedUnits;
    return ALL_TRAINING_UNITS;
  }, [session]);

  const isGlobalSiteUser =
    session?.siteId === 'all' ||
    (!session?.siteId && (session?.role === 'admin' || session?.role === 'direction'));
  const effectiveSiteFilter: SiteId | 'all' = isGlobalSiteUser
    ? selectedSiteFilter
    : session?.siteId === 'site-2'
      ? 'site-2'
      : 'site-1';

  const effectiveUnitFilters: TrainingUnit[] = useMemo(() => {
    if (selectedUnitFilter === 'all') return userAllowedUnits;
    return userAllowedUnits.includes(selectedUnitFilter) ? [selectedUnitFilter] : userAllowedUnits;
  }, [selectedUnitFilter, userAllowedUnits]);

  const sitesList = useMemo(() => {
    const raw = appState?.sites || getDefaultSites();
    if (isGlobalSiteUser) return raw;
    return raw.filter((s) => s.id === effectiveSiteFilter);
  }, [appState, isGlobalSiteUser, effectiveSiteFilter]);

  const scopedAppState = useMemo(() => {
    if (!appState) return null;
    if (session?.role === 'parent') return appState;
    return filterDatabaseByScope(appState, effectiveSiteFilter, effectiveUnitFilters) as AppState;
  }, [appState, session?.role, effectiveSiteFilter, effectiveUnitFilters]);

  const activeSiteForCreation: SiteId =
    effectiveSiteFilter === 'all' ? 'site-1' : effectiveSiteFilter;

  const handleLogin = (user: SessionUser, initialStudentId?: string, remember = true) => {
    const serialized = JSON.stringify(user);
    if (remember) {
      localStorage.setItem(SESSION_KEY, serialized);
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      sessionStorage.setItem(SESSION_KEY, serialized);
      localStorage.removeItem(SESSION_KEY);
    }
    setInitialParentStudentId(initialStudentId);
    setSession(user);
  };

  const handleLogout = () => {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setAppState(null);
    setInitialParentStudentId(undefined);
  };

  if (!session) {
    return <LoginView onLogin={handleLogin} />;
  }

  const canViewMenu = (key: MenuKey): boolean => {
    const r = session.role;
    if (r === 'direction' || r === 'admin') return true;
    if (r === 'parent') return key === 'parent';
    if (r === 'gestionnaire' || r === 'directeur_unite') {
      return key !== 'admin' && key !== 'parent';
    }
    if (key === 'dashboard') return true;
    if (r === 'enseignant') return key === 'notes';
    if (key === 'eleves' || key === 'reinscriptions') {
      return r === 'scolarite' || r === 'caisse' || r === 'secretariat';
    }
    if (key === 'caisse' || key === 'recouvrement') return r === 'scolarite' || r === 'caisse';
    if (key === 'classes' || key === 'bulletins') return r === 'secretariat';
    if (key === 'notes') return r === 'secretariat' || r === 'scolarite';
    if (key === 'enseignants') return r === 'secretariat' || r === 'caisse';
    if (key === 'surveillance') return r === 'surveillant' || r === 'secretariat';
    if (key === 'archives') return r === 'scolarite' || r === 'caisse' || r === 'secretariat';
    return false;
  };

  const displayState = scopedAppState || appState;

  const menuItems: Array<{
    id: MenuKey;
    label: string;
    shortLabel: string;
    icon: (active: boolean) => React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'dashboard',
      label: 'Tableau de bord',
      shortLabel: 'Tableau de bord',
      icon: (active) => (
        <LayoutGrid className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'eleves',
      label: 'Élèves & Inscriptions',
      shortLabel: 'Élèves',
      icon: (active) => (
        <Users className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'reinscriptions',
      label: 'Réinscriptions',
      shortLabel: 'Réinscriptions',
      icon: (active) => (
        <RefreshCw className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
      badge:
        (session.role === 'scolarite' ||
          session.role === 'gestionnaire' ||
          session.role === 'directeur_unite' ||
          session.role === 'admin' ||
          session.role === 'direction') &&
        displayState
          ? displayState.summary.studentsToReinscrireCount
          : undefined,
    },
    {
      id: 'classes',
      label: 'Classes & Matières',
      shortLabel: 'Classes',
      icon: (active) => (
        <BookOpen className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'surveillance',
      label: 'Pointage & Guérite',
      shortLabel: 'Guérite',
      icon: (active) => (
        <CheckSquare className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'notes',
      label:
        session.role === 'scolarite'
          ? 'Validation des notes'
          : session.role === 'enseignant'
            ? 'Saisie des notes'
            : 'Notes & Moyennes',
      shortLabel:
        session.role === 'scolarite'
          ? 'Validation notes'
          : session.role === 'enseignant'
            ? 'Saisie notes'
            : 'Notes',
      icon: (active) => (
        <FileText className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
      badge:
        (session.role === 'scolarite' ||
          session.role === 'gestionnaire' ||
          session.role === 'directeur_unite' ||
          session.role === 'admin' ||
          session.role === 'direction') &&
        displayState
          ? displayState.summary.pendingGradesCount ??
            displayState.grades.filter((g) => g.validationStatus === 'en_attente').length
          : undefined,
    },
    {
      id: 'bulletins',
      label: 'Bulletins & Livraison',
      shortLabel: 'Bulletins',
      icon: (active) => (
        <Award className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'caisse',
      label: 'Caisse & Reçus',
      shortLabel: 'Caisse',
      icon: (active) => (
        <CreditCard className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
      badge:
        (session.role === 'caisse' ||
          session.role === 'gestionnaire' ||
          session.role === 'directeur_unite' ||
          session.role === 'direction' ||
          session.role === 'admin') &&
        displayState
          ? displayState.summary.pendingNotificationsCount
          : undefined,
    },
    {
      id: 'recouvrement',
      label: 'Recouvrement',
      shortLabel: 'Recouvrement',
      icon: (active) => (
        <BellRing className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
      badge:
        (session.role === 'caisse' ||
          session.role === 'scolarite' ||
          session.role === 'gestionnaire' ||
          session.role === 'directeur_unite' ||
          session.role === 'direction' ||
          session.role === 'admin') &&
        displayState
          ? displayState.summary.overdueStudentsCount
          : undefined,
    },
    {
      id: 'enseignants',
      label: 'Corps enseignants',
      shortLabel: 'Enseignants',
      icon: (active) => (
        <Briefcase className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'parent',
      label: 'Vue parentale',
      shortLabel: 'Parents',
      icon: (active) => (
        <Users className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
    {
      id: 'archives',
      label: 'Archives',
      shortLabel: 'Archives',
      icon: (active) => (
        <Archive className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
      badge: displayState && displayState.archivedYears.length > 0 ? displayState.archivedYears.length : undefined,
    },
    {
      id: 'admin',
      label: 'Administration & Audit',
      shortLabel: 'Administration',
      icon: (active) => (
        <Settings className={`w-4 h-4 shrink-0 ${active ? 'text-[#0B1933]' : 'text-[#E5A923]'}`} />
      ),
    },
  ];

  const visibleMenuItems = menuItems.filter((item) => canViewMenu(item.id));

  const handleDashboardNavigate = (sec: NavSection) => {
    if (sec === 'scolarite') setActiveMenu(session.role === 'caisse' ? 'caisse' : 'eleves');
    else if (sec === 'reinscriptions') setActiveMenu('reinscriptions');
    else if (sec === 'recouvrement') setActiveMenu('recouvrement');
    else if (sec === 'notes') setActiveMenu('notes');
    else if (sec === 'secretariat') setActiveMenu('bulletins');
    else if (sec === 'enseignants') setActiveMenu('enseignants');
    else if (sec === 'surveillance') setActiveMenu('surveillance');
    else if (sec === 'archives') setActiveMenu('archives');
    else if (sec === 'parent') setActiveMenu('parent');
    else if (sec === 'admin') setActiveMenu('admin');
    else setActiveMenu('dashboard');
  };

  const roleMeta = ROLE_MISSIONS[session.role];
  const assignedSiteObj = sitesList.find((s) => s.id === effectiveSiteFilter);
  const scopeSummaryLabel = isGlobalSiteUser
    ? effectiveSiteFilter === 'all'
      ? 'Tous les sites (Site 1 & Site 2)'
      : assignedSiteObj?.name || effectiveSiteFilter
    : assignedSiteObj?.name || (session.siteId === 'site-2' ? 'Site 2 · Campus Annexe' : 'Site 1 · Campus Principal');

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full justify-between bg-[#0B1933] text-white">
      <div>
        <div className="px-5 pt-5 pb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white p-1 flex items-center justify-center shrink-0">
              <img
                src={SCHOOL_EMBLEM_URL}
                alt="Logo JEGAMA SCHOOL"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="font-display text-base font-extrabold tracking-tight text-white truncate">
                JEGAMA SCHOOL
              </div>
              <div className="text-xs font-medium text-[#E5A923] truncate">
                {isGlobalSiteUser
                  ? 'Multi-Sites · 4 Unités'
                  : assignedSiteObj?.shortName || 'Campus indépendant'}
              </div>
            </div>
          </div>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Fermer le menu"
              className="p-1.5 text-slate-300 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <nav className="px-3.5 py-2 space-y-1">
          {visibleMenuItems.map((item) => {
            const active = activeMenu === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveMenu(item.id);
                  if (isMobile) setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#E5A923] text-[#0B1933] font-semibold'
                    : 'text-slate-200 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 truncate">
                  {item.icon(active)}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded ${
                      active ? 'bg-[#0B1933] text-[#E5A923]' : 'bg-[#E5A923]/20 text-[#E5A923]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="px-0.5">
          <div className="text-sm font-semibold text-white truncate">{session.fullName}</div>
          <div className="text-xs text-slate-400 truncate font-mono">
            {session.role === 'parent'
              ? session.username
              : `${session.username}@jegama-school.cg`}
          </div>
        </div>

        <div className="rounded-xl bg-[#102347] border border-white/10 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-wide text-slate-400">
              Profil & Périmètre
            </span>
            {roleMeta.readOnly && (
              <span className="text-[11px] font-semibold text-[#E5A923] border border-[#E5A923]/40 px-2 py-0.5 rounded">
                Lecture seule
              </span>
            )}
          </div>
          <div className="text-xs font-bold text-white">{ROLE_LABELS[session.role]}</div>
          {session.poleTitle && (
            <div className="text-[11px] font-semibold text-[#E5A923]">{session.poleTitle}</div>
          )}
          <div className="text-[11px] text-slate-300">{scopeSummaryLabel}</div>
          <p className="text-[11px] text-slate-400 leading-relaxed">{roleMeta.mission}</p>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-white border border-white/15 rounded-lg hover:bg-white/5 transition-colors"
        >
          <LogOut className="w-4 h-4 text-[#E5A923]" />
          Déconnexion
        </button>

        <div className="text-[11px] text-slate-400 text-center">
          {isGlobalSiteUser
            ? 'Pointe-Noire · Site 1 & Site 2'
            : assignedSiteObj?.shortName || 'Pointe-Noire'}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Horizontal Deep-Navy & Gold Institutional Top Bar */}
      <header className="no-print bg-[#0B1933] text-white border-b border-white/10 sticky top-0 z-40 shrink-0">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6">
          <div className="h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4 md:border-b md:border-white/10">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Ouvrir le menu"
                className="md:hidden p-2 -ml-1.5 text-slate-200 hover:text-white rounded-lg hover:bg-white/10 shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveMenu(session.role === 'parent' ? 'parent' : 'dashboard')}
                className="flex items-center gap-2.5 sm:gap-3 text-left min-w-0"
              >
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white p-1 flex items-center justify-center shrink-0">
                  <img
                    src={SCHOOL_EMBLEM_URL}
                    alt="Logo JEGAMA SCHOOL"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm sm:text-base font-extrabold tracking-tight text-white truncate">
                    JEGAMA SCHOOL
                  </div>
                  <div className="text-[11px] font-medium text-[#E5A923] truncate hidden sm:block">
                    {scopeSummaryLabel} · {session.poleTitle || ROLE_LABELS[session.role]}
                  </div>
                  <div className="text-[11px] font-medium text-[#E5A923] truncate sm:hidden">
                    {ROLE_LABELS[session.role]}
                  </div>
                </div>
              </button>
            </div>

            <div className="flex items-center gap-2 sm:gap-4 shrink-0">
              <div className="hidden md:flex items-center gap-3 px-3 py-1.5 rounded-lg bg-[#102347] border border-white/10">
                <div className="text-right">
                  <div className="text-xs font-semibold text-white whitespace-nowrap">
                    {session.fullName}
                  </div>
                  <div className="text-[11px] text-slate-300 whitespace-nowrap">
                    {ROLE_LABELS[session.role]}
                    {session.siteId && session.siteId !== 'all' && (
                      <span className="ml-1.5 text-slate-200 font-mono">
                        · {session.siteId === 'site-1' ? 'Site 1' : 'Site 2'}
                      </span>
                    )}
                    {roleMeta.readOnly && (
                      <span className="ml-1.5 text-[#E5A923] font-semibold">· Lecture seule</span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleLogout}
                aria-label="Déconnexion"
                className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white border border-white/20 rounded-lg hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5 text-[#E5A923]" />
                <span className="hidden xs:inline sm:inline">Déconnexion</span>
              </button>
            </div>
          </div>

          <nav
            aria-label="Rubriques principales"
            className="hidden md:flex flex-wrap items-center gap-1 py-2"
          >
            {visibleMenuItems.map((item) => {
              const active = activeMenu === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => setActiveMenu(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#E5A923] text-[#0B1933] font-semibold'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {item.icon(active)}
                  <span>{item.shortLabel}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded tabular-nums ${
                        active ? 'bg-[#0B1933] text-[#E5A923]' : 'bg-[#E5A923]/20 text-[#E5A923]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-10 overflow-y-auto shadow-2xl">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Multi-Site & 4 Training Units Scope Selector Bar */}
      {session.role !== 'parent' && appState && activeMenu !== 'admin' && (
        <div className="no-print bg-white border-b border-slate-200 px-3 sm:px-6 py-2.5">
          <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            {/* Site Selector */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 mr-1 whitespace-nowrap">
                <Building2 className="w-3.5 h-3.5 text-blue-900" />
                Site :
              </span>
              {isGlobalSiteUser ? (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedSiteFilter('all')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                      effectiveSiteFilter === 'all'
                        ? 'bg-[#0B1933] text-white border-[#0B1933]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Tous les sites ({sitesList.length})
                  </button>
                  {sitesList.map((site) => (
                    <button
                      key={site.id}
                      type="button"
                      onClick={() => setSelectedSiteFilter(site.id)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                        effectiveSiteFilter === site.id
                          ? 'bg-blue-900 text-white border-blue-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {site.code} · {site.name.replace(/^Site \d+\s·\s/, '')}
                    </button>
                  ))}
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md bg-blue-50 text-blue-950 border border-blue-200 whitespace-nowrap">
                  <Lock className="w-3 h-3 text-blue-800" />
                  {assignedSiteObj?.name || session.siteId} (Gestion indépendante)
                </span>
              )}
            </div>

            {/* 4 Training Units Filter */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 mr-1 whitespace-nowrap">
                <Layers className="w-3.5 h-3.5 text-blue-900" />
                Unités :
              </span>
              {userAllowedUnits.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedUnitFilter('all')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                    selectedUnitFilter === 'all'
                      ? 'bg-[#E5A923] text-[#0B1933] border-[#E5A923]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Toutes ({userAllowedUnits.length})
                </button>
              )}
              {TRAINING_UNITS.map((unit) => {
                const permitted = userAllowedUnits.includes(unit.id);
                const active =
                  selectedUnitFilter === unit.id ||
                  (userAllowedUnits.length === 1 && userAllowedUnits[0] === unit.id);
                return (
                  <button
                    key={unit.id}
                    type="button"
                    disabled={!permitted}
                    title={
                      permitted
                        ? `${unit.label} (${unit.poleLabel})`
                        : `Unité non rattachée à votre compte`
                    }
                    onClick={() => permitted && setSelectedUnitFilter(unit.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                      !permitted
                        ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-70'
                        : active
                          ? 'bg-blue-900 text-white border-blue-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {!permitted && <Lock className="w-3 h-3" />}
                    <span>{unit.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Direction générale Read-Only Banner */}
      {session.role === 'direction' && (
        <div className="no-print bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-2">
          <div className="max-w-[1440px] mx-auto flex items-start sm:items-center gap-2 text-xs font-semibold text-amber-900">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              Supervision générale (Directeur Général) : consultation consolidée ou par site / unité des 2 sites sans droit de modification.
            </span>
          </div>
        </div>
      )}

      <main className="flex-1 px-3 py-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0">
        {loadError && (
          <div className="mb-6 p-4 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-800">
            {loadError}
          </div>
        )}

        {!appState && loading ? (
          <div className="space-y-4">
            <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
            <div className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="h-36 bg-white border border-slate-200 rounded-xl animate-pulse" />
              <div className="h-36 bg-white border border-slate-200 rounded-xl animate-pulse" />
              <div className="h-36 bg-white border border-slate-200 rounded-xl animate-pulse" />
              <div className="h-36 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          </div>
        ) : scopedAppState && appState ? (
          <>
            {activeMenu === 'dashboard' && (
              <DashboardView
                state={scopedAppState}
                fullState={isGlobalSiteUser ? appState : scopedAppState}
                session={session}
                role={session.role}
                activeSiteFilter={effectiveSiteFilter}
                activeUnitFilter={selectedUnitFilter}
                onSelectSiteFilter={(s) => isGlobalSiteUser && setSelectedSiteFilter(s)}
                onSelectUnitFilter={(u) =>
                  (u === 'all' || userAllowedUnits.includes(u)) && setSelectedUnitFilter(u)
                }
                onNavigate={handleDashboardNavigate}
              />
            )}
            {(activeMenu === 'eleves' ||
              activeMenu === 'reinscriptions' ||
              activeMenu === 'caisse' ||
              activeMenu === 'recouvrement') && (
              <ScolariteView
                state={scopedAppState}
                session={session}
                activeSiteId={activeSiteForCreation}
                initialTab={
                  activeMenu === 'reinscriptions'
                    ? 'reinscriptions'
                    : activeMenu === 'recouvrement'
                      ? 'recouvrement'
                      : activeMenu === 'caisse'
                        ? 'caisse'
                        : 'dossiers'
                }
                requestedTab={requestedScolariteTab}
                onOpenNotesValidation={() => setActiveMenu('notes')}
                onRefresh={() => fetchState(session)}
              />
            )}
            {(activeMenu === 'classes' || activeMenu === 'notes' || activeMenu === 'bulletins') && (
              <SecretariatView
                state={scopedAppState}
                session={session}
                activeSiteId={activeSiteForCreation}
                initialTab={
                  activeMenu === 'classes'
                    ? 'classes'
                    : activeMenu === 'bulletins'
                      ? 'bulletins'
                      : 'notes'
                }
                onRefresh={() => fetchState(session)}
              />
            )}
            {activeMenu === 'enseignants' && (
              <TeachersView
                state={scopedAppState}
                session={session}
                activeSiteId={activeSiteForCreation}
                onRefresh={() => fetchState(session)}
              />
            )}
            {activeMenu === 'surveillance' && (
              <SurveillanceView
                state={scopedAppState}
                session={session}
                onRefresh={() => fetchState(session)}
              />
            )}
            {activeMenu === 'parent' && (
              <ParentView
                state={appState}
                session={session}
                initialStudentId={initialParentStudentId}
              />
            )}
            {activeMenu === 'archives' && (
              <ArchivesView
                state={scopedAppState}
                session={session}
                onRefresh={() => fetchState(session)}
              />
            )}
            {activeMenu === 'admin' &&
              (session.role === 'admin' || session.role === 'direction') && (
              <AdminView
                state={appState}
                session={session}
                onRefresh={() => fetchState(session)}
                onOpenFeeGrid={() => {
                  setRequestedScolariteTab({ tab: 'tarifs', nonce: Date.now() });
                  setActiveMenu('eleves');
                }}
              />
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}

