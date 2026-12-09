export const operationModules = [
  ['admissions', 'Admissions'],
  ['attendance', 'Attendance'],
  ['staff-attendance', 'Staff Attendance'],
  ['fees', 'Fees & Receipts'],
  ['exams', 'Exams & Results'],
  ['timetable', 'Timetable'],
  ['programs', 'Courses & Departments'],
  ['notices', 'Notices'],
  ['library', 'Library'],
  ['transport', 'Transport'],
  ['inventory', 'Inventory'],
  ['certificates', 'Certificates'],
  ['portal-users', 'Parent/Student Portal Accounts'],
  ['permissions', 'Roles & Permissions'],
  ['audit', 'Audit Log'],
  ['reports', 'Reports & Exports']
];

export const operationGroups = [
  { label: 'Admissions', modules: ['admissions'] },
  { label: 'Academics', modules: ['attendance', 'exams', 'timetable', 'programs'] },
  { label: 'Finance', modules: ['fees'] },
  { label: 'Communication', modules: ['notices'] },
  { label: 'Campus services', modules: ['library', 'transport', 'inventory', 'certificates'] },
  { label: 'Administration', modules: ['staff-attendance', 'portal-users', 'permissions', 'audit'] },
  { label: 'Reports', modules: ['reports'] }
];

export const operationGuidance = {
  admissions: 'Record applications here, update their review status, then use Enroll to create a student record.',
  attendance: 'Select a student, date and status. Teachers can record attendance only for assigned class sections.',
  'staff-attendance': 'Record employee attendance by staff member and date.',
  fees: 'Create a custom fee plan to automatically assign dated dues to active and newly enrolled students. Record manual installments to generate receipts.',
  exams: 'Store marks per student and subject. Teachers can only access students in assigned sections.',
  timetable: 'Add class schedules with a day, time range and subject. Teachers may manage assigned sections only.',
  programs: 'Maintain course and department records for the institution.',
  notices: 'Publish general notices or target a class section. Teacher notices are published to parents in their assigned sections.',
  library: 'Manage the catalog and loans. Linked parents and students can request available books.',
  transport: 'Maintain routes, vehicles, pickup information and student assignments.',
  inventory: 'Track institutional assets, stock levels and condition.',
  certificates: 'Record certificate details for students and print issued certificates.',
  'portal-users': 'Create parent or student logins and link them to the correct student records.',
  permissions: 'Set module-level view and management permissions for each role.',
  audit: 'Review recent account and record changes made in this institution.',
  reports: 'Choose an enabled module to export and print its records.'
};

