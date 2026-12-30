from django.contrib.auth.models import Group, User
from rest_framework import permissions

from .models import ROLE_DESIGN, ROLE_OWNER


def get_user_roles(user) -> list[str]:
    if not user or not user.is_authenticated:
        return []
    roles = list(user.groups.values_list("name", flat=True))
    if user.is_superuser and ROLE_OWNER not in roles:
        roles.append(ROLE_OWNER)
    return roles


def get_primary_role(user) -> str:
    roles = get_user_roles(user)
    if ROLE_OWNER in roles:
        return ROLE_OWNER
    return roles[0] if roles else "Unassigned"


def user_has_any_role(user, allowed_roles: list[str] | tuple[str, ...]) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    user_roles = set(get_user_roles(user))
    if ROLE_OWNER in user_roles:
        return True
    return bool(user_roles.intersection(allowed_roles))


def is_design_only(user) -> bool:
    """A designer with no other role. They never see prices, payments or customer contacts."""
    return set(get_user_roles(user)) == {ROLE_DESIGN}


def get_users_for_role(role_name: str):
    group = Group.objects.filter(name=role_name).first()
    if not group:
        return User.objects.none()
    return group.user_set.filter(is_active=True)


class RoleRequiredPermission(permissions.BasePermission):
    """
    Checks `allowed_roles` on the view or method-specific `role_map` on the view.
    Owner and superuser always have access unless `strict_roles = True`.
    Read-only methods (GET, HEAD, OPTIONS) are allowed to any authenticated ERP user
    unless `read_roles` is explicitly set. The exception is a design-only user: many of those
    pages carry prices, so designers read only the Design module's own API.
    """

    message = "Your active ERP role is not authorized to perform this action."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False

        if request.method in permissions.SAFE_METHODS:
            read_roles = getattr(view, "read_roles", None)
            if read_roles is None:
                return not is_design_only(request.user)
            return user_has_any_role(request.user, read_roles)

        action = getattr(view, "action", None)
        action_roles = getattr(view, "action_roles", {})
        if action and action in action_roles:
            return user_has_any_role(request.user, action_roles[action])

        allowed_roles = getattr(view, "allowed_roles", None)
        if allowed_roles is None:
            return True
        return user_has_any_role(request.user, allowed_roles)


def require_roles(*roles):
    """Factory returning a DRF permission class enforcing any of the given roles (plus Owner)."""

    class _RolePerm(permissions.BasePermission):
        message = f"Requires one of roles: {', '.join(roles)} (or Owner)."

        def has_permission(self, request, view):
            return user_has_any_role(request.user, roles)

    return _RolePerm
