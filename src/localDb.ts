import {
  ALL_TRAINING_UNITS,
  addAuditLog,
  buildAcademicYearArchive,
  buildMailtoLaunchUrl,
  buildReminderMessageText,
  buildTeacherPayslip,
  buildWhatsappLaunchUrl,
  computeAdjustedFeeItem,
  computeStudentBalance,
  computeStudentRecoveryProfile,
  createPeriodsForYear,
  createSeedDatabase,
  distributeFeeInstallments,
  ensureArchiveSeedData,
  ensureClassFeeGridData,
  ensureGradeWorkflowData,
  ensureMultiSiteData,
  ensureRecouvrementData,
  ensureReinscriptionData,
  ensureTeacherSeedData,
  evaluateStudentAutoFollowUp,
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
  runAutomaticOverdueNotifications,
  sanitizeDbForClient,
  sanitizeSubmittedDocuments,
  type ActorContext,
} from './shared/schoolEngine';
import type {
  AcademicYearArchive,
  ArchivedStudentRecord,
  ArchivedTeacherRecord,
  AttendanceLog,
  CollectionAutomationSettings,
  CollectionReminder,
  CycleHourlyRate,
  FeeGridItem,
  Grade,
  ParentTutor,
  Payment,
  PaymentNotification,
  PayslipPaymentMethod,
  PayslipStatus,
  ReenrollmentDecision,
  ReenrollmentRecord,
  ReminderChannel,
  ReminderStatus,
  SchoolClass,
  SchoolDatabase,
  SchoolSite,
  SiteId,
  Student,
  Subject,
  Teacher,
  TeacherHourLog,
  TrainingUnit,
  UserAccount,
  UserRole,
} from './types';

const IDB_NAME = 'jegama_scool_db';
const IDB_STORE = 'kv';
const IDB_KEY = 'school_db_v1';
const LS_FALLBACK_KEY = 'jegama_scool_local_db_v1';

let memoryCache: SchoolDatabase | null = null;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponible.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erreur ouverture IndexedDB.'));
  });
}

async function readFromIdb(): Promise<SchoolDatabase | null> {
  try {
    const db = await openIdb();
    return await new Promise<SchoolDatabase | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as SchoolDatabase) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeToIdb(data: SchoolDatabase): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(data, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB error and rely on localStorage mirror below
  }
}

function hydrateDb(raw: SchoolDatabase | null): SchoolDatabase {
  if (!raw || !Array.isArray(raw.users) || !Array.isArray(raw.students)) {
    return createSeedDatabase();
  }
  if (!Array.isArray(raw.archivedYears)) {
    raw.archivedYears = [];
  }
  ensureTeacherSeedData(raw);
  ensureArchiveSeedData(raw);
  ensureGradeWorkflowData(raw);
  ensureRecouvrementData(raw);
  ensureReinscriptionData(raw);
  ensureClassFeeGridData(raw);
  ensureMultiSiteData(raw);
  return raw;
}

export async function loadLocalDatabase(): Promise<SchoolDatabase> {
  if (memoryCache) {
    const beforeCount = memoryCache.users?.length || 0;
    ensureMultiSiteData(memoryCache);
    if ((memoryCache.users?.length || 0) > beforeCount) {
      await saveLocalDatabase(memoryCache);
    }
    return memoryCache;
  }

  const fromIdb = await readFromIdb();
  if (fromIdb) {
    const beforeCount = fromIdb.users?.length || 0;
    memoryCache = hydrateDb(fromIdb);
    if ((memoryCache.users?.length || 0) > beforeCount) {
      await saveLocalDatabase(memoryCache);
    }
    return memoryCache;
  }

  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SchoolDatabase;
      memoryCache = hydrateDb(parsed);
      await saveLocalDatabase(memoryCache);
      return memoryCache;
    }
  } catch {
    // Ignore parse/storage errors
  }

  memoryCache = createSeedDatabase();
  await saveLocalDatabase(memoryCache);
  return memoryCache;
}

export async function saveLocalDatabase(db: SchoolDatabase): Promise<void> {
  memoryCache = db;
  await writeToIdb(db);
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(db));
  } catch {
    // Ignore QuotaExceededError on localStorage since IndexedDB stores the full payload
  }
}

function getActorFromSession(
  db: SchoolDatabase,
  session?: { id: string; role: UserRole } | null
): ActorContext | null {
  if (!session?.id || !session?.role) return null;
  if (session.role === 'parent') {
    const parent = db.parents.find((p) => p.id === session.id);
    if (!parent) return null;
    return { id: parent.id, fullName: parent.fullName, role: 'parent', siteId: 'all', allowedUnits: [] };
  }
  const user = db.users.find((u) => u.id === session.id && u.active);
  if (!user) return null;
  const fallbackScope = getDefaultScopeForRole(user.role);
  return {
    id: user.id,
    fullName: user.fullName,
    role: user.role,
    siteId: user.siteId || fallbackScope.siteId,
    allowedUnits: user.allowedUnits && user.allowedUnits.length > 0 ? user.allowedUnits : fallbackScope.allowedUnits,
    poleTitle: user.poleTitle,
  };
}

function assertRole(
  db: SchoolDatabase,
  session: { id: string; role: UserRole } | null | undefined,
  allowed: UserRole[]
): ActorContext {
  const actor = getActorFromSession(db, session);
  if (!actor) {
    throw new Error('Authentification requise.');
  }
  if (actor.role === 'direction') {
    throw new Error('Action refusée : le profil Directeur Général est strictement en lecture seule.');
  }
  if (!allowed.includes(actor.role)) {
    throw new Error(`Droits insuffisants pour le profil ${actor.role}.`);
  }
  return actor;
}

function resolveTargetSiteId(actor: ActorContext, requestedSiteId?: SiteId): SiteId {
  if (actor.siteId && actor.siteId !== 'all') {
    if (requestedSiteId && requestedSiteId !== actor.siteId) {
      throw new Error('Accès refusé : action hors de votre site ou unité de formation autorisée.');
    }
    return actor.siteId;
  }
  return requestedSiteId === 'site-2' ? 'site-2' : 'site-1';
}

function assertActorScope(actor: ActorContext, targetSiteId?: SiteId | null, targetCycle?: Student['cycle'] | string | null) {
  if (!isWithinActorScope(actor, targetSiteId || 'site-1', targetCycle)) {
    throw new Error('Accès refusé : action hors de votre site ou unité de formation autorisée.');
  }
}

function parseBody<T>(options?: RequestInit): T {
  if (!options?.body) return {} as T;
  if (typeof options.body === 'string') {
    return JSON.parse(options.body) as T;
  }
  return options.body as unknown as T;
}

