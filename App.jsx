import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Students from './pages/Students';
import Classes from './pages/Classes';
import Staff from './pages/Staff';
import Schools from './pages/Schools';
import Operations from './pages/Operations';
import Subscriptions from './pages/Subscriptions';
import Leads from './pages/Leads';

const adminRoles = ['School Admin', 'Principal', 'Administrator'];
const studentRoles = [...adminRoles, 'Teacher', 'Accountant', 'Librarian', 'Transport Manager', 'Parent', 'Student'];
const classRoles = [...adminRoles, 'Teacher'];
const operationRoles = [...adminRoles, 'Accountant', 'Teacher', 'Parent', 'Student', 'Librarian', 'Transport Manager', 'Driver'];

function RoleRoute({ roles, user, children }) {
 return roles.includes(user?.role) ? children : <Navigate to="/" replace />;
}

function AppRoutes(){
 const { user } = useAuth();
 return <Routes>
  <Route path="/login" element={user ? <Navigate to="/" replace/> : <Login/>}/>
  <Route path="/" element={<ProtectedRoute><Layout/></ProtectedRoute>}>
   <Route index element={<Dashboard/>}/>
   <Route path="schools" element={<RoleRoute roles={['Super Admin']} user={user}><Schools/></RoleRoute>}/>
   <Route path="subscriptions" element={<RoleRoute roles={['Super Admin']} user={user}><Subscriptions/></RoleRoute>}/>
   <Route path="leads" element={<RoleRoute roles={['Super Admin']} user={user}><Leads/></RoleRoute>}/>
   <Route path="students" element={<RoleRoute roles={studentRoles} user={user}><Students/></RoleRoute>}/>
   <Route path="classes" element={<RoleRoute roles={classRoles} user={user}><Classes/></RoleRoute>}/>
   <Route path="staff" element={<RoleRoute roles={adminRoles} user={user}><Staff/></RoleRoute>}/>
   <Route path="operations" element={<RoleRoute roles={operationRoles} user={user}><Navigate to="/operations/admissions" replace/></RoleRoute>}/>
   <Route path="operations/:module" element={<RoleRoute roles={operationRoles} user={user}><Operations/></RoleRoute>}/>
  </Route>
  <Route path="*" element={<Navigate to={user?'/':'/login'} replace/>}/>
 </Routes>;
}
export default function App(){return <AppRoutes/>;}
