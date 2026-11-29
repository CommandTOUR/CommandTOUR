// Roles and what they allow. Pure, so both the browser (lib/auth/profile.js) and server routes use the same rules.
export const ROLES = ['admin', 'manager', 'coordinator', 'finance', 'crew']
export const ROLE_LABELS = { admin: 'Admin', manager: 'Manager', coordinator: 'Coordinator', finance: 'Finance', crew: 'Crew' }

export const isAdmin = (role) => role === 'admin'
export const isManager = (role) => role === 'admin' || role === 'manager'
export const isOps = (role) => ['admin', 'manager', 'coordinator', 'finance'].includes(role)
