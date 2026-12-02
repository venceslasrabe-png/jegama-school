import React, { useRef } from 'react';
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  GraduationCap,
  Layers,
  Lock,
  RefreshCw,
  Settings,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import type { AppState, SessionUser } from '../api';
import {
  ALL_TRAINING_UNITS,
  computeDashboardSummary,
  filterDatabaseByScope,
} from '../shared/schoolEngine';
import type { SiteId, TrainingUnit, UserRole } from '../types';
import { formatDateTimeFr, formatFcfa, ROLE_LABELS, TRAINING_UNITS } from '../utils/format';

export type NavSection =
  | 'dashboard'
  | 'scolarite'
  | 'reinscriptions'
  | 'recouvrement'
  | 'notes'
  | 'secretariat'
  | 'enseignants'
  | 'surveillance'
  | 'archives'
  | 'parent'
  | 'admin';

export const DashboardView: React.FC<{
  state: AppState;
  fullState?: AppState;
  session: SessionUser;
  role: UserRole;
  activeSiteFilter?: SiteId | 'all';
  activeUnitFilter?: TrainingUnit | 'all';
  onSelectSiteFilter?: (site: SiteId | 'all') => void;
  onSelectUnitFilter?: (unit: TrainingUnit | 'all') => void;
  onNavigate: (section: NavSection) => void;
}> = ({
  state,
  fullState,
  session,
  role,
  activeSiteFilter = 'all',
  activeUnitFilter = 'all',
  onSelectSiteFilter,
  onSelectUnitFilter,
  onNavigate,
}) => {
  const { summary } = state;
  const rubriquesRailRef = useRef<HTMLDivElement | null>(null);
  const consolidatedState = fullState || state;
  const isGlobalScope =
    session.siteId === 'all' ||
    (!session.siteId && (role === 'admin' || role === 'direction'));
  const assignedSiteId: SiteId = session.siteId === 'site-2' ? 'site-2' : 'site-1';
  const userAllowedUnits =
    session.allowedUnits && session.allowedUnits.length > 0
      ? session.allowedUnits
      : ALL_TRAINING_UNITS;

  const scrollRubriques = (dir: 'left' | 'right') => {
    const el = rubriquesRailRef.current;
    if (!el) return;
    el.scrollBy({ left: dir === 'left' ? -320 : 320, behavior: 'smooth' });
  };

  const canAccess = (section: NavSection): { allowed: boolean; modeLabel: string; required: string } => {
    if (role === 'direction') {
      return { allowed: true, modeLabel: 'Supervision (lecture seule)', required: '' };
    }
    if (role === 'admin') {
      return { allowed: true, modeLabel: 'Accès complet', required: '' };
    }
    const isUnitManager = role === 'gestionnaire' || role === 'directeur_unite';
    switch (section) {
      case 'scolarite':
        if (isUnitManager) {
          return { allowed: true, modeLabel: 'Gérer & encaisser (unité)', required: '' };
        }
        if (role === 'scolarite' || role === 'caisse') {
          return { allowed: true, modeLabel: 'Modifier & encaisser', required: '' };
        }
        if (role === 'secretariat') {
          return { allowed: true, modeLabel: 'Consulter', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Gestionnaire / Scolarité' };
      case 'reinscriptions':
        if (isUnitManager) {
          return { allowed: true, modeLabel: 'Réinscrire & promouvoir', required: '' };
        }
        if (role === 'scolarite') {
          return { allowed: true, modeLabel: 'Réinscrire & promouvoir', required: '' };
        }
        if (role === 'caisse') {
          return { allowed: true, modeLabel: 'Consulter & encaisser', required: '' };
        }
        if (role === 'secretariat') {
          return { allowed: true, modeLabel: 'Consulter', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Gestionnaire / Scolarité' };
      case 'recouvrement':
        if (isUnitManager || role === 'caisse' || role === 'scolarite') {
          return { allowed: true, modeLabel: 'Relancer & encaisser', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Gestionnaire / Caisse' };
      case 'notes':
        if (isUnitManager) {
          return { allowed: true, modeLabel: 'Saisir & valider', required: '' };
        }
        if (role === 'enseignant') {
          return { allowed: true, modeLabel: 'Enregistrer les notes', required: '' };
        }
        if (role === 'scolarite') {
          return { allowed: true, modeLabel: 'Valider les notes', required: '' };
        }
        if (role === 'secretariat') {
          return { allowed: true, modeLabel: 'Saisir & consulter', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Enseignant / Gestionnaire' };
      case 'secretariat':
        if (isUnitManager || role === 'secretariat') {
          return { allowed: true, modeLabel: 'Classes & bulletins', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Directeur unité / Secrétariat' };
      case 'enseignants':
        if (isUnitManager || role === 'secretariat' || role === 'caisse') {
          return { allowed: true, modeLabel: 'Gérer & paie', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Gestionnaire / Secrétariat' };
      case 'surveillance':
        if (isUnitManager) {
          return { allowed: true, modeLabel: 'Pointer & superviser', required: '' };
        }
        if (role === 'surveillant') {
          return { allowed: true, modeLabel: 'Pointer & modifier', required: '' };
        }
        if (role === 'secretariat') {
          return { allowed: true, modeLabel: 'Consulter', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Surveillant / Gestionnaire' };
      case 'archives':
        if (isUnitManager || role === 'secretariat' || role === 'caisse' || role === 'scolarite') {
          return { allowed: true, modeLabel: 'Consulter & archiver', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Administration / Staff' };
      case 'parent':
        if (role === 'parent') {
          return { allowed: true, modeLabel: 'Lecture seule', required: '' };
        }
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Parent / Direction' };
      case 'admin':
        return { allowed: false, modeLabel: 'Non autorisé', required: 'Administrateur' };
      default:
        return { allowed: true, modeLabel: 'Consulter', required: '' };
    }
  };

  const pendingGradesCount =
    summary.pendingGradesCount ??
    state.grades.filter((g) => g.validationStatus === 'en_attente').length;

  const isUnitStaff = role === 'gestionnaire' || role === 'directeur_unite';

  const modules: Array<{
    id: NavSection;
    title: string;
    subtitle: string;
    metricLabel: string;
    metricValue: string;
    icon: React.ReactNode;
    badgeCount?: number;
  }> = [
    {
      id: 'scolarite',
      title: 'Scolarité & Caisse',
      subtitle: 'Inscriptions, réinscriptions, cartes scolaires, encaissements FCFA et reçus.',
      metricLabel: 'Encaissement annuel',
      metricValue: `${summary.collectionRatePercent}% · ${formatFcfa(summary.totalCollectedFcfa)}`,
      icon: <CreditCard className="w-5 h-5 text-blue-900" />,
      badgeCount:
        role === 'caisse' || isUnitStaff || role === 'direction' || role === 'admin'
          ? summary.pendingNotificationsCount
          : undefined,
    },
    {
      id: 'reinscriptions',
      title: 'Réinscriptions & Passages',
      subtitle: 'Reconduction sans ressaisie, passage de classe en lot, solde antérieur et attestations.',
      metricLabel: 'Dossiers année',
      metricValue: `${summary.reinscritCount ?? 0} réinscrit(s) · ${summary.studentsToReinscrireCount ?? 0} en attente`,
      icon: <RefreshCw className="w-5 h-5 text-blue-900" />,
      badgeCount:
        role === 'scolarite' || isUnitStaff || role === 'direction' || role === 'admin'
          ? summary.studentsToReinscrireCount
          : undefined,
    },
    {
      id: 'recouvrement',
      title: 'Recouvrement & Relances',
      subtitle: 'Suivi des tranches échues, avis WhatsApp / E-mail, relance auto J+3 et moratoires.',
      metricLabel: 'Échu en retard',
      metricValue: `${summary.overdueStudentsCount ?? 0} dossier(s) · ${formatFcfa(summary.totalOverdueFcfa ?? 0)}`,
      icon: <ShieldAlert className="w-5 h-5 text-blue-900" />,
      badgeCount:
        role === 'caisse' || role === 'scolarite' || isUnitStaff || role === 'direction' || role === 'admin'
          ? summary.pendingFollowUpsCount ?? summary.overdueStudentsCount
          : undefined,
    },
    {
      id: 'notes',
      title: 'Notes & Validation',
      subtitle: 'Enregistrement des notes par les enseignants et validation officielle par la Scolarité.',
      metricLabel: 'Fiches en attente',
      metricValue: `${pendingGradesCount} à valider · ${state.grades.length} total`,
      icon: <ClipboardCheck className="w-5 h-5 text-blue-900" />,
      badgeCount:
        role === 'scolarite' || isUnitStaff || role === 'admin' || role === 'direction' || role === 'enseignant'
          ? pendingGradesCount
          : undefined,
    },
    {
      id: 'secretariat',
      title: 'Classes & Bulletins',
      subtitle: 'Classes, matières, coefficients, calcul des rangs et livraison des bulletins.',
      metricLabel: 'Bulletins à remettre',
      metricValue: `${summary.bulletinsToDeliverCount} dossier(s)`,
      icon: <BookOpen className="w-5 h-5 text-blue-900" />,
    },
    {
      id: 'enseignants',
      title: 'Corps enseignants',
      subtitle: 'Données enseignants, barèmes des taux horaires et bulletins de paye mensuels.',
      metricLabel: 'Masse salariale',
      metricValue: `${summary.activeTeachersCount} actif(s) · ${formatFcfa(summary.monthlyPayrollFcfa)}`,
      icon: <Briefcase className="w-5 h-5 text-blue-900" />,
    },
    {
      id: 'surveillance',
      title: 'Surveillance & Guérite',
      subtitle: 'Pointage des entrées et sorties par carte scolaire, motifs et mode hors-ligne.',
      metricLabel: 'Présents aujourd’hui',
      metricValue: `${summary.presentTodayCount} / ${summary.totalStudents} élèves`,
      icon: <UserCheck className="w-5 h-5 text-blue-900" />,
    },
    {
      id: 'archives',
      title: 'Archives antérieures',
      subtitle: 'Archivage des années antérieures par importation Excel, consultation et exports PDF.',
      metricLabel: 'Années archivées',
      metricValue: `${state.archivedYears.length} exercice(s)`,
      icon: <Archive className="w-5 h-5 text-blue-900" />,
    },
    {
      id: 'parent',
      title: 'Vue parentale',
      subtitle: 'Consultation en lecture seule des présences, notes et bulletins validés.',
      metricLabel: 'Familles rattachées',
      metricValue: `${state.parents.length} compte(s) tuteurs`,
      icon: <Users className="w-5 h-5 text-blue-900" />,
    },
    {
      id: 'admin',
      title: 'Administration & Audit',
      subtitle: 'Paramètres établissement, gestion des comptes, clôture annuelle et journal d’audit.',
      metricLabel: 'Opérations tracées',
      metricValue: `${state.auditLogs.length} entrée(s)`,
      icon: <Settings className="w-5 h-5 text-blue-900" />,
    },
  ];

  const visibleSites = isGlobalScope
    ? consolidatedState.sites || []
    : (consolidatedState.sites || []).filter((s) => s.id === assignedSiteId);

  const siteMetrics = visibleSites.map((site) => {
    const filtered = filterDatabaseByScope(
      consolidatedState,
      site.id,
      ALL_TRAINING_UNITS
    );
    const siteSummary = computeDashboardSummary(filtered as never);
    return { site, summary: siteSummary, classesCount: filtered.classes.length };
  });

  const unitMetrics = TRAINING_UNITS.map((u) => {
    const unitScope = filterDatabaseByScope(
      consolidatedState,
      activeSiteFilter === 'all' ? session.siteId || 'all' : activeSiteFilter,
      [u.id]
    );
    const unitSummary = computeDashboardSummary(unitScope as never);
    return {
      ...u,
      allowed: userAllowedUnits.includes(u.id),
      classesCount: unitScope.classes.length,
      summary: unitSummary,
    };
  });

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Header summary */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Tableau de bord · {state.settings.schoolName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {state.settings.address}, {state.settings.city} · Année scolaire{' '}
            <span className="font-mono text-slate-700">{state.settings.currentAcademicYear}</span>
            {' · '}Profil actif :{' '}
            <span className="font-medium text-slate-700">
              {session.poleTitle || ROLE_LABELS[role]}
            </span>
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-px bg-slate-200 border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 bg-white">
          <div className="text-xs font-medium text-slate-500">Élèves inscrits</div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-mono font-bold text-slate-900 tabular-nums">
            {summary.totalStudents}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.activeCards} cartes actives
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white">
          <div className="text-xs font-medium text-slate-500">Scolarité encaissée</div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-mono font-bold text-emerald-700 tabular-nums">
            {summary.collectionRatePercent}%
          </div>
          <div className="mt-1 text-xs font-mono text-slate-500 tabular-nums truncate">
            {formatFcfa(summary.totalCollectedFcfa)}
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white">
          <div className="text-xs font-medium text-slate-500">Présents aujourd’hui</div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-mono font-bold text-blue-900 tabular-nums">
            {summary.presentTodayCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.exitedTodayCount} sorti(s) · {summary.notScannedTodayCount} non pointé(s)
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white">
          <div className="text-xs font-medium text-slate-500">Paiements en attente</div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-mono font-bold text-amber-700 tabular-nums">
            {summary.pendingNotificationsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.unpaidStudentsCount} dossier(s) avec solde
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white sm:col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500">Bulletins à remettre</div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-mono font-bold text-slate-900 tabular-nums">
            {summary.bulletinsToDeliverCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Sur {state.bulletins.length} édités
          </div>
        </div>
      </div>

      {/* Gouvernance Multi-Sites & 4 Unités de Formation */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Site(s) accessible(s) */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-900 shrink-0" />
              {isGlobalScope ? 'Gestion indépendante par Site' : 'Mon Site · Gestion indépendante'}
            </h2>
            {isGlobalScope && onSelectSiteFilter && activeSiteFilter !== 'all' && (
              <button
                type="button"
                onClick={() => onSelectSiteFilter('all')}
                className="text-xs font-semibold text-blue-900 hover:underline"
              >
                Vue consolidée
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-3">
            {siteMetrics.map(({ site, summary: siteSum, classesCount }) => {
              const isSelected = activeSiteFilter === site.id;
              return (
                <button
                  key={site.id}
                  type="button"
                  disabled={!isGlobalScope || !onSelectSiteFilter}
                  onClick={() =>
                    isGlobalScope &&
                    onSelectSiteFilter &&
                    onSelectSiteFilter(isSelected ? 'all' : site.id)
                  }
                  className={`text-left p-3.5 rounded-lg border transition-colors ${
                    isSelected || !isGlobalScope
                      ? 'border-[#0B1933] bg-[#EEF4FC]/70'
                      : 'border-slate-200 bg-slate-50/50 hover:border-blue-900'
                  } ${!isGlobalScope ? 'cursor-default' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-1.5 py-0.5 text-[11px] font-mono font-bold bg-[#0B1933] text-[#E5A923] rounded">
                        {site.code}
                      </span>
                      <span className="font-semibold text-xs sm:text-sm text-slate-900 truncate">
                        {site.name}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                      {classesCount} cl.
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">Effectif</div>
                      <div className="font-mono font-bold text-slate-900 tabular-nums">
                        {siteSum.totalStudents}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Recouvrement</div>
                      <div className="font-mono font-bold text-emerald-700 tabular-nums">
                        {siteSum.collectionRatePercent}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Encaissé</div>
                      <div className="font-mono font-semibold text-slate-800 tabular-nums truncate">
                        {formatFcfa(siteSum.totalCollectedFcfa)}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          {!isGlobalScope && visibleSites[0] && (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Accès cloisonné sur <span className="font-semibold text-slate-700">{visibleSites[0].shortName}</span> ({visibleSites[0].address}) · Aucun accès aux écrans ni données d’un autre site.
            </p>
          )}
        </div>

        {/* Architecture 4 Unités & Pôles de Direction */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-900 shrink-0" />
              4 Unités de Formation & Chaîne de Direction
            </h2>
            {onSelectUnitFilter && activeUnitFilter !== 'all' && userAllowedUnits.length > 1 && (
              <button
                type="button"
                onClick={() => onSelectUnitFilter('all')}
                className="text-xs font-semibold text-blue-900 hover:underline"
              >
                Toutes mes unités
              </button>
            )}
          </div>

          {/* 2 Direction Poles under Directeur Général */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <div className="font-semibold text-[#0B1933]">Pôle 1 · Directeur Préscolaire & Primaire</div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                2 gestionnaires dédiés (Préscolaire + Primaire) · Supervision Directeur Général
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
              <div className="font-semibold text-[#0B1933]">Pôle 2 · Directeur Collège & Lycée</div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                Gestion unifiée du Collège et du Lycée · Supervision Directeur Général
              </div>
            </div>
          </div>

          {/* 4 Units grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {unitMetrics.map((unit) => {
              const isSelected = activeUnitFilter === unit.id;
              return (
                <button
                  key={unit.id}
                  type="button"
                  disabled={!unit.allowed || !onSelectUnitFilter}
                  onClick={() =>
                    unit.allowed &&
                    onSelectUnitFilter &&
                    onSelectUnitFilter(isSelected ? 'all' : unit.id)
                  }
                  className={`text-left p-3 rounded-lg border transition-colors flex flex-col justify-between gap-2 ${
                    isSelected
                      ? 'border-[#0B1933] bg-[#EEF4FC]'
                      : unit.allowed
                        ? 'border-slate-200 bg-white hover:border-blue-900'
                        : 'border-slate-200 bg-slate-100/70 opacity-55 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-display text-xs font-bold text-slate-900 truncate">
                      {unit.label}
                    </span>
                    {!unit.allowed && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                  </div>
                  <div className="space-y-0.5">
                    <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                      {unit.summary.totalStudents}{' '}
                      <span className="text-[11px] font-sans font-normal text-slate-500">él.</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                      <span>{unit.classesCount} cl.</span>
                      <span className="font-mono font-semibold text-emerald-700">
                        {unit.summary.collectionRatePercent}%
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Clickable Section Cards (Single horizontal rail on PC) */}
      <div>
        <div className="flex items-center justify-between gap-3 mb-3 sm:mb-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Rubriques de gestion
          </h2>
          <div className="hidden md:flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => scrollRubriques('left')}
              aria-label="Faire défiler les rubriques vers la gauche"
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollRubriques('right')}
              aria-label="Faire défiler les rubriques vers la droite"
              className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          ref={rubriquesRailRef}
          className="grid grid-cols-1 sm:grid-cols-2 md:flex md:flex-row md:flex-nowrap md:gap-3.5 md:overflow-x-auto md:pb-2 md:snap-x gap-3.5"
        >
          {modules.map((mod) => {
            const access = canAccess(mod.id);
            return (
              <button
                key={mod.id}
                type="button"
                disabled={!access.allowed}
                onClick={() => access.allowed && onNavigate(mod.id)}
                className={`text-left p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 min-w-0 md:w-[258px] lg:w-[268px] md:shrink-0 md:snap-start ${
                  access.allowed
                    ? 'bg-white border-slate-200 hover:border-blue-900 cursor-pointer'
                    : 'bg-slate-100/80 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div
                      className={`p-2 rounded-lg border shrink-0 ${
                        access.allowed
                          ? 'bg-slate-50 border-slate-200'
                          : 'bg-slate-200/60 border-slate-200 grayscale'
                      }`}
                    >
                      {mod.icon}
                    </div>
                    {access.allowed ? (
                      <ArrowUpRight className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </div>

                  <div>
                    <h3
                      className={`font-display text-sm font-bold leading-snug ${
                        access.allowed ? 'text-slate-900' : 'text-slate-500'
                      }`}
                    >
                      {mod.title}
                    </h3>
                    {mod.badgeCount !== undefined && mod.badgeCount > 0 && (
                      <div className="font-mono text-[11px] font-semibold text-amber-700 tabular-nums mt-0.5">
                        {mod.badgeCount} en attente
                      </div>
                    )}
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed line-clamp-2">
                      {mod.subtitle}
                    </p>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-100 space-y-1 text-xs">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-slate-400 truncate">{mod.metricLabel}</span>
                    <span
                      className={`font-mono font-semibold tabular-nums truncate ${
                        access.allowed ? 'text-slate-900' : 'text-slate-500'
                      }`}
                    >
                      {mod.metricValue}
                    </span>
                  </div>
                  <div className="font-medium truncate">
                    {access.allowed ? (
                      <span className="text-blue-900">{access.modeLabel}</span>
                    ) : (
                      <span className="text-slate-500">Profil requis : {access.required}</span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cycle breakdown & recent audit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-blue-900 shrink-0" />
              Répartition par cycle et programme
            </h2>
            <span className="text-xs text-slate-500">{state.classes.length} classes ouvertes</span>
          </div>
          <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
            <table className="w-full text-sm min-w-[440px]">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="py-2 pr-3 font-medium">Classe</th>
                  <th className="py-2 px-3 font-medium">Cycle</th>
                  <th className="py-2 px-3 font-medium">Programme</th>
                  <th className="py-2 pl-3 font-medium text-right">Effectif / Cap.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.classes.map((cls) => {
                  const count = state.students.filter(
                    (s) => s.classId === cls.id && s.status !== 'archive'
                  ).length;
                  return (
                    <tr key={cls.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                        {cls.name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{cls.cycle}</td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{cls.program}</td>
                      <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {count} / {cls.capacity}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-blue-900 shrink-0" />
              Dernières opérations tracées
            </h2>
            <span className="text-xs text-slate-500">Journal d’audit</span>
          </div>
          {state.auditLogs.length === 0 ? (
            <p className="text-xs text-slate-500 py-6">Aucune opération tracée récemment.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {state.auditLogs.slice(0, 5).map((log) => (
                <div key={log.id} className="py-2.5 space-y-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-slate-900">{log.action}</span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatDateTimeFr(log.timestamp)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 line-clamp-2">{log.details}</p>
                  <div className="text-[11px] text-slate-400">Par {log.userName}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
