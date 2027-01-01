"""Files on a lead. They are private: read only through a login and the lead's own visibility rules."""

import os
import re

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.http import FileResponse
from rest_framework.exceptions import NotFound, ValidationError

from core.services import log_audit

from .models import LeadDocument

MAX_PER_UPLOAD = 10
MAX_PER_LEAD = 30
# Shown in the browser; every other type is only downloaded.
VIEWABLE = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def uploaded_files(request) -> list:
    """Files sent with the lead form. "document" is the old single-file name."""
    return [*request.FILES.getlist("documents"), *request.FILES.getlist("document")]


def add_documents(lead, files, user) -> None:
    """Attach all the files, or none if one of them is not allowed. Call inside a transaction."""
    if not files:
        return
    if len(files) > MAX_PER_UPLOAD:
        raise ValidationError({"detail": f"Attach up to {MAX_PER_UPLOAD} files at a time."})
    if lead.documents.count() + len(files) > MAX_PER_LEAD:
        raise ValidationError({"detail": f"A lead can have up to {MAX_PER_LEAD} documents. Remove some first."})
    new = []
    for upload in files:
        name = re.sub(r"[\x00-\x1f\\/]", "_", upload.name)[-200:]
        document = LeadDocument(lead=lead, file=upload, name=name, size=upload.size, uploaded_by=user)
        try:
            document.full_clean(exclude=["lead", "uploaded_by"])
        except DjangoValidationError as exc:
            raise ValidationError({"detail": f"{name}: {' '.join(exc.messages)}"}) from exc
        new.append(document)
    for document in new:
        document.save()
    _record(lead, user, "ADD_LEAD_DOCUMENTS", ", ".join(d.name for d in new))


def remove_document(document, user) -> None:
    stored = document.file
    _record(document.lead, user, "REMOVE_LEAD_DOCUMENT", document.name)
    document.delete()
    transaction.on_commit(lambda: stored.delete(save=False))


def _record(lead, user, action, names) -> None:
    log_audit(
        actor=user, module="sales_crm", entity_type="Lead", entity_id=lead.id, entity_label=f"{lead.lead_code} — {lead.title}",
        action=action, new_state=names[:200], is_demo=False,
    )


def document_response(document) -> FileResponse:
    try:
        handle = document.file.open("rb")
    except FileNotFoundError:
        raise NotFound("This file is no longer on the server. Please attach it again.") from None
    content_type = VIEWABLE.get(os.path.splitext(document.name)[1].lower())
    response = FileResponse(
        handle, as_attachment=content_type is None, filename=document.name, content_type=content_type or "application/octet-stream"
    )
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, no-store"
    return response
