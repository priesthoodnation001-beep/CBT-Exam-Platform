// Two-way sync between the online server and a school's offline server.
//
// Rules (kept simple on purpose):
//  - Every row that can change carries an updated_at time. The newest edit wins ("last write wins").
//  - Deleted exams and subjects leave a small "tombstone" so the deletion reaches the other side.
//  - Exam results (submissions) are only ever added, never edited.
//  - Accounts (admin, teachers, students) sync, so one registration works on both sides. Credits are NOT synced: each side keeps its own balance.
//  - Clock differences between the two computers are corrected using the skew passed to applyChanges.

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SYNCED_ROLES = "('Admin', 'Teacher', 'Student', 'Principal')"
const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"
const MAX_ROWS = 50000
const DIAGRAM_FILE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/
const FILE_BUDGET = 6 * 1024 * 1024 // most picture bytes carried in one direction in one sync; the rest follow on the next sync

module.exports = function createSync({ rows, exec, persist, diagramDir = () => '' }) {
  // The credit balance is the sum of the credit history. Both sides keep the same history, so both show the same number.
  const text = (value, max = 5000) => String(value ?? '').slice(0, max)
  const number = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
  const list = (value) => (Array.isArray(value) ? value.slice(0, MAX_ROWS) : [])


  // ---- Pictures on school exam questions: the rows travel as data, the picture files travel as base64 ----
  const imageNames = (value) => {
    try {
      const names = JSON.parse(value || '[]')
      return Array.isArray(names) ? names.filter((name) => typeof name === 'string' && DIAGRAM_FILE.test(name)) : []
    } catch { return [] }
  }
  const looksLikePicture = (buffer) => buffer.length > 12 && (
    (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) ||
    (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
    buffer.toString('ascii', 0, 4) === 'GIF8' ||
    (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'))

  // Reads the picture files for these names (only ones this computer has), stopping at the size budget.
  function readPictureFiles(names) {
    const dir = diagramDir()
    const files = {}
    let used = 0
    if (!dir) return files
    for (const name of new Set(names)) {
      if (!DIAGRAM_FILE.test(name)) continue
      try {
        const buffer = fs.readFileSync(path.join(dir, name))
        if (used + buffer.length > FILE_BUDGET) continue
        files[name] = buffer.toString('base64')
        used += buffer.length
      } catch { /* this computer does not have it */ }
    }
    return files
  }

  // Pictures this computer's questions point to but that are not saved here yet (asked for from the other side).
  function missingImageNames(schoolId) {
    const dir = diagramDir()
    if (!dir) return []
    const missing = new Set()
    for (const row of rows("SELECT images FROM questions WHERE school_id = ? AND images IS NOT NULL AND images != ''", [schoolId])) {
      for (const name of imageNames(row.images)) if (!fs.existsSync(path.join(dir, name))) missing.add(name)
      if (missing.size >= 300) break
    }
    return [...missing]
  }

  // Pictures the other side asked for, limited to ones that belong to this school's questions.
  function collectWantedFiles(schoolId, wanted) {
    const asked = Array.isArray(wanted) ? wanted.filter((name) => typeof name === 'string' && DIAGRAM_FILE.test(name)).slice(0, 300) : []
    if (!asked.length) return {}
    const mine = new Set()
    for (const row of rows("SELECT images FROM questions WHERE school_id = ? AND images IS NOT NULL AND images != ''", [schoolId])) imageNames(row.images).forEach((name) => mine.add(name))
    return readPictureFiles(asked.filter((name) => mine.has(name)))
  }

  // Saves picture files that arrived from the other side (never overwrites, only real pictures, 4 MB each).
  function applyPictureFiles(files) {
    const dir = diagramDir()
    if (!dir || !files || typeof files !== 'object') return
    for (const [name, data] of Object.entries(files).slice(0, 300)) {
      if (!DIAGRAM_FILE.test(name) || typeof data !== 'string') continue
      try {
        if (fs.existsSync(path.join(dir, name))) continue
        const buffer = Buffer.from(data, 'base64')
        if (buffer.length > 4 * 1024 * 1024 || !looksLikePicture(buffer)) continue
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, name), buffer)
      } catch { /* a picture that cannot be saved just stays missing until the next sync */ }
    }
  }

  // Adds updated_at columns, the tombstone table and the triggers that keep updated_at fresh.
  function migrate() {
    for (const table of ['users', 'exams', 'questions', 'subject_settings']) {
      try { exec(`ALTER TABLE ${table} ADD COLUMN updated_at TEXT`) } catch { /* column already exists */ }
      exec(`UPDATE ${table} SET updated_at = ? WHERE updated_at IS NULL`, [new Date().toISOString()])
    }
    exec(`CREATE TABLE IF NOT EXISTS student_records (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, surname TEXT NOT NULL, first_name TEXT NOT NULL,
      other_names TEXT NOT NULL DEFAULT '', gender TEXT NOT NULL, date_of_birth TEXT NOT NULL DEFAULT '',
      admission_number TEXT NOT NULL, class_name TEXT NOT NULL, section TEXT NOT NULL,
      admission_date TEXT NOT NULL DEFAULT '', passport_photo TEXT NOT NULL DEFAULT '',
      guardian_name TEXT NOT NULL DEFAULT '', guardian_phone TEXT NOT NULL DEFAULT '',
      guardian_address TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`)
    exec('CREATE UNIQUE INDEX IF NOT EXISTS student_records_school_admission ON student_records (school_id, admission_number)')
    exec('CREATE INDEX IF NOT EXISTS student_records_school_status ON student_records (school_id, status)')
    exec('CREATE INDEX IF NOT EXISTS student_records_school_class_status ON student_records (school_id, class_name, section, status)')
    exec(`CREATE TABLE IF NOT EXISTS sms_dashboard_activity (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL,
      action TEXT NOT NULL, batch_id TEXT NOT NULL DEFAULT '', imported_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, action, batch_id)
    )`)
    exec('CREATE INDEX IF NOT EXISTS sms_dashboard_activity_school_time ON sms_dashboard_activity (school_id, updated_at)')
    exec(`CREATE TABLE IF NOT EXISTS sms_teacher_assignments (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, teacher_id TEXT NOT NULL, class_name TEXT NOT NULL,
      section TEXT NOT NULL, subject TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, teacher_id, class_name, section, subject)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_attendance (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, student_id TEXT NOT NULL, attendance_date TEXT NOT NULL,
      academic_year TEXT NOT NULL, term TEXT NOT NULL, class_name TEXT NOT NULL, section TEXT NOT NULL,
      status TEXT NOT NULL, marked_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, student_id, attendance_date)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_scores (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, student_id TEXT NOT NULL, academic_year TEXT NOT NULL,
      term TEXT NOT NULL, subject TEXT NOT NULL, class_name TEXT NOT NULL, section TEXT NOT NULL,
      ca_score REAL NOT NULL, exam_score REAL NOT NULL, entered_by TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, student_id, academic_year, term, subject)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_result_sheets (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, session_id TEXT NOT NULL, term_id TEXT NOT NULL,
      class_name TEXT NOT NULL, section TEXT NOT NULL, subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started', submitted_by TEXT NOT NULL DEFAULT '',
      submitted_at TEXT NOT NULL DEFAULT '', unlocked_by TEXT NOT NULL DEFAULT '', unlocked_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, term_id, class_name, section, subject)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_result_entries (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, sheet_id TEXT NOT NULL, student_id TEXT NOT NULL,
      component_scores TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'scored',
      updated_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, sheet_id, student_id)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_result_audit (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, sheet_id TEXT NOT NULL, student_id TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL DEFAULT '', actor_name TEXT NOT NULL, action TEXT NOT NULL,
      before_json TEXT NOT NULL DEFAULT '', after_json TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_result_invites (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, sheet_id TEXT NOT NULL, token_hash TEXT NOT NULL,
      teacher_id TEXT NOT NULL DEFAULT '', teacher_name TEXT NOT NULL, expires_at TEXT NOT NULL,
      revoked_at TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (token_hash)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_computation_runs (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, session_id TEXT NOT NULL, term_id TEXT NOT NULL,
      class_name TEXT NOT NULL, section TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'computed',
      override_missing INTEGER NOT NULL DEFAULT 0, missing_subjects_json TEXT NOT NULL DEFAULT '[]',
      subject_stats_json TEXT NOT NULL DEFAULT '{}', computed_by TEXT NOT NULL, computed_at TEXT NOT NULL,
      published_by TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL DEFAULT '',
      unlocked_by TEXT NOT NULL DEFAULT '', unlocked_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, term_id, class_name, section)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_computed_results (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, computation_id TEXT NOT NULL, session_id TEXT NOT NULL,
      term_id TEXT NOT NULL, student_id TEXT NOT NULL, class_name TEXT NOT NULL, section TEXT NOT NULL,
      total REAL, average REAL, class_position INTEGER, cumulative_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, computation_id, student_id)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_report_details (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, computation_id TEXT NOT NULL, session_id TEXT NOT NULL,
      term_id TEXT NOT NULL, student_id TEXT NOT NULL, class_name TEXT NOT NULL, section TEXT NOT NULL,
      teacher_comment TEXT NOT NULL DEFAULT '', principal_comment TEXT NOT NULL DEFAULT '',
      times_opened INTEGER NOT NULL DEFAULT 0, times_present INTEGER NOT NULL DEFAULT 0,
      affective_ratings_json TEXT NOT NULL DEFAULT '{}', psychomotor_ratings_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, term_id, student_id)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_report_audit (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, computation_id TEXT NOT NULL, student_id TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL,
      before_json TEXT NOT NULL DEFAULT '', after_json TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_report_card_charges (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, computation_id TEXT NOT NULL, session_id TEXT NOT NULL,
      term_id TEXT NOT NULL, student_id TEXT NOT NULL, credits INTEGER NOT NULL,
      ledger_reference TEXT NOT NULL, ledger_id TEXT NOT NULL, generated_by TEXT NOT NULL,
      generated_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, term_id, student_id), UNIQUE (school_id, ledger_reference)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_school_profiles (
      school_id TEXT PRIMARY KEY, school_name TEXT NOT NULL, motto TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
      principal_name TEXT NOT NULL DEFAULT '', logo TEXT NOT NULL DEFAULT '',
      principal_signature TEXT NOT NULL DEFAULT '', school_stamp TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_academic_sessions (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, name TEXT NOT NULL, current INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (school_id, name)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_academic_terms (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, session_id TEXT NOT NULL, name TEXT NOT NULL,
      start_date TEXT NOT NULL, end_date TEXT NOT NULL, resumption_date TEXT NOT NULL DEFAULT '',
      current INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, session_id, name)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_classes (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, class_name TEXT NOT NULL, arm TEXT NOT NULL DEFAULT '',
      class_teacher_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, class_name, arm)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_subjects (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, name TEXT NOT NULL, compulsory INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (school_id, name)
    )`)
    exec(`CREATE TABLE IF NOT EXISTS sms_class_subjects (
      id TEXT PRIMARY KEY, school_id TEXT NOT NULL, class_name TEXT NOT NULL, section TEXT NOT NULL,
      subject TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (school_id, class_name, section, subject)
    )`)
    exec('CREATE INDEX IF NOT EXISTS sms_assignments_teacher ON sms_teacher_assignments (school_id, teacher_id, active)')
    exec('CREATE INDEX IF NOT EXISTS sms_attendance_class_date ON sms_attendance (school_id, class_name, section, attendance_date)')
    exec('CREATE INDEX IF NOT EXISTS sms_scores_class_term ON sms_scores (school_id, class_name, section, academic_year, term, subject)')
    exec('CREATE INDEX IF NOT EXISTS sms_result_sheets_term ON sms_result_sheets (school_id, session_id, term_id, class_name, section)')
    exec('CREATE INDEX IF NOT EXISTS sms_result_entries_sheet ON sms_result_entries (school_id, sheet_id, student_id)')
    exec('CREATE INDEX IF NOT EXISTS sms_result_audit_sheet ON sms_result_audit (school_id, sheet_id, created_at)')
    exec('CREATE INDEX IF NOT EXISTS sms_result_invites_sheet ON sms_result_invites (school_id, sheet_id, expires_at)')
    exec('CREATE INDEX IF NOT EXISTS sms_computation_runs_term ON sms_computation_runs (school_id, session_id, term_id, class_name, section)')
    exec('CREATE INDEX IF NOT EXISTS sms_computed_results_run ON sms_computed_results (school_id, computation_id, student_id)')
    exec('CREATE INDEX IF NOT EXISTS sms_report_details_student ON sms_report_details (school_id, term_id, student_id)')
    exec('CREATE INDEX IF NOT EXISTS sms_report_audit_run ON sms_report_audit (school_id, computation_id, created_at)')
    exec('CREATE INDEX IF NOT EXISTS sms_report_charges_term ON sms_report_card_charges (school_id, term_id, student_id)')
    exec('CREATE INDEX IF NOT EXISTS sms_terms_session ON sms_academic_terms (school_id, session_id)')
    exec('CREATE INDEX IF NOT EXISTS sms_classes_school ON sms_classes (school_id, class_name, arm)')
    exec('CREATE INDEX IF NOT EXISTS sms_class_subjects_class ON sms_class_subjects (school_id, class_name, section)')
    for (const column of ["status TEXT NOT NULL DEFAULT 'pending'", 'rejection_reason TEXT', 'review_comment TEXT', 'submitted_by TEXT']) {
      try { exec(`ALTER TABLE subject_settings ADD COLUMN ${column}`) } catch { /* column already exists */ }
    }
    exec("UPDATE subject_settings SET status = 'approved' WHERE approved = 1 AND status = 'pending'")
    try { exec('ALTER TABLE exams ADD COLUMN class_section TEXT') } catch { /* column already exists */ }
    try { exec('ALTER TABLE exams ADD COLUMN shuffle INTEGER NOT NULL DEFAULT 0') } catch { /* column already exists */ }
    try { exec('ALTER TABLE exams ADD COLUMN student_ids TEXT') } catch { /* column already exists */ }
    try { exec('ALTER TABLE questions ADD COLUMN images TEXT') } catch { /* column already exists */ }
    try { exec('ALTER TABLE submissions ADD COLUMN time_spent INTEGER') } catch { /* column already exists */ }
    exec('CREATE TABLE IF NOT EXISTS tombstones (school_id TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, deleted_at TEXT NOT NULL, PRIMARY KEY (school_id, kind, key))')
    const where = { users: 'id = NEW.id', exams: 'id = NEW.id', questions: 'id = NEW.id', subject_settings: 'school_id = NEW.school_id AND subject = NEW.subject', student_records: 'id = NEW.id', sms_teacher_assignments: 'id = NEW.id', sms_attendance: 'id = NEW.id', sms_scores: 'id = NEW.id', sms_result_sheets: 'id = NEW.id', sms_result_entries: 'id = NEW.id', sms_result_invites: 'id = NEW.id', sms_computation_runs: 'id = NEW.id', sms_computed_results: 'id = NEW.id', sms_report_details: 'id = NEW.id', sms_report_card_charges: 'id = NEW.id', sms_school_profiles: 'school_id = NEW.school_id', sms_academic_sessions: 'id = NEW.id', sms_academic_terms: 'id = NEW.id', sms_classes: 'id = NEW.id', sms_subjects: 'id = NEW.id', sms_class_subjects: 'id = NEW.id' }
    for (const [table, match] of Object.entries(where)) {
      exec(`CREATE TRIGGER IF NOT EXISTS ${table}_touch_insert AFTER INSERT ON ${table} WHEN NEW.updated_at IS NULL BEGIN UPDATE ${table} SET updated_at = ${NOW_SQL} WHERE ${match}; END`)
      exec(`CREATE TRIGGER IF NOT EXISTS ${table}_touch_update AFTER UPDATE ON ${table} WHEN NEW.updated_at IS OLD.updated_at BEGIN UPDATE ${table} SET updated_at = ${NOW_SQL} WHERE ${match}; END`)
    }
    persist()
  }

  function recordTombstone(schoolId, kind, key) {
    exec('INSERT INTO tombstones (school_id, kind, key, deleted_at) VALUES (?, ?, ?, ?) ON CONFLICT(school_id, kind, key) DO UPDATE SET deleted_at = excluded.deleted_at', [schoolId, kind, String(key), new Date().toISOString()])
    persist()
  }

  // Everything in this school that changed at or after `since` (an ISO time, or empty for everything).
  // "at or after" (not strictly after) so a change made in the same millisecond as the last sync is never missed.
  function collectChanges(schoolId, since) {
    const after = since || ''
    const changes = {
      users: rows(`SELECT id, role, name, username, password_hash AS passwordHash, student_id AS studentId, class_section AS classSection, deleted, updated_at AS updatedAt FROM users WHERE school_id = ? AND role IN ${SYNCED_ROLES} AND updated_at >= ?`, [schoolId, after]),
      studentRecords: rows(`SELECT id, surname, first_name AS firstName, other_names AS otherNames, gender, date_of_birth AS dateOfBirth, admission_number AS admissionNumber, class_name AS className, section, admission_date AS admissionDate, passport_photo AS passportPhoto, guardian_name AS guardianName, guardian_phone AS guardianPhone, guardian_address AS guardianAddress, status, created_at AS createdAt, updated_at AS updatedAt FROM student_records WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsDashboardActivity: rows(`SELECT id, actor_id AS actorId, actor_name AS actorName, action, batch_id AS batchId,
        imported_count AS importedCount, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_dashboard_activity WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsAssignments: rows(`SELECT id, teacher_id AS teacherId, class_name AS className, section, subject, active, created_at AS createdAt, updated_at AS updatedAt FROM sms_teacher_assignments WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsAttendance: rows(`SELECT id, student_id AS studentId, attendance_date AS attendanceDate, academic_year AS academicYear, term, class_name AS className, section, status, marked_by AS markedBy, created_at AS createdAt, updated_at AS updatedAt FROM sms_attendance WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsScores: rows(`SELECT id, student_id AS studentId, academic_year AS academicYear, term, subject, class_name AS className, section, ca_score AS caScore, exam_score AS examScore, entered_by AS enteredBy, created_at AS createdAt, updated_at AS updatedAt FROM sms_scores WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsResultSheets: rows(`SELECT id, session_id AS sessionId, term_id AS termId, class_name AS className, section, subject,
        status, submitted_by AS submittedBy, submitted_at AS submittedAt, unlocked_by AS unlockedBy,
        unlocked_at AS unlockedAt, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_result_sheets WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsResultEntries: rows(`SELECT id, sheet_id AS sheetId, student_id AS studentId, component_scores AS componentScores,
        status, updated_by AS updatedBy, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_result_entries WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsResultAudit: rows(`SELECT id, sheet_id AS sheetId, student_id AS studentId, actor_id AS actorId,
        actor_name AS actorName, action, before_json AS beforeJson, after_json AS afterJson, created_at AS createdAt
        FROM sms_result_audit WHERE school_id = ? AND created_at >= ?`, [schoolId, after]),
      smsResultInvites: rows(`SELECT id, sheet_id AS sheetId, token_hash AS tokenHash, teacher_id AS teacherId,
        teacher_name AS teacherName, expires_at AS expiresAt, revoked_at AS revokedAt, created_by AS createdBy,
        created_at AS createdAt, updated_at AS updatedAt
        FROM sms_result_invites WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsComputations: rows(`SELECT id, session_id AS sessionId, term_id AS termId, class_name AS className, section,
        status, override_missing AS overrideMissing, missing_subjects_json AS missingSubjectsJson,
        subject_stats_json AS subjectStatsJson, computed_by AS computedBy, computed_at AS computedAt,
        published_by AS publishedBy, published_at AS publishedAt, unlocked_by AS unlockedBy,
        unlocked_at AS unlockedAt, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_computation_runs WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsComputedResults: rows(`SELECT id, computation_id AS computationId, session_id AS sessionId, term_id AS termId,
        student_id AS studentId, class_name AS className, section, total, average, class_position AS classPosition,
        cumulative_json AS cumulativeJson, result_json AS resultJson, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_computed_results WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsReportDetails: rows(`SELECT id, computation_id AS computationId, session_id AS sessionId, term_id AS termId,
        student_id AS studentId, class_name AS className, section, teacher_comment AS teacherComment,
        principal_comment AS principalComment, times_opened AS timesOpened, times_present AS timesPresent,
        affective_ratings_json AS affectiveRatings, psychomotor_ratings_json AS psychomotorRatings,
        updated_by AS updatedBy, updated_at AS updatedAt
        FROM sms_report_details WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsReportAudit: rows(`SELECT id, computation_id AS computationId, student_id AS studentId, actor_id AS actorId,
        actor_name AS actorName, action, before_json AS beforeJson, after_json AS afterJson, created_at AS createdAt
        FROM sms_report_audit WHERE school_id = ? AND created_at >= ?`, [schoolId, after]),
      smsReportCardCharges: rows(`SELECT id, computation_id AS computationId, session_id AS sessionId, term_id AS termId,
        student_id AS studentId, credits, ledger_reference AS ledgerReference, ledger_id AS ledgerId,
        generated_by AS generatedBy, generated_at AS generatedAt, updated_at AS updatedAt
        FROM sms_report_card_charges WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsProfile: rows(`SELECT school_name AS schoolName, motto, address, phone, email, principal_name AS principalName,
        logo, principal_signature AS principalSignature, school_stamp AS schoolStamp, updated_at AS updatedAt
        FROM sms_school_profiles WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]).at(0) || null,
      smsSessions: rows(`SELECT id, name, current, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_academic_sessions WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsTerms: rows(`SELECT id, session_id AS sessionId, name, start_date AS startDate, end_date AS endDate,
        resumption_date AS resumptionDate, current, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_academic_terms WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsClasses: rows(`SELECT id, class_name AS className, arm, class_teacher_id AS classTeacherId,
        created_at AS createdAt, updated_at AS updatedAt FROM sms_classes WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsSubjects: rows(`SELECT id, name, compulsory, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_subjects WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      smsClassSubjects: rows(`SELECT id, class_name AS className, section, subject, created_at AS createdAt, updated_at AS updatedAt
        FROM sms_class_subjects WHERE school_id = ? AND updated_at >= ?`, [schoolId, after]),
      exams: rows('SELECT id, title, subject, date, time, duration, questions, status, class_section AS classSection, shuffle, student_ids AS studentIds, updated_at AS updatedAt FROM exams WHERE school_id = ? AND updated_at >= ?', [schoolId, after]),
      subjects: rows('SELECT subject, duration, approved, approved_at AS approvedAt, status, rejection_reason AS rejectionReason, review_comment AS reviewComment, submitted_by AS submittedBy, updated_at AS updatedAt FROM subject_settings WHERE school_id = ? AND updated_at >= ?', [schoolId, after]),
      questions: rows('SELECT id, exam_id AS examId, subject, text, options, answer, images, created_at AS createdAt, updated_at AS updatedAt FROM questions WHERE school_id = ? AND updated_at >= ?', [schoolId, after]),
      ledger: rows('SELECT id, change, reason, reference, created_at AS createdAt FROM credit_ledger WHERE school_id = ? AND created_at >= ?', [schoolId, after]),
      lastSeen: rows('SELECT user_id AS userId, seen_at AS seenAt FROM last_seen WHERE school_id = ? AND seen_at >= ?', [schoolId, after]),
      drafts: rows('SELECT id, user_id AS userId, subject, duration, data, updated_at AS updatedAt FROM question_drafts WHERE school_id = ? AND updated_at >= ?', [schoolId, after]),
      submissions: rows('SELECT id, exam_id AS examId, student_id AS studentId, score, total, time_spent AS timeSpent, submitted_at AS submittedAt FROM submissions WHERE school_id = ? AND submitted_at >= ?', [schoolId, after]),
      tombstones: rows('SELECT kind, key, deleted_at AS deletedAt FROM tombstones WHERE school_id = ? AND deleted_at >= ?', [schoolId, after]),
      smsConfig: (() => {
        const updatedAt = rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_config_updated_at`]).at(0)?.value
        if (!updatedAt || updatedAt < after) return null
        return { value: rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_config`]).at(0)?.value || '', updatedAt }
      })(),
      smsReportConfig: (() => {
        const updatedAt = rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_report_config_updated_at`]).at(0)?.value
        if (!updatedAt || updatedAt < after) return null
        return { value: rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_report_config`]).at(0)?.value || '', updatedAt }
      })()
    }
    // the picture files for the changed questions go along with them
    changes.files = readPictureFiles(changes.questions.flatMap((question) => imageNames(question.images)))
    return changes
  }

  function count(changes) {
    return ['users', 'studentRecords', 'smsAssignments', 'smsAttendance', 'smsScores', 'smsSessions', 'smsTerms', 'smsClasses', 'smsSubjects', 'smsClassSubjects', 'smsComputations', 'smsComputedResults', 'smsReportDetails', 'smsReportAudit', 'smsReportCardCharges', 'exams', 'subjects', 'questions', 'drafts', 'submissions', 'tombstones'].reduce((sum, name) => sum + (changes[name]?.length || 0), 0) + (changes.smsProfile ? 1 : 0) + (changes.smsConfig ? 1 : 0) + (changes.smsReportConfig ? 1 : 0)
  }

  // Merge changes from the other side into this school. skewMs is added to the other side's times.
  // options.ledger: 'all' (default) accepts every credit entry; 'usage-only' (used by the website when a school computer reports in)
  // accepts only "1 credit used for an exam", so a school computer can never add credits to itself.
  function applyChanges(schoolId, incoming, skewMs = 0, options = {}) {
    const stats = { applied: 0, skipped: 0, conflicts: 0 }
    const ceiling = Date.now() // a change can never be dated in the future, so a wrong clock cannot win forever
    const shift = (value) => {
      const parsed = Date.parse(String(value || ''))
      return Number.isNaN(parsed) ? null : new Date(Math.min(parsed + skewMs, ceiling)).toISOString()
    }
    const tombstoneAfter = (kind, key, updatedAt) => {
      const row = rows('SELECT deleted_at FROM tombstones WHERE school_id = ? AND kind = ? AND key = ?', [schoolId, kind, String(key)]).at(0)
      return Boolean(row && row.deleted_at >= updatedAt)
    }

    applyPictureFiles(incoming?.files)
    exec('BEGIN')
    try {
      // 1. deletions first, so deleted things are not brought back by older copies in the same batch
      for (const tomb of list(incoming?.tombstones)) {
        const deletedAt = shift(tomb.deletedAt)
        const kind = text(tomb.kind, 20)
        const key = text(tomb.key, 300)
        if (!deletedAt || !['exam', 'subject', 'draft', 'question'].includes(kind) || !key) { stats.skipped += 1; continue }
        const known = rows('SELECT deleted_at FROM tombstones WHERE school_id = ? AND kind = ? AND key = ?', [schoolId, kind, key]).at(0)
        if (!known || known.deleted_at < deletedAt) exec('INSERT INTO tombstones (school_id, kind, key, deleted_at) VALUES (?, ?, ?, ?) ON CONFLICT(school_id, kind, key) DO UPDATE SET deleted_at = excluded.deleted_at', [schoolId, kind, key, deletedAt])
        if (kind === 'exam') {
          const exam = rows('SELECT id FROM exams WHERE id = ? AND school_id = ? AND updated_at <= ?', [key, schoolId, deletedAt]).at(0)
          if (exam) {
            exec('DELETE FROM submissions WHERE exam_id = ? AND school_id = ?', [key, schoolId])
            exec('DELETE FROM questions WHERE exam_id = ? AND school_id = ?', [key, schoolId])
            exec('DELETE FROM exams WHERE id = ? AND school_id = ?', [key, schoolId])
          }
        } else if (kind === 'draft') {
          const split = key.indexOf('|')
          if (split > 0) exec('DELETE FROM question_drafts WHERE school_id = ? AND user_id = ? AND subject = ? AND updated_at <= ?', [schoolId, key.slice(0, split), key.slice(split + 1), deletedAt])
        } else if (kind === 'question') {
          exec('DELETE FROM questions WHERE school_id = ? AND id = ? AND updated_at <= ?', [schoolId, key, deletedAt])
        } else {
          exec('DELETE FROM questions WHERE school_id = ? AND subject = ? AND updated_at <= ?', [schoolId, key, deletedAt])
          exec('DELETE FROM subject_settings WHERE school_id = ? AND subject = ? AND updated_at <= ?', [schoolId, key, deletedAt])
        }
        stats.applied += 1
      }

      // 2. accounts (admin, teachers and students)
      for (const user of list(incoming?.users)) {
        const updatedAt = shift(user.updatedAt)
        const role = text(user.role, 20)
        if (!updatedAt || !['Admin', 'Teacher', 'Student', 'Principal'].includes(role) || !text(user.id, 100) || !text(user.name, 200)) { stats.skipped += 1; continue }
        const existing = rows('SELECT updated_at FROM users WHERE id = ? AND school_id = ?', [user.id, schoolId]).at(0)
        const deleted = number(user.deleted) ? 1 : 0
        const username = role !== 'Student' ? text(user.username, 100) : null
        const studentId = role === 'Student' ? text(user.studentId, 100).toUpperCase() : null
        if (existing) {
          if (updatedAt > existing.updated_at) {
            exec('UPDATE users SET name = ?, username = ?, password_hash = ?, student_id = ?, class_section = ?, deleted = ?, updated_at = ? WHERE id = ? AND school_id = ?', [text(user.name, 200), username, role !== 'Student' ? text(user.passwordHash, 500) : null, studentId, role === 'Student' ? text(user.classSection, 100) : null, deleted, updatedAt, user.id, schoolId])
            stats.applied += 1
          } else stats.skipped += 1
          continue
        }
        if (!deleted) {
          const clash = role !== 'Student'
            ? rows('SELECT id FROM users WHERE lower(username) = lower(?) AND deleted = 0', [username]).length
            : rows('SELECT id FROM users WHERE school_id = ? AND student_id = ? AND deleted = 0', [schoolId, studentId]).length
          if (clash) { stats.conflicts += 1; continue }
        }
        exec("INSERT INTO users (id, school_id, role, name, username, password_hash, student_id, class_section, deleted, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [user.id, schoolId, role, text(user.name, 200), username, role !== 'Student' ? text(user.passwordHash, 500) : null, studentId, role === 'Student' ? text(user.classSection, 100) : null, deleted, updatedAt])
        stats.applied += 1
      }

      // 3. student records
      for (const student of list(incoming?.studentRecords)) {
        const updatedAt = shift(student.updatedAt)
        if (!updatedAt || !text(student.id, 100) || !text(student.surname, 100) || !text(student.firstName, 100) || !text(student.admissionNumber, 100)) { stats.skipped += 1; continue }
        const existing = rows('SELECT updated_at FROM student_records WHERE id = ? AND school_id = ?', [student.id, schoolId]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const admissionNumber = text(student.admissionNumber, 100).toUpperCase()
        const clash = rows('SELECT id FROM student_records WHERE school_id = ? AND lower(admission_number) = lower(?) AND id != ?', [schoolId, admissionNumber, student.id]).length
        if (clash) { stats.conflicts += 1; continue }
        if (existing) {
          exec(`UPDATE student_records SET surname=?, first_name=?, other_names=?, gender=?, date_of_birth=?, admission_number=?, class_name=?, section=?, admission_date=?, passport_photo=?, guardian_name=?, guardian_phone=?, guardian_address=?, status=?, updated_at=? WHERE id=? AND school_id=?`,
            [text(student.surname, 100), text(student.firstName, 100), text(student.otherNames, 100), text(student.gender, 20), text(student.dateOfBirth, 20), admissionNumber, text(student.className, 100), text(student.section, 100), text(student.admissionDate, 20), text(student.passportPhoto, 500000), text(student.guardianName, 200), text(student.guardianPhone, 50), text(student.guardianAddress, 500), text(student.status, 20), updatedAt, student.id, schoolId])
        } else {
          exec(`INSERT INTO student_records (id, school_id, surname, first_name, other_names, gender, date_of_birth, admission_number, class_name, section, admission_date, passport_photo, guardian_name, guardian_phone, guardian_address, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [student.id, schoolId, text(student.surname, 100), text(student.firstName, 100), text(student.otherNames, 100), text(student.gender, 20), text(student.dateOfBirth, 20), admissionNumber, text(student.className, 100), text(student.section, 100), text(student.admissionDate, 20), text(student.passportPhoto, 500000), text(student.guardianName, 200), text(student.guardianPhone, 50), text(student.guardianAddress, 500), text(student.status, 20), text(student.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      for (const item of list(incoming?.smsDashboardActivity)) {
        const updatedAt = shift(item.updatedAt)
        const createdAt = shift(item.createdAt)
        const id = text(item.id, 100)
        const actorId = text(item.actorId, 100)
        const actorName = text(item.actorName, 200).trim()
        const action = text(item.action, 50)
        const batchId = text(item.batchId, 100)
        const importedCount = number(item.importedCount, 0)
        if (!updatedAt || !createdAt || !id || action !== 'students_imported' || !/^[\w-]{1,100}$/.test(batchId) ||
            !Number.isInteger(importedCount) || importedCount < 1 || importedCount > 100000 || !actorName ||
            !rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Admin' AND deleted = 0", [actorId, schoolId]).length) {
          stats.skipped += 1
          continue
        }
        const existing = rows(`SELECT id, imported_count, updated_at FROM sms_dashboard_activity
          WHERE school_id = ? AND action = ? AND batch_id = ?`, [schoolId, action, batchId]).at(0)
        if (existing) {
          if (updatedAt > existing.updated_at || importedCount > Number(existing.imported_count)) {
            exec(`UPDATE sms_dashboard_activity SET imported_count = MAX(imported_count, ?), updated_at = ?
              WHERE id = ? AND school_id = ?`, [importedCount, updatedAt, existing.id, schoolId])
            stats.applied += 1
          } else stats.skipped += 1
        } else {
          exec(`INSERT INTO sms_dashboard_activity (id, school_id, actor_id, actor_name, action, batch_id,
            imported_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, schoolId, actorId, actorName, action, batchId, importedCount, createdAt, updatedAt])
          stats.applied += 1
        }
      }

      // 4. SMS teacher assignments (inactive rows are retained as soft deletions)
      for (const assignment of list(incoming?.smsAssignments)) {
        const updatedAt = shift(assignment.updatedAt)
        const id = text(assignment.id, 100)
        const teacherId = text(assignment.teacherId, 100)
        const className = text(assignment.className, 100)
        const section = text(assignment.section, 100)
        const subject = text(assignment.subject, 100)
        if (!updatedAt || !id || !teacherId || !className || !section || !subject) { stats.skipped += 1; continue }
        const active = Number(assignment.active) === 0 ? 0 : 1
        if (active && !rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Teacher' AND deleted = 0", [teacherId, schoolId]).length) { stats.skipped += 1; continue }
        const existing = rows(`SELECT id, updated_at FROM sms_teacher_assignments
          WHERE school_id = ? AND (id = ? OR (teacher_id = ? AND class_name = ? AND section = ? AND subject = ?))
          ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`,
        [schoolId, id, teacherId, className, section, subject, id]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (existing) {
          exec('UPDATE sms_teacher_assignments SET teacher_id = ?, class_name = ?, section = ?, subject = ?, active = ?, updated_at = ? WHERE id = ? AND school_id = ?',
            [teacherId, className, section, subject, active, updatedAt, existing.id, schoolId])
        } else {
          exec('INSERT INTO sms_teacher_assignments (id, school_id, teacher_id, class_name, section, subject, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [id, schoolId, teacherId, className, section, subject, active, text(assignment.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      // 5. SMS daily attendance, merged by its school/student/date identity
      for (const attendance of list(incoming?.smsAttendance)) {
        const updatedAt = shift(attendance.updatedAt)
        const id = text(attendance.id, 100)
        const studentId = text(attendance.studentId, 100)
        const date = text(attendance.attendanceDate, 20)
        const status = text(attendance.status, 20)
        if (!updatedAt || !id || !studentId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !['present', 'absent', 'late', 'excused'].includes(status)) { stats.skipped += 1; continue }
        if (!rows('SELECT id FROM student_records WHERE id = ? AND school_id = ?', [studentId, schoolId]).length) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM sms_attendance WHERE school_id = ? AND student_id = ? AND attendance_date = ?', [schoolId, studentId, date]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const values = [text(attendance.academicYear, 30), text(attendance.term, 50), text(attendance.className, 100), text(attendance.section, 100), status, text(attendance.markedBy, 100), updatedAt]
        if (existing) {
          exec('UPDATE sms_attendance SET academic_year = ?, term = ?, class_name = ?, section = ?, status = ?, marked_by = ?, updated_at = ? WHERE id = ? AND school_id = ?',
            [...values, existing.id, schoolId])
        } else {
          exec(`INSERT INTO sms_attendance (id, school_id, student_id, attendance_date, academic_year, term, class_name, section, status, marked_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, schoolId, studentId, date, ...values.slice(0, 5), values[5], text(attendance.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      // 6. SMS subject scores, merged by school/student/year/term/subject
      for (const score of list(incoming?.smsScores)) {
        const updatedAt = shift(score.updatedAt)
        const id = text(score.id, 100)
        const studentId = text(score.studentId, 100)
        const academicYear = text(score.academicYear, 30)
        const term = text(score.term, 50)
        const subject = text(score.subject, 100)
        const caScore = number(score.caScore, -1)
        const examScore = number(score.examScore, -1)
        if (!updatedAt || !id || !studentId || !academicYear || !term || !subject || caScore < 0 || caScore > 100 || examScore < 0 || examScore > 100) { stats.skipped += 1; continue }
        if (!rows('SELECT id FROM student_records WHERE id = ? AND school_id = ?', [studentId, schoolId]).length) { stats.skipped += 1; continue }
        const academicTerm = rows(`SELECT t.id, t.session_id AS sessionId FROM sms_academic_terms t
          JOIN sms_academic_sessions s ON s.id = t.session_id AND s.school_id = t.school_id
          WHERE t.school_id = ? AND s.name = ? AND t.name = ?`,
        [schoolId, academicYear, term]).at(0)
        if (academicTerm && rows(`SELECT id FROM sms_computation_runs WHERE school_id = ? AND session_id = ?
          AND term_id = ? AND class_name = ? AND section = ? AND status = 'published'`,
        [schoolId, academicTerm.sessionId, academicTerm.id, text(score.className, 100), text(score.section, 100)]).length) {
          stats.skipped += 1
          continue
        }
        const existing = rows(`SELECT id, updated_at FROM sms_scores
          WHERE school_id = ? AND student_id = ? AND academic_year = ? AND term = ? AND subject = ?`,
        [schoolId, studentId, academicYear, term, subject]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const values = [text(score.className, 100), text(score.section, 100), caScore, examScore, text(score.enteredBy, 100), updatedAt]
        if (existing) {
          exec('UPDATE sms_scores SET class_name = ?, section = ?, ca_score = ?, exam_score = ?, entered_by = ?, updated_at = ? WHERE id = ? AND school_id = ?',
            [...values, existing.id, schoolId])
        } else {
          exec(`INSERT INTO sms_scores (id, school_id, student_id, academic_year, term, subject, class_name, section, ca_score, exam_score, entered_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, schoolId, studentId, academicYear, term, subject, ...values.slice(0, 5), text(score.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      // 7. School profile and academic setup
      const profile = incoming?.smsProfile
      if (profile) {
        const updatedAt = shift(profile.updatedAt)
        const existing = rows('SELECT updated_at FROM sms_school_profiles WHERE school_id = ?', [schoolId]).at(0)
        const schoolName = text(profile.schoolName, 200).trim()
        if (!updatedAt || !schoolName) stats.skipped += 1
        else if (!existing || updatedAt > existing.updated_at) {
          exec(`INSERT INTO sms_school_profiles (school_id, school_name, motto, address, phone, email, principal_name, logo, principal_signature, school_stamp, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(school_id) DO UPDATE SET school_name=excluded.school_name, motto=excluded.motto, address=excluded.address,
              phone=excluded.phone, email=excluded.email, principal_name=excluded.principal_name, logo=excluded.logo,
              principal_signature=excluded.principal_signature, school_stamp=excluded.school_stamp, updated_at=excluded.updated_at`,
          [schoolId, schoolName, text(profile.motto, 300), text(profile.address, 500), text(profile.phone, 50), text(profile.email, 200),
            text(profile.principalName, 200), text(profile.logo, 500000), text(profile.principalSignature, 500000), text(profile.schoolStamp, 500000), updatedAt])
          exec('UPDATE schools SET name = ? WHERE id = ?', [schoolName, schoolId])
          stats.applied += 1
        } else stats.skipped += 1
      }

      for (const session of list(incoming?.smsSessions)) {
        const updatedAt = shift(session.updatedAt)
        const id = text(session.id, 100)
        const name = text(session.name, 20)
        if (!updatedAt || !id || !/^\d{4}\/\d{4}$/.test(name) || Number(name.slice(5)) !== Number(name.slice(0, 4)) + 1) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM sms_academic_sessions WHERE school_id = ? AND (id = ? OR name = ?) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1', [schoolId, id, name, id]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (Number(session.current) === 1) exec('UPDATE sms_academic_sessions SET current = 0 WHERE school_id = ?', [schoolId])
        if (existing) exec('UPDATE sms_academic_sessions SET name = ?, current = ?, updated_at = ? WHERE id = ? AND school_id = ?', [name, Number(session.current) === 1 ? 1 : 0, updatedAt, existing.id, schoolId])
        else exec('INSERT INTO sms_academic_sessions (id, school_id, name, current, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, schoolId, name, Number(session.current) === 1 ? 1 : 0, text(session.createdAt, 50) || updatedAt, updatedAt])
        stats.applied += 1
      }

      for (const term of list(incoming?.smsTerms)) {
        const updatedAt = shift(term.updatedAt)
        const id = text(term.id, 100)
        const sessionId = text(term.sessionId, 100)
        const name = text(term.name, 50)
        const startDate = text(term.startDate, 10)
        const endDate = text(term.endDate, 10)
        const resumptionDate = text(term.resumptionDate, 10)
        if (!updatedAt || !id || !rows('SELECT id FROM sms_academic_sessions WHERE id = ? AND school_id = ?', [sessionId, schoolId]).length ||
            !name || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) ||
            (resumptionDate && !/^\d{4}-\d{2}-\d{2}$/.test(resumptionDate)) || endDate < startDate || (resumptionDate && resumptionDate < endDate)) {
          stats.skipped += 1
          continue
        }
        const existing = rows('SELECT id, updated_at FROM sms_academic_terms WHERE school_id = ? AND (id = ? OR (session_id = ? AND name = ?)) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1', [schoolId, id, sessionId, name, id]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (Number(term.current) === 1) exec('UPDATE sms_academic_terms SET current = 0 WHERE school_id = ?', [schoolId])
        if (existing) exec('UPDATE sms_academic_terms SET session_id=?, name=?, start_date=?, end_date=?, resumption_date=?, current=?, updated_at=? WHERE id=? AND school_id=?',
          [sessionId, name, startDate, endDate, resumptionDate, Number(term.current) === 1 ? 1 : 0, updatedAt, existing.id, schoolId])
        else exec('INSERT INTO sms_academic_terms (id, school_id, session_id, name, start_date, end_date, resumption_date, current, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [id, schoolId, sessionId, name, startDate, endDate, resumptionDate, Number(term.current) === 1 ? 1 : 0, text(term.createdAt, 50) || updatedAt, updatedAt])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsClasses)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const className = text(item.className, 80).trim()
        const arm = text(item.arm, 50).trim()
        const teacherId = text(item.classTeacherId, 100)
        if (!updatedAt || !id || !className || (teacherId && !rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Teacher' AND deleted = 0", [teacherId, schoolId]).length)) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM sms_classes WHERE school_id = ? AND (id = ? OR (class_name = ? AND arm = ?)) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1', [schoolId, id, className, arm, id]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (existing) exec('UPDATE sms_classes SET class_name=?, arm=?, class_teacher_id=?, updated_at=? WHERE id=? AND school_id=?', [className, arm, teacherId, updatedAt, existing.id, schoolId])
        else exec('INSERT INTO sms_classes (id, school_id, class_name, arm, class_teacher_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, schoolId, className, arm, teacherId, text(item.createdAt, 50) || updatedAt, updatedAt])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsSubjects)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const name = text(item.name, 100).trim()
        if (!updatedAt || !id || !name) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM sms_subjects WHERE school_id = ? AND (id = ? OR lower(name) = lower(?)) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1', [schoolId, id, name, id]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (existing) exec('UPDATE sms_subjects SET name=?, compulsory=?, updated_at=? WHERE id=? AND school_id=?', [name, Number(item.compulsory) === 0 ? 0 : 1, updatedAt, existing.id, schoolId])
        else exec('INSERT INTO sms_subjects (id, school_id, name, compulsory, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, schoolId, name, Number(item.compulsory) === 0 ? 0 : 1, text(item.createdAt, 50) || updatedAt, updatedAt])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsClassSubjects)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const className = text(item.className, 80)
        const section = text(item.section, 50)
        const subject = text(item.subject, 100)
        if (!updatedAt || !id || !className || !section || !subject ||
            !rows(`SELECT id FROM sms_classes WHERE school_id = ? AND class_name = ? AND CASE WHEN arm = '' THEN 'General' ELSE arm END = ?`, [schoolId, className, section]).length ||
            !rows('SELECT id FROM sms_subjects WHERE school_id = ? AND name = ?', [schoolId, subject]).length) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM sms_class_subjects WHERE school_id = ? AND (id = ? OR (class_name = ? AND section = ? AND subject = ?)) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1', [schoolId, id, className, section, subject, id]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (existing) exec('UPDATE sms_class_subjects SET class_name=?, section=?, subject=?, updated_at=? WHERE id=? AND school_id=?', [className, section, subject, updatedAt, existing.id, schoolId])
        else exec('INSERT INTO sms_class_subjects (id, school_id, class_name, section, subject, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, schoolId, className, section, subject, text(item.createdAt, 50) || updatedAt, updatedAt])
        stats.applied += 1
      }

      const reportScopeKey = (sessionId, termId, className, section) =>
        [sessionId, termId, className, section].join('\u001f')
      const incomingPublishedReportScopes = new Set(list(incoming?.smsComputations)
        .filter((item) => item.status === 'published')
        .map((item) => reportScopeKey(item.sessionId, item.termId, item.className, item.section)))
      const incomingUnlockedReportScopes = new Set(list(incoming?.smsComputations).flatMap((item) => {
        const unlockedAt = shift(item.unlockedAt)
        const existing = rows(`SELECT status, published_at AS publishedAt FROM sms_computation_runs
          WHERE school_id = ? AND session_id = ? AND term_id = ? AND class_name = ? AND section = ?`,
        [schoolId, text(item.sessionId, 100), text(item.termId, 100), text(item.className, 100), text(item.section, 100)]).at(0)
        const adminUnlock = rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Admin' AND deleted = 0",
          [text(item.unlockedBy, 100), schoolId]).length > 0
        return ['computed', 'published'].includes(item.status) && unlockedAt && adminUnlock &&
          (!existing || existing.status !== 'published' || unlockedAt > existing.publishedAt)
          ? [reportScopeKey(item.sessionId, item.termId, item.className, item.section)] : []
      }))
      const unlockedResultSheets = new Set()
      const submittedResultSheets = new Set()
      for (const item of list(incoming?.smsResultSheets)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const sessionId = text(item.sessionId, 100)
        const termId = text(item.termId, 100)
        const className = text(item.className, 100)
        const section = text(item.section, 100)
        const subject = text(item.subject, 100)
        const status = text(item.status, 20)
        const submittedAt = item.submittedAt ? shift(item.submittedAt) : ''
        const unlockedAt = item.unlockedAt ? shift(item.unlockedAt) : ''
        const unlockedBy = text(item.unlockedBy, 100)
        if (!updatedAt || !id || !['not_started', 'in_progress', 'submitted'].includes(status) ||
            (status === 'submitted' && (!submittedAt || !text(item.submittedBy, 100))) ||
            !rows('SELECT id FROM sms_academic_terms WHERE id = ? AND session_id = ? AND school_id = ?', [termId, sessionId, schoolId]).length ||
            !rows('SELECT id FROM sms_class_subjects WHERE school_id = ? AND class_name = ? AND section = ? AND subject = ?', [schoolId, className, section, subject]).length) {
          stats.skipped += 1
          continue
        }
        const existing = rows(`SELECT id, status, submitted_at AS submittedAt, unlocked_at AS unlockedAt, updated_at
          FROM sms_result_sheets WHERE school_id = ?
          AND (id = ? OR (term_id = ? AND class_name = ? AND section = ? AND subject = ?))
          ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`,
        [schoolId, id, termId, className, section, subject, id]).at(0)
        const authorizedUnlock = Boolean(existing?.status === 'submitted' && unlockedAt &&
          unlockedAt > existing.submittedAt &&
          rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Admin' AND deleted = 0", [unlockedBy, schoolId]).length)
        if (existing?.status === 'submitted' && !authorizedUnlock) { stats.skipped += 1; continue }
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        if (authorizedUnlock) unlockedResultSheets.add(existing.id)
        if (status === 'submitted') submittedResultSheets.add(existing?.id || id)
        const values = [sessionId, termId, className, section, subject, status, text(item.submittedBy, 100),
          submittedAt, unlockedBy, unlockedAt, updatedAt]
        if (existing) {
          exec(`UPDATE sms_result_sheets SET session_id=?, term_id=?, class_name=?, section=?, subject=?, status=?,
            submitted_by=?, submitted_at=?, unlocked_by=?, unlocked_at=?, updated_at=? WHERE id=? AND school_id=?`,
          [...values, existing.id, schoolId])
        } else {
          exec(`INSERT INTO sms_result_sheets (id, school_id, session_id, term_id, class_name, section, subject, status,
            submitted_by, submitted_at, unlocked_by, unlocked_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, schoolId, ...values.slice(0, 10), text(item.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      let resultComponents = []
      try {
        const savedSettings = rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_config`]).at(0)?.value
        const parsedSettings = JSON.parse(savedSettings || '{}')
        resultComponents = Array.isArray(parsedSettings.scoreComponents) ? parsedSettings.scoreComponents : []
      } catch { resultComponents = [] }
      const componentLimits = new Map(resultComponents.map((component) => [text(component.name, 40), number(component.weight, -1)]))
      for (const item of list(incoming?.smsResultEntries)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const sheetId = text(item.sheetId, 100)
        const studentId = text(item.studentId, 100)
        const status = text(item.status, 20)
        let scores
        try { scores = JSON.parse(text(item.componentScores, 5000)) } catch { scores = null }
        const sheet = rows('SELECT id, session_id, term_id, class_name, section, status, submitted_at, updated_at FROM sms_result_sheets WHERE id = ? AND school_id = ?', [sheetId, schoolId]).at(0)
        if (!updatedAt || !id || !sheet || !['scored', 'absent', 'exempt'].includes(status) ||
            !scores || typeof scores !== 'object' || Array.isArray(scores) ||
            !rows("SELECT id FROM student_records WHERE id = ? AND school_id = ? AND class_name = ? AND section = ? AND status = 'active'",
              [studentId, schoolId, sheet.class_name, sheet.section]).length) {
          stats.skipped += 1
          continue
        }
        const reportScope = reportScopeKey(sheet.session_id, sheet.term_id, sheet.class_name, sheet.section)
        if ((incomingPublishedReportScopes.has(reportScope) && !incomingUnlockedReportScopes.has(reportScope)) ||
            (!incomingUnlockedReportScopes.has(reportScope) &&
              rows("SELECT id FROM sms_computation_runs WHERE school_id = ? AND session_id = ? AND term_id = ? AND class_name = ? AND section = ? AND status = 'published'",
                [schoolId, sheet.session_id, sheet.term_id, sheet.class_name, sheet.section]).length) ||
            (sheet.status === 'submitted' &&
            !(unlockedResultSheets.has(sheetId) ||
              (submittedResultSheets.has(sheetId) && updatedAt <= sheet.submitted_at)))) {
          stats.skipped += 1
          continue
        }
        const invalidScores = Object.entries(scores).some(([name, score]) => {
          const maximum = componentLimits.size ? componentLimits.get(name) : 100
          return maximum === undefined || maximum < 0 ||
            (score !== null && (!Number.isFinite(Number(score)) || Number(score) < 0 || Number(score) > maximum))
        })
        if (invalidScores || (status !== 'scored' && Object.keys(scores).length > 0)) {
          stats.skipped += 1
          continue
        }
        const existing = rows('SELECT id, updated_at FROM sms_result_entries WHERE school_id = ? AND sheet_id = ? AND student_id = ?',
          [schoolId, sheetId, studentId]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const values = [JSON.stringify(scores), status, text(item.updatedBy, 150), updatedAt]
        if (existing) {
          exec('UPDATE sms_result_entries SET component_scores=?, status=?, updated_by=?, updated_at=? WHERE id=? AND school_id=?',
            [...values, existing.id, schoolId])
        } else {
          exec(`INSERT INTO sms_result_entries (id, school_id, sheet_id, student_id, component_scores, status, updated_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, schoolId, sheetId, studentId, ...values.slice(0, 3), text(item.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      for (const item of list(incoming?.smsResultAudit)) {
        const createdAt = shift(item.createdAt)
        const id = text(item.id, 100)
        const sheetId = text(item.sheetId, 100)
        const actorName = text(item.actorName, 200).trim()
        if (!createdAt || !id || !actorName || !rows('SELECT id FROM sms_result_sheets WHERE id = ? AND school_id = ?', [sheetId, schoolId]).length) {
          stats.skipped += 1
          continue
        }
        if (rows('SELECT id FROM sms_result_audit WHERE id = ? AND school_id = ?', [id, schoolId]).length) { stats.skipped += 1; continue }
        exec(`INSERT INTO sms_result_audit (id, school_id, sheet_id, student_id, actor_id, actor_name, action, before_json, after_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, schoolId, sheetId, text(item.studentId, 100), text(item.actorId, 100), actorName,
          text(item.action, 50), text(item.beforeJson, 10000), text(item.afterJson, 10000), createdAt])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsResultInvites)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const sheetId = text(item.sheetId, 100)
        const tokenHash = text(item.tokenHash, 64)
        const teacherId = text(item.teacherId, 100)
        const teacherName = text(item.teacherName, 200).trim()
        const expiresAt = shift(item.expiresAt)
        if (!updatedAt || !id || !/^[a-f0-9]{64}$/.test(tokenHash) || !teacherName || !expiresAt ||
            !rows('SELECT id FROM sms_result_sheets WHERE id = ? AND school_id = ?', [sheetId, schoolId]).length ||
            (teacherId && !rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Teacher' AND deleted = 0", [teacherId, schoolId]).length)) {
          stats.skipped += 1
          continue
        }
        const existing = rows('SELECT id, updated_at FROM sms_result_invites WHERE school_id = ? AND (id = ? OR token_hash = ?) LIMIT 1',
          [schoolId, id, tokenHash]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const values = [sheetId, tokenHash, teacherId, teacherName, expiresAt, text(item.revokedAt, 50), text(item.createdBy, 100), updatedAt]
        if (existing) {
          exec(`UPDATE sms_result_invites SET sheet_id=?, token_hash=?, teacher_id=?, teacher_name=?, expires_at=?,
            revoked_at=?, created_by=?, updated_at=? WHERE id=? AND school_id=?`, [...values, existing.id, schoolId])
        } else {
          exec(`INSERT INTO sms_result_invites (id, school_id, sheet_id, token_hash, teacher_id, teacher_name, expires_at, revoked_at, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, schoolId, ...values.slice(0, 7), text(item.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      // 8. SMS grading settings
      const config = incoming?.smsConfig
      if (config?.value && config.updatedAt) {
        const updatedAt = shift(config.updatedAt)
        const currentAt = rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_config_updated_at`]).at(0)?.value || ''
        if (updatedAt && updatedAt > currentAt) {
          try {
            const parsed = JSON.parse(text(config.value, 20000))
            const terms = Array.isArray(parsed?.terms) ? parsed.terms : []
            const gradeBands = Array.isArray(parsed?.gradeBands) ? parsed.gradeBands : []
            const validSettings = typeof parsed?.academicYear === 'string' && parsed.academicYear.length <= 30 &&
              terms.length > 0 && terms.length <= 6 && terms.every((term) => typeof term === 'string' && term.trim()) &&
              terms.includes(parsed.currentTerm) && Number.isFinite(parsed.caWeight) && Number.isFinite(parsed.examWeight) &&
              parsed.caWeight >= 0 && parsed.examWeight >= 0 && Math.abs(parsed.caWeight + parsed.examWeight - 100) <= 0.001 &&
              gradeBands.length > 0 && gradeBands.every((band) => typeof band.grade === 'string' && band.grade.trim() &&
                Number.isFinite(band.minimum) && band.minimum >= 0 && band.minimum <= 100) &&
              gradeBands.every((band, index) => index === 0 || gradeBands[index - 1].minimum > band.minimum) &&
              gradeBands[gradeBands.length - 1].minimum === 0 &&
              new Set(gradeBands.map((band) => band.grade.toLowerCase())).size === gradeBands.length &&
              new Set(gradeBands.map((band) => band.minimum)).size === gradeBands.length
            if (validSettings) {
              exec('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [`${schoolId}:sms_config`, JSON.stringify(parsed)])
              exec('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [`${schoolId}:sms_config_updated_at`, updatedAt])
              stats.applied += 1
            } else stats.skipped += 1
          } catch { stats.skipped += 1 }
        } else stats.skipped += 1
      }

      const reportConfig = incoming?.smsReportConfig
      if (reportConfig?.value && reportConfig.updatedAt) {
        const updatedAt = shift(reportConfig.updatedAt)
        const currentAt = rows('SELECT value FROM settings WHERE key = ?', [`${schoolId}:sms_report_config_updated_at`]).at(0)?.value || ''
        if (updatedAt && updatedAt > currentAt) {
          try {
            const parsed = JSON.parse(text(reportConfig.value, 30000))
            const comments = Array.isArray(parsed?.commentBands) ? parsed.commentBands : []
            const traitsValid = (traits) => Array.isArray(traits) && traits.length > 0 && traits.length <= 20 &&
              traits.every((item) => typeof item === 'string' && item.trim() && item.length <= 60) &&
              new Set(traits.map((item) => item.toLowerCase())).size === traits.length
            const validComments = comments.length > 0 && comments.length <= 10 &&
              comments.every((item) => Number.isInteger(item.minimum) && Number.isInteger(item.maximum) &&
                item.minimum >= 0 && item.maximum <= 100 && item.minimum <= item.maximum &&
                typeof item.teacherComment === 'string' && item.teacherComment.length <= 500 &&
                typeof item.principalComment === 'string' && item.principalComment.length <= 500) &&
              comments[0].maximum === 100 && comments[comments.length - 1].minimum === 0 &&
              comments.every((item, index) => index === 0 || comments[index - 1].minimum === item.maximum + 1)
            const valid = Number.isSafeInteger(parsed?.priceCreditsPerStudent) && parsed.priceCreditsPerStudent >= 0 &&
              parsed.priceCreditsPerStudent <= 10000 && validComments &&
              traitsValid(parsed.affectiveTraits) && traitsValid(parsed.psychomotorTraits)
            if (valid) {
              exec('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [`${schoolId}:sms_report_config`, JSON.stringify(parsed)])
              exec('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [`${schoolId}:sms_report_config_updated_at`, updatedAt])
              stats.applied += 1
            } else stats.skipped += 1
          } catch { stats.skipped += 1 }
        } else stats.skipped += 1
      }

      const computationIdRemap = new Map()
      const unlockedReportRuns = new Set()
      for (const item of list(incoming?.smsComputations)) {
        const updatedAt = shift(item.updatedAt)
        const incomingId = text(item.id, 100)
        const sessionId = text(item.sessionId, 100)
        const termId = text(item.termId, 100)
        const className = text(item.className, 100).trim()
        const section = text(item.section, 100).trim()
        const status = text(item.status, 20)
        const computedBy = text(item.computedBy, 100)
        const computedAt = shift(item.computedAt)
        const publishedBy = text(item.publishedBy, 100)
        const publishedAt = item.publishedAt ? shift(item.publishedAt) : ''
        const unlockedBy = text(item.unlockedBy, 100)
        const unlockedAt = item.unlockedAt ? shift(item.unlockedAt) : ''
        const isAdmin = (userId) => rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role = 'Admin' AND deleted = 0", [userId, schoolId]).length > 0
        let validJson = false
        try {
          validJson = Array.isArray(JSON.parse(text(item.missingSubjectsJson, 30000))) &&
            JSON.parse(text(item.subjectStatsJson, 30000)) !== null
        } catch { validJson = false }
        if (!updatedAt || !incomingId || !computedAt || !['computed', 'published'].includes(status) || !validJson ||
            !isAdmin(computedBy) || (status === 'published' && (!publishedAt || !isAdmin(publishedBy))) ||
            !rows('SELECT id FROM sms_academic_terms WHERE id = ? AND session_id = ? AND school_id = ?', [termId, sessionId, schoolId]).length ||
            !rows(`SELECT id FROM sms_classes WHERE school_id = ? AND class_name = ?
              AND CASE WHEN arm = '' THEN 'General' ELSE arm END = ?`, [schoolId, className, section]).length) {
          stats.skipped += 1
          continue
        }
        const existing = rows(`SELECT * FROM sms_computation_runs WHERE school_id = ?
          AND (id = ? OR (term_id = ? AND class_name = ? AND section = ?))
          ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`,
        [schoolId, incomingId, termId, className, section, incomingId]).at(0)
        const authorizedUnlock = Boolean(existing?.status === 'published' && unlockedAt &&
          unlockedAt > existing.published_at && isAdmin(unlockedBy))
        computationIdRemap.set(incomingId, existing?.id || incomingId)
        if (existing?.status === 'published' && !authorizedUnlock) { stats.skipped += 1; continue }
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const localId = existing?.id || incomingId
        if (authorizedUnlock) unlockedReportRuns.add(localId)
        const values = [status, Number(item.overrideMissing) === 1 ? 1 : 0,
          text(item.missingSubjectsJson, 30000), text(item.subjectStatsJson, 30000), computedBy, computedAt,
          publishedBy || existing?.published_by || '', publishedAt || existing?.published_at || '',
          unlockedBy, unlockedAt, updatedAt]
        if (existing) {
          exec(`UPDATE sms_computation_runs SET status=?, override_missing=?, missing_subjects_json=?,
            subject_stats_json=?, computed_by=?, computed_at=?, published_by=?, published_at=?,
            unlocked_by=?, unlocked_at=?, updated_at=? WHERE id=? AND school_id=?`,
          [...values, localId, schoolId])
        } else {
          exec(`INSERT INTO sms_computation_runs (id, school_id, session_id, term_id, class_name, section, status,
            override_missing, missing_subjects_json, subject_stats_json, computed_by, computed_at, published_by,
            published_at, unlocked_by, unlocked_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [localId, schoolId, sessionId, termId, className, section, ...values.slice(0, 10),
            text(item.createdAt, 50) || updatedAt, updatedAt])
        }
        stats.applied += 1
      }

      for (const item of list(incoming?.smsComputedResults)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const computationId = computationIdRemap.get(text(item.computationId, 100)) || text(item.computationId, 100)
        const sessionId = text(item.sessionId, 100)
        const termId = text(item.termId, 100)
        const studentId = text(item.studentId, 100)
        const className = text(item.className, 100)
        const section = text(item.section, 100)
        const total = item.total === null ? null : number(item.total, -1)
        const average = item.average === null ? null : number(item.average, -1)
        const position = item.classPosition === null ? null : number(item.classPosition, -1)
        let resultJson
        let cumulativeJson
        try {
          resultJson = JSON.parse(text(item.resultJson, 100000))
          cumulativeJson = JSON.parse(text(item.cumulativeJson, 30000))
        } catch { resultJson = null }
        const run = rows('SELECT id, status FROM sms_computation_runs WHERE id = ? AND school_id = ?', [computationId, schoolId]).at(0)
        if (!updatedAt || !id || !run || (run.status === 'published' && !unlockedReportRuns.has(run.id)) ||
            !rows('SELECT id FROM sms_academic_terms WHERE id = ? AND session_id = ? AND school_id = ?', [termId, sessionId, schoolId]).length ||
            !rows(`SELECT id FROM student_records WHERE id = ? AND school_id = ? AND class_name = ? AND section = ?`,
              [studentId, schoolId, className, section]).length || !resultJson?.student || !cumulativeJson ||
            (total !== null && total < 0) || (average !== null && (average < 0 || average > 100)) ||
            (position !== null && (!Number.isInteger(position) || position < 1))) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM sms_computed_results WHERE school_id = ? AND computation_id = ? AND student_id = ?',
          [schoolId, computationId, studentId]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const values = [sessionId, termId, studentId, className, section, total, average, position,
          text(item.cumulativeJson, 30000), text(item.resultJson, 100000), updatedAt]
        if (existing) exec(`UPDATE sms_computed_results SET session_id=?, term_id=?, student_id=?, class_name=?, section=?,
          total=?, average=?, class_position=?, cumulative_json=?, result_json=?, updated_at=? WHERE id=? AND school_id=?`,
        [...values, existing.id, schoolId])
        else exec(`INSERT INTO sms_computed_results (id, school_id, computation_id, session_id, term_id, student_id,
          class_name, section, total, average, class_position, cumulative_json, result_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, schoolId, computationId, ...values.slice(0, 10), text(item.createdAt, 50) || updatedAt, updatedAt])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsReportDetails)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const computationId = computationIdRemap.get(text(item.computationId, 100)) || text(item.computationId, 100)
        const sessionId = text(item.sessionId, 100)
        const termId = text(item.termId, 100)
        const studentId = text(item.studentId, 100)
        const className = text(item.className, 100)
        const section = text(item.section, 100)
        const updatedBy = text(item.updatedBy, 100)
        let affective
        let psychomotor
        try {
          affective = JSON.parse(text(item.affectiveRatings, 5000))
          psychomotor = JSON.parse(text(item.psychomotorRatings, 5000))
        } catch { affective = null }
        const actorAllowed = rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND (role = 'Admin' OR (role = 'Teacher' AND EXISTS (SELECT 1 FROM sms_classes c WHERE c.school_id = users.school_id AND c.class_name = ? AND CASE WHEN c.arm = '' THEN 'General' ELSE c.arm END = ? AND c.class_teacher_id = users.id)))",
          [updatedBy, schoolId, className, section]).length > 0
        if (!updatedAt || !id || !actorAllowed || !affective || !psychomotor ||
            !Number.isInteger(Number(item.timesOpened)) || Number(item.timesOpened) < 0 ||
            !Number.isInteger(Number(item.timesPresent)) || Number(item.timesPresent) < 0 || Number(item.timesPresent) > Number(item.timesOpened) ||
            !rows('SELECT id FROM sms_computation_runs WHERE id = ? AND school_id = ?', [computationId, schoolId]).length ||
            !rows('SELECT id FROM sms_computed_results WHERE school_id = ? AND computation_id = ? AND student_id = ?', [schoolId, computationId, studentId]).length) {
          stats.skipped += 1
          continue
        }
        const existing = rows('SELECT id, updated_at FROM sms_report_details WHERE school_id = ? AND term_id = ? AND student_id = ?',
          [schoolId, termId, studentId]).at(0)
        if (existing && updatedAt <= existing.updated_at) { stats.skipped += 1; continue }
        const values = [computationId, sessionId, termId, studentId, className, section, text(item.teacherComment, 1000),
          text(item.principalComment, 1000), Number(item.timesOpened), Number(item.timesPresent),
          JSON.stringify(affective), JSON.stringify(psychomotor), updatedBy, updatedAt]
        if (existing) exec(`UPDATE sms_report_details SET computation_id=?, session_id=?, term_id=?, student_id=?,
          class_name=?, section=?, teacher_comment=?, principal_comment=?, times_opened=?, times_present=?,
          affective_ratings_json=?, psychomotor_ratings_json=?, updated_by=?, updated_at=? WHERE id=? AND school_id=?`,
        [...values, existing.id, schoolId])
        else exec(`INSERT INTO sms_report_details (id, school_id, computation_id, session_id, term_id, student_id,
          class_name, section, teacher_comment, principal_comment, times_opened, times_present,
          affective_ratings_json, psychomotor_ratings_json, updated_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, schoolId, ...values])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsReportAudit)) {
        const createdAt = shift(item.createdAt)
        const id = text(item.id, 100)
        const computationId = computationIdRemap.get(text(item.computationId, 100)) || text(item.computationId, 100)
        const actorId = text(item.actorId, 100)
        const actorName = text(item.actorName, 200).trim()
        if (!createdAt || !id || !actorName ||
            !rows('SELECT id FROM sms_computation_runs WHERE id = ? AND school_id = ?', [computationId, schoolId]).length ||
            !rows("SELECT id FROM users WHERE id = ? AND school_id = ? AND role IN ('Admin', 'Teacher')", [actorId, schoolId]).length ||
            rows('SELECT id FROM sms_report_audit WHERE id = ? AND school_id = ?', [id, schoolId]).length) {
          stats.skipped += 1
          continue
        }
        exec(`INSERT INTO sms_report_audit (id, school_id, computation_id, student_id, actor_id, actor_name,
          action, before_json, after_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, schoolId, computationId, text(item.studentId, 100), actorId, actorName,
          text(item.action, 50), text(item.beforeJson, 10000), text(item.afterJson, 10000), createdAt])
        stats.applied += 1
      }

      for (const item of list(incoming?.smsReportCardCharges)) {
        const updatedAt = shift(item.updatedAt)
        const id = text(item.id, 100)
        const computationId = computationIdRemap.get(text(item.computationId, 100)) || text(item.computationId, 100)
        const termId = text(item.termId, 100)
        const sessionId = text(item.sessionId, 100)
        const studentId = text(item.studentId, 100)
        const reference = text(item.ledgerReference, 250)
        const ledgerId = text(item.ledgerId, 100)
        const credits = number(item.credits, -1)
        const generatedBy = text(item.generatedBy, 100)
        const expectedReference = `sms-report-card:${termId}:${studentId}`
        const run = rows('SELECT class_name AS className, section FROM sms_computation_runs WHERE id = ? AND school_id = ?',
          [computationId, schoolId]).at(0)
        const generator = rows('SELECT role FROM users WHERE id = ? AND school_id = ? AND deleted = 0',
          [generatedBy, schoolId]).at(0)
        let reportSettings = {}
        try {
          reportSettings = JSON.parse(rows('SELECT value FROM settings WHERE key = ?',
            [`${schoolId}:sms_report_config`]).at(0)?.value || '{}')
        } catch { reportSettings = {} }
        const teacherGenerationAllowed = generator?.role === 'Teacher' && reportSettings.allowClassTeacherGeneration === true &&
          Boolean(run && rows(`SELECT id FROM sms_classes WHERE school_id = ? AND class_name = ?
            AND CASE WHEN arm = '' THEN 'General' ELSE arm END = ? AND class_teacher_id = ?`,
          [schoolId, run.className, run.section, generatedBy]).length)
        if (!updatedAt || !id || !ledgerId || !generatedBy || credits < 0 || credits > 10000 ||
            reference !== expectedReference ||
            !(generator?.role === 'Admin' || teacherGenerationAllowed) ||
            !run ||
            !rows('SELECT id FROM sms_computed_results WHERE school_id = ? AND computation_id = ? AND student_id = ?', [schoolId, computationId, studentId]).length ||
            !rows('SELECT id FROM sms_academic_terms WHERE id = ? AND session_id = ? AND school_id = ?', [termId, sessionId, schoolId]).length) {
          stats.skipped += 1
          continue
        }
        if (rows('SELECT id FROM sms_report_card_charges WHERE school_id = ? AND term_id = ? AND student_id = ?', [schoolId, termId, studentId]).length) {
          stats.skipped += 1
          continue
        }
        exec(`INSERT INTO sms_report_card_charges (id, school_id, computation_id, session_id, term_id, student_id,
          credits, ledger_reference, ledger_id, generated_by, generated_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, schoolId, computationId, sessionId, termId, studentId, credits, reference, ledgerId, generatedBy,
          shift(item.generatedAt) || updatedAt, updatedAt])
        stats.applied += 1
      }

      // 9. exams
      for (const exam of list(incoming?.exams)) {
        const updatedAt = shift(exam.updatedAt)
        if (!updatedAt || !text(exam.id, 100) || !text(exam.title, 300)) { stats.skipped += 1; continue }
        const existing = rows('SELECT updated_at, shuffle, student_ids FROM exams WHERE id = ? AND school_id = ?', [exam.id, schoolId]).at(0)
        if (existing) {
          if (updatedAt > existing.updated_at) {
            // an older copy of the app does not send shuffle or the picked students: keep what is saved here rather than erase it
            const shuffle = exam.shuffle === undefined ? Number(existing.shuffle) || 0 : (Number(exam.shuffle) === 1 ? 1 : 0)
            const studentIds = exam.studentIds === undefined ? existing.student_ids : (exam.studentIds ? text(exam.studentIds, 20000) : null)
            exec('UPDATE exams SET title = ?, subject = ?, date = ?, time = ?, duration = ?, questions = ?, status = ?, class_section = ?, shuffle = ?, student_ids = ?, updated_at = ? WHERE id = ? AND school_id = ?', [text(exam.title, 300), text(exam.subject, 100), text(exam.date, 50), text(exam.time, 50), number(exam.duration, 90), number(exam.questions), text(exam.status, 30), text(exam.classSection, 1000), shuffle, studentIds, updatedAt, exam.id, schoolId])
            stats.applied += 1
          } else stats.skipped += 1
          continue
        }
        if (tombstoneAfter('exam', exam.id, updatedAt)) { stats.skipped += 1; continue }
        exec('INSERT INTO exams (id, school_id, title, subject, date, time, duration, questions, status, class_section, shuffle, student_ids, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [exam.id, schoolId, text(exam.title, 300), text(exam.subject, 100), text(exam.date, 50), text(exam.time, 50), number(exam.duration, 90), number(exam.questions), text(exam.status, 30), text(exam.classSection, 1000), Number(exam.shuffle) === 1 ? 1 : 0, exam.studentIds ? text(exam.studentIds, 20000) : null, updatedAt])
        stats.applied += 1
      }

      // 4. subject settings (duration and approval)
      for (const subject of list(incoming?.subjects)) {
        const updatedAt = shift(subject.updatedAt)
        const name = text(subject.subject, 100)
        if (!updatedAt || !name) { stats.skipped += 1; continue }
        const existing = rows('SELECT updated_at, approved_at, status, rejection_reason, review_comment, submitted_by FROM subject_settings WHERE school_id = ? AND subject = ?', [schoolId, name]).at(0)
        const approvedAt = subject.approvedAt ? shift(subject.approvedAt) : (subject.status === undefined ? existing?.approved_at || null : null)
        if (existing) {
          if (updatedAt > existing.updated_at) {
            const status = ['pending', 'approved', 'rejected'].includes(subject.status) ? subject.status : (number(subject.approved) ? 'approved' : (existing.status === 'rejected' ? 'rejected' : 'pending'))
            const rejectionReason = subject.rejectionReason === undefined ? existing.rejection_reason : text(subject.rejectionReason, 500) || null
            const reviewComment = subject.reviewComment === undefined ? existing.review_comment : text(subject.reviewComment, 500) || null
            const submittedBy = subject.submittedBy === undefined ? existing.submitted_by : text(subject.submittedBy, 100) || null
            exec('UPDATE subject_settings SET duration = ?, approved = ?, approved_at = ?, status = ?, rejection_reason = ?, review_comment = ?, submitted_by = ?, updated_at = ? WHERE school_id = ? AND subject = ?', [number(subject.duration, 30), status === 'approved' ? 1 : 0, approvedAt, status, rejectionReason, reviewComment, submittedBy, updatedAt, schoolId, name])
            stats.applied += 1
          } else stats.skipped += 1
          continue
        }
        if (tombstoneAfter('subject', name, updatedAt)) { stats.skipped += 1; continue }
        const status = ['pending', 'approved', 'rejected'].includes(subject.status) ? subject.status : (number(subject.approved) ? 'approved' : 'pending')
        exec('INSERT INTO subject_settings (school_id, subject, duration, approved, approved_at, status, rejection_reason, review_comment, submitted_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [schoolId, name, number(subject.duration, 30), status === 'approved' ? 1 : 0, approvedAt, status, text(subject.rejectionReason, 500) || null, text(subject.reviewComment, 500) || null, text(subject.submittedBy, 100) || null, updatedAt])
        stats.applied += 1
      }

      // 5. questions
      for (const question of list(incoming?.questions)) {
        const updatedAt = shift(question.updatedAt)
        const options = text(question.options, 5000)
        let validOptions = false
        try { validOptions = Array.isArray(JSON.parse(options)) && JSON.parse(options).length === 4 } catch { /* not valid */ }
        if (!updatedAt || !text(question.id, 100) || !text(question.text, 2000) || !validOptions) { stats.skipped += 1; continue }
        const existing = rows('SELECT updated_at, images FROM questions WHERE id = ? AND school_id = ?', [question.id, schoolId]).at(0)
        const pictures = JSON.stringify(imageNames(question.images))
        const savedPictures = pictures === '[]' ? null : pictures
        const examId = question.examId ? text(question.examId, 100) : null
        if (existing) {
          if (updatedAt > existing.updated_at) {
            // an older copy of the app does not send pictures: keep the ones saved here
            exec('UPDATE questions SET exam_id = ?, subject = ?, text = ?, options = ?, answer = ?, images = ?, updated_at = ? WHERE id = ? AND school_id = ?', [examId, text(question.subject, 100), text(question.text, 2000), options, number(question.answer), question.images === undefined ? existing.images : savedPictures, updatedAt, question.id, schoolId])
            stats.applied += 1
          } else stats.skipped += 1
          continue
        }
        if (tombstoneAfter('question', question.id, updatedAt) || (examId && tombstoneAfter('exam', examId, updatedAt)) || tombstoneAfter('subject', text(question.subject, 100), updatedAt)) { stats.skipped += 1; continue }
        exec('INSERT INTO questions (id, school_id, exam_id, subject, text, options, answer, created_at, images, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [question.id, schoolId, examId, text(question.subject, 100), text(question.text, 2000), options, number(question.answer), number(question.createdAt, Date.now()), savedPictures, updatedAt])
        stats.applied += 1
      }

      // 6. saved question drafts (one per teacher and subject; the newest save wins)
      for (const draft of list(incoming?.drafts)) {
        const updatedAt = shift(draft.updatedAt)
        const userId = text(draft.userId, 100)
        const subject = text(draft.subject, 100)
        const data = text(draft.data, 2000000)
        let validData = false
        try { validData = Array.isArray(JSON.parse(data)) } catch { /* not valid */ }
        if (!updatedAt || !userId || !subject || !validData) { stats.skipped += 1; continue }
        if (!rows('SELECT id FROM users WHERE id = ? AND school_id = ?', [userId, schoolId]).length) { stats.skipped += 1; continue }
        const existing = rows('SELECT id, updated_at FROM question_drafts WHERE user_id = ? AND subject = ?', [userId, subject]).at(0)
        const minutes = Math.min(30, Math.max(1, number(draft.duration, 30)))
        if (existing) {
          if (updatedAt > existing.updated_at) {
            exec('UPDATE question_drafts SET duration = ?, data = ?, updated_at = ? WHERE id = ?', [minutes, data, updatedAt, existing.id])
            stats.applied += 1
          } else stats.skipped += 1
          continue
        }
        if (tombstoneAfter('draft', `${userId}|${subject}`, updatedAt)) { stats.skipped += 1; continue }
        const idTaken = rows('SELECT id FROM question_drafts WHERE id = ?', [text(draft.id, 100)]).length
        exec('INSERT INTO question_drafts (id, school_id, user_id, subject, duration, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [idTaken || !text(draft.id, 100) ? crypto.randomUUID() : text(draft.id, 100), schoolId, userId, subject, minutes, data, updatedAt])
        stats.applied += 1
      }

      // 7. last-seen times (the newest one wins; they never count as edits)
      for (const entry of list(incoming?.lastSeen)) {
        const seenAt = shift(entry.seenAt)
        const userId = text(entry.userId, 100)
        if (!seenAt || !userId || !rows('SELECT id FROM users WHERE id = ? AND school_id = ?', [userId, schoolId]).length) continue
        exec('INSERT INTO last_seen (user_id, school_id, seen_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET seen_at = excluded.seen_at WHERE excluded.seen_at > last_seen.seen_at', [userId, schoolId, seenAt])
      }

      // 8. credit history (entries are only ever added, each has a unique id)
      for (const entry of list(incoming?.ledger)) {
        const createdAt = shift(entry.createdAt)
        const id = text(entry.id, 100)
        const change = Math.trunc(number(entry.change))
        if (!createdAt || !id || !change || Math.abs(change) > 1000000) continue
        const reason = text(entry.reason, 200)
        const reference = entry.reference ? text(entry.reference, 250) : null
        const examUsage = change === -1 && reason === 'Exam attempt'
        const isReportCardDebit = reason === 'SMS report card generation'
        const reportCardCharge = change < 0 && isReportCardDebit && reference &&
          rows(`SELECT id FROM sms_report_card_charges WHERE school_id = ? AND ledger_id = ?
            AND ledger_reference = ? AND credits = ?`,
          [schoolId, id, reference, -change]).length > 0
        if ((isReportCardDebit && !reportCardCharge) ||
            (options.ledger === 'usage-only' && !examUsage && !reportCardCharge)) { stats.skipped += 1; continue }
        if (rows('SELECT id FROM credit_ledger WHERE id = ?', [id]).length) continue
        exec('INSERT INTO credit_ledger (id, school_id, change, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, schoolId, change, reason, reference, createdAt])
      }

      // 9. results are only added, never changed
      for (const result of list(incoming?.submissions)) {
        const submittedAt = shift(result.submittedAt)
        if (!submittedAt || !text(result.id, 100)) { stats.skipped += 1; continue }
        if (rows('SELECT id FROM submissions WHERE id = ?', [result.id]).length) { stats.skipped += 1; continue }
        const hasExam = rows('SELECT id FROM exams WHERE id = ? AND school_id = ?', [result.examId, schoolId]).length
        const hasStudent = rows('SELECT id FROM users WHERE id = ? AND school_id = ?', [result.studentId, schoolId]).length
        const already = rows('SELECT id FROM submissions WHERE exam_id = ? AND student_id = ?', [result.examId, result.studentId]).length
        if (!hasExam || !hasStudent || already) { if (already) stats.conflicts += 1; else stats.skipped += 1; continue }
        exec('INSERT INTO submissions (id, school_id, exam_id, student_id, score, total, time_spent, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [result.id, schoolId, result.examId, result.studentId, number(result.score), number(result.total), result.timeSpent === null || result.timeSpent === undefined || !Number.isFinite(Number(result.timeSpent)) ? null : Math.max(0, Math.round(Number(result.timeSpent))), submittedAt])
        stats.applied += 1
      }
      exec('COMMIT')
    } catch (error) {
      try { exec('ROLLBACK') } catch { /* nothing to roll back */ }
      throw error
    }
    persist()
    return stats
  }

  return { migrate, recordTombstone, collectChanges, applyChanges, count, missingImageNames, collectWantedFiles }
}