export const operationFields = {
  admissions: [
    { name: 'applicantName', label: 'Applicant name', required: true },
    { name: 'phone', label: 'Applicant phone', type: 'tel', required: true },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'guardianName', label: 'Parent/guardian name' },
    { name: 'guardianPhone', label: 'Parent/guardian phone', type: 'tel' },
    { name: 'desiredProgram', label: 'Class or course applying for', required: true },
    { name: 'classId', label: 'Class / course to enroll into', type: 'classes' },
    { name: 'applicationDate', label: 'Application date', type: 'date' },
    { name: 'notes', label: 'Notes', type: 'textarea', span: 2 },
    { name: 'status', label: 'Status', type: 'select', options: ['applied', 'under_review', 'approved', 'rejected', 'enrolled'] }
  ],
  attendance: [
    { name: 'studentId', label: 'Student', type: 'students', required: true },
    { name: 'date', label: 'Attendance date', type: 'date', required: true },
    { name: 'status', label: 'Status', type: 'select', options: ['present', 'absent', 'late', 'leave'], required: true },
    { name: 'remarks', label: 'Remarks', type: 'textarea', span: 2 }
  ],
  'staff-attendance': [
    { name: 'staffId', label: 'Staff member', type: 'staff', required: true },
    { name: 'date', label: 'Attendance date', type: 'date', required: true },
    { name: 'status', label: 'Status', type: 'select', options: ['present', 'absent', 'late', 'leave'], required: true },
    { name: 'remarks', label: 'Remarks', type: 'textarea', span: 2 }
  ],
  fees: [
    { name: 'studentId', label: 'Student', type: 'students', required: true },
    { name: 'feeType', label: 'Fee type', required: true },
    { name: 'amount', label: 'Total amount', type: 'number', min: 0, required: true },
    { name: 'dueDate', label: 'Due date', type: 'date', required: true },
    { name: 'notes', label: 'Notes', type: 'textarea', span: 2 }
  ],
  exams: [
    { name: 'studentId', label: 'Student', type: 'students', required: true },
    { name: 'examName', label: 'Exam or assessment', required: true },
    { name: 'subject', label: 'Subject', required: true },
    { name: 'marksObtained', label: 'Marks obtained', type: 'number', min: 0, required: true },
    { name: 'maxMarks', label: 'Maximum marks', type: 'number', min: 1, required: true },
    { name: 'examDate', label: 'Exam date', type: 'date' },
    { name: 'semester', label: 'Semester / term' },
    { name: 'credits', label: 'Course credits', type: 'number', min: 0 },
    { name: 'grade', label: 'Grade' }
  ],
  timetable: [
    { name: 'classId', label: 'Class / course', type: 'classes' },
    { name: 'section', label: 'Section / batch' },
    { name: 'sectionId', label: 'Assigned section', type: 'sections' },
    { name: 'day', label: 'Day', type: 'select', options: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], required: true },
    { name: 'startTime', label: 'Start time', type: 'time', required: true },
    { name: 'endTime', label: 'End time', type: 'time', required: true },
    { name: 'subject', label: 'Subject / course', required: true },
    { name: 'teacherName', label: 'Teacher / faculty' },
    { name: 'room', label: 'Room' }
  ],
  programs: [
    { name: 'programName', label: 'Course / program name', required: true },
    { name: 'department', label: 'Department', required: true },
    { name: 'courseCode', label: 'Course code' },
    { name: 'semester', label: 'Semester / class year' },
    { name: 'credits', label: 'Credits', type: 'number', min: 0 },
    { name: 'elective', label: 'Elective', type: 'select', options: ['No', 'Yes'] },
    { name: 'facultyName', label: 'Faculty / teacher' },
    { name: 'workloadHours', label: 'Weekly workload hours', type: 'number', min: 0 }
  ],
  notices: [
    { name: 'title', label: 'Notice title', required: true },
    { name: 'message', label: 'Message', type: 'textarea', span: 2, required: true },
    { name: 'noticeType', label: 'Notice type', type: 'select', options: ['General', 'Holiday', 'Exam update'] },
    { name: 'classId', label: 'Class (optional)', type: 'classes' },
    { name: 'sectionId', label: 'Section (optional)', type: 'sections' },
    { name: 'audience', label: 'Audience', type: 'select', options: ['all', 'Parent', 'Student', 'Teacher'] },
    { name: 'publishAt', label: 'Publish date', type: 'date' },
    { name: 'status', label: 'Status', type: 'select', options: ['draft', 'published', 'archived'] }
  ],
  library: [
    { name: 'title', label: 'Book title', required: true },
    { name: 'author', label: 'Author', required: true },
    { name: 'isbn', label: 'ISBN' },
    { name: 'copiesTotal', label: 'Total copies', type: 'number', min: 0, required: true },
    { name: 'copiesAvailable', label: 'Available copies', type: 'number', min: 0 },
    { name: 'category', label: 'Category' },
    { name: 'status', label: 'Status', type: 'select', options: ['active', 'inactive'] }
  ],
  transport: [
    { name: 'routeName', label: 'Route name', required: true },
    { name: 'vehicleNumber', label: 'Vehicle number', required: true },
    { name: 'driverName', label: 'Driver name' },
    { name: 'pickupPoints', label: 'Pickup points', type: 'textarea', span: 2 },
    { name: 'seats', label: 'Seats', type: 'number', min: 0 },
    { name: 'studentId', label: 'Assigned student (optional)', type: 'students' },
    { name: 'monthlyFee', label: 'Monthly fee', type: 'number', min: 0 },
    { name: 'status', label: 'Status', type: 'select', options: ['active', 'inactive'] }
  ],
  inventory: [
    { name: 'itemName', label: 'Item name', required: true },
    { name: 'category', label: 'Category', required: true },
    { name: 'quantity', label: 'Quantity', type: 'number', min: 0, required: true },
    { name: 'unit', label: 'Unit (pieces, boxes, etc.)' },
    { name: 'location', label: 'Stored at' },
    { name: 'condition', label: 'Condition', type: 'select', options: ['new', 'good', 'needs repair', 'damaged'] }
  ],
  certificates: [
    { name: 'studentId', label: 'Student', type: 'students', required: true },
    { name: 'certificateType', label: 'Certificate type', required: true },
    { name: 'issueDate', label: 'Issue date', type: 'date', required: true },
    { name: 'certificateNo', label: 'Certificate number' },
    { name: 'verificationCode', label: 'Verification code' },
    { name: 'notes', label: 'Notes', type: 'textarea', span: 2 }
  ]
};

export const permissionRoles = [
  'School Admin', 'Principal', 'Administrator', 'Accountant', 'Teacher',
  'Student', 'Parent', 'Librarian', 'Transport Manager', 'Driver'
];
