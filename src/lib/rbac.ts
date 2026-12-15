import { UserRole } from '../types/gis';

export type NavSectionKey =
  | 'DASHBOARD'
  | 'REGISTRATION_HUB'
  | 'DIPLOMA_REGISTRY'
  | 'SKM_REGISTRY'
  | 'ASSESSMENT_CONSOLE'
  | 'FEE_LEDGER'
  | 'DOCUMENT_SUITE'
  | 'BOD_REPORT'
  | 'RULES_ENGINE'
  | 'ADMIN_SETTINGS';

export const ROLE_LABELS: Record<UserRole, string> = {
  MASTER_ADMIN: 'Master Admin',
  DIPLOMA_ADMIN: 'Diploma Admin',
  SKM_ADMIN: 'SKM Admin',
  SKM_COORDINATOR: 'SKM Coordinator',
  PP: 'Pegawai Penilai (PP)',
  LECTURER: 'Diploma Lecturer',
  FRONT_OFFICE: 'Front Office',
};

export const ALL_ROLES: UserRole[] = [
  'MASTER_ADMIN',
  'DIPLOMA_ADMIN',
  'SKM_ADMIN',
  'SKM_COORDINATOR',
  'PP',
  'LECTURER',
  'FRONT_OFFICE',
];

export function canAccessSection(role: UserRole, section: NavSectionKey): boolean {
  switch (section) {
    case 'DASHBOARD':
      return true;
    case 'REGISTRATION_HUB':
      return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'].includes(role);
    case 'DIPLOMA_REGISTRY':
      return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'FRONT_OFFICE', 'LECTURER'].includes(role);
    case 'SKM_REGISTRY':
      return ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE', 'PP'].includes(role);
    case 'ASSESSMENT_CONSOLE':
      return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'PP', 'LECTURER'].includes(role);
    case 'FEE_LEDGER':
      return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'FRONT_OFFICE'].includes(role);
    case 'DOCUMENT_SUITE':
      return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'].includes(role);
    case 'BOD_REPORT':
      return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN'].includes(role);
    case 'RULES_ENGINE':
      return role === 'MASTER_ADMIN';
    case 'ADMIN_SETTINGS':
      return role === 'MASTER_ADMIN';
    default:
      return false;
  }
}

export function canEditDiplomaCore(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN'].includes(role);
}

export function canEditDiplomaIntakeOrContact(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'FRONT_OFFICE'].includes(role);
}

export function canEditDiplomaGrades(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'LECTURER'].includes(role);
}

export function canEditSkmCore(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'SKM_ADMIN'].includes(role);
}

export function canEditSkmCoordinatorFields(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR'].includes(role);
}

export function canEditSkmIntakeOrContact(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'].includes(role);
}

export function canEditSkmMarks(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'PP'].includes(role);
}

export function canRecordPayments(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'FRONT_OFFICE'].includes(role);
}

export function canApproveAppealsOrQuit(role: UserRole, track: 'DIPLOMA' | 'SKM'): boolean {
  if (role === 'MASTER_ADMIN') return true;
  if (track === 'DIPLOMA') return role === 'DIPLOMA_ADMIN';
  return role === 'SKM_ADMIN';
}

export function canUploadSectionOneDocs(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'].includes(role);
}

export function canManageLoanDetails(role: UserRole, track: 'DIPLOMA' | 'SKM'): boolean {
  if (role === 'MASTER_ADMIN') return true;
  if (track === 'DIPLOMA') return role === 'DIPLOMA_ADMIN';
  return role === 'SKM_ADMIN';
}

export function canManageDiplomaAcademicProgression(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN'].includes(role);
}

export function canManageSkmPlacementAndNoss(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR'].includes(role);
}

export function canBulkManageMigration(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'].includes(role);
}

export function canBulkDeleteStudents(role: UserRole): boolean {
  return ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN'].includes(role);
}
