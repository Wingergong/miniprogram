// utils/roles.js
// Family member roles. Each role is exclusive within a family (the server
// enforces this with UNIQUE (family_code, member_role)), so a family holds at
// most four members.
//
// The expense list shows only the icon, which is why every role needs a
// visually distinct one.
const roles = {
  husband: { label: '先生', icon: '👨' },
  wife: { label: '太太', icon: '👩' },
  child: { label: '孩子', icon: '🧒' },
  other: { label: '其他', icon: '🧑' },
};

// Fallback for members who joined before roles existed (member_role is NULL on
// the server). Deliberately distinct from the four real icons so unattributed
// rows are obvious rather than silently mislabelled.
const UNKNOWN_ROLE = { label: '未设置', icon: '🤖' };

// Ordered list for the selection grid.
const roleList = Object.keys(roles).map((value) => ({
  value,
  label: roles[value].label,
  icon: roles[value].icon,
}));

function getRoleMeta(role) {
  return roles[role] || UNKNOWN_ROLE;
}

function getRoleIcon(role) {
  return getRoleMeta(role).icon;
}

module.exports = {
  roles,
  roleList,
  UNKNOWN_ROLE,
  getRoleMeta,
  getRoleIcon,
};
