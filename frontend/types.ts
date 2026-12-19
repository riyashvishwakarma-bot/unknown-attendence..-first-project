export type UserRole = 'student' | 'teacher' | 'admin';

export interface UserProfile {
  id: number;
  role: UserRole;
  fullName: string;
  email: string;
  rollNumber: string | null;
  employeeId: string | null;
  divisionId: number | null;
  divisionCode: string | null;
  divisionName: string | null;
  roomCode: string | null;
  classId: number | null;
  classCode: string | null;
  className: string | null;
  courseId: number | null;
  courseCode: string | null;
  courseName: string | null;
  phone: string | null;
  nfcTagId: string | null;
  createdAt: string;
}

export interface AuthOptions {
  collegeName: string;
  courses: { id: number; code: string; name: string }[];
  classes: { id: number; code: string; name: string; courseId: number }[];
  divisions: { id: number; code: string; name: string; classId: number; courseId: number; roomCode: string }[];
}

export interface NfcResolution {
  tag: {
    tagUid: string;
    tagType: 'classroom' | 'teacher';
    method: 'classroom_tag' | 'teacher_tag';
    label: string;
    roomCode: string | null;
    divisionCode: string | null;
    divisionName: string | null;
    teacherName: string | null;
  };
  activeSession: {
    id: number;
    subjectId: number;
    subjectCode: string;
    subjectName: string;
    divisionId: number;
    divisionCode: string;
    divisionName: string;
    roomCode: string;
    teacherName: string;
    startedAt: string;
    expiresAt: string;
  } | null;
}

export interface AttendanceSummary {
  held: number;
  attended: number;
  absent: number;
  percentage: number;
  belowThreshold: boolean;
  threshold: number;
  canSkip: number;
  mustAttend: number;
  guidanceMessage: string;
}

export interface SubjectBreakdown extends AttendanceSummary {
  subjectId: number;
  subjectCode: string;
  subjectName: string;
  sessionHeld: number;
  sessionAttended: number;
  pastHeld: number;
  pastAttended: number;
}

export interface NoteItem {
  id: number;
  title: string;
  description: string;
  visibility: 'public' | 'private';
  subjectId: number | null;
  subjectCode: string | null;
  subjectName: string | null;
  ownerId: number;
  ownerName: string;
  ownerRole: UserRole;
  ownerRoll: string | null;
  ownerDivision: string | null;
  isOwner: boolean;
  hasPdf: boolean;
  pdfOriginalName: string | null;
  pdfSizeBytes: number | null;
  shareCount: number;
  sharedStudentIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  studentId: number;
  fullName: string;
  rollNumber: string;
  divisionCode: string;
  divisionName: string;
  held: number;
  attended: number;
  percentage: number;
  belowThreshold: boolean;
  flagCount: number;
}