export async function handleLocalApiRequest<T>(
  url: string,
  options: RequestInit = {},
  session?: { id: string; role: UserRole } | null
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const path = url.split('?')[0];
  const db = await loadLocalDatabase();

  // --- AUTH ---
  if (method === 'GET' && path === '/api/auth/profiles') {
    return {
      staffProfiles: db.users
        .filter((u) => u.active)
        .map(({ password: _p, ...u }) => u),
      sites: db.sites || getDefaultSites(),
      schoolName: db.settings.schoolName,
      address: `${db.settings.address}, ${db.settings.city}`,
      academicYear: db.settings.currentAcademicYear,
    } as T;
  }

  if (method === 'POST' && path === '/api/auth/login') {
    const { username, password } = parseBody<{ username?: string; password?: string }>(options);
    const user = findUserByLoginIdentifier(db, username || '');
    if (!user) throw new Error('Identifiant introuvable.');
    if (!user.active) throw new Error('Compte utilisateur désactivé par l’administrateur.');
    if (user.password !== password) throw new Error('Mot de passe incorrect.');
    user.lastLogin = new Date().toISOString();
    const scope = getDefaultScopeForRole(user.role);
    await saveLocalDatabase(db);
    const { password: _p, ...safeUser } = user;
    return {
      user: {
        ...safeUser,
        siteId: user.siteId || scope.siteId,
        allowedUnits: user.allowedUnits && user.allowedUnits.length > 0 ? user.allowedUnits : scope.allowedUnits,
      },
    } as T;
  }

  if (method === 'POST' && path === '/api/auth/parent-login') {
    const { cardId } = parseBody<{ cardId?: string }>(options);
    const normalizedCard = (cardId || '').trim().toUpperCase();
    const student = db.students.find((s) => s.cardId.toUpperCase() === normalizedCard);
    if (!student) throw new Error('Numéro de carte scolaire introuvable.');
    if (student.cardStatus !== 'active') {
      throw new Error(
        `Cette carte scolaire (${student.cardId}) est marquée comme ${student.cardStatus}. Utilisez le nouvel ID actif ou contactez la Scolarité.`
      );
    }
    const parent = db.parents.find((p) => p.id === student.parentId);
    if (!parent) throw new Error('Dossier parent introuvable.');
    parent.failedAttempts = 0;
    parent.lockedUntil = null;
    await saveLocalDatabase(db);
    return {
      user: {
        id: parent.id,
        username: parent.phone,
        fullName: parent.fullName,
        role: 'parent' as UserRole,
        active: true,
        lastLogin: new Date().toISOString(),
      },
      initialStudentId: student.id,
    } as T;
  }

  // --- STATE ---
  if (method === 'GET' && path === '/api/state') {
    const actor = getActorFromSession(db, session);
    if (!actor) throw new Error('Non authentifié.');
    return sanitizeDbForClient(db, actor) as T;
  }

  // --- PARENTS ---
  if (method === 'POST' && path === '/api/parents') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { fullName, phone, email, whatsappPhone, address, accessCode } =
      parseBody<Partial<ParentTutor>>(options);
    if (!fullName || !phone) throw new Error('Nom complet et téléphone requis.');
    const cleanPhone = phone.trim();
    const parent: ParentTutor = {
      id: `par-${Date.now()}`,
      fullName: fullName.trim(),
      phone: cleanPhone,
      email: (email || '').trim(),
      whatsappPhone: (whatsappPhone || cleanPhone).trim(),
      address: (address || '').trim(),
      accessCode: (accessCode || String(Math.floor(1000 + Math.random() * 9000))).trim(),
      failedAttempts: 0,
      lockedUntil: null,
    };
    db.parents.push(parent);
    addAuditLog(db, actor, 'Création parent/tuteur', 'Parent', parent.id, parent.fullName);
    await saveLocalDatabase(db);
    return { parent } as T;
  }

  const parentUpdateMatch = path.match(/^\/api\/parents\/([^/]+)$/);
  if (method === 'PUT' && parentUpdateMatch) {
    const actor = assertRole(db, session, ['scolarite', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.parents.findIndex((p) => p.id === parentUpdateMatch[1]);
    if (idx < 0) throw new Error('Parent / tuteur introuvable.');
    const existing = db.parents[idx];
    const updates = parseBody<Partial<ParentTutor>>(options);
    const updatedPhone = updates.phone !== undefined ? updates.phone.trim() : existing.phone;
    db.parents[idx] = {
      ...existing,
      fullName: updates.fullName !== undefined ? updates.fullName.trim() : existing.fullName,
      phone: updatedPhone,
      email: updates.email !== undefined ? updates.email.trim() : existing.email || '',
      whatsappPhone:
        updates.whatsappPhone !== undefined
          ? updates.whatsappPhone.trim()
          : existing.whatsappPhone || updatedPhone,
      address: updates.address !== undefined ? updates.address.trim() : existing.address,
    };
    addAuditLog(
      db,
      actor,
      'Mise à jour coordonnées parent',
      'Parent',
      existing.id,
      `${db.parents[idx].fullName} (${db.parents[idx].phone}${db.parents[idx].email ? ` · ${db.parents[idx].email}` : ''})`
    );
    await saveLocalDatabase(db);
    return { parent: db.parents[idx] } as T;
  }

  // --- STUDENTS ---
  if (method === 'POST' && path === '/api/students') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<
      Partial<Student> & {
        newParent?: {
          fullName: string;
          phone: string;
          email?: string;
          whatsappPhone?: string;
          address: string;
          accessCode?: string;
        };
      }
    >(options);

    if (!body.firstName || !body.lastName || !body.cycle || !body.program) {
      throw new Error('Champs obligatoires manquants (prénom, nom, cycle, programme).');
    }

    const normalizedCycle = normalizeSchoolCycle(body.cycle);
    const selectedClass = body.classId ? db.classes.find((c) => c.id === body.classId) : undefined;
    const targetSiteId = resolveTargetSiteId(actor, body.siteId || selectedClass?.siteId);
    assertActorScope(actor, targetSiteId, normalizedCycle);

    let parentId = body.parentId;
    if (!parentId && body.newParent?.fullName) {
      const cleanPhone = (body.newParent.phone || '').trim();
      const newParent: ParentTutor = {
        id: `par-${Date.now()}`,
        fullName: body.newParent.fullName.trim(),
        phone: cleanPhone,
        email: (body.newParent.email || '').trim(),
        whatsappPhone: (body.newParent.whatsappPhone || cleanPhone).trim(),
        address: (body.newParent.address || '').trim(),
        accessCode: (
          body.newParent.accessCode || String(Math.floor(1000 + Math.random() * 9000))
        ).trim(),
        failedAttempts: 0,
        lockedUntil: null,
      };
      db.parents.push(newParent);
      parentId = newParent.id;
    }
    if (!parentId) throw new Error('Un parent ou tuteur doit être associé à l’élève.');

    db.counters.cardSeq += 1;
    const cardId = `JS-26-${String(db.counters.cardSeq).padStart(4, '0')}`;
    const defaultAvatars = [
      '/src/assets/images/student_avatar_1_1794906894904.jpg',
      '/src/assets/images/student_avatar_2_1794906895155.jpg',
      '/src/assets/images/student_avatar_3_1794906894849.jpg',
      '/src/assets/images/student_avatar_4_1794906895480.jpg',
    ];
    const autoPhoto =
      body.photoUrl || defaultAvatars[db.counters.cardSeq % defaultAvatars.length];

    const student: Student = {
      id: `stu-${Date.now()}`,
      siteId: targetSiteId,
      cardId,
      cardStatus: 'active',
      replacedCardIds: [],
      firstName: body.firstName.trim(),
      lastName: body.lastName.trim().toUpperCase(),
      birthDate: body.birthDate || '2014-01-01',
      birthPlace: (body.birthPlace || 'Pointe-Noire').trim(),
      gender: body.gender === 'F' ? 'F' : 'M',
      photoUrl: autoPhoto,
      cycle: normalizedCycle,
      program: body.program,
      classId: body.classId || null,
      parentId,
      academicYear: db.settings.currentAcademicYear,
      status: 'inscrit',
      submittedDocuments: sanitizeSubmittedDocuments(body.submittedDocuments),
      createdAt: new Date().toISOString(),
    };
    db.students.push(student);

    const fee = resolveFeeGridItem(db, student);
    const enrolledCls = student.classId ? db.classes.find((c) => c.id === student.classId) : undefined;
    const expectedFirstTranche =
      fee?.installments?.[0]?.amount ?? (fee ? fee.registrationFee : 100000);

    const notification: PaymentNotification = {
      id: `notif-${Date.now()}`,
      siteId: targetSiteId,
      studentId: student.id,
      studentName: `${student.firstName} ${student.lastName}`,
      cardId: student.cardId,
      amountExpected: expectedFirstTranche,
      reason: `Inscription ${enrolledCls ? `${enrolledCls.name} · ` : ''}${student.cycle} (Programme ${student.program}) · 1ère Tranche`,
      status: 'en_attente',
      createdAt: new Date().toISOString(),
      createdBy: actor.fullName,
    };
    db.paymentNotifications.unshift(notification);

    addAuditLog(
      db,
      actor,
      'Inscription élève',
      'Élève',
      student.cardId,
      `Inscription de ${student.firstName} ${student.lastName} (${student.cycle} · ${student.program}). Notification envoyée à la Caisse.`,
      targetSiteId
    );
    await saveLocalDatabase(db);
    return { student, notification } as T;
  }

  const stuUpdateMatch = path.match(/^\/api\/students\/([^/]+)$/);
  if (method === 'PUT' && stuUpdateMatch) {
    const actor = assertRole(db, session, ['scolarite', 'secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const id = stuUpdateMatch[1];
    const idx = db.students.findIndex((s) => s.id === id);
    if (idx < 0) throw new Error('Élève introuvable.');
    const existing = db.students[idx];
    assertActorScope(actor, existing.siteId || 'site-1', existing.cycle);
    const updates = parseBody<Partial<Student>>(options);
    const nextCycle = updates.cycle ? normalizeSchoolCycle(updates.cycle) : existing.cycle;
    assertActorScope(actor, existing.siteId || 'site-1', nextCycle);
    db.students[idx] = {
      ...existing,
      firstName: updates.firstName !== undefined ? updates.firstName.trim() : existing.firstName,
      lastName:
        updates.lastName !== undefined ? updates.lastName.trim().toUpperCase() : existing.lastName,
      birthDate: updates.birthDate ?? existing.birthDate,
      birthPlace: updates.birthPlace ?? existing.birthPlace,
      gender: updates.gender ?? existing.gender,
      photoUrl:
        updates.photoUrl !== undefined && updates.photoUrl !== ''
          ? updates.photoUrl
          : existing.photoUrl,
      cycle: nextCycle,
      program: updates.program ?? existing.program,
      classId: updates.classId !== undefined ? updates.classId : existing.classId,
      parentId: updates.parentId ?? existing.parentId,
      status: updates.status ?? existing.status,
      submittedDocuments:
        updates.submittedDocuments !== undefined
          ? sanitizeSubmittedDocuments(updates.submittedDocuments)
          : existing.submittedDocuments || [],
    };
    addAuditLog(
      db,
      actor,
      'Modification dossier élève',
      'Élève',
      existing.cardId,
      `Mise à jour du dossier de ${db.students[idx].firstName} ${db.students[idx].lastName}.`,
      existing.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { student: db.students[idx] } as T;
  }

  const reinscrireMatch = path.match(/^\/api\/students\/([^/]+)\/reinscrire$/);
  if (method === 'POST' && reinscrireMatch && reinscrireMatch[1] !== 'reinscrire-batch') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const student = db.students.find((s) => s.id === reinscrireMatch[1]);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    const {
      nextCycle,
      nextProgram,
      nextClassId,
      nextAcademicYear,
      decision,
      parentPhone,
      parentEmail,
      parentAddress,
      feeAmountOverride,
      allowWithUnpaidBalance,
      notes,
    } = parseBody<{
      nextCycle?: Student['cycle'];
      nextProgram?: Student['program'];
      nextClassId?: string | null;
      nextAcademicYear?: string;
      decision?: ReenrollmentDecision;
      parentPhone?: string;
      parentEmail?: string;
      parentAddress?: string;
      feeAmountOverride?: number;
      allowWithUnpaidBalance?: boolean;
      notes?: string;
    }>(options);

    const balance = computeStudentBalance(db, student);
    if (balance.remaining > 0 && !allowWithUnpaidBalance) {
      throw new Error(
        `Solde antérieur impayé de ${balance.remaining.toLocaleString('fr-FR')} FCFA pour ${student.firstName} ${student.lastName}. Régularisez à la Caisse ou cochez l’autorisation exceptionnelle.`
      );
    }

    const fromAcademicYear = student.academicYear;
    const fromCycle = student.cycle;
    const fromProgram = student.program;
    const fromClassId = student.classId;

    if (nextCycle) student.cycle = nextCycle;
    if (nextProgram) student.program = nextProgram;
    if (nextClassId !== undefined) student.classId = nextClassId;
    student.academicYear = (nextAcademicYear || db.settings.currentAcademicYear).trim();
    student.status = 'reinscrit';

    const parent = db.parents.find((p) => p.id === student.parentId);
    if (parent) {
      if (parentPhone !== undefined && parentPhone.trim()) {
        parent.phone = parentPhone.trim();
        parent.whatsappPhone = parentPhone.trim();
      }
      if (parentEmail !== undefined) {
        parent.email = parentEmail.trim();
      }
      if (parentAddress !== undefined && parentAddress.trim()) {
        parent.address = parentAddress.trim();
      }
    }

    const defaultFee = getFeeForReinscription(db, student.cycle, student.program, student.classId);
    const amountExpected =
      feeAmountOverride !== undefined && !Number.isNaN(Number(feeAmountOverride)) && Number(feeAmountOverride) >= 0
        ? Math.round(Number(feeAmountOverride))
        : defaultFee;

    const now = new Date().toISOString();
    const finalDecision: ReenrollmentDecision = decision || 'passage';
    const reenrollment: ReenrollmentRecord = {
      id: `reins-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      studentId: student.id,
      cardId: student.cardId,
      fromAcademicYear,
      toAcademicYear: student.academicYear,
      fromCycle,
      toCycle: student.cycle,
      fromProgram,
      toProgram: student.program,
      fromClassId,
      toClassId: student.classId,
      decision: finalDecision,
      previousBalanceFcfa: balance.remaining,
      reinscriptionFeeFcfa: amountExpected,
      parentPhone: parent?.phone || '',
      parentEmail: parent?.email || '',
      notes: (notes || '').trim(),
      reinscritAt: now,
      reinscritBy: actor.fullName,
    };
    db.reenrollments = db.reenrollments || [];
    db.reenrollments.unshift(reenrollment);

    let notification: PaymentNotification | null = null;
    if (amountExpected > 0) {
      notification = {
        id: `notif-${Date.now()}`,
        studentId: student.id,
        studentName: `${student.firstName} ${student.lastName}`,
        cardId: student.cardId,
        amountExpected,
        reason: `Réinscription ${student.academicYear} · ${student.cycle} (${student.program})`,
        status: 'en_attente',
        createdAt: now,
        createdBy: actor.fullName,
      };
      db.paymentNotifications.unshift(notification);
    }

    const toCls = db.classes.find((c) => c.id === student.classId);
    addAuditLog(
      db,
      actor,
      'Réinscription élève',
      'Réinscription',
      student.cardId,
      `Réinscription ${student.academicYear} (${finalDecision}) pour ${student.firstName} ${student.lastName} -> ${student.cycle}${toCls ? ` / ${toCls.name}` : ''}. Frais Caisse : ${amountExpected.toLocaleString('fr-FR')} FCFA.`
    );
    await saveLocalDatabase(db);
    return { student, notification, reenrollment } as T;
  }

  if (method === 'POST' && path === '/api/students/reinscrire-batch') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { entries, nextAcademicYear, skipUnpaid, notes } = parseBody<{
      entries?: Array<{
        studentId: string;
        nextCycle?: Student['cycle'];
        nextProgram?: Student['program'];
        nextClassId?: string | null;
        decision?: ReenrollmentDecision;
        feeAmountOverride?: number;
      }>;
      nextAcademicYear?: string;
      skipUnpaid?: boolean;
      notes?: string;
    }>(options);

    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('Aucun élève sélectionné pour le passage de classe groupé.');
    }

    const targetYear = (nextAcademicYear || db.settings.currentAcademicYear).trim();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const reenrollments: ReenrollmentRecord[] = [];
    const notifications: PaymentNotification[] = [];
    let skippedUnpaidCount = 0;
    db.reenrollments = db.reenrollments || [];

    entries.forEach((entry, idx) => {
      const student = db.students.find((s) => s.id === entry.studentId);
      if (!student) return;
      if (!isWithinActorScope(actor, student.siteId || 'site-1', student.cycle)) return;

      const balance = computeStudentBalance(db, student);
      if (skipUnpaid && balance.remaining > 0) {
        skippedUnpaidCount += 1;
        return;
      }

      const fromAcademicYear = student.academicYear;
      const fromCycle = student.cycle;
      const fromProgram = student.program;
      const fromClassId = student.classId;

      if (entry.nextCycle) student.cycle = entry.nextCycle;
      if (entry.nextProgram) student.program = entry.nextProgram;
      if (entry.nextClassId !== undefined) student.classId = entry.nextClassId;
      student.academicYear = targetYear;
      student.status = 'reinscrit';

      const defaultFee = getFeeForReinscription(db, student.cycle, student.program, student.classId);
      const amountExpected =
        entry.feeAmountOverride !== undefined &&
        !Number.isNaN(Number(entry.feeAmountOverride)) &&
        Number(entry.feeAmountOverride) >= 0
          ? Math.round(Number(entry.feeAmountOverride))
          : defaultFee;

      const parent = db.parents.find((p) => p.id === student.parentId);
      const record: ReenrollmentRecord = {
        id: `reins-batch-${nowMs}-${idx}`,
        studentId: student.id,
        cardId: student.cardId,
        fromAcademicYear,
        toAcademicYear: student.academicYear,
        fromCycle,
        toCycle: student.cycle,
        fromProgram,
        toProgram: student.program,
        fromClassId,
        toClassId: student.classId,
        decision: entry.decision || 'passage',
        previousBalanceFcfa: balance.remaining,
        reinscriptionFeeFcfa: amountExpected,
        parentPhone: parent?.phone || '',
        parentEmail: parent?.email || '',
        notes: (notes || 'Passage de classe en lot').trim(),
        reinscritAt: now,
        reinscritBy: actor.fullName,
      };
      db.reenrollments!.unshift(record);
      reenrollments.push(record);

      if (amountExpected > 0) {
        const notif: PaymentNotification = {
          id: `notif-batch-${nowMs}-${idx}`,
          studentId: student.id,
          studentName: `${student.firstName} ${student.lastName}`,
          cardId: student.cardId,
          amountExpected,
          reason: `Réinscription ${student.academicYear} · ${student.cycle} (${student.program})`,
          status: 'en_attente',
          createdAt: now,
          createdBy: actor.fullName,
        };
        db.paymentNotifications.unshift(notif);
        notifications.push(notif);
      }
    });

    if (reenrollments.length === 0 && skippedUnpaidCount > 0) {
      throw new Error(
        `Aucun élève réinscrit : ${skippedUnpaidCount} dossier(s) sélectionné(s) présentent un solde antérieur impayé.`
      );
    }

    addAuditLog(
      db,
      actor,
      'Réinscription groupée / Passage de classe',
      'Réinscription',
      targetYear,
      `${reenrollments.length} élève(s) réinscrit(s) pour ${targetYear}${skippedUnpaidCount > 0 ? ` (${skippedUnpaidCount} ignoré(s) pour solde impayé)` : ''}.`
    );
    await saveLocalDatabase(db);
    return {
      reinscritCount: reenrollments.length,
      skippedUnpaidCount,
      reenrollments,
      notifications,
    } as T;
  }

  const replaceCardMatch = path.match(/^\/api\/students\/([^/]+)\/replace-card$/);
  if (method === 'POST' && replaceCardMatch) {
    const actor = assertRole(db, session, ['scolarite', 'secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const student = db.students.find((s) => s.id === replaceCardMatch[1]);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    const { reason } = parseBody<{ reason?: string }>(options);
    const oldCardId = student.cardId;
    student.replacedCardIds.push(oldCardId);
    db.counters.cardSeq += 1;
    const newCardId = `JS-26-${String(db.counters.cardSeq).padStart(4, '0')}`;
    student.cardId = newCardId;
    student.cardStatus = 'active';
    addAuditLog(
      db,
      actor,
      'Remplacement carte scolaire',
      'Carte',
      newCardId,
      `Ancienne carte ${oldCardId} désactivée (${reason || 'perte'}). Nouvelle carte ${newCardId} attribuée à ${student.firstName} ${student.lastName}.`,
      student.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { student, oldCardId, newCardId } as T;
  }

  const cardStatusMatch = path.match(/^\/api\/students\/([^/]+)\/card-status$/);
  if (method === 'POST' && cardStatusMatch) {
    const actor = assertRole(db, session, ['scolarite', 'surveillant', 'gestionnaire', 'directeur_unite', 'admin']);
    const student = db.students.find((s) => s.id === cardStatusMatch[1]);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    const { cardStatus } = parseBody<{ cardStatus: Student['cardStatus'] }>(options);
    student.cardStatus = cardStatus;
    addAuditLog(
      db,
      actor,
      'Statut carte scolaire',
      'Carte',
      student.cardId,
      `Statut de la carte ${student.cardId} passé à "${cardStatus}".`,
      student.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { student } as T;
  }

  if (method === 'POST' && path === '/api/fee-grid/bulk-update') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<{
      mode?: 'adjust' | 'direct';
      targetIds?: string[];
      adjustType?: 'percent' | 'fixed';
      registrationDelta?: number;
      tuitionDelta?: number;
      roundTo?: number;
      dueDateOverrides?: string[];
      rebalanceInstallments?: boolean;
      items?: Array<{
        id: string;
        registrationFee: number;
        annualTuition: number;
        installments?: FeeGridItem['installments'];
      }>;
    }>(options);
    const now = new Date().toISOString();
    let updatedCount = 0;

    if (body.mode === 'direct') {
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) {
        throw new Error('Aucune ligne tarifaire fournie pour la mise à jour.');
      }
      for (const patch of items) {
        const idx = db.feeGrid.findIndex((f) => f.id === patch.id);
        if (idx < 0) continue;
        if (!isWithinActorScope(actor, db.feeGrid[idx].siteId || 'site-1', db.feeGrid[idx].cycle)) continue;
        const reg = Math.max(0, Math.round(Number(patch.registrationFee ?? db.feeGrid[idx].registrationFee)));
        const tui = Math.max(0, Math.round(Number(patch.annualTuition ?? db.feeGrid[idx].annualTuition)));
        const nextInst =
          Array.isArray(patch.installments) && patch.installments.length > 0
            ? patch.installments.map((inst, tIdx) => ({
                label: (inst.label || `Tranche ${tIdx + 1}`).trim(),
                amount: Math.max(0, Math.round(Number(inst.amount || 0))),
                dueDate: (inst.dueDate || '2026-09-15').trim(),
              }))
            : distributeFeeInstallments(reg, tui, db.feeGrid[idx].installments);
        db.feeGrid[idx] = {
          ...db.feeGrid[idx],
          registrationFee: reg,
          annualTuition: tui,
          installments: nextInst,
          updatedAt: now,
          updatedBy: actor.fullName,
        };
        updatedCount += 1;
      }
      addAuditLog(
        db,
        actor,
        'Mise à jour globale grille tarifaire',
        'Tarifs',
        'bulk-direct',
        `${updatedCount} formule(s) tarifaire(s) actualisée(s) en édition matricielle.`
      );
      await saveLocalDatabase(db);
      return { updatedCount, feeGrid: db.feeGrid } as T;
    }

    const targetSet =
      Array.isArray(body.targetIds) && body.targetIds.length > 0 ? new Set(body.targetIds) : null;
    const adjustType = body.adjustType === 'fixed' ? 'fixed' : 'percent';
    const registrationDelta = Number(body.registrationDelta || 0);
    const tuitionDelta = Number(body.tuitionDelta || 0);
    const roundTo = body.roundTo !== undefined ? Number(body.roundTo) : 500;
    const rebalanceInstallments = body.rebalanceInstallments !== false;

    db.feeGrid = db.feeGrid.map((fee) => {
      if (targetSet && !targetSet.has(fee.id)) return fee;
      if (!isWithinActorScope(actor, fee.siteId || 'site-1', fee.cycle)) return fee;
      const adjusted = computeAdjustedFeeItem(fee, {
        adjustType,
        registrationDelta,
        tuitionDelta,
        roundTo,
        dueDateOverrides: body.dueDateOverrides,
        rebalanceInstallments,
      });
      updatedCount += 1;
      return {
        ...adjusted,
        updatedAt: now,
        updatedBy: actor.fullName,
      };
    });

    if (updatedCount === 0) {
      throw new Error('Aucune formule ciblée pour la révision globale.');
    }

    addAuditLog(
      db,
      actor,
      'Révision globale grille tarifaire',
      'Tarifs',
      'bulk-adjust',
      `${updatedCount} formule(s) révisée(s) (${adjustType === 'percent' ? `${tuitionDelta >= 0 ? '+' : ''}${tuitionDelta}% scolarité` : `${tuitionDelta >= 0 ? '+' : ''}${tuitionDelta} FCFA scolarité`}).`
    );
    await saveLocalDatabase(db);
    return { updatedCount, feeGrid: db.feeGrid } as T;
  }

  if (method === 'POST' && path === '/api/fee-grid') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<Partial<FeeGridItem>>(options);
    const classId = body.classId || null;
    let className: string | undefined;
    let cycle = body.cycle ? normalizeSchoolCycle(body.cycle) : undefined;
    let program = body.program;
    let targetSiteId = resolveTargetSiteId(actor, body.siteId);

    if (classId) {
      const cls = db.classes.find((c) => c.id === classId);
      if (!cls) throw new Error('Classe sélectionnée introuvable.');
      targetSiteId = cls.siteId || targetSiteId;
      assertActorScope(actor, targetSiteId, cls.cycle);
      if (db.feeGrid.some((f) => f.classId === classId)) {
        throw new Error(`Un tarif est déjà défini pour la classe ${cls.name}.`);
      }
      className = cls.name;
      cycle = cls.cycle;
      program = cls.program;
    } else {
      if (!cycle || !program) {
        throw new Error('La classe ou le couple cycle/programme est requis.');
      }
      assertActorScope(actor, targetSiteId, cycle);
      if (db.feeGrid.some((f) => !f.classId && (f.siteId || 'site-1') === targetSiteId && f.cycle === cycle && f.program === program)) {
        throw new Error(`Un barème par défaut existe déjà pour ${cycle} (${program}) sur ce site.`);
      }
    }

    const registrationFee = Math.max(0, Math.round(Number(body.registrationFee || 0)));
    const annualTuition = Math.max(0, Math.round(Number(body.annualTuition || 0)));
    const installments =
      Array.isArray(body.installments) && body.installments.length > 0
        ? body.installments.map((inst, tIdx) => ({
            label: (inst.label || `Tranche ${tIdx + 1}`).trim(),
            amount: Math.max(0, Math.round(Number(inst.amount || 0))),
            dueDate: (inst.dueDate || '2026-09-15').trim(),
          }))
        : distributeFeeInstallments(registrationFee, annualTuition);

    const now = new Date().toISOString();
    const created: FeeGridItem = {
      id: classId ? `fee-${classId}` : `fee-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      siteId: targetSiteId,
      classId,
      className,
      cycle: cycle!,
      program: program!,
      registrationFee,
      annualTuition,
      installments,
      updatedAt: now,
      updatedBy: actor.fullName,
    };
    if (classId) {
      db.feeGrid.unshift(created);
    } else {
      db.feeGrid.push(created);
    }
    const scopeLabel = className ? `Classe ${className} (${cycle} · ${program})` : `${cycle} (${program})`;
    addAuditLog(
      db,
      actor,
      'Création formule tarifaire',
      'Tarifs',
      created.id,
      `Nouveau tarif ${scopeLabel} : Total ${(created.registrationFee + created.annualTuition).toLocaleString('fr-FR')} FCFA.`,
      targetSiteId
    );
    await saveLocalDatabase(db);
    return { feeGridItem: created } as T;
  }

  const feeGridMatch = path.match(/^\/api\/fee-grid\/([^/]+)$/);
  if (method === 'PUT' && feeGridMatch) {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.feeGrid.findIndex((f) => f.id === feeGridMatch[1]);
    if (idx < 0) throw new Error('Grille tarifaire introuvable.');
    const existing = db.feeGrid[idx];
    const existingSite = existing.siteId || 'site-1';
    assertActorScope(actor, existingSite, existing.cycle);
    const body = parseBody<Partial<FeeGridItem>>(options);

    const nextClassId = body.classId !== undefined ? body.classId || null : existing.classId || null;
    let nextClassName = existing.className;
    let nextCycle = body.cycle ? normalizeSchoolCycle(body.cycle) : existing.cycle;
    let nextProgram = body.program || existing.program;

    if (nextClassId) {
      const cls = db.classes.find((c) => c.id === nextClassId);
      if (!cls) throw new Error('Classe sélectionnée introuvable.');
      assertActorScope(actor, cls.siteId || existingSite, cls.cycle);
      if (db.feeGrid.some((f, i) => i !== idx && f.classId === nextClassId)) {
        throw new Error(`Un tarif spécifique existe déjà pour la classe ${cls.name}.`);
      }
      nextClassName = cls.name;
      nextCycle = cls.cycle;
      nextProgram = cls.program;
    } else {
      nextClassName = undefined;
      assertActorScope(actor, existingSite, nextCycle);
      if (
        db.feeGrid.some(
          (f, i) => i !== idx && !f.classId && (f.siteId || 'site-1') === existingSite && f.cycle === nextCycle && f.program === nextProgram
        )
      ) {
        throw new Error(`Un barème par défaut existe déjà pour ${nextCycle} (${nextProgram}) sur ce site.`);
      }
    }

    const regFee =
      body.registrationFee !== undefined ? Number(body.registrationFee) : existing.registrationFee;
    const tuition =
      body.annualTuition !== undefined ? Number(body.annualTuition) : existing.annualTuition;
    if (!Number.isFinite(regFee) || regFee < 0 || !Number.isFinite(tuition) || tuition < 0) {
      throw new Error('Les montants tarifaires doivent être des nombres positifs.');
    }
    const nextInstallments =
      Array.isArray(body.installments) && body.installments.length > 0
        ? body.installments.map((inst, tIdx) => ({
            label: (inst.label || `Tranche ${tIdx + 1}`).trim(),
            amount: Math.max(0, Math.round(Number(inst.amount || 0))),
            dueDate: (inst.dueDate || existing.installments[tIdx]?.dueDate || '2026-09-15').trim(),
          }))
        : existing.installments;

    const now = new Date().toISOString();
    db.feeGrid[idx] = {
      ...existing,
      siteId: existingSite,
      classId: nextClassId,
      className: nextClassName,
      cycle: nextCycle,
      program: nextProgram,
      registrationFee: Math.round(regFee),
      annualTuition: Math.round(tuition),
      installments: nextInstallments,
      updatedAt: now,
      updatedBy: actor.fullName,
    };
    const scopeLabel = nextClassName
      ? `Classe ${nextClassName} (${nextCycle} · ${nextProgram})`
      : `${nextCycle} (${nextProgram})`;
    addAuditLog(
      db,
      actor,
      'Modification grille tarifaire',
      'Tarifs',
      db.feeGrid[idx].id,
      `${scopeLabel} : Inscription ${db.feeGrid[idx].registrationFee.toLocaleString('fr-FR')} FCFA, Scolarité ${db.feeGrid[idx].annualTuition.toLocaleString('fr-FR')} FCFA (${db.feeGrid[idx].installments.length} tranches).`,
      existingSite
    );
    await saveLocalDatabase(db);
    return { feeGridItem: db.feeGrid[idx] } as T;
  }

  if (method === 'DELETE' && feeGridMatch) {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.feeGrid.findIndex((f) => f.id === feeGridMatch[1]);
    if (idx < 0) throw new Error('Grille tarifaire introuvable.');
    if (db.feeGrid.length <= 1) {
      throw new Error('Au moins une formule tarifaire doit rester active.');
    }
    const target = db.feeGrid[idx];
    const targetSite = target.siteId || 'site-1';
    assertActorScope(actor, targetSite, target.cycle);
    const activeStudentsUsing = target.classId
      ? db.students.filter((s) => s.status !== 'archive' && s.classId === target.classId)
      : db.students.filter(
          (s) =>
            s.status !== 'archive' &&
            (s.siteId || 'site-1') === targetSite &&
            s.cycle === target.cycle &&
            s.program === target.program &&
            (!s.classId || !db.feeGrid.some((f) => f.classId === s.classId))
        );
    if (activeStudentsUsing.length > 0) {
      throw new Error(
        `Suppression impossible : ${activeStudentsUsing.length} élève(s) actif(s) dépendent du tarif ${target.className ? `de la classe ${target.className}` : `${target.cycle} (${target.program})`}.`
      );
    }
    db.feeGrid.splice(idx, 1);
    addAuditLog(
      db,
      actor,
      'Suppression formule tarifaire',
      'Tarifs',
      target.id,
      `Formule supprimée : ${target.className ? `${target.className} (${target.cycle})` : `${target.cycle} (${target.program})`}.`,
      targetSite
    );
    await saveLocalDatabase(db);
    return { deletedId: target.id } as T;
  }

  // --- CAISSE ---
  if (method === 'POST' && path === '/api/payments') {
    const actor = assertRole(db, session, ['caisse', 'scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { studentId, amountPaid, method: payMethod, trancheLabel, notes, notificationId } =
      parseBody<{
        studentId: string;
        amountPaid: number;
        method: Payment['method'];
        trancheLabel: string;
        notes?: string;
        notificationId?: string;
      }>(options);
    const student = db.students.find((s) => s.id === studentId);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    if (!amountPaid || amountPaid <= 0) {
      throw new Error('Le montant encaissé doit être supérieur à 0 FCFA.');
    }

    db.counters.receiptSeq += 1;
    const receiptNumber = `REC-2026-${String(db.counters.receiptSeq).padStart(4, '0')}`;
    const payment: Payment = {
      id: `pay-${Date.now()}`,
      siteId: student.siteId || 'site-1',
      receiptNumber,
      studentId: student.id,
      amountPaid: Number(amountPaid),
      method: payMethod || 'Espèces',
      trancheLabel: trancheLabel || 'Versement scolarité',
      paidAt: new Date().toISOString(),
      cashierName: actor.fullName,
      notes: (notes || '').trim(),
    };
    db.payments.unshift(payment);

    if (notificationId) {
      const notif = db.paymentNotifications.find((n) => n.id === notificationId);
      if (notif) notif.status = 'encaisse';
    } else {
      const pendingNotif = db.paymentNotifications.find(
        (n) => n.studentId === student.id && n.status === 'en_attente'
      );
      if (pendingNotif) pendingNotif.status = 'encaisse';
    }

    const bal = computeStudentBalance(db, student);
    addAuditLog(
      db,
      actor,
      'Encaissement scolarité',
      'Reçu',
      receiptNumber,
      `${amountPaid} FCFA encaissés pour ${student.firstName} ${student.lastName} (${student.cardId}). Solde restant : ${bal.remaining} FCFA.`,
      student.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { payment, balance: bal } as T;
  }

  // --- RECOUVREMENT: RELANCES, WHATSAPP / EMAIL & MORATOIRES ---
  if (method === 'POST' && path === '/api/recouvrement/reminders') {
    const actor = assertRole(db, session, ['caisse', 'scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { studentId, channel, status, promisedDate, notes } = parseBody<{
      studentId?: string;
      channel?: ReminderChannel;
      status?: ReminderStatus;
      promisedDate?: string | null;
      notes?: string;
    }>(options);

    const student = db.students.find((s) => s.id === studentId);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    const cleanNotes = (notes || '').trim();
    if (!cleanNotes) {
      throw new Error('Veuillez saisir un compte rendu ou motif pour la relance.');
    }
    const validChannels: ReminderChannel[] = [
      'Appel téléphonique',
      'SMS / WhatsApp',
      'Courrier / Convocation',
      'Email',
    ];
    const finalChannel: ReminderChannel =
      channel && validChannels.includes(channel) ? channel : 'Appel téléphonique';
    const validStatuses: ReminderStatus[] = [
      'relance_1',
      'relance_2',
      'mise_en_demeure',
      'moratoire',
      'resolu',
    ];
    const finalStatus: ReminderStatus =
      status && validStatuses.includes(status) ? status : 'relance_1';

    const cleanPromised = promisedDate ? promisedDate.trim() : null;
    if (finalStatus === 'moratoire' && !cleanPromised) {
      throw new Error('Veuillez indiquer la date limite promise pour l’accord de moratoire.');
    }

    const parent = db.parents.find((p) => p.id === student.parentId);
    const delayDays = Math.max(
      1,
      Number(db.settings.collectionAutomation?.followUpDelayDays) || 3
    );
    const sequenceStep =
      finalStatus === 'relance_1'
        ? 1
        : finalStatus === 'relance_2'
          ? 2
          : finalStatus === 'mise_en_demeure'
            ? 3
            : 1;
    const nowIso = new Date().toISOString();
    const nextFollowUpAt =
      finalStatus === 'moratoire'
        ? cleanPromised
        : finalStatus === 'resolu'
          ? null
          : new Date(Date.now() + delayDays * 86400000).toISOString();
    const recipientContact =
      finalChannel === 'Email'
        ? parent?.email || parent?.phone || ''
        : parent?.whatsappPhone || parent?.phone || '';

    const profile = computeStudentRecoveryProfile(db, student);
    const reminder: CollectionReminder = {
      id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      studentId: student.id,
      parentId: student.parentId,
      channel: finalChannel,
      status: finalStatus,
      amountDueFcfa: profile.remaining,
      overdueFcfa: profile.overdueFcfa,
      promisedDate: cleanPromised,
      notes: cleanNotes,
      sentAt: nowIso,
      sentBy: actor.fullName,
      recipientContact,
      messageBody: cleanNotes,
      deliveryState: 'envoye',
      isAutomatic: false,
      sequenceStep,
      nextFollowUpAt,
    };

    db.collectionReminders = db.collectionReminders || [];
    db.collectionReminders.unshift(reminder);

    const statusLabels: Record<ReminderStatus, string> = {
      relance_1: '1ère relance',
      relance_2: '2ème relance',
      mise_en_demeure: 'Mise en demeure',
      moratoire: 'Moratoire accordé',
      resolu: 'Dossier régularisé',
    };

    addAuditLog(
      db,
      actor,
      finalStatus === 'moratoire' ? 'Accord de moratoire' : 'Relance de recouvrement',
      'Recouvrement',
      student.cardId,
      `${statusLabels[finalStatus]} (${finalChannel}) pour ${student.firstName} ${student.lastName} — Reste dû : ${profile.remaining} FCFA (Échu : ${profile.overdueFcfa} FCFA)${cleanPromised ? ` · Échéance promise : ${cleanPromised}` : ''}.`
    );
    await saveLocalDatabase(db);
    return { reminder } as T;
  }

  if (method === 'POST' && path === '/api/recouvrement/send-message') {
    const actor = assertRole(db, session, ['caisse', 'scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { studentId, channel, customMessage, status } = parseBody<{
      studentId?: string;
      channel?: 'whatsapp' | 'email' | 'whatsapp_et_email';
      customMessage?: string;
      status?: ReminderStatus;
    }>(options);

    const student = db.students.find((s) => s.id === studentId);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);

    const parent = db.parents.find((p) => p.id === student.parentId);
    const phone = (parent?.whatsappPhone || parent?.phone || '').trim();
    const email = (parent?.email || '').trim();
    const auto = db.settings.collectionAutomation || getDefaultCollectionAutomation();
    const sendChannel = channel || auto.primaryChannel || 'whatsapp_et_email';

    if (sendChannel === 'whatsapp' && !phone) {
      throw new Error('Aucun numéro WhatsApp/téléphone renseigné pour ce parent.');
    }
    if (sendChannel === 'email' && !email) {
      throw new Error('Aucune adresse e-mail renseignée pour ce parent.');
    }
    if (sendChannel === 'whatsapp_et_email' && !phone && !email) {
      throw new Error('Aucun numéro WhatsApp ni adresse e-mail renseigné pour ce parent.');
    }

    const delayDays = Math.max(1, Number(auto.followUpDelayDays) || 3);
    const plan = evaluateStudentAutoFollowUp(db, student);
    const profile = computeStudentRecoveryProfile(db, student);
    const step = plan.nextStep > 0 ? plan.nextStep : 1;
    const validManualStatuses: ReminderStatus[] = ['relance_1', 'relance_2', 'mise_en_demeure'];
    const finalStatus: ReminderStatus =
      status && validManualStatuses.includes(status)
        ? status
        : plan.nextStatus === 'resolu'
          ? 'relance_1'
          : plan.nextStatus;

    const messageBody =
      (customMessage || '').trim() ||
      buildReminderMessageText({
        student,
        parent,
        profile,
        schoolName: db.settings.schoolName,
        step,
        delayDays,
      });

    const subject = `${db.settings.schoolName} · ${
      step >= 2 ? `Relance J+${delayDays} scolarité` : 'Avis de retard de scolarité'
    } — ${student.firstName} ${student.lastName}`;

    const whatsappUrl =
      sendChannel === 'whatsapp' || sendChannel === 'whatsapp_et_email'
        ? buildWhatsappLaunchUrl(phone, messageBody)
        : null;
    const mailtoUrl =
      sendChannel === 'email' || sendChannel === 'whatsapp_et_email'
        ? buildMailtoLaunchUrl(email, subject, messageBody)
        : null;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextFollowUpAt = new Date(nowMs + delayDays * 86400000).toISOString();
    const targets: Array<{ channel: ReminderChannel; contact: string }> = [];
    if ((sendChannel === 'whatsapp' || sendChannel === 'whatsapp_et_email') && phone) {
      targets.push({ channel: 'SMS / WhatsApp', contact: phone });
    }
    if ((sendChannel === 'email' || sendChannel === 'whatsapp_et_email') && email) {
      targets.push({ channel: 'Email', contact: email });
    }

    db.collectionReminders = db.collectionReminders || [];
    const created: CollectionReminder[] = targets.map((target, idx) => {
      const rem: CollectionReminder = {
        id: `rem-msg-${nowMs}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        studentId: student.id,
        parentId: student.parentId,
        channel: target.channel,
        status: finalStatus,
        amountDueFcfa: profile.remaining,
        overdueFcfa: profile.overdueFcfa,
        promisedDate: null,
        notes: `${
          step >= 2 ? `Relance J+${delayDays}` : `1er avis de retard (relance prévue à J+${delayDays})`
        } envoyé via ${target.channel} à ${target.contact}.`,
        sentAt: nowIso,
        sentBy: actor.fullName,
        recipientContact: target.contact,
        messageBody,
        deliveryState: 'envoye',
        isAutomatic: false,
        sequenceStep: step,
        nextFollowUpAt,
      };
      db.collectionReminders!.unshift(rem);
      return rem;
    });

    addAuditLog(
      db,
      actor,
      step >= 2 ? `Relance WhatsApp/Email (J+${delayDays})` : 'Envoi avis retard WhatsApp/Email',
      'Recouvrement',
      student.cardId,
      `${student.firstName} ${student.lastName} · Canaux : ${targets.map((t) => `${t.channel} (${t.contact})`).join(' + ')} · Prochaine relance : ${nextFollowUpAt.slice(0, 10)}.`
    );
    await saveLocalDatabase(db);
    return { reminders: created, whatsappUrl, mailtoUrl } as T;
  }

  if (method === 'POST' && path === '/api/recouvrement/run-auto') {
    const actor = assertRole(db, session, ['caisse', 'scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { studentIds } = parseBody<{ studentIds?: string[] }>(options);
    const scopedStudentIds = Array.isArray(studentIds) && studentIds.length > 0
      ? studentIds.filter((id) => {
          const s = db.students.find((stu) => stu.id === id);
          return s ? isWithinActorScope(actor, s.siteId || 'site-1', s.cycle) : false;
        })
      : db.students
          .filter((s) => isWithinActorScope(actor, s.siteId || 'site-1', s.cycle))
          .map((s) => s.id);
    const result = runAutomaticOverdueNotifications(db, actor, { studentIds: scopedStudentIds });
    await saveLocalDatabase(db);
    return result as T;
  }

  if (method === 'PUT' && path === '/api/recouvrement/automation-settings') {
    const actor = assertRole(db, session, ['caisse', 'scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<Partial<CollectionAutomationSettings>>(options);
    const current = db.settings.collectionAutomation || getDefaultCollectionAutomation();
    const validChannels: CollectionAutomationSettings['primaryChannel'][] = [
      'whatsapp_et_email',
      'whatsapp',
      'email',
    ];
    const delayDays = Math.min(
      30,
      Math.max(1, Math.round(Number(body.followUpDelayDays ?? current.followUpDelayDays) || 3))
    );
    const maxAutoReminders = Math.min(
      10,
      Math.max(1, Math.round(Number(body.maxAutoReminders ?? current.maxAutoReminders) || 3))
    );
    const primaryChannel =
      body.primaryChannel && validChannels.includes(body.primaryChannel)
        ? body.primaryChannel
        : current.primaryChannel;

    const updated: CollectionAutomationSettings = {
      autoNotifyOnOverdue:
        typeof body.autoNotifyOnOverdue === 'boolean'
          ? body.autoNotifyOnOverdue
          : current.autoNotifyOnOverdue,
      primaryChannel,
      followUpDelayDays: delayDays,
      maxAutoReminders,
      lastAutoRunAt: current.lastAutoRunAt ?? null,
    };

    db.settings.collectionAutomation = updated;
    addAuditLog(
      db,
      actor,
      'Configuration relances automatiques',
      'Recouvrement',
      'automation',
      `Envoi auto : ${updated.autoNotifyOnOverdue ? 'Activé' : 'Désactivé'} · Canal : ${updated.primaryChannel} · Délai de relance : J+${updated.followUpDelayDays}.`
    );
    await saveLocalDatabase(db);
    return { collectionAutomation: updated } as T;
  }

  // --- SECRETARIAT ---
  if (method === 'POST' && path === '/api/classes') {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<
      Partial<SchoolClass> & { registrationFee?: number; annualTuition?: number }
    >(options);
    if (!body.name || !body.cycle || !body.program) {
      throw new Error('Nom, cycle et programme requis.');
    }
    const normalizedCycle = normalizeSchoolCycle(body.cycle);
    const targetSiteId = resolveTargetSiteId(actor, body.siteId);
    assertActorScope(actor, targetSiteId, normalizedCycle);
    const cls: SchoolClass = {
      id: `cls-${Date.now()}`,
      siteId: targetSiteId,
      name: body.name.trim(),
      cycle: normalizedCycle,
      program: body.program,
      room: (body.room || 'Salle à affecter').trim(),
      capacity: Number(body.capacity) || 30,
      headTeacher: (body.headTeacher || 'À désigner').trim(),
    };
    db.classes.push(cls);

    const baseFee = resolveFeeGridItem(db, { siteId: targetSiteId, cycle: cls.cycle, program: cls.program });
    const regFee =
      body.registrationFee !== undefined && Number(body.registrationFee) >= 0
        ? Math.round(Number(body.registrationFee))
        : baseFee?.registrationFee ?? 45000;
    const annualTuition =
      body.annualTuition !== undefined && Number(body.annualTuition) >= 0
        ? Math.round(Number(body.annualTuition))
        : baseFee?.annualTuition ?? 270000;
    const classFee: FeeGridItem = {
      id: `fee-${cls.id}`,
      siteId: targetSiteId,
      classId: cls.id,
      className: cls.name,
      cycle: cls.cycle,
      program: cls.program,
      registrationFee: regFee,
      annualTuition,
      installments: distributeFeeInstallments(regFee, annualTuition, baseFee?.installments),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.fullName,
    };
    db.feeGrid.unshift(classFee);

    addAuditLog(
      db,
      actor,
      'Création classe',
      'Classe',
      cls.id,
      `${cls.name} (${cls.cycle} · ${cls.program}) — Tarif classe : ${(regFee + annualTuition).toLocaleString('fr-FR')} FCFA`,
      targetSiteId
    );
    await saveLocalDatabase(db);
    return { schoolClass: cls, feeGridItem: classFee } as T;
  }

  if (method === 'POST' && path === '/api/subjects') {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<Partial<Subject>>(options);
    if (!body.name || !body.cycle || !body.program || !body.coefficient) {
      throw new Error('Matière, cycle, programme et coefficient requis.');
    }
    const normalizedCycle = normalizeSchoolCycle(body.cycle);
    const targetSiteId = resolveTargetSiteId(actor, body.siteId);
    assertActorScope(actor, targetSiteId, normalizedCycle);
    const subject: Subject = {
      id: `sub-${Date.now()}`,
      siteId: targetSiteId,
      code: (body.code || body.name.slice(0, 3)).toUpperCase(),
      name: body.name.trim(),
      cycle: normalizedCycle,
      program: body.program,
      coefficient: Number(body.coefficient),
      teacherName: (body.teacherName || 'À désigner').trim(),
    };
    db.subjects.push(subject);
    addAuditLog(
      db,
      actor,
      'Ajout matière',
      'Matière',
      subject.code,
      `${subject.name} (Coeff ${subject.coefficient}) · ${subject.cycle}`,
      targetSiteId
    );
    await saveLocalDatabase(db);
    return { subject } as T;
  }

  const subjectMatch = path.match(/^\/api\/subjects\/([^/]+)$/);
  if (method === 'PUT' && subjectMatch) {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const subject = db.subjects.find((s) => s.id === subjectMatch[1]);
    if (!subject) throw new Error('Matière introuvable.');
    const subjectSite = subject.siteId || 'site-1';
    assertActorScope(actor, subjectSite, subject.cycle);
    const body = parseBody<Partial<Subject>>(options);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const coeff = Number(body.coefficient);
    const nextCycle = body.cycle ? normalizeSchoolCycle(body.cycle) : subject.cycle;
    if (!name || !body.cycle || !body.program || !Number.isFinite(coeff) || coeff < 1 || coeff > 20) {
      throw new Error('Intitulé, cycle, programme et coefficient (1 à 20) valides requis.');
    }
    assertActorScope(actor, subjectSite, nextCycle);
    const prevCycle = subject.cycle;
    const prevProgram = subject.program;
    const codeRaw = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : name.slice(0, 3);
    subject.code = codeRaw.toUpperCase();
    subject.name = name;
    subject.cycle = nextCycle;
    subject.program = body.program;
    subject.coefficient = coeff;
    subject.teacherName = (typeof body.teacherName === 'string' && body.teacherName.trim() ? body.teacherName : 'À désigner').trim();

    for (const period of db.periods) {
      if (period.status !== 'ouvert' || (period.siteId || 'site-1') !== subjectSite) continue;
      for (const cls of db.classes) {
        if ((cls.siteId || 'site-1') !== subjectSite) continue;
        if (
          (cls.cycle === prevCycle && cls.program === prevProgram) ||
          (cls.cycle === subject.cycle && cls.program === subject.program)
        ) {
          recalculateClassBulletins(db, cls.id, period.id);
        }
      }
    }

    addAuditLog(
      db,
      actor,
      'Modification matière',
      'Matière',
      subject.code,
      `${subject.name} (Coeff ${subject.coefficient}) · ${subject.cycle} (${subject.program})`,
      subjectSite
    );
    await saveLocalDatabase(db);
    return { subject } as T;
  }

  if (method === 'DELETE' && subjectMatch) {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.subjects.findIndex((s) => s.id === subjectMatch[1]);
    if (idx === -1) throw new Error('Matière introuvable.');
    const subject = db.subjects[idx];
    const subjectSite = subject.siteId || 'site-1';
    assertActorScope(actor, subjectSite, subject.cycle);
    if (db.grades.some((g) => g.subjectId === subject.id)) {
      throw new Error('Suppression impossible : des notes sont déjà enregistrées pour cette matière.');
    }
    db.subjects.splice(idx, 1);
    addAuditLog(
      db,
      actor,
      'Suppression matière',
      'Matière',
      subject.code,
      `${subject.name} (${subject.cycle} · ${subject.program}) supprimée.`,
      subjectSite
    );
    await saveLocalDatabase(db);
    return { ok: true } as T;
  }

  const togglePeriodMatch = path.match(/^\/api\/periods\/([^/]+)\/toggle-lock$/);
  if (method === 'POST' && togglePeriodMatch) {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const period = db.periods.find((p) => p.id === togglePeriodMatch[1]);
    if (!period) throw new Error('Période introuvable.');
    const periodSite = period.siteId || 'site-1';
    assertActorScope(actor, periodSite, null);
    period.status = period.status === 'ouvert' ? 'verrouille' : 'ouvert';
    if (period.status === 'verrouille') {
      period.validatedAt = new Date().toISOString();
      period.validatedBy = actor.fullName;
      for (const cls of db.classes) {
        if ((cls.siteId || 'site-1') === periodSite) {
          recalculateClassBulletins(db, cls.id, period.id);
        }
      }
    }
    addAuditLog(
      db,
      actor,
      period.status === 'verrouille' ? 'Verrouillage période' : 'Déverrouillage période',
      'Période',
      period.id,
      `${period.label} passé au statut "${period.status}".`,
      periodSite
    );
    await saveLocalDatabase(db);
    return { period } as T;
  }

  if (method === 'POST' && path === '/api/grades') {
    const actor = assertRole(db, session, ['enseignant', 'secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const { studentId, subjectId, periodId, values, teacherAppreciation, overrideReason } =
      parseBody<{
        studentId: string;
        subjectId: string;
        periodId: string;
        values: number[];
        teacherAppreciation?: string;
        overrideReason?: string;
      }>(options);
    const student = db.students.find((s) => s.id === studentId);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    const subject = db.subjects.find((sub) => sub.id === subjectId);
    if (!subject) throw new Error('Matière introuvable.');
    const period = db.periods.find((p) => p.id === periodId);
    if (!period) throw new Error('Période introuvable.');
    const cleanValues = (values || []).map(Number).filter((v) => !Number.isNaN(v));
    if (cleanValues.length === 0) throw new Error('Au moins une note valide est requise.');
    for (const v of cleanValues) {
      if (v < 0 || v > 20) {
        throw new Error(`Note hors barème (${v}). Les notes doivent être comprises entre 0 et 20.`);
      }
    }
    if (period.status === 'verrouille' && !overrideReason?.trim()) {
      throw new Error(
        'Période verrouillée : un motif de correction est obligatoire pour la traçabilité (RG-08).'
      );
    }

    const avg =
      Math.round((cleanValues.reduce((a, b) => a + b, 0) / cleanValues.length) * 100) / 100;
    const existingIdx = db.grades.findIndex(
      (g) => g.studentId === studentId && g.subjectId === subjectId && g.periodId === periodId
    );
    const oldAvg = existingIdx >= 0 ? db.grades[existingIdx].average : null;
    const now = new Date().toISOString();

    const record: Grade = {
      id: existingIdx >= 0 ? db.grades[existingIdx].id : `grd-${Date.now()}`,
      studentId,
      subjectId,
      periodId,
      values: cleanValues,
      average: avg,
      teacherAppreciation: (teacherAppreciation || '').trim(),
      updatedAt: now,
      updatedBy: actor.fullName,
      validationStatus: 'en_attente',
      submittedAt: now,
      submittedBy: actor.fullName,
      validatedAt: null,
      validatedBy: null,
      rejectionReason: null,
    };

    if (existingIdx >= 0) db.grades[existingIdx] = record;
    else db.grades.push(record);

    if (student.classId) {
      recalculateClassBulletins(db, student.classId, periodId);
    }
    if (period.status === 'verrouille') {
      addAuditLog(
        db,
        actor,
        'Correction note après verrouillage',
        'Note',
        record.id,
        `${student.firstName} ${student.lastName} · ${subject.name} (${period.label}) : ${oldAvg ?? '—'} -> ${avg}/20. Motif : ${overrideReason}`
      );
    } else {
      addAuditLog(
        db,
        actor,
        'Enregistrement note (en attente)',
        'Note',
        record.id,
        `${student.firstName} ${student.lastName} · ${subject.name} (${period.label}) : ${avg}/20 — En attente de validation Scolarité.`
      );
    }
    await saveLocalDatabase(db);
    return { grade: record } as T;
  }

  if (method === 'POST' && path === '/api/grades/batch') {
    const actor = assertRole(db, session, ['enseignant', 'secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const { periodId, entries, overrideReason } = parseBody<{
      periodId: string;
      overrideReason?: string;
      entries: Array<{
        studentId: string;
        subjectId: string;
        values: number[];
        teacherAppreciation?: string;
        overrideReason?: string;
      }>;
    }>(options);
    const period = db.periods.find((p) => p.id === periodId);
    if (!period) throw new Error('Période introuvable.');
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('Aucune note valide à enregistrer.');
    }

    const validatedEntries: Array<{
      studentId: string;
      subjectId: string;
      cleanValues: number[];
      teacherAppreciation: string;
      reason: string;
    }> = [];

    for (const item of entries) {
      const stuCheck = db.students.find((s) => s.id === item.studentId);
      if (stuCheck) assertActorScope(actor, stuCheck.siteId || 'site-1', stuCheck.cycle);
      const cleanValues = (item.values || []).map(Number).filter((v) => !Number.isNaN(v));
      if (cleanValues.length === 0) continue;
      for (const v of cleanValues) {
        if (v < 0 || v > 20) {
          throw new Error(
            `Note hors barème (${v}). Toutes les notes doivent être comprises entre 0 et 20.`
          );
        }
      }
      const reason = (item.overrideReason || overrideReason || '').trim();
      if (period.status === 'verrouille' && !reason) {
        throw new Error(
          'Période verrouillée : un motif de correction est obligatoire pour l’enregistrement groupé (RG-08).'
        );
      }
      validatedEntries.push({
        studentId: item.studentId,
        subjectId: item.subjectId,
        cleanValues,
        teacherAppreciation: (item.teacherAppreciation || '').trim(),
        reason,
      });
    }

    if (validatedEntries.length === 0) {
      throw new Error('Saisissez au moins une note valide entre 0 et 20.');
    }

    const savedGrades: Grade[] = [];
    const impactedClassIds = new Set<string>();
    const now = new Date().toISOString();

    for (let i = 0; i < validatedEntries.length; i++) {
      const entry = validatedEntries[i];
      const avg =
        Math.round(
          (entry.cleanValues.reduce((a, b) => a + b, 0) / entry.cleanValues.length) * 100
        ) / 100;
      const existingIdx = db.grades.findIndex(
        (g) =>
          g.studentId === entry.studentId &&
          g.subjectId === entry.subjectId &&
          g.periodId === periodId
      );
      const oldAvg = existingIdx >= 0 ? db.grades[existingIdx].average : null;
      const record: Grade = {
        id: existingIdx >= 0 ? db.grades[existingIdx].id : `grd-${Date.now()}-${i}`,
        studentId: entry.studentId,
        subjectId: entry.subjectId,
        periodId,
        values: entry.cleanValues,
        average: avg,
        teacherAppreciation: entry.teacherAppreciation,
        updatedAt: now,
        updatedBy: actor.fullName,
        validationStatus: 'en_attente',
        submittedAt: now,
        submittedBy: actor.fullName,
        validatedAt: null,
        validatedBy: null,
        rejectionReason: null,
      };
      if (existingIdx >= 0) db.grades[existingIdx] = record;
      else db.grades.push(record);
      savedGrades.push(record);

      const stu = db.students.find((s) => s.id === entry.studentId);
      if (stu?.classId) impactedClassIds.add(stu.classId);

      if (period.status === 'verrouille') {
        const sub = db.subjects.find((s) => s.id === entry.subjectId);
        addAuditLog(
          db,
          actor,
          'Correction note après verrouillage',
          'Note',
          record.id,
          `${stu?.firstName} ${stu?.lastName} · ${sub?.name} (${period.label}) : ${oldAvg ?? '—'} -> ${avg}/20. Motif : ${entry.reason}`
        );
      }
    }

    for (const classId of impactedClassIds) {
      recalculateClassBulletins(db, classId, periodId);
    }

    addAuditLog(
      db,
      actor,
      'Enregistrement groupé de notes (en attente)',
      'Note',
      periodId,
      `${savedGrades.length} fiche(s) de notes enregistrée(s) pour la période ${period.label} — En attente de validation Scolarité.`
    );
    await saveLocalDatabase(db);
    return { savedCount: savedGrades.length, grades: savedGrades } as T;
  }

  if (method === 'POST' && path === '/api/grades/validate-batch') {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const { gradeIds, decision, reason } = parseBody<{
      gradeIds: string[];
      decision: 'valide' | 'rejete';
      reason?: string;
    }>(options);

    if (decision !== 'valide' && decision !== 'rejete') {
      throw new Error('Décision de validation invalide.');
    }
    if (!Array.isArray(gradeIds) || gradeIds.length === 0) {
      throw new Error('Aucune note sélectionnée pour la validation.');
    }
    const cleanReason = (reason || '').trim();
    if (decision === 'rejete' && !cleanReason) {
      throw new Error(
        'Veuillez préciser le motif du rejet afin que l’enseignant puisse corriger la note.'
      );
    }

    const idSet = new Set(gradeIds);
    const now = new Date().toISOString();
    const updatedGrades: Grade[] = [];
    const impactedPairs = new Set<string>();

    for (const grade of db.grades) {
      if (!idSet.has(grade.id)) continue;
      const stu = db.students.find((s) => s.id === grade.studentId);
      if (stu && !isWithinActorScope(actor, stu.siteId || 'site-1', stu.cycle)) continue;
      grade.validationStatus = decision;
      grade.validatedAt = now;
      grade.validatedBy = actor.fullName;
      grade.rejectionReason = decision === 'rejete' ? cleanReason : null;
      updatedGrades.push(grade);

      if (stu?.classId) {
        impactedPairs.add(`${stu.classId}::${grade.periodId}`);
      }
    }

    if (updatedGrades.length === 0) {
      throw new Error('Aucune note correspondante trouvée.');
    }

    for (const pair of impactedPairs) {
      const [classId, pId] = pair.split('::');
      recalculateClassBulletins(db, classId, pId);
    }

    addAuditLog(
      db,
      actor,
      decision === 'valide' ? 'Validation groupée des notes' : 'Rejet groupé de notes',
      'Note',
      'batch',
      `${updatedGrades.length} fiche(s) de notes ${decision === 'valide' ? 'validée(s)' : 'rejetée(s)'} par la Scolarité${decision === 'rejete' ? `. Motif : ${cleanReason}` : '.'}`
    );

    await saveLocalDatabase(db);
    return { updatedCount: updatedGrades.length, grades: updatedGrades } as T;
  }

  const validateGradeMatch = path.match(/^\/api\/grades\/([^/]+)\/validate$/);
  if (method === 'POST' && validateGradeMatch) {
    const actor = assertRole(db, session, ['scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const grade = db.grades.find((g) => g.id === validateGradeMatch[1]);
    if (!grade) throw new Error('Note introuvable.');
    const stuScope = db.students.find((s) => s.id === grade.studentId);
    if (stuScope) assertActorScope(actor, stuScope.siteId || 'site-1', stuScope.cycle);

    const { decision, reason } = parseBody<{
      decision: 'valide' | 'rejete';
      reason?: string;
    }>(options);

    if (decision !== 'valide' && decision !== 'rejete') {
      throw new Error('Décision de validation invalide.');
    }
    const cleanReason = (reason || '').trim();
    if (decision === 'rejete' && !cleanReason) {
      throw new Error(
        'Veuillez préciser le motif du rejet afin que l’enseignant puisse corriger la note.'
      );
    }

    const now = new Date().toISOString();
    grade.validationStatus = decision;
    grade.validatedAt = now;
    grade.validatedBy = actor.fullName;
    grade.rejectionReason = decision === 'rejete' ? cleanReason : null;

    const stu = db.students.find((s) => s.id === grade.studentId);
    const sub = db.subjects.find((s) => s.id === grade.subjectId);
    const period = db.periods.find((p) => p.id === grade.periodId);

    if (stu?.classId) {
      recalculateClassBulletins(db, stu.classId, grade.periodId);
    }

    addAuditLog(
      db,
      actor,
      decision === 'valide' ? 'Validation de note' : 'Rejet de note',
      'Note',
      grade.id,
      `${stu?.firstName || ''} ${stu?.lastName || ''} · ${sub?.name || ''} (${period?.label || grade.periodId}) : ${grade.average}/20 ${decision === 'valide' ? 'validée' : `rejetée — Motif : ${cleanReason}`}`
    );

    await saveLocalDatabase(db);
    return { grade } as T;
  }

  const deleteGradeMatch = path.match(/^\/api\/grades\/([^/]+)$/);
  if (method === 'DELETE' && deleteGradeMatch) {
    const actor = assertRole(db, session, ['enseignant', 'secretariat', 'scolarite', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.grades.findIndex((g) => g.id === deleteGradeMatch[1]);
    if (idx < 0) throw new Error('Note introuvable.');
    const existing = db.grades[idx];
    if (actor.role === 'enseignant' && (!existing.validationStatus || existing.validationStatus === 'valide')) {
      throw new Error('Impossible de supprimer une note déjà validée par la Scolarité.');
    }
    const period = db.periods.find((p) => p.id === existing.periodId);
    const { overrideReason } = parseBody<{ overrideReason?: string }>(options);
    const reason = (overrideReason || '').trim();
    if (period?.status === 'verrouille' && !reason) {
      throw new Error('Période verrouillée : un motif est obligatoire pour supprimer une note (RG-08).');
    }
    const stu = db.students.find((s) => s.id === existing.studentId);
    if (stu) assertActorScope(actor, stu.siteId || 'site-1', stu.cycle);
    const sub = db.subjects.find((s) => s.id === existing.subjectId);
    db.grades.splice(idx, 1);
    if (stu?.classId) {
      recalculateClassBulletins(db, stu.classId, existing.periodId);
    }
    addAuditLog(
      db,
      actor,
      'Suppression de note',
      'Note',
      existing.id,
      `Note supprimée pour ${stu?.firstName || ''} ${stu?.lastName || ''} · ${sub?.name || ''} (${period?.label || existing.periodId})${reason ? `. Motif : ${reason}` : ''}`
    );
    await saveLocalDatabase(db);
    return { deletedId: existing.id } as T;
  }

  if (method === 'POST' && path === '/api/bulletins/recalculate') {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const { classId, periodId } = parseBody<{ classId: string; periodId: string }>(options);
    const cls = db.classes.find((c) => c.id === classId);
    if (cls) assertActorScope(actor, cls.siteId || 'site-1', cls.cycle);
    const bulletins = recalculateClassBulletins(db, classId, periodId);
    addAuditLog(
      db,
      actor,
      'Calcul des bulletins',
      'Classe',
      classId,
      `Recalcul des moyennes, rangs et mentions pour la période ${periodId} (${bulletins.length} bulletins).`,
      cls?.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { bulletins } as T;
  }

  const deliveryMatch = path.match(/^\/api\/bulletins\/([^/]+)\/delivery$/);
  if (method === 'POST' && deliveryMatch) {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const bulletin = db.bulletins.find((b) => b.id === deliveryMatch[1]);
    if (!bulletin) throw new Error('Bulletin introuvable.');
    const stuCheck = db.students.find((s) => s.id === bulletin.studentId);
    if (stuCheck) assertActorScope(actor, stuCheck.siteId || 'site-1', stuCheck.cycle);
    const { deliveryStatus, receivedBy, appreciation } = parseBody<{
      deliveryStatus: 'a_editer' | 'valide' | 'imprime' | 'remis';
      receivedBy?: string;
      appreciation?: string;
    }>(options);
    const period = db.periods.find((p) => p.id === bulletin.periodId);
    if (deliveryStatus === 'remis' && period?.status !== 'verrouille') {
      throw new Error(
        'RG-06 : Un bulletin ne peut être remis qu’après validation et verrouillage de la période.'
      );
    }
    if (deliveryStatus === 'remis' && !receivedBy?.trim()) {
      throw new Error('Veuillez saisir le nom du parent ou tuteur ayant reçu le bulletin.');
    }
    bulletin.deliveryStatus = deliveryStatus;
    if (appreciation !== undefined) bulletin.appreciation = appreciation.trim();
    const now = new Date().toISOString();
    if (deliveryStatus === 'valide' && !bulletin.validatedAt) bulletin.validatedAt = now;
    if (deliveryStatus === 'imprime') bulletin.printedAt = now;
    if (deliveryStatus === 'remis') {
      bulletin.deliveredAt = now;
      bulletin.receivedBy = receivedBy!.trim();
    }
    const stu = db.students.find((s) => s.id === bulletin.studentId);
    addAuditLog(
      db,
      actor,
      `Statut bulletin : ${deliveryStatus}`,
      'Bulletin',
      bulletin.id,
      `Bulletin de ${stu?.firstName} ${stu?.lastName} marqué "${deliveryStatus}"${receivedBy ? ` (Remis à ${receivedBy})` : ''}.`
    );
    await saveLocalDatabase(db);
    return { bulletin } as T;
  }

  // --- SURVEILLANCE ---
  if (method === 'POST' && path === '/api/pointages/scan') {
    const actor = assertRole(db, session, ['surveillant', 'secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const { cardId, manualType, status, reason } = parseBody<{
      cardId: string;
      manualType?: 'entree' | 'sortie';
      status?: 'present' | 'retard' | 'absence';
      reason?: string;
    }>(options);
    const normalized = (cardId || '').trim().toUpperCase();
    const student = db.students.find(
      (s) => s.cardId.toUpperCase() === normalized || s.replacedCardIds.includes(normalized)
    );
    if (!student) {
      throw new Error(`Carte inconnue (${normalized}). Aucun élève enregistré avec cet identifiant.`);
    }
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    if (student.cardStatus !== 'active' || student.replacedCardIds.includes(normalized)) {
      throw new Error(
        `Alerte sécurité : la carte ${normalized} de ${student.firstName} ${student.lastName} est ${student.replacedCardIds.includes(normalized) ? 'remplacée/obsolète' : student.cardStatus}.`
      );
    }

    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const todayStudentLogs = db.attendanceLogs.filter(
      (a) => a.studentId === student.id && a.dateStr === dateStr
    );
    const lastLog = todayStudentLogs[todayStudentLogs.length - 1];
    const autoType: 'entree' | 'sortie' =
      lastLog && lastLog.type === 'entree' ? 'sortie' : 'entree';
    const finalType = manualType || autoType;
    const isLateDefault =
      finalType === 'entree' &&
      todayStudentLogs.length === 0 &&
      (now.getHours() > 7 || (now.getHours() === 7 && now.getMinutes() > 45));

    const entry: AttendanceLog = {
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      studentId: student.id,
      cardId: student.cardId,
      type: finalType,
      timestamp: now.toISOString(),
      dateStr,
      status: status || (isLateDefault ? 'retard' : 'present'),
      reason: (reason || '').trim(),
      recordedBy: actor.fullName,
      correctedBy: manualType && manualType !== autoType ? actor.fullName : null,
      correctedAt: manualType && manualType !== autoType ? now.toISOString() : null,
      offlineSynced: true,
    };
    db.attendanceLogs.push(entry);
    if (manualType && manualType !== autoType) {
      addAuditLog(
        db,
        actor,
        'Correction manuelle pointage',
        'Pointage',
        entry.id,
        `Sens forcé à "${finalType}" pour ${student.firstName} ${student.lastName}. Motif : ${reason || 'non précisé'}`,
        student.siteId || 'site-1'
      );
    }
    await saveLocalDatabase(db);
    return { log: entry, student } as T;
  }

  if (method === 'POST' && path === '/api/pointages/absence') {
    const actor = assertRole(db, session, ['surveillant', 'secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const { studentId, status, reason, dateStr } = parseBody<{
      studentId: string;
      status: 'absence' | 'retard';
      reason: string;
      dateStr?: string;
    }>(options);
    const student = db.students.find((s) => s.id === studentId);
    if (!student) throw new Error('Élève introuvable.');
    assertActorScope(actor, student.siteId || 'site-1', student.cycle);
    const now = new Date();
    const targetDate =
      dateStr ||
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const entry: AttendanceLog = {
      id: `att-${Date.now()}`,
      studentId: student.id,
      cardId: student.cardId,
      type: 'entree',
      timestamp: now.toISOString(),
      dateStr: targetDate,
      status,
      reason: (reason || '').trim(),
      recordedBy: actor.fullName,
      correctedBy: null,
      correctedAt: null,
      offlineSynced: true,
    };
    db.attendanceLogs.push(entry);
    addAuditLog(
      db,
      actor,
      `Signalement ${status}`,
      'Pointage',
      entry.id,
      `${student.firstName} ${student.lastName} (${targetDate}) : ${reason}`,
      student.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { log: entry } as T;
  }

  if (method === 'POST' && path === '/api/pointages/sync') {
    const actor = assertRole(db, session, ['surveillant', 'gestionnaire', 'directeur_unite', 'admin']);
    const { queuedLogs } = parseBody<{
      queuedLogs: Array<{
        cardId: string;
        type: 'entree' | 'sortie';
        timestamp: string;
        dateStr: string;
        status: 'present' | 'retard' | 'absence';
        reason: string;
      }>;
    }>(options);
    if (!Array.isArray(queuedLogs) || queuedLogs.length === 0) {
      throw new Error('Aucun pointage hors-ligne à synchroniser.');
    }
    let syncedCount = 0;
    for (const q of queuedLogs) {
      const stu = db.students.find(
        (s) => s.cardId.toUpperCase() === q.cardId.trim().toUpperCase()
      );
      if (!stu || stu.cardStatus !== 'active' || !isWithinActorScope(actor, stu.siteId || 'site-1', stu.cycle)) continue;
      db.attendanceLogs.push({
        id: `att-sync-${Date.now()}-${syncedCount}`,
        studentId: stu.id,
        cardId: stu.cardId,
        type: q.type,
        timestamp: q.timestamp,
        dateStr: q.dateStr,
        status: q.status || 'present',
        reason: q.reason || '',
        recordedBy: `${actor.fullName} (Mode hors-ligne)`,
        correctedBy: null,
        correctedAt: null,
        offlineSynced: true,
      });
      syncedCount += 1;
    }
    addAuditLog(
      db,
      actor,
      'Synchronisation hors-ligne guérite',
      'Pointage',
      'BATCH',
      `${syncedCount} pointage(s) enregistré(s) en mode dégradé synchronisé(s).`
    );
    await saveLocalDatabase(db);
    return { syncedCount } as T;
  }

  // --- ADMIN ---
  if (method === 'PUT' && path === '/api/admin/settings') {
    const actor = assertRole(db, session, ['admin']);
    const body = parseBody<Partial<SchoolDatabase['settings']>>(options);
    db.settings = { ...db.settings, ...body };
    addAuditLog(
      db,
      actor,
      'Modification paramètres système',
      'Système',
      'settings',
      'Paramètres généraux, seuils de mentions ou règles d’accès mis à jour.'
    );
    await saveLocalDatabase(db);
    return { settings: db.settings } as T;
  }

  if (method === 'POST' && path === '/api/admin/users') {
    const actor = assertRole(db, session, ['admin']);
    const { username, fullName, role, password, siteId, allowedUnits, poleTitle } =
      parseBody<Partial<UserAccount>>(options);
    if (!username || !fullName || !role || !password) {
      throw new Error('Tous les champs sont obligatoires.');
    }
    if (db.users.some((u) => u.username.toLowerCase() === username.trim().toLowerCase())) {
      throw new Error('Cet identifiant existe déjà.');
    }
    const resolvedSite: SiteId | 'all' =
      role === 'admin' || role === 'direction'
        ? siteId || 'all'
        : siteId === 'site-2'
          ? 'site-2'
          : 'site-1';
    const validUnits: TrainingUnit[] = Array.isArray(allowedUnits) && allowedUnits.length > 0
      ? allowedUnits.filter((u): u is TrainingUnit => ALL_TRAINING_UNITS.includes(u as TrainingUnit))
      : getDefaultScopeForRole(role).allowedUnits;
    const newUser: UserAccount = {
      id: `usr-${Date.now()}`,
      username: username.trim().toLowerCase(),
      fullName: fullName.trim(),
      role,
      password,
      active: true,
      lastLogin: null,
      siteId: resolvedSite,
      allowedUnits: validUnits,
      poleTitle: (poleTitle || '').trim() || undefined,
    };
    db.users.push(newUser);
    addAuditLog(
      db,
      actor,
      'Création compte utilisateur',
      'Utilisateur',
      newUser.username,
      `${newUser.fullName} (${newUser.role}) · ${resolvedSite} · Unités : ${validUnits.join(', ')}`,
      resolvedSite !== 'all' ? resolvedSite : undefined
    );
    await saveLocalDatabase(db);
    const { password: _p, ...safeUser } = newUser;
    return { user: safeUser } as T;
  }

  const updateUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (method === 'PUT' && updateUserMatch) {
    const actor = assertRole(db, session, ['admin']);
    const idx = db.users.findIndex((u) => u.id === updateUserMatch[1]);
    if (idx < 0) throw new Error('Utilisateur introuvable.');
    const existing = db.users[idx];
    const body = parseBody<Partial<UserAccount>>(options);
    const nextRole = body.role || existing.role;
    const nextSite: SiteId | 'all' =
      nextRole === 'admin' || nextRole === 'direction'
        ? body.siteId || 'all'
        : body.siteId === 'site-2'
          ? 'site-2'
          : body.siteId === 'site-1'
            ? 'site-1'
            : existing.siteId && existing.siteId !== 'all'
              ? existing.siteId
              : 'site-1';
    const nextUnits: TrainingUnit[] =
      Array.isArray(body.allowedUnits) && body.allowedUnits.length > 0
        ? body.allowedUnits.filter((u): u is TrainingUnit => ALL_TRAINING_UNITS.includes(u as TrainingUnit))
        : existing.allowedUnits || getDefaultScopeForRole(nextRole).allowedUnits;
    db.users[idx] = {
      ...existing,
      fullName: body.fullName !== undefined ? body.fullName.trim() : existing.fullName,
      role: nextRole,
      siteId: nextSite,
      allowedUnits: nextUnits,
      poleTitle: body.poleTitle !== undefined ? body.poleTitle.trim() : existing.poleTitle,
      password: body.password && body.password.trim() ? body.password.trim() : existing.password,
    };
    addAuditLog(
      db,
      actor,
      'Mise à jour périmètre compte',
      'Utilisateur',
      existing.username,
      `${db.users[idx].fullName} (${nextRole}) · ${nextSite} · Unités : ${nextUnits.join(', ')}`,
      nextSite !== 'all' ? nextSite : undefined
    );
    await saveLocalDatabase(db);
    const { password: _p, ...safeUser } = db.users[idx];
    return { user: safeUser } as T;
  }

  const updateSiteMatch = path.match(/^\/api\/admin\/sites\/([^/]+)$/);
  if (method === 'PUT' && updateSiteMatch) {
    const actor = assertRole(db, session, ['admin']);
    db.sites = db.sites && db.sites.length > 0 ? db.sites : getDefaultSites();
    const idx = db.sites.findIndex((s) => s.id === updateSiteMatch[1]);
    if (idx < 0) throw new Error('Site scolaire introuvable.');
    const body = parseBody<Partial<SchoolSite>>(options);
    const existing = db.sites[idx];
    db.sites[idx] = {
      ...existing,
      name: body.name !== undefined && body.name.trim() ? body.name.trim() : existing.name,
      code: body.code !== undefined && body.code.trim() ? body.code.trim().toUpperCase() : existing.code,
      shortName: body.shortName !== undefined && body.shortName.trim() ? body.shortName.trim() : existing.shortName,
      address: body.address !== undefined ? body.address.trim() : existing.address,
      phone: body.phone !== undefined ? body.phone.trim() : existing.phone,
      directorGeneralNote: body.directorGeneralNote !== undefined ? body.directorGeneralNote.trim() : existing.directorGeneralNote,
      active: typeof body.active === 'boolean' ? body.active : existing.active,
    };
    addAuditLog(
      db,
      actor,
      'Mise à jour site scolaire',
      'Site',
      existing.id,
      `${db.sites[idx].name} (${db.sites[idx].code}) mis à jour.`,
      existing.id
    );
    await saveLocalDatabase(db);
    return { site: db.sites[idx] } as T;
  }

  const toggleUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/toggle$/);
  if (method === 'POST' && toggleUserMatch) {
    const actor = assertRole(db, session, ['admin']);
    const target = db.users.find((u) => u.id === toggleUserMatch[1]);
    if (!target) throw new Error('Utilisateur introuvable.');
    if (target.id === actor.id) {
      throw new Error('Impossible de désactiver votre propre compte administrateur.');
    }
    target.active = !target.active;
    addAuditLog(
      db,
      actor,
      target.active ? 'Réactivation compte' : 'Désactivation compte',
      'Utilisateur',
      target.username,
      `${target.fullName} (${target.role})`
    );
    await saveLocalDatabase(db);
    const { password: _p, ...safeUser } = target;
    return { user: safeUser } as T;
  }

  if (method === 'GET' && path === '/api/admin/backup') {
    const actor = assertRole(db, session, ['admin']);
    db.settings.lastBackupAt = new Date().toISOString();
    addAuditLog(db, actor, 'Sauvegarde manuelle', 'Système', 'backup', 'Export complet de la base Jegama Scool.');
    await saveLocalDatabase(db);
    return db as T;
  }

  if (method === 'POST' && path === '/api/admin/restore') {
    const actor = assertRole(db, session, ['admin']);
    const payload = parseBody<SchoolDatabase>(options);
    if (!payload || !Array.isArray(payload.users) || !Array.isArray(payload.students) || !payload.settings) {
      throw new Error('Fichier de sauvegarde JSON invalide.');
    }
    const restored = hydrateDb(payload);
    addAuditLog(
      db,
      actor,
      'Restauration sauvegarde JSON',
      'Système',
      'restore',
      `Base restaurée (${restored.students.length} élève(s), ${restored.archivedYears.length} archive(s)).`
    );
    await saveLocalDatabase(restored);
    return { ok: true } as T;
  }

  if (method === 'POST' && path === '/api/admin/academic-years/create') {
    const actor = assertRole(db, session, ['admin']);
    const { newAcademicYear, archiveNotes, periodMode, resetTeacherLogs } = parseBody<{
      newAcademicYear?: string;
      archiveNotes?: string;
      periodMode?: 'Trimestres' | 'Séquences';
      resetTeacherLogs?: boolean;
    }>(options);
    const nextYear = (newAcademicYear || '').trim();
    if (!nextYear) {
      throw new Error('Veuillez indiquer le libellé de la nouvelle année académique (ex. 2027-2028).');
    }
    if (nextYear === db.settings.currentAcademicYear) {
      throw new Error(`L’année ${nextYear} est déjà l’année académique en cours.`);
    }
    const previousYear = db.settings.currentAcademicYear;
    const archive = buildAcademicYearArchive(db, actor, archiveNotes);
    db.archivedYears = db.archivedYears || [];
    db.archivedYears.unshift(archive);
    db.counters = db.counters || { cardSeq: 8, receiptSeq: 6 };
    db.counters.archivesSeeded = true;
    const nextMode = periodMode || db.settings.periodMode;
    db.settings.currentAcademicYear = nextYear;
    db.settings.periodMode = nextMode;
    db.periods = createPeriodsForYear(nextYear, nextMode);
    db.students = db.students.map((stu) =>
      stu.status !== 'archive' ? { ...stu, status: 'archive', classId: null } : stu
    );
    db.grades = [];
    db.bulletins = [];
    db.payments = [];
    db.paymentNotifications = [];
    db.attendanceLogs = [];
    if (resetTeacherLogs) {
      db.teacherHourLogs = [];
      db.teacherPayslips = [];
    }
    addAuditLog(
      db,
      actor,
      'Clôture & Nouvelle année académique',
      'Année académique',
      nextYear,
      `Année ${previousYear} archivée (${archive.summary.totalStudents} élève(s)). Ouverture de l’année académique ${nextYear}.`
    );
    await saveLocalDatabase(db);
    return { archive, settings: db.settings } as T;
  }

  if (method === 'POST' && path === '/api/admin/archives/import-excel') {
    const actor = assertRole(db, session, ['admin', 'secretariat', 'caisse', 'scolarite', 'gestionnaire', 'directeur_unite']);
    const { academicYear, sourceFileName, notes, records, teacherRecords, mergeIntoArchiveId } =
      parseBody<{
        academicYear?: string;
        sourceFileName?: string;
        notes?: string;
        records?: ArchivedStudentRecord[];
        teacherRecords?: ArchivedTeacherRecord[];
        mergeIntoArchiveId?: string;
      }>(options);
    const cleanYear = (academicYear || '').trim();
    if (!cleanYear && !mergeIntoArchiveId) {
      throw new Error('Veuillez indiquer l’année académique correspondante (ex. 2025-2026).');
    }
    const hasStudents = Array.isArray(records) && records.length > 0;
    const hasTeachers = Array.isArray(teacherRecords) && teacherRecords.length > 0;
    if (!hasStudents && !hasTeachers) {
      throw new Error('Aucune ligne élève ou enseignant valide trouvée dans le fichier Excel.');
    }

    const targetYearForIds = cleanYear || '2025-2026';

    const sanitizedRecords: ArchivedStudentRecord[] = (records || []).map((r, index) => {
      const expected = Number(r.totalExpectedFcfa) || 0;
      const paid = Number(r.totalPaidFcfa) || 0;
      const remaining =
        r.balanceRemainingFcfa !== undefined && r.balanceRemainingFcfa !== null
          ? Number(r.balanceRemainingFcfa) || 0
          : Math.max(0, expected - paid);
      const avg =
        r.generalAverage !== null &&
        r.generalAverage !== undefined &&
        !Number.isNaN(Number(r.generalAverage))
          ? Math.round(Number(r.generalAverage) * 100) / 100
          : null;
      return {
        cardId: (r.cardId || `ARC-${targetYearForIds.slice(2, 4)}-${String(index + 1).padStart(4, '0')}`).trim(),
        fullName: (r.fullName || `Élève ${index + 1}`).trim(),
        gender: (r.gender || '—').trim(),
        cycle: (r.cycle || '—').trim(),
        program: (r.program || 'Congolais').trim(),
        className: (r.className || '—').trim(),
        parentName: (r.parentName || '—').trim(),
        parentPhone: (r.parentPhone || '—').trim(),
        totalExpectedFcfa: expected,
        totalPaidFcfa: paid,
        balanceRemainingFcfa: remaining,
        generalAverage: avg,
        rank: r.rank !== null && r.rank !== undefined && !Number.isNaN(Number(r.rank)) ? Number(r.rank) : null,
        mention: (r.mention || '—').trim(),
        absencesCount: Number(r.absencesCount) || 0,
        latesCount: Number(r.latesCount) || 0,
      };
    });

    const sanitizedTeachers: ArchivedTeacherRecord[] = (teacherRecords || []).map((t, index) => {
      const hourlyRateFcfa = Number(t.hourlyRateFcfa) || 0;
      const totalHours = Number(t.totalHours) || 0;
      const totalPaidFcfa =
        t.totalPaidFcfa !== undefined && t.totalPaidFcfa !== null
          ? Number(t.totalPaidFcfa) || 0
          : Math.round(hourlyRateFcfa * totalHours);
      return {
        matricule: (t.matricule || `ENS-ARC-${String(index + 1).padStart(3, '0')}`).trim(),
        fullName: (t.fullName || `Enseignant ${index + 1}`).trim(),
        specialty: (t.specialty || '—').trim(),
        contractType: (t.contractType || 'Permanent').trim(),
        cycles: (t.cycles || '—').trim(),
        hourlyRateFcfa,
        totalHours,
        totalPaidFcfa,
      };
    });

    db.archivedYears = db.archivedYears || [];
    db.counters = db.counters || { cardSeq: 8, receiptSeq: 6 };
    db.counters.archivesSeeded = true;

    const existingArchive = mergeIntoArchiveId
      ? db.archivedYears.find((a) => a.id === mergeIntoArchiveId)
      : undefined;

    if (mergeIntoArchiveId && !existingArchive) {
      throw new Error('Archive cible introuvable pour la fusion Excel.');
    }

    if (existingArchive) {
      const mergedRecords = [...existingArchive.records];
      for (const incoming of sanitizedRecords) {
        const idx = mergedRecords.findIndex(
          (r) =>
            r.cardId.toLowerCase() === incoming.cardId.toLowerCase() ||
            (r.fullName.toLowerCase() === incoming.fullName.toLowerCase() &&
              r.className.toLowerCase() === incoming.className.toLowerCase())
        );
        if (idx >= 0) mergedRecords[idx] = incoming;
        else mergedRecords.push(incoming);
      }

      const mergedTeachers = [...(existingArchive.teacherRecords || [])];
      for (const incomingT of sanitizedTeachers) {
        const idx = mergedTeachers.findIndex(
          (t) =>
            t.matricule.toLowerCase() === incomingT.matricule.toLowerCase() ||
            t.fullName.toLowerCase() === incomingT.fullName.toLowerCase()
        );
        if (idx >= 0) mergedTeachers[idx] = incomingT;
        else mergedTeachers.push(incomingT);
      }

      const totalExpectedFcfa = mergedRecords.reduce((s, r) => s + r.totalExpectedFcfa, 0);
      const totalCollectedFcfa = mergedRecords.reduce((s, r) => s + r.totalPaidFcfa, 0);
      const avgRows = mergedRecords.filter((r) => r.generalAverage !== null);
      const averageScore =
        avgRows.length > 0
          ? Math.round((avgRows.reduce((s, r) => s + (r.generalAverage || 0), 0) / avgRows.length) * 100) / 100
          : null;
      const totalTeacherHours =
        Math.round(mergedTeachers.reduce((s, t) => s + t.totalHours, 0) * 100) / 100;
      const totalPayrollFcfa = mergedTeachers.reduce((s, t) => s + t.totalPaidFcfa, 0);

      existingArchive.records = mergedRecords;
      existingArchive.teacherRecords = mergedTeachers;
      existingArchive.archivedAt = new Date().toISOString();
      existingArchive.archivedBy = actor.fullName;
      if (notes?.trim()) {
        existingArchive.notes = existingArchive.notes
          ? `${existingArchive.notes} · ${notes.trim()}`
          : notes.trim();
      }
      existingArchive.summary = {
        totalStudents: mergedRecords.length,
        totalExpectedFcfa,
        totalCollectedFcfa,
        bulletinsCount: avgRows.length,
        averageScore,
        attendanceLogsCount: mergedRecords.reduce((s, r) => s + r.absencesCount + r.latesCount, 0),
        totalTeachers: mergedTeachers.length,
        totalTeacherHours,
        totalPayrollFcfa,
      };

      addAuditLog(
        db,
        actor,
        'Complément archive Excel',
        'Archive',
        existingArchive.academicYear,
        `Archive ${existingArchive.academicYear} complétée depuis "${sourceFileName || 'import.xlsx'}" (+${sanitizedRecords.length} élève(s), +${sanitizedTeachers.length} enseignant(s)).`
      );
      await saveLocalDatabase(db);
      return { archive: existingArchive } as T;
    }

    const totalExpectedFcfa = sanitizedRecords.reduce((s, r) => s + r.totalExpectedFcfa, 0);
    const totalCollectedFcfa = sanitizedRecords.reduce((s, r) => s + r.totalPaidFcfa, 0);
    const avgRows = sanitizedRecords.filter((r) => r.generalAverage !== null);
    const averageScore =
      avgRows.length > 0
        ? Math.round((avgRows.reduce((s, r) => s + (r.generalAverage || 0), 0) / avgRows.length) * 100) / 100
        : null;
    const totalTeacherHours =
      Math.round(sanitizedTeachers.reduce((s, t) => s + t.totalHours, 0) * 100) / 100;
    const totalPayrollFcfa = sanitizedTeachers.reduce((s, t) => s + t.totalPaidFcfa, 0);

    const archive: AcademicYearArchive = {
      id: `arch-xls-${Date.now()}`,
      academicYear: cleanYear,
      archivedAt: new Date().toISOString(),
      archivedBy: actor.fullName,
      source: 'import_excel',
      sourceFileName: sourceFileName || 'import.xlsx',
      notes: notes?.trim() || 'Archive importée depuis un fichier Excel.',
      summary: {
        totalStudents: sanitizedRecords.length,
        totalExpectedFcfa,
        totalCollectedFcfa,
        bulletinsCount: avgRows.length,
        averageScore,
        attendanceLogsCount: sanitizedRecords.reduce((s, r) => s + r.absencesCount + r.latesCount, 0),
        totalTeachers: sanitizedTeachers.length,
        totalTeacherHours,
        totalPayrollFcfa,
      },
      records: sanitizedRecords,
      teacherRecords: sanitizedTeachers,
    };

    db.archivedYears.unshift(archive);
    addAuditLog(
      db,
      actor,
      'Importation archive Excel',
      'Archive',
      cleanYear,
      `Archive ${cleanYear} importée depuis "${archive.sourceFileName}" (${sanitizedRecords.length} élève(s), ${sanitizedTeachers.length} enseignant(s)).`
    );
    await saveLocalDatabase(db);
    return { archive } as T;
  }

  if (method === 'POST' && path === '/api/admin/archives/manual') {
    const actor = assertRole(db, session, ['admin', 'secretariat', 'caisse', 'scolarite', 'gestionnaire', 'directeur_unite']);
    const {
      academicYear,
      notes,
      records,
      teacherRecords,
      summaryOverrides,
    } = parseBody<{
      academicYear?: string;
      notes?: string;
      records?: ArchivedStudentRecord[];
      teacherRecords?: ArchivedTeacherRecord[];
      summaryOverrides?: {
        totalStudents?: number;
        totalExpectedFcfa?: number;
        totalCollectedFcfa?: number;
        averageScore?: number | null;
        totalTeachers?: number;
        totalPayrollFcfa?: number;
      };
    }>(options);

    const cleanYear = (academicYear || '').trim();
    if (!cleanYear) {
      throw new Error('Veuillez indiquer l’année académique à archiver (ex. 2023-2024).');
    }

    const sanitizedRecords: ArchivedStudentRecord[] = (records || [])
      .filter((r) => (r.fullName || '').trim().length > 0)
      .map((r, index) => {
        const expected = Number(r.totalExpectedFcfa) || 0;
        const paid = Number(r.totalPaidFcfa) || 0;
        const remaining =
          r.balanceRemainingFcfa !== undefined && r.balanceRemainingFcfa !== null
            ? Number(r.balanceRemainingFcfa) || 0
            : Math.max(0, expected - paid);
        const avg =
          r.generalAverage !== null && r.generalAverage !== undefined && !Number.isNaN(Number(r.generalAverage))
            ? Math.round(Number(r.generalAverage) * 100) / 100
            : null;
        return {
          cardId: (r.cardId || `ARC-${cleanYear.slice(2, 4)}-${String(index + 1).padStart(4, '0')}`).trim(),
          fullName: r.fullName.trim(),
          gender: (r.gender || '—').trim(),
          cycle: (r.cycle || '—').trim(),
          program: (r.program || 'Congolais').trim(),
          className: (r.className || '—').trim(),
          parentName: (r.parentName || '—').trim(),
          parentPhone: (r.parentPhone || '—').trim(),
          totalExpectedFcfa: expected,
          totalPaidFcfa: paid,
          balanceRemainingFcfa: remaining,
          generalAverage: avg,
          rank: r.rank !== null && r.rank !== undefined && !Number.isNaN(Number(r.rank)) ? Number(r.rank) : null,
          mention: (r.mention || '—').trim(),
          absencesCount: Number(r.absencesCount) || 0,
          latesCount: Number(r.latesCount) || 0,
        };
      });

    const sanitizedTeachers: ArchivedTeacherRecord[] = (teacherRecords || [])
      .filter((t) => (t.fullName || '').trim().length > 0)
      .map((t, index) => {
        const hourlyRateFcfa = Number(t.hourlyRateFcfa) || 0;
        const totalHours = Number(t.totalHours) || 0;
        const totalPaidFcfa =
          t.totalPaidFcfa !== undefined && t.totalPaidFcfa !== null
            ? Number(t.totalPaidFcfa) || 0
            : Math.round(hourlyRateFcfa * totalHours);
        return {
          matricule: (t.matricule || `ENS-ARC-${String(index + 1).padStart(3, '0')}`).trim(),
          fullName: t.fullName.trim(),
          specialty: (t.specialty || '—').trim(),
          contractType: (t.contractType || 'Permanent').trim(),
          cycles: (t.cycles || '—').trim(),
          hourlyRateFcfa,
          totalHours,
          totalPaidFcfa,
        };
      });

    const avgRows = sanitizedRecords.filter((r) => r.generalAverage !== null);
    const computedAvg =
      avgRows.length > 0
        ? Math.round((avgRows.reduce((s, r) => s + (r.generalAverage || 0), 0) / avgRows.length) * 100) / 100
        : null;

    const totalStudents =
      sanitizedRecords.length > 0
        ? sanitizedRecords.length
        : Math.max(0, Number(summaryOverrides?.totalStudents) || 0);
    const totalExpectedFcfa =
      sanitizedRecords.length > 0
        ? sanitizedRecords.reduce((s, r) => s + r.totalExpectedFcfa, 0)
        : Math.max(0, Number(summaryOverrides?.totalExpectedFcfa) || 0);
    const totalCollectedFcfa =
      sanitizedRecords.length > 0
        ? sanitizedRecords.reduce((s, r) => s + r.totalPaidFcfa, 0)
        : Math.max(0, Number(summaryOverrides?.totalCollectedFcfa) || 0);
    const averageScore =
      computedAvg !== null
        ? computedAvg
        : summaryOverrides?.averageScore !== null &&
            summaryOverrides?.averageScore !== undefined &&
            !Number.isNaN(Number(summaryOverrides.averageScore))
          ? Math.round(Number(summaryOverrides.averageScore) * 100) / 100
          : null;
    const totalTeachers =
      sanitizedTeachers.length > 0
        ? sanitizedTeachers.length
        : Math.max(0, Number(summaryOverrides?.totalTeachers) || 0);
    const totalTeacherHours =
      Math.round(sanitizedTeachers.reduce((s, t) => s + t.totalHours, 0) * 100) / 100;
    const totalPayrollFcfa =
      sanitizedTeachers.length > 0
        ? sanitizedTeachers.reduce((s, t) => s + t.totalPaidFcfa, 0)
        : Math.max(0, Number(summaryOverrides?.totalPayrollFcfa) || 0);

    if (
      totalStudents === 0 &&
      totalCollectedFcfa === 0 &&
      totalTeachers === 0 &&
      totalPayrollFcfa === 0 &&
      !(notes || '').trim()
    ) {
      throw new Error(
        'Veuillez saisir au moins un dossier élève, enseignant ou un bilan chiffré pour archiver cette année.'
      );
    }

    const archive: AcademicYearArchive = {
      id: `arch-man-${Date.now()}`,
      academicYear: cleanYear,
      archivedAt: new Date().toISOString(),
      archivedBy: actor.fullName,
      source: 'manuel',
      notes: notes?.trim() || 'Archive d’année antérieure enregistrée manuellement.',
      summary: {
        totalStudents,
        totalExpectedFcfa,
        totalCollectedFcfa,
        bulletinsCount: avgRows.length || totalStudents,
        averageScore,
        attendanceLogsCount: sanitizedRecords.reduce((s, r) => s + r.absencesCount + r.latesCount, 0),
        totalTeachers,
        totalTeacherHours,
        totalPayrollFcfa,
      },
      records: sanitizedRecords,
      teacherRecords: sanitizedTeachers,
    };

    db.archivedYears = db.archivedYears || [];
    db.archivedYears.unshift(archive);
    db.counters = db.counters || { cardSeq: 8, receiptSeq: 6 };
    db.counters.archivesSeeded = true;
    addAuditLog(
      db,
      actor,
      'Archivage manuel année antérieure',
      'Archive',
      cleanYear,
      `Archive ${cleanYear} enregistrée (${totalStudents} élève(s), ${totalTeachers} enseignant(s)).`
    );
    await saveLocalDatabase(db);
    return { archive } as T;
  }

  const deleteArchiveMatch = path.match(/^\/api\/admin\/archives\/([^/]+)$/);
  if (method === 'DELETE' && deleteArchiveMatch) {
    const actor = assertRole(db, session, ['admin']);
    db.archivedYears = db.archivedYears || [];
    const target = db.archivedYears.find((a) => a.id === deleteArchiveMatch[1]);
    if (!target) throw new Error('Archive introuvable.');
    db.archivedYears = db.archivedYears.filter((a) => a.id !== deleteArchiveMatch[1]);
    addAuditLog(
      db,
      actor,
      'Suppression archive',
      'Archive',
      target.academicYear,
      `Archive ${target.academicYear} (${target.source}) supprimée.`
    );
    await saveLocalDatabase(db);
    return { ok: true } as T;
  }

  // --- CORPS ENSEIGNANTS ---
  if (method === 'POST' && path === '/api/teachers') {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<Partial<Teacher>>(options);
    if (!body.firstName?.trim() || !body.lastName?.trim() || !body.specialty?.trim()) {
      throw new Error('Prénom, nom et spécialité sont obligatoires.');
    }
    const targetSiteId = resolveTargetSiteId(actor, body.siteId);
    const cycles: Teacher['cycles'] =
      Array.isArray(body.cycles) && body.cycles.length > 0
        ? body.cycles.map((c) => normalizeSchoolCycle(c))
        : ['Collège'];
    if (!cycles.some((c) => isWithinActorScope(actor, targetSiteId, c))) {
      throw new Error('Accès refusé : action hors de votre site ou unité de formation autorisée.');
    }
    db.counters.teacherSeq = (db.counters.teacherSeq || db.teachers.length) + 1;
    const matricule = `ENS-26-${String(db.counters.teacherSeq).padStart(3, '0')}`;
    const teacher: Teacher = {
      id: `tch-${Date.now()}`,
      siteId: targetSiteId,
      matricule,
      firstName: body.firstName.trim(),
      lastName: body.lastName.trim().toUpperCase(),
      gender: body.gender === 'F' ? 'F' : 'M',
      phone: (body.phone || '').trim(),
      email: (body.email || '').trim(),
      address: (body.address || 'Pointe-Noire').trim(),
      photoUrl: body.photoUrl || '',
      specialty: body.specialty.trim(),
      diploma: (body.diploma || 'Licence / Master').trim(),
      cycles,
      programs: Array.isArray(body.programs) && body.programs.length > 0 ? body.programs : ['Congolais'],
      contractType: body.contractType || 'Permanent',
      hourlyRateFcfa: Math.max(0, Number(body.hourlyRateFcfa) || 5500),
      weeklyHoursQuota: Math.max(0, Number(body.weeklyHoursQuota) || 18),
      baseBonusFcfa: Math.max(0, Number(body.baseBonusFcfa) || 0),
      cnssRatePercent: Math.max(0, Number(body.cnssRatePercent ?? 0) || 0),
      hireDate: body.hireDate || new Date().toISOString().slice(0, 10),
      bankOrMobileAccount: (body.bankOrMobileAccount || 'Caisse établissement').trim(),
      status: body.status || 'actif',
    };
    db.teachers.unshift(teacher);
    addAuditLog(
      db,
      actor,
      'Ajout enseignant',
      'Corps enseignants',
      teacher.matricule,
      `${teacher.firstName} ${teacher.lastName} · ${teacher.specialty} (${teacher.hourlyRateFcfa} FCFA/h)`,
      targetSiteId
    );
    await saveLocalDatabase(db);
    return { teacher } as T;
  }

  const teacherMatch = path.match(/^\/api\/teachers\/([^/]+)$/);
  if (method === 'PUT' && teacherMatch) {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.teachers.findIndex((t) => t.id === teacherMatch[1]);
    if (idx < 0) throw new Error('Enseignant introuvable.');
    const existing = db.teachers[idx];
    assertActorScope(actor, existing.siteId || 'site-1', null);
    const updates = parseBody<Partial<Teacher>>(options);
    db.teachers[idx] = {
      ...existing,
      firstName: updates.firstName !== undefined ? updates.firstName.trim() : existing.firstName,
      lastName: updates.lastName !== undefined ? updates.lastName.trim().toUpperCase() : existing.lastName,
      gender: updates.gender ?? existing.gender,
      phone: updates.phone !== undefined ? updates.phone.trim() : existing.phone,
      email: updates.email !== undefined ? updates.email.trim() : existing.email,
      address: updates.address !== undefined ? updates.address.trim() : existing.address,
      photoUrl: updates.photoUrl !== undefined ? updates.photoUrl : existing.photoUrl,
      specialty: updates.specialty !== undefined ? updates.specialty.trim() : existing.specialty,
      diploma: updates.diploma !== undefined ? updates.diploma.trim() : existing.diploma,
      cycles: Array.isArray(updates.cycles) && updates.cycles.length > 0 ? updates.cycles : existing.cycles,
      programs: Array.isArray(updates.programs) && updates.programs.length > 0 ? updates.programs : existing.programs,
      contractType: updates.contractType ?? existing.contractType,
      hourlyRateFcfa: updates.hourlyRateFcfa !== undefined ? Math.max(0, Number(updates.hourlyRateFcfa)) : existing.hourlyRateFcfa,
      weeklyHoursQuota: updates.weeklyHoursQuota !== undefined ? Math.max(0, Number(updates.weeklyHoursQuota)) : existing.weeklyHoursQuota,
      baseBonusFcfa: updates.baseBonusFcfa !== undefined ? Math.max(0, Number(updates.baseBonusFcfa)) : existing.baseBonusFcfa,
      cnssRatePercent: updates.cnssRatePercent !== undefined ? Math.max(0, Number(updates.cnssRatePercent)) : existing.cnssRatePercent,
      hireDate: updates.hireDate ?? existing.hireDate,
      bankOrMobileAccount: updates.bankOrMobileAccount !== undefined ? updates.bankOrMobileAccount.trim() : existing.bankOrMobileAccount,
      status: updates.status ?? existing.status,
    };
    addAuditLog(
      db,
      actor,
      'Mise à jour fiche enseignant',
      'Corps enseignants',
      existing.matricule,
      `${db.teachers[idx].firstName} ${db.teachers[idx].lastName} · Taux ${db.teachers[idx].hourlyRateFcfa} FCFA/h`,
      existing.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { teacher: db.teachers[idx] } as T;
  }

  if (method === 'DELETE' && teacherMatch) {
    const actor = assertRole(db, session, ['secretariat', 'gestionnaire', 'directeur_unite', 'admin']);
    const target = db.teachers.find((t) => t.id === teacherMatch[1]);
    if (!target) throw new Error('Enseignant introuvable.');
    assertActorScope(actor, target.siteId || 'site-1', null);
    db.teachers = db.teachers.filter((t) => t.id !== teacherMatch[1]);
    addAuditLog(
      db,
      actor,
      'Suppression fiche enseignant',
      'Corps enseignants',
      target.matricule,
      `${target.firstName} ${target.lastName} supprimé du répertoire actif.`,
      target.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { ok: true } as T;
  }

  const hourlyRateMatch = path.match(/^\/api\/hourly-rates\/([^/]+)$/);
  if (method === 'PUT' && hourlyRateMatch) {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const idx = db.hourlyRates.findIndex((r) => r.id === hourlyRateMatch[1]);
    if (idx < 0) throw new Error('Barème horaire introuvable.');
    const existingRate = db.hourlyRates[idx];
    const rateSite = existingRate.siteId || 'site-1';
    assertActorScope(actor, rateSite, existingRate.cycle);
    const {
      baseHourlyRateFcfa,
      overtimeHourlyRateFcfa,
      headTeacherMonthlyBonusFcfa,
      applyToMatchingTeachers,
    } = parseBody<Partial<CycleHourlyRate> & { applyToMatchingTeachers?: boolean }>(options);
    const updated: CycleHourlyRate = {
      ...existingRate,
      baseHourlyRateFcfa:
        baseHourlyRateFcfa !== undefined
          ? Math.max(0, Number(baseHourlyRateFcfa))
          : existingRate.baseHourlyRateFcfa,
      overtimeHourlyRateFcfa:
        overtimeHourlyRateFcfa !== undefined
          ? Math.max(0, Number(overtimeHourlyRateFcfa))
          : existingRate.overtimeHourlyRateFcfa,
      headTeacherMonthlyBonusFcfa:
        headTeacherMonthlyBonusFcfa !== undefined
          ? Math.max(0, Number(headTeacherMonthlyBonusFcfa))
          : existingRate.headTeacherMonthlyBonusFcfa,
    };
    db.hourlyRates[idx] = updated;

    let syncedTeachersCount = 0;
    if (applyToMatchingTeachers) {
      db.teachers = db.teachers.map((t) => {
        if ((t.siteId || 'site-1') === rateSite && t.cycles.includes(updated.cycle) && t.programs.includes(updated.program)) {
          syncedTeachersCount += 1;
          return { ...t, hourlyRateFcfa: updated.baseHourlyRateFcfa };
        }
        return t;
      });
    }
    addAuditLog(
      db,
      actor,
      'Mise à jour barème horaire',
      'Taux horaires',
      updated.id,
      `${updated.cycle} (${updated.program}) : ${updated.baseHourlyRateFcfa} FCFA/h (suppl. ${updated.overtimeHourlyRateFcfa} FCFA/h)${syncedTeachersCount > 0 ? ` · appliqué à ${syncedTeachersCount} enseignant(s)` : ''}.`,
      rateSite
    );
    await saveLocalDatabase(db);
    return { hourlyRate: updated, syncedTeachersCount } as T;
  }

  if (method === 'POST' && path === '/api/teacher-hours') {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const { teacherId, date, month, hours, classOrSubject, notes } = parseBody<{
      teacherId?: string;
      date?: string;
      month?: string;
      hours?: number;
      classOrSubject?: string;
      notes?: string;
    }>(options);

    const teacher = db.teachers.find((t) => t.id === teacherId);
    if (!teacher) throw new Error('Enseignant introuvable.');
    assertActorScope(actor, teacher.siteId || 'site-1', null);
    const cleanHours = Number(hours);
    if (Number.isNaN(cleanHours) || cleanHours <= 0 || cleanHours > 250) {
      throw new Error('Veuillez saisir un nombre d’heures valide (> 0).');
    }

    const cleanDate = (date || new Date().toISOString().slice(0, 10)).trim();
    const cleanMonth = (month || cleanDate.slice(0, 7)).trim();
    const log: TeacherHourLog = {
      id: `hlog-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      teacherId: teacher.id,
      month: cleanMonth,
      date: cleanDate,
      hours: Math.round(cleanHours * 100) / 100,
      classOrSubject: (classOrSubject || teacher.specialty).trim(),
      notes: (notes || '').trim(),
      recordedBy: actor.fullName,
      createdAt: new Date().toISOString(),
    };

    db.teacherHourLogs = db.teacherHourLogs || [];
    db.teacherHourLogs.unshift(log);
    const cumulativeHours = getTeacherCumulativeHours(db.teacherHourLogs, teacher.id, cleanMonth);

    addAuditLog(
      db,
      actor,
      'Enregistrement heures enseignant',
      'Cumul heures',
      teacher.matricule,
      `${teacher.firstName} ${teacher.lastName} · +${log.hours} h (${cleanMonth}) · Cumul : ${cumulativeHours} h × ${teacher.hourlyRateFcfa} FCFA = ${Math.round(cumulativeHours * teacher.hourlyRateFcfa)} FCFA`,
      teacher.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { hourLog: log, cumulativeHours } as T;
  }

  const hourDeleteMatch = path.match(/^\/api\/teacher-hours\/([^/]+)$/);
  if (method === 'DELETE' && hourDeleteMatch) {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    db.teacherHourLogs = db.teacherHourLogs || [];
    const target = db.teacherHourLogs.find((l) => l.id === hourDeleteMatch[1]);
    if (!target) throw new Error('Relevé d’heures introuvable.');
    const teacher = db.teachers.find((t) => t.id === target.teacherId);
    if (teacher) assertActorScope(actor, teacher.siteId || 'site-1', null);
    db.teacherHourLogs = db.teacherHourLogs.filter((l) => l.id !== hourDeleteMatch[1]);
    addAuditLog(
      db,
      actor,
      'Suppression relevé d’heures',
      'Cumul heures',
      teacher?.matricule || target.teacherId,
      `Retrait de ${target.hours} h du ${target.date} (${target.month}).`,
      teacher?.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { ok: true } as T;
  }

  if (method === 'POST' && path === '/api/payslips') {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const body = parseBody<{
      teacherId: string;
      month: string;
      regularHours: number;
      overtimeHours?: number;
      hourlyRateFcfa?: number;
      overtimeRateFcfa?: number;
      bonusesFcfa?: number;
      bonusDetails?: string;
      cnssRatePercent?: number;
      advanceOrOtherDeductionFcfa?: number;
      deductionDetails?: string;
      paymentMethod?: PayslipPaymentMethod;
      status?: PayslipStatus;
    }>(options);

    const teacher = db.teachers.find((t) => t.id === body.teacherId);
    if (!teacher) throw new Error('Enseignant introuvable.');
    assertActorScope(actor, teacher.siteId || 'site-1', null);
    if (!body.month) throw new Error('Le mois de paie est requis.');

    db.counters.payslipSeq = (db.counters.payslipSeq || db.teacherPayslips.length) + 1;
    const payslipNumber = `PAIE-2026-${String(db.counters.payslipSeq).padStart(4, '0')}`;
    const desiredStatus: PayslipStatus = body.status || 'valide';
    const now = new Date().toISOString();

    const payslip = buildTeacherPayslip({
      id: `pay-tch-${Date.now()}`,
      payslipNumber,
      teacher,
      month: body.month,
      academicYear: db.settings.currentAcademicYear,
      regularHours: body.regularHours,
      overtimeHours: body.overtimeHours,
      hourlyRateFcfa: body.hourlyRateFcfa,
      overtimeRateFcfa: body.overtimeRateFcfa,
      bonusesFcfa: body.bonusesFcfa,
      bonusDetails: body.bonusDetails,
      cnssRatePercent: body.cnssRatePercent,
      advanceOrOtherDeductionFcfa: body.advanceOrOtherDeductionFcfa,
      deductionDetails: body.deductionDetails,
      paymentMethod: body.paymentMethod || 'Virement',
      status: desiredStatus,
      createdBy: actor.fullName,
      createdAt: now,
      paidAt: desiredStatus === 'paye' ? now : null,
      paidBy: desiredStatus === 'paye' ? actor.fullName : null,
    });

    db.teacherPayslips.unshift(payslip);
    addAuditLog(
      db,
      actor,
      'Édition bulletin de paye',
      'Paie',
      payslipNumber,
      `${teacher.firstName} ${teacher.lastName} (${payslip.periodLabel}) · ${payslip.regularHours} h × ${payslip.hourlyRateFcfa} FCFA = ${payslip.netPayFcfa} FCFA`,
      teacher.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { payslip } as T;
  }

  if (method === 'POST' && path === '/api/payslips/batch') {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const { month, siteId } = parseBody<{ month?: string; siteId?: SiteId }>(options);
    if (!month) throw new Error('Veuillez sélectionner un mois de paie.');
    const activeTeachers = db.teachers.filter(
      (t) =>
        t.status === 'actif' &&
        isWithinActorScope(actor, t.siteId || 'site-1', null) &&
        (!siteId || (t.siteId || 'site-1') === siteId)
    );
    const existingTeacherIds = new Set(
      db.teacherPayslips.filter((p) => p.month === month).map((p) => p.teacherId)
    );
    const created: ReturnType<typeof buildTeacherPayslip>[] = [];

    for (const teacher of activeTeachers) {
      if (existingTeacherIds.has(teacher.id)) continue;
      const loggedCumul = getTeacherCumulativeHours(db.teacherHourLogs || [], teacher.id, month);
      const totalHours = loggedCumul > 0 ? loggedCumul : teacher.weeklyHoursQuota * 4;
      db.counters.payslipSeq = (db.counters.payslipSeq || db.teacherPayslips.length) + 1;
      const payslipNumber = `PAIE-2026-${String(db.counters.payslipSeq).padStart(4, '0')}`;
      const slip = buildTeacherPayslip({
        id: `pay-tch-${Date.now()}-${teacher.id}`,
        payslipNumber,
        teacher,
        month,
        academicYear: db.settings.currentAcademicYear,
        regularHours: totalHours,
        overtimeHours: 0,
        bonusesFcfa: teacher.baseBonusFcfa || 0,
        cnssRatePercent: teacher.cnssRatePercent || 0,
        paymentMethod:
          teacher.bankOrMobileAccount.toLowerCase().includes('momo') ||
          teacher.bankOrMobileAccount.toLowerCase().includes('airtel')
            ? 'Mobile Money'
            : 'Virement',
        status: 'brouillon',
        createdBy: actor.fullName,
      });
      db.teacherPayslips.unshift(slip);
      created.push(slip);
    }

    if (created.length === 0) {
      throw new Error('Tous les enseignants actifs du périmètre ont déjà un bulletin généré pour ce mois.');
    }
    addAuditLog(
      db,
      actor,
      'Génération lot paie mensuelle',
      'Paie',
      month,
      `${created.length} bulletin(s) de paye généré(s) en brouillon pour ${month}.`,
      siteId || (actor.siteId && actor.siteId !== 'all' ? actor.siteId : undefined)
    );
    await saveLocalDatabase(db);
    return { createdCount: created.length, payslips: created } as T;
  }

  const payslipStatusMatch = path.match(/^\/api\/payslips\/([^/]+)\/status$/);
  if (method === 'POST' && payslipStatusMatch) {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const slip = db.teacherPayslips.find((p) => p.id === payslipStatusMatch[1]);
    if (!slip) throw new Error('Bulletin de paye introuvable.');
    const teacher = db.teachers.find((t) => t.id === slip.teacherId);
    if (teacher) assertActorScope(actor, teacher.siteId || 'site-1', null);
    const { status, paymentMethod } = parseBody<{
      status: PayslipStatus;
      paymentMethod?: PayslipPaymentMethod;
    }>(options);
    slip.status = status;
    if (paymentMethod) slip.paymentMethod = paymentMethod;
    if (status === 'paye') {
      slip.paidAt = new Date().toISOString();
      slip.paidBy = actor.fullName;
    }
    addAuditLog(
      db,
      actor,
      `Statut bulletin de paye : ${status}`,
      'Paie',
      slip.payslipNumber,
      `${teacher ? `${teacher.firstName} ${teacher.lastName}` : slip.teacherId} (${slip.periodLabel}) · ${slip.netPayFcfa} FCFA`,
      teacher?.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { payslip: slip } as T;
  }

  const payslipDeleteMatch = path.match(/^\/api\/payslips\/([^/]+)$/);
  if (method === 'DELETE' && payslipDeleteMatch) {
    const actor = assertRole(db, session, ['secretariat', 'caisse', 'gestionnaire', 'directeur_unite', 'admin']);
    const slip = db.teacherPayslips.find((p) => p.id === payslipDeleteMatch[1]);
    if (!slip) throw new Error('Bulletin de paye introuvable.');
    const teacher = db.teachers.find((t) => t.id === slip.teacherId);
    if (teacher) assertActorScope(actor, teacher.siteId || 'site-1', null);
    if (slip.status === 'paye') {
      throw new Error('Impossible de supprimer un bulletin de paye déjà payé.');
    }
    db.teacherPayslips = db.teacherPayslips.filter((p) => p.id !== payslipDeleteMatch[1]);
    addAuditLog(
      db,
      actor,
      'Suppression bulletin de paye',
      'Paie',
      slip.payslipNumber,
      `Bulletin ${slip.payslipNumber} (${slip.periodLabel}) supprimé.`,
      teacher?.siteId || 'site-1'
    );
    await saveLocalDatabase(db);
    return { ok: true } as T;
  }

  if (method === 'POST' && path === '/api/admin/reset-demo') {
    assertRole(db, session, ['admin']);
    const seed = createSeedDatabase();
    await saveLocalDatabase(seed);
    return { ok: true } as T;
  }

  throw new Error(`Endpoint inconnu (${method} ${path}).`);
}
