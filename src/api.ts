import { handleLocalApiRequest } from './localDb';
import type {
  AcademicYearArchive,
  AttendanceLog,
  AuditLog,
  Bulletin,
  CollectionReminder,
  CycleHourlyRate,
  DashboardSummary,
  EvaluationPeriod,
  FeeGridItem,
  Grade,
  ParentTutor,
  Payment,
  PaymentNotification,
  ReenrollmentRecord,
  SchoolClass,
  SchoolDatabase,
  SchoolSettings,
  SchoolSite,
  SiteId,
  Student,
  Subject,
  Teacher,
  TeacherHourLog,
  TeacherPayslip,
  TrainingUnit,
  UserAccount,
  UserRole,
} from './types';

export interface AppState {
  settings: SchoolSettings;
  sites: SchoolSite[];
  users: UserAccount[];
  periods: EvaluationPeriod[];
  feeGrid: FeeGridItem[];
  classes: SchoolClass[];
  subjects: Subject[];
  parents: ParentTutor[];
  students: Student[];
  teachers: Teacher[];
  hourlyRates: CycleHourlyRate[];
  teacherHourLogs: TeacherHourLog[];
  teacherPayslips: TeacherPayslip[];
  paymentNotifications: PaymentNotification[];
  payments: Payment[];
  collectionReminders: CollectionReminder[];
  reenrollments: ReenrollmentRecord[];
  attendanceLogs: AttendanceLog[];
  grades: Grade[];
  bulletins: Bulletin[];
  auditLogs: AuditLog[];
  archivedYears: AcademicYearArchive[];
  summary: DashboardSummary;
}

export interface SessionUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  siteId?: SiteId | 'all';
  allowedUnits?: TrainingUnit[];
  poleTitle?: string;
}

const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL || '').replace(/\/$/, '');
let staticLocalMode = false;

export function isUsingLocalBrowserDatabase(): boolean {
  return staticLocalMode;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {},
  session?: SessionUser | null
): Promise<T> {
  if (staticLocalMode && url.startsWith('/api/')) {
    return handleLocalApiRequest<T>(url, options, session);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (session) {
    headers['x-user-id'] = session.id;
    headers['x-user-role'] = session.role;
  }

  const doFetch = () => fetch(`${API_BASE}${url}`, { ...options, headers });

  let res: Response;
  try {
    res = await doFetch();
    if ((res.status === 502 || res.status === 503 || res.status === 504) && url.startsWith('/api/')) {
      await new Promise((r) => setTimeout(r, 600));
      res = await doFetch();
    }
  } catch {
    if (url.startsWith('/api/')) {
      try {
        await new Promise((r) => setTimeout(r, 600));
        res = await doFetch();
      } catch {
        // Offline or unreachable backend: serve from persistent local browser DB without poisoning mode
        return handleLocalApiRequest<T>(url, options, session);
      }
    } else {
      throw new Error('Connexion au serveur impossible.');
    }
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');
  const isTransientGateway = res.status === 502 || res.status === 503 || res.status === 504;

  // Static hosts (e.g. Netlify) return HTML (200 SPA index.html or 404) for /api/*
  if (!isJson && url.startsWith('/api/')) {
    if (!isTransientGateway) {
      staticLocalMode = true;
    }
    return handleLocalApiRequest<T>(url, options, session);
  }

  let data: unknown;
  try {
    data = isJson ? await res.json() : await res.text();
  } catch {
    if (url.startsWith('/api/')) {
      if (!isTransientGateway) {
        staticLocalMode = true;
      }
      return handleLocalApiRequest<T>(url, options, session);
    }
    throw new Error(`Réponse serveur invalide (${res.status}).`);
  }

  const hasBackendErrorField =
    typeof data === 'object' && data !== null && 'error' in data;

  if (
    !res.ok &&
    url.startsWith('/api/') &&
    (res.status === 404 || res.status === 405 || res.status === 501) &&
    !hasBackendErrorField
  ) {
    staticLocalMode = true;
    return handleLocalApiRequest<T>(url, options, session);
  }

  if (!res.ok) {
    const errMsg = hasBackendErrorField
      ? String((data as { error: unknown }).error)
      : `Erreur serveur (${res.status})`;
    throw new Error(errMsg);
  }

  return data as T;
}

export async function downloadBackupJson(session: SessionUser): Promise<SchoolDatabase> {
  return apiRequest<SchoolDatabase>('/api/admin/backup', { method: 'GET' }, session);
}
