from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("masters", "0004_customer_billing_address_customer_country_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="product",
            name="image",
            field=models.FileField(blank=True, null=True, upload_to="products/"),
        ),
    ]
