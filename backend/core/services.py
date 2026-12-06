from django.db import transaction

from .models import AuditLog, IdempotencyKey, Notification
from .permissions import get_primary_role, get_users_for_role


def log_audit(
    *,
    actor=None,
    module: str,
    entity_type: str,
    entity_id,
    entity_label: str = "",
    action: str,
    previous_state: str = "",
    new_state: str = "",
    reason: str = "",
    details: dict | None = None,
    project_id: int | None = None,
    sales_order_id: int | None = None,
    is_demo: bool = True,
) -> AuditLog:
    username = actor.username if actor and getattr(actor, "is_authenticated", False) else "system"
    role = get_primary_role(actor) if actor and getattr(actor, "is_authenticated", False) else "System"
    return AuditLog.objects.create(
        actor=actor if actor and getattr(actor, "is_authenticated", False) else None,
        actor_username=username,
        actor_role=role,
        module=module,
        entity_type=entity_type,
        entity_id=str(entity_id),
        entity_label=entity_label[:200],
        action=action,
        previous_state=previous_state[:100],
        new_state=new_state[:100],
        reason=reason,
        details_json=details or {},
        project_id_ref=project_id,
        sales_order_id_ref=sales_order_id,
        is_demo=is_demo,
    )


def notify_user(
    *,
    recipient,
    title: str,
    message: str,
    severity: str = Notification.SEVERITY_INFO,
    link_path: str = "",
    entity_type: str = "",
    entity_id="",
    target_role: str = "",
    is_demo: bool = True,
) -> Notification | None:
    if not recipient:
        return None
    return Notification.objects.create(
        recipient=recipient,
        target_role=target_role,
        title=title[:200],
        message=message,
        severity=severity,
        link_path=link_path[:255],
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id != "" else "",
        is_demo=is_demo,
    )


def notify_role(
    *,
    role_name: str,
    title: str,
    message: str,
    severity: str = Notification.SEVERITY_INFO,
    link_path: str = "",
    entity_type: str = "",
    entity_id="",
    is_demo: bool = True,
) -> list[Notification]:
    created = []
    for user in get_users_for_role(role_name):
        n = notify_user(
            recipient=user,
            title=title,
            message=message,
            severity=severity,
            link_path=link_path,
            entity_type=entity_type,
            entity_id=entity_id,
            target_role=role_name,
            is_demo=is_demo,
        )
        if n:
            created.append(n)
    return created


def check_idempotency(request):
    """Return cached (status, body) if X-Idempotency-Key or body idempotency_key was already processed."""
    key = request.headers.get("X-Idempotency-Key") or (
        request.data.get("idempotency_key") if isinstance(request.data, dict) else None
    )
    if not key:
        return None, None
    existing = IdempotencyKey.objects.filter(key=key).first()
    if existing:
        return key, (existing.response_status, existing.response_body)
    return key, None


def save_idempotency(key: str | None, endpoint: str, actor, status_code: int, body: dict):
    if not key:
        return
    with transaction.atomic():
        IdempotencyKey.objects.get_or_create(
            key=key,
            defaults={
                "endpoint": endpoint[:255],
                "actor": actor if actor and actor.is_authenticated else None,
                "response_status": status_code,
                "response_body": body,
            },
        )
