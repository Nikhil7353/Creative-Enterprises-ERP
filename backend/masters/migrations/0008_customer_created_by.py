import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models


def fill_from_activity_log(apps, schema_editor):
    """Companies added before this update: take who and when from the activity log. Unknown stays empty."""
    Customer = apps.get_model("masters", "Customer")
    AuditLog = apps.get_model("core", "AuditLog")
    first = {}
    rows = AuditLog.objects.filter(entity_type="Customer", action__in=["CREATE_COMPANY", "CREATE_CUSTOMER"]).order_by("-timestamp")
    for entity_id, actor_id, when in rows.values_list("entity_id", "actor_id", "timestamp"):
        first[entity_id] = (actor_id, when)
    for customer in Customer.objects.all():
        if str(customer.pk) in first:
            customer.created_by_id, customer.created_at = first[str(customer.pk)]
            customer.save(update_fields=["created_by", "created_at"])


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0001_initial"),
        ("masters", "0007_product_categories_price_history"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        # Added empty first, so old companies are not stamped with today's date.
        migrations.AddField(
            model_name="customer",
            name="created_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name="customer",
            name="created_at",
            field=models.DateTimeField(blank=True, default=django.utils.timezone.now, null=True),
        ),
        migrations.AddField(
            model_name="customer",
            name="created_by",
            field=models.ForeignKey(
                blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.RunPython(fill_from_activity_log, migrations.RunPython.noop, elidable=True),
    ]
