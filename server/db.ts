import fs from 'fs';
import path from 'path';
import type { SchoolDatabase } from '../src/types.ts';
import {
  ALL_TRAINING_UNITS,
  createSeedDatabase,
  ensureArchiveSeedData,
  ensureClassFeeGridData,
  ensureGradeWorkflowData,
  ensureMultiSiteData,
  ensureRecouvrementData,
  ensureReinscriptionData,
  ensureTeacherSeedData,
} from '../src/shared/schoolEngine.ts';

export {
  addAuditLog,
  ALL_TRAINING_UNITS,
  buildAcademicYearArchive,
  buildMailtoLaunchUrl,
  buildReminderMessageText,
  buildTeacherPayslip,
  buildWhatsappLaunchUrl,
  computeAdjustedFeeItem,
  computeDashboardSummary,
  computeMentionFromScore,
  computeStudentBalance,
  computeStudentRecoveryProfile,
  createPeriodsForYear,
  createSeedDatabase,
  cycleToTrainingUnit,
  distributeFeeInstallments,
  ensureArchiveSeedData,
  ensureClassFeeGridData,
  ensureGradeWorkflowData,
  ensureMultiSiteData,
  ensureRecouvrementData,
  ensureReinscriptionData,
  ensureTeacherSeedData,
  evaluateStudentAutoFollowUp,
  filterDatabaseByScope,
  findUserByLoginIdentifier,
  getDefaultCollectionAutomation,
  getDefaultScopeForRole,
  getDefaultSites,
  getFeeForReinscription,
  getTeacherCumulativeHours,
  isWithinActorScope,
  normalizeSchoolCycle,
  recalculateClassBulletins,
  resolveFeeGridItem,
  roundFcfaAmount,
  runAutomaticOverdueNotifications,
  sanitizeDbForClient,
  sanitizeSubmittedDocuments,
  suggestNextClassAndCycle,
} from '../src/shared/schoolEngine.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'school-db.json');

export function loadDatabase(): SchoolDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const seed = createSeedDatabase();
    saveDatabase(seed);
    return seed;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as SchoolDatabase;
    if (!Array.isArray(parsed.archivedYears)) {
      parsed.archivedYears = [];
    }
    ensureTeacherSeedData(parsed);
    ensureArchiveSeedData(parsed);
    ensureGradeWorkflowData(parsed);
    ensureRecouvrementData(parsed);
    ensureReinscriptionData(parsed);
    ensureClassFeeGridData(parsed);
    ensureMultiSiteData(parsed);
    return parsed;
  } catch {
    const seed = createSeedDatabase();
    saveDatabase(seed);
    return seed;
  }
}

export function saveDatabase(db: SchoolDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}
