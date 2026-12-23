// Roles: member, admin, and the Product Owner — an admin with owner = true who
// other admins can't demote (see supabase-owner.sql). The database enforces all
// of this; these helpers only decide what the screen shows.
export const isAdminProfile = (p) => p?.role === "admin" || p?.owner === true;

export const roleLabel = (p) => (p?.owner ? "Product Owner" : p?.role === "admin" ? "Admin" : "Member");
